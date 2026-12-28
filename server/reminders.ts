// Which phones get reminders, what was sent, and what comes next. push.ts does the sending.
import * as z from 'zod';
import { addDays, today } from '../shared/plan.ts';
import { cookReminder, eveningCheck, eveningId, nextEvening, nextTime, takeReminders, taskReminder, type Reminder, type Sent } from '../shared/reminders.ts';
import { REMINDER_DEFAULTS, reminderSettingsSchema, type ReminderSettings } from '../shared/schema.ts';
import type { Plan } from './plan.ts';
import { isPushService, newKey, send, type Phone, type PushKey } from './push.ts';
import { StoreError, Tables, parse, type Sql } from './tables.ts';

const phoneSchema = z.object({
  endpoint: z.string().max(1000).refine(isPushService, 'not a known notification service'),
  p256dh: z.string().regex(/^[\w-]{87}$/),
  auth: z.string().regex(/^[\w-]{22}$/),
});
const timerSchema = z.object({
  id: z.string().regex(/^[\w-]{1,40}$/),
  label: z.string().trim().min(1).transform((s) => s.slice(0, 100)),
  /** Seconds from now, because the clock of the phone can be wrong. */
  seconds: z.number().positive().max(48 * 3600),
  /** A page of the app, nothing else. */
  url: z.string().max(200).regex(/^\/(?![/\\])/),
});
const checkSchema = z.object({ id: z.string(), phone: z.string().max(1000) });
const answerSchema = z.object({ id: z.string(), action: z.enum(['done', 'later']) });

export type Reply = 'done' | 'later' | null;
export type RemindersView = { key: string; phones: string[]; settings: ReminderSettings; test: { due_at: string | null; sent_at: string | null; answer: Reply; answered_at: string | null } | null };
type Sender = typeof send;

const TEST = 'test';
const TEST_IN = 15_000;
const TEST_REMINDER: Reminder = {
  id: TEST, times: [], useful: 600_000, later: 60_000, title: 'Test reminder', body: 'It works. Try the buttons.', url: '/reminders',
  actions: [{ action: 'done', title: 'Done' }, { action: 'later', title: 'Later' }],
};
/** The notification of a timer has this in front of its id. sw.js knows it too. */
const TIMER = 'timer/';
/** Later than this, a timer that rings only confuses. */
const TIMER_USEFUL = 10 * 60_000;
/** An alarm: it rings again after this time until it is stopped, at most so many times (5 minutes). */
const RING_AGAIN = 10_000;
const RINGS = 30;
/** What was sent is forgotten after this time. */
const KEEP = 30 * 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

export class Reminders extends Tables {
  private plan: Plan;
  private site: string;
  private sender: Sender;
  /** What Claude noticed, when it cannot wait until the app is opened. */
  notices: () => Reminder[] = () => [];
  constructor(sql: Sql, plan: Plan, site: string, sender: Sender = send) {
    super(sql);
    this.plan = plan;
    this.site = site;
    this.sender = sender;
  }

  /** Made on first use. It stays in the database and is in no backup. */
  private async key(): Promise<PushKey> {
    const read = () => this.one("SELECT public, private FROM push_key WHERE id = 'key'");
    if (!read()) {
      const k = await newKey();
      if (!read()) this.put('push_key', { id: 'key', public: k.public, private: JSON.stringify(k.private) });
    }
    const row = read()!;
    return { public: row.public, private: JSON.parse(row.private) };
  }

  private phones = () => this.all('SELECT id AS endpoint, p256dh, auth FROM phones WHERE deleted_at IS NULL') as Phone[];

  async view(): Promise<RemindersView> {
    const test = this.one('SELECT due_at, sent_at, answer, answered_at FROM reminders WHERE id = ?', TEST);
    return { key: (await this.key()).public, phones: this.phones().map((p) => p.endpoint), settings: this.settings(), test: (test as RemindersView['test']) ?? null };
  }

  addPhone(input: unknown) {
    const { endpoint, ...keys } = parse(phoneSchema, input);
    this.put('phones', { id: endpoint, ...keys });
  }

  removePhone(endpoint: string) {
    this.markDeleted('phones', endpoint);
  }

  /** Goes the same way as a real reminder, a little later, so there is time to lock the phone. */
  test(now = Date.now()) {
    if (!this.phones().length) throw new StoreError(400, 'Turn on reminders first');
    this.put('reminders', { id: TEST, due_at: iso(now + TEST_IN), sent: 0, sent_at: null, answer: null, answered_at: null });
  }

  /** Also rings for a timer that is running on the phone, again and again until stopTimer. Sent twice, it is still one. `rings` is false when no phone gets reminders. */
  startTimer(input: unknown, now = Date.now()): { rings: boolean } {
    const { id, label, seconds, url } = parse(timerSchema, input);
    this.sql.all('DELETE FROM timers WHERE due_at < ?', iso(now - 86_400_000));
    this.put('timers', { id, label, url, due_at: iso(now + seconds * 1000) });
    return { rings: this.phones().length > 0 };
  }
  /** A quiet notification to the phone that started the timer, so it can tell whether they arrive. 'gone': this phone gets none. */
  async checkTimer(input: unknown): Promise<{ check: 'sent' | 'gone' | 'failed' }> {
    const { id, phone } = parse(checkSchema, input);
    const p = this.phones().find((x) => x.endpoint === phone);
    const t = this.one('SELECT label, url, due_at FROM timers WHERE id = ?', id);
    if (!p) return { check: 'gone' };
    if (!t) return { check: 'failed' };
    const at = new Date(t.due_at).toLocaleTimeString('en-GB', { timeZone: 'Europe/Zurich', hour: 'numeric', minute: '2-digit' }).replace(/^0/, '');
    // Late it would only be in the way.
    const check = await this.sender(p, await this.key(), this.site, { id: TIMER + id, title: t.label, body: `Rings at ${at}`, url: t.url, actions: [], check: true }, 30);
    if (check === 'gone') this.removePhone(phone);
    return { check };
  }
  stopTimer(id: string) {
    this.sql.all('DELETE FROM timers WHERE id = ?', id);
    this.sql.all('DELETE FROM reminders WHERE id = ?', TIMER + id);
  }

  answer(input: unknown, now = Date.now()) {
    const { id, action } = parse(answerSchema, input);
    const old = this.one('SELECT * FROM reminders WHERE id = ?', id);
    if (!old) throw new StoreError(404, 'No such reminder');
    const r = id === TEST ? TEST_REMINDER : this.reminder(id);
    this.put('reminders', { id, answer: action, answered_at: iso(now), due_at: action === 'later' && r ? iso(now + r.later) : null });
    // Done on a task also ticks it off, also when it was moved in the meantime.
    const task = id.match(/^task\/([^/]+)\//)?.[1];
    if (task && action === 'done') this.plan.tick(task);
    const [, date, timing, at] = id.match(/^take\/([^/]+)\/(time|fat)\/(.+)$/) ?? [];
    // With a meal: also when the plan changed and it is another meal now.
    if (date && action === 'done') this.plan.takeAll(date, (d) => d.remind && d.timing === timing && (timing === 'fat' || d.at === at));
  }

  /** The reminder as it is now, or undefined when the task or meal was moved, ticked or removed. */
  private reminder(id: string): Reminder | undefined {
    const date = id.match(/^(?:take|pack)\/([^/]+)\//)?.[1];
    if (date) return this.plan.toTake([date]).flatMap((d) => takeReminders(d.date, d.take)).find((r) => r.id === id);
    const { tasks, cooking } = this.plan.toRemind('0000');
    return [...tasks.map(taskReminder), ...cooking.map(cookReminder)].find((r) => r?.id === id) ?? undefined;
  }

  settings(): ReminderSettings {
    const row = this.one("SELECT prep, cook, shop, evening, evening_at FROM reminder_settings WHERE id = 'settings'");
    return row ? { prep: !!row.prep, cook: !!row.cook, shop: !!row.shop, evening: !!row.evening, evening_at: row.evening_at } : { ...REMINDER_DEFAULTS };
  }
  saveSettings(input: unknown) {
    const s = parse(reminderSettingsSchema.partial().strict(), input);
    const next = { ...this.settings(), ...s };
    this.put('reminder_settings', { id: 'settings', ...Object.fromEntries(Object.entries(next).map(([k, v]) => [k, typeof v === 'boolean' ? +v : v])) });
  }

  /** Every reminder that is still to come, with the moment to send it. The evening check has no text yet. */
  private coming(now: number): { at: number; id: string; reminder: Reminder | null; until: number }[] {
    const settings = this.settings();
    const day = today(new Date(now));
    const { tasks, cooking } = this.plan.toRemind(addDays(day, -1));
    const take = this.phones().length ? this.plan.toTake([day, addDays(day, 1)]) : [];
    const all = [
      ...tasks.filter((t) => settings[t.about]).map((t) => ({ reminder: taskReminder(t), since: Date.parse(t.updated_at) })),
      ...(settings.cook ? cooking.map((m) => ({ reminder: cookReminder(m), since: Date.parse(m.updated_at) })) : []),
      ...this.notices().map((reminder) => ({ reminder, since: 0 })),
      ...take.flatMap(({ date, take }) => takeReminders(date, take).map((reminder) => ({ reminder, since: Math.max(...take.map((d) => Date.parse(d.created_at))) }))),
    ];
    const sent = new Map(this.all("SELECT id, due_at, sent, sent_at, answer FROM reminders WHERE deleted_at IS NULL").map((r) => [r.id as string, r as Sent & { sent: number }]));
    const out: ReturnType<Reminders['coming']> = [];
    const test = sent.get(TEST);
    if (test?.due_at) out.push({ at: Date.parse(test.due_at), id: TEST, reminder: TEST_REMINDER, until: now + TEST_REMINDER.useful });
    // Without a phone there is nobody to remind.
    if (!this.phones().length) return out;
    for (const t of this.all('SELECT id, label, url, due_at FROM timers WHERE deleted_at IS NULL')) {
      const id = TIMER + t.id;
      const due = Date.parse(t.due_at);
      const rung = sent.get(id);
      if ((rung?.sent ?? 0) >= RINGS || due + TIMER_USEFUL <= now) continue;
      const at = rung?.sent_at ? Date.parse(rung.sent_at) + RING_AGAIN : due;
      // The first one may arrive late, the others only make noise now.
      out.push({ at, id, until: rung ? at + RING_AGAIN : due + TIMER_USEFUL, reminder: { id, times: [due], useful: TIMER_USEFUL, later: 0, title: 'Time is up', body: t.label, url: t.url, actions: [{ action: 'stop', title: 'Stop' }] } });
    }
    for (const { reminder: r, since } of all) {
      if (!r) continue;
      const at = nextTime(r, sent.get(r.id), now, since);
      // The phone gets each one only until the next, or until it is no longer useful.
      if (at !== null) out.push({ at, id: r.id, reminder: r, until: Math.min(at + r.useful, r.times.find((t) => t > at) ?? Infinity) });
    }
    if (settings.evening) {
      const at = nextEvening(settings, sent.has(eveningId(day)) ? day : null, now);
      out.push({ at, id: eveningId(today(new Date(at))), reminder: null, until: at + 2 * 3600_000 });
    }
    return out;
  }

  /** When the app has to wake up next. */
  next(now = Date.now()): number | null {
    const times = this.coming(now).map((c) => c.at);
    return times.length ? Math.min(...times) : null;
  }

  /** Sends what is due. Each reminder is marked before it is sent, so waking up twice does not send it twice. */
  async run(now = Date.now()): Promise<void> {
    const due = this.coming(now).filter((c) => c.at <= now);
    if (!due.length) return;
    const before = new Map(due.map((d) => [d.id, this.one('SELECT * FROM reminders WHERE id = ?', d.id)]));
    for (const { id } of due) this.put('reminders', { id, due_at: null, sent: (before.get(id)?.sent ?? 0) + 1, sent_at: iso(now) });
    const key = await this.key();
    let failed = false;
    for (const { id, at, reminder, until } of due) {
      const r = reminder ?? eveningCheck(this.plan.evening(today(new Date(at)), this.settings().shop));
      if (!r) continue;
      const { title, body, url, actions } = r;
      const results = await Promise.all(this.phones().map(async (p) => {
        const result = await this.sender(p, key, this.site, { id, title, body, url, actions }, Math.max(id.startsWith(TIMER) ? 10 : 60, Math.round((until - now) / 1000)));
        if (result === 'gone') this.removePhone(p.endpoint);
        return result;
      }));
      if (!results.includes('failed') || results.includes('sent')) continue;
      failed = true;
      // Answered or asked for again while sending: then that counts.
      const old = before.get(id);
      const row = this.one('SELECT due_at, sent_at FROM reminders WHERE id = ?', id);
      if (row?.due_at !== null || row.sent_at !== iso(now)) continue;
      if (old) this.put('reminders', { id, due_at: old.due_at, sent: old.sent, sent_at: old.sent_at });
      else this.sql.all('DELETE FROM reminders WHERE id = ?', id);
    }
    this.sql.all('DELETE FROM reminders WHERE due_at IS NULL AND sent_at < ?', iso(now - KEEP));
    if (failed) throw new Error('Reminders not sent');
  }
}

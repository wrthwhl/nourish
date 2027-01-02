// Claude speaks up by itself: the app looks for new problems a while after a change, and only asks Claude when there is one.
import { AHEAD, findProblems, newProblems, problemText, remember, type Known, type Problem } from '../shared/problems.ts';
import { addDays, today } from '../shared/plan.ts';
import { swissTime, type Reminder } from '../shared/reminders.ts';
import { ask, check, worstCost, type Client } from './ask.ts';
import { askContext, withoutSupplements, type App } from './ask-context.ts';
import { failed } from './claude.ts';
import type { ChangeView, Touched } from './plan.ts';
import { MODEL, type Purse } from './purse.ts';
import { StoreError, Tables, type Row, type Sql } from './tables.ts';

const MIN = 60_000;
/** How long to wait after a change. After unplanned food the rest of the day may have to change soon. */
const WAIT: Record<Touched, number> = { food: MIN, change: 10 * MIN, claude: 0 };
/** Questions a day. */
export const MOST = 5;
const KEEP = 30 * 86_400_000;
/** After this time nothing comes back any more, for example because the app was restarted meanwhile. */
const LOST = 5 * MIN;
/** Room for what is added to the first message when an answer is sent back. */
const MORE_LETTERS = 20_000;
/** Notifications only come between these times. */
const [FIRST, LAST] = ['08:00', '21:00'];
const iso = (ms: number) => new Date(ms).toISOString();

/** What Claude noticed: `why` are the problems, `change` its suggestion, if there is one. */
export type NoticeView = { id: string; why: string[]; text: string; change: ChangeView | null };

export class Notices extends Tables {
  private app: App;
  private client: Client | null;
  private purse: Purse;
  private running = false;
  constructor(sql: Sql, app: App, client: Client | null, purse: Purse) {
    super(sql);
    this.app = app;
    this.client = client;
    this.purse = purse;
    app.plan.onChange = (what) => this.touched(what);
  }

  // ---------- on the phone ----------

  private state = (): Row | undefined => this.one("SELECT * FROM notice_state WHERE id = 'state'");
  private save = (data: Row) => this.put('notice_state', { ...(this.state() ? {} : { active: 1, due_at: null, after: null, known: null }), id: 'state', ...data });
  active = (): boolean => !!(this.state()?.active ?? 1);
  /** Switched on again, it starts with a new look: what happened meanwhile is no news. */
  setActive(on: boolean) {
    this.save({ active: +on, due_at: null, after: null, known: null });
  }
  private on = (): boolean => this.active() && this.purse.ready();

  /** The one that waits for an answer from the user. */
  private open(): Row | undefined {
    const row = this.one("SELECT n.*, c.status FROM notices n LEFT JOIN plan_changes c ON c.id = n.change_id WHERE n.state = 'shown' ORDER BY n.created_at DESC, n.rowid DESC LIMIT 1");
    // Accepted or declined, also on another page: then it is over. So it is when its days have passed.
    return row && (!row.change_id || row.status === 'open') && problemsOf(row).some((p) => p.date >= today()) ? row : undefined;
  }
  view(): NoticeView | null {
    const row = this.on() ? this.open() : undefined;
    return row ? { id: row.id, why: problemsOf(row).map((p) => problemText(p, today())), text: row.answer, change: row.change_id && this.app.plan.suggestion(row.change_id) } : null;
  }
  /** Read, or declined. The same problem does not come back. */
  close(id: string) {
    const row = this.one("SELECT * FROM notices WHERE id = ? AND state = 'shown'", id);
    if (!row) throw new StoreError(404, 'This is no longer open');
    this.tx(() => this.end(row, 'closed'));
  }
  private end(row: Row, state: 'closed' | 'gone') {
    if (row.change_id && this.app.plan.suggestion(row.change_id)) {
      if (state === 'closed') this.app.plan.resolve(row.change_id, 'decline');
      else this.app.plan.withdraw(row.change_id);
    }
    this.put('notices', { id: row.id, state });
  }

  /** Food that expires today or tomorrow is worth a notification, at a decent time. */
  reminders(): Reminder[] {
    const row = this.on() ? this.open() : undefined;
    const soon = row && problemsOf(row).filter((p) => p.kind === 'expires' && p.date <= addDays(today(new Date(row.updated_at)), 1));
    if (!row || !soon?.length) return [];
    const said = Date.parse(row.updated_at);
    const day = today(new Date(said));
    const at = said < swissTime(day, FIRST) ? swissTime(day, FIRST) : said < swissTime(day, LAST) ? said : swissTime(addDays(day, 1), FIRST);
    const date = today(new Date(at));
    const left = soon.filter((p) => p.date >= date);
    return left.length ? [{ id: `notice/${row.id}`, times: [at], useful: swissTime(date, LAST) - at, later: 0, title: 'Use it up', body: [...left.map((p) => problemText(p, date)), row.answer].filter(Boolean).join('\n'), url: `/day/${date}`, actions: [] }] : [];
  }

  // ---------- after a change ----------

  /** Several changes in a row lead to one look. What Claude changed is only taken in: it has seen what comes of it. */
  private touched(what: Touched, now = Date.now()) {
    const row = this.state();
    if (!this.on()) {
      if (row?.known) this.save({ due_at: null, after: null, known: null });
      return;
    }
    const waiting = row?.due_at ? (row.after as Touched) : null;
    if (what === 'claude' && waiting && waiting !== 'claude') return;
    if (what === 'change' && waiting === 'food') return;
    this.save({ due_at: iso(now + WAIT[what]), after: what });
  }

  /** When there is something to do. */
  next(now = Date.now()): number | null {
    if (!this.on()) return null;
    const row = this.state();
    if (!row?.known || this.one("SELECT id FROM notices WHERE state = 'waiting' LIMIT 1")) return now;
    const lost = this.one("SELECT min(asked_at) AS at FROM notices WHERE state = 'asking'")?.at;
    const times = [row.due_at && Date.parse(row.due_at), lost && Date.parse(lost) + LOST].filter(Boolean);
    return times.length ? Math.min(...times) : null;
  }

  /** Looks or asks, never both at once: each has its own computing time. */
  async run(now = Date.now()): Promise<void> {
    if (this.running || !this.on()) return;
    this.running = true;
    try {
      // What the most would have cost stays counted: nobody knows whether it was paid.
      for (const row of this.all("SELECT * FROM notices WHERE state = 'asking' AND asked_at <= ?", iso(now - LOST))) this.fail(row);
      const row = this.one("SELECT * FROM notices WHERE state = 'waiting' ORDER BY created_at, rowid LIMIT 1");
      if (!row) {
        const state = this.state();
        if (!state?.known || (state.due_at && Date.parse(state.due_at) <= now)) this.tx(() => this.look(state));
        return;
      }
      // Marked before it goes out, so waking up twice does not pay twice.
      this.put('notices', { id: row.id, state: 'asking', asked_at: iso(now) });
      try {
        await this.ask(row);
      } catch (e) {
        const no = await failed(e);
        if (no) console.error(`Asking Claude about a problem: ${no.status ?? 'no connection'}`);
        else if (!(e instanceof StoreError)) console.error(e);
        this.fail(row);
      }
    } finally {
      this.running = false;
    }
  }

  private look(state: Row | undefined) {
    const from = today();
    const { days, found } = lookAhead(this.app);
    this.save({ known: JSON.stringify(remember(days, found)), due_at: null, after: null });
    const open = this.open();
    const still = open ? problemsOf(open).flatMap((p) => found.find((f) => f.id === p.id) ?? []) : [];
    if (open && !still.length) this.end(open, 'gone');
    if (!state?.known || state.after === 'claude') return;
    const old = this.all("SELECT n.problems, n.created_at, n.state, c.status, c.deleted_at AS replaced FROM notices n LEFT JOIN plan_changes c ON c.id = n.change_id");
    const declined = new Set(old.filter((r) => r.state === 'closed' || (r.state === 'shown' && r.status === 'declined' && !r.replaced)).flatMap((r) => problemsOf(r).map((p) => p.id)));
    const fresh = newProblems(found, JSON.parse(state.known) as Known, days).filter((p) => !declined.has(p.id));
    this.sql.all("DELETE FROM notices WHERE created_at < ? AND state NOT IN ('waiting', 'asking')", iso(Date.now() - KEEP));
    if (!fresh.length || this.purse.full() || old.filter((r) => today(new Date(r.created_at)) === from).length >= MOST) return;
    // One card at a time: the new one also covers what the open one is about.
    const problems = [...fresh, ...still.filter((p) => !fresh.some((f) => f.id === p.id))];
    this.put('notices', { id: crypto.randomUUID(), problems: JSON.stringify(problems), state: 'waiting', asked_at: null, answer: '', change_id: null });
  }

  /** Nothing is shown. After the next change the problem counts as new again. */
  private fail(row: Row) {
    this.tx(() => {
      this.put('notices', { id: row.id, state: 'failed' });
      const known = JSON.parse(this.state()?.known ?? 'null') as Known | null;
      if (!known) return;
      for (const p of problemsOf(row)) delete known.sizes[p.id];
      this.save({ known: JSON.stringify(known) });
    });
  }

  private async ask(row: Row): Promise<void> {
    const { app } = this;
    const clean = withoutSupplements(app.plan.supplements().supplements.map((s) => s.name));
    const { text, versions } = askContext(app, null);
    const question = noticed(problemsOf(row).map((p) => problemText(p, today())).filter(clean));
    const hold = this.purse.hold(worstCost(MODEL, text.length + question.length + MORE_LETTERS));
    const { answer, result } = await ask(this.purse.patient(this.client!), { model: MODEL, context: text, question, check: (a) => check(app, a, versions), may: hold.may, paid: hold.paid }).catch(async (e) => {
      // An answer that says no was not paid. Without one, nobody knows.
      if ((await failed(e))?.status) hold.back();
      throw e;
    });
    if (!answer || !result) return this.fail(row);
    const said = answer.text.trim();
    this.tx(() => {
      if (!said && !result.changes.length) return this.put('notices', { id: row.id, state: 'nothing' });
      const before = this.open();
      if (before) this.end(before, 'gone');
      const change = result.changes.length ? app.plan.propose(result.changes, said || 'A change that solves it', false) : null;
      this.put('notices', { id: row.id, state: 'shown', answer: said, change_id: change?.id ?? null });
    });
  }
}

/** The next days and what is wrong with them. */
export function lookAhead({ plan }: App) {
  const from = today();
  const to = addDays(from, AHEAD - 1);
  const weeks = [plan.week(from)];
  if (weeks[0]!.days.at(-1)!.date < to) weeks.push(plan.week(to));
  const days = weeks.flatMap((w) => w.days).filter((d) => d.date >= from && d.date <= to);
  return { days, found: findProblems(days, plan.kitchen(), from) };
}

const problemsOf = (row: Row) => JSON.parse(row.problems) as Problem[];
export const noticed = (problems: string[]) => `After a change by the user the app noticed:\n${problems.map((p) => `- ${p}`).join('\n')}\n\nIs there something worth suggesting?`;

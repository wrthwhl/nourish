// Which phones get reminders, what was sent, and what comes next. push.ts does the sending.
import * as z from 'zod';
import { isPushService, newKey, send, type Message, type Phone, type PushKey } from './push.ts';
import { StoreError, Tables, parse, type Sql } from './tables.ts';

const phoneSchema = z.object({
  endpoint: z.string().max(1000).refine(isPushService, 'not a known notification service'),
  p256dh: z.string().regex(/^[\w-]{87}$/),
  auth: z.string().regex(/^[\w-]{22}$/),
});
const answerSchema = z.object({ id: z.string(), action: z.enum(['done', 'later']) });

export type Reply = 'done' | 'later' | null;
export type RemindersView = { key: string; phones: string[]; test: { due_at: string | null; sent_at: string | null; answer: Reply; answered_at: string | null } | null };
type Sender = typeof send;

const TEST = 'test';
const TEST_IN = 15_000;
const TEST_LATER = 60_000;
const TEST_TTL = 600;
const iso = (ms: number) => new Date(ms).toISOString();

export class Reminders extends Tables {
  private site: string;
  private sender: Sender;
  constructor(sql: Sql, site: string, sender: Sender = send) {
    super(sql);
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
    return { key: (await this.key()).public, phones: this.phones().map((p) => p.endpoint), test: (test as RemindersView['test']) ?? null };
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

  answer(input: unknown, now = Date.now()) {
    const { id, action } = parse(answerSchema, input);
    const old = this.one('SELECT * FROM reminders WHERE id = ?', id);
    if (!old) throw new StoreError(404, 'No such reminder');
    this.put('reminders', { id, answer: action, answered_at: iso(now), due_at: action === 'later' ? iso(now + TEST_LATER) : null });
  }

  /** When the app has to wake up next. */
  next(): number | null {
    const at = this.one('SELECT min(due_at) AS at FROM reminders WHERE due_at IS NOT NULL')?.at;
    return at ? Date.parse(at) : null;
  }

  /** Sends what is due. Each reminder is marked before it is sent, so waking up twice does not send it twice. */
  async run(now = Date.now()): Promise<void> {
    const due = this.all('SELECT id, due_at, sent FROM reminders WHERE due_at <= ?', iso(now));
    if (!due.length) return;
    for (const r of due) this.put('reminders', { id: r.id, due_at: null, sent: r.sent + 1, sent_at: iso(now) });
    const key = await this.key();
    const failed: typeof due = [];
    for (const r of due) {
      const results = await Promise.all(this.phones().map(async (p) => {
        const result = await this.sender(p, key, this.site, message(r.id), TEST_TTL);
        if (result === 'gone') this.removePhone(p.endpoint);
        return result;
      }));
      if (results.includes('failed') && !results.includes('sent')) failed.push(r);
    }
    if (!failed.length) return;
    for (const r of failed) {
      // Answered or asked for again while sending: then that counts.
      if (this.one('SELECT due_at FROM reminders WHERE id = ?', r.id)?.due_at === null) this.put('reminders', { id: r.id, due_at: r.due_at, sent: r.sent, sent_at: null });
    }
    throw new Error('Reminders not sent');
  }
}

const message = (id: string): Message => ({
  id, title: 'Test reminder', body: 'It works. Try the buttons.', url: '/reminders',
  actions: [{ action: 'done', title: 'Done' }, { action: 'later', title: 'Later' }],
});

// Questions to Claude about a meal: kept, asked in the background, and the answer becomes a suggestion. ask.ts does the asking.
import * as z from 'zod';
import { today } from '../shared/plan.ts';
import { failed } from './claude.ts';
import { ask, check, worstCost, type Answer, type Client, type Model } from './ask.ts';
import { askContext, withoutSupplements, type App } from './ask-context.ts';
import type { ChangeView } from './plan.ts';
import { StoreError, Tables, parse, type Row, type Sql } from './tables.ts';

export const MODEL: Model = 'claude-sonnet-5-6';
/** How often you can write back. */
const REPLIES = 5;
const KEEP = 30 * 86_400_000;
/** After this time nothing comes back any more, for example because the app was restarted meanwhile. */
const LOST = 5 * 60_000;
/** Room for what is added to the first message when an answer is sent back. */
const MORE_LETTERS = 20_000;
/** Overloaded, or a moment too fast: nothing was paid, so it is tried again. */
const WAITS = [2000, 6000];
const iso = (ms: number) => new Date(ms).toISOString();

const askSchema = z.object({
  meal_id: z.string(),
  question: z.string().trim().min(1, 'Write a question first').max(500, 'Please keep it shorter'),
  /** The first question this one writes back to. */
  thread: z.string().nullable().default(null),
  at_step: z.string().max(1000).default(''),
});
const settingsSchema = z.object({ active: z.boolean(), limit_usd: z.number().min(0).max(100) });
export type AskSettings = z.infer<typeof settingsSchema>;

export type Turn = { id: string; question: string; state: 'waiting' | 'asking' | 'answered' | 'failed'; text: string; problem: string | null };
/** `ready`: Claude can be asked. `full`: the monthly limit is reached. `turns` are the questions of the open conversation. */
export type AskView = { ready: boolean; full: boolean; turns: Turn[]; may_reply: boolean; change: ChangeView | null };
export type ClaudeView = AskSettings & { key: boolean; used_usd: number; full: boolean };

export class Asks extends Tables {
  private app: App;
  private client: Client | null;
  private wait: (ms: number) => Promise<unknown>;
  private running = false;
  /** Without a client there is no key, and the app works without Claude. */
  constructor(sql: Sql, app: App, client: Client | null, wait = (ms: number): Promise<unknown> => new Promise((ok) => setTimeout(ok, ms))) {
    super(sql);
    this.app = app;
    this.client = client;
    this.wait = wait;
  }

  // ---------- settings and costs ----------

  private settings(): AskSettings {
    const row = this.one("SELECT active, limit_usd FROM ask_settings WHERE id = 'settings'");
    return row ? { active: !!row.active, limit_usd: row.limit_usd } : { active: true, limit_usd: 20 };
  }
  saveSettings(input: unknown) {
    const { active, limit_usd } = { ...this.settings(), ...parse(settingsSchema.partial().strict(), input) };
    this.put('ask_settings', { id: 'settings', active: +active, limit_usd });
  }
  overview(): ClaudeView {
    return { ...this.settings(), key: !!this.client, used_usd: this.used(), full: this.full() };
  }
  private used = (month = today().slice(0, 7)): number => this.one('SELECT usd FROM ask_costs WHERE id = ?', month)?.usd ?? 0;
  private pay(month: string, usd: number) {
    this.put('ask_costs', { id: month, usd: Math.max(0, this.used(month) + usd) });
  }
  /** Whether even a usual question no longer fits into this month. The exact check comes before every try. */
  private full = () => this.used() + worstCost(MODEL, MORE_LETTERS) > this.settings().limit_usd;

  // ---------- on the phone ----------

  view(meal_id: string): AskView {
    const { active } = this.settings();
    const last = this.one('SELECT * FROM asks WHERE meal_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', meal_id);
    const change = last?.change_id ? this.app.plan.suggestion(last.change_id) : null;
    // Accepted or declined, also on another page: then it is over.
    const open = last && !last.closed && (!last.change_id || change);
    const rows = open ? this.all('SELECT * FROM asks WHERE thread = ? ORDER BY created_at, rowid', last.thread) : [];
    return {
      ready: !!this.client && active, full: this.full(), may_reply: rows.length <= REPLIES, change: open ? change : null,
      turns: rows.map((r) => ({ id: r.id, question: r.question, state: r.state, text: r.answer ? (JSON.parse(r.answer) as Answer).text : '', problem: r.problem })),
    };
  }

  /** Only keeps the question. `run` asks it, because the phone may be locked by then. */
  add(input: unknown): string {
    const { meal_id, question, thread, at_step } = parse(askSchema, input);
    if (!this.client) throw new StoreError(400, 'Claude is not set up yet');
    if (!this.settings().active) throw new StoreError(400, 'Claude is turned off');
    if (this.full()) throw new StoreError(400, 'The limit for this month is reached');
    const { plan } = this.app;
    const meal = plan.meal(meal_id);
    if (meal.eaten) throw new StoreError(400, `This meal is already ${meal.eaten.status}`);
    // Rather one question refused than one medicine sent.
    if (!withoutSupplements(plan.supplements().supplements.map((s) => s.name))(question)) throw new StoreError(400, 'Supplements and medicines are never sent to Claude. Ask without them');
    const last = this.one('SELECT * FROM asks WHERE meal_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', meal_id);
    if (last && (last.state === 'waiting' || last.state === 'asking')) throw new StoreError(409, 'Claude is still thinking about your last question');
    if (thread && (last?.thread !== thread || last.closed)) throw new StoreError(409, 'This conversation is over. Ask a new question');
    if (thread && this.all('SELECT id FROM asks WHERE thread = ?', thread).length > REPLIES) throw new StoreError(400, 'That was enough back and forth. Ask a new question');
    // The new answer replaces what was suggested before.
    if (last?.change_id && plan.suggestion(last.change_id)) plan.resolve(last.change_id, 'decline');
    const id = crypto.randomUUID();
    this.put('asks', { id, meal_id, thread: thread ?? id, question, at_step, state: 'waiting', asked_at: null, answer: null, problem: null, change_id: null, closed: 0 });
    return id;
  }

  /** Read, and nothing to do about it. */
  close(id: string) {
    const row = this.one('SELECT * FROM asks WHERE id = ?', id);
    if (!row) throw new StoreError(404, 'No such question');
    if (row.state === 'waiting' || row.state === 'asking') throw new StoreError(409, 'Claude is still thinking');
    if (row.change_id && this.app.plan.suggestion(row.change_id)) this.app.plan.resolve(row.change_id, 'decline');
    this.put('asks', { id, closed: 1 });
  }

  // ---------- in the background ----------

  /** When there is something to do: now for a new question, later to give up on one that got lost. */
  next(now = Date.now()): number | null {
    if (this.one("SELECT id FROM asks WHERE state = 'waiting' LIMIT 1")) return now;
    const lost = this.one("SELECT min(asked_at) AS at FROM asks WHERE state = 'asking'")?.at;
    return lost ? Date.parse(lost) + LOST : null;
  }

  /** Asks what is waiting. Each question is marked before it goes out, so waking up twice does not pay twice. */
  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // What the most would have cost stays counted: nobody knows whether it was paid.
      for (const { id } of this.all("SELECT id FROM asks WHERE state = 'asking' AND asked_at <= ?", iso(Date.now() - LOST))) this.fail(id, 'The answer got lost. Ask again');
      for (let row; (row = this.one("SELECT * FROM asks WHERE state = 'waiting' ORDER BY created_at, rowid LIMIT 1")); ) {
        this.put('asks', { id: row.id, state: 'asking', asked_at: iso(Date.now()) });
        try {
          await this.answer(row);
        } catch (e) {
          const no = await failed(e);
          if (no) console.error(`Asking Claude: ${no.status ?? 'no connection'}`);
          else if (!(e instanceof StoreError)) console.error(e);
          this.fail(row.id, e instanceof StoreError ? e.message : no ? reasonOf(no) : 'Something went wrong. Try again later');
        }
      }
      const old = iso(Date.now() - KEEP);
      if (this.one("SELECT id FROM asks WHERE created_at < ? AND state IN ('answered', 'failed') LIMIT 1", old)) this.sql.all("DELETE FROM asks WHERE created_at < ? AND state IN ('answered', 'failed')", old);
    } finally {
      this.running = false;
    }
  }
  private fail(id: string, problem: string) {
    this.put('asks', { id, state: 'failed', problem });
  }

  private async answer(row: Row): Promise<void> {
    const { app } = this;
    const { text, versions } = askContext(app, row.meal_id);
    const question = this.conversation(row);
    const month = today().slice(0, 7);
    const most = worstCost(MODEL, text.length + question.length + MORE_LETTERS);
    // While Claude is asked, the most it can cost counts, so the limit also holds if the app stops in between.
    let held = false;
    const back = () => {
      if (held) this.pay(month, -most);
      held = false;
    };
    const reply = await ask(this.patient(this.client!), {
      model: MODEL, context: text, question, check: (a) => check(app, a, versions),
      may: () => (held = this.settings().active && this.used(month) + most <= this.settings().limit_usd) && (this.pay(month, most), true),
      paid: (usd) => {
        back();
        this.pay(month, usd);
      },
    }).catch(async (e) => {
      // An answer that says no was not paid. Without one, nobody knows.
      if ((await failed(e))?.status) back();
      throw e;
    });
    const { answer, result, problem } = reply;
    if (!answer || !result) return this.fail(row.id, `${problem ?? 'No answer'}${problem?.endsWith('again') ? '' : '. Try again, or say it in other words'}`);
    const said = answer.text.trim();
    const change = result.changes.length ? app.plan.propose(result.changes, said || 'A change to this meal', false) : null;
    this.put('asks', { id: row.id, state: 'answered', answer: JSON.stringify({ ...answer, text: said || (change ? '' : 'It is fine as it is.') }), change_id: change?.id ?? null });
  }

  /** The question, with what was said before as plain text. */
  private conversation(row: Row): string {
    const before = this.all("SELECT * FROM asks WHERE thread = ? AND id != ? AND state = 'answered' ORDER BY created_at, rowid", row.thread, row.id);
    return [
      ...before.flatMap((r) => [`Earlier the user asked: ${r.question}`, `You answered${r.change_id ? ', and the user has not accepted it' : ''}: ${r.answer}`]),
      ...(row.at_step ? [`The user is cooking this meal right now and is at this step: "${row.at_step}". The steps before it are done.`] : []),
      `${before.length ? 'Now the user writes' : 'The user asks'}: ${row.question}`,
    ].join('\n\n');
  }

  private patient(client: Client): Client {
    const create = async (...args: Parameters<Client['beta']['messages']['create']>) => {
      for (const ms of WAITS) {
        try {
          return await client.beta.messages.create(...args);
        } catch (e) {
          const status = (await failed(e))?.status;
          if (status !== 429 && !(status && status >= 500)) throw e;
          await this.wait(ms);
        }
      }
      return client.beta.messages.create(...args);
    };
    return { beta: { messages: { create } } } as unknown as Client;
  }
}

function reasonOf({ status }: { status?: number }): string {
  if (status === 401 || status === 403) return 'The key for Claude is not accepted';
  if (status === 400 || status === 402) return 'Claude refused the question. Maybe there are no credits left';
  if (status === 429 || (status && status >= 500)) return 'Claude is busy. Try again later';
  return 'Claude cannot be reached. Try again later';
}

// What Claude may cost: the switch, the monthly limit and what was used. Also how patiently it is asked.
import * as z from 'zod';
import { today } from '../shared/plan.ts';
import { worstCost, type Client, type Model } from './ask.ts';
import { failed } from './claude.ts';
import { StoreError, Tables, parse, type Sql } from './tables.ts';

export const MODEL: Model = 'claude-sonnet-5-6';
/** About the length of a usual question with everything Claude gets to see. */
const USUAL_LETTERS = 20_000;
/** Overloaded, or a moment too fast: nothing was paid, so it is tried again. */
const WAITS = [2000, 6000];

const settingsSchema = z.object({ active: z.boolean(), limit_usd: z.number().min(0).max(100) });
export type AskSettings = z.infer<typeof settingsSchema>;
/** `notices`: Claude speaks up by itself, see notices.ts. */
export type ClaudeView = AskSettings & { key: boolean; used_usd: number; full: boolean; notices: boolean };

export class Purse extends Tables {
  private key: boolean;
  private wait: (ms: number) => Promise<unknown>;
  constructor(sql: Sql, key: boolean, wait = (ms: number): Promise<unknown> => new Promise((ok) => setTimeout(ok, ms))) {
    super(sql);
    this.key = key;
    this.wait = wait;
  }

  private settings(): AskSettings {
    const row = this.one("SELECT active, limit_usd FROM ask_settings WHERE id = 'settings'");
    return row ? { active: !!row.active, limit_usd: row.limit_usd } : { active: true, limit_usd: 20 };
  }
  saveSettings(input: unknown) {
    const { active, limit_usd } = { ...this.settings(), ...parse(settingsSchema.partial().strict(), input) };
    this.put('ask_settings', { id: 'settings', active: +active, limit_usd });
  }
  overview(): Omit<ClaudeView, 'notices'> {
    return { ...this.settings(), key: this.key, used_usd: this.used(), full: this.full() };
  }
  /** Whether there is a key and Claude is switched on. */
  ready = (): boolean => this.key && this.settings().active;
  /** Whether even a usual question no longer fits into this month. The exact check comes before every try. */
  full = (): boolean => this.used() + worstCost(MODEL, USUAL_LETTERS) > this.settings().limit_usd;
  /** Throws the reason when Claude cannot be asked now. */
  mayAsk() {
    if (!this.key) throw new StoreError(400, 'Claude is not set up yet');
    if (!this.settings().active) throw new StoreError(400, 'Claude is turned off');
    if (this.full()) throw new StoreError(400, 'The limit for this month is reached');
  }

  private used = (month = today().slice(0, 7)): number => this.one('SELECT usd FROM ask_costs WHERE id = ?', month)?.usd ?? 0;
  private pay(month: string, usd: number) {
    this.put('ask_costs', { id: month, usd: Math.max(0, this.used(month) + usd) });
  }
  /** While Claude is asked, the most it can cost counts, so the limit also holds if the app stops in between. */
  hold(most: number) {
    const month = today().slice(0, 7);
    let held = false;
    const back = () => {
      if (held) this.pay(month, -most);
      held = false;
    };
    return {
      /** Asked before every try. False: it does not fit, or Claude was switched off. */
      may: () => {
        const { active, limit_usd } = this.settings();
        held = active && this.used(month) + most <= limit_usd;
        if (held) this.pay(month, most);
        return held;
      },
      paid: (usd: number) => {
        back();
        this.pay(month, usd);
      },
      /** Nothing was paid. */
      back,
    };
  }

  patient(client: Client): Client {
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

export function reasonOf({ status }: { status?: number }): string {
  if (status === 401 || status === 403) return 'The key for Claude is not accepted';
  if (status === 400 || status === 402) return 'Claude refused the question. Maybe there are no credits left';
  if (status === 429 || (status && status >= 500)) return 'Claude is busy. Try again later';
  return 'Claude cannot be reached. Try again later';
}

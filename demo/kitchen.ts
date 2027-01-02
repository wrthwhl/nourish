// The whole app without a server: SQLite as WebAssembly and the made-up kitchen, inside the visitor's page.
import sqlite3InitModule, { type Database } from '@sqlite.org/sqlite-wasm';
import { reply } from '../scripts/made-up-claude.ts';
import { demo } from '../scripts/demo-data.ts';
import { createApp } from '../server/app.ts';
import type { Client } from '../server/ask.ts';
import { Notices } from '../server/notices.ts';
import { open } from '../server/plan.ts';
import { Purse } from '../server/purse.ts';
import { Receipts } from '../server/receipts.ts';
import { Reminders } from '../server/reminders.ts';
import type { Sql } from '../server/tables.ts';
import { Talk } from '../server/talk.ts';
import { today } from '../shared/plan.ts';

const sqlite = await sqlite3InitModule();

export class PageSql implements Sql {
  db: Database;
  constructor(schema: string, saved?: Uint8Array) {
    this.db = new sqlite.oo1.DB(':memory:');
    if (saved) {
      const p = sqlite.wasm.allocFromTypedArray(saved);
      const { SQLITE_DESERIALIZE_FREEONCLOSE: free, SQLITE_DESERIALIZE_RESIZEABLE: grow } = sqlite.capi;
      this.db.checkRc(sqlite.capi.sqlite3_deserialize(this.db.pointer!, 'main', p, saved.byteLength, saved.byteLength, free | grow));
    }
    this.db.exec('PRAGMA foreign_keys = ON');
    this.db.exec(schema);
  }
  all(sql: string, ...args: any[]) {
    return this.db.exec({ sql, bind: args.length ? args : undefined, rowMode: 'object', returnValue: 'resultRows' }) as Record<string, any>[];
  }
  private depth = 0;
  /** One inside another takes back only its own part when it fails, as on Cloudflare. */
  tx<T>(fn: () => T): T {
    const [start, end, back] = this.depth ? ['SAVEPOINT inner_tx', 'RELEASE inner_tx', 'ROLLBACK TO inner_tx; RELEASE inner_tx'] : ['BEGIN', 'COMMIT', 'ROLLBACK'];
    this.db.exec(start);
    this.depth++;
    try {
      const out = fn();
      this.db.exec(end);
      return out;
    } catch (e) {
      this.db.exec(back);
      throw e;
    } finally {
      this.depth--;
    }
  }
  get changes() {
    return Number(sqlite.capi.sqlite3_total_changes(this.db.pointer!));
  }
  copy(): Uint8Array {
    return sqlite.capi.sqlite3_js_db_export(this.db.pointer!);
  }
}

const TIMES: Record<string, string> = { breakfast: '07:30', coffee: '09:00', lunch: '12:30', snack: '16:00' };
/** Ticks meals of today. Never later than now: a meal still to come would take from what is bought in between. */
export const eatenBefore = (slots: string[], now = Date.now()) => slots.map((slot, i) => {
  const at = Math.min(Date.parse(`${today()}T${TIMES[slot]}:00`), now - (slots.length - i) * 60_000);
  return { kind: 'eaten', id: `${today()}-${slot}`, data: { status: 'eaten', at: new Date(at).toISOString() } };
});

/** `thinks` is how long the made-up Claude takes, `fill` changes the new kitchen before anybody sees it. */
export function kitchen({ schema, saved, thinks = 1500, fill }: { schema: string; saved?: Uint8Array; thinks?: number; fill?: (parts: ReturnType<typeof open>) => void }) {
  const sql = new PageSql(schema, saved);
  const parts = open(sql);
  if (!saved) sql.tx(() => {
    demo(parts.store, parts.plan);
    fill?.(parts);
  });
  const create = async (r: any) => {
    await new Promise((ok) => setTimeout(ok, thinks));
    return reply(r);
  };
  const client = { beta: { messages: { create } } } as unknown as Client;
  const reminders = new Reminders(sql, parts.plan, 'https://nourish.example.com');
  const purse = new Purse(sql, true);
  const notices = new Notices(sql, parts, client, purse);
  reminders.notices = () => notices.reminders();
  const talk = new Talk(sql, parts, client, purse, notices);
  const app = createApp({ ...parts, reminders, notices, talk, purse, receipts: new Receipts(sql, parts, client, purse) }, null);
  /** What the server does by itself: Claude's answers and looking for problems. Reminders need a real server. */
  const run = async () => {
    await talk.run();
    await notices.run();
  };
  return { sql, ...parts, fetch: (req: Request) => app.fetch(req) as Promise<Response>, run };
}

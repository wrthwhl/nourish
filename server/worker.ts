// The start file for Cloudflare: checks who is asking, then hands over to the one database object.
import { DurableObject } from 'cloudflare:workers';
import { createApp } from './app.ts';
import { whoIs, type AuthSettings } from './auth.ts';
import type { Sql } from './db.ts';
import { claude, type ClaudeSettings } from './claude.ts';
import { Notices } from './notices.ts';
import { open } from './plan.ts';
import { Purse } from './purse.ts';
import { Receipts } from './receipts.ts';
import { Reminders } from './reminders.ts';
import type { Ear } from './speech.ts';
import { Watched } from './tables.ts';
import { Talk } from './talk.ts';
import schema from './schema.sql';

type Env = AuthSettings & ClaudeSettings & {
  DB: DurableObjectNamespace;
  /** Turns speech into text. */
  AI?: Ear;
  HOST: string;
  /** Where the data is stored, "eu". Empty only in local tests, which do not support it. */
  REGION?: string;
};

export class CloudSql implements Sql {
  private storage: DurableObjectStorage;
  constructor(storage: DurableObjectStorage) {
    this.storage = storage;
    storage.sql.exec(schema);
  }
  all(sql: string, ...args: any[]) {
    return this.storage.sql.exec(sql, ...args).toArray();
  }
  tx<T>(fn: () => T): T {
    return this.storage.transactionSync(fn);
  }
}

export class Nourish extends DurableObject<Env> {
  private app: ReturnType<typeof createApp>;
  private reminders: Reminders;
  private notices: Notices;
  private talk: Talk;
  private sql: Watched;
  /** The writes there were when the next alarm was last worked out. */
  private woken = -1;
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const sql = this.sql = new Watched(new CloudSql(ctx.storage));
    const parts = open(sql);
    this.reminders = new Reminders(sql, parts.plan, `https://${env.HOST}`);
    const client = claude(env);
    const purse = new Purse(sql, !!client);
    this.notices = new Notices(sql, parts, client, purse);
    this.reminders.notices = () => this.notices.reminders();
    this.talk = new Talk(sql, parts, client, purse, this.notices);
    this.app = createApp({ ...parts, reminders: this.reminders, notices: this.notices, talk: this.talk, purse, receipts: new Receipts(sql, parts, client, purse), ear: env.AI }, [env.HOST]);
  }
  async fetch(req: Request) {
    const res = await this.app.fetch(req);
    // Only a change can move the next alarm. Claude's questions are POST requests too.
    if (req.method !== 'GET' && this.sql.writes !== this.woken) await this.wake();
    return res;
  }
  /** Cloudflare calls this at the time set in wake, for reminders, for talking to Claude and to look for new problems. After a failure it tries again every minute, as long as the reminder is still useful. */
  async alarm() {
    let earliest = 0;
    try {
      await this.reminders.run();
    } catch (e) {
      console.error((e as Error).message);
      earliest = Date.now() + 60_000;
    }
    // Waiting for Claude takes no computing time. A reminder that gets due meanwhile comes right after it.
    for (const claude of [this.talk, this.notices]) try {
      // Talking goes on with the next alarm after each round, so every round has its own computing time.
      await claude.run();
    } catch (e) {
      console.error((e as Error).message);
    }
    await this.wake(earliest);
  }
  private async wake(earliest = 0) {
    const { writes } = this.sql;
    const next = this.reminders.next();
    const times = [next === null ? null : Math.max(next, earliest), this.notices.next(), this.talk.next()].filter((t) => t !== null);
    const at = times.length ? Math.min(...times) : null;
    const set = await this.ctx.storage.getAlarm();
    if (at === null) {
      if (set !== null) await this.ctx.storage.deleteAlarm();
    } else if (at !== set) await this.ctx.storage.setAlarm(at);
    this.woken = writes;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (!(await whoIs(req, env))) return Response.json({ error: 'Not logged in' }, { status: 401 });
    const db = env.REGION ? env.DB.jurisdiction(env.REGION) : env.DB;
    return db.get(db.idFromName('main')).fetch(req);
  },
};

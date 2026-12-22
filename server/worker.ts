// The start file for Cloudflare: checks who is asking, then hands over to the one database object.
import { DurableObject } from 'cloudflare:workers';
import { createApp } from './app.ts';
import { whoIs, type AuthSettings } from './auth.ts';
import type { Sql } from './db.ts';
import { open } from './plan.ts';
import schema from './schema.sql';

type Env = AuthSettings & {
  DB: DurableObjectNamespace;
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
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.app = createApp(open(new CloudSql(ctx.storage)), [env.HOST]);
  }
  fetch(req: Request) {
    return this.app.fetch(req);
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (!(await whoIs(req, env))) return Response.json({ error: 'Not logged in' }, { status: 401 });
    const db = env.REGION ? env.DB.jurisdiction(env.REGION) : env.DB;
    return db.get(db.idFromName('main')).fetch(req);
  },
};

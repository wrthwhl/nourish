// The database on a normal computer: one SQLite file. Used for tests and local runs.
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Sql } from './db.ts';

export class FileSql implements Sql {
  db: DatabaseSync;
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  }
  all(sql: string, ...args: any[]) {
    return this.db.prepare(sql).all(...args) as Record<string, any>[];
  }
  private depth = 0;
  /** One inside another takes back only its own part when it fails, as on Cloudflare. */
  tx<T>(fn: () => T): T {
    const [start, end, back] = this.depth ? ['SAVEPOINT inner', 'RELEASE inner', 'ROLLBACK TO inner; RELEASE inner'] : ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'];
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
  close() {
    this.db.close();
  }
  /** Writes one copy per day into the folder and keeps the newest `keep`. */
  backup(folder: string, day = new Date().toISOString().slice(0, 10), keep = 14): string {
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `nourish-${day}.db`);
    rmSync(file, { force: true });
    this.db.prepare('VACUUM INTO ?').run(file);
    const old = readdirSync(folder).filter((f) => /^nourish-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -keep);
    for (const f of old) rmSync(join(folder, f));
    return file;
  }
}

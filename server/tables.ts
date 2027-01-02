// What every part of the database code shares: errors, transactions, versions and soft deletes.
import type * as z from 'zod';

export class StoreError extends Error {
  status: 400 | 404 | 409 | 503;
  constructor(status: 400 | 404 | 409 | 503, message: string) {
    super(message);
    this.status = status;
  }
}

export type Row = Record<string, any>;

/** The few database functions the store needs. One version for a normal computer, one for Cloudflare. */
export interface Sql {
  all(sql: string, ...args: any[]): Record<string, any>[];
  /** Runs fn completely or not at all. */
  tx<T>(fn: () => T): T;
}

/** Notices every write, so what was calculated can be kept until then. */
export class Watched implements Sql {
  writes = 0;
  /** Those that may have changed recipes or ingredients. */
  recipeWrites = 0;
  private sql: Sql;
  constructor(sql: Sql) {
    this.sql = sql;
  }
  all(sql: string, ...args: any[]) {
    if (!/^\s*SELECT\b/i.test(sql)) {
      this.writes++;
      if (/^\s*(INSERT INTO|UPDATE)\s+(recipes|components|recipe_items|item_ranges|steps|step_components|step_work|ingredients|shop_sections|undated_foods|sliced_foods)\b/i.test(sql) || !/^\s*(INSERT INTO|UPDATE)\b/i.test(sql)) this.recipeWrites++;
    }
    return this.sql.all(sql, ...args);
  }
  tx<T>(fn: () => T): T {
    try {
      return this.sql.tx(fn);
    } catch (e) {
      // Undone again: what was read in between is wrong too.
      this.writes++;
      this.recipeWrites++;
      throw e;
    }
  }
}

export class Tables {
  protected sql: Sql;

  constructor(sql: Sql) {
    this.sql = sql;
  }

  protected all(sql: string, ...args: any[]): Row[] {
    return this.sql.all(sql, ...args);
  }
  protected one(sql: string, ...args: any[]): Row | undefined {
    return this.sql.all(sql, ...args)[0];
  }

  protected tx<T>(fn: () => T): T {
    return this.sql.tx(fn);
  }

  /** Keeps what `make` returns until the next write, or until the key is another one. What it returns must not be changed. */
  protected kept<T>(kind: 'writes' | 'recipeWrites', make: () => T, key = () => ''): () => T {
    let at: string | undefined;
    let value: T;
    return () => {
      const now = this.sql instanceof Watched ? `${this.sql[kind]} ${key()}` : undefined;
      if (now === undefined || now !== at) {
        value = make();
        at = now;
      }
      return value;
    };
  }

  /** Refuses a save that is based on an outdated version. */
  protected nextVersion(table: string, id: string, base: number | null, name: string): number {
    const row = this.one(`SELECT version, deleted_at FROM ${table} WHERE id = ?`, id);
    if (!row || row.deleted_at) {
      if (base !== null) throw new StoreError(404, `"${id}" does not exist. Leave out base_version to create it.`);
      return (row?.version ?? 0) + 1;
    }
    if (base === null) throw new StoreError(409, `"${id}" already exists (version ${row.version}). Read it first, then save with base_version.`);
    if (base !== row.version) throw new StoreError(409, `${name} was changed meanwhile: your change is based on version ${base}, it is now at ${row.version}. Read it again.`);
    return row.version + 1;
  }

  /** Inserts or updates a row. updated_at only moves when something changed. */
  protected put(table: string, row: Row) {
    const now = new Date().toISOString();
    const old = this.one(`SELECT * FROM ${table} WHERE id = ?`, row.id);
    const cols = Object.keys(row);
    if (!old) {
      const all = [...cols, 'created_at', 'updated_at'];
      this.sql.all(`INSERT INTO ${table} (${all.map(quote).join(', ')}) VALUES (${all.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]), now, now);
    } else if (old.deleted_at || cols.some((c) => old[c] !== row[c])) {
      this.sql.all(`UPDATE ${table} SET ${cols.map((c) => `${quote(c)} = ?`).join(', ')}, updated_at = ?, deleted_at = NULL WHERE id = ?`, ...cols.map((c) => row[c]), now, row.id);
    }
  }

  protected replace(table: string, where: string, arg: string, rows: Row[]) {
    const keep = new Set(rows.map((r) => r.id));
    for (const old of this.all(`SELECT id FROM ${table} WHERE deleted_at IS NULL AND ${where}`, arg)) if (!keep.has(old.id)) this.markDeleted(table, old.id);
    for (const r of rows) this.put(table, r);
  }

  protected markDeleted(table: string, id: string) {
    const now = new Date().toISOString();
    this.sql.all(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`, now, now, id);
  }
}

const quote = (c: string) => `"${c}"`;

export function clean<T>(row: Row, ...drop: string[]): T {
  const out: Row = {};
  for (const k in row) if (k !== 'deleted_at' && !drop.includes(k)) out[k] = row[k];
  return out as T;
}

export function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw new StoreError(400, r.error.issues.map((i) => `${i.path.join('.') || 'record'}: ${i.message}`).join('; '));
}

// Runs the store and amounts tests, plus checks of the engine itself, inside Cloudflare's version of SQLite.
import assert from 'node:assert/strict';
import { DurableObject } from 'cloudflare:workers';
import { test, tests } from './node-test.ts';
import { current, emptySql } from './sql.ts';
import '../store.test.ts';
import '../amounts.test.ts';
import '../plan.test.ts';
import '../prep.test.ts';
import '../today.test.ts';
import '../stock.test.ts';
import '../shopping.test.ts';
import '../log.test.ts';
import '../back.test.ts';
import '../together.test.ts';
import '../reminders.test.ts';
import '../timers.test.ts';
import '../ask.test.ts';
import '../notices.test.ts';
import '../talk.test.ts';

const add = (id: string, kcal: unknown, state = 'raw') => emptySqlOnce().all(
  "INSERT INTO ingredients (id, name, kcal, values_state, source, loss_notes, version, created_at, updated_at) VALUES (?, 'x', ?, ?, '', '', 1, '', '')", id, kcal, state);
let sql: ReturnType<typeof emptySql> | undefined;
const emptySqlOnce = () => (sql ??= emptySql());

test('engine: wrong types and values are refused', () => {
  assert.throws(() => add('a', 'text'));
  assert.throws(() => add('a', 1, 'nonsense'));
});
test('engine: links to missing records are refused', () => {
  assert.throws(() => emptySqlOnce().all("INSERT INTO steps (id, recipe_id, position, title, text, phase, created_at, updated_at) VALUES ('s', 'missing', 0, '', '', 'store', '', '')"), /FOREIGN KEY/);
});
test('engine: a failed save is undone', () => {
  assert.throws(() => emptySqlOnce().tx(() => {
    add('b', 1);
    throw new Error('stop');
  }), /stop/);
  assert.equal(emptySqlOnce().all("SELECT * FROM ingredients WHERE id = 'b'").length, 0);
});

export class Tests extends DurableObject {
  async fetch() {
    current.storage = this.ctx.storage;
    const results = [];
    for (const [name, run, before] of tests) {
      try {
        sql = undefined;
        await before();
        await run();
        results.push({ name });
      } catch (e) {
        results.push({ name, error: String((e as Error).stack) });
      }
    }
    return Response.json(results);
  }
}

export default { fetch: (req: Request, env: { DB: DurableObjectNamespace }) => env.DB.get(env.DB.idFromName('t')).fetch(req) };

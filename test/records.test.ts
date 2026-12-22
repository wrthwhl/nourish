import { serve } from '@hono/node-server';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMissing, connect, differences, readAll } from '../scripts/records.ts';
import { createApp } from '../server/app.ts';
import { Store } from '../server/db.ts';
import { seed } from './fixtures.ts';
import { emptySql } from './sql.ts';

test('a backup restores everything into an empty app and never overwrites', async (t) => {
  const start = async (store: Store) => {
    let server!: ReturnType<typeof serve>;
    const port = await new Promise<number>((ok) => (server = serve({ fetch: createApp(store, ['127.0.0.1']).fetch, port: 0, hostname: '127.0.0.1' }, (i) => ok(i.port))));
    const c = await connect(`http://127.0.0.1:${port}`);
    t.after(async () => {
      await c.close();
      server.close();
    });
    return c;
  };
  const full = new Store(emptySql());
  seed(full);
  const empty = new Store(emptySql());
  const [from, to] = [await start(full), await start(empty)];

  const backup = JSON.parse(JSON.stringify(await readAll(from)));
  assert.equal(backup.ingredients.length, 3);
  assert.deepEqual(backup.recipes.map((r: { id: string }) => r.id), ['cooked-lentils', 'egg-lentils']); // components first
  assert.equal((await addMissing(to, backup)).added.length, 5);
  assert.deepEqual(differences(backup, await readAll(to)), []);
  assert.deepEqual(empty.viewRecipe('egg-lentils').macros_per_serving, full.viewRecipe('egg-lentils').macros_per_serving);

  empty.saveRecipe({ id: 'egg-lentils', notes: 'newer' }, 1);
  assert.equal((await addMissing(to, backup)).skipped.length, 5);
  assert.deepEqual(differences(backup, await readAll(to)), ['recipes egg-lentils: notes']);
});

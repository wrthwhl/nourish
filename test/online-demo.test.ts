// The kitchen of the online demo: the same app, with the database inside the page.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isDeepStrictEqual } from '../demo/deep-equal.ts';
import { eatenBefore, kitchen } from '../demo/kitchen.ts';
import { agentPage, startPage } from '../demo/pages.ts';
import { STORIES } from '../demo/stories.ts';
import { today } from '../shared/plan.ts';

const schema = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
const T = today();
const get = async (k: ReturnType<typeof kitchen>, path: string) => (await k.fetch(new Request(`https://demo.example/api/${path}`))).json();
const post = (k: ReturnType<typeof kitchen>, path: string, body: object) => k.fetch(new Request(`https://demo.example/api/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));

test('the app answers without a server, and a copy of the kitchen goes on where it was', async () => {
  const k = kitchen({ schema });
  assert.equal((await get(k, 'recipes')).length, k.store.listRecipes().length);
  const before = k.sql.changes;
  assert.equal((await post(k, 'plan', { changes: [{ kind: 'eaten', id: `${T}-breakfast`, data: { status: 'eaten' } }] })).status, 200);
  assert.ok(k.sql.changes > before);
  const again = kitchen({ schema, saved: k.sql.copy() });
  assert.deepEqual(again.plan.export(), k.plan.export());
  assert.equal(again.plan.meal(`${T}-breakfast`).eaten?.status, 'eaten');
  // The copy can grow, and a change that fails leaves nothing behind.
  assert.equal((await post(again, 'plan', { changes: Array.from({ length: 200 }, (_, i) => ({ kind: 'task', id: `t${i}`, data: { date: T, title: `Task ${i}` } })) })).status, 200);
  const all = again.plan.export();
  assert.equal((await post(again, 'plan', { changes: [{ kind: 'task', id: 'x', data: { date: T, title: 'x' } }, { kind: 'task', id: 't1', base_version: 9, data: { title: 'y' } }] })).status, 409);
  assert.deepEqual(again.plan.export(), all);
});

test('the made-up Claude answers inside the page', async () => {
  const k = kitchen({ schema, thinks: 0 });
  assert.equal((await post(k, 'talk', { id: crypto.randomUUID(), said: 'I had 150 g quark', spoken: false })).status, 200);
  for (let i = 0; i < 4; i++) await k.run();
  const { turns } = await get(k, 'talk');
  assert.match(JSON.stringify(turns), /Made-up answer: done/);
});

test('what was eaten before a story starts takes nothing from what is bought in it, at any time of day', () => {
  const k = kitchen({ schema, fill: ({ plan }) => plan.change(eatenBefore(['breakfast', 'coffee', 'lunch'])) });
  k.plan.bought([{ ingredient_id: 'bell-pepper', amount: 500, unit: 'g', place: 'fridge' }]);
  assert.ok(k.plan.kitchen().foods.find((f) => f.key === 'i/bell-pepper')!.left!.amount >= 500);
  const now = Date.now();
  for (const e of eatenBefore(['breakfast', 'snack'], now)) assert.ok(Date.parse(e.data.at) < now);
});

test('comparing works as in Node', () => {
  for (const [a, b] of [[{ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 }], [[1, 2], [2, 1]], [{ a: undefined }, {}], [null, {}], [[], {}]]) assert.equal(isDeepStrictEqual(a, b), (() => { try { assert.deepStrictEqual(a, b); return true; } catch { return false; } })());
});

test('people and AI agents get the same stories, and each one fits the kitchen', () => {
  const k = kitchen({ schema });
  const [page, guide] = [startPage(), agentPage('https://demo.example')];
  for (const s of STORIES) {
    assert.ok(page.includes(`href="/?story=${s.id}"`) && guide.includes(`https://demo.example/?story=${s.id}\n`), s.id);
    for (const q of s.questions) assert.ok(guide.includes(q));
    for (const slot of s.ate) assert.ok(k.plan.meal(`${T}-${slot}`), slot);
  }
});

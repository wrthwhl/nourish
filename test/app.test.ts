import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { serve } from '@hono/node-server';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { open } from '../server/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

const { store, plan } = open(emptySql());
seed(store);
const app = createApp({ store, plan }, ['localhost', '127.0.0.1']);
let server: ReturnType<typeof serve>;
let client: Client;

before(async () => {
  const port = await new Promise<number>((ok) => (server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, (i) => ok(i.port))));
  client = new Client({ name: 'test', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
});
after(async () => {
  await client.close();
  server.close();
});

async function call(name: string, args: object = {}) {
  const r = await client.callTool({ name, arguments: args as Record<string, unknown> });
  const text = (r.content as { text: string }[])[0]!.text;
  return { error: !!r.isError, text, data: r.isError ? null : JSON.parse(text) };
}

test('Claude can find, change and add a recipe', async () => {
  const list = await call('list_recipes');
  assert.ok(list.data.some((r: { id: string }) => r.id === 'egg-lentils'));
  const r = (await call('get_recipe', { id: 'egg-lentils' })).data;
  const saved = await call('save_recipe', { base_version: r.version, recipe: { id: r.id, notes: 'from Claude' } });
  assert.equal(saved.data.notes, 'from Claude');
  assert.equal(saved.data.items.length, 2);
  const added = await call('save_recipe', { recipe: { id: 'third', title: 'Third', items: [], steps: [] } });
  assert.equal(added.data.version, 1);
});

test('Claude is refused when its version is outdated', async () => {
  const r = await call('save_recipe', { base_version: 1, recipe: { id: 'egg-lentils', notes: 'old' } });
  assert.ok(r.error);
  assert.match(r.text, /changed meanwhile/);
});

test('Claude only changes the ingredient fields it sends', async () => {
  const r = await call('save_ingredient', { base_version: 1, ingredient: { id: 'egg', fibre_g: 0 } });
  assert.equal(r.data.kcal, 150);
});

test('the API reports problems clearly and refuses other sites', async () => {
  const req = (path: string, init: RequestInit = {}, headers = {}) => app.request(path, { ...init, headers: { host: 'localhost:3040', ...headers } });
  assert.equal((await req('/api/recipes')).status, 200);
  assert.equal((await req('/api/recipes/nope')).status, 404);
  assert.equal((await req('/api/recipes/x', { method: 'PUT', body: '{}' })).status, 400);
  assert.equal((await req('/api/recipes/egg-lentils', { method: 'PUT', body: '{"notes":"x","base_version":1}' })).status, 409);
  assert.equal((await req('/api/recipes', {}, { host: 'evil.example' })).status, 403);
  assert.equal((await req('/api/recipes', {}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await req('/mcp', { method: 'POST' }, { origin: 'https://evil.example' })).status, 403);
});

test('Claude suggests, changes and undoes, and the app accepts', async () => {
  const changes = [{ kind: 'meal', data: { date: '2030-01-02', role: 'Dinner', recipe_id: 'egg-lentils' } }, { kind: 'day', id: '2030-01-02', data: { type: 'gym' } }, { kind: 'rules', data: { text: 'low GI' } }];
  const s = await call('suggest_plan_change', { reason: 'Dinner is missing', changes });
  assert.equal(s.data.status, 'open', s.text);
  assert.equal(s.data.day_totals[0].then.kcal, 330);
  const read = async () => (await call('get_plan', { date: '2030-01-04' })).data;
  assert.equal((await read()).days[2].meals.length, 0);
  assert.equal((await read()).changes.length, 1);

  const post = (path: string, body: object = {}) => app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:3040' } });
  assert.equal((await post(`/api/plan-changes/${s.data.id}/accept`)).status, 200);
  assert.equal((await post(`/api/plan-changes/${s.data.id}/accept`)).status, 409);
  const p = await read();
  assert.equal(p.rules.text, 'low GI');
  const done = async (path: string) => (await (await app.request(`/api/changes/${path}`, { headers: { host: 'localhost:3040' } })).json() as unknown[]).length;
  assert.deepEqual([p.changes.length, await done('plan/2030-01-04'), await done('plan/2030-01-14'), await done('pantry')], [1, 1, 0, 0]);
  assert.deepEqual(p.days[2].meals[0].amounts, ['2 pc Egg', '60 g Cooked lentils (dry)']);
  assert.equal(p.days[2].type, 'gym');

  const m = p.days[2].meals[0];
  const c = await call('change_plan', { reason: 'Marco asked', changes: [{ kind: 'meal', id: m.id, base_version: m.version, data: { changes: [{ key: 'e', amount: 0 }] } }] });
  assert.match(c.data.meals[0].id, new RegExp(m.id));
  assert.equal((await read()).days[2].total.kcal, 180);
  assert.equal((await call('resolve_plan_change', { id: c.data.id, action: 'undo' })).data.status, 'undone');
  assert.equal((await read()).days[2].total.kcal, 330);

  assert.equal((await post('/api/plan', { changes: [{ kind: 'meal', id: m.id, base_version: 1, data: { note: 'old' } }] })).status, 409);
  assert.equal((await post('/api/plan', { changes: [{ kind: 'nonsense' }] })).status, 400);
  assert.equal((await app.request('/api/plan/tomorrow', { headers: { host: 'localhost' } })).status, 400);
});

test('Claude reads the stock and shopping list, records a purchase and undoes it', async () => {
  const stock = { kind: 'stock', data: { ingredient_id: 'egg', amount: 3, unit: 'pc', place: 'fridge' } };
  const s = await call('change_stock', { reason: 'Marco counted', changes: [stock] });
  assert.deepEqual(s.data.other, ['Egg: 3 pc'], s.text);
  const eggs = async () => (await call('get_stock')).data.foods.find((f: { name: string }) => f.name === 'Egg').left;
  assert.equal(await eggs(), '3 pc');
  const ask = await call('suggest_shopping', { reason: 'On offer', changes: [{ kind: 'shopping', data: { ingredient_id: 'egg', amount: 10, unit: 'pc', note: 'on offer' } }] });
  assert.deepEqual([ask.data.status, ask.data.other], ['open', ['Buy 10 pc Egg (on offer)']], ask.text);
  const buy = async () => (await call('get_shopping_list')).data.buy.map((l: { name: string; amount: string }) => `${l.amount} ${l.name}`);
  assert.deepEqual(await buy(), []);
  await call('resolve_plan_change', { id: ask.data.id, action: 'accept' });
  assert.deepEqual(await buy(), ['10 pc Egg']);
  const m = await call('compare_migros_list', { on_list: [{ migros_id: 'made-up', quantity: 2 }] });
  assert.match(JSON.stringify(m), /none planned/);
  const b = await call('record_purchase', { items: [{ ingredient_id: 'egg', amount: 10, unit: 'pc' }] });
  assert.equal(await eggs(), '13 pc', b.text);
  assert.deepEqual(await buy(), []);
  await call('resolve_plan_change', { id: b.data.id, action: 'undo' });
  assert.deepEqual([await eggs(), await buy()], ['3 pc', ['10 pc Egg']]);

  const post = (path: string, body: object) => app.request(path, { method: 'POST', body: JSON.stringify(body), headers: { host: 'localhost:3040' } });
  assert.equal((await post('/api/bought', { items: [{ ingredient_id: 'egg', amount: 6, unit: 'pc' }] })).status, 200);
  assert.equal((await post('/api/bought', { items: [{}] })).status, 400);
  assert.equal(await eggs(), '9 pc');
  assert.equal((await app.request('/api/kitchen?until=never', { headers: { host: 'localhost' } })).status, 400);
});

test('Claude gives no amounts, and another dish is asked for when none fit', async () => {
  const D = '2030-02-06';
  const aim = async (kcal_min: number, kcal_max: number, base_version: number | null = null) => assert.ok((await call('change_plan', { reason: 'Targets', changes: [{ kind: 'target', id: 'rest/2030-02-01', base_version, data: { kcal_min, kcal_max } }, ...(base_version ? [] : [{ kind: 'day', id: D, data: { type: 'rest' } }])] })).data);
  const suggest = (more = {}) => call('suggest_plan_change', { reason: 'Dinner', changes: [{ kind: 'meal', data: { date: D, role: 'Dinner', recipe_id: 'egg-lentils' } }], ...more });
  const then = (s: Awaited<ReturnType<typeof suggest>>) => s.data.day_totals.find((d: { date: string }) => d.date === D).then.kcal;
  await aim(355, 400); // as in the recipe it is 330
  const s = await suggest();
  assert.equal(then(s), 360);
  assert.deepEqual(s.data.fitted, [`Amounts worked out for ${D}: Cooked lentils 70 g instead of 60 g (Eggs on lentils)`]);
  await aim(430, 440, 1);
  const no = await suggest();
  assert.match(no.text, /Nothing is suggested yet.*2030-02-06 does not fit: 100 kcal under.*Choose another dish/);
  const still = await suggest({ fits_not: true });
  assert.deepEqual([then(still), still.data.fitted], [330, [`${D}: 100 kcal under`]]);
  assert.equal((await call('resolve_plan_change', { id: still.data.id, action: 'decline' })).data.status, 'declined');
});

import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { serve } from '@hono/node-server';
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { Store } from '../server/db.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

const store = new Store(emptySql());
seed(store);
const app = createApp(store, ['localhost', '127.0.0.1']);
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

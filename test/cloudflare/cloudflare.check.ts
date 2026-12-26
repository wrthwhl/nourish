// Runs the app in Cloudflare's own engine on this computer: npm run test:cloudflare
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createTestHarness } from 'wrangler';
import { addMissing, connect, differences, readAll } from '../../scripts/records.ts';
import { fingerprint } from '../../server/auth.ts';
import type { RemindersView } from '../../server/reminders.ts';
import type { AskView } from '../../server/asks.ts';
import type { TalkView } from '../../server/talk.ts';
import { pretendClaude } from '../../scripts/pretend-claude.ts';
import { loginService, type LoginService } from '../login-service.ts';

const SITE = 'https://nourish.example.com';
let login: LoginService;
let app: ReturnType<typeof createTestHarness>;
let claude: Awaited<ReturnType<typeof pretendClaude>>;

before(async () => {
  login = await loginService();
  claude = await pretendClaude(500);
  app = createTestHarness({ workers: [{
    configPath: new URL('../../wrangler.jsonc', import.meta.url),
    vars: { REGION: '', TEAM: login.url, AUD: 'app', OWNERS: 'me@example.com', CLAUDE_FROM: '160.79.104.0/21', ANTHROPIC_BASE_URL: claude.url },
    secrets: { CLAUDE_KEY_SHA256: await fingerprint('claude-key'), MAC_KEY_SHA256: await fingerprint('mac-key'), ANTHROPIC_API_KEY: 'made-up' },
  }] });
  await app.listen();
});
after(async () => {
  await app.close();
  login.close();
  claude.close();
});

const get = (path: string, headers: Record<string, string> = {}, init: object = {}) => app.fetch(`${SITE}${path}`, { headers, redirect: 'manual', ...init }) as unknown as Promise<Response>;
const loggedIn = () => ({ 'cf-access-jwt-assertion': login.token() });
const viaApp = ((url: string | URL, init: object) => app.fetch(String(url), init as never)) as unknown as typeof fetch;

test('all store and amounts tests pass in this engine', async () => {
  const engine = createTestHarness({ workers: [{ configPath: new URL('./wrangler.jsonc', import.meta.url) }] });
  try {
    await engine.listen();
    const results = (await (await engine.fetch('/')).json()) as { name: string; error?: string }[];
    assert.ok(results.length >= 15, `only ${results.length} tests ran`);
    assert.deepEqual(results.filter((r) => r.error), []);
  } finally {
    await engine.close();
  }
});

test('strangers are refused, the owner gets in', async () => {
  for (const path of ['/api/recipes', '/api/health', '/mcp']) {
    assert.equal((await get(path)).status, 401, path);
    assert.equal((await get(path, { 'cf-access-jwt-assertion': login.token({}, { forged: true }) })).status, 401, path);
  }
  assert.equal((await get('/api/recipes', { authorization: 'Bearer mac-key' })).status, 401);
  assert.equal((await get('/mcp', loggedIn())).status, 401);
  assert.equal((await get('/api/recipes', loggedIn())).status, 200);
  assert.equal((await get('/api/recipes', { ...loggedIn(), origin: 'https://evil.example' })).status, 403);
  assert.match(await (await get('/r/some-recipe')).text(), /<title>Nourish/);
});

test('the connector works, and records survive a full round trip', async () => {
  await assert.rejects(connect(SITE, { key: 'wrong', fetch: viaApp }));
  const mac = await connect(SITE, { key: 'mac-key', fetch: viaApp });
  const draft = JSON.parse(readFileSync(new URL('../../drafts/first-recipes.json', import.meta.url), 'utf8'));
  await addMissing(mac, draft);
  const all = await readAll(mac);
  assert.equal(all.recipes.length, draft.recipes.length);
  const list = (await (await get('/api/recipes', loggedIn())).json()) as unknown[];
  assert.equal(list.length, draft.recipes.length);
  assert.deepEqual(differences(all, await readAll(mac)), []);
  await mac.close();
});

test('the alarm goes off by itself, and strangers cannot reach the reminders', async () => {
  const post = (what: string, data: object, headers = loggedIn() as Record<string, string>) => get(`/api/reminders/${what}`, { ...headers, 'content-type': 'application/json' }, { method: 'POST', body: JSON.stringify(data) });
  const view = async () => (await (await get('/api/reminders', loggedIn())).json()) as RemindersView;
  assert.equal((await get('/api/reminders')).status, 401);
  assert.equal((await post('answer', { id: 'test', action: 'done' }, {})).status, 401);
  assert.equal((await get('/sw.js')).status, 200);
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
  assert.equal((await post('phone', { endpoint, p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' })).status, 200);
  assert.equal((await post('test', {})).status, 200);
  // Without a phone nothing leaves this computer, but the alarm still goes off.
  assert.equal((await post('remove', { endpoint })).status, 200);
  assert.equal((await view()).test!.sent_at, null);
  for (let i = 0; i < 25 && !(await view()).test!.sent_at; i++) await new Promise((ok) => setTimeout(ok, 1000));
  assert.ok((await view()).test!.sent_at);
  assert.equal((await view()).test!.due_at, null);
});

test('a question to Claude is answered while nobody is looking, and only the owner can ask', async () => {
  const post = (path: string, data: object, headers = loggedIn() as Record<string, string>) => get(path, { ...headers, 'content-type': 'application/json' }, { method: 'POST', body: JSON.stringify(data) });
  const mac = await connect(SITE, { key: 'mac-key', fetch: ((url: string | URL, init: object) => app.fetch(String(url), init as never)) as unknown as typeof fetch });
  await mac.call('save_ingredient', { ingredient: { id: 'asked', name: 'Asked', kcal: 100 } });
  const date = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await mac.call('change_plan', { reason: 'test', changes: [{ kind: 'meal', id: 'asked', data: { date, role: 'Dinner', items: [{ key: 'a', ingredient_id: 'asked', amount: 100, unit: 'g' }] } }] });
  await mac.close();
  const question = { meal_id: 'asked', question: 'Smaller' };
  assert.equal((await post('/api/asks', question, {})).status, 401);
  assert.equal((await get('/api/asks/asked')).status, 401);
  const asked = await post('/api/asks', question);
  assert.equal(asked.status, 200, await asked.text());
  assert.equal(claude.sent.length, 0);
  // Nobody asks the app anything meanwhile: the alarm does it alone.
  for (let i = 0; i < 40 && !claude.sent.length; i++) await new Promise((ok) => setTimeout(ok, 250));
  await new Promise((ok) => setTimeout(ok, 1500));
  const view = (await (await get('/api/asks/asked', loggedIn())).json()) as AskView;
  assert.deepEqual([view.turns[0]!.state, view.change!.meals[0]!.after!.recipe.items[0]!.amount, claude.sent.length], ['answered', 50, 1]);
  assert.equal((await post(`/api/plan-changes/${view.change!.id}/accept`, {})).status, 200);
});

test('talking to Claude: a tool and the answer, each with its own alarm', async () => {
  const post = (path: string, data: object, headers = loggedIn() as Record<string, string>) => get(path, { ...headers, 'content-type': 'application/json' }, { method: 'POST', body: JSON.stringify(data) });
  const mac = await connect(SITE, { key: 'mac-key', fetch: ((url: string | URL, init: object) => app.fetch(String(url), init as never)) as unknown as typeof fetch });
  await mac.call('save_ingredient', { ingredient: { id: 'snack', name: 'Snackbar', kcal: 100 } });
  await mac.close();
  const before = claude.sent.length;
  const message = { id: 'message-one', said: 'I had 100 g of snackbar', spoken: true, screen: { path: '/stock', step: '' } };
  assert.equal((await post('/api/talk', message, {})).status, 401);
  assert.equal((await get('/api/talk')).status, 401);
  const said = await post('/api/talk', message);
  assert.equal(said.status, 200, await said.text());
  assert.equal((await post('/api/talk', message)).status, 200);
  // Nobody asks the app anything meanwhile.
  for (let i = 0; i < 60 && claude.sent.length < before + 2; i++) await new Promise((ok) => setTimeout(ok, 250));
  await new Promise((ok) => setTimeout(ok, 1000));
  const view = (await (await get('/api/talk', loggedIn())).json()) as TalkView;
  assert.deepEqual([view.ready, view.turns.length, view.turns[0]!.state, claude.sent.length], [true, 1, 'answered', before + 2]);
  assert.deepEqual(view.turns[0]!.changes.map((c) => [c.text, c.status]), [['Ate 100 g Snackbar', 'accepted']]);
  assert.equal((await post(`/api/plan-changes/${view.turns[0]!.changes[0]!.id}/undo`, {})).status, 200);
});

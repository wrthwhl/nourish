// Runs the app in Cloudflare's own engine on this computer: npm run test:cloudflare
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { createTestHarness } from 'wrangler';
import { addMissing, connect, differences, readAll } from '../../scripts/records.ts';
import { fingerprint } from '../../server/auth.ts';
import { loginService, type LoginService } from '../login-service.ts';

const SITE = 'https://nourish.example.com';
let login: LoginService;
let app: ReturnType<typeof createTestHarness>;

before(async () => {
  login = await loginService();
  app = createTestHarness({ workers: [{
    configPath: new URL('../../wrangler.jsonc', import.meta.url),
    vars: { REGION: '', TEAM: login.url, AUD: 'app', OWNERS: 'me@example.com', CLAUDE_FROM: '160.79.104.0/21' },
    secrets: { CLAUDE_KEY_SHA256: await fingerprint('claude-key'), MAC_KEY_SHA256: await fingerprint('mac-key') },
  }] });
  await app.listen();
});
after(async () => {
  await app.close();
  login.close();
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

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fingerprint, inRange, whoIs, type AuthSettings } from '../server/auth.ts';
import { loginService, type LoginService } from './login-service.ts';

let login: LoginService;
let env: AuthSettings;
before(async () => {
  login = await loginService();
  env = {
    TEAM: login.url, AUD: 'app', OWNERS: 'me@example.com, second@example.com',
    CLAUDE_KEY_SHA256: await fingerprint('claude-key'), MAC_KEY_SHA256: await fingerprint('mac-key'), CLAUDE_FROM: '160.79.104.0/21,153.61.208.0/20',
  };
});
after(() => login.close());

const ask = (path: string, headers: Record<string, string> = {}, settings = env) => whoIs(new Request(`https://nourish.test${path}`, { headers }), settings);
const token = (changes = {}, options = {}) => ({ 'cf-access-jwt-assertion': login.token(changes, options) });
const key = (k: string, from = '160.79.104.10') => ({ authorization: `Bearer ${k}`, 'cf-connecting-ip': from });

test('only a valid login by an owner opens the app', async () => {
  assert.equal(await ask('/api/recipes', token()), 'owner');
  assert.equal(await ask('/api/recipes', token({ email: 'Second@Example.com' })), 'owner');
  assert.equal(await ask('/api/recipes'), null);
  assert.equal(await ask('/api/recipes', { 'cf-access-jwt-assertion': 'nonsense' }), null);
  assert.equal(await ask('/api/recipes', token({ email: 'stranger@example.com' })), null);
  assert.equal(await ask('/api/recipes', token({ email: undefined })), null);
  assert.equal(await ask('/api/recipes', token({ aud: ['another-app'] })), null);
  assert.equal(await ask('/api/recipes', token({ iss: 'https://evil.example' })), null);
  assert.equal(await ask('/api/recipes', token({ exp: 1000 })), null);
  assert.equal(await ask('/api/recipes', token({}, { forged: true })), null);
});

test('the keys open only the connector, and the login does not', async () => {
  assert.equal(await ask('/mcp', key('claude-key')), 'claude');
  assert.equal(await ask('/mcp', key('mac-key', '203.0.113.5')), 'mac');
  assert.equal(await ask('/mcp', key('wrong')), null);
  assert.equal(await ask('/mcp'), null);
  assert.equal(await ask('/mcp', token()), null);
  for (const path of ['/api/recipes', '/mcp/', '/MCP', '/%6dcp', '/api/../api/recipes']) {
    assert.equal(await ask(path, key('claude-key')), null, path);
    assert.equal(await ask(path, key('mac-key')), null, path);
  }
});

test("Claude's key works only from Anthropic's addresses", async () => {
  assert.equal(await ask('/mcp', key('claude-key', '203.0.113.5')), null);
  assert.equal(await ask('/mcp', key('claude-key', '')), null);
  assert.equal(inRange('160.79.111.255', '160.79.104.0/21'), true);
  assert.equal(inRange('160.79.112.0', '160.79.104.0/21'), false);
  assert.equal(inRange('153.61.223.255', '153.61.208.0/20'), true);
  assert.equal(inRange('::1', '160.79.104.0/21'), false);
  assert.equal(inRange('160.79.104.1', 'nonsense'), false);
});

test('a missing setting refuses instead of letting in', async () => {
  for (const name of ['TEAM', 'AUD', 'OWNERS'] as const) assert.equal(await ask('/api/recipes', token(), { ...env, [name]: '' }), null, name);
  for (const name of ['CLAUDE_KEY_SHA256', 'CLAUDE_FROM'] as const) assert.equal(await ask('/mcp', key('claude-key'), { ...env, [name]: undefined }), null, name);
  assert.equal(await ask('/mcp', key('mac-key'), { ...env, MAC_KEY_SHA256: undefined }), null);
  assert.equal(await ask('/mcp', key('mac-key'), {}), null);
});

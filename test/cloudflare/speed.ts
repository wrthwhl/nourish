// How long requests take in Cloudflare's own engine, with real data: node test/cloudflare/speed.ts [backup.json]
// Their live figures arrive late and only in part, so this is the way to compare before and after a change.
import { readdirSync } from 'node:fs';
import { createTestHarness } from 'wrangler';
import { addMissing, connect, source } from '../../scripts/records.ts';
import { fingerprint } from '../../server/auth.ts';
import { loginService } from '../login-service.ts';

const SITE = 'https://nourish.example.com';
const backups = new URL('../../data/backups/', import.meta.url).pathname;
const file = process.argv[2] ?? backups + readdirSync(backups).filter((f) => f.endsWith('.json')).sort().at(-1);
const login = await loginService();
const app = createTestHarness({ workers: [{
  configPath: new URL('../../wrangler.jsonc', import.meta.url),
  vars: { REGION: '', TEAM: login.url, AUD: 'app', OWNERS: 'me@example.com', CLAUDE_FROM: '' },
  secrets: { CLAUDE_KEY_SHA256: '', MAC_KEY_SHA256: await fingerprint('mac-key') },
}] });
await app.listen();
try {
  const mac = await connect(SITE, { key: 'mac-key', fetch: ((url: string | URL, init: object) => app.fetch(String(url), init as never)) as unknown as typeof fetch });
  await addMissing(mac, await source(file));
  const get = async (path: string) => (await app.fetch(SITE + path, { headers: { 'cf-access-jwt-assertion': login.token() } })).text();
  let id = 1;
  const rpc = async (method: string, params: object = {}) => (await app.fetch(`${SITE}/mcp`, {
    method: 'POST', headers: { authorization: 'Bearer mac-key', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: id++, method, params }),
  })).text();
  const tool = (name: string, args: object = {}) => () => rpc('tools/call', { name, arguments: args });
  const jobs: [string, () => Promise<string>][] = [
    ['nothing', () => get('/api/health')], ['week page', () => get('/api/plan/2026-12-21')], ['stock page', () => get('/api/kitchen')], ['prep page', () => get('/api/prep')], ['meal page', () => get('/api/meals/2026-12-23-dinner')],
    ['connect', () => rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'x', version: '1' } })],
    ['list tools', () => rpc('tools/list')], ['list_recipes', tool('list_recipes')], ['get_plan', tool('get_plan', { date: '2026-12-23' })], ['get_stock', tool('get_stock')],
  ];
  console.log('ms per request, including about the time of "nothing" for the way there and back');
  for (const [name, run] of jobs) {
    const times: number[] = [];
    for (let i = 0; i < 40; i++) {
      const t = performance.now();
      await run();
      times.push(performance.now() - t);
    }
    const rest = times.slice(10).sort((a, b) => a - b);
    console.log(name.padEnd(14), 'first', times[0]!.toFixed(1).padStart(6), ' middle', rest[15]!.toFixed(1).padStart(6));
  }
  await mac.close();
} finally {
  await app.close();
  login.close();
}

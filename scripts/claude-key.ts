// Gives the app on Cloudflare the key for asking Claude: node scripts/claude-key.ts
// It goes from this Mac's keychain straight to Cloudflare and is never shown. Save it in the keychain first with:
// security add-generic-password -U -s nourish-claude-key -a nourish -w
import { spawnSync } from 'node:child_process';

const found = spawnSync('security', ['find-generic-password', '-s', 'nourish-claude-key', '-w'], { encoding: 'utf8' });
const key = found.stdout?.trim();
if (found.status !== 0 || !key) throw new Error('No key called nourish-claude-key in the keychain');
const put = spawnSync('npx', ['wrangler', 'secret', 'put', 'ANTHROPIC_API_KEY', '-c', 'wrangler.live.jsonc'], { input: key, stdio: ['pipe', 'inherit', 'inherit'] });
if (put.status !== 0) throw new Error('Cloudflare did not take the key');
console.log('Done. "Ask Claude" appears in the app within a few minutes.');

// Makes a new key for the connector and replaces the old one: node scripts/new-key.ts claude | mac
// Cloudflare only gets the fingerprint. "claude" shows the key once, "mac" puts it in this Mac's keychain.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fingerprint } from '../server/auth.ts';
import { KEYCHAIN } from './records.ts';

const who = process.argv[2];
if (who !== 'claude' && who !== 'mac') throw new Error('Usage: node scripts/new-key.ts claude | mac');
if (who === 'claude' && !process.stdout.isTTY) throw new Error('Run this in a terminal window: it shows a secret');

const key = randomBytes(32).toString('base64url');
run('npx', ['wrangler', 'secret', 'put', `${who.toUpperCase()}_KEY_SHA256`, '-c', 'wrangler.live.jsonc'], await fingerprint(key));
if (who === 'mac') {
  run('security', ['-i'], `add-generic-password -U -s ${KEYCHAIN} -a nourish -w ${key}\n`); // through stdin, so it never shows in the process list
  console.log('Done. The key is in the keychain of this Mac.');
} else {
  console.log(`\nClaude's key, shown only once. Save it in your password manager:\n\n${key}\n`);
}

function run(command: string, args: string[], input: string) {
  const r = spawnSync(command, args, { input, stdio: ['pipe', 'inherit', 'inherit'] });
  if (r.status !== 0) throw new Error(`${command} failed, nothing is shown or saved here`);
}

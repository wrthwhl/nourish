// Saves everything in the app to a file on this Mac: node scripts/backup.ts [address] [folder]
// To restore: node scripts/load.ts <that file> <address of an empty app>
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LIVE, source } from './records.ts';

const [url = LIVE, folder = 'data/backups'] = process.argv.slice(2);
if (!url) throw new Error('Give an address, or create wrangler.live.jsonc');
const records = await source(url);
if (!records.ingredients.length && !records.recipes.length) throw new Error('The app is empty, nothing saved');
mkdirSync(folder, { recursive: true });
const file = join(folder, `nourish-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.json`);
writeFileSync(file, `${JSON.stringify(records, null, 1)}\n`, { flag: 'wx' });
console.log(`Saved ${records.ingredients.length} ingredients and ${records.recipes.length} recipes, ${records.plan?.meals.length ?? 0} planned meals and ${records.plan?.stock?.length ?? 0} stock entries to ${file}`);

// Adds missing records: node scripts/load.ts <file.json or address> <address>
// The source is a draft, a backup or another copy of the app. Existing records are skipped, never overwritten.
import { addMissing, connect, differences, readAll, source } from './records.ts';

const [from, url] = process.argv.slice(2);
if (!from || !url) throw new Error('Usage: node scripts/load.ts <file.json or address> <address>');

const records = await source(from);
const app = await connect(url);
const { added, skipped } = await addMissing(app, records);
console.log(`Added ${added.length}${added.length ? `: ${added.join(', ')}` : ''}`);
console.log(`Skipped ${skipped.length} that already exist`);

// Drafts leave out empty fields, so only complete sources can be compared.
if ([...records.ingredients, ...records.recipes].every((r) => r.version)) {
  const diff = differences(records, await readAll(app));
  console.log(diff.length ? `Differences:\n${diff.join('\n')}` : `Compared ${records.ingredients.length} ingredients and ${records.recipes.length} recipes: all the same`);
  if (diff.length) process.exitCode = 1;
}
await app.close();

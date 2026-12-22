// Adds new records from a draft file through the API: node scripts/load.ts drafts/x.json http://localhost:3040
// Existing records are skipped, never overwritten.
import { readFileSync } from 'node:fs';

const [file, url] = process.argv.slice(2);
if (!file || !url) throw new Error('Usage: node scripts/load.ts <file.json> <url>');
const draft: Record<'ingredients' | 'recipes', { id: string }[]> = JSON.parse(readFileSync(file, 'utf8'));

for (const kind of ['ingredients', 'recipes'] as const) {
  for (const record of draft[kind]) {
    const res = await fetch(`${url}/api/${kind}/${record.id}`, { method: 'PUT', body: JSON.stringify(record) });
    const answer = await res.json();
    console.log(res.ok ? 'added  ' : res.status === 409 ? 'skipped' : 'FAILED ', kind, record.id, res.ok ? '' : answer.error);
    if (!res.ok && res.status !== 409) process.exit(1);
  }
}

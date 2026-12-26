// Starts the app with a made-up kitchen: npm run demo. It is new every time, nothing you change there is kept.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../server/plan.ts';
import { FileSql } from '../server/sqlite.ts';
import { demo } from './demo-data.ts';
import { pretendClaude } from './pretend-claude.ts';

const folder = mkdtempSync(join(tmpdir(), 'nourish-demo-'));
process.env.DB_FILE = join(folder, 'demo.db');
process.env.BACKUP_DIR = join(folder, 'backups');
process.env.PORT ??= '3043';
const sql = new FileSql(process.env.DB_FILE);
const { store, plan } = open(sql);
demo(store, plan);
sql.close();
// "Ask Claude" works in the demo too, with made-up answers.
Object.assign(process.env, { ANTHROPIC_API_KEY: 'demo', ANTHROPIC_BASE_URL: (await pretendClaude(3000)).url });
await import('../server/index.ts');

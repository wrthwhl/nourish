// Fills a separate test database with made-up data: node scripts/seed-test.ts <file>
import { existsSync } from 'node:fs';
import { Store } from '../server/db.ts';
import { FileSql } from '../server/sqlite.ts';
import { seed } from '../test/fixtures.ts';

const file = process.argv[2];
if (!file || existsSync(file)) throw new Error('Give the path of a new file');
const sql = new FileSql(file);
seed(new Store(sql));
sql.close();

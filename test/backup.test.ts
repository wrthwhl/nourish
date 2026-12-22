import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/db.ts';
import { FileSql } from '../server/sqlite.ts';
import { seed } from './fixtures.ts';

test('backups can be opened and only the newest are kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nourish-'));
  const sql = new FileSql(':memory:');
  seed(new Store(sql));
  for (let d = 10; d < 26; d++) sql.backup(dir, `2026-12-${d}`);
  const files = readdirSync(dir).sort();
  assert.equal(files.length, 14);
  assert.equal(files[0], 'nourish-2026-12-12.db');
  const copy = new FileSql(join(dir, files.at(-1)!));
  assert.equal(new Store(copy).listRecipes().length, 2);
  copy.close();
});

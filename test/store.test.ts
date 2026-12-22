import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { seed } from './fixtures.ts';

let store: Store;
beforeEach(() => {
  store = new Store(':memory:');
  seed(store);
});

test('adds up macros through a component and names missing values', () => {
  const m = store.viewRecipe('egg-lentils').macros_per_serving;
  assert.equal(m.totals.kcal, 150 + 180); // 100 g egg, 60 g dry lentils
  assert.equal(m.totals.protein_g, 12 + 15);
  assert.deepEqual(m.gaps, [{ name: 'Egg', reason: 'value missing', nutrients: ['fibre_g'] }]);
});

test('macros are per serving', () => {
  assert.equal(store.viewRecipe('cooked-lentils').macros_per_serving.totals.kcal, 180);
});

test('cooked amounts, unknown values and unknown weights are named, not counted', () => {
  const r = store.getRecipe('egg-lentils')!;
  store.saveIngredient({ id: 'egg', g_per_pc: null }, 1);
  r.items[1]!.state = 'cooked';
  const items = [...r.items, { key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'pinch' }];
  const m = store.saveRecipe({ id: r.id, items }, r.version).macros_per_serving;
  assert.equal(m.totals.kcal, 0);
  assert.deepEqual(m.gaps.map((g) => g.reason), ['weight per piece unknown', 'cooked weight, needs a weighed batch', 'no values yet']);
});

test('refuses a save based on an outdated version', () => {
  store.saveRecipe({ id: 'egg-lentils', notes: 'from the phone' }, 1);
  assert.throws(() => store.saveRecipe({ id: 'egg-lentils', notes: 'from Claude' }, 1), /changed meanwhile/);
  assert.equal(store.getRecipe('egg-lentils')!.notes, 'from the phone');
  assert.throws(() => store.saveRecipe({ id: 'egg-lentils', title: 'x' }, null), /already exists/);
  assert.throws(() => store.saveIngredient({ id: 'egg', kcal: 1 }, 7), /changed meanwhile/);
});

test('fields left out of a save are kept', () => {
  const egg = store.saveIngredient({ id: 'egg', fibre_g: 0 }, 1);
  assert.equal(egg.kcal, 150);
  const r = store.saveRecipe({ id: 'egg-lentils', notes: 'n' }, 1);
  assert.equal(r.items.length, 2);
  assert.deepEqual(r.steps[0]!.components, ['cooked-lentils']);
});

test('a refused save changes nothing', () => {
  assert.throws(() => store.saveRecipe({ id: 'egg-lentils', title: 'New', items: [{ key: 'x', ingredient_id: 'nope', amount: 1, unit: 'g' }], steps: [] }, 1), /No ingredient "nope"/);
  assert.equal(store.getRecipe('egg-lentils')!.title, 'Eggs on lentils');
  assert.equal(store.getRecipe('egg-lentils')!.version, 1);
});

test('refuses broken links', () => {
  const bad = (change: object) => () => store.saveRecipe({ id: 'egg-lentils', ...change }, 1);
  assert.throws(bad({ steps: [{ text: 'Add {zz}', phase: 'finish' }] }), /\{zz\} is not an item/);
  assert.throws(bad({ items: [{ key: 'a', component_id: 'egg-lentils', amount: 1, unit: 'g' }], steps: [] }), /not a component/);
  assert.throws(() => store.saveRecipe({ id: 'cooked-lentils', component: null }, 1), /must stay a component/);
  const l = store.getRecipe('cooked-lentils')!;
  const self = { key: 's', component_id: 'cooked-lentils', amount: 1, unit: 'g', state: 'dry' };
  assert.throws(() => store.saveRecipe({ id: l.id, items: [...l.items, self] }, 1), /cannot contain itself/);
});

test('removed items and steps are marked as deleted and can come back', () => {
  const r = store.getRecipe('egg-lentils')!;
  store.saveRecipe({ id: r.id, items: [r.items[0]!], steps: [r.steps[1]!] }, 1);
  const again = store.getRecipe(r.id)!;
  assert.equal(again.items.length, 1);
  assert.equal(again.steps.length, 1);
  assert.deepEqual(again.steps[0]!.components, []);
  const back = store.saveRecipe({ id: r.id, items: r.items, steps: r.steps }, 2);
  assert.deepEqual([back.items, back.steps], [r.items, r.steps]);
});

test('will not delete what is still used', () => {
  assert.throws(() => store.deleteRecipe('cooked-lentils', 1), /used in: Eggs on lentils/);
  assert.throws(() => store.deleteIngredient('egg', 1), /used in: Eggs on lentils/);
  store.deleteRecipe('egg-lentils', 1);
  store.deleteRecipe('cooked-lentils', 1);
  assert.deepEqual(store.listRecipes(), []);
});

test('backups can be opened and only the newest are kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nourish-'));
  for (let d = 10; d < 26; d++) store.backup(dir, `2026-12-${d}`);
  const files = readdirSync(dir).sort();
  assert.equal(files.length, 14);
  assert.equal(files[0], 'nourish-2026-12-12.db');
  const copy = new Store(join(dir, files.at(-1)!));
  assert.equal(copy.listRecipes().length, 2);
  copy.close();
});

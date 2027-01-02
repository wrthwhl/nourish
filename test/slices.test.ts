import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { inSlices, slicesBetween } from '../shared/slices.ts';
import { emptySql } from '#empty-sql';

const M = addDays(today(), 2);
let store: Store;
let plan: Plan;
const g = (key: string, ingredient_id: string, amount: number, more = {}) => ({ key, ingredient_id, amount, unit: 'g' as const, ...more });
const toast = (data = {}) => ({ kind: 'meal' as const, data: { date: M, role: 'Lunch', recipe_id: 'toast', ...data } });
const amount = (fitted: ReturnType<Plan['fit']>, key: string) => (fitted.changes[0]!.data as { changes?: { key: string; amount: number }[] }).changes?.filter((c) => c.key === key).map((c) => c.amount) ?? [];
const aim = (kcal_min: number, kcal_max: number) => plan.change([{ kind: 'target', id: `rest/${today()}`, data: { kcal_min, kcal_max } }]);
const RANGE = { range: { least: 50, most: 150 } };
beforeEach(() => {
  const sql = emptySql();
  store = new Store(sql);
  plan = new Plan(sql, store);
  const food = (id: string, kcal: number, more = {}) => store.saveIngredient({ id, name: id, kcal, protein_g: 5, fat_g: 1, carbs_g: 10, fibre_g: 1, sodium_mg: 1, ...more }, null);
  food('bread', 200, { g_per_pc: 40, sliced: true });
  food('cheese', 300);
  store.saveRecipe({ id: 'toast', title: 'Toast', items: [g('b', 'bread', 80, RANGE), g('c', 'cheese', 100)] }, null); // 460 kcal
  plan.change([{ kind: 'day', id: M, data: { type: 'rest' } }]);
});

test('whole slices, at least one', () => {
  assert.deepEqual([10, 50, 61, 79.5, 80].map((x) => inSlices(x, 40)), [40, 40, 80, 79.5, 80]);
  assert.deepEqual(slicesBetween(40, 120, 40), [40, 80, 120]);
  assert.deepEqual(slicesBetween(50, 70, 40), []);
});

test('only food with a known weight of a slice can be planned in slices', () => {
  const save = (change: object) => store.saveIngredient({ id: 'cheese', ...change }, store.getIngredient('cheese')!.version);
  assert.throws(() => save({ sliced: true }), /what one slice weighs/);
  assert.equal(save({ sliced: true, g_per_pc: 25 }).sliced, true);
  assert.deepEqual(store.everyIngredient().get('cheese'), store.getIngredient('cheese'));
  assert.equal(save({ sliced: false }).sliced, false);
});

test('a day is fitted with whole slices, and other foods make up the difference', () => {
  aim(480, 490);
  const small = plan.fit([toast()]); // a slice more would be 540 kcal
  assert.deepEqual([small.days[0]!.fits, amount(small, 'b'), amount(small, 'c').length], [true, [], 1]);
  store.saveRecipe({ id: 'toast', items: [g('b', 'bread', 80, RANGE), g('c', 'cheese', 100, { range: { least: 100, most: 100 } })] }, 1);
  assert.equal(plan.fit([toast()]).days[0]!.fits, false, 'never half a slice');
  plan.change([{ kind: 'target', id: `rest/${today()}`, base_version: 1, data: { kcal_min: 530, kcal_max: 560 } }]);
  assert.deepEqual(amount(plan.fit([toast()]), 'b'), [120]);
});

test('what Claude suggests becomes whole slices, what Marco said or typed stays', () => {
  const half = toast({ changes: [{ key: 'b', amount: 55 }] });
  const fitted = plan.fit([half]);
  assert.deepEqual(amount(fitted, 'b'), [40]);
  assert.match(fitted.slices[0]!, /^bread 40 g instead of 55 g \(Toast\)/);
  assert.deepEqual(amount(plan.fit([half], ['bread']), 'b'), [55]);
  plan.change([{ ...half, id: 'm' }]);
  const later = (b: number) => plan.fit([{ kind: 'meal', id: 'm', base_version: 1, data: { changes: [{ key: 'b', amount: b }, { key: 'c', amount: 90 }] } }]);
  assert.deepEqual([amount(later(55), 'b'), later(55).slices], [[55], []]);
  assert.deepEqual([amount(later(65), 'b'), amount(later(65), 'c')], [[80], [90]]);
});

test('bread added to a meal, and a recipe with half slices', () => {
  const added = plan.fit([{ kind: 'meal', data: { date: M, role: 'Snack', items: [g('b', 'bread', 30), g('c', 'cheese', 20)] } }]).changes[0]!.data as { items: { amount: number }[] };
  assert.deepEqual(added.items.map((i) => i.amount), [40, 20]);
  store.saveRecipe({ id: 'toast', items: [g('b', 'bread', 90, RANGE), g('c', 'cheese', 100, { range: { least: 100, most: 100 } })] }, 1);
  aim(530, 560);
  const fitted = plan.fit([toast()]);
  assert.deepEqual([fitted.days[0]!.fits, amount(fitted, 'b')], [true, [120]], 'rounded to 80, then fitted, and named once');
});

test('a small fix never takes part of a slice, and bread is not bought by the slice', () => {
  plan.change([{ kind: 'meal', id: 'm', data: { date: M, role: 'Lunch', items: [g('b', 'bread', 240)] } }, { kind: 'stock', id: 's', data: { ingredient_id: 'bread', amount: 1000, place: 'cupboard' } }]);
  aim(490, 500); // 480 kcal: 250 g would do
  assert.equal(plan.balance(M), null);
  store.saveIngredient({ id: 'bread', sliced: false }, 1);
  assert.ok(plan.balance(M), 'the same food by weight');
  store.saveIngredient({ id: 'bread', sliced: true }, 2);
  plan.change([{ kind: 'stock', id: 's', base_version: 1, data: { amount: 0 } }]);
  const line = plan.kitchen(M).shopping.lines.find((l) => l.key === 'i/bread')!;
  assert.deepEqual([line.buy, line.g_per_pc], [{ amount: 240, unit: 'g' }, null]);
});

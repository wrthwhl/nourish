// Cook once, eat twice, and boxes that are nearly empty: planned, asked, never assumed.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store, type Sql } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let sql: Sql;
let store: Store;
let plan: Plan;
let T: string;
beforeEach(() => {
  T = today();
  sql = emptySql();
  store = new Store(sql);
  seed(store);
  store.saveIngredient({ id: 'salmon', name: 'Salmon', kcal: 200, values_state: 'raw' }, null);
  store.saveRecipe({
    id: 'cold-fish', title: 'Cold fish', component: { basis: 'raw', main_item: 's', fridge_days: 3, freezer: false, thaw: '', reheat: '' },
    items: [{ key: 's', ingredient_id: 'salmon', amount: 100, unit: 'g', state: 'raw' }],
    steps: [{ title: 'Sear', text: 'Sear {s} all the way through.', phase: 'batch' }, { title: 'Box', text: 'Weigh.', phase: 'store' }],
  }, null);
  store.saveRecipe({ id: 'dinner', title: 'Salmon dinner', items: [{ key: 'f', ingredient_id: 'salmon', amount: 125, unit: 'g', state: 'raw' }], steps: [{ title: 'Sear', text: 'Sear {f}.', phase: 'cook_now' }] }, null);
  plan = new Plan(sql, store);
});
const dinner = (id = 'tonight', days = 0, data: object = {}) => ({ kind: 'meal', id, data: { date: addDays(T, days), role: 'Dinner', recipe_id: 'dinner', ...data } });
const plate = (id = 'plate', days = 3, amount = 130, state = 'raw') => ({ kind: 'meal', id, data: { date: addDays(T, days), role: 'Brunch', title: 'Egg salad', items: [{ key: 's', component_id: 'cold-fish', amount, unit: 'g', state }] } });
const eaten = (id: string, data: object = { status: 'eaten' }, base_version: number | null = null) => ({ kind: 'eaten', id, base_version, data });
const along = (id = 'tonight') => plan.meal(id).along!.map((a) => [a.component_id, a.g, a.key, a.set, a.meals.map((m) => m.id)]);
const left = (id: string) => plan.kitchen().foods.find((f) => (f.ingredient_id ?? f.component_id) === id)?.left?.amount;

test('a meal that cooks the same food anyway is offered, and once decided the plan knows', () => {
  plan.change([dinner(), dinner('tomorrow', 1), plate(), plate('later', 9)]);
  assert.deepEqual(along(), [['cold-fish', 130, 'f', false, ['plate']]]);
  assert.deepEqual(plan.prep().to_cook[0]!.with, { id: 'tonight', title: 'Salmon dinner', date: T, set: false });
  plan.change([{ kind: 'meal', id: 'tomorrow', base_version: 1, data: { also_cook: ['cold-fish'] } }]);
  assert.deepEqual(along('tomorrow'), [['cold-fish', 130, 'f', true, ['plate']]]);
  assert.deepEqual(along(), [], 'no longer an idea for the other dinner');
  assert.deepEqual([plan.prep().to_cook[0]!.with!.id, plan.prep().to_cook[0]!.with!.set], ['tomorrow', true]);
  // The amount follows the later meal, it is stored nowhere else.
  plan.change([{ kind: 'meal', id: 'plate', base_version: 1, data: { items: [{ key: 's', component_id: 'cold-fish', amount: 90, unit: 'g', state: 'raw' }] } }]);
  assert.equal(along('tomorrow')[0]![1], 90);
  assert.throws(() => plan.change([{ kind: 'meal', id: 'tomorrow', base_version: 2, data: { also_cook: ['dinner'] } }]), /not a component/);
  // Its own amounts and note leave the decision alone.
  plan.change([{ kind: 'meal', id: 'tomorrow', base_version: 2, data: { note: 'hot pan' } }]);
  assert.deepEqual(plan.meal('tomorrow').also_cook, ['cold-fish']);
});

test('no offer when the later meal is earlier, too late for the fridge, or already covered', () => {
  plan.change([plate('before', 0), dinner('d', 1), plate('late', 5)]);
  assert.deepEqual(along('d'), []);
  plan.change([plate('ok', 2)]);
  assert.equal(along('d').length, 1);
  plan.weighed({ component_id: 'cold-fish', basis_g: 300, cooked_g: 220 });
  assert.deepEqual(along('d'), []);
});

test('after eating, the rest waits to be weighed, then covers the later meal', () => {
  plan.change([{ kind: 'stock', id: 'fish', data: { ingredient_id: 'salmon', amount: 250, place: 'fridge', counted_at: `${addDays(T, -1)}T06:00:00.000Z` } }, dinner('tonight', 0, { also_cook: ['cold-fish'] }), plate()]);
  plan.change([eaten('tonight')]);
  assert.deepEqual(plan.after(['tonight']).weigh.map((w) => [w.meal_id, w.g]), [['tonight', 130]]);
  assert.equal(along().length, 1);
  plan.weighed({ component_id: 'cold-fish', basis_g: 130, cooked_g: 95 });
  assert.deepEqual([along(), plan.after(['tonight']).weigh, plan.prep().to_cook, left('salmon')], [[], [], [], 0]);
  assert.equal(plan.meal('plate').recipe.cooked!.added_s!.cooked_g, 95);
  // More planned later is a new job, not a forgotten box.
  plan.change([plate('more', 2, 200)]);
  assert.deepEqual([along(), plan.prep().to_cook.length], [[], 1]);
});

test('also cooked survives a backup, an undo, and an older undo step without it', () => {
  plan.change([dinner(), plate()]);
  const c = plan.propose([{ kind: 'meal', id: 'tonight', base_version: 1, data: { also_cook: ['cold-fish'] } }], 'Cook it once', true);
  assert.deepEqual(c.other, ['Salmon dinner: also cook Cold fish for later']);
  assert.deepEqual(plan.export().meals.map((m) => m.also_cook), [['cold-fish'], []]);
  plan.resolve(c.id, 'undo');
  assert.deepEqual(plan.meal('tonight').also_cook, []);
  const d = plan.propose([{ kind: 'meal', id: 'tonight', base_version: 3, data: { note: 'x' } }], 'Note', true);
  sql.all("UPDATE plan_changes SET applied = replace(applied, ',\"also_cook\":[]', '') WHERE id = ?", d.id);
  assert.ok(!sql.all('SELECT applied FROM plan_changes WHERE id = ?', d.id)[0]!.applied.includes('also_cook'));
  plan.resolve(d.id, 'undo');
  assert.deepEqual([plan.meal('tonight').note, plan.meal('tonight').also_cook], ['', []]);
});

const lentils = (id: string, amount: number, days = 0, state = 'dry') => ({ kind: 'meal', id, data: { date: addDays(T, days), role: id, items: [{ key: 'l', component_id: 'cooked-lentils', amount, unit: 'g', state }] } });
const rest = (id: string) => plan.meal(id).recipe.rest!.added_l;

test('a few grams that would stay in the box are asked about, and nothing is assumed', () => {
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 50, cooked_g: 110 });
  plan.change([lentils('m', 48.5)]);
  assert.deepEqual([+rest('m')!.basis_g.toFixed(4), +rest('m')!.cooked_g!.toFixed(2)], [1.5, 3.3]);
  plan.change([eaten('m')]);
  assert.equal(left('cooked-lentils'), 1.5);
  const [r] = plan.after(['m']).rest;
  assert.deepEqual([r!.key, r!.name, +r!.g.toFixed(2), r!.amount], ['added_l', 'Cooked lentils', 3.3, 50]);
  plan.change([eaten('m', { amounts: [{ key: r!.key, amount: r!.amount }] }, 1)]);
  assert.deepEqual([left('cooked-lentils'), plan.after(['m']).rest], [0, []]);
});

test('no question when enough stays, another meal takes it, or the box was counted since', () => {
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 100, cooked_g: 200 });
  plan.change([lentils('m', 95, 0, 'dry')]);
  assert.ok(rest('m'));
  plan.change([lentils('n', 5, 1)]);
  assert.equal(rest('m'), undefined);
  assert.equal(rest('n'), undefined);
  plan.change([{ kind: 'meal', id: 'n', base_version: 1, data: null }, { kind: 'meal', id: 'm', base_version: 1, data: { items: [{ key: 'l', component_id: 'cooked-lentils', amount: 80, unit: 'g', state: 'dry' }] } }]);
  assert.equal(rest('m'), undefined);
  plan.change([{ kind: 'meal', id: 'm', base_version: 2, data: { items: [{ key: 'l', component_id: 'cooked-lentils', amount: 190, unit: 'g', state: 'cooked' }] } }]);
  assert.equal(+rest('m')!.cooked_g!.toFixed(2), 10);
  plan.change([eaten('m')]);
  assert.equal(plan.after(['m']).rest[0]!.amount, 200);
  // "Some left" is answered with a count.
  const box = plan.kitchen().foods.find((f) => f.component_id === 'cooked-lentils')!.lots[0]!;
  plan.change([{ kind: 'stock', id: box.id, base_version: box.version, data: { cooked_g: 12, counted_at: new Date(Date.now() + 1000).toISOString() } }]);
  assert.deepEqual(plan.after(['m']).rest, []);
});

test('says what the later part adds to the same pot, also the water', () => {
  store.saveIngredient({ id: 'stock', name: 'Stock' }, null);
  const s = { key: 's', ingredient_id: 'salmon', unit: 'g', state: 'raw' };
  store.saveRecipe({ ...store.getRecipe('cold-fish')!, items: [{ ...s, amount: 100 }, { key: 'w', ingredient_id: 'stock', amount: 200, unit: 'ml' }] }, store.getRecipe('cold-fish')!.version);
  store.saveRecipe({ ...store.getRecipe('dinner')!, items: [{ ...s, key: 'f', amount: 125 }, { key: 'pot', ingredient_id: 'stock', amount: 250, unit: 'ml' }] }, store.getRecipe('dinner')!.version);
  plan.change([dinner('tonight', 0, { also_cook: ['cold-fish'] }), plate()]);
  assert.deepEqual(plan.meal('tonight').along!.map((a) => a.adds), [{ f: 130, pot: 260 }]);
});

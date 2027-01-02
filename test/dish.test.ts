import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { talkContext } from '../server/ask-context.ts';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { StoreError } from '../server/tables.ts';
import { formatPortions } from '../shared/amounts.ts';
import { addDays, today } from '../shared/plan.ts';
import { partsOf } from '../shared/today.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let store: Store;
let plan: Plan;
let T: string;
const food = (id: string, kcal: number, state = 'raw') => store.saveIngredient({ id, name: id, kcal, protein_g: 10, fat_g: 1, carbs_g: 1, fibre_g: 1, sodium_mg: 1, values_state: state }, null);
beforeEach(() => {
  T = today();
  const sql = emptySql();
  store = new Store(sql);
  seed(store);
  food('chicken', 100);
  food('beans', 300, 'dry');
  // Two portions of 150 g chicken and 40 g beans: 270 kcal each.
  store.saveRecipe({
    id: 'chili', title: 'Chili', base_servings: 2, component: { basis: 'raw', main_item: 'c', dish: true, fridge_days: 3, freezer: true, thaw: '', reheat: 'Warm it in a pot' },
    items: [{ key: 'c', ingredient_id: 'chicken', amount: 300, unit: 'g', state: 'raw' }, { key: 'b', ingredient_id: 'beans', amount: 80, unit: 'g', state: 'dry' }],
    steps: [{ title: 'Simmer', text: 'Simmer {c} and {b}.', phase: 'batch', timer_s: 1200 }, { title: 'Box', text: 'Weigh.', phase: 'store' }],
  }, null);
  plan = new Plan(sql, store);
});
const portion = (amount = 1) => ({ key: 'chili', component_id: 'chili', amount, unit: 'pc' });
const meal = (id: string, days = 0, items: object[] = [portion()]) => plan.change([{ kind: 'meal', id, data: { date: addDays(T, days), role: 'Lunch', items } }]);
const have = (ingredient_id: string, amount: number) => plan.change([{ kind: 'stock', id: ingredient_id, data: { ingredient_id, amount, place: 'fridge', counted_at: `${addDays(T, -1)}T08:00:00.000Z` } }]);
const cook = (portions = 2, cooked_g = 1000, items?: object[]) => plan.weighed({ component_id: 'chili', basis_g: portions, cooked_g, items });
const found = (key: string) => plan.kitchen().foods.find((f) => f.key === key);
const left = (key: string) => found(key)?.left?.amount;
const kcal = (id: string) => Math.round(plan.meal(id).macros.totals.kcal);
// Eaten just now: without a time, a lunch ticked in the evening counts from noon, before the pot was cooked.
const eat = (id: string, more = {}) => plan.change([{ kind: 'eaten', id, data: { status: 'eaten', at: new Date().toISOString(), ...more } }]);
const POT = [
  { key: 'c', ingredient_id: 'chicken', amount: 350, unit: 'g', state: 'raw' },
  { key: 'b', ingredient_id: 'beans', amount: 80, unit: 'g', state: 'dry' },
  { key: 'l', component_id: 'cooked-lentils', amount: 60, unit: 'g', state: 'dry' },
];

test('a pot makes portions: one is taken out for a meal, and nothing raw is needed', () => {
  have('chicken', 500);
  meal('a');
  meal('b', 2);
  assert.deepEqual(plan.prep().to_cook.map((t) => [t.component_id, t.g, t.dish]), [['chili', 2, true]]);
  cook();
  assert.deepEqual([left('c/chili'), found('c/chili')!.left!.unit, found('c/chili')!.cooked_left], [2, 'pc', 1000]);
  assert.equal(left('i/chicken'), 200);
  assert.match(talkContext({ store, plan }, { path: '/stock', step: '' }).text, /Chili \[chili\]: 2 portions \(1 kg cooked\)/);
  assert.deepEqual(plan.prep().to_cook, []);
  const m = plan.meal('a');
  assert.deepEqual(partsOf(m, m.sources!).map((p) => p.what), ['take_out']);
  assert.deepEqual(m.recipe.cooked!.added_chili, { basis_g: 1, cooked_g: 500 });
  assert.equal(kcal('a'), 270);
  eat('a');
  assert.deepEqual([left('c/chili'), left('i/chicken')], [1, 200]);
});

test('something else went into the pot: values and stock follow the pot, the recipe stays', () => {
  have('chicken', 500);
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 100, cooked_g: 200 });
  meal('a');
  meal('b', 2, [portion(2)]);
  const id = cook(2, 1100, POT);
  // 350 + 240 + 180 kcal in the pot, one box with both portions.
  assert.equal(kcal('a'), 385);
  assert.equal(plan.week(T).days.flatMap((d) => d.meals).find((m) => m.id === 'a')!.macros.totals.kcal, 385);
  assert.deepEqual([left('i/chicken'), left('c/cooked-lentils')], [150, 40]);
  assert.deepEqual(found('c/chili')!.lots[0]!.went_in, ['350 g chicken', '80 g beans', '60 g Cooked lentils']);
  eat('a');
  assert.equal(plan.export().eaten[0]!.foods![0]!.batch_id, id);
  assert.equal(kcal('a'), 385);
  // Without the pot the next one is cooked as in the recipe.
  meal('c', 2);
  assert.equal(kcal('c'), 270);
  assert.equal(store.getRecipe('chili')!.items.length, 2);
  // A correction of the pot reaches what was eaten from it.
  plan.change([{ kind: 'batch', id, base_version: 1, data: { items: POT.slice(0, 2) } }]);
  assert.equal(kcal('a'), 295);
  plan.change([{ kind: 'batch', id, base_version: 2, data: { items: null } }]);
  assert.equal(kcal('a'), 270);
});

test('two pots: each meal has the values of the one it came from', () => {
  plan.weighed({ component_id: 'chili', basis_g: 1, cooked_g: 600, items: [{ key: 'c', ingredient_id: 'chicken', amount: 600, unit: 'g', state: 'raw' }], boxes: [{ cooked_g: 600, place: 'fridge', use_by: addDays(T, 1) }] });
  cook(1, 500, [{ key: 'c', ingredient_id: 'chicken', amount: 100, unit: 'g', state: 'raw' }]);
  meal('a');
  meal('b');
  assert.deepEqual([kcal('a'), kcal('b')], [600, 100]);
  eat('a');
  eat('b');
  assert.deepEqual([kcal('a'), kcal('b')], [600, 100]);
  plan.change([{ kind: 'eaten', id: 'b', base_version: 1, data: { amounts: [{ key: 'added_chili', amount: 0.5 }] } }]);
  assert.equal(kcal('b'), 50);
});

test('eaten in cooked grams, and corrected in cooked grams', () => {
  cook(2, 1000, POT);
  plan.logged({ foods: [{ component_id: 'chili', amount: 250 }] });
  const [m] = plan.week(T).days.flatMap((d) => d.meals);
  assert.equal(Math.round(m!.macros.totals.kcal), 193);
  assert.equal(left('c/chili'), 1.5);
  meal('a');
  eat('a', { amounts: [{ key: 'added_chili', cooked_g: 250 }] });
  assert.deepEqual([kcal('a'), left('c/chili')], [193, 1]);
});

test('Claude records a pot, and undo puts everything back', () => {
  have('chicken', 500);
  const { change } = plan.proposeWeighed({ component_id: 'chili', basis_g: 2, cooked_g: 1000, items: POT.slice(0, 2) });
  assert.match(change.other.join(), /2 portions → 1 kg cooked, not as in the recipe/);
  assert.equal(left('i/chicken'), 150);
  plan.resolve(change.id, 'undo');
  assert.deepEqual([left('i/chicken'), found('c/chili')?.left?.amount ?? 0, plan.export().batches.length], [500, 0, 0]);
});

test('portions and weight are never mixed up', () => {
  const refused = (fn: () => unknown, text: RegExp) => assert.throws(fn, (e) => e instanceof StoreError && text.test(e.message));
  meal('a', 0, [{ key: 'chili', component_id: 'chili', amount: 150, unit: 'g', state: 'raw' }]);
  assert.match(JSON.stringify(plan.meal('a').macros.gaps), /not in portions/);
  refused(() => plan.change([{ kind: 'stock', id: 'x', data: { component_id: 'chili', amount: 500, unit: 'g', place: 'fridge' } }]), /portions/);
  refused(() => plan.change([{ kind: 'stock', id: 'x', data: { component_id: 'cooked-lentils', amount: 2, unit: 'pc', place: 'fridge' } }]), /dry/);
  refused(() => cook(2, 1000, [{ key: 'x', component_id: 'chili', amount: 1, unit: 'pc' }]), /can go in here/);
  const { version, component } = store.getRecipe('chili')!;
  refused(() => store.saveRecipe({ id: 'chili', component: { ...component, dish: false } }, version), /portions/);
  assert.equal(store.everyRecipe().get('chili')!.component!.dish, true);
  assert.equal(store.everyRecipe().get('cooked-lentils')!.component!.dish, false);
});

test('portions in words', () => {
  assert.deepEqual([0.5, 1, 1.5, 2, 0.9, 0].map(formatPortions), ['½ portion', '1 portion', '1½ portions', '2 portions', '0.9 portion', '0 portions']);
});

const task = (id: string, days: number, data: object = {}) => ({ kind: 'task' as const, id, data: { date: addDays(T, days), title: 'Cook the chili', recipe_id: 'chili', position: 0.5, ...data } });
const buy = () => Object.fromEntries(plan.kitchen().shopping.lines.map((l) => [l.ingredient_id, Math.round(l.buy!.amount)]));

test('a task that cooks more than planned meals eat: the list has food for the whole pot', () => {
  have('chicken', 100);
  have('beans', 10);
  meal('a', 1);
  meal('b', 3);
  plan.change([task('pot', 1)]);
  assert.deepEqual(buy(), { chicken: 200, beans: 70 }, 'without an amount only what the meals need');
  plan.change([{ kind: 'task', id: 'pot', base_version: 1, data: { cook: 4 } }]);
  assert.deepEqual(buy(), { chicken: 500, beans: 150 });
  const [t, ...more] = plan.prep().to_cook;
  assert.deepEqual([t!.g, t!.meals.map((m) => m.id), t!.task!.id, more.length], [4, ['a', 'b'], 'pot', 0]);
  // More meals than portions: the rest is bought on top.
  meal('c', 2, [portion(3)]);
  assert.deepEqual(buy(), { chicken: 650, beans: 190 });
  assert.equal(plan.prep().to_cook[0]!.g, 5);
});

test('meals before the pot, or after it has gone bad, need their own food', () => {
  have('chicken', 0);
  have('beans', 0);
  meal('early', 1);
  meal('late', 6);
  plan.change([task('pot', 2, { cook: 2 })]);
  assert.deepEqual(buy(), { chicken: 600, beans: 160 });
  assert.deepEqual(plan.kitchen(addDays(T, 1)).shopping.lines.map((l) => l.buy!.amount), [40, 150], 'only until the day asked for');
});

test('the pot is cooked on its day: food that expires later than that is good for all its meals', () => {
  plan.change([{ kind: 'stock', id: 'fresh', data: { ingredient_id: 'chicken', amount: 300, place: 'fridge', use_by: addDays(T, 2) } }]);
  have('beans', 500);
  meal('a', 2);
  meal('b', 4);
  assert.deepEqual(buy(), { chicken: 150 });
  plan.change([task('pot', 2, { cook: 2 })]);
  assert.deepEqual(buy(), {});
});

test('weighed and done, the boxes count and the task no longer does', () => {
  have('chicken', 700);
  have('beans', 200);
  meal('a', 0);
  plan.change([task('pot', 0, { cook: 4 })]);
  cook(4, 2000);
  plan.change([{ kind: 'task', id: 'pot', base_version: 1, data: { status: 'done' } }]);
  assert.deepEqual([left('i/chicken'), left('c/chili'), buy()], [100, 4, {}]);
  assert.deepEqual(plan.export().tasks.map((x) => x.cook), [4]);
});

test('an amount needs a food that can be stored, goes with its recipe and survives an undo', () => {
  assert.throws(() => plan.change([task('x', 1, { recipe_id: null, cook: 2 })]), /can be stored/);
  assert.throws(() => plan.change([task('x', 1, { cook: 0 })]), StoreError);
  plan.change([task('pot', 1, { cook: 4 })]);
  const c = plan.propose([{ kind: 'task', id: 'pot', base_version: 1, data: { cook: 6 } }], 'More', true);
  assert.equal(plan.task('pot').cook, 6);
  assert.match(c.other.join(), /recipe: Chili, 6 portions/);
  plan.resolve(c.id, 'undo');
  assert.equal(plan.task('pot').cook, 4);
  plan.change([{ kind: 'task', id: 'pot', base_version: plan.task('pot').version, data: { recipe_id: 'cooked-lentils' } }]);
  assert.equal(plan.task('pot').cook, null);
});

test('a task that turns cooked food from a box into something else keeps it for itself', () => {
  have('chicken', 300);
  have('beans', 80);
  cook(2, 1000);
  food('dough', 300, 'as_sold');
  have('dough', 400);
  store.saveRecipe({
    id: 'pies', title: 'Pies', base_servings: 8, component: { basis: 'raw', main_item: 'd', dish: true, fridge_days: 2, freezer: true, thaw: '', reheat: '' },
    items: [{ key: 'd', ingredient_id: 'dough', amount: 400, unit: 'g' }, portion(2)], steps: [{ title: 'Fill', text: 'Fill {d} with {chili}', phase: 'batch' }],
  }, null);
  const asked = () => plan.kitchen().unplanned.filter((u) => u.item.component_id === 'chili').length;
  const fill = (data: object | null) => plan.change([{ kind: 'task', id: 'fill', base_version: plan.task('fill').version, data }]);
  plan.change([{ kind: 'task', id: 'fill', data: { date: T, title: 'Fill and freeze 8 pies' } }]);
  assert.equal(asked(), 1, 'a task that is only text says nothing about food');
  fill({ recipe_id: 'pies', cook: 8 });
  assert.deepEqual([asked(), plan.ahead().unplanned.some((u) => u.item.component_id === 'chili'), buy()], [0, false, {}]);
  fill({ status: 'dropped' });
  assert.equal(asked(), 1, 'not needed');
  fill({ status: 'open', date: addDays(T, -1) });
  assert.equal(asked(), 1, 'its day is over');
  fill({ date: addDays(T, 4) });
  assert.equal(asked(), 1, 'too late for the box');
  fill({ date: T });
  assert.equal(asked(), 0);
  plan.weighed({ component_id: 'pies', basis_g: 8, cooked_g: 1400, boxes: [{ cooked_g: 1400, place: 'freezer' }] });
  fill({ status: 'done' });
  assert.deepEqual([left('c/chili') ?? 0, left('i/dough') ?? 0, left('c/pies'), found('c/pies')!.lots[0]!.place, asked()], [0, 0, 8, 'freezer', 0]);
});

// What was really eaten: kept when a meal is confirmed, and corrected without changing the plan.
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
let D: string;
beforeEach(() => {
  D = addDays(today(), -1);
  sql = emptySql();
  store = new Store(sql);
  seed(store);
  plan = new Plan(sql, store);
});
const at = (days: number) => `${addDays(D, days)}T06:00:00.000Z`;
const meal = (id: string, data: object = {}, base_version: number | null = null) => ({ kind: 'meal', id, base_version, data: { ...(base_version === null && { date: D, role: 'Dinner', recipe_id: 'egg-lentils' }), ...data } });
const eaten = (id: string, data: object | null = { status: 'eaten' }, base_version: number | null = null) => ({ kind: 'eaten', id, base_version, data });
const kcal = () => Math.round(plan.week(D).days.find((d) => d.date === D)!.macros.totals.kcal);
const foods = (id = 'm') => plan.export().eaten.find((e) => e.id === id)?.foods?.map((f) => [f.key, f.amount]);
const left = (id: string) => plan.kitchen().foods.find((f) => (f.ingredient_id ?? f.component_id) === id)!.left!.amount;
/** A box made of `basis_g` dry lentils, twice as heavy cooked. */
const box = (basis_g: number) => plan.weighed({ component_id: 'cooked-lentils', basis_g, cooked_g: basis_g * 2, cooked_at: at(-1) });

test('a later change of the recipe leaves an eaten meal alone, a corrected value does not', () => {
  plan.change([meal('m'), meal('open')]);
  plan.change([eaten('m')]);
  assert.deepEqual(foods(), [['e', 2], ['l', 60]]);
  store.saveRecipe({ id: 'egg-lentils', items: [{ key: 'new', ingredient_id: 'egg', amount: 10, unit: 'pc' }], steps: [{ title: '', text: 'Fry {new}.', phase: 'cook_now' }] }, 1);
  assert.equal(kcal(), 330 + 750);
  const view = plan.meal('m');
  assert.deepEqual([view.recipe.items.length, view.recipe.steps, view.macros.gaps.length], [2, [], 1]); // only the fibre of the egg
  store.saveIngredient({ id: 'egg', kcal: 300 }, 1);
  assert.equal(kcal(), 480 + 1500);
});

test('changed amounts move macros and stock once, and leave plan and recipe as they are', () => {
  plan.change([{ kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 10, unit: 'pc', place: 'fridge', counted_at: at(-1) } }, meal('m')]);
  box(120);
  plan.change([eaten('m')]);
  assert.deepEqual([kcal(), left('egg'), left('cooked-lentils')], [330, 8, 60]);
  plan.change([eaten('m', { amounts: [{ key: 'l', cooked_g: 60 }, { key: 'e', amount: 0 }] }, 1)]);
  assert.deepEqual([kcal(), left('egg'), left('cooked-lentils')], [90, 10, 90]);
  const view = plan.meal('m');
  assert.deepEqual([view.version, view.changes, view.from_recipe], [1, [], { e: 2, l: 60 }]);
  assert.deepEqual(view.recipe.cooked!.l, { basis_g: 30, cooked_g: 60 });
  // Back from nothing, still in cooked grams.
  plan.change([eaten('m', { amounts: [{ key: 'l', amount: 0 }] }, 2)]);
  plan.change([eaten('m', { amounts: [{ key: 'l', cooked_g: 100 }] }, 3)]);
  assert.deepEqual(foods(), [['e', 0], ['l', 50]]);
  assert.throws(() => plan.change([eaten('m', { amounts: [{ key: 'x', amount: 1 }] }, 4)]), /It has: e, l/);
  assert.throws(() => plan.change([eaten('m', { amounts: [{ key: 'e', cooked_g: 1 }] }, 4)]), /weighed box/);
  assert.throws(() => plan.change([eaten('m', { amounts: [{ key: 'e' }] }, 4)]), /either amount or cooked_g/);
});

test('undo puts the food back and forgets what was eaten, also for a change by Claude', () => {
  plan.change([meal('m')]);
  box(120);
  const c = plan.propose([eaten('m', { status: 'eaten', amounts: [{ key: 'l', cooked_g: 60 }] })], 'Marco had half the lentils', true);
  assert.deepEqual(c.other, ['Eggs on lentils: eaten, 30 g Cooked lentils (dry)']);
  assert.equal(left('cooked-lentils'), 90);
  const d = plan.propose([eaten('m', { amounts: [{ key: 'l', cooked_g: 20 }] }, 1)], 'Even less', true);
  assert.equal(left('cooked-lentils'), 110);
  plan.resolve(d.id, 'undo');
  assert.equal(left('cooked-lentils'), 90);
  plan.change([eaten('m', null, plan.meal('m').eaten!.version)]);
  assert.deepEqual([left('cooked-lentils'), kcal(), foods(), plan.meal('m').eaten], [120, 330, undefined, null]);
  plan.change([eaten('m')]);
  assert.deepEqual(foods(), [['e', 2], ['l', 60]]);
  plan.change([eaten('m', { status: 'skipped' }, plan.meal('m').eaten!.version)]);
  assert.equal(foods(), undefined);
});

test('a box that holds a little less than planned: only what was there was eaten', () => {
  plan.change([meal('m'), meal('second')]);
  box(56);
  assert.equal(plan.meal('m').sources!.l!.place, 'fridge');
  plan.change([eaten('m')]);
  assert.deepEqual(foods(), [['e', 2], ['l', 56]]);
  assert.equal(kcal(), 318 + 330);
  // Without a box it was cooked fresh.
  plan.change([eaten('second')]);
  assert.deepEqual(foods('second'), [['e', 2], ['l', 60]]);
});

test('a box with much less than planned: the meal took what was there, never dry food on top', () => {
  plan.change([{ kind: 'stock', id: 'dry', data: { ingredient_id: 'lentils', amount: 1000, place: 'cupboard', counted_at: at(-2) } }, meal('lunch', { role: 'Lunch' }), meal('m')]);
  box(80);
  // Dinner is ticked first. Lunch is still open and must not take anything away from it.
  plan.change([eaten('m')]);
  assert.deepEqual([foods(), left('cooked-lentils'), left('lentils'), plan.lessInBox(['m'])], [[['e', 2], ['l', 60]], 20, 920, []]);
  plan.change([eaten('lunch', { status: 'eaten', at: `${D}T20:00:00.000Z` })]);
  assert.deepEqual([foods('lunch'), left('cooked-lentils'), left('lentils')], [[['e', 2], ['l', 20]], 0, 920]);
  assert.deepEqual(plan.lessInBox(['lunch', 'm']), [{ meal_id: 'lunch', key: 'l', name: 'Cooked lentils', cooked: true, had: 40, planned: 120 }]);
  // Corrected upwards: the macros follow, the dry lentils only change when a batch is weighed.
  plan.change([eaten('lunch', { amounts: [{ key: 'l', cooked_g: 100 }] }, 1)]);
  assert.deepEqual([foods('lunch'), left('cooked-lentils'), left('lentils')], [[['e', 2], ['l', 50]], 0, 920]);
});

test('meals eaten before the log are calculated from the plan, until an amount is corrected', () => {
  plan.change([meal('m', { items: [{ key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'tsp' }] })]);
  plan.change([eaten('m', { status: 'eaten', foods: null })]);
  assert.equal(foods(), undefined);
  plan.change([meal('m', { servings: 2 }, 1)]);
  assert.equal(kcal(), 660);
  plan.change([eaten('m', { amounts: [{ key: 'e', amount: 1 }] }, 1)]);
  assert.equal(kcal(), 435);
  // What cannot be counted is named, never zero.
  assert.ok(plan.meal('m').macros.gaps.some((g) => g.name === 'Black pepper'));
});

test('the plan of an eaten meal can still move or get a note, and eating out stays an estimate', () => {
  plan.change([meal('m'), meal('out', { recipe_id: null, estimate: { kcal: 600 } })]);
  const s = plan.propose([meal('m', { servings: 2 }, 1)], 'More', false);
  plan.change([meal('m', { servings: 1, note: 'late' }, 1), eaten('m'), eaten('out')]);
  assert.equal(foods('out'), undefined);
  plan.change([meal('out', { estimate: { kcal: 700 } }, 1), meal('m', { note: 'good' }, 2)]);
  assert.equal(kcal(), 330 + 700);
  assert.throws(() => plan.change([meal('m', { recipe_id: null }, 3)]), /already eaten/);
  assert.equal(plan.week(D).changes.find((c) => c.id === s.id)!.current, false);
  // A meal corrected and confirmed in one go, in any order.
  plan.change([meal('n')]);
  plan.change([eaten('n'), meal('n', { servings: 2 }, 1)]);
  assert.deepEqual(foods('n'), [['e', 4], ['l', 120]]);
});

test('food that was deleted since is still in the backup', () => {
  plan.change([meal('m')]);
  plan.change([eaten('m', { status: 'eaten', foods: [{ key: 'p', ingredient_id: 'pepper', amount: 5, unit: 'g' }] })]);
  store.deleteIngredient('pepper', 1);
  assert.deepEqual(plan.export().deleted.ingredients.map((i) => i.id), ['pepper']);
  assert.throws(() => plan.change([eaten('m', { foods: [{ key: 'p', ingredient_id: 'nope', amount: 5, unit: 'g' }] }, 1)]), /No ingredient/);
});

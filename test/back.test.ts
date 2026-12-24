// Looking back: which days count, averages against the targets, and what was eaten most.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { most, salty } from '../shared/log.ts';
import { addDays, monday, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let store: Store;
let plan: Plan;
/** A whole week that is over. */
const M = addDays(monday(today()), -7);
const on = (n: number) => addDays(M, n);
beforeEach(() => {
  const sql = emptySql();
  store = new Store(sql);
  seed(store);
  store.saveIngredient({ id: 'bread', name: 'Bread', kcal: 200, protein_g: 10, fat_g: 0, carbs_g: 40, fibre_g: 5, sodium_mg: 500 }, null);
  plan = new Plan(sql, store);
});
/** Bread, 200 kcal per 100 g. */
const bread = (id: string, date: string, amount: number) => ({ kind: 'meal', id, base_version: null, data: { date, role: 'Lunch', items: [{ key: 'b', ingredient_id: 'bread', amount, unit: 'g' }] } });
const answer = (id: string, status = 'eaten') => ({ kind: 'eaten', id, base_version: null, data: { status } });
const target = (day_type: string, from_date: string, kcal: number) => ({ kind: 'target', id: `${day_type}/${from_date}`, base_version: null, data: { day_type, from_date, kcal_min: kcal, kcal_max: kcal + 100, protein_min: 40 } });
const day = (n: number, type: string) => ({ kind: 'day', id: on(n), base_version: null, data: { type } });
const week = () => plan.log(M, on(6));

test('only days that are over, answered and eaten on count, and the others say why', () => {
  plan.change([bread('a', on(0), 500), bread('b', on(1), 300), bread('b2', on(1), 100), bread('c', on(2), 700), bread('c2', on(2), 100), bread('d', on(3), 100)]);
  plan.change([answer('a'), answer('b'), answer('b2', 'skipped'), answer('c'), answer('d', 'skipped')]);
  const w = week();
  assert.deepEqual(w.days.map((d) => d.state), ['counted', 'counted', 'open', 'skipped', 'empty', 'empty', 'empty']);
  assert.equal(w.days[2]!.open, 1);
  assert.deepEqual([w.average!.days, w.average!.macros.totals.kcal], [2, 800]);
  assert.equal(w.first, on(0));
  // What was eaten counts among the foods, also on a day with an open meal.
  assert.deepEqual(w.foods.map((f) => [f.name, f.times, f.kcal]), [['Bread', 3, 3000]]);
});

test('today and later days never count', () => {
  plan.change([bread('now', today(), 500), bread('next', addDays(today(), 1), 500)]);
  plan.change([answer('now')]);
  const l = plan.log(today(), addDays(today(), 1));
  assert.deepEqual([l.days.map((d) => d.state), l.average], [['today', 'later'], null]);
  assert.equal(l.days[0]!.macros.totals.kcal, 1000);
});

test('the target is the average of the same days, also when it changed during the week', () => {
  plan.change([target('gym', M, 1000), target('rest', M, 700), target('rest', on(2), 400), day(0, 'gym'), day(1, 'rest'), day(2, 'rest'), day(3, 'gym'), bread('a', on(0), 500), bread('b', on(1), 400), bread('c', on(2), 300)]);
  plan.change(['a', 'b', 'c'].map((id) => answer(id)));
  const { average } = week();
  // 1000, 700 and 400. The gym day without food does not count.
  assert.deepEqual([average!.target!.kcal_min, average!.target!.kcal_max, average!.target!.fat_max], [700, 800, null]);
  assert.deepEqual(average!.checks.map((c) => [c.nutrient, c.value, c.state]), [['kcal', 800, 'ok'], ['protein_g', 40, 'ok']]);
  // Without gym or rest there is nothing to compare with.
  plan.change([bread('e', on(4), 100)]);
  plan.change([answer('e')]);
  assert.deepEqual([week().average!.target, week().average!.checks], [null, []]);
});

test('estimates and missing values stay marked, and a corrected value changes past weeks', () => {
  store.saveIngredient({ id: 'crisps', name: 'Crisps' }, null);
  plan.change([bread('a', on(0), 500), { kind: 'meal', id: 'out', base_version: null, data: { date: on(0), role: 'Dinner', title: 'Pizza', estimate: { kcal: 900, protein_g: 30, fat_g: 30, carbs_g: 100, fibre_g: null, sodium_mg: 3000 } } }]);
  plan.change([answer('a'), answer('out')]);
  plan.logged({ date: on(0), foods: [{ ingredient_id: 'crisps', amount: 30 }] });
  const { average, foods, dishes } = week();
  assert.equal(average!.macros.estimated, true);
  assert.deepEqual(average!.macros.gaps.map((g) => g.name), ['Crisps', 'Pizza']);
  assert.deepEqual(dishes.map((d) => [d.name, d.times]), [['Pizza', 1]]);
  assert.deepEqual(salty(foods, dishes).map((s) => [s.name, s.sodium_mg]), [['Pizza', 3000], ['Bread', 2500]]);
  store.saveIngredient({ id: 'bread', kcal: 100 }, 1);
  assert.equal(week().average!.macros.totals.kcal, 1400);
});

test('what was eaten counts, not the plan, and cooked food under its own name', () => {
  plan.change([{ kind: 'meal', id: 'm', base_version: null, data: { date: on(0), role: 'Dinner', recipe_id: 'egg-lentils' } }, { kind: 'meal', id: 'n', base_version: null, data: { date: on(1), role: 'Dinner', recipe_id: 'egg-lentils' } }]);
  plan.change([{ kind: 'eaten', id: 'm', base_version: null, data: { status: 'eaten', amounts: [{ key: 'l', amount: 0 }] } }, answer('n')]);
  const w = week();
  assert.deepEqual([w.average!.macros.totals.kcal, w.dishes.map((d) => [d.name, d.times])], [(150 + 330) / 2, [['Eggs on lentils', 2]]]);
  assert.deepEqual(w.foods.map((f) => [f.name, f.times, Math.round(f.kcal)]), [['Egg', 2, 300], ['Cooked lentils', 1, 180]]);
  assert.deepEqual(most([w.foods, w.foods]).map((f) => f.times), [4, 2]);
});

test('without data there is no average, and a period has its limits', () => {
  const w = week();
  assert.deepEqual([w.average, w.first, w.foods, w.days.length], [null, null, [], 7]);
  assert.throws(() => plan.log(M, on(40)), /At most/);
  assert.throws(() => plan.log(on(1), M), /before the first/);
  assert.throws(() => plan.log('x', M));
});

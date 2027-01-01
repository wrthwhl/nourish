import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let store: Store;
let plan: Plan;
let T: string;
const meal = (id: string, n: number, items: object[], data: object = {}) => ({ kind: 'meal', id, data: { date: addDays(T, n), role: id, items, ...data } });
const rice = (amount: number) => ({ key: 'r', ingredient_id: 'rice', amount, unit: 'g', state: 'dry' });
const box = (basis_g: number) => plan.weighed({ component_id: 'cooked-lentils', basis_g, cooked_g: basis_g * 2, boxes: [{ cooked_g: basis_g * 2, use_by: addDays(T, 3) }] });
const lot = () => plan.kitchen().unplanned[0]!.lot_id;
beforeEach(() => {
  T = today();
  const sql = emptySql();
  store = new Store(sql);
  seed(store);
  store.saveIngredient({ id: 'rice', name: 'Rice', kcal: 360, protein_g: 7, fat_g: 1, carbs_g: 78, values_state: 'dry', section: 'dry' }, null);
  store.saveIngredient({ id: 'chocolate', name: 'Chocolate', kcal: 500, protein_g: 5, fat_g: 10, carbs_g: 90, section: 'dry' }, null);
  store.saveRecipe({ id: 'cooked-rice', title: 'Cooked rice', base_servings: 1, component: { basis: 'dry', main_item: 'r', fridge_days: 2, freezer: true, thaw: '', reheat: '' }, items: [rice(100)] }, null);
  plan = new Plan(sql, store);
});

test('a box goes in instead of something similar with the same kcal, and the way back is there', () => {
  plan.change([
    meal('bowl', 1, [rice(50), { key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }]),
    meal('sweet', 1, [{ key: 'c', ingredient_id: 'chocolate', amount: 40, unit: 'g' }]), // never cooked ahead
    meal('late', 5, [rice(50)]), meal('eggs', 2, [{ key: 'e', ingredient_id: 'egg', amount: 3, unit: 'pc' }]),
  ]);
  box(100);
  const fits = plan.places(lot());
  // 50 g of rice are 180 kcal, as much as 60 g of lentils, 120 g cooked.
  assert.deepEqual(fits.map((f) => [f.meal_id, f.text, f.left]), [['bowl', '120 g Cooked lentils instead of 50 g Rice', '80 g']]);
  plan.change([fits[0]!.change]);
  assert.deepEqual(plan.meal('bowl').recipe.items.filter((i) => i.amount).map((i) => [i.key, i.amount]), [['added_e', 2], ['added_cooked_lentils', 60]]);
  plan.change([fits[0]!.back]);
  assert.deepEqual(plan.meal('bowl').items.map((i) => i.amount), [50, 2]);
});

test('a little food only shrinks what it replaces, and more used up comes first', () => {
  plan.change([meal('small', 1, [rice(25)]), meal('big', 2, [rice(100)])]);
  box(60);
  assert.deepEqual(plan.places(lot()).map((f) => [f.meal_id, f.text, f.left]), [
    ['big', '120 g Cooked lentils instead of 50 g Rice', null], ['small', '60 g Cooked lentils instead of 25 g Rice', '60 g'],
  ]);
});

test('no place where the day would get further away from its targets, and none for food that is planned', () => {
  // The bowl has 7 g of fat and protein in rice: lentils bring more protein than the day may have.
  plan.change([
    { kind: 'target', id: `gym/${T}`, data: { protein_min: 1, protein_max: 6 } },
    { kind: 'day', id: addDays(T, 1), data: { type: 'gym' } }, meal('bowl', 1, [rice(50)]),
  ]);
  box(60);
  const id = lot();
  assert.deepEqual(plan.places(id), []);
  plan.change([meal('uses', 1, [{ key: 'l', component_id: 'cooked-lentils', amount: 60, unit: 'g', state: 'dry' }])]);
  assert.deepEqual(plan.places(id), []);
});

test('nothing is replaced that would then go off itself', () => {
  plan.change([
    meal('bowl', 1, [rice(50)]),
    { kind: 'stock', id: 'rice', data: { ingredient_id: 'rice', amount: 50, unit: 'g', place: 'fridge', use_by: addDays(T, 2) } },
  ]);
  box(60);
  assert.deepEqual(plan.places(plan.kitchen().unplanned.find((u) => u.batch_id)!.lot_id), []);
  plan.change([{ kind: 'stock', id: 'rice', base_version: 1, data: { use_by: null } }]);
  assert.equal(plan.places(plan.kitchen().unplanned.find((u) => u.batch_id)!.lot_id).length, 1);
});

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { clockNow, nextMeal, partsOf } from '../shared/today.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let store: Store;
let plan: Plan;
let T: string;
beforeEach(() => {
  T = today();
  const sql = emptySql();
  store = new Store(sql);
  seed(store);
  store.saveIngredient({ id: 'peas', name: 'Peas, frozen' }, null);
  plan = new Plan(sql, store);
});
const meal = (data: object) => plan.change([{ kind: 'meal', id: 'm', data: { date: T, role: 'Dinner', ...data } }]);
const parts = () => { const m = plan.meal('m'); return partsOf(m, m.sources ?? {}); };
const short = () => parts().map((p) => `${p.what} ${p.items.map((i) => i.key).join('+')} ${p.min}`);
const box = (basis_g = 100, cooked_g = 200) => plan.weighed({ component_id: 'cooked-lentils', basis_g, cooked_g });
const lentils = (amount = 60) => ({ key: 'l', component_id: 'cooked-lentils', amount, unit: 'g', state: 'dry' });

test('with a box it is reheated, without one it is cooked', () => {
  meal({ recipe_id: 'egg-lentils' });
  assert.deepEqual(short(), ['cook l 20', 'cook e 1']);
  assert.equal(parts()[0]!.component_id, 'cooked-lentils');
  box();
  assert.deepEqual(short(), ['reheat l 3', 'cook e 1']);
  assert.equal(plan.meal('m').sources!.l!.place, 'fridge');
  assert.ok(plan.meal('m').sources!.l!.use_by);
});

test('what is left out has no part, and what is added comes at serving', () => {
  box();
  meal({ recipe_id: 'egg-lentils', changes: [{ key: 'e', amount: 0 }], items: [{ key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'pinch' }] });
  assert.deepEqual(short(), ['reheat l 3', 'finish added_p null']);
});

test('a meal without a recipe: boxes are taken out, the rest is added', () => {
  box();
  meal({ items: [{ key: 'e', ingredient_id: 'egg', amount: 1, unit: 'pc' }, lentils()] });
  assert.deepEqual(short(), ['take_out added_l null', 'finish added_e null']);
  assert.equal(plan.meal('m').sources!.added_l!.reheat, 'pan, splash of water');
});

test('nothing to tell apart: a smoothie, eating out', () => {
  meal({ items: [{ key: 'e', ingredient_id: 'egg', amount: 1, unit: 'pc' }, { key: 'p', ingredient_id: 'peas', amount: 50, unit: 'g' }] });
  assert.deepEqual(short(), []);
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { items: [], estimate: { kcal: 800 } } }]);
  assert.deepEqual(short(), []);
});

test('a dish cooked as a batch is cooked, and storing it is no part of the meal', () => {
  store.saveRecipe({ id: 'stew', title: 'Stew', items: [{ key: 'p', ingredient_id: 'peas', amount: 100, unit: 'g' }, { key: 'b', ingredient_id: 'pepper', amount: 1, unit: 'pinch' }],
    steps: [{ text: 'Cook {p}.', phase: 'batch', timer_s: 300 }, { text: 'Box.', phase: 'store' }, { text: 'Heat.', phase: 'reheat' }, { text: 'Add {b}.', phase: 'finish' }] }, null);
  meal({ recipe_id: 'stew' });
  assert.deepEqual(short(), ['cook p 5', 'finish b null']);
});

test('says when food is only in the freezer', () => {
  meal({ items: [lentils(), { key: 'p', ingredient_id: 'peas', amount: 50, unit: 'g' }] });
  plan.change([{ kind: 'stock', id: 'a', data: { ingredient_id: 'peas', amount: 500, unit: 'g', place: 'freezer' } }]);
  assert.equal(plan.meal('m').sources!.added_p!.place, 'freezer');
  plan.change([{ kind: 'stock', id: 'b', data: { ingredient_id: 'peas', amount: 100, unit: 'g', place: 'fridge' } }]);
  assert.equal(plan.meal('m').sources!.added_p!.place, 'fridge');
});

test('a box that holds nearly enough is enough: nothing extra is cooked or bought', () => {
  box(50, 110);
  plan.change([{ kind: 'stock', id: 'dry', data: { ingredient_id: 'lentils', amount: 300, unit: 'g', place: 'cupboard' } }]);
  meal({ items: [lentils(55)] });
  const dry = () => plan.kitchen().foods.find((f) => f.ingredient_id === 'lentils')!;
  assert.deepEqual(dry().needed, []);
  assert.deepEqual(plan.meal('m').recipe.cooked!.added_l, { basis_g: 50, cooked_g: 110 });
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'eaten', at: new Date().toISOString() } }]); // late in the evening the app would take the usual time
  assert.equal(dry().left!.amount, 300);
  plan.change([{ kind: 'meal', id: 'n', data: { date: addDays(T, 1), role: 'Dinner', items: [lentils(55)] } }]);
  assert.deepEqual(dry().needed, [{ unit: 'g', amount: 55 }], 'an empty box is not enough');
});

test('the next meal is the first open one that is not long past', () => {
  const m = (role: string, status?: 'eaten', time?: string) => ({ role, eaten: status ? { status } as never : null, time: time ? { time } : null });
  const day = [m('Coffee'), m('Lunch'), m('Dinner')];
  const at = (now: string, list = day) => nextMeal(list, now)?.role;
  assert.deepEqual([at('07:00'), at('12:00'), at('12:01'), at('15:30'), at('15:31'), at('22:00'), at('22:01')], ['Coffee', 'Coffee', 'Lunch', 'Lunch', 'Dinner', 'Dinner', undefined]);
  assert.equal(at('12:01', [m('Lunch', 'eaten'), m('Dinner')]), 'Dinner');
  assert.equal(at('21:00', [m('Dinner', undefined, '17:30')]), undefined);
  assert.equal(at('23:00', [m('Party')]), 'Party', 'without a usual time it stays');
  assert.match(clockNow(new Date('2026-12-23T23:05:00Z')), /^00:05$/);
});

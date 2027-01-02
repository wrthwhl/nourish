import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store, type Sql } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { StoreError, Watched } from '../server/tables.ts';
import { addDays, today } from '../shared/plan.ts';
import { asOne, inOrder, keyOfMain, lackOf, lessOf, shares, together, toList, type Pantry, type PrepRecipe } from '../shared/prep.ts';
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
  store.saveIngredient({ id: 'squash', name: 'Squash' }, null);
  store.saveRecipe({
    id: 'roast', title: 'Roasted squash', component: { basis: 'raw', main_item: 'q', fridge_days: 3, freezer: false, thaw: '', reheat: '' },
    items: [{ key: 'q', ingredient_id: 'squash', amount: 400, unit: 'g', state: 'raw' }, { key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'pinch' }],
    steps: [{ title: 'Roast', text: 'Roast {q}.', phase: 'batch', timer_s: 2400 }, { title: 'Box', text: 'Weigh.', phase: 'store' }],
  }, null);
  plan = new Plan(sql, store);
});
const meal = (id: string, days: number, component_id: string, amount: number, state: string) =>
  ({ kind: 'meal', id, data: { date: addDays(T, days), role: id, items: [{ key: 'c', component_id, amount, unit: 'g', state }] } });
const batch = (component_id: string, basis_g: number, cooked_g: number) => plan.weighed({ component_id, basis_g, cooked_g });
const need = (id: string) => plan.prep().to_cook.find((t) => t.component_id === id);

test('suggests what planned meals need within the fridge days', () => {
  plan.change([meal('a', 1, 'cooked-lentils', 60, 'dry'), meal('b', 4, 'cooked-lentils', 70, 'dry'), meal('late', 5, 'cooked-lentils', 80, 'dry')]);
  assert.equal(need('cooked-lentils')!.g, 130);
  assert.deepEqual(need('cooked-lentils')!.meals.map((m) => m.id), ['a', 'b']);
  assert.equal(need('cooked-lentils')!.about, null);
  assert.equal(need('roast'), undefined);
});

test('takes off what is there, and ignores a few missing grams', () => {
  plan.change([meal('a', 1, 'cooked-lentils', 60, 'dry'), meal('b', 2, 'cooked-lentils', 60, 'dry')]);
  batch('cooked-lentils', 60, 129);
  assert.equal(need('cooked-lentils')!.g, 60);
  assert.deepEqual(need('cooked-lentils')!.meals.map((m) => m.id), ['b']);
  batch('cooked-lentils', 57, 120);
  assert.equal(need('cooked-lentils'), undefined);
});

test('a cooked weight is only converted with a batch that was weighed', () => {
  plan.change([meal('a', 2, 'roast', 150, 'cooked')]);
  assert.equal(need('roast')!.g, null);
  assert.equal(need('roast')!.cooked_g, 150);
  const id = batch('roast', 800, 500);
  const box = plan.kitchen().foods.find((f) => f.component_id === 'roast')!.lots[0]!;
  plan.change([{ kind: 'stock', id: box.id, base_version: box.version, data: { amount: 0 } }]);
  assert.equal(need('roast')!.g, 240);
  assert.deepEqual([need('roast')!.about!.id, need('roast')!.cooked_g], [id, 150]);
  // The shopping list uses the same estimate and says so, and counts what is there raw.
  const list = () => { const { lines, unsure } = plan.kitchen().shopping; return [lines.map((l) => [l.name, Math.round(l.buy!.amount), l.about]), unsure.filter((u) => u.name.includes('quash')).map((u) => `${u.need}, ${u.reason}`)]; };
  assert.deepEqual(list(), [[], ['~240 g, not in your pantry']]);
  plan.change([{ kind: 'stock', id: 'raw', data: { ingredient_id: 'squash', amount: 100, place: 'cupboard' } }]);
  assert.deepEqual(list(), [[['Squash', 140, true]], []]);
  plan.change([{ kind: 'stock', id: 'raw', base_version: 1, data: { amount: 900 } }]);
  assert.deepEqual(list(), [[], []]);
});

test('a box that expires before the meal does not count', () => {
  plan.change([meal('a', 3, 'roast', 160, 'cooked')]);
  plan.weighed({ component_id: 'roast', basis_g: 800, cooked_g: 500, boxes: [{ cooked_g: 500, place: 'fridge', use_by: addDays(T, 1) }] });
  assert.equal(need('roast')!.g, 260);
});

const chosen = (...list: [string, number][]) => list.map(([id, g]) => ({ recipe: plan.prep().components.find((c) => c.id === id) as PrepRecipe, g }));

test('adds up the same ingredient, keeps different units apart', () => {
  store.saveRecipe({
    id: 'sear', title: 'Seared squash', component: { basis: 'raw', main_item: 'q', fridge_days: 3, freezer: false, thaw: '', reheat: '' },
    items: [{ key: 'q', ingredient_id: 'squash', amount: 100, unit: 'g', state: 'raw' }, { key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'tsp' }],
    steps: [{ title: 'Sear', text: 'Sear {q}.', phase: 'batch', timer_s: 300 }],
  }, null);
  const list = together(chosen(['roast', 800], ['sear', 200]));
  assert.deepEqual(list.map((i) => [i.name, i.amount, i.unit, i.for.length]), [['Squash', 1000, 'g', 2], ['Black pepper', 2, 'pinch', 1], ['Black pepper', 2, 'tsp', 1]]);
});

test('starts with what takes longest, and weighs what is ready first', () => {
  const steps = inOrder(chosen(['cooked-lentils', 180], ['roast', 400]));
  assert.deepEqual(steps.map((s) => s.key), ['roast/0', 'cooked-lentils/0', 'cooked-lentils/1', 'roast/1']);
});

test('several recipes become one to cook: own amounts in each step, one weighing per food', () => {
  store.saveRecipe({ id: 'plain', title: 'Plain squash', component: { basis: 'raw', main_item: 'q', fridge_days: 3, freezer: false, thaw: '', reheat: '' }, items: [{ key: 'q', ingredient_id: 'squash', amount: 100, unit: 'g', state: 'raw' }], steps: [] }, null);
  const all = chosen(['roast', 800], ['plain', 150]);
  const one = asOne(all);
  const roast = one.steps.findIndex((s) => s.title.startsWith('Roasted squash: Roast'));
  assert.equal(one.steps[roast]!.text, `Roast {${keyOfMain(all[0]!.recipe, 0)}}.`);
  const amount = (place: number) => one.items.find((i) => i.key === keyOfMain(all[place]!.recipe, place))!.amount;
  assert.deepEqual([amount(0), amount(1)], [800, 150]);
  // Added up in the list, which knows both.
  assert.deepEqual(together(all)[0]!.items, [keyOfMain(all[0]!.recipe, 0), keyOfMain(all[1]!.recipe, 1)]);
  assert.deepEqual(one.parts.filter((p) => p.weigh).map((p) => p.recipe.id).sort(), ['plain', 'roast']);
  // Without a step to store it, the last one is for weighing.
  assert.ok(one.parts[one.steps.findIndex((s) => s.title === 'Roasted squash: Box')]!.weigh);
  assert.equal(asOne(chosen(['roast', 400])).steps[0]!.title, 'Roast');
});

test('knows what is at home', () => {
  plan.change([{ kind: 'stock', data: { ingredient_id: 'squash', amount: 300, unit: 'g', place: 'cupboard' } }, { kind: 'stock', data: { ingredient_id: 'pepper', level: 'empty', place: 'cupboard' } }]);
  const { home, empty } = plan.prep();
  assert.equal(home['i/squash']!.amount, 300);
  assert.deepEqual(empty, ['i/pepper']);
});

test('many changes by Claude do not mean many database queries', () => {
  for (let i = 0; i < 30; i++) plan.propose([meal(`m${i}`, i % 5, 'cooked-lentils', 60, 'dry')], 'Test', true);
  plan.propose([{ kind: 'stock', data: { ingredient_id: 'squash', amount: 300, unit: 'g', place: 'cupboard' } }], 'Test', true);
  let queries = 0;
  const count = new Watched({ all: (q, ...a) => (queries++, sql.all(q, ...a)), tx: (fn) => sql.tx(fn) });
  const counted = new Plan(count, new Store(count));
  assert.ok(counted.week(T).by_claude.length > 0);
  assert.ok(queries < 30, `week: ${queries}`);
  queries = 0;
  assert.equal(counted.kitchen().changes.length, 0);
  assert.ok(queries < 20, `kitchen: ${queries}`);
  queries = 0;
  assert.ok(counted.done('plan', T).length > 0);
  assert.equal(counted.done('pantry').length, 1);
  assert.ok(queries < 30, `changes: ${queries}`);
});

test('what is kept between requests is never out of date', () => {
  plan.propose([meal('a', 1, 'cooked-lentils', 60, 'dry')], 'Test', true);
  const change = () => {
    const found = plan.done('plan', addDays(T, 1)).find((c) => c.reason === 'Test');
    assert.deepEqual(plan.week(addDays(T, 1)).by_claude, found ? ['a'] : []);
    return found;
  };
  assert.ok(change());
  // A refused save leaves nothing behind.
  assert.throws(() => plan.change([{ kind: 'meal', id: 'a', base_version: 1, data: { note: 'x' } }, { kind: 'meal', id: 'none', base_version: 4, data: { note: 'x' } }]), StoreError);
  assert.equal(plan.meal('a').note, '');
  assert.ok(change());
  // Changed again by hand: Claude's change can no longer be undone.
  plan.change([{ kind: 'meal', id: 'a', base_version: 1, data: { note: 'x' } }]);
  assert.equal(change(), undefined);
  const { version, title } = store.getRecipe('cooked-lentils')!;
  store.saveRecipe({ id: 'cooked-lentils', title: 'Lentils' }, version);
  assert.notEqual(title, 'Lentils');
  assert.deepEqual(Object.values(plan.meal('a').recipe.names), ['Lentils']);
});

test('says what each meal takes once the pot is weighed', () => {
  plan.change([meal('a', 1, 'cooked-lentils', 60, 'dry'), meal('b', 2, 'cooked-lentils', 70, 'dry')]);
  assert.deepEqual(shares(need('cooked-lentils')!.meals, 130, 260).map((m) => [m.id, m.g]), [['a', 120], ['b', 140]]);
  // Planned in cooked grams: that is what it takes, whatever the pot gives.
  plan.change([meal('c', 1, 'roast', 150, 'cooked')]);
  assert.deepEqual(shares(need('roast')!.meals, 800, 500).map((m) => m.g), [150]);
});

test('food that is missing: cook less, or put the rest on the list', () => {
  const c = (id: string, dish: boolean, items: [string, number][]) => ({ id, title: id, base_servings: 2, component: { main_item: items[0]![0], basis: 'dry', dish }, items: items.map(([key, amount]) => ({ key, group: '', note: '', ingredient_id: key, component_id: null, amount, unit: 'g', state: 'dry' })), steps: [], names: Object.fromEntries(items.map(([key]) => [key, key])) }) as unknown as PrepRecipe;
  const chosen = [{ recipe: c('beans', false, [['bean', 100], ['salt', 2]]), g: 300 }, { recipe: c('stew', true, [['meat', 200], ['bean', 100]]), g: 4 }];
  const pantry: Pantry = { home: { 'i/bean': { amount: 250, unit: 'g' }, 'i/meat': { amount: 900, unit: 'g' } }, empty: [], spare: { 'i/bean': 50, 'i/meat': 900 }, extra: {} };
  const lines = together(chosen);
  assert.deepEqual(lines.map((l) => [l.food, l.amount, lackOf(l, pantry)?.text ?? null]), [['i/bean', 500, 'only 250 g at home'], ['i/salt', 6, 'not in your pantry'], ['i/meat', 400, null]]);
  assert.deepEqual(lessOf(chosen, pantry).map((x) => [x.recipe.id, x.g]), [['beans', 150], ['stew', 2]], 'nobody knows about the salt');
  assert.deepEqual(lessOf(chosen, { ...pantry, empty: ['i/salt'] , home: { ...pantry.home, 'i/salt': null } }).map((x) => x.recipe.id), ['stew'], 'no salt, no beans');
  const add = (to_cook: { component_id: string; g: number }[], extra: Pantry['extra'] = {}) => [...toList(chosen, to_cook, { ...pantry, extra })].map(([key, x]) => [key.split('/')[1], x && x.amount]);
  assert.deepEqual(add([]), [['bean', 450], ['salt', 6]], 'the other 200 g of beans are for planned meals');
  // The plan needs these beans and has put them on the list itself.
  assert.deepEqual(add([{ component_id: 'beans', g: 300 }]), [['bean', 150], ['salt', null]]);
  assert.deepEqual(add([], { 'i/bean': { amount: 450, unit: 'g' } })[0], ['bean', null], 'it is there already');
});

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { share } from '../shared/fix.ts';
import { addDays, today } from '../shared/plan.ts';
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
  plan = new Plan(sql, store);
  plan.change([
    { kind: 'target', id: `gym/${addDays(T, -1)}`, data: { kcal_min: 250, kcal_max: 400 } },
    ...[1, 2].map((n) => ({ kind: 'day', id: addDays(T, n), data: { type: 'gym' } })),
    { kind: 'stock', id: 'dry', data: { ingredient_id: 'lentils', amount: 1000, unit: 'g', place: 'cupboard' } },
  ]);
});
const lentils = (id: string, n: number, amount: number, data: object = {}) => ({ kind: 'meal', id, data: { date: addDays(T, n), role: id, items: [{ key: 'l', component_id: 'cooked-lentils', amount, unit: 'g', state: 'dry' }], ...data } });
const cook = (basis_g: number) => plan.weighed({ component_id: 'cooked-lentils', basis_g, cooked_g: basis_g * 2 });
const amounts = () => ['a', 'b'].map((id) => plan.meal(id).items[0]!.amount);

test('more goes to the nearest meal first, less comes off the last one, never more than 10%', () => {
  const uses = [{ meal_id: 'a', amount: 100 }, { meal_id: 'b', amount: 60 }];
  assert.deepEqual(share(uses, 12), [{ meal_id: 'a', amount: 110 }, { meal_id: 'b', amount: 62 }]);
  assert.deepEqual(share(uses, 50), [{ meal_id: 'a', amount: 110 }, { meal_id: 'b', amount: 66 }]);
  assert.deepEqual(share(uses, 50, true), []);
  assert.deepEqual(share(uses, -8), [{ meal_id: 'b', amount: 54 }, { meal_id: 'a', amount: 98 }]);
  assert.deepEqual(share(uses, -40), [], 'too little for everyone is a question');
  assert.deepEqual(share(uses, 1), []);
});

test('the pot gave a little more: later meals take it, it is said, and undone only once', () => {
  plan.change([lentils('a', 1, 100), lentils('b', 2, 100)]);
  cook(215);
  assert.deepEqual(amounts(), [110, 105]);
  const [fix] = plan.fixes();
  assert.match(fix!.text, /20 g more Cooked lentils\. .*10 g more Cooked lentils\. The pot gave a little more/);
  assert.equal(plan.week(addDays(T, 1)).by_claude.length, 0);
  plan.resolve(fix!.id, 'undo');
  assert.deepEqual([amounts(), plan.fixes()], [[100, 100], []]);
  const box = plan.kitchen().foods.find((f) => f.component_id)!.lots[0]!;
  plan.dated([{ kind: 'stock', id: box.id, base_version: box.version, data: { use_by: addDays(T, 3) } }]);
  assert.deepEqual(amounts(), [100, 100], 'an undone fix is not made again');
});

test('the pot gave a little less: the last meal takes less', () => {
  plan.change([lentils('a', 1, 100), lentils('b', 2, 100)]);
  cook(192);
  assert.deepEqual(amounts(), [100, 92]);
  assert.match(plan.fixes()[0]!.text, /16 g less Cooked lentils\. The pot gave a little less/);
  assert.deepEqual(plan.kitchen().to_cook, []);
});

test('nothing is changed when a day would miss its targets, has none, or when too much is missing', () => {
  // 130 g are 390 kcal: 10% more would be over 400.
  plan.change([lentils('a', 1, 130), lentils('b', 2, 100)]);
  cook(250);
  assert.deepEqual(amounts(), [130, 110], 'only the day with room');

  plan.change([{ kind: 'meal', id: 'c', data: { date: addDays(T, 3), role: 'c', items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }] } }]);
  assert.equal(plan.fixes().length, 1);
});

test('too little for everyone stays a question', () => {
  plan.change([lentils('a', 1, 100), lentils('b', 2, 100)]);
  cook(150);
  assert.deepEqual([amounts(), plan.fixes()], [[100, 100], []]);
});

test('a small rest of a pack is used up once its date is known, all of it or nothing', () => {
  const raw = (id: string, n: number, amount: number) => ({ kind: 'meal', id, data: { date: addDays(T, n), role: id, items: [{ key: 'l', ingredient_id: 'lentils', amount, unit: 'g', state: 'dry' }] } });
  plan.change([raw('a', 1, 100), { kind: 'stock', id: 'dry', base_version: 1, data: { amount: 105 } }]);
  plan.dated([{ kind: 'stock', id: 'dry', base_version: 2, data: { use_by: addDays(T, 2) } }]);
  assert.equal(plan.meal('a').items[0]!.amount, 105);
  assert.match(plan.fixes()[0]!.text, /5 g more Beluga lentils\. So nothing is left over/);
  plan.change([{ kind: 'stock', id: 'two', data: { ingredient_id: 'lentils', amount: 40, unit: 'g', place: 'fridge' } }]);
  plan.dated([{ kind: 'stock', id: 'two', base_version: 1, data: { use_by: addDays(T, 2) } }]);
  assert.equal(plan.fixes().length, 1);
});

const pack = (id: string, n: number, amount: number) => ({ kind: 'meal', id, data: { date: addDays(T, n), role: id, items: [{ key: 'l', ingredient_id: 'lentils', amount, unit: 'g', state: 'dry' }] } });

test('a plan by Claude that leaves a small rest: the meal takes it, and undoing the plan undoes both', () => {
  plan.change([{ kind: 'stock', id: 'dry', base_version: 1, data: { amount: 105, use_by: addDays(T, 2) } }]);
  const made = plan.propose([pack('a', 1, 100)], 'Lentils', false);
  plan.resolve(made.id, 'accept');
  assert.equal(plan.meal('a').items[0]!.amount, 105);
  assert.deepEqual(plan.fixes()[0]!.meals, ['a']);
  assert.ok(plan.week(addDays(T, 1)).by_claude !== undefined && plan.done('plan', addDays(T, 1)).some((c) => c.id === made.id), 'still in the list, to undo');
  plan.resolve(made.id, 'undo');
  assert.throws(() => plan.meal('a'));
});

test('an amount typed by hand stays, the rest is only offered', () => {
  plan.change([{ kind: 'stock', id: 'dry', base_version: 1, data: { amount: 105, use_by: addDays(T, 2) } }, pack('a', 1, 100)]);
  assert.deepEqual([plan.meal('a').items[0]!.amount, plan.fixes()], [100, []]);
  assert.equal(plan.meal('a').recipe.rest!.added_l!.basis_g, 5);
});

test('a large extra is shared between the later meals with one tap, and says which day is then over', () => {
  plan.change([lentils('a', 1, 100), lentils('b', 2, 50)]);
  // 10 g go into the first one by themselves. The second day misses its targets, so it is left alone.
  cook(210);
  const [left] = plan.kitchen().unplanned;
  const share = plan.shareView(left!.lot_id)!;
  assert.equal(share.meals, 2);
  assert.deepEqual(share.over, [addDays(T, 1)], '140 g are 420 kcal');
  plan.share(left!.lot_id);
  const [a, b] = amounts() as [number, number];
  assert.ok(a + b <= 210 && a + b >= 208, `${a} + ${b}`);
  assert.deepEqual(plan.kitchen().unplanned, []);
  plan.resolve(plan.fixes()[0]!.id, 'undo');
  assert.deepEqual(amounts(), [110, 50]);
  assert.equal(plan.shareView('dry'), null);
});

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
let T: string; // Cloudflare's clock only starts with the first request
const ago = (days: number) => addDays(T, -days);
const noon = (date: string) => `${date}T11:00:00.000Z`;
beforeEach(() => {
  T = today();
  sql = emptySql();
  store = new Store(sql);
  seed(store);
  store.saveIngredient({ id: 'oil', name: 'Olive oil' }, null);
  plan = new Plan(sql, store);
});
const lot = (id: string, data: object, base_version: number | null = null) => ({ kind: 'stock', id, base_version, data: { place: 'fridge', ...data } });
const eggs = (id: string, amount: number, date: string, data: object = {}) => lot(id, { ingredient_id: 'egg', amount, unit: 'pc', counted_at: noon(date), ...data });
const meal = (id: string, date: string, amount: number, data: object = {}) =>
  ({ kind: 'meal', id, data: { date, role: id, items: [{ key: 'e', ingredient_id: 'egg', amount, unit: 'pc' }], ...data } });
const eaten = (id: string, data: object = {}) => ({ kind: 'eaten', id, data: { status: 'eaten', ...data } });
const food = (id = 'egg', until?: string) => plan.kitchen(until).foods.find((f) => (f.ingredient_id ?? f.component_id) === id)!;
const left = (id?: string) => food(id).left?.amount;
const line = (name: string, until?: string) => plan.kitchen(until).shopping.lines.find((l) => l.name === name);

test('a meal only comes off the stock when it is confirmed', () => {
  plan.change([eggs('a', 10, ago(3)), meal('m', ago(1), 2), meal('next', addDays(T, 1), 4)]);
  assert.equal(left(), 10);
  assert.equal(food().if_eaten!.amount, 8);
  assert.deepEqual(food().needed, [{ unit: 'pc', amount: 4 }]);
  assert.deepEqual(plan.week(T).open.map((o) => o.id), ['m']);
  plan.change([eaten('m')]);
  assert.equal(left(), 8);
  assert.equal(food().if_eaten, null);
  assert.equal(food().lots[0]!.counted, false);
  assert.deepEqual(plan.kitchen().open, []);
  // Correcting the amount afterwards corrects the stock.
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { items: [{ key: 'e', ingredient_id: 'egg', amount: 3, unit: 'pc' }] } }]);
  assert.equal(left(), 7);
  plan.change([{ kind: 'eaten', id: 'm', base_version: 1, data: { status: 'skipped' } }]);
  const totalKcal = () => plan.week(ago(1)).days.find((d) => d.date === ago(1))!.macros.totals.kcal;
  assert.equal(totalKcal(), 0, 'a skipped meal does not count in the day');
  assert.equal(left(), 10);
  assert.deepEqual(plan.kitchen().open, []);
  plan.change([{ kind: 'eaten', id: 'm', base_version: 2, data: null }]);
  assert.ok(totalKcal() > 0);
  assert.equal(plan.kitchen().open.length, 1);
  assert.throws(() => plan.change([eaten('next')]), /still to come/);
  assert.throws(() => plan.change([eaten('nothing')]), /No meal/);
});

test('a count wins: earlier days and meals confirmed before it are already in it', () => {
  plan.change([eggs('a', 5, ago(1)), meal('before', ago(2), 2), meal('same', ago(1), 1), meal('late', ago(1), 1), meal('in', ago(1), 1)]);
  plan.change([eaten('before'), eaten('same', { at: `${ago(1)}T08:00:00.000Z` }), eaten('late'), eaten('in', { counted: true })]);
  assert.equal(left(), 4); // only "late" was confirmed after the count, and not in it
  plan.change([lot('a', { ingredient_id: 'egg', amount: 3, unit: 'pc' }, 1)]);
  assert.equal(left(), 3);
  assert.equal(food().lots[0]!.counted, true);
  plan.change([meal('today', T, 1), meal('other', T, 0)]);
  assert.deepEqual(plan.kitchen().ask, { today: ['Egg'] });
});

test('counting one pack settles the others, and undo brings everything back', () => {
  plan.change([eggs('a', 4, ago(5), { use_by: addDays(T, 1) }), eggs('b', 6, ago(5), { use_by: addDays(T, 9) }), meal('m', ago(2), 3), eaten('m')]);
  const amounts = () => Object.fromEntries(food().lots.map((l) => [l.id, l.left]));
  assert.deepEqual(amounts(), { a: 1, b: 6 }); // what expires first is used first
  const c = plan.propose([{ kind: 'stock', id: 'a', base_version: 1, data: { amount: 2 } }], 'Counted', true);
  assert.deepEqual(amounts(), { a: 2, b: 6 }); // the 3 eaten eggs do not move over to b
  assert.deepEqual(c.other, ['Egg: 4 pc → 2 pc']);
  assert.equal(plan.kitchen().changes.length, 1);
  assert.equal(plan.planning().changes.length, 0);
  plan.resolve(c.id, 'undo');
  assert.deepEqual(amounts(), { a: 1, b: 6 });
  plan.change([{ kind: 'stock', id: 'a', base_version: 3, data: null }]);
  assert.deepEqual(amounts(), { b: 6 });
});

test('emergency packs and expired food are not planned in', () => {
  plan.change([
    eggs('a', 2, ago(1), { use_by: addDays(T, 1) }), eggs('sos', 6, ago(1), { reserve: true, place: 'freezer' }),
    meal('soon', addDays(T, 1), 1), meal('late', addDays(T, 3), 2),
  ]);
  assert.equal(left(), 2);
  assert.deepEqual(food().lots.find((l) => l.id === 'a')!.too_late_for, [`late/${addDays(T, 3)}`]);
  assert.deepEqual(line('Egg')!.buy, { unit: 'pc', amount: 2 });
  assert.equal(line('Egg', addDays(T, 2)), undefined);
});

test('grams and pieces add up, whole packs are rounded up', () => {
  store.saveIngredient({ id: 'egg', pack_g: 500 }, 1); // 10 eggs of 50 g
  plan.change([lot('a', { ingredient_id: 'egg', amount: 100, unit: 'g', counted_at: noon(ago(1)) }), meal('m', addDays(T, 1), 13)]);
  assert.deepEqual(food().needed, [{ unit: 'g', amount: 650 }]);
  const l = line('Egg')!;
  assert.deepEqual([l.buy, l.packs], [{ unit: 'g', amount: 550 }, 2]);
});

test('what cannot be counted is named, never assumed', () => {
  plan.change([
    { kind: 'meal', id: 'm', data: { date: addDays(T, 1), role: 'Dinner', recipe_id: 'egg-lentils', items: [
      { key: 'c', component_id: 'cooked-lentils', amount: 150, unit: 'g', state: 'cooked' }, { key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'tsp' }] } },
    lot('p', { ingredient_id: 'pepper', amount: 20 }), lot('oil', { ingredient_id: 'oil', level: 'low' }),
  ]);
  const { shopping } = plan.kitchen();
  assert.deepEqual(shopping.unsure.map((u) => `${u.name}: ${u.need}, ${u.reason}`), [
    'Beluga lentils: 60 g, not in your stock', 'Black pepper: 1 tsp, weight per teaspoon unknown', 'Cooked lentils: 150 g, dry weight unknown', 'Egg: 2 pc, not in your stock']);
  assert.deepEqual(shopping.lines.map((l) => [l.name, l.buy, l.why]), [['Olive oil', null, ['running low']]]);
});

test('cooked food is used first, the rest is cooked from its ingredients', () => {
  plan.change([
    lot('box', { component_id: 'cooked-lentils', amount: 40, counted_at: noon(ago(1)) }), lot('dry', { ingredient_id: 'lentils', amount: 500, place: 'cupboard', counted_at: noon(ago(1)) }),
    { kind: 'meal', id: 'm', data: { date: T, role: 'Dinner', recipe_id: 'egg-lentils' } }, eaten('m'),
  ]);
  assert.equal(left('cooked-lentils'), 0);
  assert.equal(left('lentils'), 480);
  assert.throws(() => plan.change([lot('x', { component_id: 'egg-lentils', amount: 5 })]), /not a component/);
  assert.throws(() => plan.change([lot('x', { ingredient_id: 'egg' })]), /amount or a level/);
  assert.throws(() => store.deleteIngredient('oil', 1) as never ?? plan.change([lot('x', { ingredient_id: 'oil', level: 'have' })]), /No ingredient/);
});

test('using more than there was is pointed out', () => {
  plan.change([eggs('a', 1, ago(2)), meal('m', ago(1), 3), eaten('m')]);
  assert.deepEqual([left(), food().short], [0, true]);
});

test('extras, the Migros list and buying', () => {
  plan.change([eggs('a', 1, ago(2)), meal('m', addDays(T, 1), 3), lot('oil', { ingredient_id: 'oil', level: 'empty' })]);
  const s = plan.propose([{ kind: 'shopping', data: { ingredient_id: 'egg', amount: 10, unit: 'pc', note: '20% off' } }, { kind: 'shopping', id: 'paste', data: { name: 'Toothpaste' } }], 'Promotion', false);
  assert.equal(line('Egg')!.buy!.amount, 2);
  plan.resolve(s.id, 'accept');
  assert.equal(line('Egg')!.buy!.amount, 12);
  assert.ok(line('Toothpaste'));
  plan.change([{ kind: 'shopping', id: 'oil', data: { ingredient_id: 'oil', wanted: false, packs: 1 } }]);
  assert.equal(line('Olive oil')!.sent!.packs, 1);

  const c = plan.proposeBought([{ ingredient_id: 'egg', amount: 10, unit: 'pc', use_by: addDays(T, 20) }, { ingredient_id: 'oil' }, { shopping_id: 'paste' }]);
  assert.deepEqual(plan.kitchen().shopping.lines, []);
  assert.deepEqual([left(), food('oil').lots[0]!.level, food().lots.length, food().lots[1]!.place], [11, 'have', 2, 'fridge']);
  plan.resolve(c.id, 'undo');
  assert.deepEqual([left(), plan.kitchen().shopping.lines.length], [1, 3]);
});

test('open meals change what to buy only as a hint', () => {
  plan.change([eggs('a', 3, ago(3)), meal('open', ago(1), 2), meal('m', addDays(T, 1), 3)]);
  const l = line('Egg')!;
  assert.deepEqual([l.buy, l.if_eaten!.amount], [null, 2]);
});

test('old counts move forward without changing what is left', () => {
  plan.change([eggs('a', 20, ago(60)), eggs('sos', 6, ago(60), { reserve: true }), meal('old', ago(40), 2), meal('edge', ago(21), 3), meal('new', ago(5), 4)]);
  plan.change([eaten('old'), eaten('edge'), eaten('new')]);
  assert.equal(left(), 11);
  const lots = plan.export().stock;
  assert.deepEqual(lots.map((l) => [l.id, l.amount, l.counted_at.slice(0, 10)]).sort(), [['a', 18, ago(21)], ['sos', 6, ago(60)]]);
  plan.change([{ kind: 'eaten', id: 'edge', base_version: 1, data: { status: 'skipped' } }]);
  assert.equal(left(), 14);
});

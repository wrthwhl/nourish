import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store, type Sql } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { freeze } from '../shared/stock.ts';
import { swissTime } from '../shared/reminders.ts';
import { missingText } from '../shared/today.ts';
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
  // Correcting what was eaten corrects the stock. The plan of an eaten meal no longer counts.
  assert.throws(() => plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { servings: 2 } }]), /already eaten/);
  plan.change([{ kind: 'eaten', id: 'm', base_version: 1, data: { amounts: [{ key: 'added_e', amount: 3 }] } }]);
  assert.equal(left(), 7);
  plan.change([{ kind: 'eaten', id: 'm', base_version: 2, data: { status: 'skipped' } }]);
  const totalKcal = () => plan.week(ago(1)).days.find((d) => d.date === ago(1))!.macros.totals.kcal;
  assert.equal(totalKcal(), 0, 'a skipped meal does not count in the day');
  assert.equal(left(), 10);
  assert.deepEqual(plan.kitchen().open, []);
  plan.change([{ kind: 'eaten', id: 'm', base_version: 3, data: null }]);
  assert.ok(totalKcal() > 0);
  assert.equal(plan.kitchen().open.length, 1);
  assert.throws(() => plan.change([eaten('next')]), /still to come/);
  plan.change([{ kind: 'eaten', id: 'next', data: { status: 'skipped' } }]);
  assert.deepEqual(food().needed, [], 'skipped ahead, it needs nothing any more');
  plan.change([{ kind: 'eaten', id: 'next', base_version: 1, data: null }]);
  assert.deepEqual(food().needed, [{ unit: 'pc', amount: 4 }]);
  assert.throws(() => plan.change([eaten('nothing')]), /No meal/);
});

test('a count wins: earlier days and meals confirmed before it are already in it', () => {
  plan.change([eggs('a', 5, ago(1)), meal('before', ago(2), 2), meal('same', ago(1), 1), meal('late', ago(1), 1)]);
  plan.change([eaten('before'), eaten('same', { at: `${ago(1)}T08:00:00.000Z` }), eaten('late')]);
  assert.equal(left(), 4); // only "late" was confirmed after the count
  plan.change([lot('a', { ingredient_id: 'egg', amount: 3, unit: 'pc' }, 1)]);
  assert.equal(left(), 3);
  assert.equal(food().lots[0]!.counted, true);
});

test('a meal names what is missing for it, and never counts what nobody entered', () => {
  const lacks = (id: string) => plan.meal(id).lacks;
  plan.change([eggs('a', 3, ago(1)), lot('l', { ingredient_id: 'lentils', amount: 20, counted_at: noon(ago(1)) }),
    meal('first', T, 2), meal('second', T, 4, { items: [
      { key: 'e', ingredient_id: 'egg', amount: 4, unit: 'pc' }, { key: 'o', ingredient_id: 'oil', amount: 5, unit: 'g' },
      { key: 'c', component_id: 'cooked-lentils', amount: 60, unit: 'g', state: 'dry' },
    ] })]);
  assert.deepEqual(lacks('first'), {});
  // The meal before it takes its share first.
  assert.deepEqual(missingText(plan.ahead().lacks.second), ['Egg: 3 pc missing', `${store.getIngredient('lentils')!.name}: 40 g missing`]);
  assert.deepEqual(missingText(lacks('second')!.added_e), ['Egg: 3 pc missing']);
  assert.deepEqual(lacks('second')!.added_o, [{ name: 'Olive oil', state: 'unknown', amount: null, about: false }]);
  assert.deepEqual(missingText(lacks('second')!.added_o), []);
  // No box: it names what it is cooked from.
  const lentils = store.getIngredient('lentils')!.name;
  assert.deepEqual(missingText(lacks('second')!.added_c), [`${lentils}: 40 g missing`]);
  plan.change([lot('o', { ingredient_id: 'oil', level: 'empty' })]);
  assert.deepEqual(missingText(lacks('second')!.added_o, 'Olive oil'), ['none left']);
  plan.change([lot('o', { level: 'have' }, 1)]);
  assert.equal(lacks('second')!.added_o, undefined);
  plan.change([eaten('first'), eaten('second')]);
  assert.equal(lacks('second'), undefined);
});

const iso = (date: string, time: string) => new Date(swissTime(date, time)).toISOString();
const role = (r: string) => ({ role: r });
test('a meal ticked late counts from its usual time, and the other possible amount is one tap away', () => {
  // Counted at 15:00: lunch was before it, dinner after it. Both are ticked the next day.
  plan.change([eggs('a', 10, ago(1), { counted_at: iso(ago(1), '15:00') }), lot('l', { ingredient_id: 'lentils', amount: 500, counted_at: iso(ago(1), '11:00') }),
    meal('lunch', ago(1), 2, { ...role('Lunch'), items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }, { key: 'l', ingredient_id: 'lentils', amount: 60, unit: 'g', state: 'dry' }] }), meal('dinner', ago(1), 3, role('Dinner'))]);
  plan.change([eaten('lunch')]);
  assert.deepEqual([left(), left('lentils')], [10, 440]); // each food by its own count
  const guess = plan.leftNow(['lunch']).map((f) => [f.name, f.left.amount, f.other.amount]);
  assert.deepEqual(guess.sort(), [['Beluga lentils', 440, 500], ['Egg', 10, 8]]);
  plan.change([eaten('dinner')]);
  assert.equal(left(), 7);
  assert.deepEqual(plan.leftNow(['lunch', 'dinner']).find((f) => f.name === 'Egg')!.other.amount, 8);

  const [fix] = plan.leftNow(['dinner']);
  assert.deepEqual([fix!.left.amount, fix!.other.amount], [7, 10]);
  plan.change(fix!.fix.map(({ id, base_version, amount }) => ({ kind: 'stock', id, base_version, data: { amount } })));
  assert.deepEqual([left(), left('lentils')], [10, 440]); // a new count for this food only
  // A planned time beats the usual one.
  plan.change([meal('late-lunch', ago(1), 1, role('Lunch')), { kind: 'meal_time', id: 'late-lunch', data: { time: '16:00' } }, eaten('late-lunch')]);
  assert.equal(plan.export().eaten.find((e) => e.id === 'late-lunch')!.at, iso(ago(1), '16:00'));
  // Nothing counted that day: nothing to check.
  plan.change([meal('old', ago(3), 1), eaten('old')]);
  assert.deepEqual(plan.leftNow(['old']), []);
});

test('several packs are corrected together', () => {
  plan.change([eggs('a', 2, ago(1), { use_by: addDays(T, 1), counted_at: iso(ago(1), '08:00') }), eggs('b', 6, ago(1), { counted_at: iso(ago(1), '08:00') }), meal('m', ago(1), 3, role('Lunch')), eaten('m')]);
  const [f] = plan.leftNow(['m']);
  assert.deepEqual([f!.left.amount, f!.other.amount, f!.fix.length], [5, 8, 2]);
  plan.change(f!.fix.map(({ id, base_version, amount }) => ({ kind: 'stock', id, base_version, data: { amount } })));
  assert.equal(left(), 8);
});

const lentils = (id: string, date: string, amount: number, state = 'dry', r = 'Dinner') => ({ kind: 'meal', id, data: { date, role: r, items: [{ key: 'l', component_id: 'cooked-lentils', amount, unit: 'g', state }] } });
const portion = (id: string) => { const p = plan.meal(id).recipe.cooked?.added_l; return p && [Math.round(p.basis_g), Math.round(p.cooked_g)]; };
const near = (a: number | null | undefined, b: number) => assert.ok(a != null && Math.abs(a - b) < 0.6, `${a} is not ${b}`);

test('a weighed batch makes a box, uses up what went in, and tells cooked grams', () => {
  plan.change([lot('dry', { ingredient_id: 'lentils', amount: 500, place: 'cupboard', counted_at: noon(ago(3)) }), lentils('m', addDays(T, 1), 60), lentils('far', addDays(T, 9), 60)]);
  assert.equal(portion('m'), undefined);
  const at = iso(ago(1), '18:00');
  const { change: c } = plan.proposeWeighed({ component_id: 'cooked-lentils', basis_g: 100, cooked_g: 210, cooked_at: at });
  assert.deepEqual(c.other, ['Cooked lentils: 100 g dry → 210 g cooked', 'Cooked lentils: 210 g cooked']);
  assert.equal(left('lentils'), 400); // once, not again with the meal
  near(food('cooked-lentils').cooked_left, 210);
  const [box] = food('cooked-lentils').lots;
  assert.equal(box!.use_by, addDays(ago(1), 4));
  assert.deepEqual(portion('m'), [60, 126]);
  assert.equal(portion('far'), undefined, 'the box is too old by then');
  assert.deepEqual(box!.needed_by.map((n) => [n.meal_id, Math.round(n.g)]), [['m', 126]]);
  assert.equal(box!.spare, 40);

  // Dinner around the time it was weighed comes from the box, also when ticked the next day.
  plan.change([lentils('d', ago(1), 50, 'dry', 'Dinner'), eaten('d', { at: iso(ago(1), '17:30') })]);
  assert.equal(left('cooked-lentils'), 50);
  assert.deepEqual(portion('d'), [50, 105]);
  // Counted in cooked grams. The eaten meal stays with the box and does not move to the dry food.
  plan.change([{ kind: 'stock', id: box!.id, base_version: 1, data: { cooked_g: 200 } }]);
  near(left('cooked-lentils'), 95.2);
  assert.equal(left('lentils'), 400);
  assert.deepEqual(portion('d'), [50, 105]);
  plan.change([{ kind: 'stock', id: box!.id, base_version: 2, data: { cooked_g: 0 } }]);
  assert.equal(left('lentils'), 400);

  assert.throws(() => plan.weighed({ component_id: 'egg-lentils', basis_g: 1, cooked_g: 2 }), /not a component/);
  assert.throws(() => plan.weighed({ component_id: 'cooked-lentils', basis_g: 100, cooked_g: 200, boxes: [{ cooked_g: 50 }] }), /add up to 50 g/);
  assert.throws(() => plan.change([lot('x', { component_id: 'cooked-lentils', amount: 5 }), { kind: 'stock', id: 'y', data: { component_id: 'cooked-lentils', cooked_g: 5, place: 'fridge' } }]), /no weighed batch/);
  assert.throws(() => plan.change([lot('x', { component_id: 'cooked-lentils', amount: 5, batch_id: 'nope' })]), /No batch/);
});

test('a rounding rest is no box, a real rest is', () => {
  // 300 g cooked from 500 g: 50 g cooked are 83.333 g raw, and the meal says 83.3.
  plan.weighed({ id: 'b', component_id: 'cooked-lentils', basis_g: 500, cooked_g: 300, cooked_at: noon(ago(2)), boxes: [{ cooked_g: 50, use_by: T }, { cooked_g: 250, use_by: addDays(T, 2) }] });
  const small = food('cooked-lentils').lots.find((l) => l.left! < 100)!;
  plan.change([lentils('d', ago(1), 83.3), eaten('d', { at: iso(ago(1), '19:00') })]);
  assert.deepEqual(food('cooked-lentils').lots.map((l) => l.id === small.id), [false]);
  near(left('cooked-lentils'), 416.7);
  plan.change([{ kind: 'stock', id: food('cooked-lentils').lots[0]!.id, base_version: 1, data: { cooked_g: 1 } }]);
  near(food('cooked-lentils').cooked_left, 1);
});

test('each batch keeps its own factor, and a mistake goes away completely', () => {
  plan.change([lot('dry', { ingredient_id: 'lentils', amount: 500, place: 'cupboard', counted_at: noon(ago(5)) })]);
  plan.weighed({ id: 'one', component_id: 'cooked-lentils', basis_g: 100, cooked_g: 200, cooked_at: noon(ago(2)) });
  plan.weighed({ id: 'two', component_id: 'cooked-lentils', basis_g: 100, cooked_g: 220, cooked_at: noon(ago(1)), boxes: [{ cooked_g: 110 }, { cooked_g: 110, place: 'freezer' }] });
  assert.equal(left('lentils'), 300);
  plan.change([lentils('m', T, 150)]);
  assert.deepEqual(portion('m'), [150, 310]);
  assert.equal(food('cooked-lentils').lots.find((l) => l.place === 'freezer')!.use_by, null);
  // A corrected weight changes the boxes and meals with it.
  plan.change([{ kind: 'batch', id: 'two', base_version: 1, data: { cooked_g: 240 } }]);
  assert.deepEqual(portion('m'), [150, 320]);
  const c = plan.propose([{ kind: 'batch', id: 'two', base_version: 2, data: null }], 'Mistake', true);
  assert.equal(left('lentils'), 400);
  near(food('cooked-lentils').cooked_left, 200);
  plan.resolve(c.id, 'undo');
  assert.equal(left('lentils'), 300);
  assert.equal(food('cooked-lentils').lots.length, 3);
});

test('a part of a box is frozen, and both keep their batch', () => {
  plan.weighed({ id: 'b', component_id: 'cooked-lentils', basis_g: 100, cooked_g: 210, cooked_at: noon(ago(1)), boxes: [{ cooked_g: 210, use_by: addDays(T, 2) }] });
  plan.change([lentils('m', T, 30)]);
  const lots = () => food('cooked-lentils').lots;
  plan.change(freeze(lots()[0]!, 40));
  const [fridge, frozen] = [lots().find((l) => l.place === 'fridge')!, lots().find((l) => l.place === 'freezer')!];
  assert.deepEqual([fridge.left, fridge.use_by, frozen.left, frozen.use_by], [60, addDays(T, 2), 40, null]);
  near(frozen.cooked_left, 84);
  near(food('cooked-lentils').cooked_left, 210);
  assert.deepEqual([fridge.batch_id, frozen.batch_id], ['b', 'b']);
  assert.deepEqual(portion('m'), [30, 63], 'the meal still eats from the fridge');
  plan.change(freeze(fridge, 60));
  assert.deepEqual(lots().map((l) => [l.place, l.left]).sort(), [['freezer', 40], ['freezer', 60]], 'all of it only moves');
});

test('food planned in cooked weight counts once its batch is weighed', () => {
  const day = () => plan.week(T).days.find((d) => d.date === T)!.macros;
  plan.change([lentils('m', T, 130, 'cooked')]);
  assert.equal(day().totals.kcal, 0);
  assert.match(day().gaps[0]!.reason, /needs a weighed batch/);
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 100, cooked_g: 200, cooked_at: noon(ago(20)) });
  plan.change([{ kind: 'stock', id: food('cooked-lentils').lots[0]!.id, base_version: 1, data: { amount: 0 } }]);
  store.saveRecipe({ id: 'cooked-lentils', component: { basis: 'dry', main_item: 'l', fridge_days: 4, freezer: false } }, 1);
  assert.equal(day().totals.kcal, 0, 'an old batch says nothing about the next one');
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 100, cooked_g: 260, cooked_at: noon(ago(1)) });
  near(day().totals.kcal, 150);
  assert.deepEqual(day().gaps, []);
  assert.deepEqual(portion('m'), [50, 130]);
  assert.deepEqual(plan.kitchen().shopping.unsure, []);
  // More than the box holds: the rest is estimated from the last batch.
  plan.change([lentils('n', addDays(T, 1), 200, 'cooked')]);
  assert.deepEqual(plan.kitchen().shopping.unsure.map((u) => `${u.need}, ${u.reason}`), ['~30 g, not in your pantry']);
});

test('counting one pack settles the others, and undo brings everything back', () => {
  plan.change([eggs('a', 4, ago(5), { use_by: addDays(T, 1) }), eggs('b', 6, ago(5), { use_by: addDays(T, 9) }), meal('m', ago(2), 3), eaten('m')]);
  const amounts = () => Object.fromEntries(food().lots.map((l) => [l.id, l.left]));
  assert.deepEqual(amounts(), { a: 1, b: 6 }); // what expires first is used first
  const c = plan.propose([{ kind: 'stock', id: 'a', base_version: 1, data: { amount: 2 } }], 'Counted', true);
  assert.deepEqual(amounts(), { a: 2, b: 6 }); // the 3 eaten eggs do not move over to b
  assert.deepEqual(c.other, ['Egg: 4 pc → 2 pc']);
  assert.deepEqual([plan.kitchen().changes.length, plan.done('pantry').length, plan.done('targets').length], [0, 1, 0]);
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
    'Beluga lentils: 60 g, not in your pantry', 'Black pepper: 1 tsp, weight per tsp unknown', 'Cooked lentils: 150 g, dry weight unknown', 'Egg: 2 pc, not in your pantry']);
  assert.deepEqual(shopping.lines.map((l) => [l.name, l.buy, l.why]), [['Olive oil', null, ['running low']]]);
});

test('planning cooks what no box has, but a meal that was eaten took only what was in the box', () => {
  plan.change([
    lot('box', { component_id: 'cooked-lentils', amount: 40, counted_at: noon(ago(1)) }), lot('dry', { ingredient_id: 'lentils', amount: 500, place: 'cupboard', counted_at: noon(ago(1)) }),
    { kind: 'meal', id: 'm', data: { date: T, role: 'Dinner', recipe_id: 'egg-lentils' } },
  ]);
  assert.deepEqual([plan.kitchen().to_cook[0]!.g, Math.round(food('lentils').needed[0]!.amount)], [20, 20]);
  plan.change([eaten('m')]);
  assert.deepEqual([left('cooked-lentils'), left('lentils')], [0, 500]);
  assert.deepEqual(plan.lessInBox(['m']).map((l) => [l.name, l.cooked, l.had, l.planned]), [['Cooked lentils', false, 40, 60]]);
  assert.throws(() => plan.change([lot('x', { component_id: 'egg-lentils', amount: 5 })]), /not a component/);
  assert.throws(() => plan.change([lot('x', { ingredient_id: 'egg' })]), /amount or a level/);
  assert.throws(() => store.deleteIngredient('oil', 1) as never ?? plan.change([lot('x', { ingredient_id: 'oil', level: 'have' })]), /No ingredient/);
});

test('using more than there was is pointed out', () => {
  plan.change([eggs('a', 1, ago(2)), meal('m', ago(1), 3), eaten('m')]);
  assert.deepEqual([left(), food().short], [0, true]);
  // Bought since: it is known again what is there.
  plan.change([eggs('b', 6, T, { counted_at: new Date().toISOString() })]);
  assert.deepEqual([left(), food().short], [6, false]);
  plan.change([meal('today', T, 7), eaten('today', { at: new Date(Date.now() + 1000).toISOString() })]);
  assert.equal(food().short, true);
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

test('food past a best-before date still counts, past a use-by date it does not', () => {
  const milk = (id: string, best_before: boolean) => eggs(id, 4, ago(1), { use_by: T, best_before });
  plan.change([milk('a', true), meal('m', addDays(T, 2), 3)]);
  const buy = () => plan.kitchen().shopping.lines.find((l) => l.ingredient_id === 'egg')?.buy?.amount;
  assert.equal(buy(), undefined);
  assert.deepEqual(food('egg').lots[0]!.too_late_for, []);
  // The kind is kept when the pack is counted again, and it can be corrected.
  plan.change([{ kind: 'stock', id: 'a', base_version: 1, data: { amount: 4 } }]);
  assert.equal(food('egg').lots[0]!.best_before, true);
  plan.change([{ kind: 'stock', id: 'a', base_version: 2, data: { best_before: false } }]);
  assert.equal(buy(), 3);
  assert.equal(food('egg').lots[0]!.too_late_for.length, 1);
});

test('cooked food has no best-before date, and a purchase keeps the kind of date', () => {
  assert.throws(() => plan.change([{ kind: 'stock', id: 'box', data: { component_id: 'cooked-lentils', amount: 50, place: 'fridge', use_by: T, best_before: true } }]), /use-by date/);
  plan.proposeBought([{ ingredient_id: 'egg', amount: 10, unit: 'pc', use_by: addDays(T, 20), best_before: true }]);
  assert.equal(food('egg').lots.at(-1)!.best_before, true);
});

test('packs without a date are listed until each has one, is estimated or needs none', () => {
  const ids = () => plan.kitchen().dates.map((d) => d.lot_id);
  const of = (id: string) => plan.kitchen().foods.flatMap((f) => f.lots).find((l) => l.id === id)!;
  plan.change([
    eggs('old', 6, T, { use_by: addDays(T, 5), best_before: true }), eggs('new', 10, T, { place: 'cupboard' }), eggs('gone', 0, T),
    lot('oats', { ingredient_id: 'lentils', amount: 500, unit: 'g' }), lot('oil', { ingredient_id: 'oil', level: 'have' }),
  ]);
  // The fridge first. Nothing used up, no level. The kind is the one of the last pack.
  assert.deepEqual(plan.kitchen().dates.map((d) => [d.lot_id, d.kind, d.fresh]), [['oats', null, true], ['new', 'best', true]]);

  plan.change([{ kind: 'stock', id: 'new', base_version: 1, data: { use_by: addDays(T, 7), best_before: true, date_guess: true } }]);
  assert.deepEqual(ids(), ['oats']);
  assert.equal(of('new').date_guess, true);
  // Another change leaves the estimate, a date from the pack replaces it.
  plan.change([{ kind: 'stock', id: 'new', base_version: 2, data: { place: 'fridge' } }]);
  assert.equal(of('new').date_guess, true);
  plan.change([{ kind: 'stock', id: 'new', base_version: 3, data: { use_by: addDays(T, 9) } }]);
  assert.equal(of('new').date_guess, false);
  plan.change([{ kind: 'stock', id: 'new', base_version: 4, data: { use_by: null, best_before: false } }]);
  assert.deepEqual(ids(), ['oats', 'new']);

  // Food that needs no date is not asked for again, also not for the next pack.
  const { version } = store.getIngredient('lentils')!;
  store.saveIngredient({ id: 'lentils', undated: true }, version);
  plan.change([lot('more', { ingredient_id: 'lentils', amount: 500, unit: 'g' })]);
  assert.deepEqual(ids(), ['new']);
  assert.deepEqual(food('lentils').undated, { id: 'lentils', version: version + 1 });
  store.saveIngredient({ id: 'lentils', undated: false }, version + 1);
  assert.equal(ids().length, 3);
});

test('an estimated use-by date is a limit, like on the pack before', () => {
  plan.change([eggs('old', 2, T, { use_by: addDays(T, 2) }), eggs('new', 6, T), meal('late', addDays(T, 6), 4)]);
  assert.equal(plan.kitchen().dates[0]!.kind, 'use');
  plan.change([{ kind: 'stock', id: 'new', base_version: 1, data: { use_by: addDays(T, 3), best_before: false, date_guess: true } }]);
  assert.deepEqual([food().lots.find((l) => l.id === 'new')!.date_guess, line('Egg')!.buy!.amount], [true, 4]);
  // As a best-before date it would still count.
  plan.change([{ kind: 'stock', id: 'new', base_version: 2, data: { best_before: true } }]);
  assert.equal(line('Egg'), undefined);
  // An estimate does not say which kind stands on the next pack.
  plan.change([eggs('next', 6, T)]);
  assert.equal(plan.kitchen().dates[0]!.kind, 'use');
});

test('food no meal uses before its use-by date is named, and can be planned or frozen', () => {
  const names = () => plan.kitchen().unplanned.map((u) => [u.lot_id, u.amount.amount]);
  plan.change([
    eggs('soon', 6, T, { use_by: addDays(T, 2) }), meal('m', addDays(T, 1), 2),
    lot('far', { ingredient_id: 'lentils', amount: 300, unit: 'g', use_by: addDays(T, 20) }), lot('crumbs', { ingredient_id: 'lentils', amount: 5, unit: 'g', use_by: T }),
    lot('best', { ingredient_id: 'lentils', amount: 300, unit: 'g', use_by: T, best_before: true }), lot('frozen', { ingredient_id: 'lentils', amount: 300, unit: 'g', use_by: T, place: 'freezer' }),
  ]);
  assert.deepEqual(names(), [['soon', 4], ['far', 300]]);
  // Today only names what runs out today or tomorrow.
  assert.deepEqual(plan.ahead().unplanned, []);
  const back = plan.change([{ kind: 'stock', id: 'soon', base_version: 1, data: { use_by: addDays(T, 1) } }]);
  assert.deepEqual(plan.ahead().unplanned.map((u) => u.lot_id), ['soon']);
  plan.change(back);

  // Planned with the amount it gives: then nothing is left over.
  const [u] = plan.kitchen().unplanned;
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }, { ...u!.item, key: 'egg_2', note: '' }] } }]);
  assert.deepEqual(names(), [['far', 300]]);

  // Frozen at home: no date, and the app does not ask for one until it is thawed.
  const far = food('lentils').lots.find((l) => l.id === 'far')!;
  plan.change(freeze(far, 200));
  const part = food('lentils').lots.find((l) => l.left === 200)!;
  assert.deepEqual([part.place, part.use_by, part.ingredient_id], ['freezer', null, 'lentils']);
  assert.deepEqual([names(), plan.kitchen().dates], [[['far', 100]], []]);
  plan.change([{ kind: 'stock', id: part.id, base_version: part.version, data: { place: 'fridge' } }]);
  assert.deepEqual(plan.kitchen().dates.map((d) => d.lot_id), [part.id]);
});

test('a meal says when its food is past the use-by date by then', () => {
  plan.change([eggs('a', 6, T, { use_by: addDays(T, 1) }), meal('m', addDays(T, 3), 4)]);
  assert.deepEqual(plan.kitchen().late, [{ meal_id: 'm', title: 'm', date: addDays(T, 3), foods: [{ name: 'Egg', use_by: addDays(T, 1) }] }]);
  assert.equal(plan.meal('m').late!.foods.length, 1);
  // Another pack that keeps long enough: nothing to say.
  plan.change([eggs('b', 6, T, { use_by: addDays(T, 9) })]);
  assert.deepEqual(plan.kitchen().late, []);
});

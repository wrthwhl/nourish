import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { briefly, byMeals, bySection, toBuy } from '../shared/shopping.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

test('a food keeps its section, and the list knows it at once', () => {
  const { store, plan } = open(emptySql());
  seed(store);
  plan.change([{ kind: 'shopping', id: 'e', data: { ingredient_id: 'egg' } }, { kind: 'shopping', id: 'p', data: { name: 'Toothpaste' } }]);
  const sections = () => plan.kitchen().shopping.lines.map((l) => [l.name, l.section]);
  assert.deepEqual(sections(), [['Egg', null], ['Toothpaste', null]]);
  const version = () => store.getIngredient('egg')!.version;
  store.saveIngredient({ id: 'egg', section: 'dairy' }, version());
  assert.deepEqual(sections(), [['Egg', 'dairy'], ['Toothpaste', null]]);
  assert.equal(store.listIngredients().find((i) => i.id === 'egg')!.section, 'dairy');
  // Another change leaves it alone, null takes it off again.
  store.saveIngredient({ id: 'egg', pack_g: 330 }, version());
  assert.equal(store.getIngredient('egg')!.section, 'dairy');
  store.saveIngredient({ id: 'egg', section: null }, version());
  assert.deepEqual(sections(), [['Egg', null], ['Toothpaste', null]]);
  assert.throws(() => store.saveIngredient({ id: 'egg', section: 'shelf 3' }, version()), /section/);
  assert.equal(store.newFood('Kiwi').section, null);
});

test('the list follows the shop, what has no section comes last', () => {
  const line = (name: string, section: 'dairy' | 'fruit_veg' | null) => ({ name, section });
  const groups = bySection([line('Butter', 'dairy'), line('Soap', null), line('Apple', 'fruit_veg'), line('Milk', 'dairy')]);
  assert.deepEqual(groups.map(([s, l]) => [s, l.map((x) => x.name)]), [['fruit_veg', ['Apple']], ['dairy', ['Butter', 'Milk']], ['other', ['Soap']]]);
  assert.deepEqual(bySection([]), []);
});

test('why something is on the list, in a few words', () => {
  const buy = { amount: 1, unit: 'pc' as const };
  const line = { why: [] as string[], sent: null, buy, if_eaten: null };
  assert.deepEqual(briefly({ ...line, why: ['Omelette/2026-12-27'] }), ['for Omelette']);
  assert.deepEqual(briefly({ ...line, why: ['running low', 'Omelette/2026-12-27', 'Soup/2026-12-28'], sent: { packs: 1, at: '2026-12-27T10:00:00.000Z' } }), ['running low', 'for 2 meals', 'on your Migros list']);
  assert.deepEqual(briefly({ ...line, buy: null, if_eaten: buy }), ['only if you ate the open meals']);
});

// Asked each time: Cloudflare's clock only starts with the first request.
const day = (n: number) => addDays(today(), n);
/** Meals that need eggs, none at home. */
function trips() {
  const { store, plan } = open(emptySql());
  seed(store);
  const meal = (id: string, n: number, role: string, amount: number, data: object = {}) => ({ kind: 'meal', id, data: { date: day(n), role, title: id, items: [{ key: 'e', ingredient_id: 'egg', amount, unit: 'pc' }], ...data } });
  const trip = (id: string, n: number, time: string | null = null) => ({ kind: 'task', id, data: { date: day(n), title: 'Shopping', about: 'shop', time } });
  plan.change([{ kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 0, unit: 'pc', place: 'fridge' } }]);
  const lists = () => {
    const { trips, no_trip } = plan.kitchen().shopping;
    const text = (l: (typeof no_trip)[number]) => `${l.buy?.amount ?? ''} ${l.name}`.trim();
    return { no: no_trip.map(text), ...Object.fromEntries(trips.map((t) => [t.id, t.lines.map(text)])) };
  };
  return { store, plan, meal, trip, lists };
}

test('what is missing goes on the last trip before the meal that needs it', () => {
  const { plan, meal, trip, lists } = trips();
  plan.change([meal('breakfast', 1, 'Breakfast', 1), meal('lunch', 1, 'Lunch', 2), meal('dinner', 1, 'Dinner', 3), meal('later', 3, 'Lunch', 4), meal('last', 5, 'Lunch', 5)]);
  assert.deepEqual(lists(), { no: [] }, 'without a trip there is only one list');
  plan.change([trip('a', 1, '10:00'), trip('b', 4)]);
  assert.deepEqual(lists(), { no: ['1 Egg'], a: ['9 Egg'], b: ['5 Egg'] });
  assert.equal(plan.kitchen().shopping.lines[0]!.buy!.amount, 15, 'everything together stays as it was');
  assert.deepEqual([plan.meal('breakfast'), plan.meal('later')].map((m) => Object.values(m.lacks!)[0]![0]!.trip), [undefined, day(1)]);
  // Without a time: dinner that day and everything later.
  plan.change([{ kind: 'task', id: 'a', base_version: 1, data: { time: null } }]);
  assert.deepEqual(lists(), { no: ['3 Egg'], a: ['7 Egg'], b: ['5 Egg'] });
  // Moved: its food goes to the trip that fits now.
  plan.change([{ kind: 'task', id: 'b', base_version: 1, data: { date: day(2) } }]);
  assert.deepEqual(lists(), { no: ['3 Egg'], a: ['3 Egg'], b: ['9 Egg'] });
});

test('food for a pot is bought before the pot is cooked, not before the meal', () => {
  const { store, plan, trip, lists } = trips();
  store.saveRecipe({ id: 'boiled-eggs', title: 'Boiled eggs', component: { basis: 'raw', main_item: 'e', fridge_days: 5, freezer: false }, items: [{ key: 'e', ingredient_id: 'egg', amount: 110, unit: 'g', state: 'raw' }] }, null);
  plan.change([trip('a', 1, '10:00'), trip('b', 3, '10:00'), { kind: 'meal', id: 'm', data: { date: day(4), role: 'Lunch', items: [{ key: 'b', component_id: 'boiled-eggs', amount: 110, unit: 'g', state: 'raw' }] } }]);
  const where = () => Object.entries(lists()).filter(([, l]) => l.length).map(([k]) => k);
  assert.deepEqual(where(), ['b']);
  plan.change([{ kind: 'task', id: 'cook', data: { date: day(2), title: 'Boil eggs', recipe_id: 'boiled-eggs' } }]);
  assert.deepEqual(where(), ['a']);
});

test('what stays of a pack is enough for the next trip, as long as it keeps', () => {
  const { store, plan, meal, trip, lists } = trips();
  const pack = (data: object) => store.saveIngredient({ id: 'egg', ...data }, store.getIngredient('egg')!.version);
  pack({ pack_g: 10 * store.getIngredient('egg')!.g_per_pc! });
  plan.change([meal('one', 1, 'Lunch', 4), meal('two', 5, 'Lunch', 3), trip('a', 0, '00:01'), trip('b', 4)]);
  assert.deepEqual(lists(), { no: [], a: ['7 Egg'], b: [] });
  pack({ opened_days: 2 });
  assert.deepEqual(lists(), { no: [], a: ['4 Egg'], b: ['3 Egg'] });
});

test('a trip ends with what was bought, and one nobody answered is asked about', () => {
  const { plan, meal, trip, lists } = trips();
  plan.change([meal('m', 2, 'Lunch', 2), trip('a', 1), trip('old', -1), { kind: 'shopping', id: 's', data: { name: 'Soap' } }]);
  assert.deepEqual(plan.kitchen().shopping.asked.map((t) => t.id), ['old']);
  assert.deepEqual(lists(), { no: [], a: ['2 Egg', 'Soap'] }, 'what no meal asks for goes on the next trip');
  plan.bought([{ ingredient_id: 'egg', amount: 2, unit: 'pc' }, { shopping_id: 's' }], 'a');
  assert.deepEqual(lists(), { no: [] });
  assert.equal(plan.task('a').status, 'done');
});

test('food is bought in whole pieces where the weight of one is known', () => {
  const pepper = { g_per_pc: 160 };
  assert.deepEqual(toBuy(pepper, { amount: 240, unit: 'g' }), { amount: 2, unit: 'pc' });
  assert.deepEqual(toBuy(pepper, { amount: 40, unit: 'g' }), { amount: 1, unit: 'pc' });
  assert.deepEqual(toBuy(pepper, { amount: 165, unit: 'g' }), { amount: 1, unit: 'pc' }); // 5 g short is enough
  assert.deepEqual(toBuy({ g_per_pc: null }, { amount: 1.5, unit: 'pc' }), { amount: 2, unit: 'pc' });
  assert.deepEqual(toBuy({ g_per_pc: null }, { amount: 240, unit: 'g' }), { amount: 240, unit: 'g' });
  assert.deepEqual(toBuy(pepper, { amount: 2, unit: 'tsp' }), { amount: 2, unit: 'tsp' });
});

test('foods missing for the same meals are one line', () => {
  const l = (name: string, ...why: string[]) => ({ name, why });
  assert.deepEqual(byMeals([l('Feta', 'Bowl/2026-03-04'), l('Rice', 'Chili/2026-03-05'), l('Lime', 'Bowl/2026-03-04')]).map((g) => g.map((x) => x.name)), [['Feta', 'Lime'], ['Rice']]);
});

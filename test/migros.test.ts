import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import type { OnList } from '../shared/migros.ts';
import { addDays, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let store: Store;
let plan: Plan;
let T: string;
const stock = (ingredient_id: string, amount: number) => ({ kind: 'stock', id: `s-${ingredient_id}`, data: { ingredient_id, amount, unit: 'g', place: 'fridge', counted_at: `${addDays(T, -1)}T08:00:00.000Z` } });
const meal = (id: string, days: number, food: string, amount: number, unit = 'g') => ({ kind: 'meal', id, data: { date: addDays(T, days), role: 'Dinner', items: [{ key: 'f', ingredient_id: food, amount, unit }] } });
const trip = (id: string, days: number) => ({ kind: 'task', id, data: { date: addDays(T, days), title: 'Shopping', about: 'shop' } });
const on = (...list: [string, number][]): OnList[] => list.map(([migros_id, quantity]) => ({ migros_id, quantity }));
const short = (list: { ingredient_id: string; was: number; quantity: number; ours: number }[]) => list.map((c) => [c.ingredient_id, c.was, c.quantity, c.ours]);

beforeEach(() => {
  T = today();
  const sql = emptySql();
  store = new Store(sql);
  seed(store);
  store.saveIngredient({ id: 'quark', name: 'Quark', migros_id: 'Q', pack_g: 250 }, null);
  store.saveIngredient({ id: 'milk', name: 'Milk', migros_id: 'M', pack_g: 1000 }, null);
  store.saveIngredient({ id: 'tofu', name: 'Tofu' }, null);
  store.saveIngredient({ id: 'lime', name: 'Lime', migros_id: 'L', g_per_pc: 60 }, null);
  plan = new Plan(sql, store);
  plan.change([stock('quark', 10), stock('milk', 10), stock('tofu', 10), stock('lime', 1)]);
});

test('only the next trip, in packs, and what Marco put there stays', () => {
  plan.change([trip('a', 1), trip('b', 4), meal('m1', 2, 'quark', 600), meal('m2', 5, 'milk', 500), meal('m3', 2, 'tofu', 200)]);
  const v = plan.migros(on(['Q', 1], ['X', 7]));
  assert.equal(v.trip!.id, 'a');
  assert.deepEqual(short(v.add), [['quark', 1, 4, 3]], 'his own pack stays on top');
  assert.deepEqual([v.change, v.take_off, v.gone], [[], [], []]);
  assert.deepEqual(v.no_product.map((n) => n.name), ['Tofu']);
});

test('after sending, only the difference counts', () => {
  plan.change([trip('a', 1), meal('m1', 2, 'quark', 600), meal('m2', 2, 'milk', 500)]);
  plan.sentToMigros([{ ingredient_id: 'quark', packs: 3 }, { ingredient_id: 'milk', packs: 1 }]);
  const list = on(['Q', 4], ['M', 1]);
  const same = plan.migros(list);
  assert.deepEqual([same.add, same.change, same.take_off, same.gone], [[], [], [], []]);
  plan.change([{ kind: 'meal', id: 'm1', base_version: 1, data: { items: [{ key: 'f', ingredient_id: 'quark', amount: 300, unit: 'g' }] } }, { kind: 'meal', id: 'm2', base_version: 1, data: null }]);
  const v = plan.migros(list);
  assert.deepEqual(short(v.change), [['quark', 4, 3, 2]]);
  assert.deepEqual(short(v.take_off), [['milk', 1, 0, 0]]);
  assert.equal(v.take_off[0]!.why, 'no longer needed');
  const c = plan.sentToMigros([{ ingredient_id: 'quark', packs: 2 }, { ingredient_id: 'milk', packs: 0 }]);
  assert.deepEqual(plan.kitchen().shopping.lines.map((l) => [l.name, l.sent?.packs]), [['Quark', 2]]);
  plan.resolve(c.id, 'undo');
  assert.equal(plan.kitchen().shopping.lines.find((l) => l.name === 'Quark')!.sent!.packs, 3);
});

test('what moved to a later trip comes off for now', () => {
  plan.change([trip('a', 1), meal('m', 2, 'milk', 500)]);
  plan.sentToMigros([{ ingredient_id: 'milk', packs: 1 }]);
  plan.change([trip('b', 4), { kind: 'meal', id: 'm', base_version: 1, data: { date: addDays(T, 5) } }]);
  const v = plan.migros(on(['M', 2]));
  assert.deepEqual(short(v.take_off), [['milk', 2, 1, 0]]);
  assert.match(v.take_off[0]!.why, /for the trip on/);
});

test('sent and gone is asked about, never added again', () => {
  plan.change([meal('m', 2, 'quark', 600)]);
  plan.sentToMigros([{ ingredient_id: 'quark', packs: 3 }]);
  const v = plan.migros([]);
  assert.equal(v.trip, null);
  assert.deepEqual(v.add, []);
  assert.deepEqual(v.gone.map((g) => [g.name, g.sent, g.missing, g.still_needed]), [['Quark', 3, 3, 3]]);
  plan.proposeBought([{ ingredient_id: 'quark', amount: 750, unit: 'g' }]);
  assert.deepEqual(plan.migros([]).gone, []);
});

test('pieces depend on the product, so Claude looks', () => {
  plan.change([meal('m', 2, 'lime', 3, 'pc')]);
  const v = plan.migros([]);
  assert.deepEqual([v.add, v.packs_unknown.map((p) => [p.name, p.amount.amount, p.ours])], [[], [['Lime', 3, 0]]]);
  plan.sentToMigros([{ ingredient_id: 'lime', packs: 3 }]);
  assert.deepEqual(plan.migros(on(['L', 3])).packs_unknown, [], 'as many as pieces is right');
});

test('an extra of his own stays on the list of Nourish when the mark goes', () => {
  plan.change([{ kind: 'shopping', id: 'x', data: { ingredient_id: 'milk', note: 'for guests' } }]);
  assert.deepEqual(short(plan.migros([]).add), [['milk', 0, 1, 1]]);
  plan.sentToMigros([{ ingredient_id: 'milk', packs: 1 }]);
  assert.equal(plan.kitchen().items.length, 1, 'no second entry');
  plan.sentToMigros([{ ingredient_id: 'milk', packs: 0 }]);
  const l = plan.kitchen().shopping.lines.find((x) => x.name === 'Milk')!;
  assert.deepEqual([l.sent, l.why], [null, ['for guests']]);
  assert.throws(() => plan.sentToMigros([{ shopping_id: 'nothing', packs: 1 }]), /not on the shopping list/);
});

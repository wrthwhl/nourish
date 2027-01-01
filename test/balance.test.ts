import assert from 'node:assert/strict';
import { test } from 'node:test';
import { balance } from '../shared/balance.ts';
import { zero, type Lookup } from '../shared/macros.ts';
import type { Ingredient, Item, Target } from '../shared/schema.ts';
import { ofDays } from '../shared/today.ts';

// Made-up values, easy to add up.
const food = (id: string, kcal: number, protein_g: number) => ({ id, name: id, ...zero(), kcal, protein_g, values_state: 'raw', g_per_pc: null, g_per_tsp: null }) as unknown as Ingredient;
const foods = new Map([food('rice', 400, 10), food('fish', 200, 20)].map((f) => [f.id, f]));
const look: Lookup = { ingredient: (id) => foods.get(id), recipe: () => undefined };
const item = (id: string, amount: number): Item => ({ key: id, group: '', note: '', ingredient_id: id, component_id: null, amount, unit: 'g', state: 'raw' });
const target = (t: Partial<Target>) => ({ kcal_min: null, kcal_max: null, protein_min: null, protein_max: null, fat_min: null, fat_max: null, carbs_min: null, carbs_max: null, ...t }) as Target;
const parts = [{ meal: 'lunch', item: item('rice', 100) }, { meal: 'dinner', item: item('fish', 200) }];
const day = { totals: { ...zero(), kcal: 800, protein_g: 50 }, gaps: [] };
const said = (t: Partial<Target>, no?: string[]) => balance(day, target(t), parts, look, new Set(no))?.map((p) => [p.item.key, p.amount]) ?? null;

test('the smallest change that is enough, 10% at most', () => {
  assert.equal(said({ kcal_min: 700, kcal_max: 900 }), null, 'nothing is off');
  assert.deepEqual(said({ kcal_max: 780 }), [['rice', 95]]);
  assert.deepEqual(said({ protein_min: 54 }), [['fish', 220]]);
  assert.deepEqual(said({ kcal_min: 860 })?.toSorted(), [['fish', 210], ['rice', 110]]);
  assert.equal(said({ kcal_min: 900 }), null, 'that is more than 10%');
  assert.equal(said({ protein_min: 54 }, ['i/fish']), null, 'there is no more of it');
});

test('more protein is no problem, and what is not counted does not get worse', () => {
  assert.equal(said({ kcal_max: 900, protein_max: 40 }), null);
  const gaps = [{ name: 'spice', reason: 'no values yet', nutrients: ['protein_g' as const] }];
  const unsure = balance({ ...day, gaps }, target({ protein_min: 60, kcal_max: 740 }), parts, look);
  assert.equal(unsure, null, 'less of anything would mean less protein');
});

test('a suggestion names its days in the week', () => {
  const d = (date: string) => `d${date.slice(-1)}`;
  assert.equal(ofDays('Soup for dinner?', [], d), 'Soup for dinner?');
  assert.equal(ofDays('Soup for dinner?', ['2027-01-04'], d), 'd4: Soup for dinner?');
  assert.equal(ofDays('Claude suggests 2 changes', ['2027-01-04', '2027-01-06'], d), 'd4 to d6: Claude suggests 2 changes');
});

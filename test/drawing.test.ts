import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open } from '../server/plan.ts';
import { drawingOf, foodsToDraw, fullness } from '../shared/drawing.ts';
import { dayMacros } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

test('the most telling foods are drawn, three at most', () => {
  assert.deepEqual(foodsToDraw('', ['lime', 'baby-spinach', 'cooked-lentils', 'salmon-fillet', 'roasted-squash']), ['fish', 'squash', 'lentil']);
  assert.deepEqual(foodsToDraw('', ['rolled-oats', 'blueberries', 'milk']), ['berry', 'rice']);
  // Two foods that look the same are drawn once.
  assert.deepEqual(foodsToDraw('', ['black-beans', 'lentils']), ['lentil']);
  assert.deepEqual(foodsToDraw('', []), []);
});

test('what the title names comes first', () => {
  const foods = ['bell-pepper', 'cooked-lentils', 'feta', 'baby-spinach'];
  assert.deepEqual(foodsToDraw('Lunch', foods), ['pepper', 'lentil', 'leaf']);
  assert.deepEqual(foodsToDraw('Lentil bowl with feta', foods), ['lentil', 'cheese', 'pepper']);
  // The title alone draws nothing: the food has to be in the dish.
  assert.deepEqual(foodsToDraw('Salmon', ['egg']), ['egg']);
});

test('spices, juices and names that only sound alike are not drawn', () => {
  assert.deepEqual(foodsToDraw('', ['black-pepper', 'orange-juice', 'chicken-stock', 'dried-lime-leaves', 'eggplant', 'olive-oil']), []);
  assert.deepEqual(foodsToDraw('', ['bell-pepper', 'cocoa-powder']), ['chocolate', 'pepper']);
});

test('what a meal leaves out is not drawn', () => {
  const item = (ingredient_id: string, amount: number) => ({ ingredient_id, component_id: null, amount });
  assert.deepEqual(drawingOf({ title: 'Salmon and eggs', items: [item('salmon', 0), item('egg', 2)] }), ['egg']);
});

test('the list of recipes says what to draw', () => {
  const { store } = open(emptySql());
  seed(store);
  for (const r of store.listRecipes()) assert.deepEqual(r.foods, drawingOf(store.getRecipe(r.id)!), r.id);
  assert.ok(store.listRecipes().some((r) => r.foods.length));
});

test('the bowl is full where the target zone starts, and unknown without a target', () => {
  const eaten = (kcal: number) => ({ ...dayMacros([]), totals: { ...dayMacros([]).totals, kcal } });
  const target = { kcal_min: 2000, kcal_max: 2300 };
  assert.equal(fullness(eaten(0), target), 0);
  assert.equal(fullness(eaten(500), target), 0.25);
  assert.equal(fullness(eaten(2600), target), 1);
  assert.equal(fullness(eaten(1150), { kcal_min: null, kcal_max: 2300 }), 0.5);
  assert.equal(fullness(eaten(500), null), null);
  assert.equal(fullness(eaten(500), { kcal_min: null, kcal_max: null }), null);
});

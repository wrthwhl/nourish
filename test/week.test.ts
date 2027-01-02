// The week on one page: which meals it names, and how far a value is off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Check } from '../shared/plan.ts';
import { columns, gapOf, heightOf, levelOf, mainMeals, onTarget, overBy } from '../shared/week.ts';

const meal = (role: string, title = role, recipe_id: string | null = title) => ({ role, recipe_id, recipe: { title } });
const names = (meals: ReturnType<typeof meal>[]) => mainMeals(meals).map((m) => m.recipe.title);

test('the week names the two main meals, a smoothie only where there is room', () => {
  assert.deepEqual(names([meal('Breakfast', 'Porridge'), meal('Coffee', 'Coffee', null), meal('Lunch', 'Bowl'), meal('Smoothie', 'Green'), meal('Dinner', 'Fish')]), ['Bowl', 'Fish']);
  assert.deepEqual(names([meal('Breakfast', 'Porridge'), meal('Smoothie', 'Green'), meal('Dinner', 'Fish')]), ['Porridge', 'Fish']);
  assert.deepEqual(names([meal('Snack', 'Beetroot smoothie'), meal('Dinner', 'Fish')]), ['Beetroot smoothie', 'Fish']);
  assert.deepEqual(names([meal('Dinner', 'Fish'), meal('Lunch', 'Bowl')]), ['Fish', 'Bowl'], 'in the order of the day');
  assert.deepEqual(names([meal('Coffee', 'Coffee', null)]), []);
});

test('turned sideways each dish has its column, and what has none is counted', () => {
  const at = (meals: ReturnType<typeof meal>[]) => { const c = columns(meals); return [c.breakfast?.recipe.title, c.lunch?.recipe.title, c.dinner?.recipe.title, c.more]; };
  assert.deepEqual(at([meal('Breakfast', 'Porridge'), meal('Smoothie', 'Green'), meal('Lunch', 'Bowl'), meal('Dinner', 'Fish')]), ['Porridge', 'Bowl', 'Fish', 0]);
  assert.deepEqual(at([meal('Dinner', 'Fish')]), [undefined, undefined, 'Fish', 0]);
  assert.deepEqual(at([meal('After the gym', 'Omelette'), meal('Dinner', 'Fish')]), [undefined, 'Omelette', 'Fish', 0]);
  assert.deepEqual(at([meal('Lunch', 'Bowl'), meal('Lunch', 'Soup'), meal('Dinner', 'Fish')]), [undefined, 'Bowl', 'Fish', 1]);
});

test('a value stands out more the further off it is', () => {
  const at = (value: number, more: Partial<Check> = {}): Check => ({ nutrient: 'kcal', value, min: 1000, max: 2000, state: value < 1000 ? 'under' : value > 2000 ? 'over' : 'ok', ...more });
  assert.deepEqual([1500, 2000, 2100, 2101, 2200, 2201, 950, 949, 899].map((v) => levelOf(at(v))), ['', '', '', 'some', 'some', 'much', '', 'some', 'much']);
  // While the day goes on, less than the target is not off yet.
  assert.deepEqual([500, 1500, 2100, 2150, 2300].map((v) => overBy(v, at(1500))), ['', '', '', 'some', 'much']);
  assert.equal(overBy(9000, at(1500, { max: null })), '');
  assert.equal(levelOf(at(700, { at_least: true })), 'unsure', 'something is not counted, so it may be enough');
  assert.equal(levelOf(at(2500, { at_least: true })), 'much', 'more would only make it worse');
  assert.equal(levelOf({ nutrient: 'fat_g', value: 1, min: null, max: 0, state: 'over' }), 'much');
  assert.deepEqual([gapOf(at(2114)), gapOf(at(881)), gapOf(at(1500))], [114, 119, 0]);
  const day = (value: number, meals = [1]) => ({ meals, checks: [at(value)] });
  assert.deepEqual(onTarget([day(1500), day(2090), day(2300), day(1500, []), { meals: [1], checks: [] }]), { met: 2, of: 3 });
});

test('a column of Today has both limits at the same height for every value', () => {
  const fat = { min: 55, max: 80 }, kcal = { min: 2000, max: 2300 };
  const near = (value: number, c: { min: number | null; max: number | null }, want: number) => assert.ok(Math.abs(heightOf(value, c) - want) < 0.001, `${value}: ${heightOf(value, c)}`);
  near(0, fat, 0);
  near(1000, kcal, 0.25);
  for (const c of [fat, kcal]) { near(c.min, c, 0.5); near(c.max, c, 0.8); near(c.max * 1.1, c, 0.9); near(c.max * 3, c, 1); }
  // With only one limit, or none, it still says on which side of it the value is.
  near(40, { min: null, max: 80 }, 0.4);
  near(500, { min: 120, max: null }, 0.65);
  near(60, { min: 120, max: null }, 0.25);
  near(60, { min: null, max: null }, 0);
  near(100, { min: 100, max: 100 }, 0.8);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fullness } from '../shared/bowl.ts';
import { dayMacros } from '../shared/plan.ts';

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

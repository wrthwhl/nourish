import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demo } from '../scripts/demo-data.ts';
import { open } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { emptySql } from '#empty-sql';

test('the demo kitchen has something on every page', () => {
  const { store, plan } = open(emptySql());
  demo(store, plan);
  const T = today();
  const week = plan.week(T);
  assert.deepEqual(week.open, []);
  assert.ok(week.changes.length, 'a suggestion');
  const kitchen = plan.kitchen();
  assert.ok(kitchen.shopping.lines.length > 3);
  assert.equal(kitchen.foods.filter((f) => f.component_id && f.left?.amount).length, 4);
  assert.ok(plan.prep().to_cook.length, 'something to cook');
  assert.ok(plan.log(addDays(T, -7), addDays(T, -1)));
  for (const d of week.days) assert.ok(d.macros.totals.kcal > 1400 && d.macros.totals.kcal < 2700, `${d.date}: ${d.macros.totals.kcal}`);
});

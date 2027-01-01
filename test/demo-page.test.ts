// The demo for a frame: its options, and that every state fits the made-up kitchen. What is tapped needs a browser.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { kitchen } from '../demo/kitchen.ts';
import { optionsOf, STATES } from '../demo/states.ts';
import { addDays, today } from '../shared/plan.ts';
import { productsOf } from '../shared/receipt.ts';
import { RECEIPT } from '../demo/states.ts';

test('a name, or several options', () => {
  assert.equal(optionsOf('').path, '/');
  const week = optionsOf('week');
  assert.deepEqual([week.path, week.day, week.time, week.ate.length], ['/plan', '2027-01-01', '18:00', 4]);
  const own = optionsOf('state=day&at=2027-03-05T09:00&ate=breakfast');
  assert.deepEqual([own.path, own.day, own.time, own.ate], ['/day/2027-03-06', '2027-03-05', '09:00', ['breakfast']]);
  assert.deepEqual(optionsOf('path=/stock&ate=').ate, []);
  assert.equal(optionsOf('path=/stock').path, '/stock');
  for (const wrong of ['nothing', 'toString', 'at=yesterday', 'at=2027-13-01T10:00', 'ate=brunch', 'path=//example.com', 'path=stock']) assert.throws(() => optionsOf(wrong), Error, wrong);
});

test('every state fits the made-up kitchen', () => {
  const schema = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
  for (const [name, state] of Object.entries(STATES)) {
    const { plan } = kitchen({ schema });
    const d = (n: number) => addDays(today(), n);
    for (const [n, slots] of state.later?.ate ?? []) for (const slot of slots) assert.equal(plan.meal(`${d(n)}-${slot}`).date, d(n), name);
    state.fill?.(plan, d);
    const meal = typeof state.path === 'function' && /^\/meal\/(.+)/.exec(state.path(d));
    if (meal) assert.ok(plan.meal(meal[1]!), name);
  }
});

test('the made-up receipt can be read', () => assert.ok(productsOf(RECEIPT).length >= 9));

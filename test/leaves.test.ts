// The leaves of the bowl: one for medicines, one for supplements.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Intake } from '../shared/schema.ts';
import { takenByKind } from '../shared/supplements.ts';

const due = (medicine: boolean, answered: boolean, at: string | null = '09:00') => ({ medicine, at, intake: answered ? ({ status: 'skipped' } as Intake) : null });

test('a leaf is green once all of its kind is taken or skipped', () => {
  const leaves = (...take: ReturnType<typeof due>[]) => Object.values(takenByKind(take));
  assert.deepEqual(leaves(due(true, true), due(true, false), due(false, true)), [false, true]);
  assert.deepEqual(leaves(due(true, true), due(false, false)), [true, false]);
  // Only one kind: both follow it. Now and then does not count, and nothing to take is done.
  assert.deepEqual(leaves(due(false, false)), [false, false]);
  assert.deepEqual(leaves(due(false, true), due(true, false, null)), [true, true]);
  assert.deepEqual(leaves(), [true, true]);
});

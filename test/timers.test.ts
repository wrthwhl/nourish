// What a running timer says about being heard.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doubt, type Running } from '../shared/timers.ts';

const NOW = 1_000_000;
const t = (more: Partial<Running> = {}): Running => ({ end: NOW + 600_000, done: false, known: true, asked: NOW - 2000, arrived: true, ...more });

test('a timer promises nothing, and names the worst that is known', () => {
  assert.equal(doubt([], true, true, NOW), null);
  assert.equal(doubt([t()], true, true, NOW), 'fine');
  assert.equal(doubt([t()], true, undefined, NOW), 'untested');
  assert.equal(doubt([t()], true, false, NOW), 'unheard');
  assert.equal(doubt([t()], false, true, NOW), 'offline');
  assert.equal(doubt([t(), t({ known: false })], false, true, NOW), 'off');
  assert.equal(doubt([t({ done: true, known: false })], true, true, NOW), null);
});

test('a check that is on its way gets a moment', () => {
  assert.equal(doubt([t({ arrived: undefined })], true, true, NOW), null);
  assert.equal(doubt([t({ arrived: undefined, asked: NOW - 11_000 }), t()], true, true, NOW), 'late');
  // Too short to check, or another device rings.
  assert.equal(doubt([t({ asked: undefined, arrived: undefined })], true, true, NOW), null);
});

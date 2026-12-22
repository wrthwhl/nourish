import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, scale, splitText, toGrams, unscale } from '../shared/amounts.ts';

test('scales from the servings a recipe is written for', () => {
  assert.equal(scale(20, 12, 24), 40);
  assert.equal(formatAmount(scale(20, 12, 1), 'g'), '1.7 g');
  assert.equal(unscale(40, 12, 24), 20);
});

test('shows amounts the way a cook reads them', () => {
  assert.equal(formatAmount(1845, 'g'), '1.845 kg');
  assert.equal(formatAmount(300, 'g'), '300 g');
  assert.equal(formatAmount(0.5, 'pc'), '½ pc');
  assert.equal(formatAmount(3, 'tsp'), '1 tbsp');
  assert.equal(formatAmount(4, 'tsp'), '4 tsp');
  assert.equal(formatAmount(2, 'tbsp'), '2 tbsp');
  assert.equal(formatAmount(0.5, 'tbsp'), '1½ tsp');
  assert.equal(formatAmount(1, 'pinch'), 'a pinch');
});

test('converts to grams only when the weight is known', () => {
  const none = { g_per_pc: null, g_per_tsp: null };
  assert.equal(toGrams(2, 'pc', { ...none, g_per_pc: 58 }), 116);
  assert.equal(toGrams(1, 'tbsp', { ...none, g_per_tsp: 5 }), 15);
  assert.equal(toGrams(10, 'ml', { ...none, g_per_tsp: 5 }), 10);
  assert.equal(toGrams(1, 'pc', none), null);
  assert.equal(toGrams(1, 'pinch', none), null);
});

test('splits step text into text and item references', () => {
  assert.deepEqual(splitText('Sear {c}, keep {c#}.'), ['Sear ', { key: 'c', amountOnly: false }, ', keep ', { key: 'c', amountOnly: true }, '.']);
});

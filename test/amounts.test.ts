import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAmount, noteFor, scale, doubled, nothingLeft, splitText, tickOff, toGrams, unscale } from '../shared/amounts.ts';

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

test('finds a unit or a name that would be shown twice', () => {
  const names = { o: 'Oranges, Blondorangen (Bio)', q: 'Magerquark (Bio)', c: 'Dark chocolate (Vivani)', e: 'Egg (Bio)', l: 'Cooked lentils' };
  const count = (t: string) => doubled(t, names).length;
  assert.equal(count('juice from {o#} g of orange'), 1);
  assert.equal(count('Blend {q} quark with {e} egg, then {c} melted chocolate.'), 3);
  assert.equal(count('Blend {q#} quark with {e#} egg, then {c#} melted chocolate.'), 0);
  assert.equal(count('Reheat {l} in the pan. Add {q} and {e}, grate {c} over it. {e} goes in last.'), 0);
});

test('a step is skipped only when every food in it is left out', () => {
  const items = [{ key: 'e', amount: 0 }, { key: 's', amount: 0 }, { key: 'm', amount: 50 }];
  assert.equal(nothingLeft('Whisk {e} and scramble.', items), true);
  assert.equal(nothingLeft('Whisk {e}, plate {s#}.', items), true);
  assert.equal(nothingLeft('Add {e} to {m}.', items), false, 'something is still there');
  assert.equal(nothingLeft('Heat the pan.', items), false, 'no food named');
  assert.equal(nothingLeft('Whisk {x}.', items), false, 'an unknown food is not left out');
  assert.equal(nothingLeft('Whisk {e} and scramble.', items, ['e']), false, 'cooked for a later meal');
});

test('a corrected amount ticks the food: in its step, or all of it', () => {
  assert.deepEqual(tickOff({ m: [0] }, 'e', 2), { m: [0], e: [2] }, 'the others stay as they are');
  assert.deepEqual(tickOff({ e: [0] }, 'e', 2), { e: [0, 2] });
  assert.deepEqual(tickOff({ e: [2] }, 'e', 2), { e: [2] }, 'corrected twice');
  assert.deepEqual(tickOff({ e: [0] }, 'e'), { e: [-1] }, 'in the list of all ingredients');
  assert.deepEqual(tickOff({ e: [-1] }, 'e', 2), { e: [-1] }, 'already ticked for all steps');
});

test('a note that counts a food follows its amount, any other note stays', () => {
  assert.deepEqual([1, 0.44, 0.5, 0.74, 2, 0.1, 0].map((by) => noteFor('2 slices', by)), ['2 slices', 'about 1 slice', '1 slice', 'about 1½ slices', '4 slices', 'less than half a slice', '']);
  assert.equal(noteFor('1 slice', 2.9), 'about 3 slices');
  for (const note of ['Soak overnight', '2 cm pieces', 'one pack', '']) assert.equal(noteFor(note, 0.5), note);
});

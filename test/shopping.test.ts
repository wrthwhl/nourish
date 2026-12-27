import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open } from '../server/plan.ts';
import { briefly, bySection } from '../shared/shopping.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

test('a food keeps its section, and the list knows it at once', () => {
  const { store, plan } = open(emptySql());
  seed(store);
  plan.change([{ kind: 'shopping', id: 'e', data: { ingredient_id: 'egg' } }, { kind: 'shopping', id: 'p', data: { name: 'Toothpaste' } }]);
  const sections = () => plan.kitchen().shopping.lines.map((l) => [l.name, l.section]);
  assert.deepEqual(sections(), [['Egg', null], ['Toothpaste', null]]);
  const version = () => store.getIngredient('egg')!.version;
  store.saveIngredient({ id: 'egg', section: 'dairy' }, version());
  assert.deepEqual(sections(), [['Egg', 'dairy'], ['Toothpaste', null]]);
  assert.equal(store.listIngredients().find((i) => i.id === 'egg')!.section, 'dairy');
  // Another change leaves it alone, null takes it off again.
  store.saveIngredient({ id: 'egg', pack_g: 330 }, version());
  assert.equal(store.getIngredient('egg')!.section, 'dairy');
  store.saveIngredient({ id: 'egg', section: null }, version());
  assert.deepEqual(sections(), [['Egg', null], ['Toothpaste', null]]);
  assert.throws(() => store.saveIngredient({ id: 'egg', section: 'shelf 3' }, version()), /section/);
  assert.equal(store.newFood('Kiwi').section, null);
});

test('the list follows the shop, what has no section comes last', () => {
  const line = (name: string, section: 'dairy' | 'fruit_veg' | null) => ({ name, section });
  const groups = bySection([line('Butter', 'dairy'), line('Soap', null), line('Apple', 'fruit_veg'), line('Milk', 'dairy')]);
  assert.deepEqual(groups.map(([s, l]) => [s, l.map((x) => x.name)]), [['fruit_veg', ['Apple']], ['dairy', ['Butter', 'Milk']], ['other', ['Soap']]]);
  assert.deepEqual(bySection([]), []);
});

test('why something is on the list, in a few words', () => {
  const buy = { amount: 1, unit: 'pc' as const };
  const line = { why: [] as string[], sent: null, buy, if_eaten: null };
  assert.deepEqual(briefly({ ...line, why: ['Omelette/2026-12-27'] }), ['for Omelette']);
  assert.deepEqual(briefly({ ...line, why: ['running low', 'Omelette/2026-12-27', 'Soup/2026-12-28'], sent: { packs: 1, at: '2026-12-27T10:00:00.000Z' } }), ['running low', 'for 2 meals', 'on your Migros list']);
  assert.deepEqual(briefly({ ...line, buy: null, if_eaten: buy }), ['only if you ate the open meals']);
});

// The one line of a day about its suggestions, "OK as is", and taking an answer back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProblems } from '../shared/problems.ts';
import { addDays, today, type Check } from '../shared/plan.ts';
import { clearlyOff, effectText, isOkay, mostUrgent, offWords, okayOf, useSoon, useUpText } from '../shared/suggest.ts';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { emptySql } from '#empty-sql';

function createStore() {
  const sql = emptySql();
  const store = new Store(sql);
  return { store, plan: new Plan(sql, store) };
}

const kcal = (value: number, more: object = {}): Check => ({ nutrient: 'kcal', value, min: 1900, max: 2000, state: value > 2000 ? 'over' : value < 1900 ? 'under' : 'ok', ...more });
const protein = (value: number): Check => ({ nutrient: 'protein_g', value, min: 100, max: 140, state: value > 140 ? 'over' : value < 100 ? 'under' : 'ok' });

test('Today names food without a meal up to three days ahead, but never a long list', () => {
  const names = (...days: number[]) => useSoon(days.map((d) => ({ use_by: addDays('2026-12-28', d), d })), '2026-12-28').map((u) => u.d);
  assert.deepEqual(names(3, 9), [3]);
  assert.deepEqual(names(3, 2, 2), [2, 2], 'only what runs out next');
  assert.deepEqual(names(3, 1, 0), [1, 0], 'what is urgent, all of it');
  assert.deepEqual([names(4), names()], [[], []]);
});

test('the line names what is far off first, then calories, and nothing that is close or not known', () => {
  const words = (...c: Check[]) => clearlyOff(c).map(offWords);
  assert.deepEqual(words(protein(92), kcal(2120)), ['8 g protein under', '120 kcal over']);
  assert.deepEqual(words(kcal(2120), protein(92)), ['120 kcal over', '8 g protein under']);
  assert.deepEqual(words(kcal(2120), protein(70)), ['30 g protein under', '120 kcal over']);
  assert.deepEqual(words(kcal(2090), protein(97), kcal(1500, { at_least: true })), []);
});

test('food that has to be used comes before food that only should be', () => {
  const now = '2030-01-04'; // a Friday
  const list = [{ name: 'Plain yoghurt', use_by: now, best_before: true }, { name: 'Bean chili', use_by: '2030-01-06', best_before: false }];
  assert.deepEqual(list.map((u) => useUpText(u, now)), ['Use up plain yoghurt, best by today', 'Use up bean chili by Sunday']);
  assert.equal(mostUrgent(list)?.name, 'Bean chili');
  assert.equal(useUpText({ name: 'BBQ sauce', use_by: '2030-01-05', best_before: false }, now), 'Use up BBQ sauce by tomorrow');
});

test('"OK as is" holds until a value gets further off or another one is', () => {
  const okay = okayOf([kcal(2120), protein(120)]);
  assert.deepEqual(okay, { kcal: 120 });
  assert.deepEqual([2120, 2110, 2135, 2160, 1700].map((v) => isOkay(okay, [kcal(v), protein(120)])), [true, true, true, false, false]);
  assert.equal(isOkay(okay, [kcal(2120), protein(80)]), false);
  assert.equal(isOkay(null, [kcal(1950)]), false);
});

test('what a change does to a day', () => {
  const text = (a: Check[], b: Check[]) => effectText(a, b)?.text;
  assert.equal(text([kcal(2164)], [kcal(1990)]), '2164 → 1990 kcal, on target');
  assert.equal(text([kcal(2364)], [kcal(2210)]), '2364 → 2210 kcal, 210 kcal over');
  assert.equal(text([kcal(2164), protein(120)], [kcal(1990), protein(80)]), '2164 → 1990 kcal, but then 20 g protein under');
  assert.equal(text([kcal(1950)], [kcal(1960)]), 'The day stays on target');
});

test('a day that is fine as it is: kept with the day, with Undo, and not asked about again', () => {
  const { store, plan } = createStore();
  const T = today();
  store.saveIngredient({ id: 'quark', name: 'Quark', kcal: 100, protein_g: 10, fat_g: 0, carbs_g: 10 }, null);
  plan.change([{ kind: 'target', id: 'rest/2026-01-01', data: { kcal_min: 400, kcal_max: 500 } }, { kind: 'day', id: T, data: { type: 'rest' } },
    { kind: 'meal', id: 'm', data: { date: T, role: 'Lunch', items: [{ key: 'q', ingredient_id: 'quark', amount: 600, unit: 'g', state: 'as_sold' }] } }]);
  const day = () => plan.week(T).days.find((d) => d.date === T)!;
  const found = () => findProblems([day()], plan.kitchen(), T).length;
  assert.deepEqual([day().okay, found()], [false, 1]);
  const undo = plan.change([{ kind: 'day', id: T, base_version: 1, data: { okay: okayOf(day().checks) } }]);
  assert.deepEqual([day().okay, day().type, found()], [true, 'rest', 0]);
  // Further off: then it is a question again.
  const amount = (amount: number, base_version: number) => plan.change([{ kind: 'meal', id: 'm', base_version, data: { items: [{ key: 'q', ingredient_id: 'quark', amount, unit: 'g', state: 'as_sold' }] } }]);
  amount(700, 1);
  assert.deepEqual([day().okay, found()], [false, 1]);
  amount(600, 2);
  assert.equal(day().okay, true);
  plan.change(undo);
  assert.deepEqual([day().okay, found()], [false, 1]);
});

test('an open suggestion names the food it uses up, and an answer can be taken back', () => {
  const { store, plan } = createStore();
  const T = today();
  store.saveIngredient({ id: 'quark', name: 'Quark', kcal: 100, protein_g: 10, fat_g: 0, carbs_g: 10 }, null);
  plan.change([{ kind: 'stock', id: 's', data: { ingredient_id: 'quark', amount: 300, unit: 'g', place: 'fridge', use_by: addDays(T, 2) } }, { kind: 'meal', id: 'm', data: { date: T, role: 'Snack', estimate: { kcal: 200 } } }]);
  const c = plan.propose([{ kind: 'meal', id: 'm', base_version: 1, data: { estimate: null, items: [{ key: 'q', ingredient_id: 'quark', amount: 200, unit: 'g', state: 'as_sold' }] } }], 'Uses the quark', false);
  const open = () => plan.toDecide().map((s) => [s.id, s.current, s.uses.map((u) => u.name)]);
  assert.deepEqual(open(), [[c.id, true, ['Quark']]]);
  plan.resolve(c.id, 'decline');
  assert.deepEqual(open(), []);
  plan.resolve(c.id, 'reopen');
  assert.equal(open().length, 1);
  plan.resolve(c.id, 'accept');
  plan.resolve(c.id, 'undo');
  plan.resolve(c.id, 'reopen');
  assert.deepEqual(open(), [[c.id, true, ['Quark']]]);
  plan.resolve(c.id, 'accept');
  assert.equal(plan.meal('m').items.length, 1);
  plan.resolve(c.id, 'undo');
  // Changed since, or something newer is open: then it stays closed.
  plan.change([{ kind: 'meal', id: 'm', base_version: plan.meal('m').version, data: { note: 'x' } }]);
  assert.throws(() => plan.resolve(c.id, 'reopen'), /changed since/);
});

test('what a suggestion brings with it, and a no that is remembered', () => {
  const { store, plan } = createStore();
  const T = today();
  const D = addDays(T, 2);
  for (const id of ['quark', 'rice']) store.saveIngredient({ id, name: id, kcal: 100, protein_g: 10, fat_g: 0, carbs_g: 10 }, null);
  const item = (id: string) => [{ key: id, ingredient_id: id, amount: 200, unit: 'g', state: 'as_sold' }];
  plan.change([{ kind: 'stock', id: 's', data: { ingredient_id: 'quark', amount: 200, unit: 'g', place: 'fridge', use_by: D } }, { kind: 'stock', id: 'e', data: { ingredient_id: 'rice', amount: 0, unit: 'g', place: 'cupboard' } },
    { kind: 'meal', id: 'm', data: { date: D, role: 'Dinner', title: 'Quark bowl', items: item('quark') } }]);
  const c = plan.propose([{ kind: 'meal', id: 'm', base_version: 1, data: { title: 'Rice bowl', items: item('rice') } }], 'For a change', false);
  const m = plan.meaning(c.id)!;
  assert.deepEqual([m.by, m.buy, m.left.map((l) => l.name)], [{ date: addDays(T, 1), time: null, why: 'buy' }, ['rice'], ['quark']]);
  assert.equal(plan.meal('m').recipe.title, 'Quark bowl', 'nothing is saved');
  plan.resolve(c.id, 'decline');
  assert.deepEqual(plan.noes(), [{ date: D, dish: 'Rice bowl', why: null }]);
  plan.declinedWhy(c.id, 'dish');
  assert.equal(plan.noes()[0]!.why, 'dish');
  // Taken back, or withdrawn by the app: that is no "no".
  plan.resolve(c.id, 'reopen');
  assert.deepEqual(plan.noes(), []);
  plan.withdraw(c.id);
  assert.deepEqual([plan.noes(), plan.toDecide()], [[], []]);
});

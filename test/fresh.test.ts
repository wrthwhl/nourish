import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { stepKeys } from '../shared/amounts.ts';
import { canBox, inPot, isMore, leaveOut, shareText, withFresh } from '../shared/fresh.ts';
import { addDays, today } from '../shared/plan.ts';
import { wholeTime } from '../shared/steps.ts';
import { potFor, type PotFor } from '../shared/prep.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let store: Store;
let plan: Plan;
let T: string;
beforeEach(() => {
  T = today();
  const sql = emptySql();
  store = new Store(sql);
  seed(store);
  plan = new Plan(sql, store);
});
const dinner = (id: string, date: string, dry?: number) => ({ kind: 'meal' as const, id, data: { date, role: 'Dinner', recipe_id: 'egg-lentils', ...(dry !== undefined && { changes: [{ key: 'l', amount: dry }] }) } });
const box = (basis_g: number, more: object = {}) => plan.weighed({ component_id: 'cooked-lentils', basis_g, cooked_g: basis_g * 2.1, ...more });
const cooking = (id = 'm') => { const m = plan.meal(id); return { meal: m, ...withFresh(m.recipe, m.fresh ?? [], m.along ?? []) }; };
/** All steps only name foods there are, and nothing is warmed that is not in a box. */
function sound(id = 'm') {
  const { meal, recipe, pots } = cooking(id);
  for (const s of recipe.steps) for (const k of stepKeys(s.text)) assert.ok(recipe.items.some((i) => i.key === k) && recipe.names[k], `${k} in "${s.text}"`);
  for (const i of meal.recipe.items.filter((x) => x.component_id && x.amount > 0)) {
    if (meal.sources?.[i.key]?.place) continue;
    assert.ok(!recipe.steps.some((s) => s.phase === 'reheat' && stepKeys(s.text).every((k) => k === i.key)), 'nothing to warm');
    const pot = pots.find((p) => p.key === i.key)!;
    assert.ok(pot, `${i.key} is cooked`);
    // What goes in is for this meal and the later ones, nothing is lost.
    const main = inPot(i.key, pot.recipe.component!.main_item);
    assert.ok(Math.abs(recipe.items.find((x) => x.key === main)!.amount - pot.own - pot.later) < 0.01);
    assert.ok(Math.abs(recipe.share[i.key]! * (pot.own + pot.later) - pot.own) < 0.01);
  }
  return { meal, recipe, pots };
}

test('food without a box is cooked in the steps of the meal, not warmed', () => {
  plan.change([dinner('m', T)]);
  const { recipe, pots } = sound();
  assert.equal(recipe.steps[0]!.phase, 'cook_now');
  assert.ok(recipe.steps[0]!.title.startsWith('Cooked lentils'));
  assert.ok(!recipe.steps.some((s) => s.phase === 'reheat' || s.phase === 'store'));
  assert.deepEqual([pots.length, pots[0]!.own, pots[0]!.later, recipe.share.l], [1, 60, 0, 1]);
  box(100);
  assert.deepEqual(cooking().pots, []);
  assert.ok(cooking().recipe.steps.some((s) => s.phase === 'reheat'));
});

test('a box that is too small: the rest is cooked, and the box is still warmed', () => {
  plan.change([dinner('m', T)]);
  box(20);
  const { recipe, pots } = cooking();
  assert.deepEqual([pots[0]!.own, recipe.share.l], [40, undefined]);
  assert.ok(recipe.steps.some((s) => s.phase === 'reheat'));
});

test('one pot for this meal and the later ones it keeps for', () => {
  const keeps = store.getRecipe('cooked-lentils')!.component!.fridge_days!;
  plan.change([dinner('m', T), dinner('next', addDays(T, 1), 90), dinner('late', addDays(T, keeps + 1), 30)]);
  const { pots, recipe } = sound();
  assert.deepEqual([pots[0]!.own, pots[0]!.later, recipe.share.l], [60, 90, 0.4]);
  // Another size of the pot: the plate stays as planned.
  const m = plan.meal('m');
  const more = withFresh(m.recipe, m.fresh!, m.along!, { l: 200 });
  assert.deepEqual([more.pots[0]!.own, more.pots[0]!.whole, more.recipe.share.l, more.recipe.items.find((i) => i.key === inPot('l', store.getRecipe('cooked-lentils')!.component!.main_item))!.amount], [60, 200, 0.3, 200]);
  // The whole pot on the scale: the plate and the box add up to it.
  box(150);
  const portions = ['m', 'next'].map((id) => plan.meal(id).recipe.cooked!.l!.cooked_g);
  assert.deepEqual(portions.map(Math.round), [126, 189]);
});

test('single meals are taken out of the pot, and one that is too far off can be frozen', () => {
  const days = store.getRecipe('cooked-lentils')!.component!;
  store.saveRecipe({ id: 'cooked-lentils', component: { ...days, fridge_days: 3, freezer: true } }, store.getRecipe('cooked-lentils')!.version);
  plan.change([dinner('m', T), dinner('a', addDays(T, 1), 90), dinner('b', addDays(T, 2), 50), dinner('far', addDays(T, 6), 40)]);
  const a = plan.meal('m').along![0]!;
  assert.deepEqual([a.g, a.meals.map((m) => [m.id, m.g]), a.frozen!.map((m) => [m.id, m.g])], [140, [['a', 90], ['b', 50]], [['far', 40]]]);
  const ids = (c?: PotFor) => { const p = potFor(a, c); return p && [p.g, ...p.meals.map((m) => m.id)]; };
  assert.deepEqual([ids(), ids({ out: ['a'] }), ids({ out: ['b'], freeze: ['far'] }), ids({ out: ['a', 'b'] }), ids({ only: true, freeze: ['far'] })], [[140, 'a', 'b'], [50, 'b'], [130, 'a', 'far'], null, null]);
  const m = plan.meal('m');
  assert.deepEqual(withFresh(m.recipe, m.fresh!, [potFor(a, { out: ['a'] })!]).pots.map((p) => p.whole - p.own), [50]);
});

test('a skipped meal hands its pot to the next one that needs it', () => {
  plan.change([{ ...dinner('m', T), data: { ...dinner('m', T).data, also_cook: ['cooked-lentils'] } }, dinner('next', addDays(T, 1), 90), dinner('third', addDays(T, 2), 50)]);
  assert.equal(sound().pots[0]!.later, 140);
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'skipped' } }]);
  assert.deepEqual(sound('next').pots.map((p) => [p.own, p.later]), [[90, 50]]);
  assert.deepEqual(plan.moved('m').map((x) => [x.food, x.meal.id]), [['Cooked lentils', 'next']]);
  assert.deepEqual(plan.moved('next'), []);
});

test('the rest of a pot is put away without a scale, and everything is counted once', () => {
  const at = new Date(Date.now() - 3600_000).toISOString();
  plan.change([dinner('m', T), dinner('next', addDays(T, 1), 90),
    { kind: 'stock', id: 'a', data: { ingredient_id: 'lentils', amount: 70, unit: 'g', place: 'cupboard', counted_at: at, use_by: addDays(T, 30) } },
    { kind: 'stock', id: 'b', data: { ingredient_id: 'lentils', amount: 500, unit: 'g', place: 'cupboard', counted_at: at } }]);
  const rest = { meal_id: 'm', component_id: 'cooked-lentils', g: 90, use_by: addDays(T, 4) };
  assert.throws(() => plan.putAway(rest), /Tick the meal first/);
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'eaten', at: new Date().toISOString() } }]);
  const left = (id: string) => plan.kitchen().foods.find((f) => (f.ingredient_id ?? f.component_id) === id)?.left?.amount;
  assert.equal(left('lentils'), 510);
  plan.putAway(rest);
  assert.deepEqual([left('lentils'), left('cooked-lentils')], [420, 90]);
  assert.deepEqual(plan.meal('next').fresh, []);
  assert.deepEqual(plan.kitchen().to_cook, []);
  assert.equal(plan.meal('next').recipe.cooked!.l, undefined, 'the cooked weight is not known');
});

test('more cooked than this meal eats: the rest of the pot is for a box, a smaller size changes nothing', () => {
  plan.change([dinner('m', T)]);
  const m = plan.meal('m');
  const pot = (g: number) => withFresh(m.recipe, m.fresh!, [], {}, { l: g }).pots[0]!;
  const own = pot(0).own;
  assert.deepEqual([pot(own * 3).whole, pot(own * 3).later, pot(own / 2).whole], [own * 3, 0, own]);
  assert.deepEqual([isMore(109, 100), isMore(200, 130)], [false, true]);
});

test('any food gets a box: 200 g in the pan, 130 g eaten', () => {
  const at = new Date(Date.now() - 3600_000).toISOString();
  store.saveIngredient({ id: 'trout', name: 'Trout fillet', values_state: 'raw', kcal: 150, protein_g: 20 }, null);
  const fish = { key: 'f', ingredient_id: 'trout', amount: 130, unit: 'g' as const, state: 'raw' as const };
  const steps = [{ phase: 'cook_now' as const, title: 'Sear', text: 'Sear {added_f}.' }];
  plan.change([{ kind: 'stock', data: { ingredient_id: 'trout', amount: 500, unit: 'g', place: 'fridge', counted_at: at } },
    { kind: 'meal', id: 'm', data: { date: T, role: 'Dinner', items: [fish], steps } }]);
  const { recipe } = plan.meal('m');
  assert.deepEqual([canBox(recipe.items[0]!, recipe.steps), canBox({ ...recipe.items[0]!, state: 'as_sold' }, recipe.steps), canBox(recipe.items[0]!, [])], [true, false, false]);
  const rest = { meal_id: 'm', ingredient_id: 'trout', state: 'raw', g: 70, use_by: addDays(T, 2) };
  assert.throws(() => plan.putAway(rest), /Tick the meal first/);
  assert.equal(store.getRecipe('cooked-trout'), undefined);
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'eaten', at: new Date().toISOString() } }]);
  assert.deepEqual(plan.box('trout', 'raw'), { title: 'Cooked trout fillet', days: null });
  assert.throws(() => plan.putAway({ ...rest, use_by: null }), /use-by date/);
  plan.putAway(rest);
  const left = (id: string) => plan.kitchen().foods.find((f) => (f.ingredient_id ?? f.component_id) === id);
  assert.deepEqual([left('trout')?.left?.amount, left('cooked-trout')?.left?.amount, left('cooked-trout')?.cooked_left], [300, 70, null]);
  // Weighed this time, into the freezer, and the same kind of box as before.
  plan.change([{ kind: 'meal', id: 'n', data: { date: T, role: 'Snack', items: [{ ...fish, amount: 50 }] } }, { kind: 'eaten', id: 'n', data: { status: 'eaten', at: new Date().toISOString() } }]);
  plan.putAway({ ...rest, meal_id: 'n', g: 100, cooked_g: 80, place: 'freezer', use_by: null });
  assert.deepEqual([left('trout')?.left?.amount, left('cooked-trout')?.left?.amount], [150, 170]);
  const box = left('cooked-trout')!.lots.find((l) => l.place === 'freezer')!;
  assert.deepEqual([Math.round(box.cooked_left!), box.use_by], [80, null]);
  assert.equal(store.listRecipes().filter((r) => r.id.startsWith('cooked-trout')).length, 1);
  // A component made of it is used instead of a new one.
  assert.equal(plan.box('lentils', 'dry').title, 'Cooked lentils');
});

test('left out, eaten, and a meal without steps', () => {
  plan.change([dinner('m', T, 0)]);
  assert.deepEqual(plan.meal('m').fresh, []);
  plan.change([{ kind: 'meal', id: 'plain', data: { date: T, role: 'Lunch', items: [{ key: 'e', ingredient_id: 'egg', amount: 1, unit: 'pc' }, { key: 'l', component_id: 'cooked-lentils', amount: 50, unit: 'g', state: 'dry' }] } }]);
  const { recipe } = sound('plain');
  assert.deepEqual(stepKeys(recipe.steps.at(-1)!.text), ['added_e', 'added_l']);
  plan.change([{ kind: 'eaten', id: 'plain', data: { status: 'eaten' } }]);
  assert.equal(plan.meal('plain').fresh, undefined);
});

test('made-up kitchens: every amount adds up', () => {
  // A fixed sequence, so a failure can be repeated.
  let n = 7;
  const pick = (max: number) => (n = (n * 16807) % 2147483647) % max;
  for (let round = 0; round < 25; round++) {
    const id = `r${round}`;
    plan.change([0, 1, 2, 3].map((d) => dinner(`${id}-${d}`, addDays(T, d), 10 + pick(15) * 10)));
    if (pick(2)) box(10 + pick(20) * 10);
    for (const d of [0, 1, 2, 3]) sound(`${id}-${d}`);
    plan.change([0, 1, 2, 3].map((d) => ({ kind: 'meal', id: `${id}-${d}`, base_version: 1, data: null })));
  }
});

test('a share in words is never a weight', () => {
  assert.deepEqual([1, 0.5, 0.4, 0.28, 0.25, 0.72, 0.03].map(shareText), ['all', 'half', 'a bit more than a third', 'a bit more than a quarter', 'a quarter', 'a bit less than three quarters', 'less than a tenth']);
});

test('fresh food is not warmed with the rest, so nothing waits for it', () => {
  const gone = (k: string) => k === 'l';
  assert.deepEqual([leaveOut('Warm {q} and {l} with water', gone), leaveOut('Warm {l}, {q} and {r#}', gone), leaveOut('Warm {q}, then stir in {l}', gone)], ['Warm {q} with water', 'Warm {q} and {r#}', null]);
  const work = (key: string, min: number, after: string[], place = '') => ({ key, kind: 'free' as const, min: null, estimate: false, after, place, hint: '', cues: [], evening: false, m: min });
  const step = (phase: 'reheat' | 'cook_now' | 'batch', title: string, text: string, min: number, place: string) => { const { m, ...w } = work(title, min, [], place); return { phase, title, text, timer_s: m * 60, components: [], work: w }; };
  const item = (key: string, component_id: string | null) => ({ key, ingredient_id: component_id ? null : key, component_id, amount: 50, unit: 'g' as const, state: 'dry' as const, group: '', note: '' });
  const lentils = { ...store.getRecipe('cooked-lentils')!, component: { ...store.getRecipe('cooked-lentils')!.component!, main_item: 'dry' }, items: [item('dry', null)], names: { dry: 'Lentils' }, steps: [step('batch', 'boil', 'Boil {dry}', 20, 'pot')] };
  const meal = { items: [item('q', 'squash'), item('l', 'cooked-lentils')], names: { q: 'Squash', l: 'Lentils' }, steps: [step('reheat', 'Squash and lentils', 'Warm {q} and {l}', 4, 'pan')] };
  const { recipe } = withFresh(meal, [{ key: 'l', g: 50, all: true, recipe: lentils as never }], []);
  assert.deepEqual(recipe.steps.map((s) => [s.title, s.text]), [['boil', 'Boil {l__dry}'], ['Squash', 'Warm {q}']]);
  // Both are ready together: 20 minutes, not 24.
  assert.equal(wholeTime(recipe.steps), 20);
});

test('a pot that was just weighed is not asked about after eating, an older one is', () => {
  const at = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const asked = (id: string) => plan.leftNow([id]).map((f) => f.key);
  plan.change([dinner('m', T)]);
  const batch = (id: string, min: number) => plan.change([{ kind: 'batch', id, data: { component_id: 'cooked-lentils', basis_g: 150, cooked_g: 315, cooked_at: at(min) } }, { kind: 'stock', id: `box-${id}`, data: { component_id: 'cooked-lentils', batch_id: id, amount: 150, unit: 'g', place: 'fridge', use_by: addDays(T, 4), counted_at: at(min) } }]);
  batch('now', 1);
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'eaten', at: at(0) } }]);
  assert.equal(plan.kitchen().foods.find((f) => f.component_id === 'cooked-lentils')!.left!.amount, 90);
  assert.ok(!asked('m').includes('c/cooked-lentils'));
  // Counted by hand since: nobody knows whether that was before or after.
  plan.change([{ kind: 'stock', id: 'box-now', base_version: 1, data: { amount: 100, counted_at: at(0.5) } }]);
  plan.change([{ kind: 'batch', id: 'now', base_version: 1, data: { cooked_at: at(3) } }]);
  assert.ok(asked('m').includes('c/cooked-lentils'));
});

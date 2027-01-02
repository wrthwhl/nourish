import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, whyOff, type Choice } from '../shared/fit.ts';
import { addDays, today } from '../shared/plan.ts';
import { TARGET_DEFAULTS, type Target } from '../shared/schema.ts';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { refuseUnfit } from '../server/fitted.ts';
import { emptySql } from '#empty-sql';

const target = (t: Partial<Target>) => ({ ...TARGET_DEFAULTS, ...t }) as Target;
/** kcal, protein, fat and carbs per g. */
const food = (amount: number, per: number[], more: Partial<Choice> = {}): Choice => ({ amount, least: amount * 0.6, most: amount * 1.5, per, ...more });
const RICE = [3.5, 0.07, 0, 0.8];
const MEAT = [1, 0.22, 0.01, 0];
const day = (...list: Choice[]) => { const t = [0, 1, 2, 3].map((i) => list.reduce((n, c) => n + c.amount * c.per[i]!, 0)); return { kcal: t[0]!, protein_g: t[1]!, fat_g: t[2]!, carbs_g: t[3]! }; };
const solved = (t: Partial<Target>, ...list: Choice[]) => { const r = fit(day(...list), target(t), list); return r && [...r]; };

test('the amounts of a day: as few changes as possible, each as small as possible, easy to weigh', () => {
  const [rice, meat] = [food(80, RICE), food(150, MEAT)]; // 430 kcal, 38.6 g protein
  assert.deepEqual(solved({ kcal_min: 400, kcal_max: 450 }, rice, meat), [], 'it fits already');
  assert.deepEqual(solved({ kcal_min: 470 }, rice, meat), [[0, 95]], 'one food is enough, in steps of 5');
  assert.deepEqual(solved({ protein_min: 42 }, rice, meat), [[1, 170]], 'from 100 g on in steps of 10');
  assert.deepEqual(solved({ kcal_min: 600 }, rice, meat)?.map(([i]) => i), [0, 1]);
  assert.equal(solved({ kcal_min: 900 }, rice, meat), null, 'never further than the food may go');
  assert.equal(solved({ kcal_min: 470 }, food(80, RICE, { most: 80 })), null);
  assert.deepEqual(solved({ kcal_min: 350, protein_max: 30 }, rice, meat)?.map(([i]) => i), [1], 'too much protein counts like the rest');
  assert.deepEqual(solved({ kcal_max: 250 }, food(360, [1, 0, 0, 0.2], { only: [200, 180] })), null, 'half a box would be too little');
  assert.deepEqual(solved({ kcal_max: 300 }, food(360, [1, 0, 0, 0.2], { least: 150, only: [180] })), [[0, 180]], 'a box only changes as a whole part');
});

test('what was found always meets the targets', () => {
  let s = 11;
  const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  let found = 0;
  for (let q = 0; q < 60; q++) {
    const list = Array.from({ length: 10 }, () => { const [p, f, c] = [r() * 0.25, r() * 0.15, r() * 0.5]; return food(Math.round(20 + r() * 200), [4 * p + 9 * f + 4 * c, p, f, c]); });
    const t = day(...list);
    const aim = { kcal_min: t.kcal * 1.05, kcal_max: t.kcal * 1.15, protein_min: t.protein_g * 1.05, fat_max: t.fat_g * 1.1, carbs_max: t.carbs_g * 1.1 };
    const got = fit(t, target(aim), list);
    if (!got) continue;
    found++;
    const then = day(...list.map((c, i) => ({ ...c, amount: got.get(i) ?? c.amount })));
    assert.ok(then.kcal >= aim.kcal_min - 0.5 && then.kcal <= aim.kcal_max + 0.5 && then.protein_g >= aim.protein_min - 0.5 && then.fat_g <= aim.fat_max + 0.5 && then.carbs_g <= aim.carbs_max + 0.5);
    for (const [i, g] of got) assert.ok(g >= list[i]!.least - 0.01 && g <= list[i]!.most + 0.01 && g % 5 === 0);
  }
  assert.ok(found > 30, `${found} of 60`);
});

// ---------- in the plan ----------

const M = addDays(today(), 2);
const N = addDays(today(), 3);
const g = (key: string, ingredient_id: string, amount: number, more = {}) => ({ key, ingredient_id, amount, unit: 'g' as const, state: 'raw' as const, ...more });
function kitchen(aim: object = { kcal_min: 760, kcal_max: 800 }) {
  const sql = emptySql();
  const store = new Store(sql);
  const plan = new Plan(sql, store);
  for (const [id, kcal, protein_g, carbs_g] of [['rice', 350, 7, 80], ['meat', 100, 22, 0], ['bean', 300, 20, 50]] as const) store.saveIngredient({ id, name: id, kcal, protein_g, fat_g: 1, carbs_g, fibre_g: 1, sodium_mg: 1, values_state: 'raw' }, null);
  store.saveIngredient({ id: 'egg', name: 'egg', kcal: 150, protein_g: 12, fat_g: 10, carbs_g: 0, fibre_g: 0, sodium_mg: 1, g_per_pc: 50 }, null);
  store.saveIngredient({ id: 'spice', name: 'spice' }, null);
  store.saveRecipe({ id: 'bowl', title: 'Rice bowl', base_servings: 2, items: [g('r', 'rice', 160), g('m', 'meat', 300)] }, null);
  store.saveRecipe({ id: 'beans', title: 'Beans', component: { basis: 'raw', main_item: 'b', fridge_days: 5 }, items: [g('b', 'bean', 200)] }, null);
  store.saveRecipe({ id: 'stew', title: 'Stew', items: [{ key: 'b', component_id: 'beans', amount: 100, unit: 'g', state: 'raw' }] }, null);
  plan.change([{ kind: 'target', id: `rest/${today()}`, data: aim }, { kind: 'day', id: M, data: { type: 'rest' } }, { kind: 'day', id: N, data: { type: 'rest' } }]);
  return { store, plan, of: (date: string) => plan.week(date).days.find((d) => d.date === date)! };
}
const bowl = (date: string, more = {}) => ({ kind: 'meal' as const, data: { date, role: 'Lunch', recipe_id: 'bowl', ...more } });
const EGGS = { kind: 'meal' as const, data: { date: M, role: 'Breakfast', items: [{ key: 'e', ingredient_id: 'egg', amount: 4, unit: 'pc' as const }] } };

test('a suggested day fits before it is shown, and nothing is saved for it', () => {
  const { plan, of } = kitchen();
  const { changes, days } = plan.fit([bowl(M), EGGS]); // 430 + 300 kcal
  assert.deepEqual(days, [{ date: M, fits: true, line: null, other: false, amounts: [{ meal: 'Rice bowl', food: 'rice', was: '80 g', now: '90 g' }] }]);
  assert.equal(of(M).meals.length, 0);
  const c = plan.propose(changes, 'A day', false);
  assert.ok(c.days[0]!.after.checks.every((x) => x.state === 'ok'));
  plan.resolve(c.id, 'accept');
  const meal = of(M).meals.find((m) => m.recipe_id === 'bowl')!;
  assert.deepEqual(meal.changes, [{ key: 'r', amount: 90 }], 'so steps, prep and shopping use it');
  assert.equal(meal.recipe.items.find((i) => i.key === 'r')!.amount, 90);
  plan.change([{ kind: 'stock', id: 'r', data: { ingredient_id: 'rice', amount: 10, place: 'cupboard' } }]);
  assert.equal(plan.kitchen(N).shopping.lines.find((l) => l.key === 'i/rice')?.buy?.amount, 80);
  // Later changes do not fit the plan again.
  assert.deepEqual(plan.fit([{ kind: 'meal', id: meal.id, base_version: meal.version, data: { note: 'x' } }]).days, []);
});

test('what Marco said and what was planned before stays', () => {
  const { plan } = kitchen();
  assert.equal(plan.fit([bowl(M), EGGS], ['rice']).days[0]!.amounts[0]!.food, 'meat');
  assert.equal(plan.fit([bowl(M, { changes: [{ key: 'r', amount: 80 }] }), EGGS]).days[0]!.amounts[0]!.food, 'meat');
  plan.change([{ ...bowl(M), id: 'mine' }]);
  const { changes, days } = plan.fit([EGGS]);
  assert.deepEqual([changes.length, days[0]!.amounts, days[0]!.fits, days[0]!.line], [1, [], false, '30 kcal under']);
});

test('how far a food may change stands in the recipe', () => {
  const { store, plan } = kitchen();
  const save = (range?: { least: number; most: number }) => store.saveRecipe({ id: 'bowl', items: [g('r', 'rice', 160, range && { range }), g('m', 'meat', 300, { range: { least: 100, most: 100 } })] }, store.getRecipe('bowl')!.version);
  save({ least: 100, most: 110 });
  assert.deepEqual(store.getRecipe('bowl')!.items.map((i) => i.range), [{ least: 100, most: 110 }, { least: 100, most: 100 }]);
  assert.deepEqual(store.everyRecipe().get('bowl'), store.getRecipe('bowl'));
  const { days } = plan.fit([bowl(M), EGGS]);
  assert.deepEqual([days[0]!.fits, days[0]!.other], [false, true]);
  assert.throws(() => refuseUnfit(days), /30 kcal under.*Choose another dish/);
  save();
  assert.equal(store.getRecipe('bowl')!.items[0]!.range, undefined);
  assert.equal(plan.fit([bowl(M), EGGS]).days[0]!.fits, true);
});

test('a day that cannot fit says why', () => {
  const { plan } = kitchen();
  const why = (...more: Parameters<typeof plan.fit>[0]) => { const d = plan.fit([bowl(M), ...more]).days[0]!; return [d.fits, d.line, d.other]; };
  assert.deepEqual(why(), [false, 'Not planned to its end yet', false]);
  assert.deepEqual(why({ kind: 'meal', data: { date: M, role: 'Dinner', title: 'Dinner with friends', estimate: { kcal: 900, protein_g: 30, fat_g: 30, carbs_g: 90 } } }), [false, '530 kcal over. Dinner with friends: only estimated', false]);
  assert.deepEqual(why(EGGS, { kind: 'meal', data: { date: M, role: 'Snack', items: [g('s', 'spice', 5)] } }), [false, 'Values are missing for spice', false]);
  assert.equal(plan.fit([bowl(M), EGGS, { kind: 'meal', data: { date: M, role: 'Snack', items: [g('s', 'spice', 5)] } }]).days[0]!.amounts.length, 1, 'what is counted is fitted all the same');
  plan.change([{ ...EGGS, id: 'big', data: { ...EGGS.data, items: [{ ...EGGS.data.items[0]!, amount: 12 }] } }]);
  assert.equal(why()[2], false, 'over without the new dish too, so another one does not help');
  assert.equal(whyOff(plan.week(M).days.find((d) => d.date === M)!)?.line, '100 kcal over');
});

test('a box keeps its amount or is split between meals', () => {
  const { plan } = kitchen({ kcal_min: 300, kcal_max: 400 }); // a stew is 300 kcal per 100 g
  plan.weighed({ component_id: 'beans', basis_g: 240, cooked_g: 500 });
  const stew = (date: string) => ({ kind: 'meal' as const, data: { date, role: 'Lunch', recipe_id: 'stew' } });
  assert.deepEqual(plan.fit([stew(M), stew(N)]).days.map((d) => [d.fits, d.amounts]), [[true, []], [true, []]]);
  const aim = (kcal_min: number) => plan.change([{ kind: 'target', id: `rest/${today()}`, base_version: plan.targets()[0]!.version, data: { kcal_min, kcal_max: kcal_min + 40 } }]);
  aim(340);
  assert.deepEqual(plan.fit([stew(M), stew(N)]).days.map((d) => d.amounts.map((a) => a.now)), [['120 g'], ['120 g']]);
  assert.deepEqual(plan.fit([stew(M)]).days.map((d) => [d.fits, d.amounts.length]), [[false, 0]], 'one meal alone does not change a box');
});

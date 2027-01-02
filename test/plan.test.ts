import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store, type Sql } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, checkDay, monday, targetFor, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let sql: Sql;
let store: Store;
let plan: Plan;
const D = '2030-01-02'; // a Wednesday in the future
beforeEach(() => {
  sql = emptySql();
  store = new Store(sql);
  seed(store);
  plan = new Plan(sql, store);
});
const meal = (id: string, data: object, base_version: number | null = null) => ({ kind: 'meal', id, base_version, data });
const item = (key: string, ingredient_id: string, amount: number, unit = 'g', state = 'as_sold') => ({ key, ingredient_id, amount, unit, state });
const day = (date = D) => plan.week(date).days.find((d) => d.date === date)!;
const add = (id: string, data: object) => plan.change([meal(id, { date: D, role: 'Dinner', ...data })]);
const round = (n: number) => +n.toFixed(2);

test('dates: weeks start on Monday, and today follows Swiss time', () => {
  assert.equal(monday('2026-12-27'), '2026-12-21');
  assert.equal(monday('2026-12-21'), '2026-12-21');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(today(new Date('2026-12-22T23:30:00Z')), '2026-12-23');
  assert.deepEqual([plan.week(D).from, plan.week(D).days.length], ['2029-12-31', 7]);
  assert.throws(() => plan.week('2026-02-31'), /not a date/);
});

test('a meal follows its recipe, except where it differs', () => {
  // Recipe: 2 eggs (100 g) = 150 kcal, 60 g dry lentils = 180 kcal
  add('m', { recipe_id: 'egg-lentils' });
  assert.equal(round(day().macros.totals.kcal), 330);
  plan.change([meal('m', { changes: [{ key: 'e', amount: 3 }, { key: 'l', amount: 0 }], items: [item('l', 'egg', 50)] }, 1)]);
  assert.equal(round(day().macros.totals.kcal), 300); // 3 eggs, no lentils, plus 50 g egg
  const names = plan.meal('m').recipe.items.map((i) => [i.key, i.amount]);
  assert.deepEqual(names, [['e', 3], ['l', 0], ['added_l', 50]]);
  store.saveRecipe({ id: 'egg-lentils', items: [{ key: 'l', component_id: 'cooked-lentils', amount: 60, unit: 'g', state: 'dry' }], steps: [] }, 1);
  assert.match(JSON.stringify(plan.meal('m').macros.gaps), /no longer in the recipe/);
  assert.equal(store.getRecipe('egg-lentils')!.version, 2);
});

test('amounts follow the servings, fixed amounts do not', () => {
  add('m', { recipe_id: 'egg-lentils', servings: 2, changes: [{ key: 'e', amount: 1 }] });
  assert.equal(round(day().macros.totals.kcal), 75 + 360);
});

test('a day adds up, names what is missing and lists where the sodium comes from', () => {
  add('a', { role: 'Lunch', items: [item('e', 'egg', 2, 'pc'), item('p', 'pepper', 5)] });
  add('b', { role: 'Dinner out', estimate: { kcal: 600, protein_g: 35 } });
  add('c', { role: 'Snack' });
  const d = day();
  assert.equal(round(d.macros.totals.kcal), 750);
  assert.equal(d.macros.estimated, true);
  assert.deepEqual(d.macros.sodium, [{ name: 'Egg', sodium_mg: 140 }]);
  const gaps = d.macros.gaps.map((g) => `${g.name}: ${g.reason}`);
  assert.deepEqual(gaps, ['Egg: value missing', 'Black pepper: no values yet', 'Dinner out: not estimated', 'Snack: nothing planned yet']);
  assert.deepEqual(d.meals.map((m) => m.role), ['Lunch', 'Dinner out', 'Snack']);
});

test('targets hold from a date on, so past days keep theirs', () => {
  const t = (id: string, data: object) => ({ kind: 'target', id, data });
  plan.change([t('gym/2030-01-01', { kcal_min: 2100, kcal_max: 2400, fat_max: 65 }), t('gym/2030-01-03', { kcal_max: 2500 })]);
  const all = plan.targets();
  assert.equal(targetFor('2029-12-31', 'gym', all), null);
  assert.equal(targetFor('2030-01-02', 'gym', all)!.kcal_max, 2400);
  assert.equal(targetFor('2030-01-09', 'gym', all)!.kcal_max, 2500);
  assert.equal(targetFor('2030-01-09', 'rest', all), null);
  const zero = { kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fibre_g: 0, sodium_mg: 0 };
  const states = checkDay({ totals: { ...zero, kcal: 2099.6, fat_g: 65.6 }, gaps: [] }, targetFor(D, 'gym', all)).map((c) => c.state);
  assert.deepEqual(states, ['ok', 'over']);
  // Something is not counted: it may be enough, so it is not called too low without saying so.
  const open = checkDay({ totals: { ...zero, kcal: 2000 }, gaps: [{ name: 'Sauce', reason: 'no values yet', nutrients: ['kcal'] }] }, targetFor(D, 'gym', all));
  assert.deepEqual(open.map((c) => [c.nutrient, c.state, c.at_least]), [['kcal', 'under', true], ['fat_g', 'ok', undefined]]);
  plan.change([{ kind: 'day', id: D, data: { type: 'gym' } }]);
  assert.equal(day().target!.from_date, '2030-01-01');
  assert.throws(() => plan.change([t('swim/2030-01-01', {})]));
});

test('a suggestion changes nothing until it is accepted', () => {
  add('m', { items: [item('e', 'egg', 2, 'pc')] });
  const s = plan.propose([meal('m', { items: [item('e', 'egg', 1, 'pc')] }, 1), { kind: 'meal', data: { date: D, role: 'Snack', items: [item('e', 'egg', 1, 'pc')] } }], 'Only 2 eggs left', false);
  assert.equal(day().macros.totals.kcal, 150);
  assert.equal(day().meals.length, 1);
  assert.deepEqual([s.days[0]!.before.meals.length, s.days[0]!.after.meals.length], [1, 2]);
  assert.equal(s.meals[0]!.before!.macros.totals.kcal, 150);
  assert.equal(s.meals[0]!.after!.macros.totals.kcal, 75);
  assert.equal(plan.week(D).changes.length, 1);
  plan.resolve(s.id, 'accept');
  assert.equal(day().meals.length, 2);
  assert.throws(() => plan.resolve(s.id, 'accept'), /already accepted/);
  plan.resolve(s.id, 'undo');
  assert.deepEqual(day().meals.map((m) => [m.id, m.macros.totals.kcal]), [['m', 150]]);
  assert.equal(plan.week(D).changes.length, 0);
});

test('only one suggestion is open for the same days', () => {
  add('m', { items: [item('e', 'egg', 2, 'pc')] });
  const on = (date: string, reason: string) => plan.propose([{ kind: 'meal', data: { date, role: 'Snack', items: [item('e', 'egg', 1, 'pc')] } }], reason, false);
  const open = () => plan.suggestions().map((c) => c.reason).sort();
  const first = on(D, 'one');
  on('2030-06-20', 'far away');
  const second = plan.propose([meal('m', { servings: 2 }, 1)], 'two', false);
  assert.deepEqual([open(), second.replaced], [['far away', 'two'], [{ id: first.id, reason: 'one', lost: true }]]);
  assert.equal(plan.outcome(first.id)!.status, 'replaced');
  assert.throws(() => plan.resolve(first.id, 'accept'), /already declined/);
  // Rules have no day: only another one for the rules replaces them. What Marco agreed to replaces nothing.
  const rules = (text: string) => plan.propose([{ kind: 'rules', id: 'rules', data: { text } }], text, false);
  rules('a');
  rules('b');
  plan.propose([{ kind: 'day', id: D, data: { type: 'gym' } }], 'said so', true);
  assert.deepEqual(open(), ['b', 'far away', 'two']);
});

test('an outdated suggestion never overwrites a newer change', () => {
  add('m', { items: [item('e', 'egg', 2, 'pc')] });
  const s = plan.propose([meal('m', { servings: 2 }, 1)], 'More', false);
  plan.change([meal('m', { note: 'mine' }, 1)]);
  assert.equal(plan.week(D).changes[0]!.current, false);
  assert.throws(() => plan.resolve(s.id, 'accept'), /changed meanwhile/);
  assert.equal(plan.meal('m').note, 'mine');
  plan.resolve(s.id, 'decline');
  assert.equal(plan.week(D).changes.length, 0);
});

test("Claude's agreed change is marked and can be undone, unless changed since", () => {
  add('m', { items: [item('e', 'egg', 2, 'pc')] });
  const c = plan.propose([{ kind: 'meal', id: 'm', base_version: 1, data: null }, { kind: 'day', id: D, data: { note: 'out' } }], 'Marco eats out', true);
  assert.deepEqual([day().meals.length, day().note], [0, 'out']);
  plan.resolve(c.id, 'undo');
  assert.deepEqual([day().meals.length, day().note], [1, '']);
  const v = plan.meal('m').version;
  const d = plan.propose([meal('m', { servings: 2 }, v)], 'More', true);
  plan.change([meal('m', { note: 'mine' }, v + 1)]);
  assert.equal(plan.week(D).changes.length, 0);
  assert.throws(() => plan.resolve(d.id, 'undo'), /no longer possible/);
});

test('a mistake in one change saves none of them', () => {
  const good = meal('a', { date: D, role: 'Lunch' });
  for (const [bad, message] of [
    [meal('b', { date: D, role: 'X', recipe_id: 'nope' }), /No recipe/],
    [meal('b', { date: D, role: 'X', items: [item('a', 'nope', 1)] }), /No ingredient/],
    [meal('b', { date: D, role: 'X', changes: [{ key: 'e', amount: 1 }] }), /need a recipe/],
    [meal('b', { role: 'X' }), /date/],
    [good, /twice/],
    [meal('b', { date: D, role: 'X', items: [item('a', 'egg', 1), item('a', 'egg', 1)] }), /used twice/],
  ] as const) {
    for (const agreed of [true, false]) assert.throws(() => plan.propose([good, bad], 'test', agreed), message);
    assert.throws(() => plan.change([good, bad]), message);
  }
  assert.equal(day().meals.length, 0);
  assert.equal(plan.week(D).changes.length, 0);
});

test('fields left out of a change keep their value', () => {
  add('m', { recipe_id: 'egg-lentils', servings: 2, note: 'n', changes: [{ key: 'e', amount: 1 }] });
  plan.change([meal('m', { title: 'T' }, 1)]);
  const m = plan.meal('m');
  assert.deepEqual([m.servings, m.note, m.changes.length, m.recipe_id, m.position], [2, 'n', 1, 'egg-lentils', 1]);
});

test('planned food cannot be deleted, past meals still calculate with deleted food', () => {
  const past = '2020-01-01';
  plan.change([meal('old', { date: past, role: 'Dinner', recipe_id: 'egg-lentils' }), meal('new', { date: D, role: 'Dinner', recipe_id: 'egg-lentils' }), meal('raw', { date: D, role: 'Snack', items: [item('p', 'pepper', 1)] })]);
  assert.throws(() => store.deleteRecipe('egg-lentils', 1), /planned for: Dinner on 2030-01-02/);
  assert.throws(() => store.deleteIngredient('pepper', 1), /planned for: Snack/);
  plan.change([{ kind: 'meal', id: 'new', base_version: 1, data: null }]);
  store.deleteRecipe('egg-lentils', 1);
  store.deleteRecipe('cooked-lentils', 1);
  store.deleteIngredient('egg', 1);
  assert.equal(round(day(past).macros.totals.kcal), 330);
  assert.deepEqual(day(past).macros.gaps.map((g) => g.name), ['Egg']); // only its unknown fibre
  assert.equal(day(past).meals[0]!.recipe.title, 'Eggs on lentils');
  assert.throws(() => add('again', { recipe_id: 'egg-lentils' }), /No recipe/);
  const { deleted } = plan.export();
  assert.deepEqual([deleted.recipes.map((r) => r.id), deleted.ingredients.map((i) => i.id)], [['cooked-lentils', 'egg-lentils'], ['egg']]);
});

test("what undoes Marco's own change comes back with it", () => {
  const M = addDays(today(), 3);
  plan.change([{ kind: 'meal', id: 'undo', data: { date: M, role: 'Lunch', recipe_id: 'egg-lentils', note: 'mine' } }, { kind: 'meal_time', id: 'undo', data: { time: '12:00' } }]);
  const before = plan.meal('undo');
  const same = () => { const m = plan.meal('undo'); return [m.date, m.position, m.servings, m.note, m.changes, m.time?.time]; };
  const was = same();
  plan.change(plan.change([{ kind: 'meal', id: 'undo', base_version: before.version, data: { date: addDays(M, 1), servings: 2, changes: [{ key: 'e', amount: 0 }] } }]));
  assert.deepEqual(same(), was);
  plan.change(plan.change([{ kind: 'meal', id: 'undo', base_version: plan.meal('undo').version, data: null }]));
  assert.deepEqual(same(), was, 'a removed meal is back, with its time');
  const late = plan.change([{ kind: 'meal', id: 'undo', base_version: plan.meal('undo').version, data: { note: 'other' } }]);
  plan.change([{ kind: 'meal', id: 'undo', base_version: plan.meal('undo').version, data: { note: 'newer' } }]);
  assert.throws(() => plan.change(late), /changed meanwhile/);
  plan.change(plan.change([{ kind: 'day', id: M, data: { type: 'gym' } }]));
  assert.equal(plan.week(M).days.find((d) => d.date === M)!.type, null);
});

test('a meal goes where it belongs in the day', () => {
  const [A, B] = [addDays(today(), 10), addDays(today(), 11)];
  const names = (date: string) => { const d = plan.week(date).days.find((x) => x.date === date)!; return [...d.meals.map((m) => ({ n: m.role, p: m.position })), ...d.tasks.map((t) => ({ n: t.title, p: t.position }))].sort((a, b) => a.p - b.p).map((x) => x.n); };
  const meal = (id: string, date: string, role: string, more = {}) => ({ kind: 'meal', id, data: { date, role, ...more } });
  plan.change([meal('p1', A, 'Breakfast'), meal('p2', A, 'Dinner')]);
  plan.change([meal('p3', A, 'Lunch')]);
  assert.deepEqual(names(A), ['Breakfast', 'Lunch', 'Dinner']);
  plan.change([{ kind: 'task', id: 'pt', data: { date: A, title: 'Thaw', time: '13:00' } }]);
  plan.change([meal('p4', B, 'Lunch'), meal('p5', B, 'Dinner')]);
  const back = plan.change([{ kind: 'meal', id: 'p4', base_version: 1, data: { date: A } }]);
  assert.deepEqual(names(A), ['Breakfast', 'Lunch', 'Lunch', 'Thaw', 'Dinner']);
  plan.change(back);
  assert.deepEqual([names(A), names(B)], [['Breakfast', 'Lunch', 'Thaw', 'Dinner'], ['Lunch', 'Dinner']]);
  plan.change([meal('p6', A, 'Something')]);
  assert.equal(names(A).at(-1), 'Something', 'a name that says no time goes last');
  plan.change([meal('p7', B, 'Something'), { kind: 'meal_time', id: 'p7', data: { time: '15:00' } }]);
  assert.deepEqual(names(B), ['Lunch', 'Something', 'Dinner'], 'its own time counts');
  const c = plan.propose([meal('p8', B, 'Breakfast')], 'More to eat', false);
  assert.deepEqual(c.meals.map((m) => m.id), ['p8'], 'a suggestion only names the new meal');
  plan.resolve(c.id, 'accept');
  assert.deepEqual(names(B), ['Breakfast', 'Lunch', 'Something', 'Dinner']);
});

test('dishes say what they bring and whether their food is free', () => {
  const M = addDays(today(), 2);
  const at = `${addDays(today(), -1)}T08:00:00.000Z`;
  const find = (date: string, instead?: string) => plan.dishes(date, instead).find((d) => d.id === 'egg-lentils')!;
  assert.deepEqual(plan.dishes(M).map((d) => d.id), ['egg-lentils'], 'components are no dish');
  const nothing = find(M);
  assert.deepEqual([nothing.missing, nothing.unsure], [[], ['Egg', 'Beluga lentils']], 'never counted is not the same as missing');
  assert.equal(Math.round(nothing.macros.totals.kcal), 330);
  plan.change([
    { kind: 'stock', id: 'de', data: { ingredient_id: 'egg', amount: 3, unit: 'pc', place: 'fridge', counted_at: at } },
    { kind: 'stock', id: 'dl', data: { ingredient_id: 'lentils', amount: 500, unit: 'g', place: 'cupboard', counted_at: at } },
  ]);
  assert.deepEqual([find(M).missing, find(M).unsure], [[], []], 'dry lentils are enough, they can be cooked');
  plan.change([{ kind: 'meal', id: 'taken', data: { date: M, role: 'Dinner', recipe_id: 'egg-lentils' } }]);
  assert.deepEqual(find(M).missing, ['Egg'], 'two of three eggs are for the other meal');
  assert.deepEqual(find(M, 'taken').missing, [], 'unless it goes');
  assert.equal(plan.meal('taken').date, M, 'asking changes nothing');
  plan.change([{ kind: 'stock', id: 'de', base_version: 1, data: { amount: 10, use_by: addDays(today(), 1) } }]);
  assert.deepEqual(find(M, 'taken').missing, ['Egg'], 'past their date by then');
});

test('small changes bring a day into its targets, but nothing has to be bought for them', () => {
  const M = addDays(today(), 2);
  const at = `${addDays(today(), -1)}T08:00:00.000Z`;
  const of = () => plan.week(M).days.find((d) => d.date === M)!;
  plan.change([
    { kind: 'meal', id: 'l', data: { date: M, role: 'Lunch', items: [item('l', 'lentils', 100, 'g', 'dry')] } },
    { kind: 'day', id: M, data: { type: 'rest' } },
    { kind: 'stock', id: 'dl', data: { ingredient_id: 'lentils', amount: 100, unit: 'g', place: 'cupboard', counted_at: at } },
  ]);
  const has = of().macros.totals.kcal;
  const aim = (kcal_min: number | null, kcal_max: number | null) => plan.change([{ kind: 'target', id: `rest/${today()}`, ...(plan.targets().length && { base_version: plan.targets()[0]!.version }), data: { kcal_min, kcal_max } }]);
  aim(Math.round(has * 1.04), null);
  assert.equal(plan.balance(M), null, 'only 100 g are there');
  plan.change([{ kind: 'stock', id: 'dl', base_version: 1, data: { amount: 500 } }]);
  const more = plan.balance(M)!;
  assert.deepEqual(more.lines.map((l) => [l.meal, l.food, l.was, l.now]), [['Lunch', 'Beluga lentils', '100 g', '105 g']]);
  assert.equal(of().meals[0]!.version, 1, 'asking changes nothing');
  plan.change(more.changes);
  assert.deepEqual([of().checks[0]!.state, plan.balance(M)], ['ok', null]);
  aim(null, Math.round(has * 0.5));
  assert.equal(plan.balance(M), null, 'too far off for small changes');
});

test('the slices named next to a food are those of this meal, not of the recipe', () => {
  store.saveRecipe({ id: 'toast', title: 'Toast', base_servings: 1, items: [{ key: 'l', ingredient_id: 'lentils', amount: 80, unit: 'g', note: '2 slices' }], steps: [] }, null);
  plan.change([meal('t', { date: today(), role: 'Lunch', recipe_id: 'toast', changes: [{ key: 'l', amount: 35 }] })]);
  const note = () => plan.meal('t').recipe.items[0]!.note;
  assert.equal(note(), 'about 1 slice');
  plan.change([{ kind: 'eaten', id: 't', data: { status: 'eaten', amounts: [{ key: 'l', amount: 80 }] } }]);
  assert.equal(note(), '2 slices');
});

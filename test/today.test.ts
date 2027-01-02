import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Store } from '../server/db.ts';
import { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { asksAbout, clockNow, doneText, everyDay, howText, inShort, nextMeal, partsOf, placeInDay, startAt, wordOf, rolesInOrder } from '../shared/today.ts';
import { eveningCheck } from '../shared/reminders.ts';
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
  store.saveIngredient({ id: 'peas', name: 'Peas, frozen' }, null);
  plan = new Plan(sql, store);
});
const meal = (data: object) => plan.change([{ kind: 'meal', id: 'm', data: { date: T, role: 'Dinner', ...data } }]);
const parts = () => { const m = plan.meal('m'); return partsOf(m, m.sources ?? {}); };
const short = () => parts().map((p) => `${p.what} ${p.items.map((i) => i.key).join('+')} ${p.min}`);
const box = (basis_g = 100, cooked_g = 200) => plan.weighed({ component_id: 'cooked-lentils', basis_g, cooked_g });
const lentils = (amount = 60) => ({ key: 'l', component_id: 'cooked-lentils', amount, unit: 'g', state: 'dry' });

test('with a box it is reheated, without one it is cooked', () => {
  meal({ recipe_id: 'egg-lentils' });
  assert.deepEqual(short(), ['cook l 20', 'cook e 1']);
  assert.equal(parts()[0]!.component_id, 'cooked-lentils');
  box();
  assert.deepEqual(short(), ['reheat l 3', 'cook e 1']);
  assert.equal(plan.meal('m').sources!.l!.place, 'fridge');
  assert.ok(plan.meal('m').sources!.l!.use_by);
});

test('food that is eaten cold has no tip for warming, so it is used as it is', () => {
  const r = store.getRecipe('cooked-lentils')!;
  meal({ recipe_id: 'egg-lentils', changes: [{ key: 'e', amount: 0 }], steps: [{ text: 'Plate {l}.', phase: 'finish' }] });
  box();
  const word = () => { const m = plan.meal('m'); const p = partsOf(m, m.sources!)[0]!; return wordOf(p, p.items[0]!, m.sources!.l); };
  assert.equal(word(), 'Warm');
  store.saveRecipe({ id: r.id, component: { ...r.component!, reheat: '' } }, r.version);
  assert.equal(word(), 'Use');
  assert.equal(plan.ahead().how.m, 'nothing');
  const lot = plan.kitchen().foods.find((f) => f.component_id === r.id)!.lots[0]!;
  plan.change([{ kind: 'stock', id: lot.id, base_version: lot.version, data: { place: 'freezer' } }]);
  assert.deepEqual([word(), plan.ahead().how.m], ['Thaw', 'warm']);
});

test('the list says how much work a meal is, and the next one what to do with each food', () => {
  const words = () => { const m = plan.meal('m'); return partsOf(m, m.sources!).flatMap((p) => p.items.map((i) => wordOf(p, i, m.sources![i.key]))); };
  const how = () => plan.ahead().how.m;
  meal({ recipe_id: 'egg-lentils' });
  assert.deepEqual([how(), words()], ['cook', ['Cook', 'Cook']]);
  box();
  // The egg is left out, so only the box is left to warm.
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { changes: [{ key: 'e', amount: 0 }] } }]);
  assert.deepEqual([how(), words()], ['warm', ['Warm']]);
  const lot = plan.kitchen().foods.find((f) => f.component_id === 'cooked-lentils')!.lots[0]!;
  plan.change([{ kind: 'stock', id: lot.id, base_version: lot.version, data: { place: 'freezer' } }]);
  assert.deepEqual([how(), words()], ['warm', ['Thaw']]);
  // More than the box has: the rest is cooked.
  plan.change([{ kind: 'meal', id: 'm', base_version: 2, data: { changes: [{ key: 'e', amount: 0 }, { key: 'l', amount: 200 }] } }]);
  assert.equal(how(), 'cook');
  plan.change([{ kind: 'meal', id: 'm', base_version: 3, data: { recipe_id: null, changes: [], items: [{ key: 'e', ingredient_id: 'egg', amount: 1, unit: 'pc' }] } }]);
  assert.equal(how(), 'nothing');
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'eaten' } }]);
  assert.equal(how(), undefined);
  assert.deepEqual([howText('cook', 25), howText('cook'), howText('warm'), howText('nothing', 25)], ['25 min', 'to cook', 'only to warm', 'nothing to cook']);
  assert.equal(doneText(['eaten', 'dropped', 'eaten', 'skipped', 'done']), '2 eaten, 1 done, 1 skipped, 1 not needed');
});

test('what is left out has no part, and what is added comes at serving', () => {
  box();
  meal({ recipe_id: 'egg-lentils', changes: [{ key: 'e', amount: 0 }], items: [{ key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'pinch' }] });
  assert.deepEqual(short(), ['reheat l 3', 'finish added_p null']);
});

test('a meal without a recipe: boxes are taken out, the rest is added', () => {
  box();
  meal({ items: [{ key: 'e', ingredient_id: 'egg', amount: 1, unit: 'pc' }, lentils()] });
  assert.deepEqual(short(), ['take_out added_l null', 'finish added_e null']);
  assert.equal(plan.meal('m').sources!.added_l!.reheat, 'pan, splash of water');
});

test('nothing to tell apart: a smoothie, eating out', () => {
  meal({ items: [{ key: 'e', ingredient_id: 'egg', amount: 1, unit: 'pc' }, { key: 'p', ingredient_id: 'peas', amount: 50, unit: 'g' }] });
  assert.deepEqual(short(), []);
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { items: [], estimate: { kcal: 800 } } }]);
  assert.deepEqual(short(), []);
});

test('a dish cooked as a batch is cooked, and storing it is no part of the meal', () => {
  store.saveRecipe({ id: 'stew', title: 'Stew', items: [{ key: 'p', ingredient_id: 'peas', amount: 100, unit: 'g' }, { key: 'b', ingredient_id: 'pepper', amount: 1, unit: 'pinch' }],
    steps: [{ text: 'Cook {p}.', phase: 'batch', timer_s: 300 }, { text: 'Box.', phase: 'store' }, { text: 'Heat.', phase: 'reheat' }, { text: 'Add {b}.', phase: 'finish' }] }, null);
  meal({ recipe_id: 'stew' });
  assert.deepEqual(short(), ['cook p 5', 'finish b null']);
});

test('says when food is only in the freezer', () => {
  meal({ items: [lentils(), { key: 'p', ingredient_id: 'peas', amount: 50, unit: 'g' }] });
  plan.change([{ kind: 'stock', id: 'a', data: { ingredient_id: 'peas', amount: 500, unit: 'g', place: 'freezer' } }]);
  assert.equal(plan.meal('m').sources!.added_p!.place, 'freezer');
  plan.change([{ kind: 'stock', id: 'b', data: { ingredient_id: 'peas', amount: 100, unit: 'g', place: 'fridge' } }]);
  assert.equal(plan.meal('m').sources!.added_p!.place, 'fridge');
});

test('a box that holds nearly enough is enough: nothing extra is cooked or bought', () => {
  box(50, 110);
  plan.change([{ kind: 'stock', id: 'dry', data: { ingredient_id: 'lentils', amount: 300, unit: 'g', place: 'cupboard' } }]);
  meal({ items: [lentils(55)] });
  const dry = () => plan.kitchen().foods.find((f) => f.ingredient_id === 'lentils')!;
  assert.deepEqual(dry().needed, []);
  assert.deepEqual(plan.meal('m').recipe.cooked!.added_l, { basis_g: 50, cooked_g: 110 });
  plan.change([{ kind: 'eaten', id: 'm', data: { status: 'eaten', at: new Date().toISOString() } }]); // late in the evening the app would take the usual time
  assert.equal(dry().left!.amount, 300);
  plan.change([{ kind: 'meal', id: 'n', data: { date: addDays(T, 1), role: 'Dinner', items: [lentils(55)] } }]);
  assert.deepEqual(dry().needed, [{ unit: 'g', amount: 55 }], 'an empty box is not enough');
});

test('the next meal is the first open one that is not long past', () => {
  const m = (role: string, status?: 'eaten', time?: string) => ({ role, eaten: status ? { status } as never : null, time: time ? { time } : null });
  const day = [m('Coffee'), m('Lunch'), m('Dinner')];
  const at = (now: string, list = day) => nextMeal(list, now)?.role;
  assert.deepEqual([at('07:00'), at('12:00'), at('12:01'), at('15:30'), at('15:31'), at('22:00'), at('22:01')], ['Coffee', 'Coffee', 'Lunch', 'Lunch', 'Dinner', 'Dinner', undefined]);
  assert.equal(at('12:01', [m('Lunch', 'eaten'), m('Dinner')]), 'Dinner');
  assert.equal(at('21:00', [m('Dinner', undefined, '17:30')]), undefined);
  assert.equal(at('23:00', [m('Party')]), 'Party', 'without a usual time it stays');
  assert.match(clockNow(new Date('2026-12-23T23:05:00Z')), /^00:05$/);
});

test('a row moved in the short list lands next to the row above it', () => {
  const day = ['oats', 'coffee', 'lunch', 'snack', 'dinner', 'task'];
  const move = (shown: string[], from: number, to: number) => {
    const at = placeInDay(day, shown, from, to);
    return day.toSpliced(at.from, 1).toSpliced(at.to, 0, day[at.from]!).join(' ');
  };
  assert.equal(move(['snack', 'dinner', 'task'], 1, 0), 'oats coffee lunch dinner snack task');
  assert.equal(move(['snack', 'dinner', 'task'], 0, 2), 'oats coffee lunch dinner task snack');
  assert.equal(move(['coffee', 'dinner'], 0, 1), 'oats lunch snack dinner coffee task');
  assert.equal(move(day, 5, 0), 'task oats coffee lunch snack dinner');
  assert.equal(move(['snack'], 0, 0), day.join(' '));
});

test('a suggestion in one line', () => {
  const m = (title: string, role = 'Dinner') => ({ role, recipe: { title } });
  assert.equal(inShort([{ before: m('Rice'), after: m('Chili') }], []), 'Chili for dinner instead?');
  assert.equal(inShort([{ before: m('Chili'), after: m('Chili') }], []), 'Change Chili?');
  assert.equal(inShort([{ before: null, after: m('Smoothie', 'Smoothie') }], []), 'Smoothie?');
  assert.equal(inShort([{ before: m('Rice'), after: null }], []), 'Leave out Rice?');
  assert.equal(inShort([{ before: m('Rice'), after: null }], ['Task: thaw']), 'Claude suggests 2 changes');
  assert.equal(inShort([], ['Task: thaw']), 'Claude suggests a change');
});

test('the week names once what is there every day', () => {
  assert.deepEqual(everyDay([['Oats', 'Soup'], [], ['Oats', 'Fish'], ['Eggs', 'Oats']]), ['Oats']);
  assert.deepEqual(everyDay([['Oats'], ['Oats'], ['Soup']]), []);
  assert.deepEqual(everyDay([['Oats'], ['Oats'], []]), []); // two days say nothing yet
});

test('how long a meal really takes, when to start, and what belongs to the evening before', () => {
  const work = (key: string, kind: 'hands' | 'free', min: number, more = {}) => ({ timer_s: kind === 'free' ? min * 60 : null, work: { key, kind, min: kind === 'free' ? null : min, ...more } });
  store.saveRecipe({ id: 'porridge', title: 'Porridge', items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }], steps: [
    { text: 'Soak {e}', phase: 'store', ...work('soak', 'hands', 5, { evening: true, hint: 'Lid on' }) }, { text: 'Boil it', phase: 'cook_now', ...work('boil', 'free', 10) },
    { text: 'Cut', phase: 'cook_now', ...work('cut', 'hands', 3) }, { text: 'Serve', phase: 'finish', ...work('serve', 'hands', 1) }] }, null);
  plan.change([0, 1].map((n) => ({ kind: 'meal', id: `p${n}`, data: { date: addDays(T, n), role: 'Breakfast', recipe_id: 'porridge' } })));
  const ahead = plan.ahead();
  assert.equal(ahead.takes.p0, 11, 'what runs at the same time counts once, the evening not at all');
  assert.deepEqual(ahead.evening.map((e) => [e.key, e.text, e.hint]), [['p1/soak', 'Soak 2 pc Egg', 'Lid on']]);
  assert.match(eveningCheck(plan.evening(T, true))!.body, /This evening, for tomorrow: Soak 2 pc Egg\./);
  assert.deepEqual([startAt('19:00', 14), startAt('00:05', 10), startAt(null, 14), startAt('19:00', undefined)], ['18:46', '23:55', null, null]);
  assert.deepEqual([howText('cook', 30, 14), howText('cook', 30), howText('nothing', null, 2)], ['14 min', '30 min', 'nothing to cook']);
});

test('food that an open suggestion would use is not asked about again', () => {
  const meal = (amount: number) => ({ recipe: { items: [{ ingredient_id: 'salmon', component_id: null, amount }] } });
  const salmon = { item: { ingredient_id: 'salmon', component_id: null }, use_by: '2026-03-05' };
  const change = (before: number, after: number, date = '2026-03-04', current = true) => [{ current, meals: [{ date, before: before ? meal(before) : null, after: after ? meal(after) : null }] }];
  assert.ok(asksAbout(change(0, 150), salmon));
  assert.ok(asksAbout(change(100, 150), salmon));
  assert.ok(!asksAbout(change(150, 0), salmon)); // then there is even more left
  assert.ok(!asksAbout(change(150, 150), salmon));
  assert.ok(!asksAbout(change(0, 150, '2026-03-06'), salmon)); // too late for it
  assert.ok(!asksAbout(change(0, 150, '2026-03-04', false), salmon)); // can no longer be accepted
  assert.ok(!asksAbout(change(0, 150), { ...salmon, item: { ingredient_id: 'trout', component_id: null } }));
});

test('breakfast, lunch and dinner change hands when meals change places', () => {
  const at = (...roles: string[]) => rolesInOrder(roles.map((r) => ({ role: r.replace('!', ''), eaten: r.endsWith('!') ? {} : null })));
  assert.deepEqual(at('Breakfast', 'Dinner', 'Snack', 'Lunch'), ['Breakfast', 'Lunch', 'Snack', 'Dinner']);
  assert.deepEqual(at('Coffee', 'Dinner', 'Smoothie'), ['Coffee', 'Dinner', 'Smoothie'], 'the rest keeps its name');
  assert.deepEqual(at('Lunch!', 'Dinner', 'Breakfast'), ['Lunch', 'Breakfast', 'Dinner'], 'so does what is eaten');
});

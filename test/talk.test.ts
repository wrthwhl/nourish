import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APIConnectionError, APIError } from '@anthropic-ai/sdk';
import type { Client } from '../server/ask.ts';
import type { App } from '../server/ask-context.ts';
import { open } from '../server/plan.ts';
import { Purse } from '../server/purse.ts';
import type { Sql } from '../server/tables.ts';
import { ROUNDS, Talk } from '../server/talk.ts';
import { toolList } from '../server/talk-tools.ts';
import { addDays, monday, today } from '../shared/plan.ts';
import { demo } from '../scripts/demo-data.ts';
import { reply } from '../scripts/made-up-claude.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

type Call = [name: string, input: object];
/** What the made-up Claude does next: say something, use tools, or fail. */
type Reply = string | Call[] | { status?: number } | { stop: string };
let sql: Sql;
let app: App;
let purse: Purse;
let talk: Talk;
let sent: any[];
let next: Reply[];
let said = 0;
/** Set in start: while Cloudflare loads the file, there is no date yet. */
let T = '';
const client = { beta: { messages: { create: async (p: any) => {
  sent.push(structuredClone(p));
  const r = next.shift() ?? 'Fine.';
  if (typeof r === 'object' && !Array.isArray(r) && !('stop' in r)) throw r.status ? APIError.generate(r.status, undefined, 'no', new Headers()) : new APIConnectionError({});
  const content = typeof r === 'string' ? [{ type: 'text', text: r }] : Array.isArray(r) ? [{ type: 'thinking', thinking: '', signature: `s${sent.length}` }, ...r.map(([name, input], i) => ({ type: 'tool_use', id: `t${sent.length}_${i}`, name, input }))] : [];
  return { model: p.model, stop_reason: typeof r === 'string' ? 'end_turn' : Array.isArray(r) ? 'tool_use' : r.stop, content, usage: { input_tokens: 10_000, output_tokens: 200 } };
} } } } as unknown as Client;

function start(with_: Client | null = client) {
  T = today();
  [sent, next] = [[], []];
  sql = emptySql();
  app = open(sql);
  seed(app.store);
  app.store.saveIngredient({ id: 'quark', name: 'Magerquark', kcal: 70, protein_g: 12, fat_g: 0, carbs_g: 4 }, null);
  app.plan.change([
    { kind: 'meal', id: 'm', data: { date: T, role: 'Dinner', recipe_id: 'egg-lentils', note: 'Zetamin with it' } },
    { kind: 'meal', id: 'n', data: { date: addDays(T, 1), role: 'Dinner', recipe_id: 'egg-lentils' } },
    { kind: 'supplement', id: 'z', data: { name: 'Zetamin Forte', amount: 1, unit: 'pc', timing: 'free', from_date: T } },
    { kind: 'task', id: 'thaw', data: { date: T, title: 'Thaw the bread' } },
    { kind: 'task', id: 'pill', data: { date: T, title: 'Buy Zetamin' } },
    { kind: 'rules', data: { text: 'Zetamin first.\nLow GI.' } },
    // Counted the day before: in the late evening dinner would otherwise be from before the count.
    { kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 12, unit: 'pc', place: 'fridge', counted_at: `${addDays(T, -1)}T12:00:00.000Z` } },
    { kind: 'stock', id: 'q1', data: { ingredient_id: 'quark', amount: 500, unit: 'g', place: 'fridge', use_by: addDays(T, 3) } },
    { kind: 'stock', id: 'q2', data: { ingredient_id: 'quark', amount: 250, unit: 'g', place: 'fridge', use_by: addDays(T, 9) } },
    { kind: 'stock', id: 'lentils', data: { component_id: 'cooked-lentils', amount: 300, unit: 'g', place: 'fridge', use_by: addDays(T, 3) } },
  ]);
  purse = new Purse(sql, !!with_, async () => {});
  talk = new Talk(sql, app, with_, purse);
}
const send = (text: string, more = {}) => talk.say({ id: `message-${++said}`, said: text, ...more });
async function finish(t = talk) {
  while (t.next() !== null && t.next()! <= Date.now()) await t.run();
}
/** Says something, and Claude answers with these. */
async function tell(text: string, ...replies: Reply[]) {
  next = replies;
  send(text);
  await finish();
  return last();
}
const last = () => talk.view().turns.at(-1)!;
/** What Claude was told about its tools, in the last request. */
const results = () => sent.at(-1).messages.at(-1).content as { content: string; is_error?: boolean }[];
const left = (id: string) => app.plan.kitchen().foods.flatMap((f) => f.lots).find((l) => l.id === id)?.left;
const undo = () => app.plan.resolve(last().changes[0]!.id, 'undo');
const change = (id: string | null, more = {}) => ({ id, ...more });

test('food that was eaten is saved at once, comes off the pantry and can be undone', async () => {
  start();
  const t = await tell('I had 200 g of Magerquark', [['log_food', { foods: [{ food: 'quark', amount: 200 }] }]], 'Saved, 200 grams of Magerquark.');
  assert.deepEqual([t.state, t.answer, t.changes.map((c) => [c.text, c.status, c.current])], ['answered', 'Saved, 200 grams of Magerquark.', [['Ate 200 g Magerquark', 'accepted', true]]]);
  assert.equal(left('q1'), 300);
  assert.match(results()[0]!.content, /today\) now\. Planned and eaten so far: \d+ kcal/);
  undo();
  assert.deepEqual([left('q1'), last().changes[0]!.status, app.plan.kitchen().open.length], [500, 'undone', 0]);
});

test('food with a title: two coffees can be told apart', async () => {
  start();
  await tell('Coffee with 20 g of quark', [['log_food', { role: 'Coffee', title: 'Coffee with quark', foods: [{ food: 'quark', amount: 20 }] }]], 'Saved.');
  const m = app.plan.week(T).days.find((d) => d.date === T)!.meals.find((x) => x.role === 'Coffee')!;
  assert.equal(m.recipe.title, 'Coffee with quark');
});

test('thinking and tools go back unchanged, and everything before stays the same', async () => {
  start();
  await tell('200 g quark', [['read_recipe', { id: 'egg-lentils' }]], [['log_food', { foods: [{ food: 'quark', amount: 200 }] }]], 'Saved.');
  assert.equal(sent.length, 3);
  for (const i of [1, 2]) {
    assert.deepEqual(sent[i].messages.slice(0, sent[i - 1].messages.length), sent[i - 1].messages);
    assert.deepEqual([sent[i].system, sent[i].tools], [sent[0].system, sent[0].tools]);
  }
  assert.deepEqual(sent[1].messages[1].content.map((b: any) => b.type), ['thinking', 'tool_use']);
  assert.match(results()[0]!.content, /Saved/);
  // Done with it: nothing of the rounds is kept.
  assert.equal(sql.all('SELECT work FROM talk_turns')[0]!.work, null);
});

test('food without a weight per piece is not logged in pieces, and missing fibre is not mentioned', async () => {
  start();
  app.store.saveIngredient({ id: 'banana', name: 'Banana', kcal: 89, protein_g: 1.1, fat_g: 0.3, carbs_g: 23, values_state: 'raw' }, null);
  const t = await tell('a banana', [['log_food', { foods: [{ food: 'banana', amount: 1, unit: 'pc' }] }]], [['log_food', { foods: [{ food: 'banana', amount: 120 }] }]], 'Saved, as 120 g.');
  assert.match(sent.at(-2).messages.at(-1).content[0].content, /Nothing saved.*weighs of Banana/);
  assert.equal(sent.at(-2).messages.at(-1).content[0].is_error, true);
  assert.deepEqual(t.changes.map((c) => c.text), ['Ate 120 g Banana']);
  assert.doesNotMatch(results()[0]!.content, /Not counted/);
});

test('new food is saved without values and named as not counted', async () => {
  start();
  const t = await tell('a Biberli', [['log_food', { foods: [{ name: 'Biberli', amount: 1, unit: 'pc' }] }]], 'Saved, but not counted.');
  assert.match(results()[0]!.content, /Not counted.*Biberli/);
  assert.equal(t.changes[0]!.text, 'Ate 1 pc Biberli');
  assert.equal(app.store.getIngredient('biberli')!.kcal, null);
  const e = await tell('cake at a birthday, say 400 kcal', [['log_food', { estimate: { title: 'Cake', kcal: 400, protein_g: null, fat_g: null, carbs_g: null } }]], 'Saved.');
  assert.equal(e.changes[0]!.text, 'Ate Cake');
});

test('a planned meal: eaten with other amounts, corrected, skipped, open again', async () => {
  start();
  await tell('Had dinner, only one egg', [['mark_meal', { meal: 'm', status: 'eaten', amounts: [{ key: 'e', amount: 1 }] }]], 'Marked.');
  assert.deepEqual([app.plan.meal('m').eaten!.status, left('eggs')], ['eaten', 11]);
  await tell('No, it was three', [['mark_meal', { meal: 'm', status: 'eaten', amounts: [{ key: 'e', amount: 3 }] }]], 'Corrected.');
  assert.equal(left('eggs'), 9);
  await tell('Actually not eaten', [['mark_meal', { meal: 'm', status: 'open' }]], 'Open again.');
  assert.deepEqual([app.plan.meal('m').eaten, left('eggs')], [null, 12]);
  await tell('Skip it', [['mark_meal', { meal: 'm', status: 'skipped' }]], 'Skipped.');
  assert.equal(app.plan.meal('m').eaten!.status, 'skipped');
  await tell('Had tomorrow already', [['mark_meal', { meal: 'n', status: 'eaten' }]], 'It is still to come.');
  assert.ok(results()[0]!.is_error);
});

test('a clear change to one meal is saved, an idea of Claude is only suggested', async () => {
  start();
  const amount = () => app.plan.meal('m').recipe.items.find((i) => i.key === 'e')!.amount;
  await tell('Three eggs please', [['change_meals', { reason: 'Three eggs', asked: true, meals: [change('m', { amounts: [{ key: 'e', amount: 3 }] })] }]], 'Done.');
  assert.deepEqual([amount(), last().changes[0]!.status], [3, 'accepted']);
  undo();
  assert.equal(amount(), 2);
  const t = await tell('Is that enough?', [['change_meals', { reason: 'One more egg', asked: false, meals: [change('m', { amounts: [{ key: 'e', amount: 3 }] })] }]], 'I suggest one more egg.');
  assert.deepEqual([amount(), t.changes[0]!.status, t.changes[0]!.view!.meals[0]!.after!.recipe.items[0]!.amount], [2, 'open', 3]);
  // Said, not tapped.
  await tell('Yes', [['settle', { change: t.changes[0]!.id, what: 'accept' }]], 'Saved.');
  assert.equal(amount(), 3);
  assert.match(sent.at(-2).messages[0].content[1].text, /suggestion, not accepted yet: One more egg \[change/);
});

test('more than one meal is always a suggestion, also in two calls or two rounds', async () => {
  const two = [change('m', { amounts: [{ key: 'e', amount: 3 }] }), change('n', { amounts: [{ key: 'e', amount: 1 }] })];
  const call = (...meals: object[]): Call => ['change_meals', { reason: 'Eggs', asked: true, meals }];
  start();
  await tell('Swap the eggs', [call(...two)], 'Please accept it.');
  assert.deepEqual(last().changes.map((c) => c.status), ['open']);
  assert.match(results()[0]!.content, /more than one meal/);
  start();
  await tell('Swap the eggs', [call(two[0]!), call(two[1]!)], 'Please accept them.');
  // Other days, so each can be accepted on its own.
  assert.deepEqual(last().changes.map((c) => c.status), ['open', 'open']);
  start();
  await tell('Swap the eggs', [call(two[0]!)], [call(two[1]!)], 'Please accept the second.');
  assert.deepEqual(last().changes.map((c) => c.status), ['accepted', 'open']);
  // The same meal twice is still one.
  start();
  await tell('Three, no, one', [call(two[0]!)], [call(change('m', { amounts: [{ key: 'e', amount: 1 }] }))], 'Done.');
  assert.deepEqual(last().changes.map((c) => c.status), ['accepted', 'accepted']);
});

test('meals: new with a time, eating out, removed, and food that has to be bought', async () => {
  start();
  await tell('Dinner at a restaurant tomorrow at 7, about 800 kcal', [['change_meals', { reason: 'Out', asked: true, meals: [change('n', { recipe_id: 'none', title: 'Restaurant', time: '19:00', estimate: { kcal: 800, protein_g: null, fat_g: null, carbs_g: null } })] }]], 'Done.');
  const n = app.plan.meal('n');
  assert.deepEqual([n.recipe.title, n.estimate!.kcal, n.time!.time, n.recipe.items.length, n.note], ['Restaurant', 800, '19:00', 0, '']);
  await tell('Lunch tomorrow at noon: 600 g quark twice', [['change_meals', { reason: 'Lunch', asked: true, meals: [change(null, { date: addDays(T, 1), role: 'Lunch', time: '12:00', add: [{ key: 'q', food: 'quark', amount: 1200, unit: 'g', state: 'raw' }] })] }]], 'Done, some has to be bought.');
  assert.match(results()[0]!.content, /Not enough at home: Magerquark, 450 g short/);
  const lunch = app.plan.week(addDays(T, 1)).days.find((d) => d.date === addDays(T, 1))!.meals.find((m) => m.role === 'Lunch')!;
  assert.equal(lunch.time!.time, '12:00');
  // As its own idea it may not count on food that is not there.
  await tell('Something else?', [['change_meals', { reason: 'Quark', asked: false, meals: [change('m', { recipe_id: 'none', add: [{ key: 'q', food: 'quark', amount: 2000, unit: 'g', state: 'raw' }] })] }]], 'No.');
  assert.ok(results()[0]!.is_error);
  await tell('No dinner today', [['change_meals', { reason: 'No dinner', asked: true, meals: [change('m', { remove: true })] }]], 'Removed.');
  assert.throws(() => app.plan.meal('m'));
  undo();
  assert.equal(app.plan.meal('m').date, T);
});

test('a suggestion that takes a meal out is added up without it, for Claude and on the phone', async () => {
  start();
  const quark = { reason: 'Only quark', asked: false, meals: [change(null, { date: T, role: 'Dinner', add: [{ key: 'q', food: 'quark', amount: 100, unit: 'g', state: 'raw' }] }), change('m', { remove: true })] };
  const t = await tell('Something small', [['change_meals', quark]], 'Only quark?');
  assert.match(results()[0]!.content, /would be: [^\n]*\b70 kcal/);
  assert.equal(Math.round(t.changes[0]!.view!.days.find((d) => d.date === T)!.after.macros.totals.kcal), 70);
  // Taking one out and nothing else says what the day would be too.
  const u = await tell('Or nothing?', [['change_meals', { reason: 'Nothing', asked: false, meals: [change('m', { remove: true })] }]], 'Nothing?');
  assert.match(results()[0]!.content, /would be: /);
  assert.equal(u.changes[0]!.view!.days.find((d) => d.date === T)!.after.macros.totals.kcal, 0);
});

test('pantry: counts, several packs, levels, purchases, cooked food', async () => {
  start();
  await tell('Four eggs left', [['count_pantry', { counts: [{ food: 'egg', amount: 4, unit: 'pc' }] }]], 'Saved.');
  assert.deepEqual([left('eggs'), last().changes[0]!.text], [4, 'Counted: Egg 4 pc']);
  await tell('300 g quark', [['count_pantry', { counts: [{ food: 'quark', amount: 300 }] }]], [['count_pantry', { counts: [{ food: 'quark', pack: 1, amount: 50 }, { food: 'quark', pack: 2, amount: 250 }] }]], 'Saved.');
  assert.deepEqual([left('q1'), left('q2')], [50, 250]);
  await tell('Pepper is low', [['count_pantry', { counts: [{ food: 'pepper', level: 'low' }] }]], 'Saved.');
  const f = () => app.plan.kitchen().foods;
  assert.equal(f().find((x) => x.ingredient_id === 'pepper')!.lots[0]!.level, 'low');
  await tell('Bought 10 eggs', [['bought', { items: [{ food: 'egg', amount: 10, unit: 'pc', use_by: addDays(T, 20), best_before: true }] }]], 'Saved.');
  const eggs = f().find((x) => x.ingredient_id === 'egg')!.lots;
  assert.deepEqual([eggs.length, eggs.at(-1)!.best_before || eggs[0]!.best_before], [2, true]);
  undo();
  assert.equal(f().find((x) => x.ingredient_id === 'egg')!.lots.length, 1);
  await tell('Cooked 200 g lentils, 480 g now', [['weighed', { food: 'cooked-lentils', went_in: 200, cooked_g: 480 }]], 'Saved.');
  assert.ok(f().find((x) => x.component_id === 'cooked-lentils')!.lots.some((l) => l.cooked_left === 480));
});

test('shopping list, tasks, type of day and planning', async () => {
  start();
  await tell('Put oat milk and quark on the list', [['shopping_list', { add: [{ name: 'Oat milk' }, { food: 'quark', amount: 500 }] }]], 'Done.');
  const items = () => app.plan.kitchen().items.filter((i) => i.wanted);
  assert.deepEqual([items().length, last().changes[0]!.text], [2, 'On the shopping list: Oat milk, Magerquark']);
  await tell('Not the milk', [['shopping_list', { remove: [items().find((i) => i.name === 'Oat milk')!.id] }]], 'Done.');
  assert.equal(items().length, 1);
  await tell('Bread is thawing, remind me at 6 to bake', [['change_tasks', { reason: 'Done', asked: true, tasks: [{ id: 'thaw', status: 'done' }] }], ['change_tasks', { reason: 'Bake', asked: true, tasks: [{ title: 'Bake', time: '18:00' }] }]], 'Done.');
  assert.equal(app.plan.task('thaw').status, 'done');
  assert.ok(app.plan.week(T).days.find((d) => d.date === T)!.tasks.some((t) => t.title === 'Bake' && t.time === '18:00'));
  await tell('Today is a rest day', [['change_day', { date: T, type: 'rest' }]], 'Done.');
  assert.equal(app.plan.week(T).days.find((d) => d.date === T)!.type, 'rest');
  // Rules: only a suggestion, and lines Claude never saw stay.
  const t = await tell('No low GI any more, more protein', [['suggest_planning', { reason: 'New rule', rule: { old: 'Low GI.', text: 'High protein.' }, target: { day_type: 'rest', from_date: T, protein_min: 150 } }]], 'Please accept it.');
  assert.equal(app.plan.rules()!.text, 'Zetamin first.\nLow GI.');
  app.plan.resolve(t.changes[0]!.id, 'accept');
  assert.deepEqual([app.plan.rules()!.text, app.plan.planning().targets.find((x) => x.day_type === 'rest')!.protein_min], ['Zetamin first.\nHigh protein.', 150]);
});

test('undo by voice, only what belongs to this conversation, and no suggestion accepted unseen', async () => {
  start();
  await tell('200 g quark', [['log_food', { foods: [{ food: 'quark', amount: 200 }] }]], 'Saved.');
  const { id } = last().changes[0]!;
  await tell('Undo that', [['settle', { change: id, what: 'undo' }]], 'Undone.');
  assert.deepEqual([left('q1'), talk.view().turns[0]!.changes[0]!.status], [500, 'undone']);
  const other = app.plan.propose([{ kind: 'day', id: T, data: { type: 'gym' } }], 'By somebody else', true);
  await tell('Undo the other', [['settle', { change: other.id, what: 'undo' }]], 'I cannot.');
  assert.match(results()[0]!.content, /no change/);
  next = [[['change_meals', { reason: 'More', asked: false, meals: [change('m', { amounts: [{ key: 'e', amount: 3 }] })] }]]];
  send('Better?');
  await talk.run();
  const mine = last().changes[0]!.id;
  next = [[['settle', { change: mine, what: 'accept' }]], 'Please accept it.'];
  await finish();
  assert.deepEqual([last().changes[0]!.status, results()[0]!.is_error], ['open', true]);
});

test('a restart between two rounds loses nothing and saves nothing twice', async () => {
  start();
  next = [[['log_food', { foods: [{ food: 'quark', amount: 200 }] }]], 'Saved.'];
  send('200 g quark');
  await talk.run();
  assert.deepEqual([last().state, last().changes.length, left('q1')], ['waiting', 1, 300]);
  const again = new Talk(sql, app, client, purse);
  await Promise.all([finish(again), talk.run()]);
  assert.deepEqual([last().state, last().changes.length, left('q1'), sent.length], ['answered', 1, 300, 2]);
});

test('an unexpected error in a round takes back everything in it', async () => {
  start();
  const { plan } = app;
  const real = plan.proposeBought.bind(plan);
  plan.proposeBought = () => { throw new TypeError('bug'); };
  const log = console.error;
  console.error = () => {};
  const t = await tell('200 g quark, and bought eggs', [['log_food', { foods: [{ food: 'quark', amount: 200 }] }], ['bought', { items: [{ food: 'egg', amount: 6, unit: 'pc' }] }]], 'Saved.');
  console.error = log;
  plan.proposeBought = real;
  assert.deepEqual([t.state, t.changes, left('q1')], ['failed', [], 500]);
  // What only Claude got wrong is told to Claude, and the rest is saved.
  const u = await tell('200 g quark and tofu', [['log_food', { foods: [{ food: 'quark', amount: 200 }] }], ['log_food', { foods: [{ food: 'quark', amount: 10 }, { food: 'tofu', amount: 100 }] }]], 'Tofu?');
  assert.deepEqual([u.changes.length, left('q1'), results().map((r) => !!r.is_error)], [1, 300, [false, true]]);
});

test('sent twice is one message, and one at a time', async () => {
  start();
  const message = { id: 'same-message', said: 'Hello' };
  talk.say(message);
  talk.say(message);
  assert.throws(() => send('Another'), /still thinking/);
  assert.throws(() => talk.close(), /still thinking/);
  await finish();
  talk.say(message);
  assert.deepEqual([talk.view().turns.length, sent.length, talk.next()], [1, 1, null]);
});

test('an answer that got lost: what was saved before stays, and it is not asked again', async () => {
  start();
  next = [[['log_food', { foods: [{ food: 'quark', amount: 200 }] }]]];
  send('200 g quark');
  await talk.run();
  const never = new Talk(sql, app, { beta: { messages: { create: () => new Promise(() => {}) } } } as unknown as Client, purse);
  void never.run();
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(last().state, 'asking');
  assert.ok(talk.next()! > Date.now() + 2 * 60_000);
  sql.all("UPDATE talk_turns SET asked_at = '2026-01-01T00:00:00.000Z'");
  await talk.run();
  assert.deepEqual([last().state, last().problem, last().changes[0]!.status, sent.length], ['failed', 'Claude could not finish, but this was done. Check it before you say it again', 'accepted', 1]);
  assert.ok(purse.overview().used_usd > 0.1);
});

test('supplements are never sent, not in a message, the open page or what a tool returns', async () => {
  start();
  assert.throws(() => send('Took my zetamin'), /never sent/);
  await tell('Move it', { stop: 'refusal' });
  for (const path of ['/meal/m', '/meal/m/cook', '/supplement/z', '/supplements', `/day/${T}`, '/shopping', '/stock']) {
    send('What now?', { screen: { path, step: 'Take the Zetamin' } });
    await finish();
  }
  await tell('And this week?', [['read_days', { from: addDays(T, -2), to: addDays(T, 5) }], ['change_tasks', { reason: 'x', asked: true, tasks: [{ id: 'pill', status: 'done' }] }]], 'That is it.');
  await tell('Good', 'Yes.');
  assert.equal(last().state, 'answered');
  assert.equal(talk.view().turns.at(-2)!.changes[0]!.text, 'Done: Buy Zetamin');
  const words = JSON.stringify(sent.map((s) => s.messages));
  assert.ok(!/zetamin/i.test(words), words.slice(Math.max(0, words.search(/zetamin/i) - 200)).slice(0, 400));
  assert.ok(sent.length >= 9);
});

test('Claude knows the open page, also when it is gone', async () => {
  start();
  const seen = async (path: string, step = '') => {
    send('This?', { screen: { path, step } });
    await finish();
    return sent.at(-1).messages[0].content[0].text as string;
  };
  assert.match(await seen('/meal/n/cook', 'Fry {e}.'), /has open: Dinner \[meal n\][\s\S]*is cooking this meal right now and is at this step: "Fry \{e\}\."/);
  assert.match(await seen('/r/egg-lentils'), /recipe open\nRecipe "Eggs on lentils"/);
  assert.match(await seen('/food/quark'), /food open: Magerquark \[quark\]/);
  assert.match(await seen('/food/c/cooked-lentils'), /food open: Cooked lentils \[cooked-lentils\]/);
  assert.match(await seen('/ingredients/egg'), /food open: Egg \[egg\]/);
  const far = addDays(T, 20);
  app.plan.change([{ kind: 'meal', id: 'far', data: { date: far, role: 'Lunch', recipe_id: 'egg-lentils' } }]);
  assert.match(await seen(`/day/${far}`), /\[meal far\]/);
  for (const path of ['/meal/none', '/r/none', '/food/none', '/ingredients/none']) assert.match(await seen(path), /no longer exists/, path);
  const text = await seen('/stock');
  assert.match(text, /Magerquark \[quark\]: pack 1: 500 g.* \| pack 2: 250 g/);
  assert.match(text, /\[task thaw\] "Thaw the bread"/);
  assert.match(text, /not at home\n.*Black pepper \[pepper\]: (kcal|values unknown)/s);
});

test('the limit is reached in the middle: what is saved stays', async () => {
  start();
  next = [[['log_food', { foods: [{ food: 'quark', amount: 200 }] }]], 'Saved.'];
  send('200 g quark');
  await talk.run();
  purse.saveSettings({ limit_usd: 0.01 });
  await finish();
  assert.deepEqual([last().problem, last().changes[0]!.status, sent.length], ['Claude could not finish, but this was done. The limit for this month is reached', 'accepted', 1]);
  assert.throws(() => send('More'), /limit/);
  purse.saveSettings({ limit_usd: 20, active: false });
  assert.throws(() => send('More'), /turned off/);
  assert.equal(talk.view().ready, false);
  start(null);
  assert.throws(() => send('Hello'), /not set up/);
});

test('the plan changed meanwhile: Claude sees the new one and can try again', async () => {
  start();
  const call: Reply = [['change_meals', { reason: 'Three eggs', asked: true, meals: [change('m', { amounts: [{ key: 'e', amount: 3 }] })] }]];
  next = [[['read_recipe', { id: 'egg-lentils' }]], call, call, 'Done.'];
  send('Three eggs');
  await talk.run();
  app.plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { changes: [{ key: 'l', amount: 40 }] } }]);
  await talk.run();
  await talk.run();
  const told = JSON.stringify(sent.at(-1).messages.at(-1));
  assert.match(told, /changed meanwhile[\s\S]*40 g/);
  await finish();
  const { items } = app.plan.meal('m').recipe;
  assert.deepEqual([items.map((i) => i.amount), last().state], [[3, 40], 'answered']);
});

test('at the last round Claude has to answer', async () => {
  start();
  const look: Reply = [['read_recipe', { id: 'egg-lentils' }]];
  await tell('Hm', look, look, look, look, 'That is all.');
  assert.deepEqual([last().answer, sent.length], ['That is all.', ROUNDS]);
  assert.deepEqual(sent.map((s) => s.tool_choice.type), ['auto', 'auto', 'auto', 'auto', 'none']);
});

test('when Claude cannot answer, the reason is plain', async () => {
  start();
  const log = console.error;
  console.error = () => {};
  for (const [reply, problem] of [[{ status: 401 }, /key/], [{ status: 400 }, /credits/], [{}, /cannot be reached/], [{ stop: 'refusal' }, /declined/], [{ stop: 'max_tokens' }, /not complete/]] as [Reply, RegExp][]) assert.match((await tell('Hello', reply)).problem!, problem);
  assert.equal((await tell('Hello', { status: 529 }, { status: 529 }, 'Hi.')).answer, 'Hi.');
  console.error = log;
  await tell('What?', [['nonsense', {}], ['log_food', { foods: [{ amount: -1 }] }], ['read_days', { from: T, to: addDays(T, 40) }]], 'Sorry.');
  assert.ok(results().every((r) => r.is_error));
});

test('a conversation goes on for half an hour, or until "New"', async () => {
  start();
  await tell('I had 200 g quark', [['log_food', { foods: [{ food: 'quark', amount: 200 }] }]], 'Saved.');
  await tell('Thanks', 'You are welcome.');
  assert.equal(talk.view().turns.length, 2);
  assert.match(sent.at(-1).messages[0].content[1].text, /User: I had 200 g quark\nYou: Saved\.\n\(saved: Ate 200 g Magerquark \[change [\w-]+\]\)[\s\S]*says now \(typed\)\nThanks/);
  sql.all("UPDATE talk_turns SET updated_at = '2026-01-01T00:00:00.000Z'");
  assert.deepEqual([talk.view().over, talk.view().turns.length], [true, 2]);
  await tell('Hello again', 'Hello.');
  assert.equal(talk.view().turns.length, 1);
  assert.doesNotMatch(sent.at(-1).messages[0].content[1].text, /so far/);
  talk.close();
  assert.deepEqual([talk.view().over, talk.view().turns], [true, []]);
  sql.all("UPDATE talk_turns SET created_at = '2026-01-01T00:00:00.000Z'");
  sql.all("UPDATE talks SET created_at = '2026-01-01T00:00:00.000Z'");
  await tell('New one', 'Yes.');
  assert.equal(sql.all('SELECT id FROM talk_turns').length, 1);
  assert.equal(sql.all('SELECT id FROM talks').length, 1);
});

test('a new suggestion replaces the one before', async () => {
  start();
  const idea = (n: number): Reply => [['change_meals', { reason: `${n} eggs`, asked: false, meals: [change('m', { amounts: [{ key: 'e', amount: n }] })] }]];
  await tell('More?', idea(3), 'Three.');
  await tell('Even more?', idea(4), 'Four.');
  assert.deepEqual(talk.view().turns.map((t) => t.changes[0]!.status), ['replaced', 'open']);
  assert.equal(app.plan.suggestions().length, 1);
  // Also in a new conversation, and Claude sees what is still open.
  talk.close();
  await tell('Fewer?', idea(1), 'One.');
  assert.match(sent.at(-2).messages[0].content[0].text, /# Open suggestions, not accepted yet\n- "4 eggs"/);
  assert.match(results()[0]!.content, /It replaced the open suggestion|Shown to the user/);
  assert.deepEqual(app.plan.suggestions().map((c) => c.reason), ['1 eggs']);
});

test('several ideas for one day become one suggestion that adds up with all of it', async () => {
  const extra: Call = ['change_meals', { reason: 'A snack tonight.', asked: false, meals: [change(null, { date: T, role: 'Snack', add: [{ key: 'q', food: 'quark', amount: 100, unit: 'g', state: 'raw' }] })] }];
  const less: Call = ['change_meals', { reason: 'One egg less.', asked: false, meals: [change('m', { amounts: [{ key: 'e', amount: 1 }] })] }];
  const task: Call = ['change_tasks', { reason: 'Boil them early.', asked: false, tasks: [{ title: 'Boil the eggs', date: T }] }];
  const only = () => { const all = app.plan.suggestions(); assert.equal(all.length, 1); return all[0]!; };
  // At the same time: nothing gets lost.
  start();
  await tell('A snack tonight?', [extra, less], 'Like this.');
  assert.deepEqual([last().changes.length, only().meals.length, only().reason], [1, 2, 'A snack tonight. One egg less.']);
  const { before, after } = only().days[0]!;
  assert.equal(after.meals.length, before.meals.length + 1);
  // Claude is told the total with both.
  assert.match(results()[1]!.content, new RegExp(`would be: .*${Math.round(after.macros.totals.kcal)} kcal`));
  // One after the other: a new idea for the meals replaces the old one, and Claude hears of it. Tasks go with meals.
  start();
  await tell('A snack tonight?', [extra], [less], [task], 'Like this.');
  assert.deepEqual([last().changes.length, only().meals.length, only().other.length], [1, 1, 1]);
  assert.match(sent.at(-2).messages.at(-1).content[0].content, /It replaced the open suggestion "A snack tonight."/);
  app.plan.resolve(only().id, 'accept');
  assert.equal(app.plan.meal('m').recipe.items.find((i) => i.key === 'e')!.amount, 1);
  assert.equal(app.plan.week(T).days.find((d) => d.date === T)!.tasks.filter((t) => t.title === 'Boil the eggs').length, 1);
});

test('every tool can be described to Claude', () => {
  const tools = toolList();
  assert.ok(tools.length >= 12);
  for (const t of tools) assert.equal((t.input_schema as { type: string }).type, 'object', t.name);
  // Said to Claude in full with every message.
  assert.ok(JSON.stringify(tools).length < 24_000, `${JSON.stringify(tools).length} letters`);
});

test('the app works out the amounts of a dish Claude chose, with what is at home', async () => {
  start();
  const D = addDays(T, 1);
  const aim = (kcal_min: number, kcal_max: number) => app.plan.change([{ kind: 'target', id: `rest/${T}`, base_version: app.plan.targets()[0]?.version ?? null, data: { kcal_min, kcal_max } }]);
  app.plan.change([{ kind: 'day', id: D, data: { type: 'rest' } }]);
  const quark = (more = {}): Call[] => [['change_meals', { reason: 'Quark', asked: false, meals: [change(null, { date: D, role: 'Snack', add: [{ key: 'q', food: 'quark', amount: 300, unit: 'g', state: 'as_sold' }] })], ...more }]];
  aim(575, 620); // dinner is 330, the quark 210
  const after = (t: Awaited<ReturnType<typeof tell>>) => app.plan.suggestion(t.changes[0]!.id)!.days[0]!.after.macros.totals.kcal;
  assert.equal(after(await tell('A snack for tomorrow?', quark(), 'Quark.')), 575);
  assert.equal(after(await tell('Exactly 300 g of it', quark({ amounts_said: ['quark'], fits_not: true }), 'Quark.')), 540);
  app.plan.change([{ kind: 'stock', id: 'q1', base_version: 1, data: { amount: 60 } }]);
  next.push(quark(), 'Nothing fits.');
  send('Something else?');
  await finish();
  assert.match(JSON.stringify(sent.at(-1).messages.at(-1)), /Nothing is suggested yet.*35 kcal under/);
});

test('Claude plans the empty days of a later week: it sees them, and each is a suggestion with its kind of day', async () => {
  start();
  const first = addDays(monday(T), 14);
  next = [
    [0, 1].map((n): [string, object] => ['change_meals', { reason: `Day ${n}`, asked: false, fits_not: true, kinds: [{ date: addDays(first, n), type: n ? 'rest' : 'gym' }], meals: [{ date: addDays(first, n), role: 'Lunch', recipe_id: 'egg-lentils' }, { date: addDays(first, n), role: 'Dinner', recipe_id: 'egg-lentils' }] }]),
    'Here they are.',
  ];
  send('Plan the empty days', { screen: { path: `/plan/${first}` } });
  await finish();
  for (let n = 0; n < 7; n++) assert.match(sent[0].messages.at(-1).content[0].text, new RegExp(`${addDays(first, n)}, type of day not chosen`));
  const { changes } = last();
  assert.deepEqual(changes.map((c) => c.status), ['open', 'open']);
  const day = () => app.plan.week(first).days[0]!;
  assert.deepEqual([day().type, day().meals.length], [null, 0]);
  app.plan.resolve(changes[0]!.id, 'accept');
  assert.deepEqual([day().type, day().meals.length], ['gym', 2]);
  // The kind of a day that is not empty stays with the user.
  const t = await tell('And again', [['change_meals', { reason: 'x', asked: false, fits_not: true, kinds: [{ date: first, type: 'rest' }], meals: [{ date: first, role: 'Snack', recipe_id: 'egg-lentils' }] }]], 'No.');
  assert.deepEqual([t.changes.length, day().type], [0, 'gym']);
});

test('the made-up Claude of the demo plans every empty day of next week', async () => {
  // Cloudflare's engine has only one storage.
  const mine = emptySql();
  const kitchen = open(mine);
  demo(kitchen.store, kitchen.plan);
  const results: any[] = [];
  const made = { beta: { messages: { create: async (p: any) => { results.push(...p.messages.at(-1).content.filter((b: any) => b.is_error)); return reply(p); } } } } as unknown as Client;
  const t = new Talk(mine, kitchen, made, new Purse(mine, true, async () => {}));
  const first = addDays(monday(today()), 7);
  const empty = kitchen.plan.week(first).days.filter((d) => !d.meals.length).map((d) => d.date);
  t.say({ id: 'plan-it-all', said: 'Plan the empty days: all of them.', screen: { path: `/plan/${first}` } });
  await finish(t);
  assert.deepEqual(results, []);
  const open_ = t.view().turns.at(-1)!.changes.filter((c) => c.status === 'open').flatMap((c) => c.view!.dates);
  for (const d of empty) assert.ok(open_.includes(d), d);
});

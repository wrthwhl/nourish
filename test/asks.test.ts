import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APIConnectionError, APIError } from '@anthropic-ai/sdk';
import { half } from '../scripts/pretend-claude.ts';
import { costOf, type Answer, type Client } from '../server/ask.ts';
import { Asks, type AskView } from '../server/asks.ts';
import { MODEL, Purse } from '../server/purse.ts';
import type { App } from '../server/ask-context.ts';
import { open } from '../server/plan.ts';
import type { Sql } from '../server/tables.ts';
import { addDays, sameStep, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let sql: Sql;
let app: App;
let asks: Asks;
let purse: Purse;
let sent: any[];
let waited: number[];
/** What the made-up Claude does next: an answer, an error, or half of everything. */
let next: (Answer | { status?: number })[];
const T = today();
const USAGE = { input_tokens: 10_000, output_tokens: 500 };
const COST = costOf(MODEL, USAGE);
const client = { beta: { messages: { create: async (p: any) => {
  sent.push(structuredClone(p));
  const r = next.shift() ?? half(p.messages[0].content[0].text);
  if (!('meals' in r)) throw r.status ? APIError.generate(r.status, undefined, 'no', new Headers()) : new APIConnectionError({});
  return { model: p.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }], usage: USAGE };
} } } } as unknown as Client;

function start(with_: Client | null = client) {
  [sent, waited, next] = [[], [], []];
  sql = emptySql();
  app = open(sql);
  seed(app.store);
  app.plan.change([
    { kind: 'meal', id: 'm', data: { date: addDays(T, 1), role: 'Dinner', recipe_id: 'egg-lentils' } },
    { kind: 'supplement', id: 'z', data: { name: 'Zetamin Forte', amount: 1, unit: 'pc', timing: 'free', from_date: T } },
    { kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 6, unit: 'pc', place: 'fridge' } },
    { kind: 'stock', id: 'lentils', data: { ingredient_id: 'lentils', amount: 500, unit: 'g', place: 'cupboard' } },
  ]);
  purse = new Purse(sql, !!with_, async (ms) => void waited.push(ms));
  asks = new Asks(sql, app, with_, purse);
}
const put = (question = 'Smaller', more = {}) => asks.add({ meal_id: 'm', question, ...more });
const last = (v: AskView = asks.view('m')) => v.turns.at(-1)!;
const amount = (key: string) => app.plan.meal('m').recipe.items.find((i) => i.key === key)!.amount;

test('a question is kept, asked later, and the answer is only a suggestion', async () => {
  start();
  assert.deepEqual(asks.view('m'), { ready: true, full: false, turns: [], may_reply: true, change: null });
  put();
  assert.equal(last().state, 'waiting');
  assert.equal(sent.length, 0);
  assert.ok(asks.next(5) === 5);
  assert.throws(() => put(), /still thinking/);
  await asks.run();
  const v = asks.view('m');
  assert.deepEqual([last(v).state, v.change!.current, v.change!.reason], ['answered', true, last(v).text]);
  assert.equal(amount('l'), 60);
  assert.equal(v.change!.meals[0]!.after!.recipe.steps.at(-1)!.text, 'Put {e#} of egg on the lentils. Serve it on a small plate.');
  assert.equal(asks.next(), null);
  assert.equal(purse.overview().used_usd.toFixed(6), COST.toFixed(6));
  app.plan.resolve(v.change!.id, 'accept');
  const m = app.plan.meal('m');
  assert.deepEqual([amount('l'), m.own_steps, m.recipe.steps.length], [30, 'used', 3]);
  // What the recipe says is still the same, and the step kept what belongs to it.
  assert.equal(app.store.getRecipe('egg-lentils')!.steps[2]!.text, 'Put {e#} of egg on the lentils.');
  assert.deepEqual(m.recipe.steps[0]!.components, ['cooked-lentils']);
  assert.deepEqual(asks.view('m').turns, []);
  app.plan.resolve(v.change!.id, 'undo');
  assert.deepEqual([amount('l'), app.plan.meal('m').own_steps], [60, null]);
});

test('waking up twice asks only once', async () => {
  start();
  put();
  await Promise.all([asks.run(), asks.run()]);
  const again = new Asks(sql, app, client, purse);
  await again.run();
  assert.equal(sent.length, 1);
});

test('an answer that got lost is not asked again, and counts with the most it can cost', async () => {
  start();
  const never = new Asks(sql, app, { beta: { messages: { create: () => new Promise(() => {}) } } } as unknown as Client, purse);
  put();
  void never.run();
  await new Promise((ok) => setTimeout(ok, 5));
  assert.equal(last().state, 'asking');
  assert.ok(asks.next()! > Date.now() + 4 * 60_000);
  await asks.run();
  assert.equal(last().state, 'asking');
  sql.all("UPDATE asks SET asked_at = '2026-01-01T00:00:00.000Z'");
  await asks.run();
  assert.deepEqual([last().state, last().problem, sent.length], ['failed', 'The answer got lost. Ask again', 0]);
  assert.ok(purse.overview().used_usd > 0.1);
});

test('busy: tried again, and what was not paid does not count', async () => {
  start();
  next = [{ status: 529 }, { status: 429 }];
  put();
  await asks.run();
  assert.deepEqual([last().state, sent.length, waited], ['answered', 3, [2000, 6000]]);
  for (const [error, problem] of [[{ status: 401 }, /key/], [{ status: 400 }, /credits/], [{ status: 529 }, /busy/]] as const) {
    start();
    next = [error, error, error];
    put();
    await asks.run();
    assert.match(last().problem!, problem);
    assert.equal(purse.overview().used_usd, 0);
  }
  // No answer at all: maybe it was paid.
  start();
  next = [{}];
  put();
  await asks.run();
  assert.match(last().problem!, /cannot be reached/);
  assert.equal(sent.length, 1);
  assert.ok(purse.overview().used_usd > 0.1);
});

test('the monthly limit, the switch and a missing key', async () => {
  start();
  purse.saveSettings({ limit_usd: 0.1 });
  assert.equal(asks.view('m').full, true);
  assert.throws(() => put(), /limit/);
  purse.saveSettings({ limit_usd: 20 });
  put();
  purse.saveSettings({ limit_usd: 0.01 });
  await asks.run();
  assert.deepEqual([last().state, sent.length, purse.overview().used_usd], ['failed', 0, 0]);
  purse.saveSettings({ limit_usd: 20, active: false });
  assert.throws(() => put(), /turned off/);
  assert.equal(asks.view('m').ready, false);
  assert.throws(() => purse.saveSettings({ limit_usd: 1000 }));
  start(null);
  assert.deepEqual([asks.view('m').ready, purse.overview().key], [false, false]);
  assert.throws(() => put(), /not set up/);
});

test('supplements are never sent, not even in a question', () => {
  start();
  assert.throws(() => put('Can I take zetamin with this?'), /never sent/);
  assert.throws(() => put('Is this good with my medicine?'), /never sent/);
  assert.equal(asks.view('m').turns.length, 0);
});

test('writing back: Claude knows what was said, and the older suggestion is gone', async () => {
  start();
  put('Smaller', { at_step: 'Fry {e}.' });
  await asks.run();
  assert.match(sent[0].messages[0].content[1].text, /at this step: "Fry \{e\}\."/);
  const first = asks.view('m');
  put('No, keep the egg', { thread: first.turns[0]!.id });
  assert.equal(app.plan.suggestion(first.change!.id), null);
  next = [{ text: 'Then only fewer lentils.', meals: [{ id: 'm', date: null, role: null, title: null, recipe_id: null, amounts: [{ key: 'l', amount: 40 }], add: [], steps: null }] }];
  await asks.run();
  assert.match(sent[1].messages[0].content[1].text, /Earlier the user asked: Smaller[\s\S]*has not accepted[\s\S]*Now the user writes: No, keep the egg/);
  const v = asks.view('m');
  assert.deepEqual([v.turns.length, v.change!.meals[0]!.after!.own_steps], [2, null]);
  for (let i = 0; i < 4; i++) {
    put('Again', { thread: v.turns[0]!.id });
    await asks.run();
  }
  assert.equal(asks.view('m').may_reply, false);
  assert.throws(() => put('Again', { thread: v.turns[0]!.id }), /enough/);
  asks.close(last().id);
  assert.deepEqual([asks.view('m').turns.length, asks.view('m').change], [0, null]);
  assert.throws(() => put('Again', { thread: v.turns[0]!.id }), /over/);
});

test('the plan changed while Claude was thinking', async () => {
  start();
  const slow = new Asks(sql, app, { beta: { messages: { create: async (p: any) => {
    app.plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { note: 'new' } }]);
    return (client.beta.messages.create as any)(p);
  } } } } as unknown as Client, purse);
  put();
  await slow.run();
  assert.deepEqual([last().problem, sent.length], ['The plan was changed meanwhile. Ask again', 1]);
  // Changed after the answer: it can only be closed.
  put();
  await asks.run();
  app.plan.change([{ kind: 'meal', id: 'm', base_version: 2, data: { note: 'newer' } }]);
  assert.equal(asks.view('m').change!.current, false);
  assert.throws(() => app.plan.resolve(asks.view('m').change!.id, 'accept'));
});

test('eaten meals cannot be asked about, and old questions are forgotten', async () => {
  start();
  put();
  await asks.run();
  sql.all("UPDATE asks SET created_at = '2026-01-01T00:00:00.000Z'");
  await asks.run();
  assert.equal(sql.all('SELECT * FROM asks').length, 0);
  assert.ok(purse.overview().used_usd > 0);
  app.plan.change([{ kind: 'eaten', id: 'm', data: { status: 'skipped', at: new Date().toISOString() } }]);
  assert.throws(() => put(), /already skipped/);
});

test('own steps count while they fit, and go with the recipe', () => {
  start();
  const { plan } = app;
  const change = (data: object) => plan.change([{ kind: 'meal', id: 'm', base_version: plan.meal('m').version, data }]);
  const steps = [{ title: 'Pan', text: 'Fry {added_p} with {l}.', phase: 'cook_now' as const }];
  change({ items: [{ key: 'p', ingredient_id: 'pepper', amount: 1, unit: 'g' }], steps });
  assert.deepEqual([plan.meal('m').own_steps, plan.meal('m').recipe.steps.length], ['used', 1]);
  const day = plan.week(addDays(T, 1)).days.find((d) => d.date === addDays(T, 1))!;
  assert.deepEqual([day.meals[0]!.own_steps, day.meals[0]!.can_cook], ['used', true]);
  // Left out is not gone: cook mode skips it.
  change({ changes: [{ key: 'l', amount: 0 }] });
  assert.equal(plan.meal('m').own_steps, 'used');
  change({ items: [] });
  assert.deepEqual([plan.meal('m').own_steps, plan.meal('m').recipe.steps.length], ['unfit', 3]);
  assert.equal(plan.export().meals[0]!.steps.length, 1);
  change({ steps: null });
  assert.equal(plan.meal('m').own_steps, null);
  change({ steps: [{ text: 'Fry {e}.', phase: 'cook_now' }] });
  change({ recipe_id: 'cooked-lentils', changes: [] });
  assert.deepEqual([plan.meal('m').own_steps, plan.meal('m').recipe.steps.length], [null, 2]);
});

test('cooking goes on at the same step, or at the first new one', () => {
  const s = (...texts: string[]) => texts.map((text) => ({ text }));
  assert.equal(sameStep(s('a', 'b', 'c'), s('a', 'x', 'b'), 1), 2);
  assert.equal(sameStep(s('a', 'b', 'c'), s('a', 'x', 'c'), 1), 1);
  assert.equal(sameStep([], s('x'), 0), 0);
});

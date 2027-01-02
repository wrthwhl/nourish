import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APIConnectionError, APIError } from '@anthropic-ai/sdk';
import type { Answer, Client } from '../server/ask.ts';
import type { App } from '../server/ask-context.ts';
import { MOST, Notices } from '../server/notices.ts';
import { open } from '../server/plan.ts';
import { Purse } from '../server/purse.ts';
import { Reminders } from '../server/reminders.ts';
import type { Sql } from '../server/tables.ts';
import { Talk } from '../server/talk.ts';
import { addDays, today } from '../shared/plan.ts';
import { findProblems, problemText } from '../shared/problems.ts';
import { swissTime } from '../shared/reminders.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let sql: Sql;
let app: App;
let purse: Purse;
let notices: Notices;
let sent: any[];
let next: (Answer | { status?: number })[];
let T = '';
const NOTHING: Answer = { text: '', meals: [] };
const client = { beta: { messages: { create: async (p: any) => {
  sent.push(structuredClone(p));
  const r = next.shift() ?? NOTHING;
  if (!('meals' in r)) throw r.status ? APIError.generate(r.status, undefined, 'no', new Headers()) : new APIConnectionError({});
  return { model: p.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }], usage: { input_tokens: 10_000, output_tokens: 200 } };
} } } } as unknown as Client;

/** Today has a snack and a dinner of 450 kcal in all, the most is 500. */
async function start(with_: Client | null = client) {
  T = today();
  [sent, next] = [[], []];
  sql = emptySql();
  app = open(sql);
  seed(app.store);
  app.store.saveIngredient({ id: 'quark', name: 'Magerquark', kcal: 60, protein_g: 12, fat_g: 0, carbs_g: 4 }, null);
  app.plan.change([
    { kind: 'target', id: `rest/${addDays(T, -9)}`, data: { kcal_max: 500 } },
    { kind: 'day', id: T, data: { type: 'rest' } },
    { kind: 'meal', id: 'd', data: { date: T, role: 'Dinner', recipe_id: 'egg-lentils', note: 'Zetamin with it' } },
    { kind: 'meal', id: 'q', data: { date: T, role: 'Dessert', items: [{ key: 'q', ingredient_id: 'quark', amount: 200, unit: 'g' }] } },
    { kind: 'meal', id: 'n', data: { date: addDays(T, 1), role: 'Dinner', recipe_id: 'egg-lentils' } },
    { kind: 'supplement', id: 'z', data: { name: 'Zetamin Forte', amount: 1, unit: 'pc', timing: 'free', from_date: T } },
    { kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 4, unit: 'pc', place: 'fridge' } },
    { kind: 'stock', id: 'quark', data: { ingredient_id: 'quark', amount: 900, unit: 'g', place: 'fridge', use_by: addDays(T, 9) } },
    { kind: 'stock', id: 'box', data: { component_id: 'cooked-lentils', amount: 120, unit: 'g', place: 'fridge', use_by: addDays(T, 1) } },
  ]);
  purse = new Purse(sql, !!with_, async () => {});
  notices = new Notices(sql, app, with_, purse);
  await notices.run();
}
const due = () => sql.all('SELECT due_at, after FROM notice_state')[0] as { due_at: string | null; after: string | null } | undefined;
const wait = () => (Date.parse(due()!.due_at!) - Date.now()) / 60_000;
/** The time after a change has passed: look, and ask if there is something. */
async function later(n = notices) {
  sql.all("UPDATE notice_state SET due_at = '2026-01-01T00:00:00.000Z' WHERE due_at IS NOT NULL");
  await n.run();
  await n.run();
}
const states = () => sql.all('SELECT state FROM notices ORDER BY created_at, rowid').map((r) => r.state);
const snack = (amount: number) => app.plan.logged({ role: 'Snack', foods: [{ ingredient_id: 'quark', amount }] });
const eaten = (id: string, status: 'eaten' | 'skipped') => app.plan.change([{ kind: 'eaten', id, data: { status } }]);
const question = () => sent.at(-1).messages[0].content[1].text as string;
const less = (text = 'Less quark tonight.'): Answer => ({ text, meals: [{ id: 'q', date: null, role: null, title: null, recipe_id: null, amounts: [{ key: 'added_q', amount: 50 }], add: [], steps: null }] });

test('too much protein is a problem like the rest, also while the calories fit', async () => {
  await start();
  app.plan.change([{ kind: 'target', id: `rest/${addDays(T, -9)}`, base_version: 1, data: { kcal_max: 500, protein_max: 1 } }]);
  const over = () => findProblems(app.plan.week(T).days.filter((d) => d.date === T), app.plan.kitchen(), T).filter((p) => p.kind === 'target').map((p) => p.id.split('/')[1]);
  assert.deepEqual(over(), ['protein_g']);
  snack(200);
  assert.deepEqual(over().sort(), ['kcal', 'protein_g']);
});

test('unplanned food that breaks the day leads to one card, and accepting it closes it', async () => {
  await start();
  assert.deepEqual([due()!.due_at, notices.next(), notices.view(), sent.length], [null, null, null, 0]);
  snack(200);
  assert.ok(wait() > 0.9 && wait() <= 1);
  assert.equal(sent.length, 0);
  next = [less()];
  await later();
  assert.match(question(), /- Today: 570 kcal, 70 over the target/);
  const v = notices.view()!;
  assert.deepEqual([v.why, v.text, v.change!.current, notices.next()], [['Today: 570 kcal, 70 over the target'], 'Less quark tonight.', true, null]);
  app.plan.resolve(v.change!.id, 'accept');
  assert.equal(notices.view(), null);
  // Claude's own change is taken in, not asked about.
  assert.equal(due()!.after, 'claude');
  await later();
  assert.equal(sent.length, 1);
});

test('nothing new, nothing asked', async () => {
  await start();
  snack(10);
  await later();
  eaten('q', 'eaten');
  assert.ok(wait() > 9.9);
  await later();
  app.plan.change([{ kind: 'task', data: { date: T, title: 'Thaw' } }]);
  assert.equal(due()!.due_at, null);
  assert.deepEqual([sent.length, states()], [0, []]);
});

test('several changes lead to one question, and unplanned food is not put off by them', async () => {
  await start();
  for (const amount of [900, 800, 700]) app.plan.change([{ kind: 'meal', id: 'q', base_version: app.plan.meal('q').version, data: { items: [{ key: 'q', ingredient_id: 'quark', amount, unit: 'g' }] } }]);
  assert.ok(wait() > 9.9);
  snack(1);
  assert.ok(wait() <= 1);
  app.plan.change([{ kind: 'day', id: T, base_version: 1, data: { note: 'x' } }]);
  assert.ok(wait() <= 1);
  await later();
  assert.deepEqual([sent.length, states()], [1, ['nothing']]);
  assert.equal(notices.view(), null);
});

test('worse is new, better is not', async () => {
  await start();
  snack(200);
  await later();
  app.plan.change([{ kind: 'meal', id: 'q', base_version: 1, data: { items: [{ key: 'q', ingredient_id: 'quark', amount: 150, unit: 'g' }] } }]);
  await later();
  assert.equal(sent.length, 1);
  snack(100);
  await later();
  assert.equal(sent.length, 2);
});

test('food that has to be used up, and a meal that lacks food', async () => {
  await start();
  eaten('d', 'skipped');
  next = [{ text: 'Have them tomorrow at lunch.', meals: [] }];
  await later();
  assert.match(question(), /60 g Cooked lentils has to be used up, and no meal needs it \(use by tomorrow\)/);
  assert.deepEqual([notices.view()!.text, notices.view()!.change], ['Have them tomorrow at lunch.', null]);
  notices.close(notices.view()!.id);
  assert.equal(notices.view(), null);
  // Read is done with: the same food is not brought up again, another problem is.
  app.plan.change([{ kind: 'stock', id: 'eggs', base_version: app.plan.kitchen().foods.flatMap((f) => f.lots).find((l) => l.id === 'eggs')!.version, data: { amount: 1 } }]);
  await later();
  assert.match(question(), /Tomorrow: not enough Egg for "Eggs on lentils"/);
  assert.doesNotMatch(question(), /lentils has/);
  assert.equal(app.plan.meal('d').eaten!.status, 'skipped');
});

test('a meal that was just planned may lack food: that is what the shopping list is for', async () => {
  await start();
  app.plan.change([{ kind: 'meal', id: 'l', data: { date: addDays(T, 1), role: 'Lunch', title: 'Omelette', items: [{ key: 'e', ingredient_id: 'egg', amount: 9, unit: 'pc' }] } }]);
  await later();
  // It takes the eggs of the dinner planned before, which is news.
  for (const s of sent) assert.doesNotMatch(s.messages[0].content[1].text, /Omelette/);
});

test('declined does not come back, solved goes away by itself', async () => {
  await start();
  snack(200);
  next = [less(), less('Again.')];
  await later();
  app.plan.resolve(notices.view()!.change!.id, 'decline');
  assert.equal(notices.view(), null);
  snack(200);
  await later();
  assert.equal(sent.length, 1);

  await start();
  const id = snack(200);
  next = [less()];
  await later();
  const { change } = notices.view()!;
  app.plan.change([{ kind: 'meal', id: 'q', base_version: 1, data: { items: [{ key: 'q', ingredient_id: 'quark', amount: 1, unit: 'g' }] } }]);
  await later();
  assert.deepEqual([notices.view(), app.plan.suggestion(change!.id), states()], [null, null, ['gone']]);
  assert.ok(id);
});

test('one card at a time: the newer one also covers the older problem', async () => {
  await start();
  snack(200);
  next = [less(), { text: 'Two things.', meals: [] }];
  await later();
  const first = notices.view()!;
  app.plan.change([{ kind: 'stock', id: 'eggs', base_version: 1, data: { amount: 1 } }]);
  await later();
  assert.equal(notices.view()!.why.length, first.why.length + sent[1].messages[0].content[1].text.match(/^- /gm).length - 1);
  assert.match(question(), /not enough Egg[\s\S]*over the target/);
  assert.deepEqual([app.plan.suggestion(first.change!.id), states()], [null, ['gone', 'shown']]);
});

test('what Claude changed is not asked about, but does not hide what the user changed', async () => {
  await start();
  app.plan.proposeLogged({ role: 'Snack', foods: [{ ingredient_id: 'quark', amount: 500 }] }, true);
  assert.ok(wait() <= 0);
  await later();
  assert.equal(sent.length, 0);
  snack(100);
  app.plan.proposeLogged({ role: 'Snack', foods: [{ ingredient_id: 'quark', amount: 10 }] }, true);
  assert.equal(due()!.after, 'food');
  await later();
  assert.equal(sent.length, 1);
});

test('at most five a day', async () => {
  await start();
  for (let i = 0; i < MOST + 2; i++) {
    snack(100);
    await later();
  }
  assert.equal(sent.length, MOST);
});

test('switched off, without a key or over the limit nothing is asked, and nothing is caught up on', async () => {
  await start();
  notices.setActive(false);
  snack(300);
  assert.deepEqual([notices.next(), due()!.due_at], [null, null]);
  notices.setActive(true);
  await later();
  assert.equal(sent.length, 0);
  purse.saveSettings({ active: false });
  snack(100);
  purse.saveSettings({ active: true });
  await later();
  assert.equal(sent.length, 0);
  purse.saveSettings({ limit_usd: 0 });
  snack(100);
  await later();
  assert.deepEqual([sent.length, states()], [0, []]);
  await start(null);
  snack(300);
  assert.deepEqual([notices.next(), notices.view()], [null, null]);
});

test('a failed question shows nothing and comes back with the next change', async () => {
  await start();
  next = [{ status: 400 }];
  snack(200);
  await later();
  assert.deepEqual([states(), notices.view(), purse.overview().used_usd], [['failed'], null, 0]);
  eaten('q', 'eaten');
  await later();
  assert.deepEqual([sent.length, states()], [2, ['failed', 'nothing']]);
});

test('waking up twice asks once, and a lost answer is given up', async () => {
  await start();
  snack(200);
  const never = new Notices(sql, app, { beta: { messages: { create: () => new Promise(() => {}) } } } as unknown as Client, purse);
  void later(never);
  await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(states(), ['asking']);
  await notices.run();
  assert.equal(sent.length, 0);
  assert.ok(notices.next()! > Date.now() + 4 * 60_000);
  await notices.run(Date.now() + 6 * 60_000);
  assert.deepEqual(states(), ['failed']);
  assert.ok(purse.overview().used_usd > 0.1);
});

test('Claude sees the steps of the planned meals, and nothing about supplements', async () => {
  await start();
  snack(200);
  await later();
  const all = JSON.stringify(sent[0].messages);
  assert.match(all, /# Steps of the planned meals\\n\[meal d\] Steps:\\n- Lentils/);
  assert.doesNotMatch(all, /zetamin/i);
});

test('the user can talk about it', async () => {
  await start();
  snack(200);
  next = [less()];
  await later();
  const { change } = notices.view()!;
  const said: any[] = [];
  const replies = [{ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't', name: 'settle', input: { change: change!.id, what: 'accept' } }] }, { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] }];
  const talk = new Talk(sql, app, { beta: { messages: { create: async (p: any) => (said.push(structuredClone(p)), { model: p.model, usage: { input_tokens: 1, output_tokens: 1 }, ...replies.shift() }) } } } as unknown as Client, purse, notices);
  talk.say({ id: 'message-1', said: 'Yes, do that' });
  while (talk.next() !== null && talk.next()! <= Date.now()) await talk.run();
  assert.match(said[0].messages[0].content[1].text, new RegExp(`noticed by yourself[\\s\\S]*70 over[\\s\\S]*Less quark tonight[\\s\\S]*Dessert \\[change ${change!.id}\\]`));
  assert.equal(app.plan.outcome(change!.id)!.status, 'accepted');
  assert.equal(notices.view(), null);
});

test('only food that expires soon is worth a notification, and never at night', async () => {
  await start();
  snack(200);
  next = [less()];
  await later();
  assert.deepEqual(notices.reminders(), []);
  await start();
  eaten('d', 'skipped');
  next = [{ text: 'Have them tomorrow.', meals: [] }];
  await later();
  const at = (date: string, time: string) => sql.all("UPDATE notices SET updated_at = ?", new Date(swissTime(date, time)).toISOString());
  const times = () => notices.reminders().map((r) => r.times[0]);
  at(T, '14:00');
  assert.deepEqual(times(), [swissTime(T, '14:00')]);
  assert.match(notices.reminders()[0]!.body, /60 g Cooked lentils.*use by tomorrow\)\nHave them tomorrow\./);
  at(T, '05:00');
  assert.deepEqual(times(), [swissTime(T, '08:00')]);
  at(T, '22:30');
  assert.deepEqual([times(), notices.reminders()[0]!.body.includes('use by today')], [[swissTime(addDays(T, 1), '08:00')], true]);
  // Sent once, by the same way as all others.
  const pushed: any[] = [];
  const reminders = new Reminders(sql, app.plan, 'https://nourish.example.com', async (_p, _k, _s, m) => (pushed.push(m), 'sent'));
  reminders.notices = () => notices.reminders();
  reminders.saveSettings({ evening: false });
  reminders.addPhone({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' });
  at(T, '14:00');
  for (let i = 0; i < 2; i++) await reminders.run(swissTime(T, '14:01'));
  assert.deepEqual(pushed.map((m) => m.title), ['Use it up']);
});

test('days are named the way they are said', () => {
  const p = { kind: 'target', what: '10 kcal', date: '2027-03-03' } as const;
  assert.deepEqual(['2027-03-03', '2027-03-02', '2027-03-01'].map((now) => problemText(p, now)), ['Today: 10 kcal', 'Tomorrow: 10 kcal', 'Wednesday: 10 kcal']);
});

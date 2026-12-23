import assert from 'node:assert/strict';
import { test } from 'node:test';
import { open, type Plan } from '../server/plan.ts';
import { encrypt, fromBase64, isPushService, newKey, signature, toBase64, type Message } from '../server/push.ts';
import { Reminders } from '../server/reminders.ts';
import { addDays, placeFor, today } from '../shared/plan.ts';
import { eveningCheck, swissTime } from '../shared/reminders.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

const PHONE = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const T = Date.parse('2026-12-23T10:00:00Z');
let sent: Message[];
let result: 'sent' | 'gone' | 'failed';
let r: Reminders;
let plan: Plan;
/** Not in beforeEach: in Cloudflare's engine all test files share one database. */
function start() {
  sent = [];
  result = 'sent';
  const sql = emptySql();
  const parts = open(sql);
  seed(parts.store);
  plan = parts.plan;
  r = new Reminders(sql, plan, 'https://nourish.example', async (_p, _k, _s, m) => {
    sent.push(m);
    return result;
  });
}

test('encryption gives the result of the example in the standard (RFC 8291)', async () => {
  const pub = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
  const raw = fromBase64(pub);
  const jwk = { kty: 'EC', crv: 'P-256', x: toBase64(raw.slice(1, 33)), y: toBase64(raw.slice(33)), d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' };
  const ec = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { privateKey: await crypto.subtle.importKey('jwk', jwk, ec, true, ['deriveBits']), publicKey: await crypto.subtle.importKey('raw', raw, ec, true, []) };
  const out = await encrypt(PHONE, 'When I grow up, I want to be a watermelon', { salt: fromBase64('DGv6ra1nlYgDCS1FRnbzlw'), pair });
  assert.equal(toBase64(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('the signature names the service and checks out', async () => {
  const key = await newKey();
  const [, claim, sig, k] = (await signature(key, PHONE.endpoint, 'https://nourish.example', T)).match(/^vapid t=(.+)\.(.+), k=(.+)$/)!;
  assert.deepEqual(JSON.parse(atob(claim!.split('.')[1]!)), { aud: 'https://fcm.googleapis.com', exp: T / 1000 + 43200, sub: 'https://nourish.example' });
  const pub = await crypto.subtle.importKey('raw', fromBase64(k!), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, fromBase64(sig!), new TextEncoder().encode(claim!)));
});

test('only real notification services are accepted', () => {
  start();
  assert.ok(isPushService(PHONE.endpoint));
  for (const bad of ['http://fcm.googleapis.com/x', 'https://evil.example/fcm.googleapis.com', 'https://evilgoogleapis.com/x', 'https://localhost/x', 'nonsense']) assert.ok(!isPushService(bad), bad);
  assert.throws(() => r.addPhone({ ...PHONE, endpoint: 'https://evil.example/' }), /notification service/);
});

/** Only the reminders of tasks and meals. */
const D = '2030-06-10';
const at = (time: string, date = D) => swissTime(date, time);
const task = (id: string, data: object, base_version: number | null = null) => plan.change([{ kind: 'task', id, base_version, data: { date: D, title: id, ...data } }]);
const ready = () => {
  start();
  r.addPhone(PHONE);
  r.saveSettings({ evening: false });
};
/** Lets the clock run and gives the times something was sent, as "09:00 title". */
async function day(from: string, to: string, date = D, step = 60_000) {
  const out: string[] = [];
  for (let now = at(from, date); now <= at(to, date); now += step) {
    if ((r.next(now) ?? Infinity) > now) continue;
    sent = [];
    await r.run(now);
    out.push(...sent.map((m) => `${new Date(now).toLocaleTimeString('en-GB', { timeZone: 'Europe/Zurich', timeStyle: 'short' })} ${m.title}`));
  }
  return out;
}

test('a test arrives once, and only when it is due', async () => {
  start();
  assert.throws(() => r.test(T), /Turn on/);
  r.addPhone(PHONE);
  r.saveSettings({ evening: false });
  assert.equal(r.next(), null);
  r.test(T);
  assert.equal(r.next(), T + 15_000);
  await r.run(T);
  assert.equal(sent.length, 0);
  await Promise.all([r.run(T + 15_000), r.run(T + 15_000)]);
  assert.equal(sent.length, 1);
  assert.equal(r.next(), null);
});

test('Later sends it again, Done does not', async () => {
  ready();
  r.test(T);
  await r.run(T + 15_000);
  r.answer({ id: 'test', action: 'later' }, T + 20_000);
  assert.equal(r.next(), T + 80_000);
  await r.run(T + 80_000);
  assert.equal(sent.length, 2);
  r.answer({ id: 'test', action: 'done' }, T + 90_000);
  assert.equal(r.next(), null);
  assert.equal((await r.view()).test!.answer, 'done');
  assert.throws(() => r.answer({ id: 'other', action: 'done' }), /No such/);
});

test('a failure is tried again, a phone that turned it off is forgotten', async () => {
  ready();
  r.test(T);
  result = 'failed';
  await assert.rejects(r.run(T + 15_000));
  assert.equal(r.next(), T + 15_000);
  result = 'gone';
  await r.run(T + 16_000);
  assert.deepEqual((await r.view()).phones, []);
  assert.equal(r.next(), null);
});

test('the key is made once and its secret half is not shown', async () => {
  start();
  const [a, b] = await Promise.all([r.view(), r.view()]);
  assert.equal(a.key, b.key);
  assert.equal(fromBase64(a.key).length, 65);
  assert.ok(!JSON.stringify(a).includes('"d"'));
});

test('Swiss time, in summer, in winter and on the day it changes', () => {
  assert.equal(new Date(swissTime('2026-12-23', '09:00')).toISOString(), '2026-12-23T08:00:00.000Z');
  assert.equal(new Date(swissTime('2027-07-01', '09:00')).toISOString(), '2027-07-01T07:00:00.000Z');
  assert.equal(new Date(swissTime('2027-03-28', '01:30')).toISOString(), '2027-03-28T00:30:00.000Z');
  assert.equal(new Date(swissTime('2027-03-28', '09:00')).toISOString(), '2027-03-28T07:00:00.000Z');
  assert.equal(new Date(swissTime('2027-10-31', '09:00')).toISOString(), '2027-10-31T08:00:00.000Z');
});

test('how often it reminds depends on importance and on how exact the time is', async () => {
  ready();
  task('normal', { time: '09:00', exact: true });
  task('rough', { time: '09:01' });
  task('important', { time: '09:02', exact: true, important: true });
  task('both', { time: '09:03', important: true });
  task('untimed', {});
  assert.deepEqual(await day('08:00', '23:00'), ['09:00 normal', '09:01 rough', '09:02 important', '09:03 both', '09:12 important', '09:32 important', '11:03 both']);
});

test('Done ticks the task and ends the repeats, Later comes once more', async () => {
  ready();
  task('a', { time: '09:00', exact: true, important: true });
  task('b', { time: '09:00', important: true });
  await day('08:59', '09:01');
  const id = (t: string) => `task/${t}/${D}T09:00`;
  r.answer({ id: id('a'), action: 'later' }, at('09:03'));
  r.answer({ id: id('b'), action: 'done' }, at('09:03'));
  assert.equal(plan.task('b').status, 'done');
  assert.deepEqual(await day('09:02', '23:00'), ['09:13 a']);
  assert.equal(plan.task('a').status, 'open');
  r.answer({ id: id('b'), action: 'done' }, at('09:20')); // twice does no harm
  assert.equal(plan.task('b').version, 2);
});

test('moved, ticked and removed tasks', async () => {
  ready();
  for (const t of ['moved', 'done', 'dropped', 'gone', 'other day']) task(t.replace(' ', '-'), { time: '09:00', title: t });
  plan.change([
    { kind: 'task', id: 'moved', base_version: 1, data: { time: '10:00' } },
    { kind: 'task', id: 'done', base_version: 1, data: { status: 'done' } },
    { kind: 'task', id: 'dropped', base_version: 1, data: { status: 'dropped' } },
    { kind: 'task', id: 'gone', base_version: 1, data: null },
    { kind: 'task', id: 'other-day', base_version: 1, data: { date: addDays(D, 1) } },
  ]);
  assert.deepEqual(await day('08:00', '20:00'), ['10:00 moved']);
  assert.deepEqual(await day('08:00', '20:00', addDays(D, 1)), ['09:00 other day']);
  // Sent already, then moved to later: that is a new reminder.
  task('moved', { time: '15:00' }, 2);
  assert.deepEqual(await day('10:01', '20:00'), ['15:00 moved']);
});

test('what is too late to be useful is not sent', async () => {
  ready();
  task('exact', { time: '09:00', exact: true });
  task('rough', { time: '09:00' });
  assert.deepEqual(await day('10:05', '23:00'), ['10:05 rough']);
});

test('a meal only reminds with a time and a start, and not once it is eaten', async () => {
  ready();
  plan.change([
    ...['dinner', 'out', 'none', 'skipped'].map((id) => ({ kind: 'meal' as const, id, data: { date: D, role: id } })),
    { kind: 'meal_time', id: 'dinner', data: { time: '19:00', exact: true, start_min: 45 } },
    { kind: 'meal_time', id: 'out', data: { time: '12:00' } },
    { kind: 'meal_time', id: 'skipped', data: { time: '13:00', start_min: 0 } },
    { kind: 'eaten', id: 'skipped', data: { status: 'skipped' } },
  ]);
  assert.deepEqual(await day('08:00', '23:00'), ['18:15 Start cooking: dinner']);
  assert.throws(() => plan.change([{ kind: 'meal_time', id: 'nope', data: { time: '12:00' } }]), /No meal/);
  r.answer({ id: `cook/dinner/${D}T19:00-45`, action: 'done' }, at('18:20'));
  assert.equal(plan.meal('dinner').eaten, null, 'starting to cook is not eating');
});

test('each kind can be turned off, and without a phone nothing wakes the app', async () => {
  ready();
  task('prep', { time: '09:00' });
  task('shop', { time: '10:00', about: 'shop' });
  r.saveSettings({ prep: false });
  assert.deepEqual(await day('08:00', '20:00'), ['10:00 shop']);
  assert.throws(() => r.saveSettings({ evening_at: '25:00' }), /15:00/);
  assert.throws(() => r.saveSettings({ nonsense: true }));
  r.removePhone(PHONE.endpoint);
  assert.equal(r.next(at('08:00')), null);
});

test('the evening check comes at most once a day, and only with something to say', async () => {
  ready();
  r.saveSettings({ evening: true, evening_at: '20:30' });
  assert.deepEqual(await day('08:00', '23:00'), []);
  assert.equal(r.next(at('21:00')), at('20:30', addDays(D, 1)));
  const next = addDays(D, 1);
  plan.change([{ kind: 'meal', id: 'm', data: { date: next, role: 'Lunch' } }, { kind: 'task', id: 'early', data: { date: addDays(D, 2), title: 'Chili to the fridge', time: '08:00' } }, { kind: 'task', id: 'late', data: { date: addDays(D, 2), title: 'x', time: '15:00' } }]);
  assert.deepEqual(await day('08:00', '23:00', next), ['20:30 Evening check']);
  assert.equal(sent[0]!.body, 'Lunch is not confirmed.\nTomorrow: around 8:00 Chili to the fridge.');
  assert.equal(eveningCheck({ date: D, meals: [], use_up: [], tasks: [] }), null);
});

test('the evening check names food that runs out and is not planned', () => {
  start();
  const T = today();
  const lot = (id: string, data: object) => ({ kind: 'stock' as const, id, data: { ingredient_id: 'egg', amount: 4, unit: 'pc' as const, place: 'fridge' as const, use_by: addDays(T, 1), ...data } });
  plan.change([lot('eggs', {}), lot('lentils', { ingredient_id: 'lentils', unit: 'g', use_by: addDays(T, 9) })]);
  assert.deepEqual(plan.evening(T, true).use_up, [{ name: 'Egg', use_by: addDays(T, 1) }]);
  assert.deepEqual(plan.evening(T, false).use_up, []);
  plan.change([{ kind: 'meal', id: 'm', data: { date: addDays(T, 1), role: 'Lunch', items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }] } }]);
  assert.deepEqual(plan.evening(T, true).use_up, []);
});

test('a task finds its place in the day by its time', () => {
  start();
  const meals = [{ position: 1, time: null, role: 'Coffee' }, { position: 2, time: null, role: 'Lunch' }, { position: 3, time: '18:00', role: 'Dinner' }];
  assert.deepEqual(['07:00', '10:00', '15:00', '18:30', null].map((t) => placeFor(t, meals)), [0, 1.5, 2.5, 4, 4]);
  assert.equal(placeFor('09:00', []), 1);
  plan.change(['Coffee', 'Lunch', 'Dinner'].map((role) => ({ kind: 'meal', id: role, data: { date: D, role } })));
  task('bake', { time: '15:00' });
  assert.equal(plan.task('bake').position, 2.5);
  task('bake', { status: 'done' }, 1);
  assert.equal(plan.task('bake').position, 2.5);
  plan.change([{ kind: 'meal', id: 'snack', data: { date: D, role: 'Snack' } }]);
  assert.equal(plan.meal('snack').position, 4);
});

test('Claude can suggest tasks and times, and both can be undone', () => {
  start();
  plan.change([{ kind: 'meal', id: 'm', data: { date: D, role: 'Dinner' } }]);
  const c = plan.propose([{ kind: 'task', id: 't', data: { date: D, title: 'Thaw', time: '08:00' } }, { kind: 'meal_time', id: 'm', data: { time: '19:00', start_min: 30 } }], 'why', false);
  assert.deepEqual(c.other, [`New task: Mon 10 Jun, around 8:00, Thaw`, 'Dinner: around 19:00, start cooking 30 min before']);
  assert.deepEqual(c.dates, [D]);
  const week = () => plan.week(D).days.find((d) => d.date === D)!;
  assert.equal(week().tasks.length, 0);
  assert.equal(plan.week(D).changes.length, 1);
  plan.resolve(c.id, 'accept');
  assert.equal(week().tasks[0]!.title, 'Thaw');
  assert.equal(week().meals[0]!.time!.start_min, 30);
  plan.resolve(c.id, 'undo');
  assert.equal(week().tasks.length, 0);
  assert.equal(week().meals[0]!.time, null);
});

test('open tasks of past days are pointed out', () => {
  start();
  const T = today();
  plan.change([{ kind: 'task', id: 'old', data: { date: addDays(T, -1), title: 'old' } }, { kind: 'task', id: 'now', data: { date: T, title: 'now' } }]);
  assert.deepEqual(plan.week(T).late.map((t) => t.id), ['old']);
});

test('a task can point to a recipe, which then cannot be deleted', () => {
  const sql = emptySql();
  const parts = open(sql);
  seed(parts.store);
  const recipe = parts.store.listRecipes()[0]!;
  const T = today();
  parts.plan.change([{ kind: 'task', id: 't', data: { date: T, title: 'Cook', recipe_id: recipe.id } }]);
  assert.equal(parts.plan.task('t').recipe_id, recipe.id);
  assert.throws(() => parts.plan.change([{ kind: 'task', id: 'x', data: { date: T, title: 'x', recipe_id: 'nope' } }]), /No recipe/);
  assert.throws(() => parts.store.deleteRecipe(recipe.id, parts.store.getRecipe(recipe.id)!.version), /planned for|used/);
});

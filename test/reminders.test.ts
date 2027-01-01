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

test('a frozen box for tomorrow is shown today, until it is in the fridge', () => {
  start();
  const T = today();
  const next = addDays(T, 1);
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 200, cooked_g: 420, boxes: [{ cooked_g: 210 }, { cooked_g: 210, place: 'freezer' }] });
  const meal = (id: string, date: string) => ({ kind: 'meal' as const, id, data: { date, role: id, items: [{ key: 'l', component_id: 'cooked-lentils', amount: 100, unit: 'g' as const, state: 'dry' as const }] } });
  plan.change([meal('Dinner', T), meal('Lunch', next)]);
  const name = 'Cooked lentils';
  const [box] = plan.ahead().thaw;
  assert.deepEqual({ ...box, lot_id: '', version: 0 }, { lot_id: '', version: 0, name, amount: { amount: 210, unit: 'g' }, cooked: true, use_by: null, meal: { id: 'Lunch', title: 'Lunch', date: next }, also: [] });
  assert.deepEqual(plan.evening(T, false).thaw, [name]);
  assert.equal(eveningCheck({ date: T, meals: [], use_up: [], tasks: [], thaw: [name] })!.body, `Take out of the freezer for tomorrow: ${name}.`);
  // A later meal from the same box: then the date is a question.
  const later = addDays(T, 2);
  plan.weighed({ component_id: 'cooked-lentils', basis_g: 200, cooked_g: 420, boxes: [{ cooked_g: 420, place: 'freezer' }] });
  plan.change([meal('Dinner2', later), meal('Lunch2', addDays(T, 3))]);
  assert.deepEqual(plan.ahead().thaw.map((t) => t.also), [[]]);
  plan.change([{ kind: 'meal', id: 'Dinner2', base_version: 1, data: { date: next } }]);
  assert.deepEqual(plan.ahead().thaw.map((t) => t.also), [[], [{ title: 'Lunch2', date: addDays(T, 3) }]]);
  plan.change([{ kind: 'meal', id: 'Dinner2', base_version: 2, data: null }, { kind: 'meal', id: 'Lunch2', base_version: 1, data: null }]);
  plan.change([{ kind: 'stock', id: box!.lot_id, base_version: box!.version, data: { place: 'fridge', use_by: next } }]);
  assert.deepEqual(plan.ahead().thaw, []);
  assert.deepEqual(plan.evening(T, false).thaw, []);
  assert.equal(plan.meal('Lunch').sources!.added_l!.place, 'fridge');
  assert.deepEqual(plan.ahead().lacks, {});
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

// ---------- supplements and medicines ----------

const supp = (id: string, data: object) => ({ kind: 'supplement' as const, id, data: { name: id, amount: 1, unit: 'tablet', from_date: '2026-01-01', ...data } });
const intake = (id: string, date: string, data: object | null = { status: 'taken' }, base_version: number | null = null) => plan.change([{ kind: 'intake', id: `${id}/${date}`, base_version, data }]);
const estimate = (fat_g: number) => ({ estimate: { kcal: 500, fat_g } });
const meal = (id: string, role: string, data: object, date = D) => ({ kind: 'meal' as const, id, data: { date, role, ...data } });
const take = (date = D) => plan.week(date).days.find((d) => d.date === date)!.take;

test('with a fatty meal: the fattest at home, or one away if nothing at home has enough', () => {
  start();
  plan.change([supp('zinc', { timing: 'fat', amount: 2, unit: 'softgel' }), meal('lunch', 'Lunch', { items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }] }), meal('away', 'Dinner', estimate(40))]);
  assert.equal(take()[0]!.dose, '2 softgels');
  assert.deepEqual(take()[0]!.with, { id: 'lunch', title: 'Lunch', out: false, time: '12:30' }); // 10 g of fat
  plan.change([{ kind: 'eaten', id: 'lunch', data: { status: 'skipped' } }]);
  assert.deepEqual(take()[0]!.with, { id: 'away', title: 'Dinner', out: true, time: '19:00' });
  plan.change([{ kind: 'meal_time', id: 'away', data: { time: '18:00' } }]);
  assert.equal(take()[0]!.at, '18:00');
  assert.equal(take(addDays(D, 1))[0]!.with, null);
});

test('one reminder names what is due together, and only an important one repeats until it is ticked', async () => {
  ready();
  plan.change([supp('Pill', { timing: 'time', time: '10:00', important: true, medicine: true }), supp('B12', { timing: 'time', time: '10:00' }), supp('Later', { timing: 'time', time: '11:00' }), supp('Quiet', { timing: 'time', time: '10:00', remind: false }), supp('Free', { timing: 'free' })]);
  assert.deepEqual(await day('08:00', '23:00'), ['10:00 Pill, B12', '11:00 Later', '12:00 Pill, B12', '14:00 Pill, B12', '16:00 Pill, B12', '18:00 Pill, B12', '20:00 Pill, B12', '22:00 Pill, B12']);
  const next = addDays(D, 1);
  await day('08:00', '10:00', next);
  r.answer({ id: `take/${next}/time/10:00`, action: 'later' }, at('10:05', next));
  assert.deepEqual(await day('10:06', '12:30', next), ['11:00 Later', '11:05 Pill, B12', '12:00 Pill, B12']);
});

test('taking it along when eating out', async () => {
  ready();
  plan.change([supp('Zinc', { timing: 'fat' }), meal('away', 'Lunch', estimate(22))]);
  assert.deepEqual(await day('08:00', '23:00'), ['10:30 Take along: Zinc', '12:30 Zinc']);
});

test('Taken in the notification ticks what it named, and ticked ones are not reminded of', async () => {
  start();
  const T = today();
  plan.change([supp('a', { timing: 'time', time: '10:00' }), supp('b', { timing: 'time', time: '10:00' }), supp('c', { timing: 'time', time: '12:00' }), supp('fat', { timing: 'fat' }), supp('free', {})]);
  r.addPhone(PHONE);
  r.saveSettings({ evening: false });
  intake('a', T, { status: 'skipped' });
  const id = `take/${T}/time/10:00`;
  assert.throws(() => r.answer({ id, action: 'done' }), /No such/);
  // Created now, so times of today that have passed are left out. Send the ones of tomorrow instead.
  const next = addDays(T, 1);
  assert.deepEqual(await day('08:00', '13:00', next), ['10:00 a, b', '12:00 c']);
  plan.takeAll(T, (d) => d.at === '10:00');
  assert.deepEqual(take(T).map((d) => [d.id, d.intake?.status]), [['a', 'skipped'], ['b', 'taken'], ['c', undefined], ['fat', undefined], ['free', undefined]]);
  assert.deepEqual(plan.evening(T, true).take, ['c', 'fat']);
});

test('the button in the notification ticks for real, Packed does not', async () => {
  ready();
  const T = today();
  plan.change([supp('a', { timing: 'time', time: '23:59' }), supp('b', { timing: 'time', time: '23:59' }), supp('f', { timing: 'fat' }), meal('away', 'Dinner', estimate(22), T), { kind: 'meal_time', id: 'away', data: { time: '23:58' } }]);
  assert.deepEqual(await day('23:58', '23:59', T), ['23:58 f', '23:59 a, b']);
  assert.deepEqual(sent[0]!.actions.map((x) => x.title), ['All taken', 'Later']);
  r.answer({ id: `take/${T}/time/23:59`, action: 'done' });
  assert.deepEqual(take(T).filter((d) => d.intake).map((d) => d.id), ['a', 'b']);
  r.answer({ id: `take/${T}/fat/23:58`, action: 'done' });
  assert.equal(take(T).filter((d) => d.intake).length, 3);
  const next = addDays(T, 1);
  plan.change([meal('away2', 'Lunch', estimate(22), next)]);
  assert.deepEqual(await day('10:29', '10:31', next), ['10:30 Take along: f']);
  r.answer({ id: `pack/${next}/fat/12:30`, action: 'done' });
  assert.equal(take(next).filter((d) => d.intake).length, 0);
  assert.deepEqual(await day('10:32', '12:31', next), ['12:30 f']);
});

test('ticks: one a day, not in the future, with the dose of that time', () => {
  start();
  const [T, Y] = [today(), addDays(today(), -1)];
  plan.change([supp('a', { timing: 'fat', amount: 2, unit: 'softgel', count: 20 })]);
  intake('a', Y);
  assert.throws(() => intake('a', addDays(T, 1)), /still to come/);
  assert.throws(() => intake('nope', T), /No supplement/);
  assert.throws(() => intake('a', T, { status: 'taken', amount: 0 }));
  intake('a', T);
  const s = () => plan.supplements().supplements[0]!;
  // Yesterday was before the count, so only today comes off.
  assert.deepEqual(s().supply, { left: 18, doses: 9, low: true });
  plan.change([{ kind: 'supplement', id: 'a', base_version: 1, data: { amount: 1 } }]);
  assert.equal(s().supply!.left, 18);
  assert.equal(take(Y)[0]!.dose, '2 softgels');
  assert.deepEqual(s().days.slice(0, 3).map((d) => d.status), ['taken', 'taken', null]);
  intake('a', T, null, 1);
  assert.equal(s().supply!.left, 20);
});

test('low supply is said on Sundays, daily when almost gone, and not once ordered', () => {
  start();
  const sunday = '2030-06-09';
  plan.change([supp('zinc', { name: 'Zinc', count: 10 }), supp('Pill', { prescribed: true, count: 2 }), supp('Uncounted', {}), supp('Plenty', { count: 15 })]);
  assert.deepEqual(plan.evening(sunday, false).low, ['Renew the prescription for Pill, 2 times left', 'Order Zinc, 10 times left']);
  assert.deepEqual(plan.evening(D, false).low, ['Renew the prescription for Pill, 2 times left']);
  plan.change([{ kind: 'supplement', id: 'Pill', base_version: 1, data: { ordered_on: D } }]);
  assert.deepEqual(plan.evening(D, false).low, []);
  plan.change([{ kind: 'supplement', id: 'Pill', base_version: 2, data: { count: 30 } }]);
  assert.equal(plan.supplements().supplements.find((s) => s.id === 'Pill')!.ordered_on, null);
});

test('stopped ones leave the day but keep their history, and Claude can be undone', () => {
  start();
  const c = plan.propose([supp('a', { timing: 'time', time: '10:00', until_date: '2030-06-10' })], 'why', true);
  assert.deepEqual(c.other, ['a: new']);
  assert.equal(take(D).length, 1);
  assert.equal(take(addDays(D, 1)).length, 0);
  assert.throws(() => plan.change([supp('b', { timing: 'time' })]), /set a time/);
  assert.throws(() => plan.change([supp('b', { link: 'javascript:alert(1)' })]), /link/);
  plan.resolve(c.id, 'undo');
  assert.equal(plan.supplements().supplements.length, 0);
});

test('a timer rings on the phone at the right second, and again until it is stopped', async () => {
  ready();
  const timer = { id: 'a1', label: 'Simmer the lentils', seconds: 90, url: '/meal/x/cook' };
  assert.deepEqual(r.startTimer(timer, T), { rings: true });
  // Sent again because the answer got lost.
  r.startTimer({ ...timer, seconds: 80 }, T + 10_000);
  assert.equal(r.next(T), T + 90_000);
  await r.run(T + 89_000);
  assert.equal(sent.length, 0);
  await Promise.all([r.run(T + 90_000), r.run(T + 90_000)]);
  assert.deepEqual(sent, [{ id: 'timer/a1', title: 'Time is up', body: 'Simmer the lentils', url: '/meal/x/cook', actions: [{ action: 'stop', title: 'Stop' }] }]);
  assert.equal(r.next(T + 90_000), T + 100_000);
  await r.run(T + 99_000);
  assert.equal(sent.length, 1);
  await r.run(T + 100_000);
  assert.equal(sent.length, 2);
  r.stopTimer('a1');
  assert.equal(r.next(T + 100_000), null);
  // Nobody there: it gives up after 5 minutes.
  r.startTimer({ ...timer, id: 'a2' }, T);
  for (let at = r.next(T); at !== null; at = r.next(at)) await r.run(at);
  assert.equal(sent.length, 2 + 30);
});

test('a stopped timer stays quiet, one that failed is tried again, but not for long', async () => {
  ready();
  const timer = { id: 'a1', label: 'Rice', seconds: 60, url: '/r/x/cook' };
  r.startTimer(timer, T);
  r.stopTimer('a1');
  assert.equal(r.next(T), null);
  r.startTimer(timer, T);
  result = 'failed';
  await assert.rejects(r.run(T + 60_000));
  assert.equal(r.next(T + 60_000), T + 60_000);
  assert.equal(r.next(T + 60_000 + 10 * 60_000), null);
});

test('a timer without a phone that gets reminders says so', () => {
  start();
  assert.deepEqual(r.startTimer({ id: 'a1', label: 'Rice', seconds: 60, url: '/r/x/cook' }, T), { rings: false });
});

test('a timer only opens pages of the app', () => {
  ready();
  for (const url of ['https://evil.example', '//evil.example', '/\\evil.example', 'r/x']) assert.throws(() => r.startTimer({ id: 'a1', label: 'Rice', seconds: 60, url }, T), url);
  for (const seconds of [0, -5, 1e9]) assert.throws(() => r.startTimer({ id: 'a1', label: 'Rice', seconds, url: '/' }, T));
});

test('a timer is checked with a quiet notification to the phone that started it', async () => {
  ready();
  r.startTimer({ id: 'a1', label: 'Rice', seconds: 600, url: '/r/x/cook' }, T);
  assert.deepEqual(await r.checkTimer({ id: 'a1', phone: PHONE.endpoint }), { check: 'sent' });
  assert.deepEqual(sent, [{ id: 'timer/a1', title: 'Rice', body: 'Rings at 11:10', url: '/r/x/cook', actions: [], check: true }]);
  // The alarm still comes.
  assert.equal(r.next(T), T + 600_000);
  // Never to an address that is not one of the phones.
  assert.deepEqual(await r.checkTimer({ id: 'a1', phone: 'https://fcm.googleapis.com/fcm/send/other' }), { check: 'gone' });
  assert.equal(sent.length, 1);
  result = 'gone';
  assert.deepEqual(await r.checkTimer({ id: 'a1', phone: PHONE.endpoint }), { check: 'gone' });
  assert.deepEqual(r.startTimer({ id: 'a2', label: 'Rice', seconds: 60, url: '/' }, T), { rings: false });
});

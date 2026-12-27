// Without internet: what the phone keeps, what waits, and what is sent later. The phone's own functions are replaced by small copies.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createApp } from '../server/app.ts';
import { open, type KitchenView, type Plan, type WeekView } from '../server/plan.ts';
import { today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() };
};
const copies = new Map<string, string>();
const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
let installed = false;
put('matchMedia', () => ({ matches: installed }));
put('localStorage', memory());
put('sessionStorage', memory());
put('caches', {
  open: async () => ({
    put: async (k: string, r: Response) => void copies.set(k, await r.text()),
    match: async (k: string) => (copies.has(k) ? new Response(copies.get(k)) : undefined),
    keys: async () => [...copies.keys()].map((k) => ({ url: `http://localhost${k}` })),
    delete: async (r: { url: string }) => copies.delete(new URL(r.url).pathname),
  }),
  delete: async () => copies.clear(),
});

const data = await import('../web/src/data.ts');
const { removeAll, recall, keepAgain } = await import('../web/src/keep.ts');
const { check, flush, later, refreshCopies, tryAgain, waiting, withWaiting, arrivedMeals, seenArrived, freshAt, forgetWaiting, atOnce, afterTicks, isOnItsWay } = await import('../web/src/waiting.ts');

type Net = 'on' | 'off' | 'answer lost' | 'login expired' | 'broken' | 'hotel page';
let net: Net;
let plan: Plan;
let asked: string[];
beforeEach(() => {
  const parts = open(emptySql());
  seed(parts.store);
  plan = parts.plan;
  const app = createApp(parts, ['localhost']);
  net = 'on';
  asked = [];
  copies.clear();
  localStorage.clear();
  keepAgain();
  data.setOffline(false);
  data.forget('');
  seenArrived();
  put('fetch', async (path: string, init: RequestInit) => {
    asked.push(path);
    if (net === 'off') throw new TypeError('Failed to fetch');
    if (net === 'login expired') return new Response('{}', { status: 401 });
    if (net === 'broken') return new Response('{"error":"Something went wrong"}', { status: 500 });
    if (net === 'hotel page') return new Response('<html>Welcome</html>');
    const answer = await app.request(path, { method: init.method ?? 'GET', body: init.body as string, headers: { ...(init.headers as object), host: 'localhost' } });
    if (net === 'answer lost') throw new TypeError('Failed to fetch');
    return answer;
  });
  plan.change([
    { kind: 'meal', id: 'm', base_version: null, data: { date: today(), role: 'Bite', items: [{ key: 'e', ingredient_id: 'egg', amount: 2, unit: 'pc' }] } },
    { kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 10, unit: 'pc', place: 'fridge', counted_at: new Date(Date.now() - 86_400_000).toISOString() } },
  ]);
});
const eggs = () => (plan.kitchen() as KitchenView).foods.find((f) => f.key.endsWith('egg'))!.lots[0]!.left;
const at = () => new Date(Date.now() - 1000).toISOString();
const tick = (status: 'eaten' | 'skipped' = 'eaten') => ({ kind: 'tick' as const, id: 'm', status, at: at(), title: 'Bite', date: today(), version: 1 });
const snack = (id = 'snack') => ({ kind: 'logged' as const, id, at: at(), title: 'Egg', date: today(), body: { id, date: today(), foods: [{ ingredient_id: 'egg', amount: 1, unit: 'pc' }] } });

test('the copies open without internet, and are only loaded again when something changed', async () => {
  await refreshCopies();
  assert.ok(freshAt());
  for (const p of ['kitchen', 'ingredients', 'often', 'supplements', 'recipes', 'recipes/egg-lentils', 'meals/m']) assert.ok(await recall(p), p);
  const n = asked.length;
  await refreshCopies();
  assert.deepEqual(asked.slice(n), ['/api/stamp']);
  await new Promise((ok) => setTimeout(ok, 3));
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { note: 'new' } }]);
  await refreshCopies();
  assert.equal(((await recall('meals/m')) as { note: string }).note, 'new');
  // Removed meals leave no copy behind.
  await new Promise((ok) => setTimeout(ok, 3));
  plan.change([{ kind: 'meal', id: 'm', base_version: 2, data: null }]);
  await refreshCopies();
  assert.equal(await recall('meals/m'), undefined);
});

test('ticked and logged without internet, then sent in order and counted once', async () => {
  net = 'off';
  later(tick());
  later(snack());
  await check();
  assert.deepEqual([data.isOffline(), waiting().length, eggs()], [true, 2, 10]);
  net = 'on';
  asked = [];
  await check();
  assert.deepEqual(asked.slice(0, 2), ['/api/ticked', '/api/logged']);
  assert.deepEqual([data.isOffline(), waiting().length, eggs(), arrivedMeals()], [false, 0, 7, ['m']]);
});

test('a lost answer never saves twice', async () => {
  later(tick(), snack());
  net = 'answer lost';
  await flush();
  assert.equal(waiting().length, 2);
  assert.equal(eggs(), 8, 'the first one arrived, only its answer did not');
  net = 'on';
  await flush();
  assert.deepEqual([waiting().length, eggs(), plan.export().meals.length], [0, 7, 2]);
});

test('an expired login, a fault or a page from a hotel keep everything for later', async () => {
  later(tick(), snack());
  for (const problem of ['login expired', 'broken', 'hotel page'] as const) {
    net = problem;
    await flush();
    assert.deepEqual([waiting().length, waiting().some((w) => w.refused)], [2, false], problem);
  }
  assert.equal(data.isOffline(), true, 'a hotel page is no internet');
  net = 'on';
  await flush();
  assert.deepEqual([waiting().length, eggs()], [0, 7]);
});

test('a refused entry stays with its reason, the others go on, and Marco decides', async () => {
  later(tick(), snack());
  plan.change([{ kind: 'meal', id: 'm', base_version: 1, data: { note: 'changed' } }]);
  await flush();
  assert.deepEqual(waiting().map((w) => [w.id, w.refused]), [['m', 'The meal was changed since']]);
  assert.equal(eggs(), 9);
  const n = asked.length;
  await flush();
  assert.equal(asked.length, n, 'not sent again by itself');
  await tryAgain('m');
  assert.deepEqual([waiting().length, eggs()], [0, 7]);
  later({ ...snack('x'), body: { id: 'x', foods: [{ ingredient_id: 'nope', amount: 1 }] } });
  await flush();
  assert.match(waiting()[0]!.refused!, /nope/);
  forgetWaiting('x');
  assert.equal(waiting().length, 0);
});

test('ticks show at once, the totals stay, and a second tick replaces the first', () => {
  const week = plan.week(today()) as WeekView;
  later(tick('skipped'));
  later(tick());
  assert.equal(waiting().length, 1);
  const shown = withWaiting(week).days.find((d) => d.date === today())!;
  assert.deepEqual([shown.meals[0]!.eaten!.status, shown.meals[0]!.eaten!.version], ['eaten', 0]);
  assert.equal(shown.macros, week.days.find((d) => d.date === today())!.macros);
});

test('a phone without room says so instead of losing the entry', () => {
  const real = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('full'); };
  assert.throws(() => later(tick()), /could not keep it/);
  localStorage.setItem = real;
});

test('other changes are refused at once without internet', async () => {
  net = 'off';
  await assert.rejects(data.load('kitchen'));
  asked = [];
  await assert.rejects(data.save('recipes/egg-lentils', { notes: 'x' }, 1), /needs internet/);
  assert.deepEqual(asked, []);
});

test('after removing the data nothing is kept until it is turned on again', async () => {
  await refreshCopies();
  await removeAll();
  assert.equal(copies.size, 0);
  await data.load('kitchen');
  await refreshCopies();
  assert.equal(copies.size, 0);
  keepAgain();
  await refreshCopies();
  assert.ok(copies.size > 5);
});

test('only the installed app keeps a copy by itself', async () => {
  localStorage.clear();
  await refreshCopies();
  assert.equal(copies.size, 0, 'an ordinary browser');
  installed = true;
  await refreshCopies();
  installed = false;
  assert.ok(copies.size > 5);
});

test('a tick shows from the tap on, goes out after the one before, and is gone when it was refused', async () => {
  plan.change([{ kind: 'task', id: 't', base_version: null, data: { date: today(), title: 'Thaw' } }]);
  const week = plan.week(today()) as WeekView;
  const day = () => withWaiting(week).days.find((d) => d.date === today())!;
  const order: string[] = [];
  let go = () => {};
  const first = atOnce([{ id: tick().id, status: 'eaten', at: '' }], () => new Promise<void>((ok) => { go = () => { order.push('first'); ok(); }; }));
  const second = atOnce([{ id: 't', status: 'done', at: '' }], async () => { order.push('second'); throw new Error('refused'); });
  const undo = afterTicks(async () => void order.push('undo'));
  assert.deepEqual([day().meals[0]!.eaten!.status, day().meals[0]!.eaten!.version, day().tasks[0]!.status], ['eaten', -1, 'done']);
  await new Promise((ok) => setTimeout(ok));
  assert.deepEqual(order, []);
  go();
  await first;
  await assert.rejects(second, /refused/);
  await undo;
  assert.deepEqual(order, ['first', 'second', 'undo']);
  assert.ok(!isOnItsWay('t'));
  assert.deepEqual([day().meals[0]!.eaten, day().tasks[0]!.status], [null, 'open']);
});

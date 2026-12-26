import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp } from '../server/app.ts';
import { open } from '../server/plan.ts';
import type { Ear } from '../server/speech.ts';
import { voiceDetector } from '../web/src/speech.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

function kitchen(ear?: Ear) {
  const parts = open(emptySql());
  seed(parts.store);
  const app = createApp({ ...parts, ear }, ['localhost']);
  const say = (body: BodyInit) => app.request('http://localhost/api/speech', { method: 'POST', body, headers: { host: 'localhost' } });
  return { ...parts, say, ready: async () => (await (await app.request('http://localhost/api/speech', { headers: { host: 'localhost' } })).json()) as unknown };
}
const listening = (text = 'two eggs') => {
  const got: { model: string; input: any }[] = [];
  return { got, run: async (model: string, input: object) => (got.push({ model, input }), { text: ` ${text} ` }) };
};

test('speech becomes text, with the food at home as a hint and never a supplement', async () => {
  const ear = listening();
  const { plan, store, say, ready } = kitchen(ear);
  store.saveIngredient({ id: 'quark', name: 'Magerquark (Shop Bio)' }, null);
  store.saveIngredient({ id: 'zinc-drink', name: 'Zincosan drink' }, null);
  plan.change(['quark', 'zinc-drink'].map((ingredient_id) => ({ kind: 'stock', data: { ingredient_id, amount: 200, unit: 'g', place: 'fridge' } })));
  plan.change([{ kind: 'supplement', id: 'z', data: { name: 'Zincosan', amount: 1, unit: 'pc', timing: 'free', from_date: '2020-01-01' } }]);
  assert.deepEqual(await ready(), { ready: true });
  const r = await say(new Uint8Array([1, 2, 3]));
  assert.deepEqual(await r.json(), { text: 'two eggs' });
  const { input } = ear.got[0]!;
  assert.equal(input.audio, 'AQID');
  assert.match(input.initial_prompt, /Magerquark/);
  assert.doesNotMatch(input.initial_prompt, /Shop Bio|Zincosan/);
});

test('silence, recordings that are too long and a missing setting are refused', async () => {
  const ear = listening();
  const { say } = kitchen(ear);
  assert.equal((await say(new Uint8Array())).status, 400);
  assert.equal((await say(new Uint8Array(1_000_001))).status, 400);
  assert.equal(ear.got.length, 0);
  const without = kitchen();
  assert.deepEqual(await without.ready(), { ready: false });
  assert.equal((await without.say(new Uint8Array([1]))).status, 400);
});

test('says when the free amount of the day is used up', async (t) => {
  t.mock?.method(console, 'error', () => {});
  const failing = (message: string) => kitchen({ run: async () => { throw new Error(message); } });
  const used = await failing('3036: You have used up your daily free allocation of 10,000 neurons').say(new Uint8Array([1]));
  assert.equal(used.status, 503);
  assert.match(((await used.json()) as { error: string }).error, /used up/);
  assert.match(((await (await failing('3040: Capacity temporarily exceeded').say(new Uint8Array([1]))).json()) as { error: string }).error, /Try again/);
});

test('a voice is told from silence and from a fan', () => {
  const run = (levels: number[]) => {
    const voice = voiceDetector();
    return levels.map(voice);
  };
  const even = (level: number, n: number) => Array.from({ length: n }, (_, i) => level * (1 + (i % 3) * 0.1));
  // Words, with short gaps between them.
  const words = (quiet: number, loud: number, n: number) => Array.from({ length: n }, (_, i) => (i % 6 === 5 ? quiet : loud));
  assert.ok(!run(even(0.001, 100)).includes(true));
  assert.ok(!run(even(0.03, 100)).includes(true));
  for (const [quiet, loud] of [[0.001, 0.05], [0.03, 0.12]] as const) {
    const heard = run([...even(quiet, 20), ...words(quiet, loud, 80), ...even(quiet, 40)]);
    assert.ok(heard.slice(20, 100).filter(Boolean).length > 50);
    assert.ok(!heard.slice(100).includes(true));
  }
});

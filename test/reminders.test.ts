import assert from 'node:assert/strict';
import { test } from 'node:test';
import { encrypt, fromBase64, isPushService, newKey, signature, toBase64, type Message } from '../server/push.ts';
import { Reminders } from '../server/reminders.ts';
import { emptySql } from '#empty-sql';

const PHONE = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const T = Date.parse('2026-12-23T10:00:00Z');
let sent: Message[];
let result: 'sent' | 'gone' | 'failed';
let r: Reminders;
/** Not in beforeEach: in Cloudflare's engine all test files share one database. */
function start() {
  sent = [];
  result = 'sent';
  r = new Reminders(emptySql(), 'https://nourish.example', async (_p, _k, _s, m) => {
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

test('a test arrives once, and only when it is due', async () => {
  start();
  assert.throws(() => r.test(T), /Turn on/);
  r.addPhone(PHONE);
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
  start();
  r.addPhone(PHONE);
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
  start();
  r.addPhone(PHONE);
  r.test(T);
  result = 'failed';
  await assert.rejects(r.run(T + 15_000));
  assert.equal(r.next(), T + 15_000);
  result = 'gone';
  await r.run(T + 16_000);
  assert.deepEqual((await r.view()).phones, []);
});

test('the key is made once and its secret half is not shown', async () => {
  start();
  const [a, b] = await Promise.all([r.view(), r.view()]);
  assert.equal(a.key, b.key);
  assert.equal(fromBase64(a.key).length, 65);
  assert.ok(!JSON.stringify(a).includes('"d"'));
});

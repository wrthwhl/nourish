import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { APIError } from '@anthropic-ai/sdk';
import { createApp } from '../server/app.ts';
import type { App } from '../server/ask-context.ts';
import type { Client } from '../server/ask.ts';
import { open } from '../server/plan.ts';
import { Purse } from '../server/purse.ts';
import { Receipts } from '../server/receipts.ts';
import type { Sql } from '../server/tables.ts';
import { boughtOf, productsOf } from '../shared/receipt.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

/** All made up: shop, address, numbers and food. */
const RECEIPT = `Beispielmarkt Genossenschaft
Beispielmarkt Musterdorf
Musterstrasse 12
9999 Musterdorf
Tel. 000 000 00 00
Datum 02.01.2027 17:42
Artikel Menge Preis Gespart Total
Bio Eier Freiland 10 Stk 1 5.20 5.20 1
Beluga-Linsen 500g 2 3.40 6.80 1
Bananen 0.842 2.90 2.44 1
7610000000000 Magerquark 2 1.20 0.40 2.00 1
Joghurt nature 4x125g 1 1.90 1.90 1
Rabatt Magerquark -0.50
Küchenpapier 1 4.50 4.50 2
Total CHF 22.34
Mastercard 22.34
XXXX XXXX XXXX 1234
Cumulus-Nr. 2099 0000 0000 0
Punkte 22
MWST 1 2.6% 17.84 0.46
Vielen Dank, Frau Muster`;

test('only products are taken from a receipt, with counts and weights', () => {
  assert.deepEqual(productsOf(RECEIPT), [
    { text: 'Bio Eier Freiland 10 Stk', count: 1, weighed_g: null, each: { amount: 10, unit: 'pc' } },
    { text: 'Beluga-Linsen 500g', count: 2, weighed_g: null, each: { amount: 500, unit: 'g' } },
    { text: 'Bananen', count: 1, weighed_g: 842, each: null },
    { text: 'Magerquark', count: 2, weighed_g: null, each: null },
    { text: 'Joghurt nature 4x125g', count: 1, weighed_g: null, each: { amount: 500, unit: 'g' } },
    { text: 'Küchenpapier', count: 1, weighed_g: null, each: null },
  ]);
});

test('numbers on their own lines, and other ways to print them', () => {
  const column = 'Musterladen\nFiliale 12\nArtikel\nMenge\nTotal\nBananen\n0.842\n2.90\n2.44\nMilch 1L\n2\n1.60\n3.20\nTotal\n5.64\nVisa\n5.64';
  assert.deepEqual(productsOf(column).map((p) => [p.text, p.count, p.weighed_g]), [['Bananen', 1, 842], ['Milch 1L', 2, null]]);
  const under = 'Milch 3.20 A\n2 x 1.60\nTomaten 2.37 A\n0,498 kg x 4,76 CHF/kg\nSumme 5.57';
  assert.deepEqual(productsOf(under).map((p) => [p.text, p.count, p.weighed_g]), [['Milch', 2, null], ['Tomaten', 1, 498]]);
  assert.deepEqual(productsOf('Butter 1 2.80 2.80\nButter 1 2.80 2.80').map((p) => p.count), [2], 'the same thing twice is one line');
  assert.deepEqual(productsOf('2x Milch\n500 g Quark\n9999 Musterdorf\nKundenkarte 123').map((p) => [p.text, p.count, p.each?.amount]), [['Milch', 2, undefined], ['500 g Quark', 1, 500]], 'a typed list without prices');
  assert.deepEqual(productsOf('Hello\nTotal 5.00'), []);
});

test('the amount comes from the scale, the name or the pack, otherwise it is asked', () => {
  const food = (more = {}) => ({ pack_g: null, g_per_pc: null, g_per_tsp: null, ...more });
  const [eggs, lentils, bananas, quark] = productsOf(RECEIPT) as [any, any, any, any];
  assert.deepEqual(boughtOf(eggs, food()), { amount: 10, unit: 'pc' });
  assert.deepEqual(boughtOf(lentils, food({ pack_g: 300 })), { amount: 1000, unit: 'g' }, 'what is printed goes before the usual pack');
  assert.deepEqual(boughtOf(bananas, food({ g_per_pc: 120 })), { amount: 842, unit: 'g' });
  assert.deepEqual(boughtOf(quark, food({ pack_g: 250 })), { amount: 500, unit: 'g' });
  assert.equal(boughtOf(quark, food()), null);
  const milk = productsOf('Milch 1L 2 1.60 3.20')[0]!;
  assert.deepEqual(boughtOf(milk, food({ pack_g: 1000 })), { amount: 2000, unit: 'g' });
  assert.deepEqual(boughtOf(milk, food({ g_per_tsp: 5 })), { amount: 2000, unit: 'g' }, 'a volume counts when the weight of a spoon is known');
  assert.equal(boughtOf(milk, food()), null, 'a litre is not a kilo by itself');
});

// ---------- matching ----------

let app: App;
let sql: Sql;
let sent: any[];
let answer: { lines: object[] } | number;
const client = { beta: { messages: { create: async (p: any) => {
  sent.push(structuredClone(p));
  if (typeof answer === 'number') throw APIError.generate(answer, undefined, 'no', new Headers());
  return { model: p.model, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(answer) }], usage: { input_tokens: 1000, output_tokens: 100 } };
} } } } as unknown as Client;
const make = (c: Client | null = client) => new Receipts(sql, app, c, new Purse(sql, !!c, async () => {}));
const line = (n: number, food: string | null, more = {}) => ({ n, food, no_food: false, sure: true, ...more });

beforeEach(() => {
  sql = emptySql();
  app = open(sql);
  seed(app.store);
  sent = [];
  app.plan.change([
    { kind: 'shopping', id: 'paper', data: { name: 'Kitchen roll' } },
    { kind: 'supplement', id: 'z', data: { name: 'Zetamin Forte', amount: 1, unit: 'pc', timing: 'free', from_date: '2027-01-01' } },
  ]);
});

test('Claude gets names of products and foods only, and its answer is checked', async () => {
  answer = { lines: [line(1, 'egg'), line(2, 'lentils', { sure: false }), line(3, 'made-up'), line(4, 'item:paper'), line(99, 'egg')] };
  const r = await make().read(['Bio Eier', 'Linsen', 'Bananen', 'Küchenpapier', 'Zetamin Forte 30 Stk', 'Seife']);
  assert.deepEqual(r.lines.map((l) => [l.text, l.ingredient_id, l.item, l.sure]), [
    ['Bio Eier', 'egg', null, true], ['Linsen', 'lentils', null, false], ['Bananen', null, null, false], ['Küchenpapier', null, 'paper', true], ['Zetamin Forte 30 Stk', null, null, false], ['Seife', null, null, false],
  ]);
  assert.equal(r.problem, null);
  assert.equal(sent.length, 1);
  const all = JSON.stringify(sent[0]);
  assert.ok(all.includes('Bio Eier') && all.includes('Kitchen roll'));
  assert.ok(!all.includes('Zetamin'), 'supplements are never sent');
});

test('card, customer and shop are refused a second time on the server', async () => {
  answer = { lines: [] };
  const r = await make().read(['Cumulus-Nr. 2099 0000 0000 0', 'Musterstrasse 12', 'Eier']);
  assert.deepEqual(r.lines.map((l) => l.text), ['Eier']);
  assert.ok(!JSON.stringify(sent[0]).includes('2099'));
});

test('what was confirmed is known next time, without Claude', async () => {
  const r = make();
  r.remember([{ text: 'Bio  Eier', ingredient_id: 'egg' }, { text: 'Seife', ingredient_id: null }]);
  const again = await make(null).read(['BIO EIER', 'Seife']);
  assert.deepEqual(again.lines.map((l) => [l.ingredient_id, l.no_food, l.known]), [['egg', false, true], [null, true, true]]);
  assert.equal(again.problem, null);
  assert.equal(sent.length, 0);
  r.remember([{ text: 'Seife', ingredient_id: 'lentils' }]);
  assert.equal((await r.read(['Seife'])).lines[0]!.ingredient_id, 'lentils', 'the last answer counts');
});

test('without Claude the lines are still there to answer', async () => {
  const off = await make(null).read(['Linsen']);
  assert.deepEqual(off.lines.map((l) => [l.text, l.ingredient_id, l.sure]), [['Linsen', null, false]]);
  assert.match(off.problem!, /not set up/);
  answer = 401;
  const no = await make().read(['Linsen']);
  assert.match(no.problem!, /key/);
  assert.equal(new Purse(sql, true).overview().used_usd, 0, 'a refusal costs nothing');
});

test('over the API: read, then buy and remember in one step', async () => {
  answer = { lines: [line(1, 'egg')] };
  const receipts = make();
  const server = createApp({ ...app, receipts }, ['localhost']);
  const post = (path: string, body: object) => server.request(`/api/${path}`, { method: 'POST', headers: { host: 'localhost' }, body: JSON.stringify(body) });
  const read = await (await post('receipt', { lines: ['Eier 10 Stk'] })).json() as any;
  assert.equal(read.lines[0].ingredient_id, 'egg');
  assert.equal(app.plan.kitchen().foods.length, 0, 'reading saves nothing');
  const res = await post('bought', { items: [{ ingredient_id: 'egg', amount: 10, unit: 'pc', place: 'fridge' }], learned: [{ text: 'Eier 10 Stk', ingredient_id: 'egg' }] });
  assert.equal(res.status, 200);
  assert.equal(app.plan.kitchen().foods[0]!.lots[0]!.amount, 10);
  assert.equal((await make(null).read(['Eier 10 Stk'])).lines[0]!.known, true);
  assert.equal((await post('receipt', { lines: 'x' })).status, 400);
});

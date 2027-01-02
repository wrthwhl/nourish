import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { INSTRUCTIONS, ask, check, costOf, type Answer, type Client } from '../server/ask.ts';
import { askContext, withoutSupplements, type App } from '../server/ask-context.ts';
import { half } from '../scripts/made-up-claude.ts';
import { open } from '../server/plan.ts';
import { addDays, sameStep, today } from '../shared/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from '#empty-sql';

let app: App;
let T: string;
type Meal = Answer['meals'][number];
const meal = (more: Partial<Meal> = {}): Meal => ({ id: 'm', date: null, role: null, title: null, recipe_id: null, amounts: [], add: [], steps: null, ...more });
const step = (text: string) => ({ title: '', text, phase: 'cook_now' as const, timer_s: null });
const answer = (text: string, ...meals: Meal[]): Answer => ({ text, meals });
/** A made-up Claude that gives these answers one after the other, and what it was sent. */
function claude(...replies: (Answer | { stop: string; text?: string })[]) {
  const sent: any[] = [];
  const create = async (params: any) => {
    sent.push(structuredClone(params));
    const r = replies[sent.length - 1]!;
    const text = 'stop' in r ? r.text : JSON.stringify(r);
    return { model: params.model, stop_reason: 'stop' in r ? r.stop : 'end_turn', content: text === undefined ? [] : [{ type: 'text', text }], usage: { input_tokens: 1000, output_tokens: 100 } };
  };
  return { client: { beta: { messages: { create } } } as unknown as Client, sent };
}
const put = (client: Client, more = {}) => {
  const context = askContext(app, 'm');
  return ask(client, { model: 'claude-sonnet-5-6', context: context.text, question: 'No eggs?', check: (a) => check(app, a, context.versions), ...more });
};
const count = (ingredient_id: string, amount: number, unit = 'g', more = {}) => ({ kind: 'stock' as const, id: `${ingredient_id}${Object.keys(more)}`, data: { ingredient_id, amount, unit: unit as 'g', place: 'fridge' as const, counted_at: `${addDays(T, -1)}T08:00:00.000Z`, ...more } });
const WITHOUT_EGGS = meal({ amounts: [{ key: 'e', amount: 0 }], add: [{ key: 'tofu', food: 'tofu', amount: 100, unit: 'g', state: 'raw' }], steps: [step('Reheat {l}.'), step('Fry {tofu}.')] });

beforeEach(() => {
  T = today();
  app = open(emptySql());
  seed(app.store);
  app.store.saveIngredient({ id: 'tofu', name: 'Tofu', kcal: 120, protein_g: 12, fat_g: 7, carbs_g: 2 }, null);
  app.plan.change([
    { kind: 'meal', id: 'm', data: { date: addDays(T, 1), role: 'Dinner', recipe_id: 'egg-lentils', note: 'Take the Zetamin with it.' } },
    { kind: 'supplement', id: 'z', data: { name: 'Zetamin Forte Plus', amount: 1, unit: 'pc', timing: 'fat', from_date: T } },
    { kind: 'day', id: addDays(T, 1), data: { type: 'gym', note: 'Zetamin Forte before the gym' } },
    { kind: 'rules', data: { text: 'Low GI.\nSupplements in the morning.' } },
    count('egg', 6, 'pc'), count('lentils', 500), count('tofu', 150), count('tofu', 300, 'g', { reserve: true }),
  ]);
});

test('Claude sees the meal and the pantry, but nothing about supplements', () => {
  const { text, versions } = askContext(app, 'm');
  assert.match(text, /e: 2 pc, Egg \[egg\]/);
  assert.match(text, /Fry \{e\}/);
  assert.match(text, /Tofu \[tofu\]: .*150 g.*EMERGENCY PACK/);
  assert.match(text, /Low GI\./);
  assert.deepEqual(Object.keys(versions), ['m']);
  assert.doesNotMatch(text, /zetamin|vitamin|supplement/i);
});

test('texts that name a supplement are left out, also with its short name', () => {
  const clean = withoutSupplements(['Zetamin Forte Plus', 'Zinc', 'Iron', 'A+B, C']);
  for (const t of ['zetamin forte', 'ZINC with lunch', 'Iron at 9', 'one capsule', 'Take your medicine', 'Zetamin first', 'A+B, now']) assert.equal(clean(t), '', t);
  assert.equal(clean('Sear the salmon'), 'Sear the salmon');
});

test('an answer is only tried out, nothing is saved', async () => {
  const before = JSON.stringify(app.plan.export());
  const { client, sent } = claude(answer('Tofu instead.', WITHOUT_EGGS));
  const r = await put(client);
  assert.deepEqual([r.problem, r.refused], [null, []]);
  const { after, steps } = r.result!.meals[0]!;
  assert.deepEqual(after.recipe.items.filter((i) => i.amount).map((i) => i.key), ['l', 'added_tofu']);
  assert.equal(steps![1]!.text, 'Fry {added_tofu}.');
  assert.ok(r.result!.days[0]!.before.macros.totals.kcal !== r.result!.days[0]!.after.macros.totals.kcal);
  assert.equal(JSON.stringify(app.plan.export()), before);
  assert.equal(app.plan.meal('m').version, 1);
  assert.equal(sent[0].system[0].text, INSTRUCTIONS);
  assert.equal(r.cost, costOf('claude-sonnet-5-6', { input_tokens: 1000, output_tokens: 100 }));
  assert.equal(r.cost.toFixed(4), '0.0030');
});

test('a refused answer goes back once, with the reason', async () => {
  const bad = answer('Tofu.', { ...WITHOUT_EGGS, steps: null });
  const { client, sent } = claude(bad, answer('Tofu.', WITHOUT_EGGS));
  const r = await put(client);
  assert.equal(r.problem, null);
  assert.match(r.refused[0]!, /still use \{e\}.*No step uses \{added_tofu\}/);
  // What was said before stays as it is.
  assert.deepEqual(sent[1].messages.slice(0, 1), sent[0].messages);
  assert.match(sent[1].messages[2].content, /Nourish cannot accept this/);
  const twice = await put(claude(bad, bad).client);
  assert.deepEqual([twice.result, twice.refused.length, twice.cost.toFixed(4)], [null, 2, '0.0060']);
});

test('what cannot be right is refused', () => {
  const { versions } = askContext(app, 'm');
  const refuses = (m: Partial<Meal>, why: RegExp) => assert.throws(() => check(app, answer('', meal(m)), versions), why);
  refuses({ id: 'other' }, /No meal "other"/);
  refuses({ add: [{ key: 'f', food: 'feta', amount: 50, unit: 'g', state: 'as_sold' }] }, /no food with the id "feta"/);
  refuses({ amounts: [{ key: 'x', amount: 1 }] }, /no food with the key "x"/);
  refuses({ amounts: [{ key: 'e', amount: 8 }] }, /Not enough at home: Egg/);
  // The emergency pack does not count as there.
  refuses({ ...WITHOUT_EGGS, add: [{ ...WITHOUT_EGGS.add[0]!, amount: 250 }] }, /Not enough at home: Tofu/);
  refuses({ steps: [step('Reheat {l}, then {nothing}.'), step('Fry {e}.')] }, /\{nothing\}, which is not in the meal/);
  refuses({ date: addDays(T, -1) }, /is over/);
  refuses({ id: null, role: 'Lunch' }, /needs a date/);
  app.plan.change([{ kind: 'eaten', id: 'm', data: { status: 'skipped', at: new Date().toISOString() } }]);
  refuses({ amounts: [{ key: 'e', amount: 1 }] }, /already skipped/);
  // Changed after Claude saw it.
  app.plan.change([{ kind: 'eaten', id: 'm', base_version: 1, data: null }, { kind: 'meal', id: 'm', base_version: 1, data: { note: 'new' } }]);
  refuses({ amounts: [{ key: 'e', amount: 1 }] }, /already exists|changed|version/i);
});

test('no change, another recipe and a new meal', () => {
  const { versions } = askContext(app, 'm');
  assert.deepEqual(check(app, answer('Fine.'), versions), { meals: [], days: [], changes: [], missing: [] });
  const none = check(app, answer('', meal({ recipe_id: 'none', title: 'Tofu', add: WITHOUT_EGGS.add })), versions).meals[0]!.after;
  assert.deepEqual([none.recipe_id, none.recipe.title, none.recipe.items.length], [null, 'Tofu', 1]);
  const fresh = check(app, answer('', meal({ id: null, date: addDays(T, 2), role: 'Lunch', add: WITHOUT_EGGS.add })), versions);
  assert.deepEqual([fresh.meals[0]!.before, fresh.meals[0]!.after.role, fresh.days.length], [null, 'Lunch', 1]);
});

test('broken answers, a refusal by Claude and the limit', async () => {
  const again = claude({ stop: 'max_tokens', text: '{"text": "Hal' }, answer('Fine.'));
  assert.equal((await put(again.client)).answer!.text, 'Fine.');
  assert.deepEqual(again.sent[1].messages, again.sent[0].messages);
  const broken = await put(claude({ stop: 'schema_enforcement_failed' }, { stop: 'end_turn', text: 'no json' }).client);
  assert.match(broken.problem!, /not complete/);
  const declined = claude({ stop: 'refusal' });
  assert.match((await put(declined.client)).problem!, /declined/);
  assert.equal(declined.sent.length, 1);
  const stopped = claude();
  assert.match((await put(stopped.client, { may: () => false })).problem!, /limit/);
  assert.equal(stopped.sent.length, 0);
  // What a model that stepped in used counts too, at the highest price when we have none for it.
  assert.equal(costOf('claude-opus-5-6', { input_tokens: 0, output_tokens: 0, iterations: [{ model: 'claude-opus-5-6', input_tokens: 1e6, output_tokens: 0 }, { model: 'someone', input_tokens: 1e6, output_tokens: 0 }] }), 14);
});

test('own steps count while they fit, and go with the recipe', () => {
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

test('the made-up Claude of the demo keeps every line of a step', () => {
  const { meals } = half('# The meal the user has open: Lunch [meal lunch] on 2026-03-04\nFoods, by key:\nr: 80 g dry, Rice [rice]\no: 2 g, Oil [oil]\nSteps:\n- Rice (cook_now, timer 720 s): Boil {r}\n- Plate (finish): Rice on a plate\n{o} on top\n\n# Pantry');
  assert.deepEqual(meals[0]!.steps!.map((s) => s.text), ['Boil {r}', 'Rice on a plate\n{o} on top Serve it on a small plate.']);
});

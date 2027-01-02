import { serve } from '@hono/node-server';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMissing, connect, differences, readAll } from '../scripts/records.ts';
import { createApp } from '../server/app.ts';
import { open } from '../server/plan.ts';
import { seed } from './fixtures.ts';
import { emptySql } from './sql.ts';

test('a backup restores everything into an empty app and never overwrites', async (t) => {
  const start = async (app: ReturnType<typeof open>) => {
    let server!: ReturnType<typeof serve>;
    const port = await new Promise<number>((ok) => (server = serve({ fetch: createApp(app, ['127.0.0.1']).fetch, port: 0, hostname: '127.0.0.1' }, (i) => ok(i.port))));
    const c = await connect(`http://127.0.0.1:${port}`);
    t.after(async () => {
      await c.close();
      server.close();
    });
    return c;
  };
  const old = open(emptySql());
  const full = old.store;
  seed(full);
  // A past meal whose recipe and ingredient were deleted afterwards
  full.saveIngredient({ id: 'tofu', name: 'Tofu', kcal: 120 }, null);
  full.saveRecipe({ id: 'fried-tofu', title: 'Fried tofu', items: [{ key: 't', ingredient_id: 'tofu', amount: 100, unit: 'g' }] }, null);
  old.plan.change([
    { kind: 'meal', id: 'past', data: { date: '2020-01-01', role: 'Lunch', recipe_id: 'fried-tofu' } },
    { kind: 'meal', id: 'next', data: { date: '2030-01-02', role: 'Dinner', recipe_id: 'egg-lentils', changes: [{ key: 'e', amount: 3 }], items: [{ key: 'x', ingredient_id: 'egg', amount: 1, unit: 'pc' }], steps: [{ text: 'Fry {e} and {added_x}.', phase: 'cook_now' }] } },
    { kind: 'meal', id: 'out', data: { date: '2030-01-02', role: 'Out', estimate: { kcal: 600 } } },
    { kind: 'day', id: '2030-01-02', data: { type: 'gym', note: 'prep' } },
    { kind: 'target', id: 'gym/2030-01-01', data: { kcal_max: 2000 } },
    { kind: 'rules', data: { text: 'low GI' } },
    { kind: 'eaten', id: 'past', data: { status: 'eaten', at: '2020-01-01T12:00:00.000Z' } },
    { kind: 'meal', id: 'older', data: { date: '2020-01-01', role: 'Dinner', recipe_id: 'egg-lentils' } },
    { kind: 'eaten', id: 'older', data: { status: 'eaten', at: '2020-01-01T19:00:00.000Z' } },
    { kind: 'meal_time', id: 'out', data: { time: '12:00', exact: true } },
    { kind: 'task', id: 'thaw', data: { date: '2030-01-02', title: 'Thaw', time: '08:00', important: true, status: 'done' } },
    { kind: 'stock', id: 'eggs', data: { ingredient_id: 'egg', amount: 6, unit: 'pc', place: 'fridge', use_by: '2030-01-09', rough: true, counted_at: '2019-12-30T12:00:00.000Z' } },
    { kind: 'stock', id: 'box', data: { component_id: 'cooked-lentils', amount: 60, place: 'freezer', reserve: true, batch_id: 'b' } },
    { kind: 'batch', id: 'b', data: { component_id: 'cooked-lentils', basis_g: 60, cooked_g: 130, cooked_at: '2019-12-30T12:00:00.000Z' } },
    { kind: 'supplement', id: 'zinc', data: { name: 'Zinc', amount: 2, unit: 'softgel', timing: 'fat', from_date: '2020-01-01', count: 40, counted_at: '2020-01-01T08:00:00.000Z', ordered_on: '2020-01-02' } },
    { kind: 'intake', id: 'zinc/2020-01-01', data: { status: 'taken', amount: 1, at: '2020-01-01T09:00:00.000Z' } },
    { kind: 'shopping', id: 'paste', data: { name: 'Toothpaste', packs: 1 } },
  ]);
  full.deleteRecipe('fried-tofu', 1);
  full.deleteIngredient('tofu', 1);
  const copy = open(emptySql());
  const empty = copy.store;
  const [from, to] = [await start(old), await start(copy)];

  const backup = JSON.parse(JSON.stringify(await readAll(from)));
  assert.equal(backup.ingredients.length, 3);
  assert.deepEqual(backup.recipes.map((r: { id: string }) => r.id), ['cooked-lentils', 'egg-lentils']); // components first
  assert.equal(backup.plan.eaten.find((e: { id: string }) => e.id === 'past').foods[0].amount, 100);
  // Backups from before the food log do not have it: such a meal keeps being calculated from the plan.
  delete backup.plan.eaten.find((e: { id: string }) => e.id === 'older').foods;
  // They also have a mark that is gone.
  for (const e of backup.plan.eaten) e.counted = false;
  assert.equal((await addMissing(to, backup)).added.length, 22);
  assert.deepEqual(differences(backup, await readAll(to)), []);
  assert.deepEqual(empty.viewRecipe('egg-lentils').macros_per_serving, full.viewRecipe('egg-lentils').macros_per_serving);

  for (const date of ['2020-01-01', '2030-01-02']) assert.deepEqual(copy.plan.week(date).days.map((d) => d.macros.totals), old.plan.week(date).days.map((d) => d.macros.totals));
  assert.equal(copy.plan.week('2020-01-01').days[2]!.macros.totals.kcal, 450);
  assert.deepEqual(copy.plan.export().eaten.map((e) => e.foods?.length ?? null), [null, 1]);
  assert.deepEqual(copy.plan.kitchen(), { ...old.plan.kitchen(), changes: copy.plan.kitchen().changes, items: copy.plan.kitchen().items, foods: copy.plan.kitchen().foods });
  assert.equal(copy.plan.kitchen().foods.find((f) => f.name === 'Egg')!.left!.amount, 4); // 6 counted, 2 eaten since
  assert.equal(empty.listRecipes().length, 2);
  assert.deepEqual(copy.plan.supplements().supplements[0]!.supply, { left: 39, doses: 19, low: false });

  assert.equal(copy.plan.meal('next').recipe.steps[0]!.text, 'Fry {e} and {added_x}.');

  empty.saveRecipe({ id: 'egg-lentils', notes: 'newer' }, 1);
  assert.equal((await addMissing(to, backup)).skipped.length, 22);
  assert.deepEqual(differences(backup, await readAll(to)), ['recipes egg-lentils: notes']);

  // Claude is told when steps name a food the meal does not have.
  const steps = (text: string) => to.call('change_plan', { reason: 'test', changes: [{ kind: 'meal', id: 'next', base_version: copy.plan.meal('next').version, data: { steps: [{ text, phase: 'cook_now' }] } }] });
  assert.match((await steps('Fry {x}.')).correct_now, /next name a food/);
  assert.equal((await steps('Fry {e} and {added_x}.')).correct_now, undefined);
});

test('a backup from before the sections is not different', () => {
  const records = (more: object) => ({ ingredients: [{ id: 'egg', name: 'Egg', ...more }], recipes: [] }) as unknown as Parameters<typeof differences>[0];
  assert.deepEqual(differences(records({}), records({ section: null })), []);
  assert.deepEqual(differences(records({}), records({ section: null, undated: false, sliced: false })), []);
  assert.deepEqual(differences(records({}), records({ section: 'dairy' })), ['ingredients egg: section']);
});

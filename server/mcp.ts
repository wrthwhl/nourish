// The Claude connector: the same functions as the API, described for Claude.
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { formatAmount } from '../shared/amounts.ts';
import type { MealMacros } from '../shared/plan.ts';
import { today } from '../shared/plan.ts';
import { NUTRIENTS, ingredientChange, planChangeSchema, recipeChange } from '../shared/schema.ts';
import { StoreError, type Store } from './db.ts';
import type { ChangeView, MealView, Plan } from './plan.ts';

const INSTRUCTIONS = `Nourish is Marco's kitchen app: recipes, components (recipes that make storable food), ingredient values and the weekly plan.
- Show Marco what you want to add or change and save only after his OK. Never delete without asking.
- Read a record before changing it and pass its version as base_version. If a save is refused as outdated, read again and keep the newer change.
- Never invent nutrition values. Leave unknown ones null and say so. Give the source.
- Macros are calculated. Do not write them into notes. Mention anything listed under gaps.
- Put {key} in step text instead of typed amounts, so amounts scale.
- Link shared batch food (cooked lentils, seared chicken) as a component instead of repeating its steps.
- Acid (yuzu, lime) goes in per serving, never into a batch. Greens, spinach, avocado and quark dollops go in at reheat or serving. Sear mushrooms dry, first.
- Weekly plan: read get_plan first. It holds the targets for gym and rest days and Marco's planning rules. Follow them, and use only these targets, not remembered ones.
- Marco decides about the plan. What you come up with yourself goes in as a suggestion (suggest_plan_change). Use change_plan only for what Marco asked for directly ("put dinner with friends on Thursday") or agreed to in this chat.
- A fact such as "3 eggs left" does not change the plan or a shopping list by itself. Check it against the plan. If it causes a problem, say so and suggest a change. If it is unclear what Marco means or wants, ask.
- Eating out or anything without a recipe or label: estimate the macros, save them as estimate, tell Marco the numbers and that they are estimated. Never use an estimate for food whose values are in Nourish, and never put estimates into ingredients.
- The plan is what is planned, not what was eaten.
- Known limit: Nourish runs on Cloudflare's free plan, meant for 10 ms of computing time per request. Some connector calls have taken up to 14 ms without being refused. If a call fails with a server error (such as 503 or Cloudflare error 1102), this may be why. For a read, try once more. For a save, read the record first to see whether it was saved. If it keeps failing, tell Marco and mention this limit instead of retrying.`;

const baseVersion = z.number().int().nullable().default(null).describe('version you read; leave out only for a new record');
const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const remove = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

function run(fn: () => unknown) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(fn()) }] };
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    return { isError: true, content: [{ type: 'text' as const, text: e.message }] };
  }
}

const rounded = (m: MealMacros) => Object.fromEntries(NUTRIENTS.map((n) => [n, Math.round(m.totals[n])]));
const gaps = (m: MealMacros) => m.gaps.map((g) => `${g.name}: ${g.reason}${g.nutrients.length && g.nutrients.length < NUTRIENTS.length ? ` (${g.nutrients.join(', ')})` : ''}`);
const amounts = (m: MealView) => m.recipe.items.map((it) => (it.amount === 0 ? `left out: ${m.recipe.names[it.key]}` : `${formatAmount(it.amount, it.unit)} ${m.recipe.names[it.key]}${it.state === 'as_sold' ? '' : ` (${it.state})`}`));
/** Leaves out what is empty, so a week stays short. */
const short = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
const forClaude = ({ id, version, role, recipe_id, servings, changes, items, estimate, note, recipe, macros }: MealView) => short({
  id, version, role, title: recipe.title, recipe_id, servings, changes, items: items.map(short), estimate: estimate && short(estimate), note,
  eaten: recipe_id ? amounts({ recipe } as MealView) : [], macros: rounded(macros),
});
const change = (c: ChangeView) => ({
  id: c.id, status: c.status, reason: c.reason, dates: c.dates, still_fits: c.current, other: c.other,
  meals: c.meals.map((m) => ({ id: m.id, date: m.date, before: m.before && amounts(m.before), after: m.after && amounts(m.after) })),
  day_totals: c.days.map((d) => ({ date: d.date, now: rounded(d.before.macros), then: rounded(d.after.macros), checks: d.after.checks })),
});
function planForClaude(plan: Plan, date: string) {
  const { from, days, changes } = plan.week(date);
  const { targets, rules, changes: more } = plan.planning();
  return {
    today: today(), week_from: from, rules, targets: targets.map(({ created_at, updated_at, ...t }) => t),
    days: days.map((d) => ({
      date: d.date, type: d.type, note: d.note, version: d.version, total: rounded(d.macros), checks: d.checks, gaps: gaps(d.macros),
      most_sodium_from: d.macros.sodium.map((s) => `${s.name} ${Math.round(s.sodium_mg)} mg`), meals: d.meals.map(forClaude),
    })),
    changes: [...changes, ...more].map(change),
  };
}

export function mcpHandler(store: Store, plan: Plan) {
  return createMcpHandler(() => {
    const server = new McpServer({ name: 'nourish', version: '0.1.0' }, { instructions: INSTRUCTIONS });

    server.registerTool('list_recipes', { description: 'List all recipes and components (id and title).', annotations: read }, async () =>
      run(() => store.listRecipes()));

    server.registerTool('get_recipe', {
      description: 'Read one recipe with amounts, steps, version and calculated macros per serving. gaps names what could not be counted.',
      inputSchema: z.object({ id: z.string() }), annotations: read,
    }, async ({ id }) => run(() => store.viewRecipe(id)));

    server.registerTool('save_recipe', {
      description: 'Create or change a recipe. Send only the fields that change; items and steps are replaced as whole lists. Ingredients and components must exist first.',
      inputSchema: z.object({ base_version: baseVersion, recipe: recipeChange }), annotations: write,
    }, async ({ base_version, recipe }) => run(() => store.saveRecipe(recipe, base_version)));

    server.registerTool('delete_recipe', {
      description: 'Remove a recipe. Only after Marco said yes. Refused while other recipes use it.',
      inputSchema: z.object({ id: z.string(), base_version: z.number().int() }), annotations: remove,
    }, async ({ id, base_version }) => run(() => (store.deleteRecipe(id, base_version), { deleted: id })));

    server.registerTool('list_ingredients', {
      description: 'List ingredients with values per 100 g, source, version and where they are used. Check here before creating one, to avoid duplicates.',
      inputSchema: z.object({ search: z.string().optional().describe('part of the name') }), annotations: read,
    }, async ({ search }) => run(() => {
      const q = search?.toLowerCase();
      return store.listIngredients().filter((i) => !q || i.name.toLowerCase().includes(q) || i.id.includes(q));
    }));

    server.registerTool('save_ingredient', {
      description: 'Create or change an ingredient. Send only the fields that change.',
      inputSchema: z.object({ base_version: baseVersion, ingredient: ingredientChange }), annotations: write,
    }, async ({ base_version, ingredient }) => run(() => store.saveIngredient(ingredient, base_version)));

    server.registerTool('delete_ingredient', {
      description: 'Remove an ingredient. Only after Marco said yes. Refused while a recipe uses it.',
      inputSchema: z.object({ id: z.string(), base_version: z.number().int() }), annotations: remove,
    }, async ({ id, base_version }) => run(() => (store.deleteIngredient(id, base_version), { deleted: id })));

    server.registerTool('get_plan', {
      description: 'Read the week that contains a date: meals with amounts and macros, day totals against the targets, planning rules, open suggestions and your earlier changes. Meals and days carry the version needed for a change.',
      inputSchema: z.object({ date: z.iso.date().optional().describe('any day of the week; default today') }), annotations: read,
    }, async ({ date }) => run(() => planForClaude(plan, date ?? today())));

    const changeInput = z.object({
      reason: z.string().min(1).describe('one short sentence, shown to Marco'),
      changes: z.array(planChangeSchema).min(1).describe('saved together or not at all'),
    });
    server.registerTool('suggest_plan_change', {
      description: 'Suggest changes to meals, days (gym or rest, note), targets or planning rules. Nothing changes until Marco accepts. Returns the effect on the day totals.',
      inputSchema: changeInput, annotations: write,
    }, async ({ reason, changes }) => run(() => change(plan.propose(changes, reason, false))));

    server.registerTool('change_plan', {
      description: 'Change the plan now. Only for what Marco asked for directly or agreed to in this chat, otherwise use suggest_plan_change. Marco sees it marked as your change and can undo it.',
      inputSchema: changeInput, annotations: write,
    }, async ({ reason, changes }) => run(() => change(plan.propose(changes, reason, true))));

    server.registerTool('resolve_plan_change', {
      description: 'Accept or decline an open suggestion, or undo a change you made. Only after Marco said so.',
      inputSchema: z.object({ id: z.string(), action: z.enum(['accept', 'decline', 'undo']) }), annotations: write,
    }, async ({ id, action }) => run(() => change(plan.resolve(id, action))));

    server.registerTool('export_plan', { description: 'For the backup script only: the whole plan as stored. Use get_plan to read it.', annotations: read }, async () =>
      run(() => plan.export()));

    return server;
  });
}

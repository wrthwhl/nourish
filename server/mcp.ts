// The Claude connector: the same functions as the API, described for Claude.
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { ingredientChange, recipeChange } from '../shared/schema.ts';
import { StoreError, type Store } from './db.ts';

const INSTRUCTIONS = `Nourish is Marco's kitchen app: recipes, components (recipes that make storable food) and ingredient values.
- Show Marco what you want to add or change and save only after his OK. Never delete without asking.
- Read a record before changing it and pass its version as base_version. If a save is refused as outdated, read again and keep the newer change.
- Never invent nutrition values. Leave unknown ones null and say so. Give the source.
- Macros are calculated. Do not write them into notes. Mention anything listed under gaps.
- Put {key} in step text instead of typed amounts, so amounts scale.
- Link shared batch food (cooked lentils, seared chicken) as a component instead of repeating its steps.
- Acid (yuzu, lime) goes in per serving, never into a batch. Greens, spinach, avocado and quark dollops go in at reheat or serving. Sear mushrooms dry, first.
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

export function mcpHandler(store: Store) {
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

    return server;
  });
}

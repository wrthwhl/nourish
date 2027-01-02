// Reads and adds records through the connector address (/mcp), the same way for the Mac, the NAS and Cloudflare.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const settings = new URL('../wrangler.live.jsonc', import.meta.url);
const host = existsSync(settings) && readFileSync(settings, 'utf8').match(/"HOST":\s*"([^"]+)"/)?.[1];
/** Address of the live app, from the private settings file. Undefined without one. */
export const LIVE = host ? `https://${host}` : undefined;
export const KEYCHAIN = 'nourish-mac-key';
type Rec = { id: string; [field: string]: any };
export type PlanRecords = { days: Rec[]; meals: Rec[]; targets: Rec[]; rules: Rec | null; eaten?: Rec[]; tasks?: Rec[]; times?: Rec[]; supplements?: Rec[]; intakes?: Rec[]; batches?: Rec[]; stock?: Rec[]; shopping?: Rec[]; deleted: { ingredients: Rec[]; recipes: Rec[] } };
/** Drafts and older backups have no plan. */
export type Records = { ingredients: Rec[]; recipes: Rec[]; plan?: PlanRecords };
type Fetch = typeof fetch;

/** The Mac's own key is only ever sent to the live app. */
function macKey(url: string): string | undefined {
  if (!LIVE || new URL(url).origin !== LIVE) return undefined;
  return execFileSync('security', ['find-generic-password', '-s', KEYCHAIN, '-w'], { encoding: 'utf8' }).trim();
}

export async function connect(url: string, { key = macKey(url), fetch }: { key?: string; fetch?: Fetch } = {}) {
  const client = new Client({ name: 'nourish-scripts', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', url), {
    fetch, requestInit: { headers: key ? { authorization: `Bearer ${key}` } : {} },
  }));
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const text = (r.content as { text: string }[])[0]!.text;
    if (r.isError) throw new Error(`${name}: ${text}`);
    return JSON.parse(text);
  };
  const { tools } = await client.listTools();
  return { call, hasPlan: tools.some((t) => t.name === 'export_plan'), close: () => client.close() };
}
export type Connection = Awaited<ReturnType<typeof connect>>;

/** Everything in the app. Calculated fields are left out, components come before the recipes that use them. */
export async function readAll({ call, hasPlan }: Connection): Promise<Records> {
  const ingredients = ((await call('list_ingredients')) as Rec[]).map(({ used_in, ...i }) => i as Rec);
  const recipes: Rec[] = [];
  for (const { id } of (await call('list_recipes')) as Rec[]) {
    const { names, macros_per_serving, used_in, ...r } = await call('get_recipe', { id });
    recipes.push(r);
  }
  return { ingredients, recipes: componentsFirst(recipes), ...(hasPlan && { plan: await call('export_plan') }) };
}

export function componentsFirst(recipes: Rec[]): Rec[] {
  const out: Rec[] = [];
  const visit = (r: Rec) => {
    if (out.includes(r)) return;
    for (const id of parts(r)) {
      const part = recipes.find((x) => x.id === id);
      if (part && part !== r) visit(part);
    }
    out.push(r);
  };
  recipes.forEach(visit);
  return out;
}
const parts = (r: Rec): string[] => [...(r.items ?? []).map((i: Rec) => i.component_id), ...(r.steps ?? []).flatMap((s: Rec) => s.components ?? [])].filter(Boolean);

/** Adds what is missing. Existing records are skipped, never overwritten. */
export async function addMissing(to: Connection, records: Records): Promise<{ added: string[]; skipped: string[] }> {
  const added: string[] = [];
  const skipped: string[] = [];
  for (const [kind, list, save, field] of [['ingredients', 'list_ingredients', 'save_ingredient', 'ingredient'], ['recipes', 'list_recipes', 'save_recipe', 'recipe']] as const) {
    const there = new Set(((await to.call(list)) as Rec[]).map((r) => r.id));
    for (const record of kind === 'recipes' ? componentsFirst(records.recipes) : records.ingredients) {
      if (there.has(record.id)) skipped.push(record.id);
      else {
        await to.call(save, { [field]: record });
        added.push(record.id);
      }
    }
  }
  if (records.plan) await addPlan(to, records.plan, added, skipped);
  return { added, skipped };
}

async function addPlan(to: Connection, plan: PlanRecords, added: string[], skipped: string[]) {
  const there: PlanRecords = await to.call('export_plan');
  const changes: { kind: string; id: string; data: object }[] = [];
  const add = (kind: string, list: Rec[], existing: Rec[]) => {
    for (const { version, created_at, updated_at, id, ...data } of list) {
      if (existing.some((r) => r.id === id)) skipped.push(`${kind} ${id}`);
      else changes.push({ kind, id, data });
    }
  };
  add('target', plan.targets, there.targets);
  add('rules', plan.rules ? [plan.rules] : [], there.rules ? [there.rules] : []);
  add('day', plan.days, there.days);
  add('meal', plan.meals, there.meals);
  add('eaten', noFoods(plan.eaten), there.eaten ?? []);
  add('meal_time', plan.times ?? [], there.times ?? []);
  add('task', plan.tasks ?? [], there.tasks ?? []);
  // Recipes that were deleted, but that past meals still use: add them, then delete them again.
  const has = async (list: string) => new Set(((await to.call(list)) as Rec[]).map((r) => r.id));
  const [ingredients, recipes] = [await has('list_ingredients'), await has('list_recipes')];
  const again = { ingredients: plan.deleted.ingredients.filter((i) => !ingredients.has(i.id)), recipes: componentsFirst(plan.deleted.recipes).filter((r) => !recipes.has(r.id)) };
  for (const ingredient of again.ingredients) await to.call('save_ingredient', { ingredient });
  for (const recipe of again.recipes) await to.call('save_recipe', { recipe });
  for (let i = 0; i < changes.length; i += 25) await to.call('change_plan', { reason: 'Restored from a copy', changes: changes.slice(i, i + 25) });
  for (const { id } of again.recipes.toReversed()) await to.call('delete_recipe', { id, base_version: (await to.call('get_recipe', { id })).version });
  for (const { id } of again.ingredients) await to.call('delete_ingredient', { id, base_version: ((await to.call('list_ingredients', { search: id })) as Rec[]).find((i) => i.id === id)!.version });
  const meals = changes.splice(0);
  add('supplement', plan.supplements ?? [], there.supplements ?? []);
  // Their supplement and day are in the id.
  add('intake', (plan.intakes ?? []).map(({ supplement_id, date, ...i }) => i as Rec), there.intakes ?? []);
  for (let i = 0; i < changes.length; i += 25) await to.call('change_supplements', { reason: 'Restored from a copy', changes: changes.slice(i, i + 25) });
  meals.push(...changes.splice(0));
  add('batch', plan.batches ?? [], there.batches ?? []);
  add('stock', plan.stock ?? [], there.stock ?? []);
  add('shopping', plan.shopping ?? [], there.shopping ?? []);
  for (let i = 0; i < changes.length; i += 25) await to.call('change_stock', { reason: 'Restored from a copy', changes: changes.slice(i, i + 25) });
  added.push(...[...meals, ...changes].map((c) => `${c.kind} ${c.id}`));
}

/** Older backups do not know what was eaten. Say so, or the app would keep what is planned now. Their mark "counted" is gone. */
const noFoods = (eaten: Rec[] = []) => eaten.map(({ counted, ...e }): Rec => ({ foods: null, ...e }) as unknown as Rec);

/** Older backups know no dishes in portions. */
const noDish = (r: Rec): Rec => (r.component ? { ...r, component: { dish: false, ...(r.component as object) } } : r);

/** Older backups know no sections of the shop, and no food without dates or in slices. */
const noSection = (i: Rec): Rec => ({ section: null, undated: false, sliced: false, ...i });

/** Compares content, not versions and dates. Names every record that is missing or different. */
export function differences(a: Records, b: Records): string[] {
  const out: string[] = [];
  const lists = ({ ingredients, recipes, plan }: Records): Record<string, Rec[]> => ({
    ingredients: ingredients.map(noSection), recipes: recipes.map(noDish), ...(a.plan && b.plan && plan && { days: plan.days, meals: plan.meals.map((m) => ({ also_cook: [], steps: null, ...m })), targets: plan.targets, rules: plan.rules ? [plan.rules] : [], eaten: noFoods(plan.eaten), tasks: (plan.tasks ?? []).map((t) => ({ cook: null, ...t })), times: plan.times ?? [], supplements: plan.supplements ?? [], intakes: plan.intakes ?? [], batches: (plan.batches ?? []).map((b) => ({ items: null, ...b })), stock: (plan.stock ?? []).map((s) => ({ batch_id: null, best_before: false, date_guess: false, ...s })), shopping: plan.shopping ?? [], 'deleted ingredients': plan.deleted.ingredients.map(noSection), 'deleted recipes': plan.deleted.recipes.map(noDish) }),
  });
  const [la, lb] = [lists(a), lists(b)];
  for (const kind of Object.keys(la)) {
    for (const id of new Set([...la[kind]!, ...lb[kind]!].map((r) => r.id))) {
      const [x, y] = [la, lb].map((s) => content(s[kind]!.find((r) => r.id === id)));
      if (!x || !y) out.push(`${kind} ${id}: only in the ${x ? 'first' : 'second'}`);
      else if (!isDeepStrictEqual(x, y)) out.push(`${kind} ${id}: ${Object.keys({ ...x, ...y }).filter((k) => !isDeepStrictEqual(x[k], y[k])).join(', ')}`);
    }
  }
  return out;
}
function content(r?: Rec) {
  if (!r) return undefined;
  const { version, created_at, updated_at, ...rest } = r;
  return rest as Rec;
}

export async function source(from: string): Promise<Records> {
  if (!/^https?:/.test(from)) return JSON.parse(readFileSync(from, 'utf8'));
  const c = await connect(from);
  try {
    return await readAll(c);
  } finally {
    await c.close();
  }
}

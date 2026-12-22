// Reads and adds records through the connector address (/mcp), the same way for the Mac, the NAS and Cloudflare.
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

export const LIVE = 'https://nourish.example.com';
export const KEYCHAIN = 'nourish-mac-key';
type Rec = { id: string; [field: string]: any };
export type Records = { ingredients: Rec[]; recipes: Rec[] };
type Fetch = typeof fetch;

/** The Mac's own key is only ever sent to the live app. */
function macKey(url: string): string | undefined {
  if (new URL(url).origin !== LIVE) return undefined;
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
  return { call, close: () => client.close() };
}
export type Connection = Awaited<ReturnType<typeof connect>>;

/** Everything in the app. Calculated fields are left out, components come before the recipes that use them. */
export async function readAll({ call }: Connection): Promise<Records> {
  const ingredients = ((await call('list_ingredients')) as Rec[]).map(({ used_in, ...i }) => i as Rec);
  const recipes: Rec[] = [];
  for (const { id } of (await call('list_recipes')) as Rec[]) {
    const { names, macros_per_serving, used_in, ...r } = await call('get_recipe', { id });
    recipes.push(r);
  }
  return { ingredients, recipes: componentsFirst(recipes) };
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
  return { added, skipped };
}

/** Compares content, not versions and dates. Names every record that is missing or different. */
export function differences(a: Records, b: Records): string[] {
  const out: string[] = [];
  for (const kind of ['ingredients', 'recipes'] as const) {
    for (const id of new Set([...a[kind], ...b[kind]].map((r) => r.id))) {
      const [x, y] = [a, b].map((s) => content(s[kind].find((r) => r.id === id)));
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

// Opens the database and does all reading and writing. The API and the Claude connector both go through here.
import { mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type * as z from 'zod';
import { recipeMacros, servingMacros, type Lookup, type Macros } from '../shared/macros.ts';
import { INGREDIENT_DEFAULTS, RECIPE_DEFAULTS, ingredientSchema, recipeSchema, type Ingredient, type Item, type Recipe, type RecipeData, type Step } from '../shared/schema.ts';

export class StoreError extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) {
    super(message);
    this.status = status;
  }
}

type Row = Record<string, any>;
/** Only the fields that change, plus the id. Checked against the full schema after merging. */
type Change = { id: string; [field: string]: unknown };
export type RecipeSummary = { id: string; title: string; is_component: boolean; updated_at: string };
export type RecipeView = Recipe & { macros_per_serving: Macros; names: Record<string, string>; used_in: { id: string; title: string }[] };
export type IngredientView = Ingredient & { used_in: { id: string; title: string }[] };

export class Store {
  db: DatabaseSync;

  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  }

  close() {
    this.db.close();
  }

  // ---------- ingredients ----------

  listIngredients(): IngredientView[] {
    const uses = this.all(`SELECT DISTINCT i.ingredient_id AS iid, r.id, r.title FROM recipe_items i JOIN recipes r ON r.id = i.recipe_id
      WHERE i.deleted_at IS NULL AND r.deleted_at IS NULL AND i.ingredient_id IS NOT NULL ORDER BY r.title`);
    return this.all('SELECT * FROM ingredients WHERE deleted_at IS NULL ORDER BY name COLLATE NOCASE').map((r) => ({
      ...clean<Ingredient>(r),
      used_in: uses.filter((u) => u.iid === r.id).map((u) => ({ id: u.id, title: u.title })),
    }));
  }

  getIngredient(id: string): Ingredient | undefined {
    const row = this.one('SELECT * FROM ingredients WHERE id = ? AND deleted_at IS NULL', id);
    return row && clean<Ingredient>(row);
  }

  /** base_version is the version the change is based on, or null for a new ingredient. */
  saveIngredient(change: Change, base_version: number | null): Ingredient {
    return this.tx(() => {
      const old = this.getIngredient(change.id);
      const version = this.nextVersion('ingredients', change.id, base_version, old?.name ?? change.id);
      const data = parse(ingredientSchema, { ...INGREDIENT_DEFAULTS, ...old, ...change });
      this.put('ingredients', { ...data, version });
      return this.getIngredient(data.id)!;
    });
  }

  deleteIngredient(id: string, base_version: number) {
    this.tx(() => {
      const ing = this.getIngredient(id);
      if (!ing) throw new StoreError(404, `No ingredient "${id}"`);
      this.nextVersion('ingredients', id, base_version, ing.name);
      const used = this.listIngredients().find((i) => i.id === id)!.used_in;
      if (used.length) throw new StoreError(409, `${ing.name} is used in: ${used.map((u) => u.title).join(', ')}`);
      this.markDeleted('ingredients', id);
      this.db.prepare('UPDATE ingredients SET version = version + 1 WHERE id = ?').run(id);
    });
  }

  // ---------- recipes ----------

  listRecipes(): RecipeSummary[] {
    return this.all(`SELECT r.id, r.title, r.updated_at, c.id AS cid FROM recipes r
      LEFT JOIN components c ON c.id = r.id AND c.deleted_at IS NULL
      WHERE r.deleted_at IS NULL ORDER BY r.title COLLATE NOCASE`).map((r) => ({
      id: r.id, title: r.title, is_component: r.cid !== null, updated_at: r.updated_at,
    }));
  }

  getRecipe(id: string): Recipe | undefined {
    const r = this.one('SELECT * FROM recipes WHERE id = ? AND deleted_at IS NULL', id);
    if (!r) return undefined;
    const c = this.one('SELECT * FROM components WHERE id = ? AND deleted_at IS NULL', id);
    const items = this.all('SELECT * FROM recipe_items WHERE recipe_id = ? AND deleted_at IS NULL ORDER BY position', id);
    const steps = this.all('SELECT * FROM steps WHERE recipe_id = ? AND deleted_at IS NULL ORDER BY position', id);
    const links = this.all(`SELECT sc.step_id, sc.component_id FROM step_components sc JOIN steps s ON s.id = sc.step_id
      WHERE s.recipe_id = ? AND sc.deleted_at IS NULL ORDER BY sc.component_id`, id);
    return {
      id: r.id, title: r.title, concept: r.concept, notes: r.notes, base_servings: r.base_servings,
      component: c ? { basis: c.basis, main_item: c.main_item, fridge_days: c.fridge_days, freezer: !!c.freezer, thaw: c.thaw, reheat: c.reheat } : null,
      items: items.map((i) => clean<Item>(i, 'id', 'recipe_id', 'position', 'created_at', 'updated_at')),
      steps: steps.map((s): Step => ({
        title: s.title, text: s.text, phase: s.phase, timer_s: s.timer_s,
        components: links.filter((l) => l.step_id === s.id).map((l) => l.component_id),
      })),
      version: r.version, created_at: r.created_at, updated_at: r.updated_at,
    };
  }

  viewRecipe(id: string): RecipeView {
    const recipe = this.getRecipe(id);
    if (!recipe) throw new StoreError(404, `No recipe "${id}"`);
    const names: Record<string, string> = {};
    for (const it of recipe.items) names[it.key] = it.component_id ? this.getRecipe(it.component_id)!.title : this.getIngredient(it.ingredient_id!)!.name;
    return { ...recipe, names, macros_per_serving: servingMacros(recipe, this.lookup), used_in: this.usedIn(id) };
  }

  saveRecipe(change: Change, base_version: number | null): RecipeView {
    return this.tx(() => {
      const old = this.getRecipe(change.id);
      const version = this.nextVersion('recipes', change.id, base_version, old?.title ?? change.id);
      const data = parse(recipeSchema, { ...RECIPE_DEFAULTS, ...old, ...change });
      this.checkLinks(data);
      const { id, title, concept, notes, base_servings } = data;
      this.put('recipes', { id, title, concept, notes, base_servings, version });
      if (data.component) this.put('components', { id, ...data.component, freezer: data.component.freezer ? 1 : 0 });
      else this.markDeleted('components', id);

      this.replace('recipe_items', 'recipe_id = ?', id, data.items.map((it, position) => ({ id: `${id}/${it.key}`, recipe_id: id, position, ...it })));
      this.replace('steps', 'recipe_id = ?', id, data.steps.map(({ components, ...s }, position) => ({ id: `${id}/${position}`, recipe_id: id, position, ...s })));
      this.replace('step_components', 'step_id IN (SELECT id FROM steps WHERE recipe_id = ?)', id,
        data.steps.flatMap((s, i) => [...new Set(s.components)].map((c) => ({ id: `${id}/${i}/${c}`, step_id: `${id}/${i}`, component_id: c }))));
      return this.viewRecipe(id);
    });
  }

  deleteRecipe(id: string, base_version: number) {
    this.tx(() => {
      const r = this.getRecipe(id);
      if (!r) throw new StoreError(404, `No recipe "${id}"`);
      this.nextVersion('recipes', id, base_version, r.title);
      const used = this.usedIn(id);
      if (used.length) throw new StoreError(409, `${r.title} is used in: ${used.map((u) => u.title).join(', ')}`);
      this.markDeleted('recipes', id);
      this.markDeleted('components', id);
      this.db.prepare('UPDATE recipes SET version = version + 1 WHERE id = ?').run(id);
    });
  }

  lookup: Lookup = { ingredient: (id) => this.getIngredient(id), recipe: (id) => this.getRecipe(id) };

  /** Other recipes that link to this one as a component. */
  private usedIn(id: string) {
    return this.all(`SELECT id, title FROM recipes WHERE deleted_at IS NULL AND id <> ?1 AND (
        id IN (SELECT recipe_id FROM recipe_items WHERE component_id = ?1 AND deleted_at IS NULL)
        OR id IN (SELECT s.recipe_id FROM step_components sc JOIN steps s ON s.id = sc.step_id
                  WHERE sc.component_id = ?1 AND sc.deleted_at IS NULL)) ORDER BY title`, id) as { id: string; title: string }[];
  }

  private checkLinks(data: RecipeData) {
    if (!data.component) {
      const used = this.usedIn(data.id);
      if (used.length) throw new StoreError(409, `${data.title} must stay a component, it is used in: ${used.map((u) => u.title).join(', ')}`);
    }
    for (const it of data.items) {
      if (it.ingredient_id && !this.getIngredient(it.ingredient_id)) throw new StoreError(400, `No ingredient "${it.ingredient_id}". Save it first.`);
      if (it.component_id) this.needComponent(it.component_id, data);
    }
    for (const s of data.steps) for (const c of s.components) this.needComponent(c, data);
    const look: Lookup = { ...this.lookup, recipe: (id) => (id === data.id ? data : this.getRecipe(id)) };
    if (recipeMacros(data, look).gaps.some((g) => g.reason === 'contains itself')) throw new StoreError(400, 'A component cannot contain itself');
  }

  private needComponent(id: string, data: RecipeData) {
    if (id === data.id ? !data.component : !this.getRecipe(id)?.component) throw new StoreError(400, `"${id}" is not a component. Save it first.`);
  }

  // ---------- backup ----------

  /** Writes one copy per day into the folder and keeps the newest `keep`. */
  backup(folder: string, day = new Date().toISOString().slice(0, 10), keep = 14): string {
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `nourish-${day}.db`);
    rmSync(file, { force: true });
    this.db.prepare('VACUUM INTO ?').run(file);
    const old = readdirSync(folder).filter((f) => /^nourish-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -keep);
    for (const f of old) rmSync(join(folder, f));
    return file;
  }

  // ---------- helpers ----------

  private all(sql: string, ...args: any[]): Row[] {
    return this.db.prepare(sql).all(...args) as Row[];
  }
  private one(sql: string, ...args: any[]): Row | undefined {
    return this.db.prepare(sql).get(...args) as Row | undefined;
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Refuses a save that is based on an outdated version. */
  private nextVersion(table: 'recipes' | 'ingredients', id: string, base: number | null, name: string): number {
    const row = this.one(`SELECT version, deleted_at FROM ${table} WHERE id = ?`, id);
    if (!row || row.deleted_at) {
      if (base !== null) throw new StoreError(404, `"${id}" does not exist. Leave out base_version to create it.`);
      return (row?.version ?? 0) + 1;
    }
    if (base === null) throw new StoreError(409, `"${id}" already exists (version ${row.version}). Read it first, then save with base_version.`);
    if (base !== row.version) throw new StoreError(409, `${name} was changed meanwhile: your change is based on version ${base}, it is now at ${row.version}. Read it again.`);
    return row.version + 1;
  }

  /** Inserts or updates a row. updated_at only moves when something changed. */
  private put(table: string, row: Row) {
    const now = new Date().toISOString();
    const old = this.one(`SELECT * FROM ${table} WHERE id = ?`, row.id);
    const cols = Object.keys(row);
    if (!old) {
      const all = [...cols, 'created_at', 'updated_at'];
      this.db.prepare(`INSERT INTO ${table} (${all.map(quote).join(', ')}) VALUES (${all.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]), now, now);
    } else if (old.deleted_at || cols.some((c) => old[c] !== row[c])) {
      this.db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${quote(c)} = ?`).join(', ')}, updated_at = ?, deleted_at = NULL WHERE id = ?`).run(...cols.map((c) => row[c]), now, row.id);
    }
  }

  private replace(table: string, where: string, arg: string, rows: Row[]) {
    const keep = new Set(rows.map((r) => r.id));
    for (const old of this.all(`SELECT id FROM ${table} WHERE deleted_at IS NULL AND ${where}`, arg)) if (!keep.has(old.id)) this.markDeleted(table, old.id);
    for (const r of rows) this.put(table, r);
  }

  private markDeleted(table: string, id: string) {
    const now = new Date().toISOString();
    this.db.prepare(`UPDATE ${table} SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`).run(now, now, id);
  }
}

const quote = (c: string) => `"${c}"`;

function clean<T>(row: Row, ...drop: string[]): T {
  const out = { ...row };
  for (const k of drop.length ? [...drop, 'deleted_at'] : ['deleted_at']) delete out[k];
  return out as T;
}

function parse<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  throw new StoreError(400, r.error.issues.map((i) => `${i.path.join('.') || 'record'}: ${i.message}`).join('; '));
}

// Opens the database and does all reading and writing. The API and the Claude connector both go through here.
import { formatAmount } from '../shared/amounts.ts';
import { isDish, recipeMacros, servingMacros, type Lookup, type Macros } from '../shared/macros.ts';
import { INGREDIENT_DEFAULTS, LINE, RECIPE_DEFAULTS, ingredientSchema, recipeSchema, type Ingredient, type Item, type Recipe, type RecipeData, type Step } from '../shared/schema.ts';
import { today } from '../shared/plan.ts';
import { StoreError, Tables, clean, parse, type Row } from './tables.ts';

export { StoreError, type Sql } from './tables.ts';

/** Only the fields that change, plus the id. Checked against the full schema after merging. */
type Change = { id: string; [field: string]: unknown };
export type RecipeSummary = { id: string; title: string; is_component: boolean; updated_at: string };
export type RecipeView = Recipe & { macros_per_serving: Macros; names: Record<string, string>; used_in: { id: string; title: string }[] };
export type IngredientView = Ingredient & { used_in: { id: string; title: string }[] };

const INGREDIENTS = `SELECT i.*, s.section, u.id IS NOT NULL AS undated, w.id IS NOT NULL AS sliced FROM ingredients i LEFT JOIN shop_sections s ON s.id = i.id AND s.deleted_at IS NULL
  LEFT JOIN undated_foods u ON u.id = i.id AND u.deleted_at IS NULL LEFT JOIN sliced_foods w ON w.id = i.id AND w.deleted_at IS NULL`;
const ingredientOf = (r: Row): Ingredient => ({ ...clean<Ingredient>(r), undated: !!r.undated, sliced: !!r.sliced });
/** The mark stays with a deleted component, because past meals still count it. */
const COMPONENTS = 'SELECT c.*, d.id IS NOT NULL AS dish FROM components c LEFT JOIN dishes d ON d.id = c.id AND d.deleted_at IS NULL';

export class Store extends Tables {
  // ---------- ingredients ----------

  listIngredients(): IngredientView[] {
    const uses = this.all(`SELECT DISTINCT i.ingredient_id AS iid, r.id, r.title FROM recipe_items i JOIN recipes r ON r.id = i.recipe_id
      WHERE i.deleted_at IS NULL AND r.deleted_at IS NULL AND i.ingredient_id IS NOT NULL ORDER BY r.title`);
    return this.all(`${INGREDIENTS} WHERE i.deleted_at IS NULL ORDER BY i.name COLLATE NOCASE`).map((r) => ({
      ...ingredientOf(r),
      used_in: uses.filter((u) => u.iid === r.id).map((u) => ({ id: u.id, title: u.title })),
    }));
  }

  /** Past meals may use deleted records, so the plan asks for those too. */
  getIngredient(id: string, evenDeleted = false): Ingredient | undefined {
    const row = this.one(`${INGREDIENTS} WHERE i.id = ?`, id);
    return row && (evenDeleted || !row.deleted_at) ? ingredientOf(row) : undefined;
  }

  /** All at once, for calculating a whole week. */
  everyIngredient = this.kept('recipeWrites', () => new Map(this.all(INGREDIENTS).map((r) => [r.id as string, ingredientOf(r)])));

  /** base_version is the version the change is based on, or null for a new ingredient. */
  saveIngredient(change: Change, base_version: number | null): Ingredient {
    return this.tx(() => {
      const old = this.getIngredient(change.id);
      const version = this.nextVersion('ingredients', change.id, base_version, old?.name ?? change.id);
      const { section, undated, sliced, ...data } = parse(ingredientSchema, { ...INGREDIENT_DEFAULTS, ...old, ...change });
      if (sliced && !data.g_per_pc) throw new StoreError(400, `${data.name}: enter what one slice weighs, or it cannot be planned in whole slices`);
      this.put('ingredients', { ...data, version });
      if (section) this.put('shop_sections', { id: data.id, section });
      else this.markDeleted('shop_sections', data.id);
      if (undated) this.put('undated_foods', { id: data.id });
      else this.markDeleted('undated_foods', data.id);
      if (sliced) this.put('sliced_foods', { id: data.id });
      else this.markDeleted('sliced_foods', data.id);
      return this.getIngredient(data.id)!;
    });
  }

  /** Food that so far only has a name. Runs inside the change that needs it. */
  newFood(name: string): Ingredient {
    const same = this.one('SELECT id FROM ingredients WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL', name);
    if (same) return this.getIngredient(same.id)!;
    const base = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'food';
    let id = base;
    for (let n = 2; this.one('SELECT id FROM ingredients WHERE id = ?', id); n++) id = `${base}-${n}`;
    const { section, undated, sliced, ...data } = parse(ingredientSchema, { ...INGREDIENT_DEFAULTS, id, name });
    this.put('ingredients', { ...data, version: 1 });
    return this.getIngredient(id)!;
  }

  deleteIngredient(id: string, base_version: number) {
    this.tx(() => {
      const ing = this.getIngredient(id);
      if (!ing) throw new StoreError(404, `No ingredient "${id}"`);
      this.nextVersion('ingredients', id, base_version, ing.name);
      const used = this.listIngredients().find((i) => i.id === id)!.used_in;
      if (used.length) throw new StoreError(409, `${ing.name} is used in: ${used.map((u) => u.title).join(', ')}`);
      this.notPlanned(id, ing.name);
      if (this.one('SELECT id FROM stock WHERE ingredient_id = ?1 AND deleted_at IS NULL UNION SELECT id FROM shopping WHERE ingredient_id = ?1 AND deleted_at IS NULL', id)) throw new StoreError(409, `${ing.name} is in the stock or on the shopping list`);
      this.markDeleted('ingredients', id);
      this.sql.all('UPDATE ingredients SET version = version + 1 WHERE id = ?', id);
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

  getRecipe(id: string, evenDeleted = false): Recipe | undefined {
    const r = this.one('SELECT * FROM recipes WHERE id = ?', id);
    if (!r || (r.deleted_at && !evenDeleted)) return undefined;
    // A component deleted together with its recipe still counts for past meals.
    const c = this.one(`${COMPONENTS} WHERE c.id = ?1 AND (c.deleted_at IS NULL OR c.deleted_at >= ?2)`, id, r.deleted_at ?? '9');
    const items = this.all('SELECT * FROM recipe_items WHERE recipe_id = ? AND deleted_at IS NULL ORDER BY position', id);
    const steps = this.all('SELECT * FROM steps WHERE recipe_id = ? AND deleted_at IS NULL ORDER BY position', id);
    const links = this.all(`SELECT sc.step_id, sc.component_id FROM step_components sc JOIN steps s ON s.id = sc.step_id
      WHERE s.recipe_id = ? AND sc.deleted_at IS NULL ORDER BY sc.component_id`, id);
    return this.fullRecipe(r, c, items, steps, links, this.all('SELECT * FROM step_work WHERE recipe_id = ? AND deleted_at IS NULL', id), this.all('SELECT * FROM item_ranges WHERE recipe_id = ? AND deleted_at IS NULL', id));
  }

  /** All with seven queries, deleted ones too. One by one would take too much computing time on Cloudflare. */
  everyRecipe = this.kept('recipeWrites', (): Map<string, Recipe> => {
    const by = (key: string, sql: string) => Map.groupBy(this.all(sql), (r) => r[key] as string);
    const components = new Map(this.all(COMPONENTS).map((c) => [c.id as string, c]));
    const items = by('recipe_id', 'SELECT * FROM recipe_items WHERE deleted_at IS NULL ORDER BY position');
    const steps = by('recipe_id', 'SELECT * FROM steps WHERE deleted_at IS NULL ORDER BY position');
    const links = by('recipe_id', 'SELECT s.recipe_id, sc.step_id, sc.component_id FROM step_components sc JOIN steps s ON s.id = sc.step_id WHERE sc.deleted_at IS NULL ORDER BY sc.component_id');
    const work = by('recipe_id', 'SELECT * FROM step_work WHERE deleted_at IS NULL');
    const ranges = by('recipe_id', 'SELECT * FROM item_ranges WHERE deleted_at IS NULL');
    return new Map(this.all('SELECT * FROM recipes').map((r) => {
      const c = components.get(r.id);
      return [r.id, this.fullRecipe(r, c && (!c.deleted_at || c.deleted_at >= (r.deleted_at ?? '9')) ? c : undefined, items.get(r.id) ?? [], steps.get(r.id) ?? [], links.get(r.id) ?? [], work.get(r.id) ?? [], ranges.get(r.id) ?? [])];
    }));
  });

  private fullRecipe(r: Row, c: Row | undefined, items: Row[], steps: Row[], links: Row[], works: Row[], ranges: Row[]): Recipe {
    const work = (id: string): Pick<Step, 'work'> => {
      const w = works.find((x) => x.id === id);
      return w ? { work: { key: w.key, kind: w.kind, min: w.min, estimate: !!w.estimate, after: JSON.parse(w.after), place: w.place, hint: w.hint, cues: JSON.parse(w.cues), evening: !!w.evening } } : {};
    };
    return {
      id: r.id, title: r.title, concept: r.concept, notes: r.notes, base_servings: r.base_servings,
      component: c ? { basis: c.basis, main_item: c.main_item, fridge_days: c.fridge_days, freezer: !!c.freezer, dish: !!c.dish, thaw: c.thaw, reheat: c.reheat } : null,
      items: items.map((i) => {
        const g = ranges.find((x) => x.id === i.id);
        return { ...clean<Item>(i, 'id', 'recipe_id', 'position', 'created_at', 'updated_at'), ...(g && { range: { least: g.least, most: g.most } }) };
      }),
      steps: steps.map((s): Step => ({
        title: s.title, text: s.text, phase: s.phase, timer_s: s.timer_s,
        components: links.filter((l) => l.step_id === s.id).map((l) => l.component_id), ...work(s.id),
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
      if (old?.component && data.component && isDish(old) !== isDish(data) && this.isUsed(data.id)) throw new StoreError(409, `${data.title} is already in the plan or the pantry, so it cannot change between weight and portions`);
      const { id, title, concept, notes, base_servings } = data;
      this.put('recipes', { id, title, concept, notes, base_servings, version });
      if (data.component) {
        const { dish, ...component } = data.component;
        this.put('components', { id, ...component, freezer: component.freezer ? 1 : 0 });
        if (dish) this.put('dishes', { id });
        else this.markDeleted('dishes', id);
      } else this.markDeleted('components', id);

      this.replace('recipe_items', 'recipe_id = ?', id, data.items.map(({ range, ...it }, position) => ({ id: `${id}/${it.key}`, recipe_id: id, position, ...it })));
      this.replace('item_ranges', 'recipe_id = ?', id, data.items.flatMap(({ key, range }) => (range ? [{ id: `${id}/${key}`, recipe_id: id, ...range }] : [])));
      this.replace('steps', 'recipe_id = ?', id, data.steps.map(({ components, work, ...s }, position) => ({ id: `${id}/${position}`, recipe_id: id, position, ...s })));
      this.replace('step_components', 'step_id IN (SELECT id FROM steps WHERE recipe_id = ?)', id,
        data.steps.flatMap((s, i) => [...new Set(s.components)].map((c) => ({ id: `${id}/${i}/${c}`, step_id: `${id}/${i}`, component_id: c }))));
      this.replace('step_work', 'recipe_id = ?', id, data.steps.flatMap(({ work: w }, i) => (w ? [{ id: `${id}/${i}`, recipe_id: id, ...w, estimate: w.estimate ? 1 : 0, evening: w.evening ? 1 : 0, after: JSON.stringify(w.after), cues: JSON.stringify(w.cues) }] : [])));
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
      this.notPlanned(id, r.title);
      if (this.one('SELECT id FROM stock WHERE component_id = ? AND deleted_at IS NULL', id)) throw new StoreError(409, `${r.title} is in the stock`);
      this.markDeleted('recipes', id);
      this.markDeleted('components', id);
      this.sql.all('UPDATE recipes SET version = version + 1 WHERE id = ?', id);
    });
  }

  lookup: Lookup = { ingredient: (id) => this.getIngredient(id), recipe: (id) => this.getRecipe(id) };

  /** Refuses to delete what a meal or open task from today on uses. */
  private notPlanned(id: string, name: string) {
    const meals = this.all(`SELECT DISTINCT m.date, m.role FROM meals m LEFT JOIN meal_items i ON i.meal_id = m.id AND i.deleted_at IS NULL
      WHERE m.deleted_at IS NULL AND m.date >= ?2 AND (m.recipe_id = ?1 OR i.ingredient_id = ?1 OR i.component_id = ?1)
      UNION SELECT date, title AS role FROM tasks WHERE deleted_at IS NULL AND status = 'open' AND date >= ?2 AND recipe_id = ?1 ORDER BY 1, 2`, id, today());
    if (meals.length) throw new StoreError(409, `${name} is planned for: ${meals.map((m) => `${m.role} on ${m.date}`).join(', ')}`);
  }

  /** Whether amounts of this component are stored somewhere. */
  private isUsed(id: string): boolean {
    return !!this.one(`SELECT 1 AS used WHERE EXISTS (SELECT 1 FROM recipe_items WHERE component_id = ?1 AND deleted_at IS NULL) OR EXISTS (SELECT 1 FROM meal_items WHERE component_id = ?1 AND deleted_at IS NULL)
      OR EXISTS (SELECT 1 FROM batches WHERE component_id = ?1 AND deleted_at IS NULL) OR EXISTS (SELECT 1 FROM stock WHERE component_id = ?1 AND deleted_at IS NULL)`, id);
  }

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
    // As it is read on the phone, with short names of the food.
    const name = (key: string) => {
      const it = data.items.find((i) => i.key === key)!;
      const full = it.component_id ? (it.component_id === data.id ? data.title : this.getRecipe(it.component_id)!.title) : this.getIngredient(it.ingredient_id!)!.name;
      return `${formatAmount(it.amount, it.unit)} ${full.split(/[,(]/)[0]!.trim()}`;
    };
    data.steps.forEach((s, i) => {
      if (s.work) for (const line of s.text.replace(/\{(\w+)(#?)\}/g, (_, key: string, only: string) => (only ? '100 g' : name(key))).split('\n')) {
        if (line.length > LINE) throw new StoreError(400, `Step ${i + 1} is too long for one line (${line.length} of ${LINE} characters): "${line}". Split it, or put how it looks when it is done into "hint".`);
      }
    });
    const look: Lookup = { ...this.lookup, recipe: (id) => (id === data.id ? data : this.getRecipe(id)) };
    if (recipeMacros(data, look).gaps.some((g) => g.reason === 'contains itself')) throw new StoreError(400, 'A component cannot contain itself');
  }

  private needComponent(id: string, data: RecipeData) {
    if (id === data.id ? !data.component : !this.getRecipe(id)?.component) throw new StoreError(400, `"${id}" is not a component. Save it first.`);
  }
}

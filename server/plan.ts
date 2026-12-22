// Reads and changes the weekly plan. Every change goes through apply(), so Claude's can be undone.
import { DAY_DEFAULTS, MEAL_DEFAULTS, RULES_ID, TARGET_DEFAULTS, daySchema, mealSchema, planChangeSchema, rulesSchema, targetSchema, type Day, type Meal, type MealData, type PlanChange, type Ingredient, type Recipe, type Rules, type Target } from '../shared/schema.ts';
import type { Lookup } from '../shared/macros.ts';
import { addDays, checkDay, dayMacros, mealMacros, mealRecipe, monday, targetFor, today, type Check, type MealMacros } from '../shared/plan.ts';
import { Store, type RecipeView } from './db.ts';
import { StoreError, Tables, clean, parse, type Row, type Sql } from './tables.ts';

type Kind = PlanChange['kind'];
type Look = Lookup & { targets?: Target[] };
type Applied = { kind: Kind; id: string; before: Row | null; version: number };
/** `recipe` is the meal as it is eaten. `from_recipe` has the recipe's own amounts for changed items. */
export type MealView = Meal & { macros: MealMacros; recipe: RecipeView; from_recipe: Record<string, number> };
export type DayView = { date: string; type: Day['type']; note: string; version: number | null; target: Target | null; meals: MealView[]; macros: MealMacros; checks: Check[] };
export type ChangeView = {
  id: string; status: 'open' | 'accepted' | 'declined' | 'undone'; reason: string; created_at: string;
  /** False once something it touches was changed afterwards. */
  current: boolean;
  dates: string[];
  /** before and after are only filled for open suggestions. */
  meals: { id: string; date: string; before: MealView | null; after: MealView | null }[];
  days: { date: string; before: DayView; after: DayView }[];
  /** Changes to targets and rules, in words. */
  other: string[];
};
export type PlanningView = { targets: Target[]; rules: Rules | null; changes: ChangeView[] };
export type WeekView = { from: string; days: DayView[]; changes: ChangeView[] };

const TABLE = { meal: 'meals', day: 'plan_days', target: 'day_targets', rules: 'planning_rules' } as const;
const SCHEMA = { meal: mealSchema, day: daySchema, target: targetSchema, rules: rulesSchema };
const NO_LISTS = ['meal_id', 'position', 'id', 'created_at', 'updated_at'];

export class Plan extends Tables {
  private store: Store;
  constructor(sql: Sql, store: Store) {
    super(sql);
    this.store = store;
  }

  // ---------- reading ----------

  week(date: string): WeekView {
    needDate(date);
    const from = monday(date);
    const look = this.lookup();
    const dates = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const meals = this.mealsBetween(dates[0]!, dates[6]!);
    const days = dates.map((d) => this.dayView(d, meals.filter((m) => m.date === d), look));
    return { from, days, changes: this.activeChanges(look, (touched) => touched.some((d) => dates.includes(d))) };
  }

  /** Targets and rules, with Claude's changes to them. */
  planning(): PlanningView {
    return { targets: this.targets(), rules: this.rules(), changes: this.activeChanges(this.lookup(), (touched) => !touched.length) };
  }

  /** Open suggestions, and changes by Claude that can still be undone. */
  private activeChanges(look: Look, wanted: (dates: string[]) => boolean): ChangeView[] {
    const since = addDays(today(), -60);
    return this.all("SELECT * FROM plan_changes WHERE status = 'open' OR (status = 'accepted' AND created_at >= ?) ORDER BY created_at DESC, id", since)
      .filter((c) => wanted(this.datesOf(c)) && (c.status === 'open' || this.untouched(c))).map((c) => this.changeView(c, look));
  }

  /** Whether nothing a carried out change touched was changed since. */
  private untouched(row: Row): boolean {
    return row.status === 'accepted' && (JSON.parse(row.applied) as Applied[]).every((a) => this.version(a.kind, a.id) === a.version);
  }

  private datesOf(row: Row): string[] {
    const before = new Map(((row.applied ? JSON.parse(row.applied) : []) as Applied[]).map((a) => [a.id, a.before]));
    const dates = (JSON.parse(row.changes) as PlanChange[]).flatMap((c) =>
      c.kind === 'day' ? [c.id] : c.kind === 'meal' ? [c.data?.date, before.get(c.id!)?.date, this.one('SELECT date FROM meals WHERE id = ?', c.id)?.date] : []);
    return [...new Set(dates.filter((d): d is string => !!d))].sort();
  }

  meal(id: string): MealView {
    const meal = this.read('meal', id) as Meal | undefined;
    if (!meal) throw new StoreError(404, `No meal "${id}"`);
    return this.mealView(meal, this.lookup(), true);
  }

  targets(): Target[] {
    return this.all('SELECT * FROM day_targets WHERE deleted_at IS NULL ORDER BY from_date DESC, day_type').map((r) => clean<Target>(r));
  }
  rules(): Rules | null {
    return (this.read('rules', RULES_ID) as Rules | undefined) ?? null;
  }

  /** Everything as stored, for backups. */
  export() {
    return {
      days: this.all('SELECT id FROM plan_days WHERE deleted_at IS NULL ORDER BY id').map((r) => this.read('day', r.id)!),
      meals: this.all('SELECT id FROM meals WHERE deleted_at IS NULL ORDER BY date, position, id').map((r) => this.read('meal', r.id)!),
      targets: this.targets(),
      rules: this.rules(),
      deleted: this.deletedButUsed(),
    };
  }

  /** Deleted recipes and ingredients that past meals still need. */
  private deletedButUsed() {
    const seen = new Set<string>();
    const out: { ingredients: Ingredient[]; recipes: Recipe[] } = { ingredients: [], recipes: [] };
    const visit = (ingredient: string | null, recipe: string | null) => {
      const id = ingredient ?? recipe;
      if (!id || seen.has(`${!!ingredient}${id}`)) return;
      seen.add(`${!!ingredient}${id}`);
      if (ingredient) {
        const i = this.store.getIngredient(id, true);
        if (i && !this.store.getIngredient(id)) out.ingredients.push(i);
        return;
      }
      const r = this.store.getRecipe(id, true);
      for (const it of r?.items ?? []) visit(it.ingredient_id, it.component_id);
      for (const s of r?.steps ?? []) for (const c of s.components) visit(null, c);
      if (r && !this.store.getRecipe(id)) out.recipes.push(r);
    };
    for (const m of this.all('SELECT DISTINCT recipe_id FROM meals WHERE deleted_at IS NULL')) visit(null, m.recipe_id);
    for (const i of this.all('SELECT DISTINCT ingredient_id, component_id FROM meal_items WHERE deleted_at IS NULL')) visit(i.ingredient_id, i.component_id);
    return out;
  }

  // ---------- changing ----------

  /** Marco's own change, made in the app. */
  change(input: unknown): void {
    this.tx(() => void this.apply(checked(input)));
  }

  /** Claude's change. Without Marco's yes it only becomes a suggestion. */
  propose(input: unknown, reason: string, agreed: boolean): ChangeView {
    if (!reason.trim()) throw new StoreError(400, 'Give a reason');
    return this.tx(() => {
      const changes = checked(input);
      const id = newId();
      // A trial run finds mistakes now, not when Marco accepts.
      const applied = agreed ? this.apply(changes) : null;
      if (!agreed) for (const c of changes) {
        this.nextFor(c);
        this.merged(c);
      }
      this.put('plan_changes', { id, status: agreed ? 'accepted' : 'open', reason: reason.trim(), changes: JSON.stringify(changes), applied: applied && JSON.stringify(applied) });
      return this.changeView(this.changeRow(id), this.lookup());
    });
  }

  resolve(id: string, action: 'accept' | 'decline' | 'undo'): ChangeView {
    return this.tx(() => {
      const row = this.changeRow(id);
      const wanted = action === 'undo' ? 'accepted' : 'open';
      if (row.status !== wanted) throw new StoreError(409, `This change is already ${row.status}`);
      if (action === 'accept') this.put('plan_changes', { id, status: 'accepted', applied: JSON.stringify(this.apply(JSON.parse(row.changes))) });
      if (action === 'decline') this.put('plan_changes', { id, status: 'declined' });
      if (action === 'undo') {
        for (const a of (JSON.parse(row.applied) as Applied[]).reverse()) {
          if (this.version(a.kind, a.id) !== a.version) throw new StoreError(409, 'Something in this change was changed again since. Undo is no longer possible.');
          if (a.before) this.write(a.kind, a.before, a.version + 1);
          else this.remove(a.kind, a.id);
        }
        this.put('plan_changes', { id, status: 'undone' });
      }
      return this.changeView(this.changeRow(id), this.lookup());
    });
  }

  private apply(changes: PlanChange[]): Applied[] {
    return changes.map((c) => {
      const id = c.id!;
      const version = this.nextFor(c);
      const { version: _, ...before } = this.read(c.kind, id) ?? {};
      if (c.data === null) this.remove(c.kind, id);
      else this.write(c.kind, this.merged(c), version);
      return { kind: c.kind, id, before: Object.keys(before).length ? before : null, version };
    });
  }

  private nextFor(c: PlanChange): number {
    const old = this.read(c.kind, c.id!);
    if (c.data === null && !old) throw new StoreError(404, `No ${c.kind} "${c.id}"`);
    return this.nextVersion(TABLE[c.kind], c.id!, c.base_version, old?.title || old?.role || c.id!);
  }

  /** The full record after a change, checked. */
  private merged(c: PlanChange): Row {
    if (c.data === null) return {};
    const old = this.read(c.kind, c.id!);
    const data: Row = Object.fromEntries(Object.entries(c.data).filter(([, v]) => v !== undefined));
    if (c.kind === 'day') return parse(SCHEMA.day, { ...DAY_DEFAULTS, ...old, ...data, id: c.id });
    if (c.kind === 'rules') return parse(SCHEMA.rules, { ...data, id: c.id });
    if (c.kind === 'target') {
      const [day_type, from_date] = c.id.split('/');
      return parse(SCHEMA.target, { ...TARGET_DEFAULTS, ...old, ...data, id: c.id, day_type, from_date });
    }
    const date = data.date ?? old?.date;
    const last = () => this.one('SELECT max(position) AS p FROM meals WHERE date = ? AND deleted_at IS NULL', date)?.p ?? 0;
    const position = data.position ?? (old && old.date === date ? old.position : typeof date === 'string' ? last() + 1 : 0);
    const meal = parse(SCHEMA.meal, { ...MEAL_DEFAULTS, ...old, ...data, position, id: c.id });
    this.checkMeal(meal);
    return meal;
  }

  private checkMeal(m: MealData) {
    const past = m.date < today(); // may keep recipes that were deleted since
    const recipe = m.recipe_id ? this.store.getRecipe(m.recipe_id, past) : undefined;
    if (m.recipe_id && !recipe) throw new StoreError(400, `No recipe "${m.recipe_id}". Save it first.`);
    for (const it of m.items) {
      if (it.ingredient_id && !this.store.getIngredient(it.ingredient_id, past)) throw new StoreError(400, `No ingredient "${it.ingredient_id}". Save it first.`);
      if (it.component_id && !this.store.getRecipe(it.component_id, past)?.component) throw new StoreError(400, `"${it.component_id}" is not a component. Save it first.`);
    }
  }

  // ---------- records ----------

  private read(kind: Kind, id: string): Row | undefined {
    const row = this.one(`SELECT * FROM ${TABLE[kind]} WHERE id = ? AND deleted_at IS NULL`, id);
    if (!row) return undefined;
    if (kind !== 'meal') return clean<Row>(row);
    const list = (table: string, order: string) => this.all(`SELECT * FROM ${table} WHERE meal_id = ? AND deleted_at IS NULL ORDER BY ${order}`, id);
    return fullMeal(row, list('meal_changes', 'key'), list('meal_items', 'position'));
  }

  private write(kind: Kind, data: Row, version: number) {
    if (kind !== 'meal') return this.put(TABLE[kind], { ...parse(SCHEMA[kind], data), version });
    const { changes, items, estimate, ...meal } = parse(mealSchema, data);
    this.put('meals', { ...meal, estimate: estimate && JSON.stringify(estimate), version });
    this.replace('meal_changes', 'meal_id = ?', meal.id, changes.map((c) => ({ id: `${meal.id}/${c.key}`, meal_id: meal.id, ...c })));
    this.replace('meal_items', 'meal_id = ?', meal.id, items.map((it, position) => ({ id: `${meal.id}/${it.key}`, meal_id: meal.id, position, ...it })));
  }

  private remove(kind: Kind, id: string) {
    this.markDeleted(TABLE[kind], id);
    this.sql.all(`UPDATE ${TABLE[kind]} SET version = version + 1 WHERE id = ?`, id);
  }

  /** Also counts deleted records, so an undo notices everything that happened since. */
  private version(kind: Kind, id: string): number | null {
    return this.one(`SELECT version FROM ${TABLE[kind]} WHERE id = ?`, id)?.version ?? null;
  }

  private changeRow(id: string): Row {
    const row = this.one('SELECT * FROM plan_changes WHERE id = ?', id);
    if (!row) throw new StoreError(404, `No change "${id}"`);
    return row;
  }

  // ---------- views ----------

  private mealsOn = (date: string) => this.mealsBetween(date, date);

  /** Reads a whole week with three queries. One by one would take too much computing time on Cloudflare. */
  private mealsBetween(from: string, to: string): Meal[] {
    const lists = (table: string, order: string) =>
      Map.groupBy(this.all(`SELECT l.* FROM ${table} l JOIN meals m ON m.id = l.meal_id WHERE m.date BETWEEN ? AND ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL ORDER BY l.${order}`, from, to), (r) => r.meal_id as string);
    const [changes, items] = [lists('meal_changes', 'key'), lists('meal_items', 'position')];
    return this.all('SELECT * FROM meals WHERE date BETWEEN ? AND ? AND deleted_at IS NULL ORDER BY date, position, created_at, id', from, to)
      .map((r) => fullMeal(r, changes.get(r.id), items.get(r.id)));
  }

  /** Steps are only sent with a single meal, where Cook needs them. */
  private mealView(meal: Meal, look: Look, steps = false): MealView {
    const base = meal.recipe_id ? look.recipe(meal.recipe_id) : undefined;
    const { recipe } = mealRecipe(meal, base);
    const macros = mealMacros(meal, look);
    const names: Record<string, string> = {};
    for (const it of recipe.items) names[it.key] = (it.component_id ? look.recipe(it.component_id)?.title : look.ingredient(it.ingredient_id!)?.name) ?? it.key;
    const { version, created_at, updated_at } = meal;
    const plain = base ? mealRecipe({ ...meal, changes: [] }, base).recipe.items : [];
    const from_recipe = Object.fromEntries(plain.filter((it) => meal.changes.some((c) => c.key === it.key)).map((it) => [it.key, it.amount]));
    return { ...meal, macros, from_recipe, recipe: { ...recipe, steps: steps ? recipe.steps : [], names, used_in: [], macros_per_serving: { totals: macros.totals, gaps: macros.gaps }, version, created_at, updated_at } };
  }

  private dayView(date: string, meals: Meal[], look: Look, day = this.read('day', date) as Day | undefined): DayView {
    const views = meals.map((m) => this.mealView(m, look));
    const macros = dayMacros(views.map((v) => v.macros));
    const target = targetFor(date, day?.type ?? null, look.targets ??= this.targets());
    return { date, type: day?.type ?? null, note: day?.note ?? '', version: day?.version ?? null, target, meals: views, macros, checks: views.length ? checkDay(macros.totals, target) : [] };
  }

  /** What a change does: each meal and each day before and after. */
  private changeView(row: Row, look: Look): ChangeView {
    const wanted: PlanChange[] = JSON.parse(row.changes);
    const applied: Applied[] | null = row.applied && JSON.parse(row.applied);
    const open = row.status === 'open';
    const current = open
      ? wanted.every((c) => (this.read(c.kind, c.id!)?.version ?? null) === c.base_version)
      : this.untouched(row);
    const view: ChangeView = { id: row.id, status: row.status, reason: row.reason, created_at: row.created_at, current, dates: [], meals: [], days: [], other: [] };
    const stamps = { version: 0, created_at: '', updated_at: '' };
    const after = new Map<string, Meal | null>();
    const days = new Map<string, Day | undefined>();
    wanted.forEach((c, i) => {
      const old = (open ? this.read(c.kind, c.id!) : applied?.[i]?.before && { ...stamps, ...applied[i]!.before }) as Row | null | undefined;
      const now = open ? (c.data === null ? null : safe(() => this.merged(c))) : this.read(c.kind, c.id!);
      if (c.kind === 'meal') {
        const next = now ? ({ ...stamps, ...now } as Meal) : null;
        after.set(c.id!, next);
        const date = next?.date ?? old?.date;
        if (date) view.meals.push({ id: c.id!, date, before: old && open ? this.mealView(old as Meal, look) : null, after: next && open ? this.mealView(next, look) : null });
        for (const d of [old?.date, next?.date]) if (d && !view.dates.includes(d)) view.dates.push(d);
      } else if (c.kind === 'day') {
        if (now) days.set(c.id, { ...stamps, ...now } as Day);
        if (!view.dates.includes(c.id)) view.dates.push(c.id);
        view.other.push(c.data === null ? `${c.id}: remove day type and note` : `${c.id}: ${[c.data.type && `${c.data.type} day`, c.data.note && `note "${c.data.note}"`].filter(Boolean).join(', ')}`);
      } else if (c.kind === 'target') view.other.push(c.data === null ? `Remove targets ${c.id}` : `Targets for ${c.id.replace('/', ' days from ')}: ${Object.entries(c.data).filter(([, v]) => v !== undefined).map(([k, v]) => `${k.replace('_', ' ')} ${v ?? 'none'}`).join(', ')}`);
      else view.other.push(`Planning rules: ${c.data.text}`);
    });
    view.dates.sort();
    // Only an open suggestion needs the comparison of whole days.
    if (open && current) for (const date of view.dates) {
      const now = this.mealsOn(date);
      const then = [...now.filter((m) => !after.has(m.id)), ...[...after.values()].filter((m) => m?.date === date) as Meal[]].sort((a, b) => a.position - b.position);
      view.days.push({ date, before: this.dayView(date, now, look), after: this.dayView(date, then, look, days.get(date) ?? (this.read('day', date) as Day | undefined)) });
    }
    return view;
  }

  /** Remembers what it read, and also finds deleted records: past meals still need them. */
  private lookup(): Look {
    const remember = <T>(get: (id: string) => T) => {
      const known = new Map<string, T>();
      return (id: string) => {
        if (!known.has(id)) known.set(id, get(id));
        return known.get(id)!;
      };
    };
    let ingredients: Map<string, Ingredient> | undefined;
    return { ingredient: (id) => (ingredients ??= this.store.everyIngredient()).get(id), recipe: remember((id) => this.store.getRecipe(id, true)) };
  }
}

/** The recipes and the plan on one database. */
export function open(sql: Sql) {
  const store = new Store(sql);
  return { store, plan: new Plan(sql, store) };
}

function fullMeal(row: Row, changes: Row[] = [], items: Row[] = []): Meal {
  const list = (rows: Row[]) => rows.map((r) => clean<Row>(r, ...NO_LISTS));
  return { ...clean<Row>(row), estimate: row.estimate && JSON.parse(row.estimate), changes: list(changes), items: list(items) } as unknown as Meal;
}

function checked(input: unknown): PlanChange[] {
  const list = parse(planChangeSchema.array().min(1, 'nothing to change'), input);
  const twice = list.find((c, i) => c.id && list.findIndex((d) => d.kind === c.kind && d.id === c.id) !== i);
  if (twice) throw new StoreError(400, `${twice.kind} "${twice.id}" is in the list twice. Put its changes together.`);
  return list.map((c) => ({ ...c, id: c.id ?? newId() }) as PlanChange);
}
const newId = () => crypto.randomUUID().slice(0, 13);
function needDate(date: string) {
  if (!daySchema.shape.id.safeParse(date).success) throw new StoreError(400, `"${date}" is not a date like 2026-12-28`);
}
/** A suggestion that no longer fits must not break the whole week. */
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (e) {
    if (e instanceof StoreError) return null;
    throw e;
  }
}

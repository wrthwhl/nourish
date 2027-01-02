// Reads and changes the weekly plan. Every change goes through apply(), so Claude's can be undone.
import * as z from 'zod';
import { DAY_DEFAULTS, MEAL_DEFAULTS, MEAL_TIME_DEFAULTS, RULES_ID, SHOPPING_DEFAULTS, STOCK_DEFAULTS, SUPPLEMENT_DEFAULTS, TARGET_DEFAULTS, TASK_DEFAULTS, batchSchema, daySchema, eatenSchema, intakeSchema, loggedSchema, mealSchema, mealTimeSchema, planChangeSchema, rulesSchema, shoppingSchema, stockSchema, supplementSchema, targetSchema, taskSchema, tickedSchema, weighedSchema, placeholderKeys, type Batch, type Day, type Eaten, type Food, type Item, type Intake, type Lot, type Supplement, type ShoppingItem, type Meal, type MealData, type MealTime, type Task, type PlanChange, type PlanChangeInput, type Ingredient, type Recipe, type Rules, type Target, type Unit, type Step } from '../shared/schema.ts';
import { isDish, itemMacros, measure, servingMacros, type Lookup } from '../shared/macros.ts';
import { withFresh, type Fresh } from '../shared/fresh.ts';
import { wholeTime } from '../shared/steps.ts';
import { fits, type Fit } from '../shared/fits.ts';
import { MOST, share, type Use } from '../shared/fix.ts';
import { inSlices, sliceOf, slicesBetween } from '../shared/slices.ts';
import { balance, foodKey } from '../shared/balance.ts';
import { RANGE, fit, isWhole, whyOff, type Choice } from '../shared/fit.ts';
import { hasSpare, homeFirst, lacking, type Dish } from '../shared/dishes.ts';
import { migrosChanges, type MigrosView, type OnList } from '../shared/migros.ts';
import { addDays, batchFor, checkDay, dayMacros, isAdded, mealMacros, mealRecipe, monday, offTarget, placeFor, TARGETS, stepsFit, targetFor, today, usualTime, type Check, type MealMacros, type Placed } from '../shared/plan.ts';
import { formatAmount, formatFood, nothingLeft, scale } from '../shared/amounts.ts';
import { lookBack, type Log } from '../shared/log.ts';
import { isEnough, type Along, type Pantry, type PrepRecipe, type ToCook } from '../shared/prep.ts';
import { swissTime, timeText, type Cooking } from '../shared/reminders.ts';
import { countedSince, kitchen, leftNow, purchase, putAway, tookFrom, type BoxRest, type Bought, type Amount, type Kitchen, type KitchenInput, type Lack, type LeftNow, type LessInBox, type OpenMeal, type Portion, type Thaw, type TooLate, type Unplanned } from '../shared/stock.ts';
import { clockNow, howOf, partsOf, startAt, type How, type Source } from '../shared/today.ts';
import { dueOn, lowText, supplyOf, takenOn, type Due, type MealFat, type Supply } from '../shared/supplements.ts';
import { Store, type RecipeView } from './db.ts';
import { isOkay, useSoon, usesUp, type Uses } from '../shared/suggest.ts';
import { StoreError, Tables, Watched, clean, parse, type Row, type Sql } from './tables.ts';

type Kind = PlanChange['kind'];
type Look = Lookup & { targets?: Target[]; eaten?: Map<string, Eaten>; times?: Map<string, MealTime> };
/** One request looks back this far at most, to keep computing time short. */
export const LOG_DAYS = 31;
type Known = Map<Kind, Map<string, Row | undefined>>;
type Applied = { kind: Kind; id: string; before: Row | null; version: number };
/** `recipe` is the meal as it is eaten. `from_recipe` has the recipe's own amounts where they differ. */
const dayText = (date: string) => new Date(`${date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '');

/** `can_cook`: there are steps, also where the week leaves them out. */
export type MealView = Meal & { can_cook: boolean; /** Whether the meal has its own steps, and whether they still fit its foods. If not, those of the recipe count. */ own_steps: 'used' | 'unfit' | null; /** What was eaten is in `recipe`. */ eaten: Omit<Eaten, 'foods'> | null; time: MealTime | null; macros: MealMacros; recipe: RecipeView & { cooked?: Record<string, Portion>; rest?: Record<string, BoxRest> }; /** Only with a single meal that is still to be eaten. */ sources?: Record<string, Source>; /** Cooked with the meal, because no box has it. Only with a single meal. */ fresh?: Fresh[]; /** Food at home that is past its use-by date by then. Only with a single meal. */ late?: TooLate; /** What is missing at home, by item key. Only with a single meal. */ lacks?: Record<string, Lack[]>; /** Only with a single meal. */ along?: Along[]; from_recipe: Record<string, number> };
export type DayView = { date: string; type: Day['type']; note: string; /** Marco said it is fine although it is off its targets. */ okay: boolean; version: number | null; target: Target | null; meals: MealView[]; tasks: Task[]; take: Due[]; macros: MealMacros; checks: Check[] };
/** Amounts that bring a day into its targets, and what they change in words. */
export type Balance = { changes: PlanChangeInput[]; lines: { key: string; meal: string; food: string; was: string; now: string }[] };
/** A day of a suggestion after its amounts were worked out. `line`: what is off and why. `other`: no amounts make it fit, but another dish may. */
export type FittedDay = { date: string; fits: boolean; line: string | null; other: boolean; amounts: { meal: string; food: string; was: string; now: string }[] };
export type ChangeView = {
  id: string; status: 'open' | 'accepted' | 'declined' | 'undone'; reason: string; created_at: string;
  /** False once something it touches was changed afterwards. */
  current: boolean;
  dates: string[];
  /** before and after are only filled for open suggestions. */
  meals: { id: string; date: string; before: MealView | null; after: MealView | null }[];
  days: { date: string; before: DayView; after: DayView }[];
  /** Everything but meals, in words. */
  other: string[];
};
/** An open suggestion with the food it uses up. */
export type Suggestion = ChangeView & { uses: Uses[] };
/** What accepting a suggestion means beyond the numbers of its days. `by`: when it has to be decided at the latest. `buy`, `thaw` and `cook`: what then comes on top. `left`: food that no meal uses any more. `min`: from the first step to the plate, for one dish instead of another. */
export type Meaning = { by: { date: string; time: string | null; why: 'start' | 'thaw' | 'buy' } | null; buy: string[]; thaw: string[]; cook: string[]; left: { name: string; amount: Amount; use_by: string }[]; min: { was: number; now: number } | null };
/** Something Marco said no to. `why`: not on that day, or not this dish. null: no reason given. */
export type No = { date: string; dish: string; why: 'day' | 'dish' | null };
/** How long a dish is not suggested again. */
const NO_DAYS = 28;
/** `replaced`: suggestions that were open until now. `lost`: something in them is not in the new one. */
export type Proposed = ChangeView & { replaced: { id: string; reason: string; lost: boolean }[] };
/** Pages with changes by Claude. All pages load open suggestions, `Plan.done` lists the rest. */
const PAGES = { plan: ['meal', 'day', 'eaten', 'task', 'meal_time', 'intake'], targets: ['target', 'rules'], pantry: ['stock', 'shopping', 'batch'], supplements: ['supplement', 'intake'] } satisfies Record<string, Kind[]>;
export type Page = keyof typeof PAGES;
/** Who changed what: unplanned food, anything else about food, or something Claude did or was asked for. */
export type Touched = 'food' | 'change' | 'claude';
const FOOD: Kind[] = ['meal', 'eaten', 'day', 'stock', 'batch'];
export type PlanningView = { targets: Target[]; rules: Rules | null; changes: ChangeView[] };
/** `open` are past meals Marco has not confirmed yet, `late` are past tasks that are still open, `by_claude` are meals that are as Claude changed them. */
export type WeekView = { from: string; days: DayView[]; open: OpenMeal[]; late: Task[]; changes: ChangeView[]; by_claude: string[] };
/** What to ask after a meal was eaten or its amounts changed. `amount` is what the meal had if the box is empty. */
export type AfterMeal = {
  rest: { meal_id: string; key: string; component_id: string; name: string; g: number; cooked: boolean; amount: number }[];
  weigh: (Along & { meal_id: string })[];
};
export type OftenFood = { ingredient_id: string; name: string; amount: number; unit: Unit };
export type KitchenView = Kitchen & { items: ShoppingItem[]; changes: ChangeView[] };

/** `home` is what is there by food, null when only a level is known. `empty` are those. */
/** Either a component cooked in the steps of a meal, or a food that was cooked as it is. `cooked_g` only if it was weighed. */
const restSchema = z.object({
  meal_id: z.string(), component_id: z.string().optional(), ingredient_id: z.string().optional(), state: z.enum(['raw', 'dry']).optional(),
  g: z.number().positive(), cooked_g: z.number().positive().nullable().default(null), place: z.enum(['fridge', 'freezer']).default('fridge'), use_by: z.iso.date().nullable(),
}).refine((r) => (r.component_id ? !r.ingredient_id && !r.cooked_g : r.ingredient_id && r.state), 'give a component, or an ingredient with its state')
  .refine((r) => r.place === 'freezer' || r.use_by, 'give a use-by date');
/** What the box of a food is called, and how long it keeps if its recipe says so. */
export type BoxOf = { title: string; days: number | null };
export type Moved = { food: string; meal: { id: string; title: string; date: string } };
/** `text`: what each meal gets, `over`: days that are then over a target. */
export type ShareView = { meals: number; text: string; over: string[] };
/** What Today shows besides the plan, worked out from the pantry. */
export type Ahead = { /** By meal. */ lacks: Record<string, Lack[]>; /** How much work a meal is, by meal. */ how: Record<string, How>; /** Minutes from the first step to the plate, by meal. Missing when its steps do not say what they are. */ takes: Record<string, number>; thaw: Thaw[]; /** What belongs to this evening, for meals of tomorrow. */ evening: Tonight[]; unplanned: Unplanned[]; late: TooLate[] };
export type Tonight = { key: string; text: string; hint: string; meal: { id: string; title: string } };
export type PrepView = { to_cook: ToCook[]; components: PrepRecipe[] } & Pantry;

/** `days` is what happened on the last days, newest first, only from the first day it was taken. */
export type SupplementView = Supplement & { supply: Supply; days: { date: string; status: Intake['status'] | null; amount: number | null }[] };
export type SupplementsView = { today: string; supplements: SupplementView[]; changes: ChangeView[] };

const TABLE = { meal: 'meals', day: 'plan_days', target: 'day_targets', rules: 'planning_rules', eaten: 'meals_eaten', task: 'tasks', meal_time: 'meal_times', supplement: 'supplements', intake: 'intakes', stock: 'stock', shopping: 'shopping', batch: 'batches' } as const;
const SCHEMA = { meal: mealSchema, day: daySchema, target: targetSchema, rules: rulesSchema, eaten: eatenSchema, task: taskSchema, meal_time: mealTimeSchema, supplement: supplementSchema, intake: intakeSchema, stock: stockSchema, shopping: shoppingSchema, batch: batchSchema };
/** Everything a phone keeps a copy of. A deleted row has a new updated_at too. */
const COPIED = [...Object.values(TABLE), 'ingredients', 'shop_sections', 'undated_foods', 'sliced_foods', 'recipes', 'components', 'dishes', 'recipe_items', 'item_ranges', 'steps', 'step_components', 'step_work', 'meal_changes', 'meal_items', 'meal_cooks', 'meal_steps', 'day_okays', 'task_cooks', 'batch_items', 'boxes', 'best_before', 'date_guesses', 'food_log', 'plan_changes', 'app_fixes'];
/** SQLite has no true and false, only 1 and 0. */
const YES_NO = ['rough', 'best_before', 'date_guess', 'reserve', 'wanted', 'exact', 'important', 'medicine', 'prescribed', 'remind'];
/** How far back the history of a supplement is shown. */
const HISTORY_DAYS = 28;
/** Meals that are still open are pointed out for this long. */
const REMIND_DAYS = 14;
/** Meals older than this no longer change the stock, so the calculation stays short. */
const SETTLE_DAYS = 21;
/** How long a change by Claude can be undone. */
const UNDO_DAYS = 60;
/** What was eaten in this time counts as eaten often. */
const OFTEN_DAYS = 60;
/** A meal ticked this much later than usual was eaten at the usual time. */
const LATE_MS = 2 * 3600_000;
/** What a meal consists of. */
const FOOD_FIELDS = ['recipe_id', 'servings', 'changes', 'items'];
const NO_LISTS = ['meal_id', 'position', 'id', 'created_at', 'updated_at'];

export class Plan extends Tables {
  private store: Store;
  /** Records read at once, only while the list of changes is put together. */
  private known?: Known;
  constructor(sql: Sql, store: Store) {
    super(sql);
    this.store = store;
  }

  // ---------- reading ----------

  /** The week, and what its meals take out of weighed boxes. Reads recipes only once. */
  weekWithPortions(date: string): WeekView & { portions: Kitchen['cooked'] } & Pick<Kitchen, 'rest' | 'along'> {
    const look = this.lookup();
    const week = this.week(date, look);
    const { cooked, rest, along } = this.calculate(look, []);
    return { ...week, portions: cooked, rest, along };
  }

  week(date: string, look = this.lookup()): WeekView {
    needDate(date);
    const from = monday(date);
    const dates = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const meals = this.mealsBetween(dates[0]!, dates[6]!);
    const made = this.byClaude();
    look.eaten = this.eatenBetween(dates[0]!, dates[6]!);
    look.times = this.timesBetween(dates[0]!, dates[6]!);
    const tasks = this.tasksBetween(dates[0]!, dates[6]!);
    const supplements = this.supplementRows();
    const intakes = this.intakesBetween(dates[0]!, dates[6]!);
    const notes = new Map(this.all(`${DAY} WHERE t.id BETWEEN ? AND ? AND t.deleted_at IS NULL`, dates[0]!, dates[6]!).map((r) => [r.id as string, flat<Day>(r)]));
    const days = dates.map((d) => this.dayView(d, meals.filter((m) => m.date === d), look, notes.get(d) ?? null, tasks.filter((t) => t.date === d), supplements, intakes));
    return { from, days, open: this.openMeals(), late: this.lateTasks(), changes: this.activeChanges(look, 'plan', date), by_claude: meals.filter((m) => made.has(`${m.id}/${m.version}`)).map((m) => m.id) };
  }

  /** What was eaten on these days, with averages. */
  log(from: string, to: string): Log {
    needDate(from);
    needDate(to);
    if (to < from) throw new StoreError(400, 'The last day is before the first');
    if (addDays(from, LOG_DAYS) <= to) throw new StoreError(400, `At most ${LOG_DAYS} days at once`);
    const types = new Map(this.all('SELECT id, type FROM plan_days WHERE id BETWEEN ? AND ? AND deleted_at IS NULL', from, to).map((r) => [r.id as string, r.type as Day['type']]));
    return lookBack({ from, to, today: today(), first: this.firstLogged(), meals: this.mealsBetween(from, to), eaten: this.eatenBetween(from, to), types, targets: this.targets(), look: this.lookup() });
  }
  private firstLogged(): string | null {
    return (this.one("SELECT m.date FROM meals m JOIN meals_eaten e ON e.id = m.id WHERE e.status = 'eaten' AND e.deleted_at IS NULL AND m.deleted_at IS NULL ORDER BY m.date LIMIT 1")?.date as string | undefined) ?? null;
  }

  /** Targets and rules, with Claude's changes to them. */
  planning(): PlanningView {
    return { targets: this.targets(), rules: this.rules(), changes: this.activeChanges(this.lookup(), 'targets') };
  }

  /** The stock, and what to buy for the meals planned until a day. */
  kitchen(until?: string): KitchenView {
    if (until !== undefined) needDate(until);
    const look = this.lookup();
    const items = this.rows<ShoppingItem>('shopping');
    return { ...this.calculate(look, items, until), items, changes: this.activeChanges(look, 'pantry') };
  }

  private named(id: string, look: Look): PrepRecipe {
    const r = look.recipe(id) as Recipe;
    return { ...r, names: Object.fromEntries(r.items.map((i) => [i.key, (i.component_id ? look.recipe(i.component_id)?.title : look.ingredient(i.ingredient_id!)?.name) ?? i.key])) };
  }

  /** Dishes to choose from for a day, what is at home first. `instead`: the meal that would go, so its food is free again. */
  dishes(date: string, instead?: string): Dish[] {
    needDate(date);
    const look = this.lookup();
    const old = instead ? this.meal(instead) : undefined;
    const read = () => this.calculate(this.lookup(), []).foods;
    const foods = new Map((old && !old.eaten ? this.trial([{ kind: 'meal', id: old.id, base_version: old.version, data: null }], read) : read()).map((f) => [f.key, f]));
    const list = this.store.listRecipes().filter((r) => !r.is_component).map(({ id, title }): Dish => {
      const recipe = look.recipe(id) as Recipe;
      return { id, title, macros: servingMacros(recipe, look), ...lacking(recipe, foods, look, date) };
    });
    return homeFirst(list);
  }

  /** For cooking ahead: what the plan needs, and everything that can be stored. */
  prep(): PrepView {
    const look = this.lookup();
    const { to_cook, foods } = this.calculate(look, []);
    const components = this.store.listRecipes().filter((r) => r.is_component).map(({ id }) => this.named(id, look));
    return { to_cook, components, home: Object.fromEntries(foods.map((f) => [f.key, f.left])), empty: foods.filter((f) => f.lots.every((l) => l.level === 'empty')).map((f) => f.key), spare: Object.fromEntries(foods.map((f) => [f.key, f.lots.reduce((n, l) => n + (l.spare ?? 0), 0)])),
      extra: Object.fromEntries(this.rows<ShoppingItem>('shopping').filter((s) => s.wanted && s.ingredient_id).map((s) => [`i/${s.ingredient_id}`, s.amount === null ? null : { amount: s.amount, unit: s.unit }])) };
  }

  /** For Today: what is missing for its open meals, and what comes out of the freezer for tomorrow. */
  ahead(): Ahead {
    const now = today();
    const look = this.lookup();
    const open = this.mealsBetween(now, now).map((m) => this.mealView(m, look, true)).filter((m) => !m.eaten);
    const kitchen = this.calculate(look, []);
    const by = <T>(get: (m: MealView) => T | undefined) => Object.fromEntries(open.flatMap((m): [string, T][] => { const x = get(m); return x === undefined ? [] : [[m.id, x]]; }));
    return {
      thaw: kitchen.thaw,
      evening: this.tonight(now, look, kitchen),
      takes: by((m) => {
        const r = this.allSteps(m, look, kitchen);
        const min = wholeTime(r.steps, r.steps.flatMap((s, i) => (nothingLeft(s.text, r.items) ? [i] : [])));
        return min ? Math.ceil(min) : undefined;
      }),
      unplanned: useSoon(kitchen.unplanned, now),
      late: kitchen.late,
      lacks: by((m) => kitchen.lacks[m.id] && Object.values(kitchen.lacks[m.id]!).flat()),
      how: by((m) => {
        if (!m.recipe.items.some((i) => i.amount > 0)) return;
        // A box that is too small: the rest is cooked.
        const sources = this.sourcesOf(m, look, kitchen);
        return kitchen.fresh[m.id]?.length ? 'cook' : howOf(partsOf(m, sources), sources);
      }),
    };
  }

  /** All steps of a meal, with those of food that is cooked for it because no box has any. */
  private allSteps(m: MealView, look: Look, kitchen: Kitchen): { steps: Step[]; items: Item[]; names: Record<string, string>; base_servings: number } {
    const fresh = (kitchen.fresh[m.id] ?? []).map(({ component_id, ...f }): Fresh => ({ ...f, recipe: this.named(component_id, look) }));
    return withFresh(m.recipe, fresh, []).recipe;
  }
  /** What belongs to the evening of this day, for meals of the next one. */
  private tonight(date: string, look: Look, kitchen: Kitchen): Tonight[] {
    const next = addDays(date, 1);
    return this.mealsBetween(next, next).map((m) => this.mealView(m, look, true)).filter((m) => !m.eaten).flatMap((m) => {
      const r = this.allSteps(m, look, kitchen);
      return r.steps.flatMap((s): Tonight[] => {
        if (!s.work?.evening || nothingLeft(s.text, r.items)) return [];
        const text = s.text.replace(/\{(\w+)(#?)\}/g, (all, key: string, only: string) => {
          const i = r.items.find((x) => x.key === key);
          return i ? `${formatFood(scale(i.amount, r.base_servings, m.servings), i.unit, !!i.component_id)}${only ? '' : ` ${r.names[key]}`}` : all;
        });
        return [{ key: `${m.id}/${s.work.key}`, text, hint: s.work.hint, meal: { id: m.id, title: m.recipe.title } }];
      });
    });
  }

  /** With `before`, only what was eaten before that day comes off. */
  private calculate(look: Look, shopping: ShoppingItem[], until?: string, before?: string): Kitchen {
    return kitchen(this.input(look, shopping, until, before));
  }
  private input(look: Look, shopping: ShoppingItem[], until?: string, before?: string): KitchenInput {
    const lots = this.rows<Lot>('stock');
    const remind = addDays(today(), -REMIND_DAYS);
    const since = countedSince(lots);
    const from = since && since < remind ? since : remind;
    const batches = look.batches!().filter((b) => !before || b.cooked_at < `${before}T00:00:00.000Z`);
    const tasks = before ? [] : this.openTasks(remind);
    return { lots, batches, meals: this.mealsBetween(from, before ? addDays(before, -1) : '9999-12-31'), eaten: this.eatenBetween(from, '9999-12-31'), shopping, look, until, pots: tasks.filter((t) => t.cook !== null && t.date >= today()), tasks, times: new Map([...this.timesBetween(today(), '9999-12-31')].map(([id, t]) => [id, t.time])) };
  }

  /** Food counted on the day of these meals or batches: what should be left now, to compare with what is there. */
  leftNow(ids: string[]): LeftNow[] {
    return leftNow(this.input(this.lookup(), []), ids);
  }
  /** Of these meals, just eaten: what was missing in a box, when it was more than a little. */
  lessInBox(ids: string[]): LessInBox[] {
    const look = this.lookup();
    return ids.flatMap((id) => {
      const [meal, eaten] = [this.read('meal', id) as Meal | undefined, this.read('eaten', id) as Eaten | undefined];
      if (!meal || !eaten?.foods?.some((f) => f.component_id)) return [];
      const planned = mealRecipe(meal, meal.recipe_id ? look.recipe(meal.recipe_id) : undefined).recipe.items;
      const portions = this.portionsOf(meal, eaten.foods as Item[], look);
      return planned.flatMap((i): LessInBox[] => {
        const had = eaten.foods!.find((f) => f.key === i.key)?.amount;
        const p = portions[i.key];
        if (!i.component_id || !had || isEnough(i.amount - had, i.amount)) return [];
        const factor = i.state === 'cooked' || !p ? 1 : p.cooked_g / p.basis_g;
        return [{ meal_id: id, key: i.key, name: look.recipe(i.component_id)?.title ?? i.key, cooked: i.state === 'cooked' || !!p, had: had * factor, planned: i.amount * factor }];
      });
    });
  }
  /** Boxes these meals nearly empty, and food cooked with them that is not put away yet. */
  after(ids: string[]): AfterMeal {
    const look = this.lookup();
    const { rest, along } = this.calculate(look, []);
    return {
      rest: ids.flatMap((id) => {
        const meal = rest[id] && (this.read('meal', id) as Meal | undefined);
        if (!meal) return [];
        const { items } = mealRecipe(meal, meal.recipe_id ? look.recipe(meal.recipe_id) : undefined, (this.read('eaten', id) as Eaten | undefined)?.foods).recipe;
        return items.flatMap((i) => {
          const r = rest[id]![i.key];
          return r && i.component_id ? [{ meal_id: id, key: i.key, component_id: i.component_id, name: look.recipe(i.component_id)?.title ?? i.key, g: r.cooked_g ?? r.basis_g, cooked: r.cooked_g !== null, amount: withRest(i, r) }] : [];
        });
      }),
      weigh: ids.flatMap((id) => (along[id] ?? []).filter((a) => a.set).map((a) => ({ ...a, meal_id: id }))),
    };
  }
  private batches(): Batch[] {
    return this.all(`${from('batch')} WHERE t.deleted_at IS NULL ORDER BY t.cooked_at DESC, t.id`).map((r) => flat<Batch>(r));
  }

  private eatenBetween(from: string, to: string): Map<string, Eaten> {
    return new Map(this.all('SELECT e.*, f.foods FROM meals_eaten e JOIN meals m ON m.id = e.id LEFT JOIN food_log f ON f.id = e.id AND f.deleted_at IS NULL WHERE m.date BETWEEN ? AND ? AND e.deleted_at IS NULL', from, to).map((r) => [r.id as string, flat<Eaten>(r)]));
  }

  private timesBetween(from: string, to: string): Map<string, MealTime> {
    return new Map(this.all('SELECT t.* FROM meal_times t JOIN meals m ON m.id = t.id WHERE m.date BETWEEN ? AND ? AND t.deleted_at IS NULL', from, to).map((r) => [r.id as string, flat<MealTime>(r)]));
  }
  private tasksBetween(from: string, to: string): Task[] {
    return this.all(`${TASK} WHERE t.date BETWEEN ? AND ? AND t.deleted_at IS NULL ORDER BY t.date, t.position, t.created_at, t.id`, from, to).map((r) => flat<Task>(r));
  }
  /** Open tasks, in order. */
  private openTasks(from: string): Task[] {
    return this.all(`${TASK} WHERE t.status = 'open' AND t.date >= ? AND t.deleted_at IS NULL ORDER BY t.date, t.position, t.created_at, t.id`, from).map((r) => flat<Task>(r));
  }
  private lateTasks(): Task[] {
    return this.tasksBetween(addDays(today(), -REMIND_DAYS), addDays(today(), -1)).filter((t) => t.status === 'open');
  }

  task(id: string): Task {
    const task = this.read('task', id) as Task | undefined;
    if (!task) throw new StoreError(404, `No task "${id}"`);
    return task;
  }

  /** Done, from the notification. Does nothing when it is no longer open. */
  tick(id: string) {
    const task = this.read('task', id) as Task | undefined;
    if (task?.status === 'open') this.change([{ kind: 'task', id, base_version: task.version, data: { status: 'done' } }]);
  }

  /** What reminders are made of, from a day on: open tasks, and meals with a start for cooking. */
  toRemind(from: string): { tasks: Task[]; cooking: (Cooking & { updated_at: string })[] } {
    const cooking = this.all(`SELECT t.id, m.date, coalesce(nullif(m.title, ''), r.title, m.role) AS title, t.time, t.exact, t.important, t.start_min, t.updated_at
      FROM meal_times t JOIN meals m ON m.id = t.id AND m.deleted_at IS NULL LEFT JOIN recipes r ON r.id = m.recipe_id LEFT JOIN meals_eaten e ON e.id = m.id AND e.deleted_at IS NULL
      WHERE t.deleted_at IS NULL AND t.start_min IS NOT NULL AND e.id IS NULL AND m.date >= ?`, from);
    return { tasks: this.tasksBetween(from, '9999-12-31').filter((t) => t.status === 'open' && t.time), cooking: cooking.map((r) => flat<Cooking & { updated_at: string }>(r)) };
  }

  /** For the evening check: meals to confirm, food that runs out unplanned, what has to thaw and what is early tomorrow. */
  evening(date: string, food: boolean) {
    const meals = this.all(`SELECT coalesce(nullif(m.title, ''), r.title, m.role) AS title FROM meals m LEFT JOIN recipes r ON r.id = m.recipe_id LEFT JOIN meals_eaten e ON e.id = m.id AND e.deleted_at IS NULL
      WHERE m.deleted_at IS NULL AND e.id IS NULL AND m.date BETWEEN ? AND ? ORDER BY m.date, m.position`, addDays(date, -REMIND_DAYS), date).map((r) => r.title as string);
    const soon = addDays(date, 2);
    const look = this.lookup();
    const kitchen = this.calculate(look, []);
    const ahead = this.tonight(date, look, kitchen).map((t) => t.text);
    const thaw = kitchen.thaw.filter((t) => t.meal.date === addDays(date, 1)).map((t) => t.name);
    const use_up = !food ? [] : kitchen.foods.flatMap((f) => {
      const lot = f.lots.filter((l) => l.use_by && l.use_by <= soon && !l.reserve && l.left !== 0 && (!f.needed.length || l.too_late_for.length) && !(l.best_before && l.use_by < date)).sort((a, b) => a.use_by!.localeCompare(b.use_by!))[0];
      return lot ? [{ name: f.name, use_by: lot.use_by! }] : [];
    });
    const next = addDays(date, 1);
    const take = this.toTake([date]).flatMap((d) => d.take).filter((d) => d.at && d.remind && !d.intake).map((d) => d.name);
    // Once a week, and daily when it is almost gone.
    const sunday = new Date(`${date}T12:00Z`).getUTCDay() === 0;
    const mine = this.supplementRows().filter((s) => takenOn(s, date) && !s.ordered_on);
    const supplies = this.supplies(mine);
    const low = mine.flatMap((s) => {
      const left = supplies.get(s.id);
      return left?.low && (sunday || left.doses <= 3) ? [lowText(s, left.doses)] : [];
    });
    return { date, meals, ahead, use_up, thaw: [...new Set(thaw)], take, low, tasks: this.tasksBetween(next, next).filter((t) => t.status === 'open' && t.time && t.time < '10:00') };
  }

  // ---------- supplements and medicines ----------

  private supplementRows(): Supplement[] {
    return this.all('SELECT * FROM supplements WHERE deleted_at IS NULL ORDER BY medicine DESC, name COLLATE NOCASE, id').map((r) => flat<Supplement>(r));
  }
  private intakesBetween(from: string, to: string): Intake[] {
    return this.all('SELECT i.* FROM intakes i JOIN supplements s ON s.id = i.supplement_id AND s.deleted_at IS NULL WHERE i.date BETWEEN ? AND ? AND i.deleted_at IS NULL ORDER BY i.id', from, to).map((r) => flat<Intake>(r));
  }
  /** Everything taken since the oldest count, for what is left. */
  private supplies(supplements: Supplement[]): Map<string, Supply> {
    const since = supplements.flatMap((s) => (s.counted_at ? [today(new Date(s.counted_at))] : [])).sort()[0];
    const intakes = since ? this.intakesBetween(since, '9999-12-31') : [];
    return new Map(supplements.map((s) => [s.id, supplyOf(s, intakes)]));
  }

  supplements(): SupplementsView {
    const now = today();
    const all = this.supplementRows();
    const supplies = this.supplies(all);
    const dates = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(now, -i));
    const intakes = new Map(this.intakesBetween(dates.at(-1)!, now).map((i) => [i.id, i]));
    return {
      today: now, changes: this.activeChanges(this.lookup(), 'supplements'),
      supplements: all.map((s) => ({
        ...s, supply: supplies.get(s.id)!,
        days: dates.flatMap((date) => {
          const i = intakes.get(`${s.id}/${date}`);
          return i || takenOn(s, date) ? [{ date, status: i?.status ?? null, amount: i?.amount ?? null }] : [];
        }),
      })),
    };
  }

  /** What to take on these days, and since when Nourish knows about it. */
  toTake(dates: string[]): { date: string; take: (Due & { created_at: string })[] }[] {
    const supplements = this.supplementRows();
    if (!supplements.length) return [];
    const intakes = this.intakesBetween(dates[0]!, dates.at(-1)!);
    const look = this.lookup();
    return dates.map((date) => ({ date, take: dueOn(date, supplements, intakes, () => this.mealFats(date, look)).map((d) => ({ ...d, created_at: supplements.find((s) => s.id === d.id)!.created_at })) }));
  }
  private mealFats(date: string, look: Look): MealFat[] {
    const eaten = this.eatenBetween(date, date);
    const times = this.timesBetween(date, date);
    return this.mealsOn(date).map((m) => mealFat(m, m.title || (m.recipe_id && look.recipe(m.recipe_id)?.title) || m.role, mealMacros(m, look, eaten.get(m.id)?.foods), eaten.get(m.id), times.get(m.id)));
  }

  /** Taken, from the notification. Ticked ones stay as they are. */
  takeAll(date: string, which: (d: Due) => boolean) {
    const open = this.toTake([date]).flatMap((d) => d.take).filter((d) => d.at && !d.intake && which(d));
    if (open.length) this.change(open.map((d) => ({ kind: 'intake', id: `${d.id}/${date}`, base_version: null, data: { status: 'taken' } })));
  }

  private rows<T>(table: 'stock' | 'shopping'): T[] {
    return this.all(table === 'stock' ? `${STOCK} ORDER BY s.created_at, s.id` : 'SELECT * FROM shopping WHERE deleted_at IS NULL ORDER BY created_at, id').map((r) => flat<T>(r));
  }

  private openMeals(): OpenMeal[] {
    return this.all(`SELECT m.id, m.date, m.role, coalesce(nullif(m.title, ''), r.title, m.role) AS title FROM meals m
      LEFT JOIN recipes r ON r.id = m.recipe_id LEFT JOIN meals_eaten e ON e.id = m.id AND e.deleted_at IS NULL
      WHERE m.deleted_at IS NULL AND e.id IS NULL AND m.date >= ? AND m.date < ? ORDER BY m.date, m.position`, addDays(today(), -REMIND_DAYS), today()) as OpenMeal[];
  }

  /** Changes by Claude that can still be undone. Checking them takes time, so they are only read when somebody looks at them. */
  done(page: Page, date?: string): ChangeView[] {
    return this.activeChanges(this.lookup(), page, date, this.accepted);
  }
  /** Which version of a meal Claude made. */
  private byClaude = this.kept('writes', () => {
    const made = new Set<string>();
    for (const { applied } of this.all("SELECT applied FROM plan_changes WHERE status = 'accepted' AND created_at >= ? AND id NOT IN (SELECT id FROM app_fixes)", addDays(today(), -UNDO_DAYS)))
      for (const a of JSON.parse(applied) as Applied[]) if (a.kind === 'meal') made.add(`${a.id}/${a.version}`);
    return made;
  }, () => today());

  /** Open suggestions for a page. For the plan, those of a week. */
  private activeChanges(look: Look, page: Page, date?: string, list = this.suggested): ChangeView[] {
    const { rows, known } = list();
    const kinds: Kind[] = PAGES[page];
    const from = date && monday(date);
    const wanted = (dates: string[]) => (page === 'targets' ? !dates.length : !from || dates.some((d) => d >= from && d <= addDays(from, 6)));
    return this.using(known, () => rows.filter((r) => r.kinds.some((k) => kinds.includes(k)) && wanted(r.dates)).map((r) => this.changeView(r.c, look)));
  }
  private suggested = this.kept('writes', () => this.changesWith('open'));
  private accepted = this.kept('writes', () => this.changesWith('accepted'), () => today());
  private changesWith(status: 'open' | 'accepted') {
    const all = this.all('SELECT * FROM plan_changes WHERE status = ? AND created_at >= ? ORDER BY created_at DESC, id', status, status === 'open' ? '' : addDays(today(), -UNDO_DAYS))
      .map((c) => ({ c, touches: JSON.parse(c.changes) as PlanChange[] }));
    const known = this.together(all.flatMap((r) => r.touches));
    const rows = this.using(known, () => all.filter(({ c }) => c.status === 'open' || this.untouched(c)).map(({ c, touches }) => ({ c, kinds: touches.map((t) => t.kind), dates: this.datesOf(c) })));
    return { rows, known };
  }

  private using<T>(known: Known, fn: () => T): T {
    this.known = known;
    try {
      return fn();
    } finally {
      this.known = undefined;
    }
  }

  /** Reads the records these changes are about at once. One by one would take too much computing time on Cloudflare. */
  private together(changes: PlanChange[]): Known {
    const ids = new Map<Kind, Set<string>>();
    const need = (kind: Kind, id: string) => void (ids.get(kind) ?? ids.set(kind, new Set()).get(kind)!).add(id);
    for (const c of changes) {
      need(c.kind, c.id!);
      if (c.kind === 'eaten' || c.kind === 'meal_time') need('meal', c.id);
      if (c.kind === 'intake') need('supplement', c.id.split('/')[0]!);
    }
    const known: Known = new Map([...ids].map(([kind, set]) => [kind, new Map([...set].map((id) => [id, undefined as Row | undefined]))]));
    for (const [kind, rows] of known) {
      const list = JSON.stringify([...rows.keys()]);
      for (const r of this.all(`${from(kind)} WHERE t.id IN (SELECT value FROM json_each(?))`, list)) rows.set(r.id, r);
      if (kind !== 'meal') continue;
      for (const table of ['meal_changes', 'meal_items', 'meal_cooks'] as const) {
        const lists = Map.groupBy(this.all(`${MEAL_LIST[table]('IN (SELECT value FROM json_each(?))')}`, list), (r) => r.meal_id as string);
        for (const [id, r] of rows) if (r) r[table] = lists.get(id) ?? [];
      }
    }
    return known;
  }

  /** Whether nothing a carried out change touched was changed since. */
  private untouched(row: Row): boolean {
    return row.status === 'accepted' && (JSON.parse(row.applied) as Applied[]).every((a) => this.version(a.kind, a.id) === a.version || !!this.onTop(a));
  }
  /** The last thing after this was a small change by the app, or its undo. That goes along when this is undone. */
  private onTop(a: Applied): Row | undefined {
    const version = a.kind === 'meal' ? this.version(a.kind, a.id) : null;
    if (version === null || version <= a.version) return undefined;
    return this.all('SELECT c.* FROM app_fixes f JOIN plan_changes c ON c.id = f.id').find((f) =>
      (JSON.parse(f.applied) as Applied[]).some((x) => x.id === a.id && x.version === a.version + 1 && version === x.version + (f.status === 'undone' ? 1 : 0)));
  }

  private datesOf(row: Row): string[] {
    const before = new Map(((row.applied ? JSON.parse(row.applied) : []) as Applied[]).map((a) => [a.id, a.before]));
    const dates = (JSON.parse(row.changes) as PlanChange[]).flatMap((c) =>
      c.kind === 'day' ? [c.id] : c.kind === 'intake' ? [c.id.split('/')[1]] : c.kind === 'task' ? [c.data?.date, before.get(c.id!)?.date, this.stored('task', c.id!)?.date] : c.kind === 'eaten' || c.kind === 'meal_time' ? [this.stored('meal', c.id!)?.date] : c.kind === 'meal' ? [c.data?.date, before.get(c.id!)?.date, this.stored('meal', c.id!)?.date] : []);
    return [...new Set(dates.filter((d): d is string => !!d))].sort();
  }

  meal(id: string): MealView {
    const meal = this.read('meal', id) as Meal | undefined;
    if (!meal) throw new StoreError(404, `No meal "${id}"`);
    const look = this.lookup();
    const view = this.mealView(meal, look, true);
    if (!view.recipe.items.length) return view;
    const kitchen = this.calculate(look, []);
    const { rest, along, lacks, late } = kitchen;
    const fresh = (kitchen.fresh[id] ?? []).map(({ component_id, ...f }): Fresh => ({ ...f, recipe: this.named(component_id, look) }));
    const cooked = this.portionsOf(meal, view.eaten ? view.recipe.items : [], look, kitchen);
    const sources = this.sourcesOf(view, look, kitchen);
    return { ...view, ...(!view.eaten && { sources, lacks: lacks[id] ?? {}, late: late.find((l) => l.meal_id === id), fresh }), along: along[id] ?? [], recipe: { ...view.recipe, cooked, rest: rest[id] ?? {} } };
  }

  /** Where each food of a meal comes from. */
  private sourcesOf(view: MealView, look: Look, { boxes, foods }: Kitchen): Record<string, Source> {
    return Object.fromEntries(view.recipe.items.map((i): [string, Source] => {
      const c = i.component_id ? look.recipe(i.component_id) : undefined;
      const s = c?.steps.reduce((n, x) => n + (x.timer_s ?? 0), 0);
      const lots = foods.find((f) => f.ingredient_id && f.ingredient_id === i.ingredient_id)?.lots.filter((l) => l.left !== 0 && l.level !== 'empty') ?? [];
      const from = i.component_id ? boxes[view.id]?.[i.key] : lots.find((l) => l.place !== 'freezer') ?? lots[0];
      return [i.key, { place: from?.place ?? null, use_by: from?.use_by ?? null, reheat: c?.component?.reheat ?? '', cook_min: s ? Math.ceil(s / 60) : null }];
    }));
  }

  /** What a meal takes out of weighed boxes. For `eaten` foods also when the box was counted again since: the count no longer says from which box. */
  private portionsOf(meal: Meal, eaten: Item[], look: Look, { cooked: all } = this.calculate(look, [])): Record<string, Portion> {
    const cooked = { ...all[meal.id] };
    for (const i of eaten) {
      const b = i.component_id && i.amount && (i.unit === 'g' || i.unit === 'pc') && !cooked[i.key] ? batchFor(look, i.component_id, meal.date) : undefined;
      if (b) cooked[i.key] = i.state === 'cooked' ? { cooked_g: i.amount, basis_g: (i.amount * b.basis_g) / b.cooked_g } : { basis_g: i.amount, cooked_g: (i.amount * b.cooked_g) / b.basis_g };
    }
    return cooked;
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
      eaten: this.all('SELECT e.*, f.foods FROM meals_eaten e JOIN meals m ON m.id = e.id AND m.deleted_at IS NULL LEFT JOIN food_log f ON f.id = e.id AND f.deleted_at IS NULL WHERE e.deleted_at IS NULL ORDER BY e.id').map((r) => flat<Eaten>(r)),
      tasks: this.tasksBetween('0000', '9999-12-31'),
      times: [...this.timesBetween('0000', '9999-12-31').values()],
      supplements: this.supplementRows(),
      intakes: this.intakesBetween('0000', '9999-12-31'),
      batches: this.batches().reverse(),
      stock: this.rows<Lot>('stock'),
      shopping: this.rows<ShoppingItem>('shopping'),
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
    for (const b of this.all('SELECT DISTINCT component_id FROM batches WHERE deleted_at IS NULL')) visit(null, b.component_id);
    for (const b of this.all('SELECT items FROM batch_items WHERE deleted_at IS NULL')) for (const i of JSON.parse(b.items) as Food[]) visit(i.ingredient_id, i.component_id);
    for (const k of this.all('SELECT DISTINCT component_id FROM meal_cooks WHERE deleted_at IS NULL')) visit(null, k.component_id);
    for (const i of this.all('SELECT DISTINCT ingredient_id, component_id FROM meal_items WHERE deleted_at IS NULL')) visit(i.ingredient_id, i.component_id);
    for (const f of this.all('SELECT foods FROM food_log WHERE deleted_at IS NULL')) for (const i of JSON.parse(f.foods) as Food[]) visit(i.ingredient_id, i.component_id);
    return out;
  }

  // ---------- changing ----------

  /** Marco's own change, made in the app. Gives back what undoes it, as long as nothing was changed again since. */
  change(input: unknown): PlanChangeInput[] {
    return this.tx(() => {
      const changes = this.checked(input);
      const applied = this.apply(changes);
      const kinds = changes.map((c) => c.kind);
      if (kinds.some((k) => FOOD.includes(k))) this.onChange?.('change');
      // Other targets are wanted, not a problem that came up.
      else if (kinds.includes('target')) this.onChange?.('claude');
      // A record that is gone starts anew, so it has no version to name.
      return applied.toReversed().map((a) => ({ kind: a.kind, id: a.id, base_version: this.read(a.kind, a.id) ? a.version : null, data: a.before }) as PlanChangeInput);
    });
  }
  /** Told about every change that can lead to a problem with food, see notices.ts. */
  onChange?: (what: Touched) => void;

  /** Marco bought something. `trip`: the shopping trip that is done with it. */
  bought(items: Bought[], trip?: string): void {
    this.tx(() => {
      this.change(this.purchase(items));
      if (trip) this.tick(trip);
      this.useRests();
    });
  }
  /** The same, told to Claude, so it can be undone. */
  proposeBought(items: Bought[]): Proposed {
    return this.propose(this.purchase(items), 'Bought', true);
  }
  /** What has to change on the Migros list for the next trip. Saves nothing. */
  migros(onList: OnList[]): MigrosView {
    const k = this.kitchen();
    return migrosChanges(k, k.items, onList);
  }
  /** What is on the Migros list for Nourish from now on, by food. 0: nothing. */
  sentToMigros(items: { ingredient_id?: string | null; shopping_id?: string | null; packs: number }[]): Proposed {
    const rows = this.rows<ShoppingItem>('shopping');
    const changes = items.flatMap(({ ingredient_id, shopping_id, packs }): PlanChangeInput[] => {
      const mine = rows.filter((r) => (ingredient_id ? r.ingredient_id === ingredient_id : r.id === shopping_id));
      if (!ingredient_id && !mine.length) throw new StoreError(404, `"${shopping_id}" is not on the shopping list`);
      const keep = mine.find((r) => r.packs) ?? mine[0];
      if (!keep) return packs ? [{ kind: 'shopping', data: { ingredient_id, wanted: false, packs } }] : [];
      // An extra stays on the list of Nourish, only the mark goes.
      return mine.filter((r) => r === keep || r.packs).map((r): PlanChangeInput => {
        const now = r === keep ? packs : 0;
        return { kind: 'shopping', id: r.id, base_version: r.version, data: now ? { packs: now } : r.wanted ? { packs: null, sent_at: null } : null };
      });
    });
    if (!changes.length) throw new StoreError(400, 'Nothing to record');
    return this.propose(changes, 'On the Migros list', true);
  }
  /** Marco weighed cooked food: it becomes a batch with its boxes, and what went in comes off the stock. */
  weighed(input: unknown): string {
    const { id, changes } = this.weighing(input);
    this.tx(() => {
      this.change(changes);
      const box = this.one('SELECT b.id FROM boxes b JOIN stock s ON s.id = b.id WHERE b.batch_id = ? AND b.deleted_at IS NULL AND s.deleted_at IS NULL AND s.place = ? LIMIT 1', id, 'fridge');
      if (box) this.fixSmall(box.id);
    });
    return id;
  }

  /** Marco entered the date of a pack. Only now it is known which meals it is for. */
  dated(input: unknown): void {
    this.tx(() => {
      this.change(input);
      for (const c of this.checked(input)) if (c.kind === 'stock' && c.data?.use_by) this.fixSmall(c.id!);
    });
  }

  /**
   * A little more or less of a food than planned: later meals take it by themselves, by 10% at most (shared/fix.ts). Only when every day it
   * touches meets its targets afterwards and nothing more has to be bought, thawed or cooked. Otherwise nothing happens, and the app asks as usual.
   */
  private fixSmall(lot_id: string): void {
    if (this.one('SELECT id FROM app_fixes WHERE lot_id = ?', lot_id)) return;
    const now = today();
    const look = this.lookup();
    const k = this.calculate(look, []);
    const food = k.foods.find((f) => f.lots.some((l) => l.id === lot_id));
    const lot = food?.lots.find((l) => l.id === lot_id);
    if (!food || !lot || lot.unit !== 'g' || lot.reserve || lot.spare === null || !lot.use_by || lot.best_before || sliceOf({ ...food, unit: 'g' }, look)) return;
    const fixed = new Set(this.all("SELECT c.changes FROM app_fixes f JOIN plan_changes c ON c.id = f.id WHERE c.status = 'accepted'").flatMap((r) => (JSON.parse(r.changes) as PlanChange[]).map((c) => c.id!)));
    const covered = (id: string) => food.lots.reduce((sum, l) => sum + l.needed_by.filter((n) => n.meal_id === id).reduce((n, x) => n + x.g, 0) * (l.batch ? l.batch.basis_g / l.batch.cooked_g : 1), 0);
    const uses = this.usesOf(food, lot.use_by, look).filter((u) => !fixed.has(u.meal.id));
    // A box that is almost enough counts as enough. The plan should still say what is really in it.
    const short = food.component_id ? uses.reduce((n, u) => n + u.item.amount - covered(u.meal.id), 0) : 0;
    const diff = short > 0.5 ? -short : lot.spare;
    const amountsOf = (list: typeof uses) => share(list.map((u) => ({ meal_id: u.meal.id, amount: u.item.amount })), diff, !food.component_id);
    const changesOf = (shares: Use[]) => shares.map((s) => amountChange(uses.find((u) => u.meal.id === s.meal_id)!, s.amount));
    let list = uses;
    for (let n = 0; n < 3; n++) {
      const shares = amountsOf(list);
      if (!shares.length) return;
      const changes = changesOf(shares);
      const dates = [...new Set(shares.map((s) => uses.find((u) => u.meal.id === s.meal_id)!.meal.date))];
      const { bad, more } = this.trial(changes, () => {
        const then = this.lookup();
        const days = [...new Set(dates.map(monday))].flatMap((d) => this.week(d, then).days);
        const after = this.calculate(this.lookup(), []);
        return {
          bad: dates.filter((d) => { const { checks } = days.find((x) => x.date === d)!; return !checks.length || checks.some((c) => c.state !== 'ok'); }),
          more: after.thaw.length > k.thaw.length || after.shopping.lines.some((l) => l.buy && l.buy.amount > (k.shopping.lines.find((x) => x.key === l.key)?.buy?.amount ?? 0) + 0.01) || after.to_cook.some((c) => (c.g ?? 0) > (k.to_cook.find((x) => x.component_id === c.component_id)?.g ?? 0) + 0.01),
        };
      });
      if (more) return;
      if (!bad.length) {
        const grams = (g: number) => (lot.batch ? (g * lot.batch.cooked_g) / lot.batch.basis_g : g);
        const what = shares.map((s) => { const u = uses.find((x) => x.meal.id === s.meal_id)!; return `${dayText(u.meal.date)}: ${formatAmount(grams(Math.abs(s.amount - u.item.amount)), 'g')} ${diff > 0 ? 'more' : 'less'} ${food.name}`; }).join('. ');
        const { id } = this.propose(changes, `${what}. ${diff < 0 ? 'The pot gave a little less' : food.component_id ? 'The pot gave a little more' : 'So nothing is left over'}`, true);
        this.put('app_fixes', { id, lot_id });
        return;
      }
      list = list.filter((u) => !bad.includes(u.meal.date));
    }
  }
  /** Later meals that use this food once, in dry or raw grams. Today's may be on the stove already. */
  private usesOf(food: { component_id: string | null; ingredient_id: string | null }, until: string, look: Lookup): { meal: Meal; item: Item }[] {
    const from = addDays(today(), 1);
    const eaten = this.eatenBetween(from, until);
    return this.mealsBetween(from, until).flatMap((meal) => {
      if (eaten.has(meal.id) || meal.steps) return [];
      const items = mealRecipe(meal, meal.recipe_id ? (look.recipe(meal.recipe_id) as Recipe | undefined) : undefined).recipe.items.filter((i) => i.amount > 0 && (food.component_id ? i.component_id === food.component_id : i.ingredient_id === food.ingredient_id));
      return items.length === 1 && items[0]!.unit === 'g' && items[0]!.state !== 'cooked' ? [{ meal, item: items[0]! }] : [];
    });
  }
  /**
   * A small rest of a pack or a box that stays over after the last planned meal: the meals take it, if it is 10% at most. Called after
   * shopping and when a plan by Claude is accepted, never after a change by hand: an amount typed by Marco stays as it is.
   */
  private useRests(): void {
    const small = Object.values(this.calculate(this.lookup(), []).rest).flatMap((r) => Object.values(r));
    // Each one works out the whole plan again.
    for (const l of small.slice(0, 2)) this.fixSmall(l.lot_id);
  }
  /** What a box has more than planned, shared between the later meals that use it anyway. null: there are none. */
  private sharing(lot_id: string): { uses: { meal: Meal; item: Item; more: number }[]; name: string; grams: (g: number) => number } | null {
    const look = this.lookup();
    const k = this.calculate(look, []);
    const food = k.foods.find((f) => f.lots.some((l) => l.id === lot_id));
    const lot = food?.lots.find((l) => l.id === lot_id);
    if (!food || !lot?.use_by || lot.unit !== 'g' || !lot.spare) return null;
    const uses = this.usesOf(food, lot.use_by, look);
    const sum = uses.reduce((n, u) => n + u.item.amount, 0);
    // Rounded down, so there is enough of it.
    const step = sliceOf({ ...food, unit: 'g' }, look) ?? 1;
    const more = uses.map((u) => ({ ...u, more: Math.floor((lot.spare! * u.item.amount) / sum / step) * step })).filter((u) => u.more > 0);
    return more.length ? { uses: more, name: food.name, grams: (g) => (lot.batch ? (g * lot.batch.cooked_g) / lot.batch.basis_g : g) } : null;
  }
  shareView(lot_id: string): ShareView | null {
    const s = this.sharing(lot_id);
    if (!s) return null;
    const over = (date: string) => this.week(date).days.find((d) => d.date === date)!.checks.filter((c) => c.state === 'over').map((c) => c.nutrient);
    const dates = [...new Set(s.uses.map((u) => u.meal.date))];
    const before = new Map(dates.map((d) => [d, over(d)]));
    const after = this.trial(s.uses.map((u) => amountChange(u, u.item.amount + u.more)), () => dates.filter((d) => over(d).some((n) => !before.get(d)!.includes(n))));
    return { meals: s.uses.length, text: [...Map.groupBy(s.uses, (u) => u.meal.date)].map(([d, list]) => `${dayText(d)}: ${formatAmount(list.reduce((n, u) => n + s.grams(u.more), 0), 'g')} more`).join(', '), over: after };
  }
  /** Marco tapped it, so it is done also when a day then is over its targets: he saw that before. */
  share(lot_id: string): void {
    this.tx(() => {
      const s = this.sharing(lot_id);
      if (!s) throw new StoreError(409, 'No later meal uses this food any more');
      const what = s.uses.map((u) => `${dayText(u.meal.date)}: ${formatAmount(s.grams(u.more), 'g')} more ${s.name}`).join('. ');
      const { id } = this.propose(s.uses.map((u) => amountChange(u, u.item.amount + u.more)), `${what}. Shared between the meals`, true);
      this.put('app_fixes', { id, lot_id });
    });
  }
  /** Where food without a meal fits, the best place first. Nothing is saved. */
  places(lot_id: string): Fit[] {
    const look = this.lookup();
    const k = this.calculate(look, []);
    const u = k.unplanned.find((x) => x.lot_id === lot_id);
    if (!u) return [];
    const { batch } = k.foods.flatMap((f) => f.lots).find((l) => l.id === lot_id)!;
    const from = today();
    // Nobody plans further ahead, and a long date would take too much computing time.
    const to = [u.use_by, addDays(from, 13)].sort()[0]!;
    const eaten = this.eatenBetween(from, to);
    const types = new Map(this.all('SELECT id, type FROM plan_days WHERE id BETWEEN ? AND ? AND deleted_at IS NULL', from, to).map((r) => [r.id as string, r.type as Day['type']]));
    const targets = this.targets();
    const days = [...Map.groupBy(this.mealsBetween(from, to), (m) => m.date)].map(([date, meals]) => ({ date, meals, eaten, target: targetFor(date, types.get(date) ?? null, targets) }));
    // Not when the food it replaces is then the one without a meal. Each try works out the whole stock, so only a few.
    const known = new Map(k.unplanned.map((x) => [x.lot_id, x.item.amount]));
    return fits(u, days, look, this.store.everyRecipe().values(), (g) => (batch ? (g * batch.cooked_g) / batch.basis_g : g)).slice(0, 5)
      .filter((f) => this.trial([f.change], () => this.calculate(this.lookup(), []).unplanned.every((x) => x.item.amount <= (known.get(x.lot_id) ?? 0) + 0.1))).slice(0, 3);
  }
  /** Small changes that bring a day into its targets, with nothing new to buy, thaw or cook. null: there are none. Nothing is saved. */
  balance(date: string): Balance | null {
    needDate(date);
    const look = this.lookup();
    const day = this.week(date, look).days.find((d) => d.date === date)!;
    if (date < today() || !day.target) return null;
    const parts = day.meals.filter((m) => !m.eaten && !m.estimate).flatMap((meal) => meal.recipe.items.map((item) => ({ meal, item })));
    if (!offTarget(day.checks).length) return null;
    const k = this.calculate(this.lookup(), []);
    const foods = new Map(k.foods.map((f) => [f.key, f]));
    // More only of what is there to spare, or is bought or cooked anyway.
    const coming = new Set([...k.shopping.lines.filter((l) => l.buy).map((l) => l.key), ...k.to_cook.map((t) => `c/${t.component_id}`)]);
    const noMore = new Set(parts.map((p) => p.item).filter((i) => !coming.has(foodKey(i)) && !hasSpare(foods.get(foodKey(i)), i.amount * MOST, i.unit, date)).map(foodKey));
    const found = balance(day.macros, day.target, parts, look, noMore);
    if (!found) return null;
    const changes = [...Map.groupBy(found, (f) => f.meal)].map(([meal, list]): PlanChangeInput => ({
      kind: 'meal', id: meal.id, base_version: meal.version,
      // One after another, because several foods can be in the same meal.
      data: list.reduce((data, f) => ({ ...data, ...amountChange({ meal: { ...meal, ...data }, item: f.item }, f.amount).data }), {}),
    }));
    const lacks = (x: Kitchen) => [...x.thaw.map((t) => `${t.lot_id}/${t.meal.id}`), ...x.shopping.lines.filter((l) => l.buy).map((l) => l.key), ...x.to_cook.map((t) => `c/${t.component_id}`)];
    const before = new Set(lacks(k));
    const fits = this.trial(changes, () => !offTarget(this.week(date, this.lookup()).days.find((d) => d.date === date)!.checks).length && lacks(this.calculate(this.lookup(), [])).every((key) => before.has(key)));
    if (!fits) return null;
    return {
      changes,
      lines: found.map(({ meal, item, amount }) => {
        const box = meal.recipe.cooked?.[item.key];
        // As on the scale: cooked grams, if all of it comes from a box.
        const factor = box && isEnough(item.amount - box.basis_g, item.amount) ? box.cooked_g / box.basis_g : 1;
        const [was, now] = [item.amount, amount].map((g) => formatAmount(Math.round(g * factor), item.unit)) as [string, string];
        return { key: `${meal.id}/${item.key}`, meal: meal.role, food: meal.recipe.names[item.key] ?? item.key, was, now };
      }),
    };
  }
  /**
   * What Claude plans of bread and the like, in whole slices: the other foods make up the difference. Only amounts that are new. What Marco said,
   * and what a meal had before, stays. `open`: rounded from the recipe, so the amount may still become another number of slices.
   */
  private wholeSlices(changes: PlanChangeInput[], said: string[]): { changes: PlanChangeInput[]; slices: string[]; open: Set<string> } {
    const look = this.lookup();
    const slices: string[] = [];
    const open = new Set<string>();
    const itemsOf = (m: Meal) => mealRecipe(m, m.recipe_id ? look.recipe(m.recipe_id) as Recipe | undefined : undefined).recipe;
    const out = changes.map((c): PlanChangeInput => {
      if (c.kind !== 'meal' || !c.data) return c;
      const old = this.read('meal', c.id!) as Meal | undefined;
      const meal = { ...MEAL_DEFAULTS, ...old, ...c.data } as Meal;
      if (meal.estimate) return c;
      const same = old?.recipe_id === meal.recipe_id ? new Map(itemsOf(old).items.map((i) => [i.key, i])) : new Map<string, Item>();
      const recipe = itemsOf(meal);
      let data = c.data;
      for (const item of recipe.items) {
        const slice = sliceOf(item, look);
        const was = same.get(item.key);
        if (!slice || item.amount <= 0 || said.includes(item.ingredient_id!) || (was?.ingredient_id === item.ingredient_id && was.amount === item.amount)) continue;
        const amount = inSlices(item.amount, slice);
        if (amount === item.amount) continue;
        slices.push(`${look.ingredient(item.ingredient_id!)!.name} ${formatAmount(amount, 'g')} instead of ${formatAmount(item.amount, 'g')} (${recipe.title}), because it is planned in whole slices`);
        if (!c.data.changes?.some((x) => x.key === item.key)) open.add(`${c.id}/${item.key}`);
        data = { ...data, ...amountChange({ meal: { ...meal, ...data } as Meal, item }, amount).data as typeof data };
      }
      return { ...c, data };
    });
    return { changes: out, slices, open };
  }
  /**
   * Claude chooses the dishes, this works out their amounts: as few other amounts as possible, so each day meets its targets. Only in meals that
   * are new or get another recipe, and nothing is saved. `said`: ids of foods whose amount Marco gave. `home`: no more than what is at home.
   */
  fit(input: PlanChangeInput[], said: string[] = [], home = false): { changes: PlanChangeInput[]; days: FittedDay[]; /** What was rounded to whole slices, in words. */ slices: string[] } {
    const { changes, slices, open } = this.wholeSlices(input.map((c) => (c.kind === 'meal' && !c.id ? { ...c, id: newId() } : c)), said);
    const fresh = new Map(changes.flatMap((c) => {
      if (c.kind !== 'meal' || !c.data || c.data.estimate) return [];
      const old = this.read('meal', c.id!) as Meal | undefined;
      return !old || (c.data.recipe_id !== undefined && c.data.recipe_id !== old.recipe_id) ? [[c.id!, c.data] as const] : [];
    }));
    if (!fresh.size) return { changes, days: [], slices };
    const { look, days, foods } = this.trial(changes, () => {
      const look = this.lookup();
      const dates = [...new Set([...fresh.keys()].map((id) => (this.read('meal', id) as Meal).date))].filter((d) => d >= today()).sort();
      const weeks = [...new Set(dates.map(monday))].flatMap((d) => this.week(d, look).days);
      return { look, days: dates.map((d) => weeks.find((x) => x.date === d)!), foods: new Map(this.calculate(this.lookup(), []).foods.map((f) => [f.key, f])) };
    });
    type Part = { meal: MealView; item: Item; choice: Choice; /** The boxes it comes from. */ box: string | null };
    const parts = days.map((day) => day.meals.flatMap((meal) => (meal.eaten || !fresh.has(meal.id) ? [] : meal.recipe.items.flatMap((item): Part[] => {
      const recipe = meal.recipe_id ? look.recipe(meal.recipe_id) as Recipe | undefined : undefined;
      const own = recipe?.items.find((i) => i.key === item.key);
      if ((item.unit !== 'g' && item.unit !== 'ml') || item.amount <= 0 || said.includes((item.component_id ?? item.ingredient_id)!) || (!open.has(`${meal.id}/${item.key}`) && fresh.get(meal.id)!.changes?.some((c) => c.key === item.key))) return [];
      const { totals, gaps } = itemMacros(item, look);
      if (gaps.some((g) => TARGETS.some(([n]) => g.nutrients.includes(n)))) return [];
      const food = foods.get(foodKey(item));
      const range = own?.range ?? RANGE;
      const most = item.amount * range.most / 100;
      // A box that is there keeps its amount, or is split.
      const box = item.component_id && food?.lots.some((l) => l.left !== 0 && l.level !== 'empty') ? foodKey(item) : null;
      const least = item.amount * range.least / 100;
      const top = home && !box && !food?.lots.some((l) => l.level === 'have') ? Math.min(most, item.amount + (food?.lots ?? []).reduce((n, l) => n + (l.unit === item.unit ? l.spare ?? 0 : 0), 0)) : most;
      const slice = sliceOf(item, look);
      return [{ meal, item, box, choice: {
        amount: item.amount, least, most: top, per: TARGETS.map(([n]) => totals[n] / item.amount),
        ...(box ? { only: [] } : slice && { only: slicesBetween(least, top, slice) }),
      } }];
    }))));
    // Equal parts of what is in the boxes, for two or three of these meals.
    const held = new Map<string, number>();
    for (const [box, list] of Map.groupBy(parts.flat().filter((p) => p.box), (p) => p.box!)) {
      const g = (foods.get(box)?.lots ?? []).reduce((n, l) => n + (l.unit === 'g' ? l.spare ?? 0 : 0), 0) + list.reduce((n, p) => n + p.item.amount, 0);
      held.set(box, g);
      for (const p of list) p.choice.only = [2, 3].filter((n) => n <= list.length).map((n) => Math.floor(g / n));
    }
    const run = () => days.map((day, i) => (day.target && isWhole(day, true) ? fit(day.macros.totals, day.target, parts[i]!.map((p) => p.choice)) : null));
    let found = run();
    const amount = (i: number, j: number) => found[i]?.get(j) ?? parts[i]![j]!.item.amount;
    const short = [...held].filter(([box, g]) => parts.flatMap((list, i) => list.map((p, j) => (p.box === box ? amount(i, j) : 0))).reduce((n, a) => n + a, 0) > g + 0.5 && found.some((f, i) => [...f?.keys() ?? []].some((j) => parts[i]![j]!.box === box)));
    if (short.length) {
      // Together they would take more than there is.
      for (const p of parts.flat()) if (short.some(([box]) => box === p.box)) p.choice.only = [];
      found = run();
    }
    const fitted = changes.map((c): PlanChangeInput => {
      if (c.kind !== 'meal' || !c.data || !fresh.has(c.id!)) return c;
      const mine = new Map(parts.flatMap((list, i) => list.flatMap((p, j) => (p.meal.id === c.id && found[i]?.has(j) ? [[p.item.key, found[i]!.get(j)!] as const] : []))));
      if (!mine.size) return c;
      const own = [...mine].filter(([key]) => !isAdded(key)).map(([key, amount]) => ({ key, amount }));
      return { ...c, data: {
        ...c.data, ...(own.length && { changes: [...(c.data.changes ?? []).filter((x) => !mine.has(x.key)), ...own] }),
        ...(c.data.items && { items: c.data.items.map((x) => ({ ...x, amount: mine.get(`added_${x.key}`) ?? x.amount })) }),
      } };
    });
    /** Over its targets without the new dishes too, so no other dish helps. */
    const tooMuch = (day: DayView) => offTarget(checkDay(dayMacros(day.meals.filter((m) => !fresh.has(m.id)).map((m) => m.macros)), day.target)).some((c) => c.state === 'over');
    return { changes: fitted, slices, days: days.map((day, i): FittedDay => {
      const off = whyOff(day, !!found[i]);
      const fits = !!found[i] && !off;
      return {
        date: day.date, fits, line: off?.line ?? (fits ? null : day.target ? 'Not planned to its end yet' : 'No targets for this day'), other: !!off && !off.unsure && !tooMuch(day),
        amounts: [...found[i] ?? []].map(([j, g]) => { const { meal, item } = parts[i]![j]!; return { meal: meal.recipe.title, food: meal.recipe.names[item.key] ?? item.key, was: formatFood(item.amount, item.unit, !!item.component_id), now: formatFood(g, item.unit, !!item.component_id) }; }),
      };
    }) };
  }
  /** What the app changed by itself on the last two days and can still be undone. */
  fixes(): { id: string; text: string; meals: string[] }[] {
    return this.all("SELECT c.* FROM app_fixes f JOIN plan_changes c ON c.id = f.id WHERE c.status = 'accepted' AND c.created_at >= ? ORDER BY c.created_at DESC", addDays(today(), -1))
      .filter((c) => this.untouched(c)).map((c) => ({ id: c.id, text: c.reason, meals: (JSON.parse(c.changes) as PlanChange[]).map((x) => x.id!) }));
  }
  /** What was cooked for later meals and not weighed. */
  putAway(input: unknown): void {
    const { meal_id, component_id, ingredient_id, state, g, cooked_g, place, use_by } = parse(restSchema, input);
    if ((this.read('eaten', meal_id) as Eaten | undefined)?.status !== 'eaten') throw new StoreError(400, 'Tick the meal first');
    this.tx(() => {
      const box = ingredient_id ? this.boxOf(ingredient_id, state!) : null;
      if (box?.isNew) this.store.saveRecipe(box.recipe, null);
      const id = box?.recipe.id ?? component_id!;
      if (cooked_g) return void this.weighed({ component_id: id, basis_g: g, cooked_g, boxes: [{ cooked_g, place, use_by }] });
      const look = this.lookup();
      const recipe = look.recipe(id) as Recipe | undefined;
      if (!recipe?.component) throw new StoreError(400, `"${id}" is not a component`);
      this.change(putAway(this.calculate(look, []), recipe, g, { place, use_by }, look));
    });
  }
  /** The component that a box of this food belongs to. Several fit, or none: a plain one of its own, with nothing but the food. */
  private boxOf(ingredient_id: string, state: 'raw' | 'dry'): { recipe: Partial<Recipe> & Pick<Recipe, 'id'>; isNew: boolean } {
    const food = this.store.getIngredient(ingredient_id);
    if (!food) throw new StoreError(404, `No ingredient "${ingredient_id}"`);
    const fits = this.all(`SELECT r.id FROM recipes r JOIN components c ON c.id = r.id AND c.deleted_at IS NULL
      JOIN recipe_items i ON i.recipe_id = r.id AND i.key = c.main_item AND i.deleted_at IS NULL
      WHERE r.deleted_at IS NULL AND i.ingredient_id = ? AND i.state = ? AND NOT EXISTS (SELECT 1 FROM dishes d WHERE d.id = r.id AND d.deleted_at IS NULL) ORDER BY r.id`, ingredient_id, state).map((r) => r.id as string);
    const own = fits.find((x) => x.startsWith(`cooked-${ingredient_id}`));
    const id = fits.length === 1 ? fits[0]! : own;
    if (id) return { recipe: this.store.getRecipe(id)!, isNew: false };
    let free = `cooked-${ingredient_id}`;
    for (let n = 2; this.store.getRecipe(free, true); n++) free = `cooked-${ingredient_id}-${n}`;
    return { isNew: true, recipe: {
      id: free, title: `Cooked ${food.name.replace(/^[A-ZÄÖÜ](?=[a-zäöü])/, (c) => c.toLowerCase())}`,
      component: { basis: state, main_item: 'food', fridge_days: null, freezer: true, dish: false, thaw: '', reheat: '' },
      items: [{ key: 'food', ingredient_id, component_id: null, amount: 100, unit: 'g', state, group: '', note: '' }],
    } };
  }
  box(ingredient_id: string, state: string): BoxOf {
    const { recipe } = this.boxOf(ingredient_id, state === 'dry' ? 'dry' : 'raw');
    return { title: recipe.title!, days: recipe.component!.fridge_days };
  }
  /** Where the pots of a skipped meal go: the next meal that needs the same food cooks it. */
  moved(id: string): Moved[] {
    const input = this.input(this.lookup(), []);
    if (input.eaten.get(id)?.status !== 'skipped') return [];
    const now = kitchen(input);
    const before = kitchen({ ...input, eaten: new Map([...input.eaten].filter(([k]) => k !== id)) });
    const later = (before.along[id] ?? []).filter((a) => a.set || before.fresh[id]?.some((f) => f.component_id === a.component_id));
    return later.flatMap((a) => {
      const to = a.meals.find((m) => now.fresh[m.id]?.some((f) => f.component_id === a.component_id));
      return to ? [{ food: a.title, meal: { id: to.id, title: to.title, date: to.date } }] : [];
    });
  }
  proposeWeighed(input: unknown): { change: Proposed; id: string } {
    const { id, changes } = this.weighing(input);
    return { id, change: this.propose(changes, 'Weighed', true) };
  }
  /** A meal ticked without internet, sent later. Sent twice because the answer got lost, it changes nothing. */
  ticked(input: unknown): void {
    const { id, status, at, version, sure } = parse(tickedSchema, input);
    this.tx(() => {
      const meal = this.read('meal', id) as Meal | undefined;
      if (!meal) throw new StoreError(404, 'This meal is no longer in the plan');
      const last = this.stored('eaten', id);
      const old = last && !last.deleted_at ? last : null;
      if (old?.status === status) return;
      const tapped = Math.min(Date.parse(at), Date.now());
      if (status === 'eaten' && meal.date > today(new Date(tapped))) throw new StoreError(400, 'This meal is still to come');
      if (!sure) {
        if (old) throw new StoreError(409, `It is already marked as ${old.status}`);
        if (last && Date.parse(last.updated_at) > tapped) throw new StoreError(409, 'It was marked and undone since');
        if (version !== undefined && version !== meal.version) throw new StoreError(409, 'The meal was changed since');
      }
      this.change([{ kind: 'eaten', id, base_version: old?.version ?? null, data: { status, at: this.eatenAt(meal, tapped) } }]);
    });
  }
  /** Changes with everything that is saved, so a phone knows whether its copy is still right. */
  stamp = this.kept('writes', (): string => String(this.one(`SELECT max(${COPIED.map((t) => `ifnull((SELECT max(updated_at) FROM ${t}), '')`).join(', ')}) AS at`)!.at));
  /** Marco ate something that was not planned: a meal that is already eaten, saved in one step. */
  logged(input: unknown): string {
    return this.tx(() => {
      const { id, changes } = this.logging(input);
      if (!changes.length) return id;
      this.apply(this.checked(changes));
      this.onChange?.('food');
      return id;
    });
  }
  /** The same, told to Claude, so it can be undone. */
  proposeLogged(input: unknown, mayAdd = false): { change: Proposed; id: string; day: DayView } {
    const { id, date, changes } = this.logging(input, mayAdd);
    const change = this.propose(changes, 'Ate something', true);
    return { id, change, day: this.dayView(date, this.mealsOn(date), this.lookup()) };
  }
  private logging(input: unknown, mayAdd = true): { id: string; date: string; changes: PlanChangeInput[] } {
    const { id = newId(), date = today(), time, role, title, foods, estimate } = parse(loggedSchema, input);
    // Sent again because the answer got lost: it is already there.
    if (this.stored('meal', id)) return { id, date, changes: [] };
    const now = Date.now();
    // On a past day without a time, the usual one for this meal counts.
    const clock = time ?? (date < today() ? usualTime(role) ?? '12:00' : null);
    const at = clock ? swissTime(date, clock) : now;
    if (date > today() || at > now + 60_000) throw new StoreError(400, 'This time is still to come');
    const items = foods.map(({ name, ...f }): Item => {
      if (name && !mayAdd) throw new StoreError(400, `Save "${name}" with save_ingredient first, then use its id`);
      const i = name ? this.store.newFood(name) : f.ingredient_id ? this.store.getIngredient(f.ingredient_id) : null;
      if (f.ingredient_id && !i) throw new StoreError(400, `No ingredient "${f.ingredient_id}". Save it first.`);
      return { key: '', group: '', note: '', ingredient_id: i?.id ?? null, component_id: f.component_id ?? null, amount: f.amount, unit: f.unit, state: f.state ?? (i ? i.values_state : 'cooked') };
    });
    const count = new Map<string, number>();
    for (const it of items) {
      const key = (it.ingredient_id ?? it.component_id)!.replace(/\W/g, '_');
      count.set(key, (count.get(key) ?? 0) + 1);
      it.key = count.get(key) === 1 ? key : `${key}__${count.get(key)}`;
    }
    // Meals have whole numbers. With the same one, the newer meal comes second.
    const position = Math.floor(placeFor(clock ?? clockNow(new Date(now)), this.placed(date)));
    return { id, date, changes: [
      { kind: 'meal', id, data: { date, role, title, position, items, estimate } },
      // Said by Marco, so it counts as it is, also when a box should have held less.
      { kind: 'eaten', id, data: { status: 'eaten', at: new Date(at).toISOString(), foods: items.length ? items.map(({ group, note, ...f }) => ({ ...f, key: `added_${f.key}` })) : null } },
    ] };
  }

  /** What Marco eats often, with the amount he had last. Snacks first, because planned meals are already in the plan. */
  often = this.kept('writes', (): OftenFood[] => {
    const names = new Map(this.all('SELECT id, name FROM ingredients WHERE deleted_at IS NULL').map((r) => [r.id as string, r.name as string]));
    const found = new Map<string, OftenFood & { snacks: number; times: number }>();
    const rows = this.all(`SELECT f.foods, m.role FROM food_log f JOIN meals m ON m.id = f.id JOIN meals_eaten e ON e.id = f.id
      WHERE m.date >= ? AND m.recipe_id IS NULL AND m.deleted_at IS NULL AND e.deleted_at IS NULL AND f.deleted_at IS NULL ORDER BY e.at DESC`, addDays(today(), -OFTEN_DAYS));
    for (const r of rows) for (const { ingredient_id, amount, unit } of JSON.parse(r.foods) as Food[]) {
      if (!ingredient_id || !amount) continue;
      const name = names.get(ingredient_id);
      if (!name) continue;
      const f = found.get(ingredient_id) ?? { ingredient_id, name, amount, unit, snacks: 0, times: 0 };
      f.times++;
      if (/snack/i.test(r.role)) f.snacks++;
      found.set(ingredient_id, f);
    }
    return [...found.values()].sort((a, b) => b.snacks - a.snacks || b.times - a.times).slice(0, 8).map(({ snacks, times, ...f }) => f);
  }, today);

  private weighing(input: unknown): { id: string; changes: PlanChangeInput[] } {
    const { boxes, id = newId(), cooked_at = new Date().toISOString(), note = '', items = null, ...b } = parse(weighedSchema, input);
    const recipe = this.store.getRecipe(b.component_id);
    if (!recipe?.component) throw new StoreError(400, `"${b.component_id}" is not a component. Save it first.`);
    const { fridge_days } = recipe.component;
    const all: typeof boxes = boxes.length ? boxes : [{ cooked_g: b.cooked_g, place: 'fridge', use_by: null }];
    const sum = all.reduce((n, x) => n + x.cooked_g, 0);
    if (Math.abs(sum - b.cooked_g) > 1) throw new StoreError(400, `The boxes add up to ${formatAmount(sum, 'g')}, not ${formatAmount(b.cooked_g, 'g')}`);
    const by = fridge_days === null ? null : addDays(today(new Date(cooked_at)), fridge_days);
    if (!by && all.some((x) => x.place === 'fridge' && !x.use_by)) throw new StoreError(400, `Give a use-by date: ${recipe.title} has no fridge days yet`);
    return { id, changes: [
      { kind: 'batch', id, data: { ...b, cooked_at, note, items } },
      ...all.map((x): PlanChangeInput => ({ kind: 'stock', data: {
        component_id: b.component_id, batch_id: id, unit: measure(recipe)!.unit, amount: +((x.cooked_g * b.basis_g) / b.cooked_g).toFixed(4), place: x.place, use_by: x.use_by ?? (x.place === 'fridge' ? by : null), counted_at: cooked_at,
      } })),
    ] };
  }
  private purchase(items: Bought[]) {
    const rows = this.rows<ShoppingItem>('shopping');
    return purchase(this.calculate(this.lookup(), rows), rows, items);
  }

  /**
   * Claude's change. Without Marco's yes it only becomes a suggestion. For the same days only one is open: the newer one
   * replaces the others and says so in `replaced`. `join` are suggestions it belongs together with, so they become one:
   * those Claude made at the same time, and those for the same message, from which only the other kind (tasks or meals) is kept.
   */
  propose(input: unknown, reason: string, agreed: boolean, join: { now?: string[]; message?: string[] } = {}): Proposed {
    if (!reason.trim()) throw new StoreError(400, 'Give a reason');
    return this.tx(() => {
      let changes = this.checked(input);
      const id = newId();
      const replaced: Row[] = [];
      if (!agreed) {
        const added = changes;
        const reasons = [reason.trim()];
        const same = (c: PlanChange, d: PlanChange) => c.kind === d.kind && c.id === d.id;
        const task = (c: PlanChange) => c.kind === 'task';
        for (const row of this.all("SELECT * FROM plan_changes WHERE status = 'open' ORDER BY created_at DESC, rowid DESC")) {
          const old = JSON.parse(row.changes) as PlanChange[];
          const meets = overlap(this.datesOf(row), this.datesOf({ changes: JSON.stringify(added) })) || old.some((o) => added.some((c) => same(o, c)));
          const other = (o: PlanChange) => !added.some((c) => task(c) === task(o));
          const belongs = join.now?.includes(row.id) || join.message?.includes(row.id);
          if (!meets && !(belongs && old.every(other))) continue;
          replaced.push(row);
          const kept = belongs && this.fits(old) ? old.filter((o) => !changes.some((c) => same(o, c)) && (join.now?.includes(row.id) || other(o))) : [];
          if (!kept.length) continue;
          changes = [...kept, ...changes];
          reasons.unshift(row.reason);
        }
        reason = reasons.join(' ');
      }
      // A trial run finds mistakes now, not when Marco accepts.
      const applied = agreed ? this.apply(changes) : null;
      if (!agreed) for (const c of changes) {
        this.nextFor(c);
        this.merged(c);
      }
      this.put('plan_changes', { id, status: agreed ? 'accepted' : 'open', reason: reason.trim(), changes: JSON.stringify(changes), applied: applied && JSON.stringify(applied) });
      for (const row of replaced) {
        this.put('plan_changes', { id: row.id, status: 'declined' });
        // That it was not Marco who declined it.
        this.markDeleted('plan_changes', row.id);
      }
      if (agreed) this.onChange?.('claude');
      return { ...this.changeView(this.changeRow(id), this.lookup()), replaced: replaced.map((r) => ({ id: r.id, reason: r.reason, lost: (JSON.parse(r.changes) as PlanChange[]).some((o) => !changes.some((c) => o.kind === c.kind && o.id === c.id)) })) };
    });
  }
  /** Whether a suggestion can still be accepted. */
  private fits = (changes: PlanChange[]): boolean => changes.every((c) => (this.read(c.kind, c.id!)?.version ?? null) === c.base_version && !this.isEaten(c));

  /** Carries out changes, reads what they lead to, and takes everything back. Nothing is saved. */
  trial<T>(input: unknown, read: () => T): T {
    let seen!: { value: T };
    const back = new Error('trial');
    try {
      this.tx(() => {
        this.apply(this.checked(input));
        seen = { value: read() };
        throw back;
      });
    } catch (e) {
      if (e !== back) throw e;
    }
    return seen.value;
  }

  /** A suggestion that is still open. */
  suggestion(id: string): ChangeView | null {
    const row = this.one("SELECT * FROM plan_changes WHERE id = ? AND status = 'open'", id);
    return row ? this.changeView(row, this.lookup()) : null;
  }

  /** Everything that waits for Marco's yes, the newest first. */
  suggestions(): ChangeView[] {
    const { rows, known } = this.suggested();
    if (!rows.length) return [];
    const look = this.lookup();
    return this.using(known, () => rows.map((r) => this.changeView(r.c, look)));
  }

  /** Open suggestions for days, with the food each of them uses up. */
  toDecide(): Suggestion[] {
    const open = this.suggestions().filter((c) => c.dates.length);
    if (!open.length) return [];
    const { foods } = this.calculate(this.lookup(), []);
    return open.map((c) => ({ ...c, uses: usesUp(c, foods, today()) }));
  }

  /** What an open suggestion brings with it. Tried out, nothing is saved. null: it does not fit the plan any more. */
  meaning(id: string): Meaning | null {
    const c = this.suggestion(id);
    if (!c) throw new StoreError(404, 'This suggestion is no longer open');
    if (!c.current) return null;
    const look = () => {
      const l = this.lookup();
      const k = this.calculate(l, []);
      const meal = (m: string) => this.read('meal', m) as Meal | undefined;
      const takes = (m: string) => { const x = meal(m); if (!x) return 0; const s = this.allSteps(this.mealView(x, l, true), l, k); return Math.ceil(wholeTime(s.steps, s.steps.flatMap((t, i) => (nothingLeft(t.text, s.items) ? [i] : []))) || 0); };
      return { k, takes: new Map(c.meals.map((m) => [m.id, takes(m.id)])) };
    };
    const was = look();
    const changes = (JSON.parse(this.changeRow(id).changes) as PlanChange[]);
    const now = this.trial(changes, look);
    const added = <T>(list: (k: Kitchen) => T[], key: (x: T) => string) => { const before = new Set(list(was.k).map(key)); return list(now.k).filter((x) => !before.has(key(x))); };
    const buy = added((k) => k.shopping.lines.filter((l) => l.buy), (l) => l.key);
    const thaw = added((k) => k.thaw, (t) => `${t.lot_id}/${t.meal.id}`);
    const cook = added((k) => k.to_cook, (t) => t.component_id);
    const left = added((k) => k.unplanned, (u) => u.lot_id);
    const times = c.meals.flatMap(({ id, before, after }) => {
      const m = after ?? before;
      const time = m && (m.time?.time ?? usualTime(m.role));
      return m && time ? [{ date: [before?.date, after?.date].filter((d) => d !== undefined).sort()[0]!, time: startAt(time, now.takes.get(id)) ?? time }] : [];
    }).sort((a, b) => `${a.date} ${a.time.padStart(5, '0')}`.localeCompare(`${b.date} ${b.time.padStart(5, '0')}`));
    const first = times[0];
    // What is frozen or not there yet needs the day before.
    const early = first && first.date > today() && (thaw.length ? 'thaw' as const : buy.length ? 'buy' as const : null);
    const one = c.meals.length === 1 && c.meals[0]!.before && c.meals[0]!.after ? c.meals[0]! : null;
    const min = one && { was: was.takes.get(one.id)!, now: now.takes.get(one.id)! };
    return {
      by: !first ? null : early ? { date: addDays(first.date, -1), time: null, why: early } : { ...first, why: 'start' },
      buy: buy.map((l) => l.name), thaw: [...new Set(thaw.map((t) => t.name))], cook: cook.map((t) => this.lookup().recipe(t.component_id)?.title ?? t.component_id),
      left: left.map((u) => ({ name: u.name, amount: u.amount, use_by: u.use_by })), min: min && min.was && min.now && min.was !== min.now ? min : null,
    };
  }
  /** No longer needed, and not because of a no. */
  withdraw(id: string) {
    this.tx(() => {
      this.put('plan_changes', { id, status: 'declined' });
      this.markDeleted('plan_changes', id);
    });
  }
  /** Why it was a no. */
  declinedWhy(id: string, why: unknown) {
    const row = this.changeRow(id);
    if (row.status !== 'declined' || row.deleted_at) throw new StoreError(409, 'You did not say no to this');
    this.put('declined_why', { id, why: parse(z.enum(['day', 'dish']), why) });
  }
  /** What Claude should not come up with again: a dish on a day until that day is over, or a dish on any day for a while. */
  noes(): No[] {
    const look = this.lookup();
    const all = this.all("SELECT c.changes, w.why FROM plan_changes c LEFT JOIN declined_why w ON w.id = c.id AND w.deleted_at IS NULL WHERE c.status = 'declined' AND c.deleted_at IS NULL AND c.updated_at >= ? ORDER BY c.updated_at DESC", addDays(today(), -NO_DAYS)).flatMap((r) => (JSON.parse(r.changes) as PlanChange[]).flatMap((c): No[] => {
      if (c.kind !== 'meal' || !c.data) return [];
      const dish = c.data.title || (c.data.recipe_id && look.recipe(c.data.recipe_id)?.title);
      const date = c.data.date ?? (this.stored('meal', c.id!)?.date as string | undefined);
      return dish && date && (r.why === 'dish' || date >= today()) ? [{ date, dish, why: r.why ?? null }] : [];
    }));
    return [...new Map(all.map((n) => [n.why === 'dish' ? n.dish : `${n.dish}/${n.date}`, n])).values()];
  }

  /** What became of a change, and whether it can still be undone. */
  outcome(id: string): { status: ChangeView['status'] | 'replaced'; current: boolean } | null {
    const row = this.one('SELECT * FROM plan_changes WHERE id = ?', id);
    return row ? { status: row.deleted_at ? 'replaced' : row.status, current: row.status === 'accepted' && this.untouched(row) } : null;
  }

  /** `reopen`: the answer was a mistake, so the question is open again. After an undo only while everything is as it was before. */
  resolve(id: string, action: 'accept' | 'decline' | 'undo' | 'reopen'): ChangeView {
    return this.tx(() => {
      const row = this.changeRow(id);
      const wanted = action === 'undo' ? ['accepted'] : action === 'reopen' ? ['declined', 'undone'] : ['open'];
      if (!wanted.includes(row.status)) throw new StoreError(409, `This change is already ${row.status}`);
      if (action === 'accept') this.put('plan_changes', { id, status: 'accepted', applied: JSON.stringify(this.apply(JSON.parse(row.changes))) });
      if (action === 'accept') this.useRests();
      if (action === 'reopen') {
        const dates = this.datesOf(row);
        if (row.deleted_at || this.all("SELECT * FROM plan_changes WHERE status = 'open'").some((r) => overlap(this.datesOf(r), dates))) throw new StoreError(409, 'There is a newer suggestion for these days');
        this.markDeleted('declined_why', id);
        const mine = (row.status === 'undone' ? JSON.parse(row.applied) : []) as Applied[];
        if (mine.some((a) => this.version(a.kind, a.id) !== a.version + 1)) throw new StoreError(409, 'The plan has changed since');
        const changes = (JSON.parse(row.changes) as PlanChange[]).map((c) => (mine.length && c.base_version !== null ? { ...c, base_version: this.version(c.kind, c.id!) } : c));
        this.put('plan_changes', { id, status: 'open', changes: JSON.stringify(changes), applied: null });
      }
      if (action === 'decline') this.put('plan_changes', { id, status: 'declined' });
      if (action === 'undo') {
        const mine = JSON.parse(row.applied) as Applied[];
        for (const a of mine) {
          const fix = this.onTop(a);
          if (fix?.status === 'accepted' && this.untouched(fix)) this.resolve(fix.id, 'undo');
        }
        for (const a of mine.reverse()) {
          const version = this.version(a.kind, a.id);
          if (version !== a.version && !this.onTop(a)) throw new StoreError(409, 'Something in this change was changed again since. Undo is no longer possible.');
          if (a.before) this.write(a.kind, a.before, version! + 1);
          else this.remove(a.kind, a.id);
        }
        this.put('plan_changes', { id, status: 'undone' });
      }
      if (action === 'accept' || action === 'undo') this.onChange?.('claude');
      return this.changeView(this.changeRow(id), this.lookup());
    });
  }

  /** Cooked grams are stored as the dry or raw weight they were made from. */
  private checked(input: unknown): PlanChange[] {
    // A batch comes before the boxes that name it, and a meal is corrected before it counts as eaten.
    const rank = (c: PlanChange) => (c.kind === 'batch' || (c.kind === 'eaten' && !c.data) ? 0 : c.kind === 'eaten' ? 2 : 1);
    const list = checked(input).sort((a, b) => rank(a) - rank(b));
    return list.map((c) => {
      if (c.kind !== 'stock' || c.data?.cooked_g === undefined) return c;
      const { cooked_g, ...data } = c.data;
      const id = data.batch_id ?? (this.read('stock', c.id!) as Lot | undefined)?.batch_id;
      const b = (list.find((x) => x.kind === 'batch' && x.id === id)?.data ?? (id && this.read('batch', id))) as Batch | undefined;
      if (!b) throw new StoreError(400, 'This box has no weighed batch, so only its dry or raw weight can be counted');
      return { ...c, data: { ...data, amount: +((cooked_g * b.basis_g) / b.cooked_g).toFixed(4) } };
    });
  }

  /**
   * A new meal, or one on another day, goes where its time or its role belongs: lunch before dinner. Meals have whole numbers as places,
   * so what comes after it may have to make room. Done when it is saved, so a suggestion does not name meals that only move up.
   */
  private inPlace(changes: PlanChange[]): PlanChange[] {
    const out = [...changes];
    for (const [i, c] of changes.entries()) {
      if (c.kind !== 'meal' || !c.data || c.data.position !== undefined) continue;
      const old = this.read('meal', c.id!) as Meal | undefined;
      const date = c.data.date ?? old?.date;
      if (!date || old?.date === date) continue;
      const clock = out.find((x) => x.kind === 'meal_time' && x.id === c.id)?.data as { time?: string | null } | null | undefined;
      // A snack has no usual place: it goes last, as anything without a time.
      const role = /snack/i.test(c.data.role ?? old?.role ?? '') ? '' : c.data.role ?? old?.role ?? '';
      const time = clock?.time ?? (this.read('meal_time', c.id!) as MealTime | undefined)?.time ?? usualTime(role);
      if (!time) continue;
      // The day as it will be: without what leaves it, with what came before in this list.
      const day = new Map(this.placed(date, c.id).map((p) => [p.id, p]));
      for (const x of out) {
        if ((x.kind !== 'meal' && x.kind !== 'task') || x === c) continue;
        const d = x.data as { date?: string; position?: number; role?: string } | null;
        const there = day.get(x.id!);
        if (!d || (d.date && d.date !== date)) day.delete(x.id!);
        else if (d.position !== undefined && (there || d.date === date)) day.set(x.id!, { time: null, role: d.role, ...there, id: x.id!, kind: x.kind, position: d.position });
      }
      const others = [...day.values()];
      const at = placeFor(time, others);
      const next = Math.min(...others.filter((o) => o.position > at).map((o) => o.position));
      const position = Number.isInteger(at) ? at : Math.floor(at) + 1;
      if (position >= next) for (const o of others) {
        if (o.position < next) continue;
        const n = out.findIndex((x) => x.kind === o.kind && x.id === o.id);
        const moved = { position: o.position + 1 };
        if (n >= 0) out[n] = { ...out[n]!, data: { ...out[n]!.data, ...moved } } as PlanChange;
        else out.push({ kind: o.kind, id: o.id, base_version: this.read(o.kind, o.id)!.version, data: moved } as PlanChange);
      }
      out[i] = { ...c, data: { ...c.data, position } };
    }
    return out;
  }

  private apply(wanted: PlanChange[]): Applied[] {
    const changes = this.inPlace(wanted);
    // A batch entered by mistake goes together with its boxes.
    const wrong = changes.filter((c) => c.kind === 'batch' && c.data === null).map((c) => c.id);
    const boxes = this.rows<Lot>('stock').filter((l) => wrong.includes(l.batch_id!) && !changes.some((c) => c.id === l.id)).map((l): PlanChange => ({ kind: 'stock', id: l.id, base_version: l.version, data: null }));
    const others = [...boxes, ...this.settled([...changes, ...boxes])];
    const applied = [...changes, ...others].map((c) => {
      const id = c.id!;
      const version = this.nextFor(c);
      const { version: _, ...before } = this.read(c.kind, id) ?? {};
      if (c.data === null) this.remove(c.kind, id);
      else this.write(c.kind, this.merged(c), version);
      return { kind: c.kind, id, before: Object.keys(before).length ? before : null, version };
    });
    this.settleOld(applied.map((a) => a.id));
    return applied;
  }

  /** Moves counts that are more than four weeks old forward, so the calculation does not get longer every month. */
  private settleOld(skip: string[]) {
    const lots = this.rows<Lot>('stock').filter((l) => !skip.includes(l.id));
    const since = countedSince(lots);
    if (!since || since >= addDays(today(), -SETTLE_DAYS - 7)) return;
    const from = addDays(today(), -SETTLE_DAYS);
    const left = new Map(this.calculate(this.lookup(), [], undefined, from).foods.flatMap((f) => f.lots).map((l) => [l.id, l.left ?? 0]));
    const start = `${from}T00:00:00.000Z`;
    for (const l of lots) {
      if (l.amount === null || l.reserve || l.counted_at >= start) continue;
      const amount = +(left.get(l.id) ?? 0).toFixed(4);
      if (!amount && l.component_id) this.remove('stock', l.id);
      else       this.write('stock', { ...l, amount, rough: l.rough || amount !== l.amount, counted_at: start }, l.version + 1);
    }
  }

  /**
   * Counting one pack counts that food. The other packs then start from what is left of them now,
   * so meals from before the count are not taken off them instead.
   */
  private settled(changes: PlanChange[]): PlanChange[] {
    const mine = changes.filter((c) => c.kind === 'stock');
    const keys = new Set(mine.flatMap((c) => {
      const old = this.read('stock', c.id!) as Lot | undefined;
      return old && old.amount !== null && !old.reserve && (c.data === null || c.data.amount !== undefined) ? [`${old.ingredient_id}/${old.component_id}`] : [];
    }));
    if (!keys.size) return [];
    const now = new Date().toISOString();
    const lots = this.rows<Lot>('stock').filter((l) => l.amount !== null && !l.reserve && keys.has(`${l.ingredient_id}/${l.component_id}`) && !mine.some((c) => c.id === l.id));
    if (!lots.length) return [];
    const left = new Map(this.calculate(this.lookup(), []).foods.flatMap((f) => f.lots).map((l) => [l.id, l.left ?? 0]));
    return lots.map((l) => ({
      kind: 'stock', id: l.id, base_version: l.version,
      // Used up packs are no longer needed once the food has been counted.
      // An empty box still says that earlier meals came from it, and not from dry or raw food.
      data: left.get(l.id) || l.component_id ? { amount: +(left.get(l.id) ?? 0).toFixed(4), rough: l.rough || (left.get(l.id) ?? 0) !== l.amount, counted_at: now } : null,
    }));
  }

  private nextFor(c: PlanChange): number {
    const old = this.read(c.kind, c.id!);
    if (c.data === null && !old) throw new StoreError(404, `No ${c.kind} "${c.id}"`);
    return this.nextVersion(TABLE[c.kind], c.id!, c.base_version, old?.title || old?.name || old?.role || (old?.ingredient_id && this.store.getIngredient(old.ingredient_id, true)?.name) || c.id!);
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
    const now = new Date().toISOString();
    if (c.kind === 'eaten') {
      const meal = this.read('meal', c.id);
      if (!meal) throw new StoreError(404, `No meal "${c.id}"`);
      const { amounts, ...rest } = data;
      const next = parse(SCHEMA.eaten, { foods: null, ...old, ...rest, at: data.at ?? (data.status || !old ? this.eatenAt(meal as Meal) : old.at), id: c.id });
      if (next.status === 'eaten' && meal.date > today() && !data.at) throw new StoreError(400, 'This meal is still to come');
      if (next.status === 'skipped') next.foods = null;
      else if (data.foods === undefined && (amounts || old?.status !== 'eaten')) next.foods = this.ate(meal as Meal, next.at, next.foods, amounts);
      for (const f of next.foods ?? []) {
        if (f.ingredient_id && !this.store.getIngredient(f.ingredient_id, true)) throw new StoreError(400, `No ingredient "${f.ingredient_id}". Save it first.`);
        if (f.component_id && !this.store.getRecipe(f.component_id, true)?.component) throw new StoreError(400, `"${f.component_id}" is not a component. Save it first.`);
      }
      return next;
    }
    if (c.kind === 'supplement') {
      const counted = data.count !== undefined;
      const stamps = counted && { counted_at: data.count === null ? null : data.counted_at ?? now, ordered_on: data.ordered_on ?? null };
      // The time belongs to one kind of timing.
      if (data.timing && data.timing !== 'time') data.time ??= null;
      return parse(SCHEMA.supplement, { ...SUPPLEMENT_DEFAULTS, from_date: today(), ...old, ...data, ...stamps, id: c.id });
    }
    if (c.kind === 'intake') {
      const [supplement_id, date] = c.id.split('/') as [string, string];
      const s = this.read('supplement', supplement_id) as Supplement | undefined;
      if (!s) throw new StoreError(404, `No supplement "${supplement_id}"`);
      if (date > today()) throw new StoreError(400, 'This day is still to come');
      return parse(SCHEMA.intake, { amount: s.amount, status: 'taken', ...old, ...data, at: data.at ?? (data.status || !old ? now : old.at), id: c.id, supplement_id, date });
    }
    if (c.kind === 'meal_time') {
      if (!this.read('meal', c.id)) throw new StoreError(404, `No meal "${c.id}"`);
      return parse(SCHEMA.meal_time, { ...MEAL_TIME_DEFAULTS, ...old, ...data, id: c.id });
    }
    if (c.kind === 'task') {
      const next = parse(SCHEMA.task, { ...TASK_DEFAULTS, position: 0, ...old, ...data, id: c.id });
      // Another recipe is another amount.
      if (data.cook === undefined && next.recipe_id !== old?.recipe_id) next.cook = null;
      if (data.position === undefined && (!old || next.date !== old.date || (next.time && next.time !== old.time))) next.position = placeFor(next.time, this.placed(next.date, next.id));
      if (next.recipe_id && next.recipe_id !== old?.recipe_id && !this.store.getRecipe(next.recipe_id, next.date < today())) throw new StoreError(400, `No recipe "${next.recipe_id}". Save it first.`);
      if (next.cook && !(next.recipe_id && this.store.getRecipe(next.recipe_id, true)?.component)) throw new StoreError(400, 'Only food that can be stored has an amount to cook. Choose such a recipe first.');
      return next;
    }
    if (c.kind === 'batch') {
      const next = parse(SCHEMA.batch, { note: '', items: null, cooked_at: now, ...old, ...data, id: c.id });
      if (!this.store.getRecipe(next.component_id, true)?.component) throw new StoreError(400, `"${next.component_id}" is not a component. Save it first.`);
      for (const f of next.items ?? []) {
        if (f.ingredient_id && !this.store.getIngredient(f.ingredient_id, true)) throw new StoreError(400, `No ingredient "${f.ingredient_id}". Save it first.`);
        if (f.component_id && (f.component_id === next.component_id || !this.store.getRecipe(f.component_id, true)?.component)) throw new StoreError(400, `"${f.component_id}" is not a component that can go in here`);
      }
      if (day(next.cooked_at) > today()) throw new StoreError(400, 'This day is still to come');
      return next;
    }
    if (c.kind === 'stock') {
      // An amount and a level exclude each other.
      if (data.amount != null) data.level ??= null;
      if (data.level != null) data.amount ??= null;
      // A new date is one from the pack, unless it says otherwise.
      if (data.use_by !== undefined && (data.use_by === null || data.use_by !== old?.use_by)) data.date_guess = !!data.date_guess;
      // Thawed: now it needs one.
      else if (old?.place === 'freezer' && data.place && data.place !== 'freezer' && !old.use_by) data.date_guess = false;
      const counted = data.amount !== undefined || data.level !== undefined;
      const next = parse(SCHEMA.stock, { ...STOCK_DEFAULTS, ...old, ...(counted && { rough: false }), ...data, counted_at: data.counted_at ?? (counted || !old ? now : old.counted_at), id: c.id });
      if (next.ingredient_id && !this.store.getIngredient(next.ingredient_id)) throw new StoreError(400, `No ingredient "${next.ingredient_id}". Save it first.`);
      const cooked = next.component_id ? this.store.getRecipe(next.component_id) : undefined;
      if (next.component_id && !cooked?.component) throw new StoreError(400, `"${next.component_id}" is not a component. Save it first.`);
      if (cooked && next.unit !== measure(cooked)!.unit) throw new StoreError(400, `${cooked.title} is counted in ${isDish(cooked) ? 'portions (unit "pc")' : `g ${cooked.component!.basis}`}`);
      const batch = next.batch_id && next.batch_id !== old?.batch_id && this.one('SELECT component_id FROM batches WHERE id = ? AND deleted_at IS NULL', next.batch_id);
      if (batch === undefined || (batch && batch.component_id !== next.component_id)) throw new StoreError(400, `No batch "${next.batch_id}" of this food. Save it first.`);
      return next;
    }
    if (c.kind === 'shopping') {
      const next = parse(SCHEMA.shopping, { ...SHOPPING_DEFAULTS, ...old, ...data, ...(data.packs && !data.sent_at && { sent_at: now }), id: c.id });
      if (next.ingredient_id && !this.store.getIngredient(next.ingredient_id)) throw new StoreError(400, `No ingredient "${next.ingredient_id}". Save it first.`);
      return next;
    }
    const date = data.date ?? old?.date;
    const last = () => Math.ceil(Math.max(0, ...this.placed(date).map((p) => p.position)));
    const position = data.position ?? (old && old.date === date ? old.position : typeof date === 'string' ? last() + 1 : 0);
    // Another recipe has other steps.
    const other = old && data.recipe_id !== undefined && data.recipe_id !== old.recipe_id && data.steps === undefined;
    const meal = parse(SCHEMA.meal, { ...MEAL_DEFAULTS, ...old, ...data, ...(other && { steps: null }), position, id: c.id });
    if (this.isEaten(c)) throw new StoreError(409, `${meal.title || meal.role} is already eaten, so its plan no longer counts. Correct what was eaten instead (kind eaten, amounts), or set eaten to null first.`);
    this.checkMeal(meal);
    return meal;
  }

  /** Would change the food of a meal whose log already says what was eaten. */
  private isEaten(c: PlanChange): boolean {
    if (c.kind !== 'meal' || !c.data || !FOOD_FIELDS.some((f) => c.data![f as keyof typeof c.data] !== undefined)) return false;
    return !!(this.read('eaten', c.id!) as Eaten | undefined)?.foods;
  }

  /** The foods of a meal at the moment it is eaten, or as they were saved, with what differed. null when it has none, such as eating out. */
  private ate(meal: Meal, at: string, saved: Food[] | null, amounts: { key: string; amount?: number; cooked_g?: number }[] = []): Food[] | null {
    const look = this.lookup();
    const { items } = mealRecipe(meal, meal.recipe_id ? look.recipe(meal.recipe_id) : undefined, saved).recipe;
    const portions = items.some((i) => i.component_id) && amounts.some((a) => a.cooked_g !== undefined) ? this.portionsOf(meal, items.map((i) => ({ ...i, amount: i.amount || 1 })), look) : {};
    const took = !saved && items.some((i) => i.component_id) ? tookFrom(this.input(look, []), meal, at, null) : {};
    const foods = items.map(({ group, note, ...f }): Food => {
      // The box held less than planned: that is all there was to eat.
      const p = took[f.key];
      const there = p && (f.state === 'cooked' ? p.cooked_g : p.basis_g);
      const food = p?.batch_id ? { ...f, batch_id: p.batch_id } : f;
      return there && there < f.amount ? { ...food, amount: +there.toFixed(4) } : food;
    });
    for (const { key, amount, cooked_g } of amounts) {
      const food = foods.find((f) => f.key === key);
      if (!food) throw new StoreError(400, `No food "${key}" in this meal. It has: ${foods.map((f) => f.key).join(', ')}`);
      const p = portions[key];
      if (cooked_g !== undefined && food.state !== 'cooked' && !p) throw new StoreError(400, `"${key}" does not come from a weighed box, so give its ${food.state} weight`);
      food.amount = cooked_g === undefined ? amount! : food.state === 'cooked' ? cooked_g : +((cooked_g * p!.basis_g) / p!.cooked_g).toFixed(4);
    }
    return foods.length ? foods : null;
  }

  /** Now, or the usual time of the meal if it is ticked long after it. */
  private eatenAt(meal: Meal, now = Date.now()): string {
    const time = (this.read('meal_time', meal.id) as MealTime | undefined)?.time ?? usualTime(meal.role);
    const usual = time ? swissTime(meal.date, time) : now;
    return new Date(now - usual > LATE_MS ? usual : now).toISOString();
  }

  /** What already has a place on a day. */
  private placed(date: string, except?: string): (Placed & { id: string; kind: 'meal' | 'task' })[] {
    // A snack has no usual place, so the time it was eaten counts.
    return this.all(`SELECT m.id, 'meal' AS kind, m.position, m.role, t.time, CASE WHEN m.role LIKE '%snack%' THEN e.at END AS at FROM meals m LEFT JOIN meal_times t ON t.id = m.id AND t.deleted_at IS NULL LEFT JOIN meals_eaten e ON e.id = m.id AND e.deleted_at IS NULL WHERE m.date = ? AND m.deleted_at IS NULL
      UNION ALL SELECT id, 'task', position, NULL, time, NULL FROM tasks WHERE date = ? AND deleted_at IS NULL`, date, date).filter((r) => r.id !== except).map(({ at, ...r }) => ({ ...r, time: r.time ?? (at && clockNow(new Date(at))) }) as Placed & { id: string; kind: 'meal' | 'task' });
  }

  private checkMeal(m: MealData) {
    const past = m.date < today(); // may keep recipes that were deleted since
    const recipe = m.recipe_id ? this.store.getRecipe(m.recipe_id, past) : undefined;
    if (m.recipe_id && !recipe) throw new StoreError(400, `No recipe "${m.recipe_id}". Save it first.`);
    for (const it of m.items) {
      if (it.ingredient_id && !this.store.getIngredient(it.ingredient_id, past)) throw new StoreError(400, `No ingredient "${it.ingredient_id}". Save it first.`);
      if (it.component_id && !this.store.getRecipe(it.component_id, past)?.component) throw new StoreError(400, `"${it.component_id}" is not a component. Save it first.`);
    }
    for (const id of m.also_cook) if (!this.store.getRecipe(id, past)?.component) throw new StoreError(400, `"${id}" is not a component. Save it first.`);
  }

  // ---------- records ----------

  private read(kind: Kind, id: string): Row | undefined {
    const row = this.stored(kind, id);
    if (!row || row.deleted_at) return undefined;
    if (kind !== 'meal') return flat<Row>(row);
    // Read at once, see `together`.
    const { meal_changes, meal_items, meal_cooks, ...meal } = row;
    const list = (table: keyof typeof MEAL_LIST) => this.all(MEAL_LIST[table]('= ?'), id);
    return fullMeal(meal, meal_changes ?? list('meal_changes'), meal_items ?? list('meal_items'), meal_cooks ?? list('meal_cooks'));
  }

  /** The row as it is in the database, also a deleted one. */
  private stored(kind: Kind, id: string): Row | undefined {
    const rows = this.known?.get(kind);
    return rows?.has(id) ? rows.get(id) : this.one(`${from(kind)} WHERE t.id = ?`, id);
  }

  private write(kind: Kind, data: Row, version: number) {
    if (kind !== 'meal') {
      // Older undo steps know no batches, no kinds of dates, no foods, no amounts to cook and no "OK as is".
      const { batch_id, best_before, date_guess, foods, items, cook, okay, ...row }: Row = { ...parse(SCHEMA[kind], kind === 'stock' ? { batch_id: null, best_before: false, date_guess: false, ...data } : kind === 'eaten' ? { foods: null, ...data } : kind === 'batch' ? { items: null, ...data } : kind === 'task' ? { cook: null, ...data } : kind === 'day' ? { okay: null, ...data } : data), version };
      for (const k of YES_NO) if (k in row) row[k] = row[k] ? 1 : 0;
      // The first version of this table needs a value here. There is no migration step yet.
      if (kind === 'eaten') row.counted = 0;
      this.put(TABLE[kind], row);
      if (kind === 'stock') {
        if (batch_id) this.put('boxes', { id: row.id, batch_id });
        else this.markDeleted('boxes', row.id);
        if (best_before) this.put('best_before', { id: row.id });
        else this.markDeleted('best_before', row.id);
        if (date_guess) this.put('date_guesses', { id: row.id });
        else this.markDeleted('date_guesses', row.id);
      }
      if (kind === 'batch') {
        if (items) this.put('batch_items', { id: row.id, items: JSON.stringify(items) });
        else this.markDeleted('batch_items', row.id);
      }
      if (kind === 'day') {
        if (okay) this.put('day_okays', { id: row.id, gaps: JSON.stringify(okay) });
        else this.markDeleted('day_okays', row.id);
      }
      if (kind === 'task') {
        if (cook) this.put('task_cooks', { id: row.id, cook });
        else this.markDeleted('task_cooks', row.id);
      }
      if (kind === 'eaten') {
        if (foods) this.put('food_log', { id: row.id, foods: JSON.stringify(foods) });
        else this.markDeleted('food_log', row.id);
      }
      return;
    }
    // Older undo steps do not know what is cooked along, nor own steps.
    const { changes, items, estimate, also_cook, steps, ...meal } = parse(mealSchema, { also_cook: [], steps: null, ...data });
    this.put('meals', { ...meal, estimate: estimate && JSON.stringify(estimate), version });
    if (steps) this.put('meal_steps', { id: meal.id, steps: JSON.stringify(steps) });
    else this.markDeleted('meal_steps', meal.id);
    this.replace('meal_changes', 'meal_id = ?', meal.id, changes.map((c) => ({ id: `${meal.id}/${c.key}`, meal_id: meal.id, ...c })));
    this.replace('meal_items', 'meal_id = ?', meal.id, items.map((it, position) => ({ id: `${meal.id}/${it.key}`, meal_id: meal.id, position, ...it })));
    this.replace('meal_cooks', 'meal_id = ?', meal.id, also_cook.map((component_id, position) => ({ id: `${meal.id}/${component_id}`, meal_id: meal.id, position, component_id })));
  }

  private remove(kind: Kind, id: string) {
    this.markDeleted(TABLE[kind], id);
    if (kind === 'eaten') this.markDeleted('food_log', id);
    if (kind === 'batch') this.markDeleted('batch_items', id);
    if (kind === 'day') this.markDeleted('day_okays', id);
    this.sql.all(`UPDATE ${TABLE[kind]} SET version = version + 1 WHERE id = ?`, id);
  }

  /** Also counts deleted records, so an undo notices everything that happened since. */
  private version(kind: Kind, id: string): number | null {
    return this.stored(kind, id)?.version ?? null;
  }

  private changeRow(id: string): Row {
    const row = this.one('SELECT * FROM plan_changes WHERE id = ?', id);
    if (!row) throw new StoreError(404, `No change "${id}"`);
    return row;
  }

  // ---------- views ----------

  private mealsOn = (date: string) => this.mealsBetween(date, date);

  /** Reads a whole week with four queries. One by one would take too much computing time on Cloudflare. */
  private mealsBetween(from: string, to: string): Meal[] {
    const lists = (table: string, order: string) =>
      Map.groupBy(this.all(`SELECT l.* FROM ${table} l JOIN meals m ON m.id = l.meal_id WHERE m.date BETWEEN ? AND ? AND m.deleted_at IS NULL AND l.deleted_at IS NULL ORDER BY l.${order}`, from, to), (r) => r.meal_id as string);
    const [changes, items, cooks] = [lists('meal_changes', 'key'), lists('meal_items', 'position'), lists('meal_cooks', 'position')];
    return this.all(`${MEAL} WHERE t.date BETWEEN ? AND ? AND t.deleted_at IS NULL ORDER BY t.date, t.position, t.created_at, t.id`, from, to)
      .map((r) => fullMeal(r, changes.get(r.id), items.get(r.id), cooks.get(r.id)));
  }

  /** Steps are only sent with a single meal, where Cook needs them. */
  private mealView(meal: Meal, look: Look, steps = false): MealView {
    const base = meal.recipe_id ? look.recipe(meal.recipe_id) : undefined;
    const { foods, ...eaten } = (look.eaten ? look.eaten.get(meal.id) : (this.read('eaten', meal.id) as Eaten | undefined)) ?? { foods: null, id: '' };
    const { recipe } = mealRecipe(meal, base, foods);
    const macros = mealMacros(meal, look, foods);
    // The recipe may have got new ingredients since.
    if (foods && steps) recipe.steps = recipe.steps.filter((s) => placeholderKeys(s.text).every((k) => foods.some((f) => f.key === k)));
    const own_steps = meal.steps && (stepsFit(meal.steps, mealRecipe(meal, base).recipe.items) ? 'used' as const : 'unfit' as const);
    const names: Record<string, string> = {};
    for (const it of recipe.items) names[it.key] = (it.component_id ? look.recipe(it.component_id)?.title : look.ingredient(it.ingredient_id!)?.name) ?? it.key;
    const { version, created_at, updated_at } = meal;
    // Something in between is named after what it was.
    if (!meal.title && !base && recipe.items.length && /^snack$/i.test(meal.role)) recipe.title = Object.values(names).join(', ');
    const plain = base ? mealRecipe({ ...meal, changes: [] }, base).recipe.items : [];
    const from_recipe = Object.fromEntries(plain.filter((it) => (foods ? foods.some((f) => f.key === it.key && Math.abs(f.amount - it.amount) > 0.005) : meal.changes.some((c) => c.key === it.key))).map((it) => [it.key, it.amount]));
    return { ...meal, own_steps, can_cook: recipe.steps.length > 0, eaten: eaten.id ? (eaten as MealView['eaten']) : null, time: (look.times ? look.times.get(meal.id) : (this.read('meal_time', meal.id) as MealTime | undefined)) ?? null, macros, from_recipe, recipe: { ...recipe, steps: steps ? recipe.steps : [], names, used_in: [], macros_per_serving: { totals: macros.totals, gaps: macros.gaps }, version, created_at, updated_at } };
  }

  private dayView(date: string, meals: Meal[], look: Look, day: Day | null | undefined = this.read('day', date) as Day | undefined, tasks = this.tasksBetween(date, date), supplements = this.supplementRows(), intakes = this.intakesBetween(date, date)): DayView {
    const views = meals.map((m) => this.mealView(m, look));
    const macros = dayMacros(views.filter((v) => v.eaten?.status !== 'skipped').map((v) => v.macros));
    const target = targetFor(date, day?.type ?? null, look.targets ??= this.targets());
    const take = dueOn(date, supplements, intakes, () => views.map((v) => mealFat(v, v.recipe.title, v.macros, v.eaten, v.time)));
    const checks = views.length ? checkDay(macros, target) : [];
    return { date, type: day?.type ?? null, note: day?.note ?? '', okay: !!day?.okay && isOkay(day.okay, checks), version: day?.version ?? null, target, meals: views, tasks, take, macros, checks };
  }

  /** What a change does: each meal and each day before and after. */
  private changeView(row: Row, look: Look): ChangeView {
    const wanted: PlanChange[] = JSON.parse(row.changes);
    const applied: Applied[] | null = row.applied && JSON.parse(row.applied);
    const open = row.status === 'open';
    const current = open
      ? this.fits(wanted)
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
        if (date) view.meals.push({ id: c.id!, date, before: old && open ? this.mealView(old as Meal, look, !!c.data?.steps) : null, after: next && open ? this.mealView(next, look, !!c.data?.steps) : null });
        for (const d of [old?.date, next?.date]) if (d && !view.dates.includes(d)) view.dates.push(d);
        if (c.data?.steps === null && old?.steps) view.other.push(`${(next?.title || (next?.recipe_id && look.recipe(next.recipe_id)?.title) || next?.role) ?? c.id}: ${next?.recipe_id ? 'steps as in the recipe' : 'no steps'}`);
        if (c.data?.also_cook) view.other.push(`${(next?.title || (next?.recipe_id && look.recipe(next.recipe_id)?.title) || next?.role) ?? c.id}: ${c.data.also_cook.length ? `also cook ${c.data.also_cook.map((x) => look.recipe(x)?.title ?? x).join(', ')} for later` : 'nothing cooked along'}`);
      } else if (c.kind === 'day') {
        if (now) days.set(c.id, { ...stamps, ...now } as Day);
        if (!view.dates.includes(c.id)) view.dates.push(c.id);
        view.other.push(c.data === null ? `${c.id}: remove day type and note` : `${c.id}: ${[c.data.type && `${c.data.type} day`, c.data.note && `note "${c.data.note}"`, c.data.okay && 'fine as it is'].filter(Boolean).join(', ')}`);
      } else if (c.kind === 'target') view.other.push(c.data === null ? `Remove targets ${c.id}` : `Targets for ${c.id.replace('/', ' days from ')}: ${Object.entries(c.data).filter(([, v]) => v !== undefined).map(([k, v]) => `${k.replace('_', ' ')} ${v ?? 'none'}`).join(', ')}`);
      else if (c.kind === 'rules') view.other.push(`Planning rules: ${c.data.text}`);
      else if (c.kind === 'eaten') {
        const meal = this.read('meal', c.id);
        if (meal && !view.dates.includes(meal.date)) view.dates.push(meal.date);
        view.other.push(`${meal ? meal.title || (meal.recipe_id && look.recipe(meal.recipe_id)?.title) || meal.role : c.id}: ${eatenText(c.data, (now as Eaten | null)?.foods ?? [], look)}`);
      } else if (c.kind === 'meal_time') {
        const meal = this.read('meal', c.id);
        if (meal && !view.dates.includes(meal.date)) view.dates.push(meal.date);
        const t = now as MealTime | null;
        view.other.push(`${meal ? meal.title || (meal.recipe_id && look.recipe(meal.recipe_id)?.title) || meal.role : c.id}: ${!t ? 'no time' : `${timeText(t)}${t.start_min === null ? '' : `, start cooking ${t.start_min} min before`}${t.important ? ', important' : ''}`}`);
      } else if (c.kind === 'task') {
        const t = ((c.data === null ? old : now ?? old) ?? {}) as Partial<Task>;
        for (const d of [old?.date, t.date]) if (d && !view.dates.includes(d)) view.dates.push(d);
        const what = [t.date && dayText(t.date), t.time && timeText(t as Task), t.title].filter(Boolean).join(', ');
        view.other.push(c.data === null ? `Remove task: ${what}` : old && c.data.status ? `${what}: ${{ open: 'open again', done: 'done', dropped: 'not needed' }[c.data.status]}` : `${old ? 'Task' : 'New task'}: ${what}${t.important ? ' (important)' : ''}${t.recipe_id ? `, recipe: ${look.recipe(t.recipe_id)?.title ?? t.recipe_id}${potText(t, look)}` : ''}${t.note ? `. ${t.note}` : ''}`);
      } else if (c.kind === 'supplement') {
        const s = ((c.data === null ? old : now ?? old) ?? {}) as Partial<Supplement>;
        view.other.push(`${s.name ?? c.id}: ${c.data === null ? 'removed' : !old ? 'new' : Object.keys(c.data).filter((k) => c.data![k as keyof typeof c.data] !== undefined).map((k) => k.replace('_', ' ')).join(', ') + ' changed'}`);
      } else if (c.kind === 'intake') {
        const [id, date] = c.id.split('/') as [string, string];
        if (!view.dates.includes(date)) view.dates.push(date);
        view.other.push(`${this.read('supplement', id)?.name ?? id}: ${(now as Intake | null)?.status ?? 'not ticked'}`);
      } else if (c.kind === 'batch') {
        const b = ((c.data === null ? old : now ?? old) ?? {}) as Partial<Batch>;
        view.other.push(`${(b.component_id && look.recipe(b.component_id)?.title) ?? c.id}: ${c.data === null ? 'batch removed' : `${madeOf(b as Batch, look)} → ${formatAmount(b.cooked_g!, 'g')} cooked${c.data.items ? ', not as in the recipe' : ''}`}`);
      } else {
        const what = ((c.data === null ? old : now ?? old) ?? {}) as Partial<Lot & ShoppingItem>;
        const name = (what.ingredient_id && look.ingredient(what.ingredient_id)?.name) || (what.component_id && look.recipe(what.component_id)?.title) || what.name || c.id!;
        const size = (r?: Partial<Lot> | null) => (r?.amount != null ? this.lotText(r, look) : { have: 'have it', low: 'running low', empty: 'empty' }[r?.level ?? 'have']);
        if (c.kind === 'shopping') view.other.push(c.data === null ? `${name}: off the shopping list` : what.packs && c.data.packs ? `${name}: ${what.packs} on the Migros list` : `Buy ${what.amount ? `${size(what)} ` : ''}${name}${what.note ? ` (${what.note})` : ''}`);
        else view.other.push(c.data === null ? `${name}: removed from the pantry` : `${name}: ${old && c.kind === 'stock' && (c.data.amount !== undefined || c.data.level !== undefined) ? `${size(old as Lot)} → ` : ''}${size(what as Lot)}`);
      }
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

  /** Cooked grams where they are known, otherwise the weight it was made from. */
  private lotText(l: Partial<Lot>, look: Look): string {
    const b = l.batch_id && look.batches!().find((x) => x.id === l.batch_id);
    if (b) return `${formatAmount((l.amount! * b.cooked_g) / b.basis_g, 'g')} cooked`;
    const basis = l.component_id && l.unit === 'g' && look.recipe(l.component_id)?.component?.basis;
    return `${formatFood(l.amount!, l.unit!, !!l.component_id)}${basis ? ` ${basis}` : ''}`;
  }

  /** Remembers what it read, and also finds deleted records: past meals still need them. */
  private lookup(): Look {
    let ingredients: Map<string, Ingredient> | undefined;
    let recipes: Map<string, Recipe> | undefined;
    let batches: Batch[] | undefined;
    let boxes: Kitchen['boxes'] | undefined;
    const look: Look = {
      // Only asked when it can matter, because it needs the whole stock.
      boxFor: (meal_id, { key, component_id }) => (look.batches!().some((b) => b.items && b.component_id === component_id) ? (boxes ??= this.calculate(look, []).boxes)[meal_id]?.[key]?.batch_id ?? undefined : undefined),
      batches: () => (batches ??= this.batches()), ingredient: (id) => (ingredients ??= this.store.everyIngredient()).get(id), recipe: (id) => (recipes ??= this.store.everyRecipe()).get(id),
    };
    return look;
  }
}

/** The recipes and the plan on one database. */
export function open(database: Sql) {
  const sql = database instanceof Watched ? database : new Watched(database);
  const store = new Store(sql);
  return { store, plan: new Plan(sql, store) };
}

function fullMeal(row: Row, changes: Row[] = [], items: Row[] = [], cooks: Row[] = []): Meal {
  const list = (rows: Row[]) => rows.map((r) => clean<Row>(r, ...NO_LISTS));
  return { ...clean<Row>(row), estimate: row.estimate && JSON.parse(row.estimate), steps: row.steps ? JSON.parse(row.steps) : null, changes: list(changes), items: list(items), also_cook: cooks.map((r) => r.component_id as string) } as unknown as Meal;
}

/** Without a recipe or ingredients, only estimated: eaten somewhere else. */
const mealFat = (m: Meal, title: string, macros: MealMacros, eaten?: Pick<Eaten, 'status'> | null, time?: MealTime | null): MealFat =>
  ({ id: m.id, title, role: m.role, fat_g: macros.totals.fat_g, out: !!m.estimate && !m.recipe_id && !m.items.length, skipped: eaten?.status === 'skipped', time: time?.time ?? null });

function eatenText(data: Extract<PlanChange, { kind: 'eaten' }>['data'], foods: Food[], look: Look): string {
  if (!data) return 'open again';
  const changed = foods.filter((f) => data.amounts?.some((a) => a.key === f.key)).map((f) => `${f.amount ? formatFood(f.amount, f.unit, !!f.component_id) : 'no'} ${(f.component_id ? look.recipe(f.component_id)?.title : look.ingredient(f.ingredient_id!)?.name) ?? f.key}${f.component_id && f.amount && f.state !== 'as_sold' ? ` (${f.state})` : ''}`);
  return [data.status ?? 'eaten', ...(data.foods && !data.status ? ['foods changed'] : changed)].join(', ');
}

function checked(input: unknown): PlanChange[] {
  const list = parse(planChangeSchema.array().min(1, 'nothing to change'), input);
  const twice = list.find((c, i) => c.id && list.findIndex((d) => d.kind === c.kind && d.id === c.id) !== i);
  if (twice) throw new StoreError(400, `${twice.kind} "${twice.id}" is in the list twice. Put its changes together.`);
  return list.map((c) => ({ ...c, id: c.id ?? newId() }) as PlanChange);
}
/** A record without lists. */
function flat<T>(row: Row): T {
  const out = clean<Row>(row);
  for (const k of YES_NO) if (k in out) out[k] = !!out[k];
  delete out.counted; // see Plan.write
  if (typeof out.foods === 'string') out.foods = JSON.parse(out.foods);
  if (typeof out.items === 'string') out.items = JSON.parse(out.items);
  if (typeof out.okay === 'string') out.okay = JSON.parse(out.okay);
  return out as T;
}
/** Boxes know their batch, packs which kind of date they have. */
const STOCK = 'SELECT s.*, b.batch_id, d.id IS NOT NULL AS best_before, g.id IS NOT NULL AS date_guess FROM stock s LEFT JOIN boxes b ON b.id = s.id AND b.deleted_at IS NULL LEFT JOIN best_before d ON d.id = s.id AND d.deleted_at IS NULL LEFT JOIN date_guesses g ON g.id = s.id AND g.deleted_at IS NULL WHERE s.deleted_at IS NULL';
const MEAL = 'SELECT t.*, s.steps FROM meals t LEFT JOIN meal_steps s ON s.id = t.id AND s.deleted_at IS NULL';
const TASK = 'SELECT t.*, k.cook FROM tasks t LEFT JOIN task_cooks k ON k.id = t.id AND k.deleted_at IS NULL';
const DAY = 'SELECT t.*, o.gaps AS okay FROM plan_days t LEFT JOIN day_okays o ON o.id = t.id AND o.deleted_at IS NULL';
const from = (kind: Kind) =>
  kind === 'stock' ? 'SELECT t.*, b.batch_id, d.id IS NOT NULL AS best_before, g.id IS NOT NULL AS date_guess FROM stock t LEFT JOIN boxes b ON b.id = t.id AND b.deleted_at IS NULL LEFT JOIN best_before d ON d.id = t.id AND d.deleted_at IS NULL LEFT JOIN date_guesses g ON g.id = t.id AND g.deleted_at IS NULL'
  : kind === 'eaten' ? 'SELECT t.*, f.foods FROM meals_eaten t LEFT JOIN food_log f ON f.id = t.id AND f.deleted_at IS NULL'
  : kind === 'meal' ? MEAL
  : kind === 'task' ? TASK
  : kind === 'day' ? DAY
  : kind === 'batch' ? 'SELECT t.*, i.items FROM batches t LEFT JOIN batch_items i ON i.id = t.id AND i.deleted_at IS NULL' : `SELECT t.* FROM ${TABLE[kind]} t`;
const MEAL_LIST = {
  meal_changes: (which: string) => `SELECT * FROM meal_changes WHERE meal_id ${which} AND deleted_at IS NULL ORDER BY key`,
  meal_items: (which: string) => `SELECT * FROM meal_items WHERE meal_id ${which} AND deleted_at IS NULL ORDER BY position`,
  meal_cooks: (which: string) => `SELECT * FROM meal_cooks WHERE meal_id ${which} AND deleted_at IS NULL ORDER BY position`,
};
/** "300 g raw", of a dish "2 portions". */
function madeOf(b: Batch, look: Look): string {
  const r = look.recipe(b.component_id);
  return r && isDish(r) ? formatFood(b.basis_g, 'pc', true) : `${formatAmount(b.basis_g, 'g')} ${r?.component?.basis}`;
}
/** ", 4 portions", or ", 110 g dry". */
function potText(t: Partial<Task>, look: Look): string {
  const r = look.recipe(t.recipe_id!);
  return !t.cook ? '' : r && isDish(r) ? `, ${formatFood(t.cook, 'pc', true)}` : `, ${formatAmount(t.cook, 'g')} ${r?.component?.basis}`;
}
/** The amount of a food if the rest of its box was eaten too. */
/** A new amount of one food of a meal. */
const amountChange = ({ meal, item }: { meal: Meal; item: Item }, amount: number): PlanChangeInput => {
  const own = item.key.replace(/^added_/, '');
  return { kind: 'meal', id: meal.id, base_version: meal.version, data: isAdded(item.key) ? { items: meal.items.map((i) => (i.key === own ? { ...i, amount } : i)) } : { changes: [...meal.changes.filter((c) => c.key !== item.key), { key: item.key, amount }] } };
};
const withRest = (i: Item, r: BoxRest) => +(i.amount + (i.state === 'cooked' ? r.cooked_g ?? 0 : r.basis_g)).toFixed(4);
const day = (at: string) => today(new Date(at));
const newId = () => crypto.randomUUID().slice(0, 13);
/** Whether two periods, each from its first to its last day, have a day in common. */
const overlap = (a: string[], b: string[]) => a.length > 0 && b.length > 0 && a[0]! <= b.at(-1)! && b[0]! <= a.at(-1)!;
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

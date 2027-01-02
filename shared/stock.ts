// Stock and shopping list. Stored is only what was counted or bought. What is left, needed and missing is calculated here.
import { formatAmount, formatFood, toGrams } from './amounts.ts';
import { contents, isDish, measure, type Lookup } from './macros.ts';
import { addDays, mealRecipe, today } from './plan.ts';
import { cookAlong, isEnough, toCook, type Along, type Lacking, type ToCook } from './prep.ts';
import { tripFor } from './trips.ts';
import type { Batch, Eaten, Ingredient, Item, Lot, Meal, Place, PlanChangeInput, Section, Recipe, ShoppingItem, Task, Unit } from './schema.ts';

export type Amount = { amount: number; unit: Unit };
export type OpenMeal = { id: string; date: string; role: string; title: string };
export type LotView = Lot & {
  /** null for food without an amount. */
  left: number | null;
  /** Nothing came off since it was counted. */
  counted: boolean;
  /** Meals planned after the use-by date, for which this pack is not used. */
  too_late_for: string[];
  /** For a box from a weighed batch: cooked grams left. */
  cooked_left: number | null;
  batch: Batch | null;
  /** What went into the batch, when it was not what the recipe says. */
  went_in: string[];
  /** Planned meals that use it, in cooked grams if known. */
  needed_by: { meal_id: string; title: string; date: string; g: number }[];
  /** What no planned meal uses. */
  spare: number | null;
};
export type Food = {
  key: string; ingredient_id: string | null; component_id: string | null; name: string; lots: LotView[];
  /** For cooked food: what its weight before cooking is called, and whether it may be frozen. */
  component: { basis: 'dry' | 'raw'; freezer: boolean; dish: boolean } | null;
  /** Cooked grams, when every box comes from a weighed batch. */
  cooked_left: number | null;
  /** What one weighs, for food bought by the piece. Then it is shown in pieces, as on the shopping list. */
  piece_g: number | null;
  /** Its packs need no date. `version` of the ingredient, to change that. */
  undated: { id: string; version: number } | null;
  /** Without emergency packs. null when there is only a level. */
  left: Amount | null;
  /** What is left if the open meals were eaten too, when that differs. */
  if_eaten: Amount | null;
  /** What planned meals still need. */
  needed: Amount[];
  /** Confirmed meals used more than was there: count again. */
  short: boolean;
  unclear: string[];
};
/** A pack without a date. */
export type Undated = { lot_id: string; version: number; key: string; name: string; amount: Amount; rough: boolean; place: Place; /** Kind of date of the last pack of this food, null without one. */ kind: 'use' | 'best' | null; /** Put into the pantry today. */ fresh: boolean; /** To say that this food needs no date. */ ingredient: { id: string; version: number } };
export type Line = {
  key: string; ingredient_id: string | null; shopping_id: string | null; name: string;
  /** null when there is no amount, as for oil. */
  buy: Amount | null;
  /** Raw weight worked out from the last batch, because the plan only says the cooked weight. */
  about: boolean;
  /** The amount if the open meals were eaten, when that differs. */
  if_eaten: Amount | null;
  packs: number | null; pack_g: number | null; /** What one piece weighs. null when nobody knows. */ g_per_pc: number | null; migros_id: string | null;
  /** Where it is in the shop. null when nobody said so yet. */
  section: Section | null;
  why: string[];
  sent: { packs: number; at: string } | null;
};
/** A food that a planned meal needs and the pantry does not cover. `unknown`: never entered or not countable, so neither missing nor there. */
export type Lack = { name: string; state: 'missing' | 'unknown'; /** null when there is no amount: an empty pack, or unknown. */ amount: Amount | null; about: boolean; /** Day of the shopping trip that brings it in time. */ trip?: string };
/** Food with a use-by date that no planned meal needs by then. */
export type Unplanned = { lot_id: string; version: number; key: string; name: string; /** What no meal needs: cooked grams where they are known, or as the food is measured. */ amount: Amount; cooked: boolean; /** The same as food of a meal. */ item: Pick<Item, 'ingredient_id' | 'component_id' | 'amount' | 'unit' | 'state'>; use_by: string; batch_id: string | null; freezer: boolean; /** Put into the pantry today. */ fresh: boolean };
/** A meal whose food is past its use-by date by then, and no other pack is enough. */
export type TooLate = { meal_id: string; title: string; date: string; foods: { name: string; use_by: string }[]; /** A shopping trip brings new food in time. */ covered?: true };
/** A planned shopping trip with what to buy on it. */
export type Trip = Pick<Task, 'id' | 'version' | 'title' | 'date' | 'time' | 'exact' | 'note'> & { lines: Line[] };
/** A frozen box for a meal of the next day. */
export type Thaw = { lot_id: string; version: number; name: string; /** What is in the box: cooked grams, or as the food is measured. */ amount: Amount; cooked: boolean; use_by: string | null; meal: { id: string; title: string; date: string }; /** Later meals planned from the same box. */ also: { title: string; date: string }[] };
export type Portion = { basis_g: number; cooked_g: number };
/** `batch_id` only if something else than the recipe went into it. */
type Took = Portion & { batch_id?: string };
/** `cooked_g` is null for a box without a weighed batch. */
export type BoxRest = { lot_id: string; basis_g: number; cooked_g: number | null };
/** Food counted on the day of a meal: what is probably left now, and what it would be if the count was on the other side of the meal. */
export type LeftNow = { key: string; name: string; cooked: boolean; left: Amount; other: Amount; fix: { id: string; base_version: number; amount: number }[] };
/** A meal that found less in its box than planned: it only took what was there. */
export type LessInBox = { meal_id: string; key: string; name: string; cooked: boolean; had: number; planned: number };
export type Unsure = { name: string; need: string; reason: string; why: string[] };
export type Kitchen = {
  today: string; until: string;
  foods: Food[];
  /** Past meals not yet confirmed as eaten or skipped. */
  open: OpenMeal[];
  /** What each meal takes out of weighed boxes, by meal and item key: the dry or raw weight, and the same cooked. */
  cooked: Record<string, Record<string, Portion>>;
  /** Where the box for a meal is, by meal and item key. */
  boxes: Record<string, Record<string, { place: Place; use_by: string | null; batch_id: string | null }>>;
  /** What a meal leaves in a box when it is so little that it is probably all gone, by meal and item key. Only for asking: nothing is assumed. */
  rest: Record<string, Record<string, BoxRest>>;
  /** What is missing for a planned meal, by meal and item key. For cooked food without a box: what it is cooked from. Meals before it take their share first. */
  lacks: Record<string, Record<string, Lack[]>>;
  /** Boxes to take out of the freezer today, for tomorrow. */
  thaw: Thaw[];
  /** Cooked food a planned meal needs and no box or task covers, by meal: it is cooked with the meal. */
  fresh: Record<string, { key: string; component_id: string; g: number; all: boolean }[]>;
  /** What is or could be cooked together with a meal for later ones, by meal. */
  along: Record<string, Along[]>;
  /** Packs whose date is missing: what came today first, then the fridge. */
  dates: Undated[];
  /** What no meal needs in time, the earliest date first. */
  unplanned: Unplanned[];
  late: TooLate[];
  /** Cooked food that planned meals need and no box covers. */
  to_cook: ToCook[];
  shopping: {
    /** Everything together. */
    lines: Line[]; unsure: Unsure[];
    /** The same by trip, in order. Empty when none is planned. */
    trips: Trip[];
    /** Missing for meals before the first trip that could bring it. Empty when no trip is planned. */
    no_trip: Line[];
    /** Trips of past days that nobody answered yet. */
    asked: Pick<Task, 'id' | 'version' | 'title' | 'date'>[];
  };
};

type Use = Amount & { meal: Meal; about?: boolean; /** The cooked food it goes into. */ via?: string };
/** What a task will cook, until the last day it keeps. `left` as in `measure`: portions, or dry or raw grams. */
type Pot = { task: Task; component_id: string; until: string; left: number };
/** `lots` by food, in the order they are used. `pots`: cooked by then, only when planning. */
type Pool = { lots: Map<string, Lot[]>; left: Map<string, number>; pots?: Pot[] };
type Pass = { /** What took from an ingredient's pack last. `item`: empty inside a cooked food. */ packs: Map<string, { meal: string; item: string; g: number }>; needs: Map<string, Use[]>; missing: Map<string, Use[]>; unclear: Map<string, Use & { name: string; reason: string }>; late: Map<string, Set<string>>; wanted: Set<string>; boxes: Map<string, { lot: Lot; g: number; meal: Meal }[]>; lacking: Lacking[]; lacks: Kitchen['lacks']; too_late: TooLate[] };
type Batches = Map<string, Batch>;

/** Where a missing date matters most. */
const DATED: Place[] = ['fridge', 'cupboard', 'freezer'];
/** Less than this many grams without a meal is not worth a question. */
export const LITTLE = 10;
const EPS = 0.01;
/** Amounts are typed with one decimal at most, so a box that was finished can have a rounding rest. What would be shown as 0 is 0. */
const isDust = (amount: number, unit: Unit | null) => amount < (unit === 'pc' ? 0.005 : 0.05);
const keyOf = (x: { ingredient_id: string | null; component_id: string | null }) => (x.component_id ? `c/${x.component_id}` : `i/${x.ingredient_id}`);
const days = new Map<string, string>();
/** The day in Switzerland. Remembered, because converting a time is slow. */
function day(at: string): string {
  if (days.size > 2000) days.clear();
  if (!days.has(at)) days.set(at, today(new Date(at)));
  return days.get(at)!;
}
export const mealTitle = (m: Meal, look: Lookup) => m.title || (m.recipe_id && look.recipe(m.recipe_id)?.title) || m.role;

function convert(amount: number, from: Unit, to: Unit, ing?: Ingredient): number | null {
  if (from === to) return amount;
  if (!ing) return null;
  const grams = toGrams(amount, from, ing);
  if (grams === null || to === 'g') return grams;
  return to === 'pc' && ing.g_per_pc ? grams / ing.g_per_pc : null;
}

/** Food that expires first is used first. */
const order = (a: Lot, b: Lot) => (a.use_by ?? '9').localeCompare(b.use_by ?? '9') || a.counted_at.localeCompare(b.counted_at) || a.id.localeCompare(b.id);

/**
 * Takes the food of a meal out of the pool and notes what was needed, missing or not countable.
 * `there`: only for meals that were eaten: which boxes existed then. With a box, the meal took what was in it and nothing else.
 */
function take(meal: Meal, look: Lookup, pool: Pool, pass: Pass, batches: Batches, usable: (lot: Lot) => boolean, there?: (lot: Lot) => boolean, foods?: Eaten['foods']) {
  const note = (map: Map<string, Use[]>, key: string, amount: number, unit: Unit, about = false, via?: string) => {
    const list = map.get(key);
    if (list) list.push({ amount, unit, meal, about, via });
    else map.set(key, [{ amount, unit, meal, about, via }]);
  };
  /** The food of the meal that is being taken. */
  let top = '';
  const lack = (name: string, state: Lack['state'], amount: Amount | null = null, about = false) => {
    const list = ((pass.lacks[meal.id] ??= {})[top] ??= []);
    if (!list.some((l) => l.name === name && l.state === state && !amount)) list.push({ name, state, amount, about });
  };
  const unclear = (key: string, name: string, item: Amount, reason: string) => {
    pass.unclear.set(`${key}/${reason}/${meal.id}`, { name, reason, amount: item.amount, unit: item.unit, meal });
    lack(name, 'unknown');
  };

  /** Returns what the pool could not cover. */
  const draw = (key: string, amount: number, unit: Unit, ing?: Ingredient, from?: { lot: Lot; g: number; meal: Meal }[]): number => {
    pass.wanted.add(`${key}/${meal.id}`);
    let rest = amount;
    for (const lot of pool.lots.get(key) ?? []) {
      if (rest <= EPS) return 0;
      if (lot.reserve || !usable(lot)) continue;
      if (lot.amount === null) return 0; // only a level: assumed to be enough, the level says when to buy
      const want = convert(rest, unit, lot.unit, ing);
      if (want === null) {
        unclear(key, ing!.name, { amount: rest, unit }, `weight per ${unit === 'pc' || lot.unit === 'pc' ? 'piece' : 'tsp'} unknown`);
        return 0;
      }
      const got = Math.min(want, pool.left.get(lot.id)!);
      pool.left.set(lot.id, pool.left.get(lot.id)! - got);
      if (got > 0) from?.push({ lot, g: got, meal });
      rest *= want > 0 ? 1 - got / want : 0;
    }
    return rest <= EPS ? 0 : rest;
  };

  /** The same for a cooked weight. Every box has its own factor. */
  const drawCooked = (key: string, amount: number, from: { lot: Lot; g: number; meal: Meal }[]): number => {
    pass.wanted.add(`${key}/${meal.id}`);
    let rest = amount;
    for (const lot of pool.lots.get(key) ?? []) {
      const batch = lot.batch_id && batches.get(lot.batch_id);
      if (rest <= EPS || !batch || lot.reserve || !usable(lot)) continue;
      const factor = batch.cooked_g / batch.basis_g;
      const got = Math.min(rest / factor, pool.left.get(lot.id)!);
      pool.left.set(lot.id, pool.left.get(lot.id)! - got);
      if (got > 0) from.push({ lot, g: got, meal });
      rest -= got * factor;
    }
    return rest <= EPS ? 0 : rest;
  };
  /** A box counted after this meal already knows about it, so it counts too. */
  const hadBox = (key: string, from: unknown[]) => !!there && (from.length > 0 || (pool.lots.get(key) ?? []).some((l) => !l.reserve && !usable(l) && there(l)));

  const use = (item: Item, path: string[], about = false) => {
    if (item.amount <= EPS / 10) return;
    if (item.component_id) {
      const comp = look.recipe(item.component_id);
      const by = comp && measure(comp);
      const key = `c/${item.component_id}`;
      if (!comp || !by || path.includes(comp.id)) return void unclear(key, comp?.title ?? item.component_id, item, 'recipe not found');
      const from: { lot: Lot; g: number; meal: Meal }[] = [];
      /** What is not there cooked is cooked from its ingredients. */
      const cook = (g: number, cooked_g = 0, last?: Batch) => {
        const cooks = (part: number, task?: string) => {
          if (!path.length) pass.lacking.push({ component_id: comp.id, g: part, cooked_g: (cooked_g * part) / g, about: last ?? null, meal: { id: meal.id, title: mealTitle(meal, look), date: meal.date }, task, key: top, all: !from.length });
        };
        // Cooked by a task before this meal: what goes into that pot was taken already.
        let rest = g;
        for (const pot of pool.pots ?? []) {
          if (pot.component_id !== comp.id || pot.until < meal.date || rest <= EPS) continue;
          const got = Math.min(rest, pot.left);
          pot.left -= got;
          rest -= got;
          if (got > EPS) cooks(got, pot.task.id);
        }
        if (rest < g && isEnough(rest, g)) return;
        cooks(rest);
        g = rest;
        for (const i of comp.items) use({ ...i, amount: (i.amount * g) / by.size }, [...path, comp.id], about || !!last);
      };
      if (!path.length) pass.boxes.set(`${meal.id}/${item.key}`, from);
      if (item.state === 'cooked' && item.unit === 'g') {
        const rest = drawCooked(key, item.amount, from);
        const basis = from.reduce((n, f) => n + f.g, 0);
        if (basis > EPS) note(pass.needs, key, basis, by.unit);
        if (hadBox(key, from) || isEnough(rest, item.amount)) return;
        // Only planning may guess the weight before cooking. What was eaten needs a real one.
        const last = there ? undefined : [...batches.values()].find((b) => b.component_id === comp.id);
        const step = by.unit === 'g' ? 5 : 0.25;
        if (last) return cook(Math.ceil((rest * last.basis_g) / last.cooked_g / step) * step, rest, last);
        if (!path.length) pass.lacking.push({ component_id: comp.id, g: null, cooked_g: rest, about: null, meal: { id: meal.id, title: mealTitle(meal, look), date: meal.date }, key: top, all: !from.length });
        return void unclear(key, comp.title, { amount: rest, unit: 'g' }, by.unit === 'g' ? `${by.state} weight unknown` : 'weight of a portion unknown');
      }
      if (item.state !== by.state || item.unit !== by.unit) return void unclear(key, comp.title, item, by.unit === 'g' ? `amount is not in ${by.state} weight` : 'amount is not in portions');
      const rest = draw(key, item.amount, by.unit, undefined, from);
      if (item.amount - rest > EPS) note(pass.needs, key, item.amount - rest, by.unit);
      if (!hadBox(key, from) && !isEnough(rest, item.amount)) cook(rest);
      return;
    }
    const key = `i/${item.ingredient_id}`;
    const ing = look.ingredient(item.ingredient_id!);
    if (!ing) return void unclear(key, item.ingredient_id!, item, 'ingredient not found');
    if (item.state === 'cooked' && ing.values_state !== 'as_sold') return void unclear(key, ing.name, item, `${ing.values_state} weight unknown`);
    note(pass.needs, key, item.amount, item.unit, about, path[0]);
    const lots = pool.lots.get(key);
    const some = lots?.some((l) => !l.reserve && (l.level ? l.level !== 'empty' : pool.left.get(l.id)! > EPS && usable(l)));
    const from: { lot: Lot; g: number; meal: Meal }[] = [];
    const rest = draw(key, item.amount, item.unit, ing, from);
    for (const { lot, g } of from) pass.packs.set(lot.id, { meal: meal.id, item: path.length ? '' : top, g });
    if (rest) note(pass.missing, key, rest, item.unit, about, path[0]);
    if (!lots) lack(ing.name, 'unknown');
    else if (!some && lots.some((l) => l.level === 'empty')) lack(ing.name, 'missing');
    else if (rest && !isEnough(rest, item.amount)) lack(ing.name, 'missing', { amount: rest, unit: item.unit }, about);
  };
  const base = meal.recipe_id ? look.recipe(meal.recipe_id) : undefined;
  for (const item of mealRecipe(meal, base, foods).recipe.items) {
    top = item.key;
    use(item, []);
  }
}

const newPass = (): Pass => ({ needs: new Map(), missing: new Map(), unclear: new Map(), late: new Map(), wanted: new Set(), boxes: new Map(), lacking: [], lacks: {}, too_late: [], packs: new Map() });

/** A box is weighed right before eating from it, so a meal around that time comes from it. */
const FRESH = 2 * 3600_000;
type Done = { id: string; date: string; at: string; meal: Meal; foods?: Eaten['foods'] };
/** A count wins: it already contains earlier days, and what happened before it on the same day. */
function comesOff(lot: Lot, e: Done, batches: Batches, flip?: Set<string>) {
  const d = day(lot.counted_at);
  if (d !== e.date) return d < e.date;
  const fresh = lot.batch_id && batches.get(lot.batch_id)?.cooked_at === lot.counted_at;
  const after = fresh ? Date.parse(e.at) > Date.parse(lot.counted_at) - FRESH : e.at > lot.counted_at;
  return flip?.has(e.id) ? !after : after;
}

/** What a task cooks, as a meal with everything that goes into the pot. */
function filling(task: Task, look: Lookup): Meal | null {
  const comp = look.recipe(task.recipe_id!);
  const by = comp && measure(comp);
  if (!comp || !by || !task.cook) return null;
  const { id, date, position, version, created_at, updated_at } = task;
  return {
    id, date, position, role: 'Cooking', title: comp.title, recipe_id: null, servings: 1, changes: [], estimate: null, also_cook: [], steps: null, note: '', version, created_at, updated_at,
    items: comp.items.map((i) => ({ ...i, amount: (i.amount * task.cook!) / by.size })),
  };
}

/** Cooking a batch uses up its ingredients, just like a meal. */
function cooking(b: Batch, look: Lookup): Done[] {
  const comp = look.recipe(b.component_id);
  const by = comp && measure(comp);
  if (!comp || !by) return [];
  const { version, created_at, updated_at } = b;
  const date = day(b.cooked_at);
  return [{ id: b.id, date, at: b.cooked_at, meal: {
    id: b.id, date, position: 0, role: 'Cooking', title: comp.title, recipe_id: null, servings: 1, changes: [], estimate: null, also_cook: [], steps: null, note: '', version, created_at, updated_at,
    items: b.items ? contents(b.items) : comp.items.map((i) => ({ ...i, amount: (i.amount * b.basis_g) / by.size })),
  } }];
}

/** What is left after everything that was confirmed or cooked. `flip`: as if these had been on the other side of a count on the same day. */
function settle({ lots: all, meals, eaten, batches: weighed, look }: KitchenInput, flip?: Set<string>) {
  const lots = all.toSorted(order);
  const batches: Batches = new Map(weighed.map((b) => [b.id, b]));
  const byFood = Map.groupBy(lots, keyOf);
  const pool: Pool = { lots: byFood, left: new Map(lots.map((l) => [l.id, l.amount ?? 0])) };
  const done: Done[] = [
    ...meals.flatMap((meal) => {
      const e = eaten.get(meal.id);
      return e?.status === 'eaten' ? [{ id: meal.id, date: meal.date, at: e.at, meal, foods: e.foods }] : [];
    }),
    ...weighed.flatMap((b) => cooking(b, look)),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at));
  const past = newPass();
  for (const e of done) {
    const off = (l: Lot) => comesOff(l, e, batches, flip);
    if (!lots.some(off)) continue;
    const there = (l: Lot) => {
      const since = (l.batch_id && batches.get(l.batch_id)?.cooked_at) || l.created_at;
      return day(since) < e.date || (day(since) === e.date && Date.parse(since) - FRESH <= Date.parse(e.at));
    };
    const mine = newPass();
    take(e.meal, look, pool, mine, batches, off, there, e.foods);
    for (const [k, v] of mine.unclear) past.unclear.set(k, v);
    for (const [k, v] of mine.boxes) past.boxes.set(k, v);
    // Food entered after this meal says nothing about what was missing before.
    // And once more was entered after it, such as a purchase, it is known again what is there.
    const since = (l: Lot) => !l.reserve && !!l.amount && !off(l);
    for (const [k, v] of mine.missing) if (byFood.get(k)?.some((l) => !l.reserve && off(l)) && !byFood.get(k)!.some(since)) past.missing.set(k, [...(past.missing.get(k) ?? []), ...v]);
  }
  for (const l of lots) if (isDust(pool.left.get(l.id)!, l.unit)) pool.left.set(l.id, 0);
  return { lots, batches, byFood, pool, past, done };
}

/** What a meal took out of the boxes, if it was eaten like this, by item key. Boxes without a batch have no cooked weight. */
export function tookFrom(input: KitchenInput, meal: Meal, at: string, foods: Eaten['foods']): Record<string, Took> {
  const eaten = new Map(input.eaten).set(meal.id, { ...input.eaten.get(meal.id), id: meal.id, status: 'eaten', at, foods } as Eaten);
  const { past, batches } = settle({ ...input, meals: [...input.meals.filter((m) => m.id !== meal.id), meal], eaten });
  const out: Record<string, Took> = {};
  for (const [k, from] of past.boxes) for (const { lot, g, meal: m } of from) {
    if (m.id !== meal.id) continue;
    const b = lot.batch_id ? batches.get(lot.batch_id) : undefined;
    const p = (out[k.slice(m.id.length + 1)] ??= { basis_g: 0, cooked_g: 0 });
    p.basis_g += g;
    if (b) p.cooked_g += (g * b.cooked_g) / b.basis_g;
    if (b?.items) p.batch_id ??= b.id;
  }
  return out;
}

/** After confirming a meal or weighing a batch: food in it that was counted the same day, so the order is a guess. */
export function leftNow(input: KitchenInput, ids: string[]): LeftNow[] {
  const { byFood, pool, batches, done } = settle(input);
  const other = settle(input, new Set(ids)).pool.left;
  const mine = done.filter((e) => ids.includes(e.id));
  const dates = new Set(mine.map((e) => e.date));
  // Whoever weighs a pot does it before eating from it. Shortly after that nobody has to look again.
  const sure = (l: Lot) => {
    const b = l.batch_id ? batches.get(l.batch_id) : undefined;
    const counted = Date.parse(l.counted_at);
    return !!b && Math.abs(counted - Date.parse(b.cooked_at)) < 60_000 && mine.every((e) => Date.parse(e.at) >= counted && Date.parse(e.at) - counted <= FRESH);
  };
  return [...byFood].flatMap(([key, all]): LeftNow[] => {
    const lots = all.filter((l) => l.amount !== null && !l.reserve);
    const unit = lots[0]?.unit;
    if (!unit || !lots.some((l) => dates.has(day(l.counted_at)) && !sure(l) && Math.abs(pool.left.get(l.id)! - other.get(l.id)!) > EPS)) return [];
    const ing = input.look.ingredient(key.slice(2));
    const cooked = lots.every((l) => l.batch_id && batches.has(l.batch_id));
    const total = (left: Map<string, number>): Amount => ({ unit, amount: lots.reduce((n, l) => {
      const b = cooked && batches.get(l.batch_id!);
      return n + (b ? (left.get(l.id)! * b.cooked_g) / b.basis_g : convert(left.get(l.id)!, l.unit, unit, ing) ?? 0);
    }, 0) });
    return [{ key, cooked, name: (key.startsWith('i/') ? ing?.name : input.look.recipe(key.slice(2))?.title) ?? key.slice(2), left: total(pool.left), other: total(other), fix: lots.map((l) => ({ id: l.id, base_version: l.version, amount: +other.get(l.id)!.toFixed(4) })) }];
  });
}

/** The first day whose meals can still matter for the stock. */
export const countedSince = (lots: Lot[]): string | null => lots.filter((l) => l.amount !== null && !l.reserve).map((l) => day(l.counted_at)).sort()[0] ?? null;

export type KitchenInput = { lots: Lot[]; batches: Batch[]; meals: Meal[]; eaten: Map<string, Eaten>; shopping: ShoppingItem[]; look: Lookup; now?: string; until?: string; /** Open tasks from today on that say how much they cook, in order. */ pots?: Task[]; /** Open tasks, also of the last days. */ tasks?: Task[]; /** When a meal is, where that was set. */ times?: Map<string, string> };

export function kitchen(input: KitchenInput): Kitchen {
  const { meals, eaten, batches: weighed, shopping, look, now = today(), until, pots = [], tasks = [], times } = input;
  const { lots, batches, byFood, pool, past } = settle(input);
  const open = meals.filter((m) => m.date < now && !eaten.has(m.id));
  const last = meals.reduce((d, m) => (m.date > d ? m.date : d), now);
  const end = until ?? last;
  const planned: { meal: Meal; task?: Task }[] = meals.filter((m) => m.date >= now && m.date <= end && !eaten.has(m.id)).map((meal) => ({ meal }));
  for (const task of pots) {
    const meal = until && task.date > until ? null : filling(task, look);
    if (!meal) continue;
    const at = planned.findIndex((p) => p.meal.date > task.date || (p.meal.date === task.date && p.meal.position > task.position));
    planned.splice(at < 0 ? planned.length : at, 0, { meal, task });
  }

  const dated = lots.filter((l) => l.use_by);
  const plan = (left: Map<string, number>) => {
    const pass = newPass();
    const mine: Required<Pool> = { lots: byFood, left: new Map(left), pots: [] };
    for (const { meal: m, task } of planned) {
      // After a best-before date food is usually still good. After a use-by date it is not.
      const before = (l: Lot) => !l.use_by || l.best_before || l.use_by >= m.date;
      take(m, look, mine, pass, batches, before);
      const foods: TooLate['foods'] = [];
      for (const l of dated) {
        if (before(l) || l.reserve || left.get(l.id)! <= EPS || !pass.wanted.has(`${keyOf(l)}/${m.id}`)) continue;
        pass.late.set(l.id, (pass.late.get(l.id) ?? new Set()).add(`${mealTitle(m, look)}/${m.date}`));
        const short = l.component_id ? pass.lacking.some((x) => x.meal.id === m.id && x.component_id === l.component_id) : pass.missing.get(keyOf(l))?.some((u) => u.meal === m);
        const name = l.component_id ? look.recipe(l.component_id)?.title : look.ingredient(l.ingredient_id!)?.name;
        if (short && name && !foods.some((f) => f.name === name)) foods.push({ name, use_by: l.use_by! });
      }
      if (foods.length && !task) pass.too_late.push({ meal_id: m.id, title: mealTitle(m, look), date: m.date, foods });
      if (!task) continue;
      const days = look.recipe(task.recipe_id!)!.component!.fridge_days;
      mine.pots.push({ task, component_id: task.recipe_id!, until: days === null ? '9999' : addDays(task.date, days), left: task.cook! });
    }
    return { ...pass, left: mine.left };
  };
  const next = plan(pool.left);
  const maybe: Pool = { lots: byFood, left: new Map(pool.left) };
  const unconfirmed = newPass();
  for (const m of open) take(m, look, maybe, unconfirmed, batches, (l) => day(l.counted_at) <= m.date, (l) => day((l.batch_id && batches.get(l.batch_id)?.cooked_at) || l.created_at) <= m.date);
  const ifEaten = open.length ? plan(maybe.left) : next;

  const ingredient = (key: string) => (key.startsWith('i/') ? look.ingredient(key.slice(2)) : undefined);
  const name = (key: string) => ingredient(key)?.name ?? look.recipe(key.slice(2))?.title ?? key.slice(2);
  const unitOf = (key: string): Unit | undefined => byFood.get(key)?.find((l) => l.amount !== null)?.unit;
  /** Adds up in one unit where possible. What cannot be converted stays separate. */
  const sum = (uses: Amount[], key: string): Amount[] => {
    const out = new Map<Unit, number>();
    const wanted = unitOf(key) ?? (uses.every((u) => u.unit === uses[0]?.unit) ? uses[0]?.unit : 'g') ?? 'g';
    for (const u of uses) {
      const v = convert(u.amount, u.unit, wanted, ingredient(key));
      out.set(v === null ? u.unit : wanted, (out.get(v === null ? u.unit : wanted) ?? 0) + (v ?? u.amount));
    }
    return [...out].map(([unit, amount]) => ({ unit, amount }));
  };
  const total = (key: string, left: Map<string, number>): Amount | null => {
    const unit = unitOf(key);
    if (!unit) return null;
    const mine = byFood.get(key)!.filter((l) => l.amount !== null && !l.reserve);
    return { unit, amount: sum(mine.map((l) => ({ amount: left.get(l.id)!, unit: l.unit })), key).find((a) => a.unit === unit)?.amount ?? 0 };
  };
  const why = (uses: Use[]) => [...new Set(uses.map((u) => `${mealTitle(u.meal, look)}/${u.meal.date}`))];
  const differs = (a: Amount | null, b: Amount | null) => (b && Math.abs((a?.amount ?? 0) - b.amount) > EPS ? b : null);

  const inCooked = (l: Lot, g: number) => {
    const b = l.batch_id ? batches.get(l.batch_id) : undefined;
    return b ? (g * b.cooked_g) / b.basis_g : null;
  };
  const cooked: Kitchen['cooked'] = {};
  const boxes: Kitchen['boxes'] = {};
  const usedBy = new Map<string, LotView['needed_by']>();
  for (const pass of [past, unconfirmed, next]) for (const [k, from] of pass.boxes) {
    for (const { lot, g, meal } of from) {
      const c = inCooked(lot, g);
      const item = k.slice(meal.id.length + 1);
      (boxes[meal.id] ??= {})[item] ??= { place: lot.place, use_by: lot.use_by, batch_id: lot.batch_id };
      if (pass === next) usedBy.set(lot.id, [...(usedBy.get(lot.id) ?? []), { meal_id: meal.id, title: mealTitle(meal, look), date: meal.date, g: c ?? g }]);
      if (c === null) continue;
      const p = ((cooked[meal.id] ??= {})[item] ??= { basis_g: 0, cooked_g: 0 });
      p.basis_g += g;
      p.cooked_g += c;
    }
  }

  const thaw: Thaw[] = [];
  const tomorrow = addDays(now, 1);
  // A box that is used today already comes out for that meal.
  const today_too = new Set([...next.boxes.values()].flat().filter((f) => f.meal.date <= now).map((f) => f.lot.id));
  const taken = [...next.boxes.values()].flat();
  for (const { lot, meal } of taken) {
    if (lot.place !== 'freezer' || meal.date !== tomorrow || today_too.has(lot.id) || thaw.some((t) => t.lot_id === lot.id)) continue;
    const left = pool.left.get(lot.id)!;
    const grams = inCooked(lot, left);
    thaw.push({ lot_id: lot.id, version: lot.version, name: name(keyOf(lot)), amount: grams === null ? { amount: left, unit: lot.unit! } : { amount: grams, unit: 'g' }, cooked: grams !== null, use_by: lot.use_by, meal: { id: meal.id, title: mealTitle(meal, look), date: meal.date },
      also: taken.filter((f) => f.lot.id === lot.id && f.meal.date > tomorrow).map((f) => ({ title: mealTitle(f.meal, look), date: f.meal.date })) });
  }

  // The last meal that takes from a box, if hardly anything stays in it.
  const last_use = new Map<string, { meal: string; item: string; g: number; lot: Lot }>();
  for (const pass of [past, next]) for (const [k, from] of pass.boxes) for (const { lot, g, meal } of from) last_use.set(lot.id, { meal: meal.id, item: k.slice(meal.id.length + 1), g, lot });
  for (const from of unconfirmed.boxes.values()) for (const { lot } of from) last_use.delete(lot.id);
  const rest: Kitchen['rest'] = {};
  for (const { meal, item, g, lot } of last_use.values()) {
    const stays = next.left.get(lot.id)!;
    const c = inCooked(lot, stays);
    if ((c ?? stays) >= 0.5 && isEnough(stays, g)) (rest[meal] ??= {})[item] = { lot_id: lot.id, basis_g: stays, cooked_g: c };
  }
  // The same for an opened pack of food that goes off.
  for (const lot of dated) {
    const last = next.packs.get(lot.id);
    const stays = next.left.get(lot.id)!;
    if (last?.item && !lot.rough && lot.unit === 'g' && !lot.best_before && stays >= 0.5 && isEnough(stays, last.g)) (rest[last.meal] ??= {})[last.item] = { lot_id: lot.id, basis_g: stays, cooked_g: null };
  }

  const fresh: Kitchen['fresh'] = {};
  for (const l of next.lacking) if (!l.task && l.g) (fresh[l.meal.id] ??= []).push({ key: l.key, component_id: l.component_id, g: +l.g.toFixed(4), all: l.all });

  // Meals are in the order they are eaten.
  const place = new Map(meals.map((m, i) => [m.id, i]));
  const along: Kitchen['along'] = {};
  for (const m of next.lacking.length ? meals : []) {
    const e = eaten.get(m.id);
    // Already eaten: only what was meant to be put away and was not weighed since.
    if (e ? e.status === 'skipped' || !m.also_cook.length : m.date < now) continue;
    const later = next.lacking.filter((l) => (!l.task || m.also_cook.includes(l.component_id)) && place.get(l.meal.id)! > place.get(m.id)! && !(e && weighed.some((b) => b.component_id === l.component_id && day(b.cooked_at) >= m.date)));
    const items = later.length ? mealRecipe(m, m.recipe_id ? look.recipe(m.recipe_id) : undefined, e?.foods).recipe.items : [];
    const list = cookAlong(m, items, later, look, e ? [] : fresh[m.id]?.map((f) => f.component_id)).filter((a) => a.set || !e);
    if (list.length) along[m.id] = list;
  }
  // Decided for one meal: no longer an idea for the others.
  const decided = new Set(Object.values(along).flat().filter((a) => a.set).map((a) => a.component_id));
  for (const [id, list] of Object.entries(along)) along[id] = list.filter((a) => a.set || !decided.has(a.component_id));
  const to_cook = toCook(next.lacking, look, now).map((t) => {
    const m = meals.find((x) => along[x.id]?.some((a) => a.component_id === t.component_id));
    const task = pots.find((p) => next.lacking.some((l) => l.task === p.id && l.component_id === t.component_id));
    return {
      ...t, ...(m && { with: { id: m.id, title: mealTitle(m, look), date: m.date, set: decided.has(t.component_id) } }),
      ...(task && { task: { id: task.id, title: task.title, date: task.date }, g: t.g && Math.max(t.g, task.cook!) }),
    };
  });

  const component = (id: string | null): Food['component'] => {
    const r = id ? look.recipe(id) : undefined;
    return r?.component ? { basis: r.component.basis, freezer: r.component.freezer, dish: isDish(r) } : null;
  };
  const undatedFood = (key: string) => { const i = ingredient(key); return i?.undated ? { id: i.id, version: i.version } : null; };
  const dates = [...byFood].flatMap(([key, mine]): Undated[] => {
    const ing = ingredient(key);
    if (!ing || ing.undated) return [];
    const last = mine.filter((l) => l.use_by && !l.date_guess).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return mine.filter((l) => !l.use_by && !l.date_guess && !l.level && pool.left.get(l.id)! > 0).map((l) => ({
      lot_id: l.id, version: l.version, key, name: ing.name, amount: { amount: pool.left.get(l.id)!, unit: l.unit! }, rough: l.rough || pool.left.get(l.id) !== l.amount, place: l.place, kind: last ? (last.best_before ? 'best' : 'use') : null, fresh: day(l.created_at) === now, ingredient: { id: ing.id, version: ing.version },
    }));
  }).sort((a, b) => +b.fresh - +a.fresh || DATED.indexOf(a.place) - DATED.indexOf(b.place) || a.name.localeCompare(b.name));
  const unplanned = dated.flatMap((l): Unplanned[] => {
    const spare = next.left.get(l.id)!;
    if (l.best_before || l.reserve || l.level || l.place === 'freezer' || l.use_by! < now || !l.unit) return [];
    const grams = l.unit === 'pc' ? null : inCooked(l, spare);
    if (l.unit === 'pc' ? spare < 0.1 : (grams ?? spare) < LITTLE) return [];
    const key = keyOf(l);
    const ing = ingredient(key);
    const comp = l.component_id ? look.recipe(l.component_id) : undefined;
    const state = ing?.values_state ?? (comp && measure(comp)?.state);
    if (!state) return [];
    // Rounded down, so that it never asks for more than is there.
    const item = { ingredient_id: l.ingredient_id, component_id: l.component_id, amount: Math.floor(spare * 10) / 10, unit: l.unit, state };
    return [{ lot_id: l.id, version: l.version, key, name: name(key), amount: grams === null ? { amount: spare, unit: l.unit } : { amount: grams, unit: 'g' }, cooked: grams !== null, item, use_by: l.use_by!, batch_id: l.batch_id, freezer: !comp || comp.component!.freezer, fresh: day(l.created_at) === now }];
  }).sort((a, b) => a.use_by.localeCompare(b.use_by) || a.name.localeCompare(b.name));
  const foods = [...byFood].map(([key, mine]): Food => {
    const views = mine.map((l): LotView => ({
      ...l, left: l.amount === null ? null : pool.left.get(l.id)!, counted: l.amount === null || pool.left.get(l.id) === l.amount, too_late_for: [...(next.late.get(l.id) ?? [])],
      cooked_left: inCooked(l, pool.left.get(l.id)!), batch: (l.batch_id && batches.get(l.batch_id)) || null, went_in: wentIn(l.batch_id, look, batches), needed_by: usedBy.get(l.id) ?? [], spare: l.amount === null || l.reserve ? null : next.left.get(l.id)!,
    }));
    const there = views.filter((l) => l.left && !l.reserve);
    const left = total(key, pool.left);
    return {
      key, ingredient_id: mine[0]!.ingredient_id, component_id: mine[0]!.component_id, component: component(mine[0]!.component_id), name: name(key),
      // An empty pack only matters when there is no other.
      lots: views.some((l) => l.left !== 0) ? views.filter((l) => l.left !== 0) : views.slice(-1),
      undated: undatedFood(key), piece_g: ingredient(key)?.pack_g || ingredient(key)?.sliced ? null : ingredient(key)?.g_per_pc ?? null,
      cooked_left: there.length && there.every((l) => l.cooked_left !== null) ? there.reduce((n, l) => n + l.cooked_left!, 0) : null,
      left, if_eaten: differs(left, total(key, maybe.left)), needed: sum(next.needs.get(key) ?? [], key),
      short: past.missing.has(key), unclear: [...past.unclear].filter(([k]) => k.startsWith(`${key}/`)).map(([, u]) => `${mealTitle(u.meal, look)}: ${formatFood(u.amount, u.unit, key.startsWith('c/'))}, ${u.reason}`),
    };
  }).sort((a, b) => a.name.localeCompare(b.name));

  // ---------- shopping ----------
  const shops = tasks.filter((t) => t.about === 'shop');
  const trips = shops.filter((t) => t.date >= now);
  /** When food has to be there: with the meal, or earlier when it is cooked ahead. */
  const neededAt = (u: Use): Meal => {
    if (!u.via) return u.meal;
    const pot = meals.find((m) => m.id !== u.meal.id && along[m.id]?.some((a) => a.set && a.component_id === u.via && a.meals.some((x) => x.id === u.meal.id)));
    if (pot) return pot;
    const days = look.recipe(u.via)?.component?.fridge_days ?? null;
    // A task that does not say how much it cooks, only that it does.
    const prep = tasks.findLast((t) => t.recipe_id === u.via && t.cook === null && t.date >= now && (t.date < u.meal.date || (t.date === u.meal.date && t.position < u.meal.position)) && (days === null || addDays(t.date, days) >= u.meal.date));
    return prep ? { ...u.meal, id: prep.id, date: prep.date, position: prep.position, role: 'Cooking' } : u.meal;
  };
  const timeOf = (m: Meal) => times?.get(m.id) ?? tasks.find((t) => t.id === m.id)?.time ?? undefined;
  const placed = new Map<Use, number>();
  const tripOf = (u: Use) => {
    if (!placed.has(u)) { const m = neededAt(u); placed.set(u, tripFor(trips, m, timeOf(m))); }
    return placed.get(u)!;
  };
  /** What each trip has to bring, and what none can. */
  const perTrip: Line[][] = trips.map(() => []);
  const no_trip: Line[] = [];
  /** `all`: the line with everything. `then`: the same if the open meals were eaten. What no meal asked for goes on the next trip. */
  const share = (key: string, all: Line, uses: Use[], then: Use[], other: Amount[], notes: string[]) => {
    if (!trips.length) return;
    const ing = ingredient(key);
    let full: { at: number; over: number } | undefined;
    for (let n = -1; n < trips.length; n++) {
      const mine = uses.filter((u) => tripOf(u) === n);
      const extra = n === 0 ? other : [];
      const [buy] = sum([...mine, ...extra], key);
      const maybe = then.filter((u) => tripOf(u) === n);
      const [or] = sum([...maybe, ...extra], key);
      if (!buy && !or) continue;
      const grams = buy && ing ? toGrams(buy.amount, buy.unit, ing) : null;
      const why = [...new Set([...(mine.length ? mine : maybe)].map((u) => `${mealTitle(u.meal, look)}/${u.meal.date}`)), ...(n === 0 ? notes : [])];
      // What stays of a pack bought on an earlier trip is enough, if it keeps that long.
      if (full && grams !== null && full.over >= grams - EPS && ing!.pack_g && mine.every((u) => !ing!.opened_days || neededAt(u).date <= addDays(trips[full!.at]!.date, ing!.opened_days))) {
        full.over -= grams;
        const before = perTrip[full.at]!.find((l) => l.key === key)!;
        before.buy = sum([before.buy!, buy!], key)[0]!;
        before.why = [...new Set([...before.why, ...why])];
        continue;
      }
      const packs = grams !== null && ing?.pack_g ? Math.ceil(grams / ing.pack_g - 0.001) : null;
      if (n >= 0 && packs) full = { at: n, over: packs * ing!.pack_g! - grams! };
      (n < 0 ? no_trip : perTrip[n]!).push({ ...all, buy: buy ?? null, packs, about: mine.some((u) => !!u.about), if_eaten: differs(buy ?? null, or ?? null), why });
    }
  };
  /** Without an amount: on the next trip. An empty pack is also missing for meals before it. */
  const whole = (l: Line, uses: Use[] = []) => {
    if (!trips.length) return;
    perTrip[0]!.push(l);
    const before = level(l.key) === 'empty' ? uses.filter((u) => tripOf(u) < 0) : [];
    if (before.length) no_trip.push({ ...l, why: why(before) });
  };
  const lackOf = (key: string, uses: Use[]) => {
    for (const u of uses) {
      const at = trips.length ? tripOf(u) : -1;
      if (at >= 0) for (const l of Object.values(next.lacks[u.meal.id] ?? {}).flat()) if (l.name === name(key) && l.state === 'missing') l.trip = trips[at]!.date;
    }
  };
  const lines: Line[] = [];
  const unsure: Unsure[] = [];
  const text = (list: Amount[]) => list.map((a) => formatAmount(a.amount, a.unit)).join(' + ');
  const level = (key: string) => byFood.get(key)?.find((l) => l.level)?.level;
  const line = (key: string, buy: Amount | null, rest: Partial<Line>): Line => {
    const ing = ingredient(key);
    const row = shopping.find((s) => s.ingredient_id === ing?.id && ing);
    const grams = buy && ing ? toGrams(buy.amount, buy.unit, ing) : null;
    return {
      key, ingredient_id: ing?.id ?? null, shopping_id: row?.id ?? null, name: name(key), buy, about: false, if_eaten: null,
      packs: grams !== null && ing?.pack_g ? Math.ceil(grams / ing.pack_g - 0.001) : null, pack_g: ing?.pack_g ?? null, /* No shop sells single slices. */ g_per_pc: ing?.sliced ? null : ing?.g_per_pc ?? null, migros_id: ing?.migros_id ?? null, section: ing?.section ?? null,
      why: [], sent: row?.packs ? { packs: row.packs, at: row.sent_at! } : null, ...rest,
    };
  };
  const extras = shopping.filter((s) => s.wanted);
  const keys = new Set([...next.missing.keys(), ...ifEaten.missing.keys(), ...lots.filter((l) => l.level && l.level !== 'have').map(keyOf), ...extras.filter((s) => s.ingredient_id).map((s) => `i/${s.ingredient_id}`)]);
  for (const key of keys) {
    const extra = extras.filter((s) => `i/${s.ingredient_id}` === key);
    const notes = extra.map((s) => s.note || 'extra');
    if (level(key) || extra.some((s) => s.amount === null)) {
      const l = line(key, null, { why: [...(level(key) && level(key) !== 'have' ? [level(key) === 'low' ? 'running low' : 'empty'] : []), ...notes, ...why(next.needs.get(key) ?? [])] });
      lines.push(l);
      whole(l, next.needs.get(key));
      if (level(key) === 'empty') lackOf(key, next.needs.get(key) ?? []);
      continue;
    }
    const known = byFood.has(key);
    const missing = next.missing.get(key) ?? [];
    if (!known && missing.length) unsure.push({ name: name(key), need: `${missing.some((u) => u.about) ? '~' : ''}${text(sum(missing, key))}`, reason: 'not in your pantry', why: why(missing) });
    const uses = [...(known ? missing : []), ...extra.map((s) => ({ amount: s.amount!, unit: s.unit }))];
    const other = [...(known ? ifEaten.missing.get(key) ?? [] : []), ...extra.map((s) => ({ amount: s.amount!, unit: s.unit }))];
    const [buy, ...odd] = sum(uses, key);
    const [then] = sum(other, key);
    if (odd.length) unsure.push({ name: name(key), need: text(odd), reason: 'cannot be added up, weight per piece or tsp unknown', why: why(missing) });
    if (!buy && !then) continue;
    const l = line(key, buy ?? null, { about: known && missing.some((u) => u.about), if_eaten: differs(buy ?? null, then ?? null), why: [...why(known ? (missing.length ? missing : ifEaten.missing.get(key) ?? []) : []), ...notes] });
    lines.push(l);
    share(key, l, known ? missing : [], known ? ifEaten.missing.get(key) ?? [] : [], extra.map((s) => ({ amount: s.amount!, unit: s.unit })), notes);
    lackOf(key, missing);
  }
  for (const s of extras.filter((x) => !x.ingredient_id)) {
    const l: Line = { key: `s/${s.id}`, ingredient_id: null, shopping_id: s.id, name: s.name, buy: s.amount === null ? null : { amount: s.amount, unit: s.unit }, about: false, if_eaten: null, packs: null, pack_g: null, g_per_pc: null, migros_id: null, section: null, why: s.note ? [s.note] : [], sent: s.packs ? { packs: s.packs, at: s.sent_at! } : null };
    lines.push(l);
    whole(l);
  }
  // Already sent, but no longer needed: it may still be on the Migros list.
  for (const s of shopping) {
    if (s.wanted || !s.packs || lines.some((l) => l.shopping_id === s.id)) continue;
    const l = line(`i/${s.ingredient_id}`, null, { shopping_id: s.id, why: ['no longer needed'], sent: { packs: s.packs, at: s.sent_at! } });
    lines.push(l);
    whole(l);
  }
  const grouped = Map.groupBy(next.unclear.values(), (u) => `${u.name}/${u.reason}`);
  for (const list of grouped.values()) unsure.push({ name: list[0]!.name, need: text(sum(list, '')), reason: list[0]!.reason, why: why(list) });
  for (const t of next.too_late) {
    const m = meals.find((x) => x.id === t.meal_id)!;
    if (tripFor(trips, m, timeOf(m)) >= 0) t.covered = true;
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { today: now, until: end, foods, open: open.map((m) => ({ id: m.id, date: m.date, role: m.role, title: mealTitle(m, look) })), cooked, boxes, rest, dates, unplanned, late: next.too_late, lacks: next.lacks, thaw, fresh, along, to_cook, shopping: {
    lines: lines.sort(byName), unsure: unsure.sort(byName), no_trip: no_trip.sort(byName),
    trips: trips.map(({ id, version, title, date, time, exact, note }, n) => ({ id, version, title, date, time, exact, note, lines: perTrip[n]!.sort(byName) })),
    asked: shops.filter((t) => t.date < now).map(({ id, version, title, date }) => ({ id, version, title, date })),
  } };
}

/** Cooked with a meal and put away without a scale: a box in dry or raw weight, and what went into it comes off the pantry. Call it once the meal is ticked, so its own share is off already. */
export function putAway(k: Kitchen, recipe: Recipe, g: number, box: Pick<Lot, 'place' | 'use_by'>, look: Lookup): PlanChangeInput[] {
  const size = measure(recipe)!;
  // All packs are counted again: with a box there, the meal is taken to have come from it, and would give back what it used.
  const counts = recipe.items.flatMap((i): PlanChangeInput[] => {
    const food = k.foods.find((f) => f.key === keyOf(i));
    const ing = i.ingredient_id ? look.ingredient(i.ingredient_id) : undefined;
    let rest = (i.amount * g) / size.size;
    return (food?.lots ?? []).filter((l) => l.left !== null && l.unit && !l.reserve).flatMap((l) => {
      const want = convert(rest, i.unit, l.unit!, ing);
      if (want === null) return [];
      const got = Math.min(want, l.left!);
      rest *= want > 0 ? 1 - got / want : 0;
      return [{ kind: 'stock' as const, id: l.id, base_version: l.version, data: { amount: +(l.left! - got).toFixed(4), rough: l.rough } }];
    });
  });
  return [...counts, { kind: 'stock', data: { component_id: recipe.id, amount: g, unit: size.unit, ...box } }];
}

const wentIn = (id: string | null, look: Lookup, batches: Batches): string[] =>
  ((id && batches.get(id)?.items) || []).map((i) => `${formatFood(i.amount, i.unit, !!i.component_id)} ${(i.component_id ? look.recipe(i.component_id)?.title : look.ingredient(i.ingredient_id!)?.name) ?? i.key}`);

/** Freezes a box, or `part` of it (as stored: dry or raw grams, or portions). The rest stays where it is, and both keep the batch they come from. */
export function freeze(lot: Pick<LotView, 'id' | 'version' | 'left' | 'unit' | 'rough' | 'ingredient_id' | 'component_id' | 'batch_id' | 'note'>, part = lot.left!): PlanChangeInput[] {
  const { id, version: base_version, left, unit, rough, ingredient_id, component_id, batch_id, note } = lot;
  // Food frozen at home has no date, and the app does not ask for one.
  const undated = { use_by: null, date_guess: !component_id };
  const stays = +(left! - part).toFixed(4);
  if (isDust(stays, unit)) return [{ kind: 'stock', id, base_version, data: { place: 'freezer', ...undated } }];
  return [
    { kind: 'stock', id, base_version, data: { amount: stays, rough } },
    { kind: 'stock', data: { ingredient_id, component_id, batch_id, amount: +part.toFixed(4), unit, rough, note, place: 'freezer', ...undated } },
  ];
}

export type Bought = { ingredient_id?: string | null; shopping_id?: string | null; amount?: number | null; unit?: 'g' | 'pc'; place?: Place; use_by?: string | null; best_before?: boolean; rough?: boolean };

/** Turns a purchase into changes: new packs in the stock, and off the shopping list. */
export function purchase(k: Kitchen, rows: ShoppingItem[], items: Bought[]): PlanChangeInput[] {
  const off = new Map<string, ShoppingItem>();
  const out: PlanChangeInput[] = [];
  for (const b of items) {
    for (const r of rows) if (r.id === b.shopping_id || (b.ingredient_id && r.ingredient_id === b.ingredient_id)) off.set(r.id, r);
    if (!b.ingredient_id) continue;
    const lots = k.foods.find((f) => f.ingredient_id === b.ingredient_id)?.lots ?? [];
    const known = lots.find((l) => l.level);
    const place = b.place ?? lots.find((l) => !l.reserve)?.place ?? 'cupboard';
    if (known && b.amount == null) out.push({ kind: 'stock', id: known.id, base_version: known.version, data: { level: 'have' } });
    else if (b.amount == null) out.push({ kind: 'stock', data: { ingredient_id: b.ingredient_id, level: 'have', place } });
    else {
      // From now on with an amount instead of a level.
      if (known) out.push({ kind: 'stock', id: known.id, base_version: known.version, data: null });
      out.push({ kind: 'stock', data: { ingredient_id: b.ingredient_id, amount: b.amount, unit: b.unit ?? 'g', place, use_by: b.use_by ?? null, best_before: !!b.use_by && !!b.best_before, rough: b.rough ?? false } });
    }
  }
  return [...out, ...[...off.values()].map((r) => ({ kind: 'shopping' as const, id: r.id, base_version: r.version, data: null }))];
}

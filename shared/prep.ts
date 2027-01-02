// A prep session: what to cook ahead, all ingredients added up, and one list of steps. Only calculated, nothing is stored.
import { formatAmount, formatFood, noteFor, scale } from './amounts.ts';
import { isDish, measure, type Lookup } from './macros.ts';
import { addDays } from './plan.ts';
import { linked, sorted, withPart } from './steps.ts';
import type { Amount } from './stock.ts';
import type { Batch, Item, Meal, Recipe, Step, Unit } from './schema.ts';

/** A recipe with the names of what goes in. */
export type PrepRecipe = Recipe & { names: Record<string, string> };
/** How much to cook, in dry or raw grams of the main ingredient. A dish: in portions. */
export type Pick = { id: string; g: number };

/** What a planned meal needs and no box covers. Fields as in `ToCook`. */
export type Lacking = Omit<ToCook, 'title' | 'basis' | 'dish' | 'meals' | 'with' | 'task'> & { meal: { id: string; title: string; date: string }; /** The task that cooks it. */ task?: string; /** The food of the meal that needs it. */ key: string; /** No box has any of it. */ all: boolean };
export type ToCook = {
  component_id: string; title: string; basis: 'dry' | 'raw';
  /** A dish: `g` is a number of portions. */
  dish: boolean;
  /** Dry or raw grams. null when only the cooked weight is known and it was never weighed before. */
  g: number | null;
  /** Worked out from the last batch, because the plan only says the cooked weight. The next batch will differ a little. */
  about: Batch | null;
  /** The part the plan gives in cooked grams. */
  cooked_g: number;
  /** With what each one takes: dry or raw grams or portions, plus what the plan gives in cooked grams. */
  meals: (Lacking['meal'] & { basis_g: number; cooked_g: number; /** Both together, before cooking. null: not known. */ g: number | null })[];
  /** An earlier meal it is cooked with (`set`), or could be: that one cooks the same food anyway. */
  with: { id: string; title: string; date: string; set: boolean } | null;
  /** The task that cooks it. `g` is then at least what the task cooks. */
  task: { id: string; title: string; date: string } | null;
};
/** What is cooked together with a meal and put away. `key` is the item of the meal that is the same food. */
export type Along = Omit<ToCook, 'with' | 'task'> & { key: string | null; set: boolean; /** Cooked for this meal too, in the same pot: how much of it, as `g`. */ own?: number; /** Meals for which it only keeps in the freezer. */ frozen?: ToCook['meals']; /** What the later part adds to the items of this meal, by key: the food itself, and what it is cooked with, such as water. */ adds: Record<string, number> };

/** A meal that gets nearly all of its share from a box is no reason to cook: nobody cooks 5 g of lentils. */
const ENOUGH = 0.1;
export const isEnough = (missing: number, of: number) => missing <= of * ENOUGH;
/** Cooked today, it keeps for its fridge days. Meals after that need a later batch. */
export function toCook(lacking: Lacking[], look: Lookup, now: string): ToCook[] {
  return [...Map.groupBy(lacking, (l) => l.component_id)].flatMap(([component_id, all]): ToCook[] => {
    const one = keeps(component_id, all, look, now);
    return one ? [{ ...one, with: null, task: null }] : [];
  }).sort((a, b) => a.meals[0]!.date.localeCompare(b.meals[0]!.date) || a.title.localeCompare(b.title));
}
const sumUp = (uses: Lacking[]): ToCook['meals'] => [...Map.groupBy(uses, (l) => l.meal.id).values()].map((ls) => ({
  ...ls[0]!.meal, basis_g: ls.reduce((n, l) => n + (l.cooked_g ? 0 : l.g ?? 0), 0), cooked_g: ls.reduce((n, l) => n + l.cooked_g, 0),
  g: ls.some((l) => l.g === null) ? null : ls.reduce((n, l) => n + l.g!, 0),
}));
/** What meals need of one component when it is cooked on that day. */
function keeps(component_id: string, all: Lacking[], look: Lookup, cooked_on: string): Omit<ToCook, 'with' | 'task'> | null {
  const recipe = look.recipe(component_id);
  const c = recipe?.component;
  if (!c) return null;
  const uses = c.fridge_days === null ? all : all.filter((l) => l.meal.date <= addDays(cooked_on, c.fridge_days!));
  if (!uses.length) return null;
  const dish = isDish(recipe);
  const sum = uses.reduce((n, l) => n + (l.g ?? 0), 0);
  const g = uses.some((l) => l.g === null) ? null : dish ? +sum.toFixed(2) : Math.round(sum);
  const meals = sumUp(uses);
  return { component_id, title: recipe.title, basis: c.basis, dish, g, about: uses.find((l) => l.about)?.about ?? null, cooked_g: uses.reduce((n, l) => n + l.cooked_g, 0), meals };
}
/** Cooked grams of each meal once the pot is on the scale. Every pot has its own factor. */
export const shares = (meals: ToCook['meals'], basis_g: number, cooked_g: number) => meals.map((m) => ({ ...m, g: (m.basis_g * cooked_g) / basis_g + m.cooked_g }));
/** Food that later meals need cooked and that this meal cooks too. Decided in the plan (`set`), or only possible because it is the same food. `later`: what meals after this one lack, `fresh`: what this meal cooks because there is no box. */
export function cookAlong(meal: Meal, items: Item[], later: Lacking[], look: Lookup, fresh: string[] = []): Along[] {
  return [...Map.groupBy(later, (l) => l.component_id)].flatMap(([component_id, all]): Along[] => {
    const set = meal.also_cook.includes(component_id);
    const recipe = look.recipe(component_id);
    const main = recipe?.items.find((i) => i.key === recipe.component?.main_item);
    // A dish is more than its main ingredient, so only the plan decides that.
    const key = recipe && isDish(recipe) ? null : items.find((i) => i.amount > 0 && i.ingredient_id && i.ingredient_id === main?.ingredient_id && i.state === main.state)?.key ?? null;
    const one = (set || key || fresh.includes(component_id)) && keeps(component_id, all, look, meal.date);
    if (!one) return [];
    const adds = !key || one.g === null ? {} : Object.fromEntries(recipe!.items.flatMap((i) => {
      const same = items.find((x) => (i === main ? x.key === key : x.amount > 0 && x.ingredient_id && x.ingredient_id === i.ingredient_id && x.unit === i.unit && x.state === i.state));
      return same ? [[same.key, (i.amount * one.g!) / measure(recipe!)!.size]] : [];
    }));
    const late = recipe!.component!.freezer && recipe!.component!.fridge_days !== null ? all.filter((l) => l.g !== null && !one.meals.some((m) => m.id === l.meal.id)) : [];
    const frozen = late.length ? sumUp(late) : [];
    return [{ ...one, key, set, adds, ...(frozen.length && { frozen }) }];
  });
}

/** Which later meals a pot is for. Without a word about it: all that it keeps for, and none from the freezer. */
export type PotFor = { /** Only for the meal that cooks it. */ only?: boolean; /** Meals taken out. */ out?: string[]; /** Meals whose part is frozen. */ freeze?: string[] };
/** The later part of a pot after that choice. null: nothing for later. */
export function potFor(a: Along, { only, out = [], freeze = [] }: PotFor = {}): Along | null {
  const meals = only ? [] : [...a.meals.filter((m) => !out.includes(m.id)), ...(a.frozen ?? []).filter((m) => freeze.includes(m.id))];
  if (!meals.length) return null;
  if (meals.length === a.meals.length && meals.every((m, i) => m === a.meals[i])) return a;
  const sum = meals.reduce((n, m) => n + (m.g ?? 0), 0);
  const g = meals.some((m) => m.g === null) ? null : a.dish ? +sum.toFixed(2) : Math.round(sum);
  return { ...a, meals, g, cooked_g: meals.reduce((n, m) => n + m.cooked_g, 0), adds: a.g && g !== null ? Object.fromEntries(Object.entries(a.adds).map(([k, v]) => [k, (v * g) / a.g!])) : a.adds };
}

/** "300 g", or of a dish "2 portions". */
export const cookText = (t: { g: number | null; cooked_g: number; about: unknown; dish: boolean }) => (t.g === null ? `${formatAmount(t.cooked_g, 'g')} cooked` : `${t.about ? '~' : ''}${formatFood(t.g, t.dish ? 'pc' : 'g', true)}`);

export const mainItem = (r: Recipe) => r.items.find((i) => i.key === r.component!.main_item)!;
/** The number of servings that uses this much of the main ingredient. Of a dish it is the number of portions. */
export const servingsFor = (r: Recipe, g: number) => (g * r.base_servings) / measure(r)!.size;

type Chosen = { recipe: PrepRecipe; g: number };
/** The key of an ingredient when several recipes are cooked as one. */
const keyIn = (place: number, key: string) => `p${place}__${key}`;
export type Together = { key: string; food: string; name: string; amount: number; unit: Unit; state: string; for: string[]; /** Its keys in `asOne`. */ items: string[] };
/** Adds up what several recipes need. Different units or states stay apart. */
export function together(chosen: Chosen[]): Together[] {
  const out = new Map<string, Together>();
  for (const [place, { recipe, g }] of chosen.entries()) for (const i of recipe.items) {
    const amount = scale(i.amount, recipe.base_servings, servingsFor(recipe, g));
    if (!amount) continue;
    const food = i.component_id ? `c/${i.component_id}` : `i/${i.ingredient_id}`;
    const key = `${food}/${i.unit}/${i.state}`;
    const line = out.get(key) ?? { key, food, name: recipe.names[i.key]!, amount: 0, unit: i.unit, state: i.state, for: [], items: [] };
    line.amount += amount;
    line.items.push(keyIn(place, i.key));
    if (!line.for.includes(recipe.title)) line.for.push(recipe.title);
    out.set(key, line);
  }
  return [...out.values()];
}

/** What is there by food. `spare`: what no planned meal needs. `extra`: what was put on the shopping list by hand, null without an amount. */
export type Pantry = { home: Record<string, Amount | null>; empty: string[]; spare: Record<string, number>; extra: Record<string, Amount | null> };
/** What is not enough at home: in words, and how much more it takes. null: enough, or nobody can tell. */
export function lackOf(l: Together, { home, empty }: Pantry): { text: string; more: number } | null {
  if (!(l.food in home)) return { text: 'not in your pantry', more: l.amount };
  if (empty.includes(l.food)) return { text: 'empty', more: l.amount };
  const there = home[l.food];
  if (there && there.amount < 0.5) return { text: 'none left', more: l.amount };
  return there && there.unit === l.unit && there.amount < l.amount - 0.5 ? { text: `only ${formatAmount(there.amount, there.unit)} at home`, more: l.amount - there.amount } : null;
}
/** As much as the food at home is enough for, only what gets less. Easy to weigh: in steps of 5 g, a dish in whole portions. */
export function lessOf(chosen: Chosen[], pantry: Pantry): Chosen[] {
  const part = new Map<string, number>();
  for (const l of together(chosen)) {
    // Of food that was never counted nobody knows how far it goes.
    const lack = l.food in pantry.home ? lackOf(l, pantry) : null;
    if (lack) for (const c of chosen.filter((c) => l.for.includes(c.recipe.title))) part.set(c.recipe.id, Math.min(part.get(c.recipe.id) ?? 1, 1 - lack.more / l.amount));
  }
  return chosen.flatMap((c) => {
    const most = c.g * (part.get(c.recipe.id) ?? 1) + 1e-6;
    const step = isDish(c.recipe) ? 1 : most >= 50 ? 5 : 1;
    const g = Math.floor(most / step) * step;
    return part.has(c.recipe.id) && g > 0 && g < c.g ? [{ ...c, g }] : [];
  });
}
/**
 * What has to go on the shopping list for the foods that are missing. The plan puts what its meals need there by itself, so only what is
 * cooked beyond that counts. `null`: it is there already.
 */
export function toList(chosen: Chosen[], to_cook: { component_id: string; g: number | null }[], pantry: Pantry): Map<string, { ingredient_id: string; amount: number | null; unit: 'g' | 'pc' } | null> {
  const own = (c: Chosen) => to_cook.find((t) => t.component_id === c.recipe.id)?.g ?? 0;
  const beyond = new Map(together(chosen.flatMap((c) => (c.g > own(c) ? [{ ...c, g: c.g - own(c) }] : []))).map((l) => [l.key, l]));
  return new Map(together(chosen).filter((l) => l.food.startsWith('i/') && lackOf(l, pantry)).map((l) => {
    const more = beyond.get(l.key)?.amount ?? 0;
    const on = pantry.extra[l.food];
    const plain = l.unit === 'g' || l.unit === 'pc';
    const amount = plain ? Math.ceil(more - (pantry.spare[l.food] ?? 0) - (on?.unit === l.unit ? on.amount : 0) - 0.01) : null;
    const there = !more || on === null || (amount === null ? !!on : amount <= 0);
    return [l.key, there ? null : { ingredient_id: l.food.slice(2), amount, unit: l.unit === 'pc' ? 'pc' : 'g' }];
  }));
}

export type PrepStep = { key: string; recipe: PrepRecipe; g: number; index: number };
/**
 * One list for all recipes. A step with a timer leaves time for the next recipe, so what takes longest starts first,
 * and what comes after a timer goes where that timer has run out.
 */
export function inOrder(chosen: Chosen[]): PrepStep[] {
  const parts = chosen.flatMap(({ recipe, g }, place) => {
    const ahead = recipe.steps.flatMap((s, index) => (s.phase === 'batch' || s.phase === 'store' ? [index] : []));
    const steps = ahead.length ? ahead : recipe.steps.map((_, i) => i);
    const whole = steps.reduce((n, i) => n + (recipe.steps[i]!.timer_s ?? 0), 0);
    let ready = 0;
    return steps.map((index) => {
      const part = { step: { key: `${recipe.id}/${index}`, recipe, g, index }, ready, whole, place };
      ready += recipe.steps[index]!.timer_s ?? 0;
      return part;
    });
  });
  return parts.sort((a, b) => a.ready - b.ready || b.whole - a.whole || a.place - b.place || a.step.index - b.step.index).map((p) => p.step);
}

/** The key in `asOne` of the food that says how much of a recipe is cooked. */
export const keyOfMain = (r: PrepRecipe, place: number) => keyIn(place, r.component!.main_item);
/** Which recipe a step belongs to. `weigh`: after it, this food goes on the scale. */
export type PartOf = { recipe: PrepRecipe; g: number; weigh: boolean };
/** All recipes of a prep session as one to cook, for the same pages as a meal. Amounts are for one serving, so nothing has to be scaled any more. */
export function asOne(chosen: Chosen[]): { items: Item[]; names: Record<string, string>; steps: Step[]; parts: PartOf[] } {
  const names: Record<string, string> = {};
  const items = chosen.flatMap(({ recipe, g }, place) => recipe.items.map((i) => {
    const key = keyIn(place, i.key);
    names[key] = recipe.names[i.key] ?? i.key;
    return { ...i, key, amount: +scale(i.amount, recipe.base_servings, servingsFor(recipe, g)).toFixed(4), note: noteFor(i.note, servingsFor(recipe, g) / recipe.base_servings) };
  }));
  // A recipe without steps still has to go on the scale.
  const all = chosen.map((c): Chosen => (c.recipe.steps.length ? c : { ...c, recipe: { ...c.recipe, steps: [{ phase: 'store', title: 'Weigh', text: `${c.recipe.title}: when it is cooked, put it on the scale.`, timer_s: null, components: [], work: { key: 'weigh', kind: 'hands', min: 1, estimate: true, after: [], place: '', hint: '', cues: [], evening: false } }] } }));
  const before = inOrder(all);
  // What they wait for is written down before the phases change.
  const works = new Map(all.map(({ recipe }, place) => [recipe.id, linked(recipe.steps).map((s) => s.work && withPart(`p${place}`, s.work))]));
  const workOf = ({ recipe, index }: PrepStep) => works.get(recipe.id)![index];
  const order = sorted(before.map((s): Step => ({ ...s.recipe.steps[s.index]!, phase: 'batch', ...(workOf(s) && { work: workOf(s)! }) }))).from.map((i) => before[i]!);
  const weighAt = new Map<string, number>();
  order.forEach((s, at) => {
    const before = weighAt.get(s.recipe.id);
    if (before === undefined || order[before]!.recipe.steps[order[before]!.index]!.phase !== 'store') weighAt.set(s.recipe.id, at);
  });
  const steps = order.map((at): Step => {
    const { recipe, index } = at;
    const s = recipe.steps[index]!;
    const work = workOf(at);
    const place = chosen.findIndex((c) => c.recipe.id === recipe.id);
    const title = chosen.length > 1 && !(work && s.title) ? (s.title ? `${recipe.title}: ${s.title}` : recipe.title) : s.title;
    return { ...s, ...(work && { work }), title, phase: s.phase === 'store' ? 'store' : 'batch', text: s.text.replace(/\{(\w+)(#?)\}/g, (_, key: string, mark: string) => `{${keyIn(place, key)}${mark}}`) };
  });
  return { items, names, steps, parts: order.map((s, at) => ({ recipe: chosen.find((c) => c.recipe.id === s.recipe.id)!.recipe, g: s.g, weigh: weighAt.get(s.recipe.id) === at })) };
}

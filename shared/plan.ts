// The weekly plan: turns a meal into what is really eaten, adds up days and compares them with the targets.
// Everything here is calculated every time and never stored.
import { itemMacros, measure, zero, type Gap, type Lookup, type Macros, type Totals } from './macros.ts';
import { stepKeys } from './amounts.ts';
import { NUTRIENTS, type Batch, type DayType, type Food, type Item, type MealData, type RecipeData, type Target } from './schema.ts';

/** Today's date where Marco lives. Cloudflare's own clock runs on UTC. */
const swiss = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' });
export const today = (now = new Date()) => swiss.format(now);

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export const monday = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));

/** Only to find a place for a task with a time among meals without one. */
const USUAL: [RegExp, string][] = [[/breakfast/i, '08:00'], [/coffee/i, '09:00'], [/smoothie/i, '10:00'], [/brunch|egg salad/i, '11:00'], [/lunch/i, '12:30'], [/snack/i, '16:00'], [/dessert/i, '20:00'], [/dinner/i, '19:00'], [/gym/i, '17:00']];
export const usualTime = (role: string) => USUAL.find(([r]) => r.test(role))?.[1];
export type Placed = { position: number; time: string | null; role?: string };
/** The position for something at this time: after everything earlier. Without a time it goes last. */
export function placeFor(time: string | null, others: Placed[]): number {
  const all = others.toSorted((a, b) => a.position - b.position);
  const at = (o: Placed) => o.time ?? usualTime(o.role ?? '');
  const before = time ? all.findLastIndex((o) => (at(o) ?? '99') <= time) : all.length - 1;
  const [a, b] = [all[before]?.position, all[before + 1]?.position];
  return a === undefined ? (b === undefined ? 1 : b - 1) : b === undefined ? a + 1 : (a + b) / 2;
}

/** A box is sometimes eaten a little later than its fridge days, or comes from the freezer. */
const GRACE_DAYS = 2;
const FREEZER_DAYS = 90;
const DEFAULT_DAYS = 5;
/** The newest batch that can be on the plate that day. Older ones say nothing: the next batch cooks differently. */
export function batchFor(look: Lookup, component_id: string, date: string): Batch | undefined {
  const c = look.recipe(component_id)?.component;
  const since = addDays(date, -(c?.freezer ? FREEZER_DAYS : (c?.fridge_days ?? DEFAULT_DAYS) + GRACE_DAYS));
  return look.batches?.().find((b) => {
    if (b.component_id !== component_id) return false;
    const day = today(new Date(b.cooked_at));
    return day <= date && day >= since;
  });
}
/** Cooked grams as the dry or raw weight they were made from, if a weighed batch is known. */
function inBasis(item: Item, look: Lookup, b: Batch | undefined): Item {
  if (item.state !== 'cooked' || !item.component_id || item.unit !== 'g') return item;
  const recipe = look.recipe(item.component_id);
  const by = recipe && measure(recipe);
  return b && by ? { ...item, amount: (item.amount * b.basis_g) / b.cooked_g, unit: by.unit, state: by.state } : item;
}
/** The batch an item comes from, as far as that matters for its values: for a cooked weight, or when something else than the recipe went in. */
function batchOf(item: Item & Pick<Food, 'batch_id'>, look: Lookup, meal: MealData, eaten: boolean): Batch | undefined {
  if (!item.component_id) return undefined;
  const id = eaten ? item.batch_id : look.boxFor?.(meal.id, item);
  return (id && look.batches?.().find((b) => b.id === id)) || (item.state === 'cooked' ? batchFor(look, item.component_id, meal.date) : undefined);
}

/** Items added to a meal get their own names, so they never clash with those of the recipe. */
const added = (key: string) => `added_${key}`;
export const isAdded = (key: string) => key.startsWith('added_');

/** Own steps of a meal only count while every food they name is still in it. */
export const stepsFit = (steps: { text: string }[], items: { key: string }[]) => steps.every((s) => stepKeys(s.text).every((k) => items.some((i) => i.key === k)));

/** Where to go on cooking after the steps changed: at the same step, or at the first new one. */
export function sameStep(old: { text: string }[], next: { text: string }[], at: number): number {
  const here = next.findIndex((s) => s.text === old[at]?.text);
  if (here >= 0) return here;
  return Math.max(0, next.findIndex((s) => !old.some((o) => o.text === s.text)));
}

/** The recipe as this meal uses it. `lost` are changes to items the recipe no longer has. `foods` is what was really eaten: it then counts instead of the plan. */
export function mealRecipe(meal: MealData, recipe: RecipeData | undefined, foods?: Food[] | null): { recipe: RecipeData; lost: string[] } {
  const items: Item[] = (recipe?.items ?? []).map((it) => ({
    ...it, amount: meal.changes.find((c) => c.key === it.key)?.amount ?? +((it.amount * meal.servings) / recipe!.base_servings).toFixed(4),
  }));
  items.push(...meal.items.map((it) => ({ ...it, key: added(it.key), group: recipe ? 'Added' : '' })));
  return {
    recipe: {
      id: meal.id, title: meal.title || recipe?.title || meal.role, concept: '', notes: '', component: null,
      base_servings: meal.servings,
      items: foods ? foods.map((f) => ({ group: recipe ? 'Added' : '', note: '', ...items.find((it) => it.key === f.key), ...f })) : items,
      steps: meal.steps && stepsFit(meal.steps, items) ? meal.steps : recipe?.steps ?? [],
    },
    lost: foods ? [] : meal.changes.filter((c) => !recipe?.items.some((it) => it.key === c.key)).map((c) => c.key),
  };
}

export type Source = { name: string; sodium_mg: number };
export type MealMacros = Macros & { estimated: boolean; sodium: Source[] };

/** `each` is told what every food adds, also when that is nothing or unknown. */
export function mealMacros(meal: MealData, look: Lookup, foods?: Food[] | null, each?: (id: string, name: string, part: Macros) => void): MealMacros {
  const base = meal.recipe_id ? look.recipe(meal.recipe_id) : undefined;
  const { recipe, lost } = mealRecipe(meal, base, foods);
  const totals = zero();
  const gaps: Gap[] = lost.map((key) => ({ name: key, reason: 'changed here, but no longer in the recipe', nutrients: [] }));
  if (meal.recipe_id && !base && !foods) gaps.push({ name: meal.recipe_id, reason: 'recipe not found', nutrients: [...NUTRIENTS] });
  const sodium: Source[] = [];
  for (const item of recipe.items) {
    if (item.amount === 0) continue;
    const batch = batchOf(item, look, meal, !!foods);
    const part = itemMacros(inBasis(item, look, batch), look, meal.recipe_id ? [meal.recipe_id] : [], batch);
    for (const n of NUTRIENTS) totals[n] += part.totals[n];
    gaps.push(...part.gaps);
    const name = item.component_id ? look.recipe(item.component_id)?.title : look.ingredient(item.ingredient_id!)?.name;
    each?.(item.component_id ?? item.ingredient_id!, name ?? item.key, part);
    if (part.totals.sodium_mg > 0) sodium.push({ name: name ?? item.key, sodium_mg: part.totals.sodium_mg });
  }
  if (meal.estimate) {
    for (const n of NUTRIENTS) totals[n] += meal.estimate[n] ?? 0;
    const missing = NUTRIENTS.filter((n) => meal.estimate![n] === null);
    if (missing.length) gaps.push({ name: recipe.title, reason: 'not estimated', nutrients: missing });
    if (meal.estimate.sodium_mg) sodium.push({ name: recipe.title, sodium_mg: meal.estimate.sodium_mg });
  } else if (!recipe.items.length && !gaps.length) gaps.push({ name: recipe.title, reason: 'nothing planned yet', nutrients: [...NUTRIENTS] });
  return { totals, gaps, estimated: !!meal.estimate, sodium };
}

/** Adds up a day. Names every gap once, and the three foods that add the most sodium. */
export function dayMacros(meals: MealMacros[]): MealMacros {
  const totals = zero();
  const gaps = new Map<string, Gap>();
  const sodium = new Map<string, number>();
  for (const m of meals) {
    for (const n of NUTRIENTS) totals[n] += m.totals[n];
    for (const g of m.gaps) gaps.set(`${g.name}/${g.reason}`, g);
    for (const s of m.sodium) sodium.set(s.name, (sodium.get(s.name) ?? 0) + s.sodium_mg);
  }
  return {
    totals, gaps: [...gaps.values()], estimated: meals.some((m) => m.estimated),
    sodium: [...sodium].map(([name, sodium_mg]) => ({ name, sodium_mg })).sort((a, b) => b.sodium_mg - a.sodium_mg).slice(0, 3),
  };
}

export const targetFor = (date: string, type: DayType | null, targets: Target[]): Target | null =>
  targets.filter((t) => t.day_type === type && t.from_date <= date).sort((a, b) => (a.from_date < b.from_date ? 1 : -1))[0] ?? null;

export const TARGETS = [['kcal', 'kcal'], ['protein_g', 'protein'], ['fat_g', 'fat'], ['carbs_g', 'carbs']] as const;
export type Check = { nutrient: (typeof TARGETS)[number][0]; value: number; min: number | null; max: number | null; state: 'under' | 'ok' | 'over'; /** Something is not counted, so the value may be higher and `under` is the most it can lack. */ at_least?: true };

/** More protein does no harm while the calories have room for it. */
export const isFine = (c: Check, all: Check[]) => c.state === 'ok' || (c.nutrient === 'protein_g' && c.state === 'over' && all.some((k) => k.nutrient === 'kcal' && k.state !== 'over'));
/** What is known to be off. With something not counted, too little may still be enough. */
export const offTarget = (checks: Check[]) => checks.filter((c) => !isFine(c, checks) && !(c.state === 'under' && c.at_least));

/** Compares whole numbers, the way they are shown. */
export function checkDay({ totals, gaps }: Pick<Macros, 'totals' | 'gaps'>, target: Pick<Target, `${(typeof TARGETS)[number][1]}_${'min' | 'max'}`> | null): Check[] {
  if (!target) return [];
  return TARGETS.flatMap(([nutrient, name]) => {
    const [min, max] = [target[`${name}_min`], target[`${name}_max`]];
    if (min === null && max === null) return [];
    const v = Math.round(totals[nutrient]);
    return [{ nutrient, value: v, min, max, state: min !== null && v < min ? 'under' as const : max !== null && v > max ? 'over' as const : 'ok' as const, ...(gaps.some((g) => g.nutrients.includes(nutrient)) && { at_least: true as const }) }];
  });
}

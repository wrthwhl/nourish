// A prep session: what to cook ahead, all ingredients added up, and one list of steps. Only calculated, nothing is stored.
import { scale } from './amounts.ts';
import type { Lookup } from './macros.ts';
import { addDays } from './plan.ts';
import type { Batch, Recipe, Unit } from './schema.ts';

/** A recipe with the names of what goes in. */
export type PrepRecipe = Recipe & { names: Record<string, string> };
/** How much to cook, in dry or raw grams of the main ingredient. */
export type Pick = { id: string; g: number };

/** What a planned meal needs and no box covers. */
export type Lacking = { component_id: string; g: number; of: number; cooked: boolean; meal: { id: string; title: string; date: string } };
export type ToCook = {
  component_id: string; title: string; basis: 'dry' | 'raw';
  /** Dry or raw grams. null when only the cooked weight is known and it was never weighed before. */
  g: number | null;
  /** Worked out from the last batch, because the plan only says the cooked weight. The next batch will differ a little. */
  about: Batch | null;
  /** The part the plan gives in cooked grams. */
  cooked_g: number;
  meals: Lacking['meal'][];
};

/** A meal that gets nearly all of its share from a box is no reason to cook: nobody cooks 5 g of lentils. */
const ENOUGH = 0.1;
export const isEnough = (missing: number, of: number) => missing <= of * ENOUGH;
/** Cooked today, it keeps for its fridge days. Meals after that need a later batch. `batches`: newest first. */
export function toCook(lacking: Lacking[], look: Lookup, batches: Batch[], now: string): ToCook[] {
  return [...Map.groupBy(lacking.filter((l) => !isEnough(l.g, l.of)), (l) => l.component_id)].flatMap(([component_id, all]): ToCook[] => {
    const recipe = look.recipe(component_id);
    const c = recipe?.component;
    if (!c) return [];
    const uses = c.fridge_days === null ? all : all.filter((l) => l.meal.date <= addDays(now, c.fridge_days!));
    if (!uses.length) return [];
    const sum = (cooked: boolean) => uses.reduce((n, l) => n + (l.cooked === cooked ? l.g : 0), 0);
    const [plain, cooked_g] = [sum(false), sum(true)];
    const last = cooked_g ? batches.find((b) => b.component_id === component_id) ?? null : null;
    const g = !cooked_g ? Math.round(plain) : last ? Math.ceil((plain + (cooked_g * last.basis_g) / last.cooked_g) / 5) * 5 : null;
    const meals = [...new Map(uses.map((l) => [l.meal.id, l.meal])).values()];
    return [{ component_id, title: recipe.title, basis: c.basis, g, about: last, cooked_g, meals }];
  }).sort((a, b) => a.meals[0]!.date.localeCompare(b.meals[0]!.date) || a.title.localeCompare(b.title));
}

export const mainItem = (r: Recipe) => r.items.find((i) => i.key === r.component!.main_item)!;
/** The number of servings that uses this much of the main ingredient. */
export const servingsFor = (r: Recipe, g: number) => (g * r.base_servings) / mainItem(r).amount;

type Chosen = { recipe: PrepRecipe; g: number };
export type Together = { key: string; food: string; name: string; amount: number; unit: Unit; state: string; for: string[] };
/** Adds up what several recipes need. Different units or states stay apart. */
export function together(chosen: Chosen[]): Together[] {
  const out = new Map<string, Together>();
  for (const { recipe, g } of chosen) for (const i of recipe.items) {
    const amount = scale(i.amount, recipe.base_servings, servingsFor(recipe, g));
    if (!amount) continue;
    const food = i.component_id ? `c/${i.component_id}` : `i/${i.ingredient_id}`;
    const key = `${food}/${i.unit}/${i.state}`;
    const line = out.get(key) ?? { key, food, name: recipe.names[i.key]!, amount: 0, unit: i.unit, state: i.state, for: [] };
    line.amount += amount;
    if (!line.for.includes(recipe.title)) line.for.push(recipe.title);
    out.set(key, line);
  }
  return [...out.values()];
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

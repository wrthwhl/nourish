// Macros are calculated here every time and never stored.
// Whatever cannot be counted is named, never treated as zero.
import { toGrams } from './amounts.ts';
import { NUTRIENTS, type Batch, type Ingredient, type Item, type Nutrient, type RecipeData, type State } from './schema.ts';

export type Totals = Record<Nutrient, number>;
export type Gap = { name: string; reason: string; nutrients: Nutrient[] };
export type Macros = { totals: Totals; gaps: Gap[] };
export type Lookup = {
  ingredient(id: string): Ingredient | undefined;
  recipe(id: string): RecipeData | undefined;
  /** Weighed batches, newest first. */
  batches?(): Batch[];
};

export const zero = (): Totals => ({ kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fibre_g: 0, sodium_mg: 0 });
const ALL = [...NUTRIENTS];

/** Label values apply to the food as bought, which is dry or raw. They never apply to cooked weight. */
const sameState = (item: State, values: State) =>
  item !== 'cooked' && (item === values || item === 'as_sold' || values === 'as_sold');

/** Totals for the whole recipe at its base servings. */
export function recipeMacros(recipe: RecipeData, look: Lookup, path: string[] = []): Macros {
  const totals = zero();
  const gaps: Gap[] = [];
  const here = [...path, recipe.id];
  for (const item of recipe.items) {
    const part = itemMacros(item, look, here);
    for (const n of NUTRIENTS) totals[n] += part.totals[n];
    gaps.push(...part.gaps);
  }
  return { totals, gaps };
}

/** Totals for a number of servings. */
export function servingMacros(recipe: RecipeData, look: Lookup, servings = 1): Macros {
  const { totals, gaps } = recipeMacros(recipe, look);
  return { totals: times(totals, servings / recipe.base_servings), gaps };
}

function times(t: Totals, f: number): Totals {
  const out = zero();
  for (const n of NUTRIENTS) out[n] = t[n] * f;
  return out;
}

/** Totals for one item as written. */
export function itemMacros(item: Item, look: Lookup, path: string[] = []): Macros {
  const gap = (name: string, reason: string, nutrients = ALL): Macros => ({ totals: zero(), gaps: [{ name, reason, nutrients }] });

  if (item.component_id) {
    const comp = look.recipe(item.component_id);
    if (!comp?.component) return gap(item.component_id, 'component not found');
    if (path.includes(comp.id)) return gap(comp.title, 'contains itself');
    if (item.unit !== 'g') return gap(comp.title, 'amount is not in g');
    if (item.state === 'cooked') return gap(comp.title, 'cooked weight, needs a weighed batch');
    if (item.state !== comp.component.basis) return gap(comp.title, `amount is not in ${comp.component.basis} weight`);
    const main = comp.items.find((i) => i.key === comp.component!.main_item);
    if (!main) return gap(comp.title, 'main item not found');
    const whole = recipeMacros(comp, look, path);
    return { totals: times(whole.totals, item.amount / main.amount), gaps: whole.gaps };
  }

  const ing = look.ingredient(item.ingredient_id!);
  if (!ing) return gap(item.ingredient_id!, 'ingredient not found');
  const missing = NUTRIENTS.filter((n) => ing[n] === null);
  if (missing.length === ALL.length) return gap(ing.name, 'no values yet');
  if (!sameState(item.state, ing.values_state)) return gap(ing.name, `${item.state} amount, but values are for ${ing.values_state}`);
  const grams = toGrams(item.amount, item.unit, ing);
  if (grams === null) return gap(ing.name, `weight per ${item.unit === 'pc' ? 'piece' : 'teaspoon'} unknown`);
  const totals = zero();
  for (const n of NUTRIENTS) totals[n] = ((ing[n] ?? 0) * grams) / 100;
  return { totals, gaps: missing.length ? [{ name: ing.name, reason: 'value missing', nutrients: missing }] : [] };
}

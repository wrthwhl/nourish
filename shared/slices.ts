// Food that comes in slices, such as bread: nobody weighs out half a slice, so what the app or Claude plans is whole ones. An amount typed by Marco stays.
import type { Ingredient, Item } from './schema.ts';

/** What one slice weighs. null: this food is planned in any amount. */
export const sliceOf = (i: Pick<Item, 'ingredient_id' | 'unit'>, look: { ingredient(id: string): Pick<Ingredient, 'sliced' | 'g_per_pc'> | undefined }): number | null => {
  const food = i.ingredient_id && i.unit === 'g' ? look.ingredient(i.ingredient_id) : undefined;
  return food?.sliced ? food.g_per_pc : null;
};
/** The nearest whole slices, at least one. What is less than a gram off is whole already: labels and scales are not that exact. */
export function inSlices(amount: number, slice: number): number {
  const whole = +(Math.max(1, Math.round(amount / slice)) * slice).toFixed(4);
  return Math.abs(whole - amount) < 1 ? amount : whole;
}
/** All whole slices between two amounts. */
export function slicesBetween(least: number, most: number, slice: number): number[] {
  const out: number[] = [];
  for (let n = Math.max(1, Math.ceil(least / slice - 1e-6)); n * slice <= most + 1e-6; n++) out.push(+(n * slice).toFixed(4));
  return out;
}

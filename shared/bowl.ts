// How full the bowl in the menu is. Only calculated, nothing is stored.
import type { MealMacros } from './plan.ts';

/** How full the bowl in the menu is, from 0 to 1: energy eaten so far, full when the target zone starts. null without a target. */
export function fullness(eaten: MealMacros, target: { kcal_min: number | null; kcal_max: number | null } | null): number | null {
  const full = target?.kcal_min ?? target?.kcal_max;
  return full ? Math.min(1, eaten.totals.kcal / full) : null;
}

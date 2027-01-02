// The week on one page: which meals it names, and how far each value of a day is from its target. Only calculated, nothing is stored.
import type { Check } from './plan.ts';

type Named = { role: string; recipe_id?: string | null; estimate?: object | null; recipe: { title: string } };
/** A dish, and not just a coffee or some fruit. */
export const isDish = (m: Pick<Named, 'recipe_id' | 'estimate'>) => !!(m.recipe_id || m.estimate);

/** Lunch and dinner first. A smoothie, a coffee or a snack only where there is nothing else. */
const rank = (m: Named) => (/lunch|dinner|brunch/i.test(m.role) ? 0 : /smoothie|snack|coffee|dessert/i.test(`${m.role} ${m.recipe.title}`) ? 2 : 1);
/** The two main meals of a day, in the order of the day. */
export function mainMeals<M extends Named>(meals: M[]): M[] {
  const dishes = meals.filter(isDish);
  const two = dishes.toSorted((a, b) => rank(a) - rank(b)).slice(0, 2);
  return dishes.filter((m) => two.includes(m));
}

/** Breakfast, lunch and dinner for the wide view. What has no column of its own goes where there is room, and is never left out without a word: `more` counts it. */
export function columns<M extends Named>(meals: M[]): { breakfast?: M; lunch?: M; dinner?: M; more: number } {
  const dishes = meals.filter(isDish);
  const breakfast = meals.find((m) => /breakfast/i.test(m.role));
  const dinner = dishes.findLast((m) => /dinner/i.test(m.role));
  const lunch = dishes.find((m) => /lunch|brunch/i.test(m.role)) ?? dishes.find((m) => m !== breakfast && m !== dinner && rank(m) < 2);
  return { breakfast, lunch, dinner, more: dishes.filter((m) => m !== breakfast && m !== lunch && m !== dinner && rank(m) < 2).length };
}

/** "": on target, or so close that it does not matter. `unsure`: something is not counted, so "under" may be wrong. */
export type Level = '' | 'some' | 'much' | 'unsure';
const SOME = 0.05;
const MUCH = 0.1;
/** How much a value stands out: a little up to 10% off its target, a lot above. */
export function levelOf(c: Check): Level {
  if (c.state === 'ok') return '';
  const off = c.state === 'over' ? (c.value - c.max!) / Math.max(1, c.max!) : (c.min! - c.value) / c.min!;
  return off <= SOME ? '' : c.state === 'under' && c.at_least ? 'unsure' : off <= MUCH ? 'some' : 'much';
}
/** How much a value stands out while the day goes on: only once more than the target was eaten. */
export const overBy = (value: number, c: Check): Level => (c.max !== null && Math.round(value) > c.max ? levelOf({ ...c, value: Math.round(value), state: 'over' }) : '');
/** Where the lines for the lower and upper limit are in a column of Today, for every value at the same height. What is above the upper one ends at 20% too much. */
export const LOWER = 0.5, UPPER = 0.8;
/** How high a column of Today is filled, from 0 to 1. Each part grows evenly: up to the lower limit, between both, and above. */
export function heightOf(value: number, { min, max }: Pick<Check, 'min' | 'max'>): number {
  const v = Math.max(0, Math.round(value));
  if (max !== null && v > max) return max ? Math.min(1, UPPER + (v / max - 1) * (1 - UPPER) * 5) : 1;
  if (min && v < min) return (v / min) * LOWER;
  if (max === null) return min === null ? 0 : (LOWER + UPPER) / 2;
  const from = min ?? 0, low = min === null ? 0 : LOWER;
  return max > from ? low + ((v - from) / (max - from)) * (UPPER - low) : UPPER;
}
/** How far it is off, in kcal or g. */
export const gapOf = (c: Check) => (c.state === 'over' ? c.value - c.max! : c.state === 'under' ? c.min! - c.value : 0);

/** How many of these days were on target: each value within 5%. Days without meals or targets do not count. */
export function onTarget(days: { meals: unknown[]; checks: Check[] }[]): { met: number; of: number } {
  const counted = days.filter((d) => d.meals.length && d.checks.length);
  return { met: counted.filter((d) => d.checks.every((c) => !levelOf(c))).length, of: counted.length };
}

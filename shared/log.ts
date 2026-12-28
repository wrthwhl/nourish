// Looking back: averages over days, and what was eaten most. Calculated every time, never stored.
// Only what was eaten counts, never what was planned.
import type { Lookup, Totals } from './macros.ts';
import { TARGETS, addDays, checkDay, dayMacros, mealMacros, targetFor, type Check, type MealMacros } from './plan.ts';
import { NUTRIENTS, type DayType, type Eaten, type Meal, type Target } from './schema.ts';

/** Why a day counts or does not. A day counts once it is over, every meal is answered and something was eaten. */
export type DayState = 'counted' | 'open' | 'today' | 'later' | 'skipped' | 'empty';
export type LoggedDay = { date: string; type: DayType | null; state: DayState; /** Meals without an answer. */ open: number; target: Target | null; /** What was eaten so far. */ macros: MealMacros };
/** `times` is in how many meals it was. A dish only has sodium of its own when it was estimated, otherwise its foods have it. */
export type Tally = { id: string; name: string; times: number; kcal: number; sodium_mg: number };
type Range = Record<`${(typeof TARGETS)[number][1]}_${'min' | 'max'}`, number | null>;
export type Average = { days: number; macros: MealMacros; /** Averaged over the same days. null when one of them has none. */ target: Range | null; checks: Check[] };
export type Log = { from: string; to: string; /** The first day something was eaten, as far as Nourish knows. */ first: string | null; days: LoggedDay[]; average: Average | null; foods: Tally[]; dishes: Tally[] };

type Input = { from: string; to: string; today: string; first: string | null; meals: Meal[]; eaten: Map<string, Eaten>; types: Map<string, DayType | null>; targets: Target[]; look: Lookup };

export function lookBack({ from, to, today, first, meals, eaten, types, targets, look }: Input): Log {
  const byDay = Map.groupBy(meals, (m) => m.date);
  const foods = new Map<string, Tally>();
  const dishes = new Map<string, Tally>();
  const days: LoggedDay[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const mine = byDay.get(date) ?? [];
    const had = mine.filter((m) => eaten.get(m.id)?.status === 'eaten');
    const macros = dayMacros(had.map((m) => {
      const inMeal = new Set<string>();
      const all = mealMacros(m, look, eaten.get(m.id)!.foods, (id, name, { totals }) => {
        count(foods, id, name, inMeal.has(id) ? 0 : 1, totals.kcal, totals.sodium_mg);
        inMeal.add(id);
      });
      const recipe = m.recipe_id ? look.recipe(m.recipe_id) : undefined;
      const title = m.title || recipe?.title;
      if (title) count(dishes, m.title ? `t/${title.toLowerCase()}` : `r/${m.recipe_id}`, title, 1, all.totals.kcal, m.estimate?.sodium_mg ?? 0);
      return all;
    }));
    const open = mine.filter((m) => !eaten.has(m.id)).length;
    const type = types.get(date) ?? null;
    const state = date > today ? 'later' : date === today ? 'today' : !mine.length ? 'empty' : open ? 'open' : had.length ? 'counted' : 'skipped';
    days.push({ date, type, state, open, target: targetFor(date, type, targets), macros });
  }
  return { from, to, first, days, average: average(days), foods: most([foods.values()]), dishes: most([dishes.values()]) };
}

function count(list: Map<string, Tally>, id: string, name: string, times: number, kcal: number, sodium_mg: number) {
  const t = list.get(id);
  if (!t) list.set(id, { id, name, times, kcal, sodium_mg });
  else {
    t.times += times;
    t.kcal += kcal;
    t.sodium_mg += sodium_mg;
  }
}

/** Per day, over the days that count. The target is that of the same days, so a week with more gym days has a higher one. */
export function average(days: LoggedDay[]): Average | null {
  const counted = days.filter((d) => d.state === 'counted');
  if (!counted.length) return null;
  const sum = dayMacros(counted.map((d) => d.macros));
  const totals = Object.fromEntries(NUTRIENTS.map((n) => [n, sum.totals[n] / counted.length])) as Totals;
  const mean = (key: keyof Range) => {
    const all = counted.map((d) => d.target?.[key] ?? null);
    return all.includes(null) ? null : Math.round((all as number[]).reduce((a, b) => a + b, 0) / all.length);
  };
  const target = counted.every((d) => d.target) ? (Object.fromEntries(TARGETS.flatMap(([, n]) => [[`${n}_min`, mean(`${n}_min`)], [`${n}_max`, mean(`${n}_max`)]])) as Range) : null;
  return { days: counted.length, macros: { ...sum, totals }, target, checks: checkDay({ ...sum, totals }, target) };
}

/** Adds up lists, for example of several weeks. The most frequent first. */
export function most(lists: Iterable<Tally>[]): Tally[] {
  const all = new Map<string, Tally>();
  for (const list of lists) for (const t of list) count(all, t.id, t.name, t.times, t.kcal, t.sodium_mg);
  return [...all.values()].sort((a, b) => b.times - a.times || b.kcal - a.kcal || a.name.localeCompare(b.name));
}
/** What adds the most sodium, among foods and estimated dishes. */
export const salty = (foods: Tally[], dishes: Tally[]) => [...foods, ...dishes].filter((t) => t.sodium_mg >= 1).sort((a, b) => b.sodium_mg - a.sodium_mg);

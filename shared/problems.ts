// Finds what is wrong with the next days, and what of it is new since the last look. Only then Claude is asked by itself.
import { formatFood } from './amounts.ts';
import { addDays, type Check } from './plan.ts';
import type { Kitchen } from './stock.ts';

/** Days looked at, from today on. */
export const AHEAD = 3;
/** `size` is how bad it is, so that something that gets worse counts as new. */
export type Problem = { id: string; kind: 'target' | 'expires' | 'missing'; date: string; size: number; /** What it is, without the day. */ what: string; /** Only for missing food. */ meal_id?: string };
export type LookedAt = { date: string; checks: Check[]; meals: { id: string; version: number; role: string; eaten: unknown; recipe: { title: string } }[] };
/** What there was at the last look. */
export type Known = { sizes: Record<string, number>; /** Days that had targets. */ days: string[]; /** Versions of the meals. */ meals: Record<string, number> };

const UNIT = { kcal: ' kcal', protein_g: ' g protein', fat_g: ' g fat', carbs_g: ' g carbs' } as const;

export function findProblems(days: LookedAt[], kitchen: Pick<Kitchen, 'foods' | 'shopping'>, now: string): Problem[] {
  const out: Problem[] = [];
  for (const d of days) {
    // Every meal is answered: nothing about this day can be changed any more.
    if (d.date === now && d.meals.length && d.meals.every((m) => m.eaten)) continue;
    for (const c of d.checks) {
      if (c.state === 'ok') continue;
      // More protein does no harm while the calories have room for it.
      if (c.nutrient === 'protein_g' && c.state === 'over' && d.checks.some((k) => k.nutrient === 'kcal' && k.state !== 'over')) continue;
      const size = c.state === 'over' ? c.value - c.max! : c.min! - c.value;
      out.push({ id: `${c.state}/${c.nutrient}/${d.date}`, kind: 'target', date: d.date, size, what: `${c.at_least ? 'at least ' : ''}${c.value}${UNIT[c.nutrient]}, ${c.at_least && c.state === 'under' ? 'up to ' : ''}${size}${c.nutrient === 'kcal' ? '' : ' g'} ${c.state === 'over' ? 'over' : 'under'} the target` });
    }
  }
  const soon = addDays(now, AHEAD - 1);
  for (const f of kitchen.foods) for (const l of f.lots) {
    // After a best-before date food still counts, and frozen or emergency food can wait.
    if (!l.use_by || l.best_before || l.reserve || l.place === 'freezer' || l.use_by < now || l.use_by > soon) continue;
    const id = `expires/${l.id}/${l.use_by}`;
    const more = { id, kind: 'expires', date: l.use_by } as const;
    // Without an amount: only whether any meal needs it.
    if (l.left === null || l.spare === null) {
      if (l.level !== 'empty' && !f.needed.length) out.push({ ...more, size: 1, what: `${f.name} has to be used up, and no meal needs it` });
      continue;
    }
    if (l.spare <= (l.unit === 'pc' ? 0.01 : 0.5)) continue;
    const amount = l.cooked_left !== null && l.left > 0 && !f.component?.dish ? formatFood((l.spare / l.left) * l.cooked_left, 'g', true) : formatFood(l.spare, l.unit!, !!f.component_id);
    out.push({ ...more, size: l.spare, what: `${amount} ${f.name} has to be used up, and no meal needs it` });
  }
  // With shopping trips planned, food is only missing when none of them brings it in time.
  for (const l of kitchen.shopping.trips.length ? kitchen.shopping.no_trip : kitchen.shopping.lines) {
    // Something that runs low is still there.
    if (!l.buy && !l.why.includes('empty')) continue;
    for (const why of l.why) for (const d of days) for (const m of d.meals) {
      if (!m.eaten && why === `${m.recipe.title}/${d.date}`) out.push({ id: `missing/${l.key}/${m.id}`, kind: 'missing', date: d.date, size: 1, meal_id: m.id, what: `not enough ${l.name} for ${m.recipe.title === m.role ? m.role : `"${m.recipe.title}"`}` });
    }
  }
  return out;
}

export const remember = (days: LookedAt[], found: Problem[]): Known => ({
  sizes: Object.fromEntries(found.map((p) => [p.id, p.size])),
  days: days.filter((d) => d.checks.length).map((d) => d.date),
  meals: Object.fromEntries(days.flatMap((d) => d.meals).map((m) => [m.id, m.version])),
});

/** What was not there at the last look, or is worse now. A day that only came closer is no news, and neither is a meal that was just planned: what it needs is on the shopping list. */
export function newProblems(found: Problem[], known: Known, days: LookedAt[]): Problem[] {
  const version = new Map(days.flatMap((d) => d.meals).map((m) => [m.id, m.version]));
  return found.filter((p) => {
    if (p.kind === 'target' && !known.days.includes(p.date)) return false;
    if (p.kind === 'missing' && known.meals[p.meal_id!] !== version.get(p.meal_id!)) return false;
    const before = known.sizes[p.id];
    return before === undefined || p.size > before + (p.kind === 'expires' ? 0.5 : 0);
  });
}

/** "Today: 1930 kcal, 180 over the target". */
export function problemText(p: Pick<Problem, 'date' | 'what' | 'kind'>, now: string): string {
  const day = p.date === now ? 'today' : p.date === addDays(now, 1) ? 'tomorrow' : new Date(`${p.date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  return p.kind === 'expires' ? `${p.what} (use by ${day})` : `${day[0]!.toUpperCase()}${day.slice(1)}: ${p.what}`;
}

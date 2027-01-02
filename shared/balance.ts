// A day outside its targets: a little more or less of what is planned, when that is enough. Anything else is a question of taste, for Marco or Claude.
import { MOST } from './fix.ts';
import { itemMacros, type Lookup, type Macros } from './macros.ts';
import { checkDay, offTarget, type Check } from './plan.ts';
import { sliceOf } from './slices.ts';
import { NUTRIENTS, type Item, type Target } from './schema.ts';

export type Part<M> = { meal: M; item: Item };
/** More changes than this are a new plan, not a small fix. */
const PARTS = 4;

export const foodKey = (i: Pick<Item, 'ingredient_id' | 'component_id'>) => (i.component_id ? `c/${i.component_id}` : `i/${i.ingredient_id}`);

/** Amounts within 10%, easy to weigh: whole grams, from 100 g on in steps of 5. The smallest change first. */
function nearby(amount: number): number[] {
  const step = amount >= 100 ? 5 : 1;
  const out: number[] = [];
  for (let n = Math.ceil((amount * (1 - MOST) - 1e-6) / step) * step; n <= amount * (1 + MOST) + 1e-6; n += step) if (n > 0 && Math.abs(n - amount) > 1e-6) out.push(n);
  return out.sort((a, b) => Math.abs(a - amount) - Math.abs(b - amount));
}

/**
 * New amounts with which the day meets all its targets, as few as possible. null: small changes are not enough. `noMore`: foods of which
 * there is no more, so they can only become less.
 */
export function balance<M>(day: Pick<Macros, 'totals' | 'gaps'>, target: Target, parts: Part<M>[], look: Lookup, noMore = new Set<string>()): (Part<M> & { amount: number })[] | null {
  const far = (checks: Check[]) => offTarget(checks).reduce((n, c) => n + (c.state === 'over' ? (c.value - c.max!) / Math.max(1, c.max!) : (c.min! - c.value) / c.min!), 0);
  // What is not fully counted must not get further below its target.
  const lacking = (checks: Check[]) => checks.reduce((n, c) => n + (c.at_least && c.state === 'under' ? c.min! - c.value : 0), 0);
  let totals = { ...day.totals };
  const start = checkDay(day, target);
  const lack = lacking(start);
  let now = far(start);
  if (!now) return null;
  const open = parts.flatMap((p) => {
    // A whole slice more or less is no small change.
    if (p.item.unit === 'pc' || p.item.amount <= 0 || sliceOf(p.item, look)) return [];
    const { totals: gives, gaps } = itemMacros(p.item, look);
    return gaps.length ? [] : [{ ...p, per: NUTRIENTS.map((n) => gives[n] / p.item.amount) }];
  });
  const found: (Part<M> & { amount: number })[] = [];
  while (found.length < PARTS) {
    let best: { part: (typeof open)[number]; amount: number; far: number; totals: typeof totals } | undefined;
    for (const part of open) {
      if (found.some((f) => f.item === part.item)) continue;
      for (const amount of nearby(part.item.amount)) {
        if (amount > part.item.amount && noMore.has(foodKey(part.item))) continue;
        const then = { ...totals };
        NUTRIENTS.forEach((n, i) => { then[n] += part.per[i]! * (amount - part.item.amount); });
        const checks = checkDay({ totals: then, gaps: day.gaps }, target);
        if (lacking(checks) > lack) continue;
        const d = far(checks);
        if (d < (best?.far ?? now) - 1e-9) best = { part, amount, far: d, totals: then };
      }
    }
    if (!best) return null;
    found.push({ meal: best.part.meal, item: best.part.item, amount: best.amount });
    ({ totals, far: now } = best);
    if (!now) return found;
  }
  return null;
}

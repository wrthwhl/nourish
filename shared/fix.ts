// "When the plan needs a fix": what is so small that the app just does it and says so. Everything else is asked.
/** An amount changes by this much at most. */
export const MOST = 0.1;
/** Less than this many grams is not worth a change. */
const WORTH = 2;

export type Use = { meal_id: string; /** In dry or raw grams, as planned. */ amount: number };

/**
 * Shares out a little more (`diff` above 0) or less of a food, in whole grams. More goes to the nearest meal first, and what is too much
 * stays over. Less is taken from the last meal first, and only when it covers everything. `whole`: more is only shared out if nothing stays over.
 * Empty when there is nothing to do.
 */
export function share(uses: Use[], diff: number, whole = false): Use[] {
  if (Math.abs(diff) < WORTH) return [];
  let rest = Math.abs(diff);
  const out: Use[] = [];
  for (const u of diff > 0 ? uses : [...uses].reverse()) {
    // More is rounded down, so there is enough of it. Less is rounded up, for the same reason.
    const most = Math.floor(u.amount * MOST + 1e-6);
    const part = Math.min(most, diff > 0 ? Math.floor(rest + 1e-6) : Math.ceil(rest - 1e-6));
    if (part < 1) continue;
    out.push({ meal_id: u.meal_id, amount: +(u.amount + Math.sign(diff) * part).toFixed(4) });
    rest -= part;
  }
  return diff < 0 ? (rest > 1e-6 ? [] : out) : whole && rest >= 1 ? [] : out;
}

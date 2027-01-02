// A plan fits before Marco sees it: Claude chooses the dishes, and this works out their amounts, so the day meets all its targets.
import { dayMacros, offTarget, TARGETS, type Check } from './plan.ts';
import type { Meal, Target } from './schema.ts';

/** How far an amount may go from the recipe, in percent, as long as the recipe does not say it itself. */
export const RANGE = { least: 60, most: 150 };
/** More changes than this are another dish. */
const CHANGES = 4;
/** With that many changes only the foods that do the most are tried, to keep computing time short. */
const MANY = 12;
/** Below this part of the calories the day is not planned to its end yet, so nothing can be said about it. */
const WHOLE = 0.75;

const MAIN = TARGETS.map(([n]) => n);
type Totals = Record<(typeof MAIN)[number], number>;

export type Choice = {
  amount: number; least: number; most: number;
  /** Instead of steps of 5 or 10: the only other amounts there are, such as half a box. */
  only?: number[];
  /** What one g or ml gives, in the order of TARGETS. */
  per: number[];
};

/** Easy to weigh: steps of 5, from 100 on of 10. */
const stepOf = (amount: number) => (amount >= 100 ? 10 : 5);
function amountsOf(c: Choice): number[] {
  const inRange = (x: number) => x > 0 && x >= c.least - 1e-6 && x <= c.most + 1e-6 && Math.abs(x - c.amount) > 1e-6;
  if (c.only) return c.only.filter(inRange);
  const step = stepOf(c.amount);
  const out: number[] = [];
  for (let x = Math.ceil(c.least / step - 1e-6) * step; x <= c.most + 1e-6; x += step) if (inRange(x)) out.push(x);
  return out;
}

/**
 * New amounts with which the day meets all its targets: as few changes as possible, and of those the smallest. By place in `choices`.
 * Empty when it fits already, null when no amounts do.
 */
export function fit(totals: Totals, target: Target, choices: Choice[]): Map<number, number> | null {
  // As `checkDay` compares them: whole numbers. More protein does no harm while the calories fit.
  const low = TARGETS.map(([, name]) => (target[`${name}_min`] ?? -Infinity) - 0.5);
  const high = TARGETS.map(([n, name]) => (n === 'protein_g' ? Infinity : (target[`${name}_max`] ?? Infinity) + 0.5 - 1e-6));
  const start = MAIN.map((n) => totals[n]);
  if (start.every((v, i) => v >= low[i]! && v <= high[i]!)) return new Map();
  const all = choices.map((c, at) => ({ c, at, amounts: amountsOf(c) })).filter((o) => o.amounts.length && o.c.per.some((p) => p));
  type Open = (typeof all)[number];
  /** How much it can move the day, compared with what the targets leave open. */
  const power = ({ c, amounts }: Open) => Math.max(...amounts.map((x) => Math.max(...c.per.map((p, i) => Math.abs(p * (x - c.amount)) / Math.max(1, Number.isFinite(low[i]!) ? low[i]! : high[i]!)))));
  /** The most that one to CHANGES foods can add to or take from each value. What is out of their reach is not tried. */
  const reach = (sign: 1 | -1) => MAIN.map((_, i) => {
    const each = all.map(({ c, amounts }) => Math.max(0, ...amounts.map((x) => sign * c.per[i]! * (x - c.amount)))).sort((a, b) => b - a);
    return Array.from({ length: CHANGES + 1 }, (_, n) => each.slice(0, n).reduce((a, b) => a + b, 0));
  });
  const [up, down] = [reach(1), reach(-1)];
  let best: { cost: number; found: [Open, number][] } | undefined;
  // One list of values for each depth, used again and again: this runs many thousand times.
  const now = Array.from({ length: CHANGES + 1 }, () => [...start]);
  const way: [Open, number][] = [];
  const go = (left: number, list: Open[], from: number, cost: number) => {
    const at = now[left]!;
    for (let i = 0; i < at.length; i++) if (at[i]! + up[i]![left]! < low[i]! || at[i]! - down[i]![left]! > high[i]!) return;
    for (let j = from; j < list.length; j++) {
      const o = list[j]!;
      const { per, amount } = o.c;
      if (left === 1) {
        // The last change is not tried out: what it has to be follows from the targets.
        let least = -Infinity;
        let most = Infinity;
        for (let i = 0; i < at.length; i++) {
          const p = per[i]!;
          if (p) {
            least = Math.max(least, amount + (low[i]! - at[i]!) / p);
            most = Math.min(most, amount + (high[i]! - at[i]!) / p);
          } else if (at[i]! < low[i]! || at[i]! > high[i]!) most = -Infinity;
        }
        if (least > most) continue;
        for (const x of o.amounts) {
          const sum = cost + Math.abs(x / amount - 1);
          if (x >= least && x <= most && (!best || sum < best.cost - 1e-9)) best = { cost: sum, found: [...way, [o, x]] };
        }
      } else for (const x of o.amounts) {
        const sum = cost + Math.abs(x / amount - 1);
        if (best && sum >= best.cost) continue;
        const next = now[left - 1]!;
        for (let i = 0; i < at.length; i++) next[i] = at[i]! + per[i]! * (x - amount);
        way.push([o, x]);
        go(left - 1, list, j + 1, sum);
        way.pop();
      }
    }
  };
  const strong = [...all].sort((a, b) => power(b) - power(a)).slice(0, MANY);
  for (let n = 1; n <= CHANGES && !best; n++) {
    now[n] = [...start];
    go(n, n === CHANGES ? strong : all, 0, 0);
  }
  return best ? new Map(best.found.map(([o, x]) => [o.at, x])) : null;
}

const UNIT = { kcal: 'kcal', protein_g: 'g protein', fat_g: 'g fat', carbs_g: 'g carbs' };
/** "180 kcal over, 12 g protein under" */
export const offText = (checks: Check[]) => offTarget(checks).map((c) => `${c.state === 'over' ? c.value - c.max! : c.min! - c.value} ${UNIT[c.nutrient]} ${c.state}`).join(', ');

type Day = { checks: Check[]; macros: ReturnType<typeof dayMacros>; meals: (Pick<Meal, 'estimate'> & { recipe: { title: string } })[] };
/** Whether the day is planned to its end. `known`: as far as it is counted. */
export const isWhole = ({ checks }: Pick<Day, 'checks'>, known = false) => {
  const c = checks.find((x) => x.nutrient === 'kcal');
  return !!checks.length && !(c?.min && c.value < c.min * WHOLE && (known || !c.at_least));
};
/** Foods whose calories, protein, fat or carbs are not known. */
const unknown = ({ macros }: Pick<Day, 'macros'>) => [...new Set(macros.gaps.filter((g) => g.nutrients.some((n) => (MAIN as string[]).includes(n))).map((g) => g.name))];
const missingText = (day: Pick<Day, 'macros'>) => { const names = unknown(day); return names.length ? `Values are missing for ${names.join(', ')}` : null; };
/** Why a day does not fit, in one line, as far as the app can tell. null: it fits, or it is not planned to its end. `fitted`: what is counted fits after new amounts. */
export function whyOff(day: Day, fitted = false): { line: string; /** Other amounts or another dish would not settle it. */ unsure: boolean } | null {
  if (!isWhole(day)) return null;
  const missing = missingText(day);
  const off = fitted ? '' : offText(day.checks);
  if (!off && !missing) return null;
  const guessed = [...new Set(day.meals.filter((m) => m.estimate).map((m) => m.recipe.title))];
  return {
    unsure: !!missing || guessed.length > 0,
    line: [off, missing, off && guessed.length && `${guessed.join(', ')}: only estimated`].filter(Boolean).join('. '),
  };
}

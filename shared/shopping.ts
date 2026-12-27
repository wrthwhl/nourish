// The shopping list as it is shown: in the order of the shop, and each food in one line. Only calculated.
import { SECTIONS, type Section } from './schema.ts';
import type { Line } from './stock.ts';

/** What is not ticked yet, by section. Food without a section, and things that are no food, come last. */
export function bySection<L extends Pick<Line, 'section'>>(lines: L[]): [Section, L[]][] {
  const groups = Map.groupBy(lines, (l) => l.section ?? 'other');
  return SECTIONS.flatMap((s): [Section, L[]][] => (groups.has(s) ? [[s, groups.get(s)!]] : []));
}

const isMeal = (w: string) => /\/\d{4}-\d\d-\d\d$/.test(w);
/** Why it is on the list, in a few words. The days are only shown when the line is opened. */
export function briefly(l: Pick<Line, 'why' | 'sent' | 'buy' | 'if_eaten'>): string[] {
  const meals = l.why.filter(isMeal);
  return [
    ...(l.if_eaten && !l.buy ? ['only if you ate the open meals'] : []),
    ...l.why.filter((w) => !isMeal(w)),
    ...(meals.length > 1 ? [`for ${meals.length} meals`] : meals.map((m) => `for ${m.slice(0, -11)}`)),
    ...(l.sent ? ['on your Migros list'] : []),
  ];
}

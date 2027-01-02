// What a day says about its suggestions in one line: food that has to be used first, otherwise the value that is furthest off. Only calculated.
import { addDays, type Check } from './plan.ts';
import { LITTLE, type Kitchen } from './stock.ts';
import { asksAbout } from './today.ts';
import { gapOf, levelOf } from './week.ts';

/** Food a suggestion uses up. */
export type Uses = { name: string; use_by: string; best_before: boolean };
/** Food that keeps longer is no reason to hurry. */
const SOON = 7;
/** So many days before its use-by date food is named on Today: early enough to still plan or freeze it. */
const AHEAD = 3;
/** Which food without a meal Today names: all that runs out today or tomorrow. Without any, what runs out next, so that there is never a long list. The rest stands in the pantry. */
export function useSoon<T extends { use_by: string }>(unplanned: T[], now: string): T[] {
  const urgent = unplanned.filter((u) => u.use_by <= addDays(now, 1));
  const next = unplanned.map((u) => u.use_by).sort()[0];
  return urgent.length || !next || next > addDays(now, AHEAD) ? urgent : unplanned.filter((u) => u.use_by === next);
}

/** Food at home that no meal needs and a change would use in time, what keeps shortest first. */
export function usesUp(change: Parameters<typeof asksAbout>[0][number], foods: Kitchen['foods'], now: string): Uses[] {
  const found = new Map<string, Uses>();
  for (const f of foods) for (const l of f.lots) {
    if (!l.use_by || l.use_by < now || l.use_by > addDays(now, SOON) || l.reserve || l.place === 'freezer' || l.spare === null || l.spare < (l.unit === 'pc' ? 0.1 : LITTLE)) continue;
    const known = found.get(f.key);
    if ((known && known.use_by <= l.use_by) || !asksAbout([change], { item: l, use_by: l.use_by })) continue;
    found.set(f.key, { name: f.name, use_by: l.use_by, best_before: l.best_before });
  }
  return [...found.values()].sort(firstOut);
}
/** What has to be used comes before what only should be. */
const firstOut = (a: Uses, b: Uses) => +a.best_before - +b.best_before || a.use_by.localeCompare(b.use_by);

const dayWord = (date: string, now: string) => (date === now ? 'today' : date === addDays(now, 1) ? 'tomorrow' : new Date(`${date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' }));
/** "Black bean chili" within a sentence. */
export const inText = (name: string) => (/^[A-ZÄÖÜ][a-zäöüéè]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name);
/** "Use up chili by Sunday". */
export const useUpText = (u: Uses, now: string) => `Use up ${inText(u.name)}${u.best_before ? ', best by' : ' by'} ${dayWord(u.use_by, now)}`;
export const mostUrgent = (list: Uses[]): Uses | undefined => list.toSorted(firstOut)[0];

const WORD: Record<Check['nutrient'], string> = { kcal: 'kcal', protein_g: 'g protein', fat_g: 'g fat', carbs_g: 'g carbs' };
/** "114 kcal over". */
export const offWords = (c: Check) => `${gapOf(c)} ${WORD[c.nutrient]} ${c.state}`;
/** The values that are off by more than a little, those that are far off first, then calories before the others. With something not counted nobody knows. */
export const clearlyOff = (checks: Check[]): Check[] => checks.filter((c) => levelOf(c) === 'some' || levelOf(c) === 'much').sort((a, b) => +(levelOf(b) === 'much') - +(levelOf(a) === 'much'));

/** How far off each value is, over as plus and under as minus. This is what Marco says is fine. */
export type Okay = Partial<Record<Check['nutrient'], number>>;
const signed = (c: Check) => (c.state === 'over' ? gapOf(c) : -gapOf(c));
export const okayOf = (checks: Check[]): Okay => Object.fromEntries(clearlyOff(checks).map((c) => [c.nutrient, signed(c)]));
/** "OK as is" holds until a value gets further off, or another one is off. One percent is only rounding. */
export function isOkay(okay: Okay | null | undefined, checks: Check[]): boolean {
  return !!okay && clearlyOff(checks).every((c) => {
    const said = okay[c.nutrient];
    return said !== undefined && Math.sign(said) === Math.sign(signed(c)) && gapOf(c) <= Math.abs(said) + (c.min ?? c.max!) * 0.01;
  });
}

/** What a change does to the worst value of a day: "2164 → 2046 kcal, on target". null: nothing worth a word. */
export function effectText(before: Check[], after: Check[]): { text: string; good: boolean } | null {
  const was = clearlyOff(before)[0];
  const then = clearlyOff(after)[0];
  const about = was ?? then;
  if (!about) return after.length ? { text: 'The day stays on target', good: true } : null;
  const at = (list: Check[]) => list.find((c) => c.nutrient === about.nutrient);
  const [a, b] = [at(before), at(after)];
  if (!a || !b) return null;
  const end = !then ? 'on target' : then.nutrient === about.nutrient || a.value === b.value ? offWords(then) : `but then ${offWords(then)}`;
  return { text: `${a.value === b.value ? `${b.at_least ? 'at least ' : ''}${b.value}` : `${a.value} → ${b.at_least ? 'at least ' : ''}${b.value}`} ${WORD[about.nutrient]}, ${end}`, good: !then };
}

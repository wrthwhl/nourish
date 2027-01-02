// Supplements and medicines: what is due on a day, with which meal, and how long the supply lasts. Calculated, never stored.
import { today, usualTime } from './plan.ts';
import type { Intake, Supplement } from './schema.ts';

export type Dose = Pick<Supplement, 'amount' | 'unit'>;
const MEASURES = ['g', 'mg', 'ml', 'µg'];
/** "2 softgels", "0.25 g" */
export const doseText = ({ amount, unit }: Dose) => `${+amount.toFixed(2)} ${unit}${amount === 1 || MEASURES.includes(unit) || unit.endsWith('s') ? '' : 's'}`;

/** A meal as far as it matters here. `out` is eating somewhere else. */
export type MealFat = { id: string; title: string; role: string; fat_g: number; out: boolean; skipped: boolean; time: string | null };
export type With = { id: string; title: string; time: string; out: boolean };

/** A rule of thumb, not a medical limit: below this a meal at home does not beat a fatter one away from home. */
const ENOUGH_FAT = 10;
const NO_MEAL = '19:00';
/** The meal with the most fat, at home if possible. */
export function fattest(meals: MealFat[]): With | null {
  const all = meals.filter((m) => !m.skipped && m.fat_g > 0).toSorted((a, b) => b.fat_g - a.fat_g);
  const home = all.find((m) => !m.out);
  const best = home && home.fat_g >= ENOUGH_FAT ? home : all[0];
  return best ? { id: best.id, title: best.title, out: best.out, time: best.time ?? usualTime(best.role) ?? NO_MEAL } : null;
}

/** One thing to take on a day. `at` is when it is reminded of if not ticked, null when it is only taken now and then. */
export type Due = { id: string; name: string; dose: string; timing: Supplement['timing']; hint: string; at: string | null; with: With | null; remind: boolean; important: boolean; medicine: boolean; intake: Intake | null };

export const takenOn = (s: Supplement, date: string) => s.from_date <= date && (!s.until_date || date <= s.until_date);

export function dueOn(date: string, supplements: Supplement[], intakes: Intake[], meals: () => MealFat[]): Due[] {
  let meal: With | null | undefined;
  return supplements.flatMap((s): Due[] => {
    const intake = intakes.find((i) => i.supplement_id === s.id && i.date === date) ?? null;
    if (!intake && !takenOn(s, date)) return [];
    const eat = s.timing === 'fat' ? (meal === undefined ? (meal = fattest(meals())) : meal) : null;
    const at = s.timing === 'time' ? s.time : s.timing === 'fat' ? eat?.time ?? NO_MEAL : null;
    return [{ id: s.id, name: s.name, dose: doseText(intake ? { ...s, amount: intake.amount } : s), timing: s.timing, hint: s.hint, at, with: eat, remind: s.remind, important: s.important, medicine: s.medicine, intake }];
  }).sort((a, b) => (a.at ?? '99').localeCompare(b.at ?? '99'));
}

/** Whether everything of a kind is taken or skipped, for the leaves of the bowl. Not what is only taken now and then. With one kind both leaves follow it, and with nothing to take both are done. */
export function takenByKind(take: Pick<Due, 'at' | 'medicine' | 'intake'>[]): { medicine: boolean; supplement: boolean } {
  const due = take.filter((d) => d.at);
  const done = (medicine: boolean) => {
    const own = due.filter((d) => d.medicine === medicine);
    return (own.length ? own : due).every((d) => d.intake);
  };
  return { medicine: done(true), supplement: done(false) };
}

/** `doses` is how often it can still be taken. null: never counted. */
export type Supply = { left: number; doses: number; low: boolean } | null;
/** Takes off what was taken after the count, also when it was ticked later. */
export function supplyOf(s: Supplement, intakes: Intake[]): Supply {
  if (s.count === null || !s.counted_at) return null;
  const day = today(new Date(s.counted_at));
  const used = intakes.filter((i) => i.supplement_id === s.id && i.status === 'taken' && (i.date > day || (i.date === day && i.at >= s.counted_at!))).reduce((n, i) => n + i.amount, 0);
  const left = +Math.max(0, s.count - used).toFixed(4);
  const doses = Math.floor(left / s.amount + 1e-9);
  return { left, doses, low: doses <= s.warn_at };
}
/** Prescriptions are renewed, the rest is ordered. */
export const lowText = (s: Pick<Supplement, 'name' | 'prescribed'>, doses: number) => `${s.prescribed ? 'Renew the prescription for' : 'Order'} ${s.name}, ${doses} ${doses === 1 ? 'time' : 'times'} left`;

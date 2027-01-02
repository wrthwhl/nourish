// Cooked food a meal needs and no box has: its cooking becomes part of the steps of the meal. Only calculated, nothing is stored.
import { noteFor, scale, stepKeys } from './amounts.ts';
import { isEnough, servingsFor, type Along, type PrepRecipe } from './prep.ts';
import type { Item, Step } from './schema.ts';
import { sorted, withPart } from './steps.ts';

/** `key` is the food in the meal, `g` what has to be cooked of it: dry or raw grams, or portions of a dish. `all`: no box has any of it. */
export type Fresh = { key: string; g: number; all: boolean; recipe: PrepRecipe };
type Meal = { items: Item[]; steps: Step[]; names: Record<string, string> };
/** What is cooked for this meal and later ones in one pot. `whole` goes in, as measured for `own` and `later`: a little more or less than both when the cook said so. `from` is its first step, `at` the last one, after which it goes on the scale. */
export type Pot = { key: string; recipe: PrepRecipe; own: number; later: number; whole: number; from: number; at: number };
export type WithFresh<M> = { recipe: M & { /** How much of its pot this meal eats, by the key of the food. 1: all of it. */ share: Record<string, number> }; /** What is cooked along besides the pots. */ along: Along[]; pots: Pot[] };

/** What went into the pan, when it is clearly more than this meal eats: `g` in all, `own` for the plate before. `eat`: all of it is eaten now. */
export type Pan = { g: number; own: number; eat: boolean };
/** A little more is simply eaten. */
export const isMore = (g: number, own: number) => !isEnough(g - own, own);
/** Food that gets cooked in these steps and is weighed in grams before: what is too much of it can go into a box. Oil, milk or cheese cannot. */
export const canBox = (i: Item, steps: Step[]) => !!i.ingredient_id && i.unit === 'g' && (i.state === 'raw' || i.state === 'dry') && steps.some((s) => isCooking(s) && stepKeys(s.text).includes(i.key));

/** "Warm {squash} and {lentils}" without the lentils: "Warm {squash}". null: they do not stand in a plain list, so the words have to stay. */
export function leaveOut(text: string, gone: (key: string) => boolean): string | null {
  const out = text.replace(/\{\w+#?\}(?:(?:, and |, | and )\{\w+#?\})+/g, (list) => {
    const all = list.match(/\{\w+#?\}/g)!;
    const stay = all.filter((x) => !gone(x.replace(/\W/g, '')));
    return !stay.length || stay.length === all.length ? list : [stay.slice(0, -1).join(', '), stay.at(-1)].filter(Boolean).join(' and ');
  });
  return stepKeys(out).some(gone) ? null : out;
}

/** The key of an ingredient that goes into the pot of a food of the meal. */
export const inPot = (key: string, item: string) => `${key}__${item}`;
const isCooking = (s: Step) => s.phase === 'batch' || s.phase === 'cook_now';
const time = (steps: Step[]) => steps.reduce((n, s) => n + (s.timer_s ?? 0), 0);
const stepsOf = (r: PrepRecipe) => {
  const cooking = r.steps.filter(isCooking);
  return cooking.length ? cooking : r.steps.filter((s) => s.phase !== 'store' && s.phase !== 'reheat');
};

/**
 * Cooking comes first, what takes longest before the rest. Warming something that was just cooked is left out, also where it is warmed together with something else.
 * The steps of the meal itself stay in their order, unless all steps say what they are: then they stand in the order of their times. Ingredients of a pot have the amount that goes into it, also for later meals.
 * `sizes`: another size of a pot for later meals too, by the key of its food. `more`: the size of one that is only for this meal, when it holds more than it eats.
 */
export function withFresh<M extends Meal>(meal: M, fresh: Fresh[], along: Along[], sizes: Record<string, number> = {}, more: Record<string, number> = {}): WithFresh<M> {
  const cooked = fresh.filter((f) => f.g > 0 && f.recipe.component && stepsOf(f.recipe).length && meal.items.some((i) => i.key === f.key && i.amount > 0))
    .toSorted((a, b) => time(stepsOf(b.recipe)) - time(stepsOf(a.recipe)));
  const share: Record<string, number> = {};
  if (!cooked.length) return { recipe: { ...meal, steps: sorted(meal.steps).steps, share }, along, pots: [] };
  const names = { ...meal.names };
  const before: Step[] = [];
  const added: Item[] = [];
  const pots: Pot[] = [];
  const rest = along.filter((a) => !cooked.some((f) => f.recipe.id === a.component_id));
  for (const f of cooked) {
    const r = f.recipe;
    const later = along.find((a) => a.component_id === r.id)?.g ?? 0;
    // Without later meals, more than this one eats goes into a box. Less is just this meal eating less.
    const whole = later > 0 ? sizes[f.key] || f.g + later : Math.max(f.g, more[f.key] ?? 0);
    const size = servingsFor(r, whole);
    const from = before.length;
    for (const i of r.items) {
      const key = inPot(f.key, i.key);
      added.push({ ...i, key, amount: +scale(i.amount, r.base_servings, size).toFixed(4), note: noteFor(i.note, size / r.base_servings), group: r.title });
      names[key] = r.names[i.key] ?? i.key;
    }
    for (const s of stepsOf(r)) before.push({ ...s, phase: 'cook_now', title: s.work && s.title ? s.title : s.title ? `${r.title}: ${s.title}` : r.title, components: [], text: s.text.replace(/\{(\w+)(#?)\}/g, (_, key: string, mark: string) => `{${inPot(f.key, key)}${mark}}`), ...(s.work && { work: withPart(f.key, s.work) }) });
    if (f.all) share[f.key] = Math.min(1, f.g / whole);
    pots.push({ key: f.key, recipe: r, own: f.g, later, whole, from, at: before.length - 1 });
  }
  /** What the meal waits for, when it uses what comes out of this pot. */
  const ends = (p: Pot) => {
    const its = before.slice(p.from, p.at + 1).flatMap((s) => s.work ?? []);
    return its.filter((w) => !its.some((x) => x.after.includes(w.key))).map((w) => w.key);
  };
  const ready = new Set(cooked.filter((f) => f.all).map((f) => f.key));
  const gone = new Map<string, string[]>();
  const left = meal.steps.map((s) => {
    const keys = stepKeys(s.text);
    if (s.phase !== 'reheat' || !keys.some((k) => ready.has(k)) || keys.every((k) => ready.has(k))) return s;
    const text = leaveOut(s.text, (k) => ready.has(k));
    if (text === null) return s;
    const ids = cooked.filter((f) => keys.includes(f.key)).map((f) => f.recipe.id);
    return { ...s, text, title: s.title && stepKeys(text).map((k) => meal.names[k] ?? k).join(', '), components: s.components.filter((id) => !ids.includes(id)) };
  }).filter((s) => {
    const keys = stepKeys(s.text);
    if (s.phase !== 'reheat' || !keys.length || !keys.every((k) => ready.has(k))) return true;
    if (s.work) gone.set(s.work.key, [...s.work.after, ...pots.filter((p) => keys.includes(p.key)).flatMap(ends)]);
    return false;
  });
  const steps = left.map((s): Step => (s.work ? { ...s, work: { ...s.work, after: [...new Set([...s.work.after.flatMap((k) => gone.get(k) ?? [k]), ...pots.filter((p) => stepKeys(s.text).includes(p.key)).flatMap(ends)])] } } : s));
  // A meal without steps of its own: at the end everything comes together.
  const serve: Step[] = meal.steps.length ? [] : [{ phase: 'finish', title: 'Serve', text: `Put together: ${meal.items.filter((i) => i.amount > 0).map((i) => `{${i.key}}`).join(', ')}.`, timer_s: null, components: [], work: { key: 'serve', kind: 'hands', min: 2, estimate: true, after: [], place: '', hint: '', cues: [], evening: false } }];
  const all = sorted([...before, ...steps, ...serve]);
  const placed = pots.map((p) => {
    const at = all.from.flatMap((was, now) => (was >= p.from && was <= p.at ? [now] : []));
    return { ...p, from: Math.min(...at), at: Math.max(...at) };
  });
  return { recipe: { ...meal, names, items: [...added, ...meal.items], steps: all.steps, share }, along: rest, pots: placed };
}

const PARTS: [number, string][] = [[0.1, 'a tenth'], [0.2, 'a fifth'], [0.25, 'a quarter'], [1 / 3, 'a third'], [0.5, 'half'], [2 / 3, 'two thirds'], [0.75, 'three quarters']];
/** "a bit more than a quarter": the plate, when nobody weighed the pot. Never a guessed weight. */
export function shareText(x: number): string {
  if (x > 0.97) return 'all';
  const [part, name] = PARTS.reduce((a, b) => (Math.abs(b[0] - x) < Math.abs(a[0] - x) ? b : a));
  return Math.abs(part - x) <= 0.02 ? name : x < 0.08 ? 'less than a tenth' : `a bit ${x > part ? 'more' : 'less'} than ${name}`;
}

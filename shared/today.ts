// Today: which meal is next, and what to do for each part of it. Only calculated, nothing is stored.
import { formatAmount } from './amounts.ts';
import { usualTime } from './plan.ts';
import { placeholderKeys, type Item, type Place, type Step } from './schema.ts';
import type { Lack } from './stock.ts';

/** Where a food of a meal comes from. */
export type Source = {
  /** null when nothing usable is there. For a component only a box counts. */
  place: Place | null;
  use_by: string | null;
  /** For a component: its tip for reheating, and how long cooking it takes without a box. */
  reheat: string;
  cook_min: number | null;
};
export type Part = {
  key: string;
  what: 'cook' | 'reheat' | 'take_out' | 'finish';
  items: Item[];
  /** About how long, from the timers. null when unknown. */
  min: number | null;
  /** A component without a box: this is what to cook. */
  component_id: string | null;
};
type Food = { recipe_id: string | null; recipe: { items: Item[]; steps: Step[] } };

const minutes = (steps: Step[]) => {
  const s = steps.reduce((n, x) => n + (x.timer_s ?? 0), 0);
  return s ? Math.ceil(s / 60) : null;
};

/**
 * What takes longest comes first, serving last. Everything cooked from the recipe stays one part, because its steps build on each other.
 * Empty when there is nothing to tell apart: a coffee, a smoothie, eating out.
 */
export function partsOf({ recipe_id, recipe }: Food, sources: Record<string, Source>): Part[] {
  const items = recipe.items.filter((i) => i.amount > 0);
  if (!items.length || (!recipe_id && !items.some((i) => i.component_id))) return [];
  const uses = recipe.steps.map((s) => ({ step: s, keys: placeholderKeys(s.text) }));
  const at = (i: Item) => uses.find((u) => u.keys.includes(i.key))?.step;
  const parts: Part[] = [];
  const add = (key: string, what: Part['what'], item: Item, min: number | null = null, component_id: string | null = null) => {
    const part = parts.find((p) => p.key === key);
    if (part) part.items.push(item);
    else parts.push({ key, what, items: [item], min, component_id });
  };
  const cooked = (s: Step | undefined) => s?.phase === 'cook_now' || s?.phase === 'batch';
  // A step only counts if something in it is still part of this meal.
  const pan = minutes(uses.filter((u) => cooked(u.step) && (!u.keys.length || u.keys.some((k) => items.some((i) => i.key === k)))).map((u) => u.step));
  for (const item of items) {
    const step = at(item);
    const from = sources[item.key];
    if (item.component_id && !from?.place) add(`c/${item.key}`, 'cook', item, from?.cook_min ?? null, item.component_id);
    else if (step?.phase === 'reheat') add(`r/${recipe.steps.indexOf(step)}`, 'reheat', item, minutes([step]));
    else if (item.component_id) add(`t/${item.key}`, 'take_out', item);
    else if (cooked(step)) add('cook', 'cook', item, pan);
    else add('finish', 'finish', item);
  }
  const rank = (p: Part) => (p.what === 'finish' ? 1 : 0);
  return parts.sort((a, b) => rank(a) - rank(b) || (b.min ?? -1) - (a.min ?? -1));
}

/** Cook first, serving last. "Thaw" is for a box that is still frozen. */
export const WORDS = ['Cook', 'Warm', 'Thaw', 'Add'] as const;
export function wordOf(part: Part, item: Item, source?: Source): (typeof WORDS)[number] {
  if (part.what === 'cook') return 'Cook';
  if (item.component_id && source?.place === 'freezer') return 'Thaw';
  return part.what === 'reheat' || (part.what === 'take_out' && source?.reheat) ? 'Warm' : 'Add';
}
export type How = 'cook' | 'warm' | 'nothing';
export function howOf(parts: Part[], sources: Record<string, Source>): How {
  const words = parts.flatMap((p) => p.items.map((i) => wordOf(p, i, sources[i.key])));
  return words.includes('Cook') ? 'cook' : words.some((w) => w !== 'Add') ? 'warm' : 'nothing';
}
/** In a few words. `takes`: worked out from steps that run side by side. Without it only a time from the plan counts: times of steps are never just added up. */
export const howText = (how: How, start_min: number | null = null, takes?: number) => (how === 'nothing' ? 'nothing to cook' : takes || start_min ? `${takes || start_min} min` : how === 'warm' ? 'only to warm' : 'to cook');
/** When to begin, so that it is ready at its time: "18:46". null: no time in the plan, or not known how long it takes. */
export function startAt(time: string | null | undefined, takes: number | null | undefined): string | null {
  if (!time || !takes) return null;
  const at = (min(time) - takes + 24 * 60) % (24 * 60);
  return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, '0')}`;
}
/** "3 eaten, 1 skipped": what is folded away. */
export function doneText(states: string[]): string {
  return (['eaten', 'done', 'skipped', 'dropped'] as const).flatMap((s) => { const n = states.filter((x) => x === s).length; return n ? [`${n} ${s === 'dropped' ? 'not needed' : s}`] : []; }).join(', ');
}

/** What is missing at home and comes with no shopping trip in time, in words. `own`: the name already stands next to it. Food that is only unknown is not named here. */
export const missingText = (lacks: Lack[] = [], own = ''): string[] => lacks.flatMap((l) => {
  if (l.state !== 'missing' || l.trip) return [];
  const what = l.amount ? `${l.about ? 'about ' : ''}${formatAmount(l.amount.amount, l.amount.unit)} missing` : 'none left';
  return [l.name === own ? what : `${l.name}: ${what}`];
});
/** What a shopping trip brings in time: "200 g to buy on Fri 2 Jan". */
export const toBuyText = (lacks: Lack[] = [], own: string, day: (date: string) => string): string[] => lacks.flatMap((l) => {
  if (l.state !== 'missing' || !l.trip) return [];
  const what = `${l.amount ? `${l.about ? 'about ' : ''}${formatAmount(l.amount.amount, l.amount.unit)} ` : ''}to buy ${day(l.trip)}`;
  return [l.name === own ? what : `${l.name}: ${what}`];
});
/** Names of the food of a meal that was never entered or cannot be counted. */
export const unknownFood = (lacks: Record<string, Lack[]> = {}): string[] =>
  [...new Set(Object.values(lacks).flat().filter((l) => l.state === 'unknown').map((l) => l.name))];

const swiss = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** The time in Switzerland, such as "18:30". */
export const clockNow = (now = new Date()) => swiss.format(now);

/** A meal still open this long after its time was probably eaten and only not ticked. */
const LATE_MIN = 180;
const min = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

/** The first meal of the day that is not confirmed and not long past. `meals` in the order of the day. */
export function nextMeal<M extends { role: string; eaten: object | null; time: { time: string } | null }>(meals: M[], now = clockNow()): M | undefined {
  return meals.find((m) => {
    const at = m.time?.time ?? usualTime(m.role);
    return !m.eaten && (!at || min(now) - min(at) <= LATE_MIN);
  });
}

const MAIN = [/breakfast/i, /brunch/i, /lunch/i, /dinner/i];
const placeOf = (role: string) => MAIN.findIndex((r) => r.test(role));
/** What each meal is called in its new order: breakfast, lunch and dinner change hands, so lunch stays before dinner. Everything else keeps its name, and so does what is eaten. */
export function rolesInOrder(meals: { role: string; eaten: unknown }[]): string[] {
  const roles = meals.filter((m) => !m.eaten && placeOf(m.role) >= 0).map((m) => m.role).sort((a, b) => placeOf(a) - placeOf(b));
  return meals.map((m) => (!m.eaten && placeOf(m.role) >= 0 ? roles.shift()! : m.role));
}

/** How far a day is, for a bar: all in percent of its length. The target zone always fits, and so does more than that. */
export function barOf(value: number, min: number | null, max: number | null): { value: number; from: number; to: number } | null {
  const top = Math.max(max ?? 0, min ?? 0);
  if (!top) return null;
  const full = Math.max(top * 1.1, value);
  const part = (n: number) => Math.round((n / full) * 1000) / 10;
  return { value: part(value), from: part(min ?? 0), to: max === null ? 100 : part(max) };
}

/** Today's list leaves some rows out. Where in the whole day a row lands that was dropped at `to` among the rows shown. */
export function placeInDay(all: string[], shown: string[], from: number, to: number): { from: number; to: number } {
  const id = shown[from]!;
  const others = shown.filter((x) => x !== id);
  const rest = all.filter((x) => x !== id);
  const at = to > 0 ? rest.indexOf(others[to - 1]!) + 1 : others.length ? rest.indexOf(others[0]!) : all.indexOf(id);
  return { from: all.indexOf(id), to: at };
}

type Changed = { before: { role: string; recipe: { title: string } } | null; after: { role: string; recipe: { title: string } } | null };
/** A suggestion in one line. `other`: everything but meals. */
export function inShort(meals: Changed[], other: string[]): string {
  if (meals.length !== 1 || other.length) return meals.length + other.length > 1 ? `Claude suggests ${meals.length + other.length} changes` : 'Claude suggests a change';
  const { before, after } = meals[0]!;
  if (!after) return `Leave out ${before!.recipe.title}?`;
  const title = after.recipe.title;
  const role = after.role === title ? '' : ` for ${after.role.toLowerCase()}`;
  if (!before) return `${title}${role}?`;
  return before.recipe.title === title ? `Change ${title}?` : `${title}${role} instead?`;
}

type Used = { ingredient_id: string | null; component_id: string | null; amount: number };
type Planned = { recipe: { items: Used[] } } | null;
/** Whether an open suggestion would use more of a food while it still keeps. Then the suggestion is the question about it. */
export function asksAbout(changes: { current: boolean; meals: { date: string; before: Planned; after: Planned }[] }[], food: { item: Pick<Used, 'ingredient_id' | 'component_id'>; use_by: string }): boolean {
  const used = (m: Planned) => (m?.recipe.items ?? []).filter((i) => i.ingredient_id === food.item.ingredient_id && i.component_id === food.item.component_id).reduce((n, i) => n + i.amount, 0);
  return changes.some((c) => c.current && c.meals.some((m) => m.date <= food.use_by && used(m.after) > used(m.before)));
}

/** Dishes that are there on each day with meals, such as the same breakfast all week. The week names them once. */
export function everyDay(days: string[][]): string[] {
  const planned = days.filter((d) => d.length);
  return planned.length < 3 ? [] : [...new Set(planned[0])].filter((t) => planned.every((d) => d.includes(t)));
}

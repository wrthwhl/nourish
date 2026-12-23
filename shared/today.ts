// Today: which meal is next, and what to do for each part of it. Only calculated, nothing is stored.
import { usualTime } from './plan.ts';
import { placeholderKeys, type Eaten, type Item, type Place, type Step } from './schema.ts';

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

const swiss = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** The time in Switzerland, such as "18:30". */
export const clockNow = (now = new Date()) => swiss.format(now);

/** A meal still open this long after its time was probably eaten and only not ticked. */
const LATE_MIN = 180;
const min = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3);

/** The first meal of the day that is not confirmed and not long past. `meals` in the order of the day. */
export function nextMeal<M extends { role: string; eaten: Eaten | null; time: { time: string } | null }>(meals: M[], now = clockNow()): M | undefined {
  return meals.find((m) => {
    const at = m.time?.time ?? usualTime(m.role);
    return !m.eaten && (!at || min(now) - min(at) <= LATE_MIN);
  });
}

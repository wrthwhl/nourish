// For choosing a dish: what each one brings, and whether its food is at home and not meant for another meal.
import { toGrams } from './amounts.ts';
import { measure, type Lookup, type Macros } from './macros.ts';
import type { Recipe, Unit } from './schema.ts';
import type { Food } from './stock.ts';

/** `missing`: not enough of it is free. `unsure`: nobody knows, it was never counted or cannot be added up. */
export type Dish = { id: string; title: string; foods: string[]; macros: Macros; missing: string[]; unsure: string[] };

const good = (l: Food['lots'][number], date: string) => !l.reserve && (!l.use_by || l.best_before || l.use_by >= date);

/** Whether that much more of a food is there on that day, in the unit it is counted in. */
export const hasSpare = (food: Food | undefined, more: number, unit: Unit, date: string): boolean => {
  const lots = (food?.lots ?? []).filter((l) => good(l, date));
  return lots.some((l) => l.level === 'have') || lots.reduce((n, l) => n + (l.unit === unit ? l.spare ?? 0 : 0), 0) >= more;
};

/** What one serving needs and no pack has to spare on that day. Cooked food that no box has can also be cooked. */
export function lacking(recipe: Recipe, foods: Map<string, Food>, look: Lookup, date: string): Pick<Dish, 'missing' | 'unsure'> {
  const missing = new Set<string>();
  const unsure = new Set<string>();
  /** The same food can be in a dish twice. */
  const used = new Map<string, number>();
  /** Takes what is there and returns the part that is not, from 0 to 1. null: nobody knows. */
  const take = (key: string, need: number, unit: Unit, per: Parameters<typeof toGrams>[2]): number | null => {
    const food = foods.get(key);
    if (!food) return null;
    const lots = food.lots.filter((l) => good(l, date));
    if (lots.some((l) => l.level === 'have' || l.level === 'low')) return 0;
    const whole = (n: number, u: Unit) => (lots.every((l) => l.level || l.unit === unit) ? n : toGrams(n, u, per));
    const want = whole(need, unit);
    const there = lots.filter((l) => !l.level).map((l) => whole(l.spare ?? 0, l.unit!));
    if (want === null || there.some((n) => n === null)) return null;
    const before = used.get(key) ?? 0;
    used.set(key, before + want);
    const left = Math.max(0, there.reduce<number>((n, x) => n + x!, 0) - before);
    return want > 0 ? Math.max(0, 1 - left / want) : 0;
  };
  const add = (r: Recipe, factor: number, path: string[]) => {
    for (const i of r.items) {
      if (!i.amount) continue;
      if (i.component_id) {
        const own = look.recipe(i.component_id) as Recipe | undefined;
        const size = own && measure(own);
        if (!own || !size || path.includes(own.id)) { unsure.add(own?.title ?? i.component_id); continue; }
        // Cooked weight says nothing about a box without a scale.
        const short = i.state === 'cooked' ? null : take(`c/${own.id}`, i.amount * factor, i.unit, { g_per_pc: null, g_per_tsp: null }) ?? 1;
        if (short === null) unsure.add(own.title);
        else if (short > 0.02) add(own, (i.amount * factor * short) / size.size, [...path, own.id]);
        continue;
      }
      const food = look.ingredient(i.ingredient_id!);
      if (!food) continue;
      const short = take(`i/${food.id}`, i.amount * factor, i.unit, food);
      if (short === null) unsure.add(food.name);
      else if (short > 0.02) missing.add(food.name);
    }
  };
  add(recipe, 1 / recipe.base_servings, [recipe.id]);
  return { missing: [...missing], unsure: [...unsure].filter((n) => !missing.has(n)) };
}

/** What is at home first, then what lacks least. Otherwise by name, as it came. */
export const homeFirst = (list: Dish[]): Dish[] => list.toSorted((a, b) => a.missing.length - b.missing.length);

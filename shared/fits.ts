// Food without a meal: where it could go instead of something similar, so that the day stays as it was. Only sums, taste is up to Marco.
import { formatFood } from './amounts.ts';
import { itemMacros, type Lookup, type Totals } from './macros.ts';
import { checkDay, dayMacros, isAdded, mealMacros, mealRecipe, type Check } from './plan.ts';
import type { Eaten, Ingredient, Item, Meal, PlanChangeInput, Recipe, Target } from './schema.ts';
import type { Unplanned } from './stock.ts';

/** One way to use the food. `change` also works as the way back: see `back`. */
export type Fit = { meal_id: string; title: string; date: string; /** "135 g Cooked lentils instead of 60 g Basmati rice" */ text: string; /** What of it then still has no meal, in words. */ left: string | null; change: PlanChangeInput; back: PlanChangeInput };
export type FitDay = { date: string; target: Target | null; meals: Meal[]; eaten: Map<string, Eaten> };

/** A food that gives less than this is not what a meal is about, so nothing replaces it. */
const MATTERS = 60; // kcal
/** Less than this part of a food is not worth keeping in the meal. */
const CRUMB = 0.2;

const mainOf = ({ protein_g, fat_g, carbs_g }: Totals) => { const list = [protein_g * 4, fat_g * 9, carbs_g * 4]; return list.indexOf(Math.max(...list)); };
/** How far a day is from its targets. As in problems.ts, more protein does no harm while the calories have room for it. */
const off = (checks: Check[]) => checks.filter((c) => !(c.nutrient === 'protein_g' && c.state === 'over' && checks.some((k) => k.nutrient === 'kcal' && k.state !== 'over'))).reduce((n, c) => n + (c.state === 'over' ? c.value - c.max! : c.state === 'under' ? c.min! - c.value : 0), 0);

/**
 * The best places first. Only for food that can be cooked ahead, such as rice, lentils or chicken: one of them can stand in for another of the same
 * kind (section of the shop, and apart from meat and fish mostly the same nutrient). Whether blueberries go with broccoli is a matter of taste,
 * so for everything else the app suggests nothing and Claude can be asked.
 * As much goes in as gives the same kcal. A day that met its targets still does, and no other day gets further away from them.
 */
export function fits(u: Unplanned, days: FitDay[], look: Lookup, recipes: Iterable<Recipe>, inCooked: (g: number) => number): Fit[] {
  const mains = new Set([...recipes].flatMap((r) => (r.component ? r.items.filter((i) => i.key === r.component!.main_item).map((i) => i.ingredient_id) : [])));
  const stands = (i: Ingredient) => i.section === 'meat_fish' || mains.has(i.id);
  const foodOf = (i: Pick<Item, 'ingredient_id' | 'component_id'>) => {
    const r = i.component_id ? look.recipe(i.component_id) : undefined;
    return look.ingredient((r ? r.items.find((x) => x.key === r.component?.main_item)?.ingredient_id : i.ingredient_id) ?? '');
  };
  // A dish in portions is a meal of its own: nothing in another meal is like it.
  if (u.item.unit === 'pc' && u.item.component_id) return [];
  const gives = (item: Pick<Item, 'ingredient_id' | 'component_id' | 'amount' | 'unit' | 'state'>) => itemMacros({ key: 'x', group: '', note: '', ...item }, look, []);
  const mine = gives(u.item);
  const own = foodOf(u.item);
  if (!own || !stands(own) || mine.gaps.some((g) => g.nutrients.includes('kcal')) || mine.totals.kcal <= 0) return [];
  const per = mine.totals.kcal / u.item.amount;
  const found: (Fit & { score: number; used: number })[] = [];
  for (const d of days) {
    const all = d.meals.filter((m) => d.eaten.get(m.id)?.status !== 'skipped');
    const sums = new Map(all.map((m) => [m.id, mealMacros(m, look, d.eaten.get(m.id)?.foods)]));
    const before = checkDay(dayMacros([...sums.values()]), d.target);
    for (const m of all) {
      if (d.eaten.has(m.id) || m.estimate || m.steps) continue;
      const { recipe } = mealRecipe(m, m.recipe_id ? look.recipe(m.recipe_id) : undefined);
      // There already: more of it is not a change that helps.
      if (recipe.items.some((i) => i.amount > 0 && (u.item.component_id ? i.component_id === u.item.component_id : i.ingredient_id === u.item.ingredient_id))) continue;
      for (const i of recipe.items) {
        const other = foodOf(i);
        if (!i.amount || !other || other.id === own.id || !stands(other) || (i.component_id && i.unit === 'pc')) continue;
        if (own.section && other.section && own.section !== other.section) continue;
        const theirs = gives(i);
        if (theirs.totals.kcal < MATTERS || theirs.gaps.some((g) => g.nutrients.includes('kcal'))) continue;
        if (!(own.section === 'meat_fish' && other.section === 'meat_fish') && mainOf(theirs.totals) !== mainOf(mine.totals)) continue;
        const step = u.item.unit === 'pc' ? 0.5 : 1;
        const amount = Math.min(u.item.amount, Math.round(theirs.totals.kcal / per / step) * step);
        const keeps = 1 - (amount * per) / theirs.totals.kcal;
        if (amount <= 0 || keeps > 1 - CRUMB) continue;
        const rest = keeps < CRUMB ? 0 : i.unit === 'pc' ? Math.round(i.amount * keeps * 2) / 2 : Math.round(i.amount * keeps);
        const plain = i.key.replace(/^added_/, '');
        let key = (u.item.component_id ?? u.item.ingredient_id)!.replace(/\W/g, '_');
        while ([...m.items, ...recipe.items].some((x) => x.key.replace(/^added_/, '') === key)) key += '_2';
        const kept = isAdded(i.key) ? m.items.flatMap((x) => (x.key !== plain ? [x] : rest ? [{ ...x, amount: rest }] : [])) : m.items;
        const changes = isAdded(i.key) ? m.changes : [...m.changes.filter((c) => c.key !== i.key), { key: i.key, amount: rest }];
        const items = [...kept, { ...u.item, amount, key, note: '' }];
        const after = checkDay(dayMacros(all.map((x) => (x === m ? mealMacros({ ...m, items, changes }, look) : sums.get(x.id)!))), d.target);
        if (off(after) > off(before)) continue;
        const show = (n: number) => (u.cooked ? formatFood(inCooked(n), 'g', false) : formatFood(n, u.item.unit, !!u.item.component_id));
        const less = i.amount - rest;
        const left = u.item.amount - amount;
        const name = i.component_id ? look.recipe(i.component_id)!.title : other.name;
        found.push({
          meal_id: m.id, title: recipe.title, date: d.date, text: `${show(amount)} ${u.name} instead of ${formatFood(less, i.unit, !!i.component_id)} ${name}`, left: left > (u.item.unit === 'pc' ? 0.1 : 10) ? show(left) : null,
          change: { kind: 'meal', id: m.id, base_version: m.version, data: { items, changes } }, back: { kind: 'meal', id: m.id, base_version: m.version + 1, data: { items: m.items, changes: m.changes } },
          score: off(after), used: amount / u.item.amount,
        });
      }
    }
  }
  // One for each meal. What uses more comes first, then the day that fits better, then the earlier one.
  const best = found.sort((a, b) => Math.round((b.used - a.used) * 4) || a.score - b.score || a.date.localeCompare(b.date));
  return best.filter((f, n) => best.findIndex((x) => x.meal_id === f.meal_id) === n).map(({ score, used, ...f }) => f);
}

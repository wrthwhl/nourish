// Which foods stand for a dish in its small drawing. Worked out from the ids of its foods, nothing is stored.
import type { MealMacros } from './plan.ts';
import type { Item } from './schema.ts';

/** What can be drawn. What says most about a dish comes first, the rest often only garnishes it. */
const WORDS = [
  ['stew', /chili|chilli|stew|curry|soup|dal/],
  ['fish', /salmon|trout|tuna|cod|fish/],
  ['prawn', /prawns?|shrimps?/],
  ['meat', /chicken|turkey|beef|pork|steak|meat/],
  ['tofu', /tofu|tempeh/],
  ['egg', /eggs?/],
  ['pasta', /pasta|noodles?|spaghetti|penne/],
  ['squash', /squash|pumpkin|carrots?|sweet-potato(es)?/],
  ['chocolate', /chocolate|cocoa|cacao/],
  ['berry', /blueberr(y|ies)|berr(y|ies)/],
  ['banana', /bananas?/],
  ['avocado', /avocados?/],
  ['mushroom', /mushrooms?/],
  ['broccoli', /broccoli|cauliflower/],
  ['pepper', /bell-peppers?/],
  ['lentil', /lentils?|beans?|chickpeas?/],
  ['bread', /bread|toast|pumpernickel|bun/],
  ['rice', /rice|oats?|quinoa|couscous/],
  ['tomato', /tomato(es)?|passata/],
  ['leaf', /spinach|salad|lettuce|kale|rocket/],
  ['pea', /edamame|peas?/],
  ['cheese', /feta|cheese|halloumi/],
  ['cream', /quark|yoghurt|yogurt|skyr/],
  ['orange', /oranges?/],
  ['lime', /limes?|lemons?/],
] as const;
export type FoodKind = (typeof WORDS)[number][0];

/** Not a piece of food one would see, even if its name says so: "chicken stock", "orange juice". */
const HIDDEN = /(^|-)(powder|ground|dried|oil|juice|leaves|spices?|blend|sauce|stock|vinegar)(-|$)/;
const TESTS = WORDS.map(([kind, word]) => [kind, new RegExp(`(^|-)(${word.source})(-|$)`)] as const);

/** At most three foods: first those the title names, then the most telling ones. Empty when none of them can be drawn. */
export function foodsToDraw(title: string, ids: string[]): FoodKind[] {
  const seen = new Set<FoodKind>();
  for (const id of ids) {
    const kind = TESTS.find(([, test]) => test.test(id))?.[0];
    if (kind && (kind === 'chocolate' || kind === 'stew' || !HIDDEN.test(id))) seen.add(kind);
  }
  const words = title.toLowerCase().replace(/[^a-z]+/g, '-');
  const found = TESTS.filter(([kind]) => seen.has(kind));
  return [...found.filter(([, test]) => test.test(words)), ...found.filter(([, test]) => !test.test(words))].map(([kind]) => kind).slice(0, 3);
}
type Dish = { title: string; items: Pick<Item, 'ingredient_id' | 'component_id' | 'amount'>[] };
export const drawingOf = ({ title, items }: Dish) =>
  foodsToDraw(title, items.filter((i) => i.amount > 0).map((i) => (i.ingredient_id ?? i.component_id)!));

/** How full the bowl in the menu is, from 0 to 1: energy eaten so far, full when the target zone starts. null without a target. */
export function fullness(eaten: MealMacros, target: { kcal_min: number | null; kcal_max: number | null } | null): number | null {
  const full = target?.kcal_min ?? target?.kcal_max;
  return full ? Math.min(1, eaten.totals.kcal / full) : null;
}

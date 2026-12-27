// A made-up kitchen for the demo: five weeks around today, with recipes, cooked boxes, a shopping list and a suggestion by Claude.
// Nobody ate this. The food values are rounded, typical ones, only good enough to show the app.
import type { Store } from '../server/db.ts';
import type { Plan } from '../server/plan.ts';
import { addDays, today } from '../shared/plan.ts';
import { SECTIONS, type IngredientInput, type Item, type RecipeInput, type Section, type Step } from '../shared/schema.ts';

type Values = [kcal: number, protein: number, fat: number, carbs: number, fibre: number | null, sodium: number | null];
const food = (id: string, name: string, [kcal, protein_g, fat_g, carbs_g, fibre_g, sodium_mg]: Values, more: Partial<IngredientInput> = {}): Partial<IngredientInput> & { id: string } =>
  ({ id, name, kcal, protein_g, fat_g, carbs_g, fibre_g, sodium_mg, source: 'Demo: rounded, typical values', ...more });

const FOODS = [
  food('oats', 'Rolled oats', [370, 13, 7, 59, 10, 5], { pack_g: 500 }),
  food('milk', 'Milk', [65, 3.3, 3.5, 4.8, 0, 45], { pack_g: 1000, opened_days: 4 }),
  food('yoghurt', 'Plain yoghurt', [75, 5, 3.5, 5, 0, 55], { pack_g: 500 }),
  food('quark', 'Low-fat quark', [65, 11, 0.3, 4, 0, 40], { pack_g: 500 }),
  food('blueberries', 'Blueberries', [50, 0.7, 0.5, 10, 2.5, 1], { pack_g: 250 }),
  food('banana', 'Banana', [90, 1.1, 0.3, 20, 2, 1], { g_per_pc: 120 }),
  food('walnuts', 'Walnuts', [690, 16, 67, 7, 6, 2], { pack_g: 200 }),
  food('coffee', 'Coffee', [1, 0.1, 0, 0, 0, 2]),
  food('dark-chocolate', 'Dark chocolate', [590, 8, 45, 34, 11, 10], { pack_g: 100 }),
  food('egg', 'Egg', [140, 12, 10, 0.5, 0, 140], { g_per_pc: 55 }),
  food('bread', 'Wholegrain bread', [230, 9, 3, 39, 7, 450], { pack_g: 500 }),
  food('lentils', 'Beluga lentils', [330, 25, 2, 45, 17, 5], { values_state: 'dry', pack_g: 500, loss_notes: 'Gains water, about twice the dry weight' }),
  food('rice', 'Basmati rice', [350, 8, 1, 77, 1.5, 3], { values_state: 'dry', pack_g: 1000 }),
  food('black-beans', 'Black beans, tinned', [105, 7, 0.6, 15, 7, 200], { pack_g: 240 }),
  food('chicken', 'Chicken breast', [110, 24, 1.5, 0, 0, 60], { values_state: 'raw', pack_g: 400, loss_notes: 'Loses about a quarter of its weight' }),
  food('salmon', 'Salmon fillet', [210, 20, 14, 0, 0, 50], { values_state: 'raw', pack_g: 250 }),
  food('squash', 'Hokkaido squash', [40, 1.5, 0.2, 7, 2, 2], { values_state: 'raw' }),
  food('spinach', 'Baby spinach', [23, 2.8, 0.4, 1.2, 2.2, 70], { values_state: 'raw', pack_g: 125 }),
  food('bell-pepper', 'Bell pepper', [30, 1, 0.3, 5, 1.8, 3], { values_state: 'raw', g_per_pc: 160 }),
  food('broccoli', 'Broccoli', [34, 2.8, 0.4, 3, 2.8, 25], { values_state: 'raw', pack_g: 400 }),
  food('tomatoes', 'Chopped tomatoes', [24, 1.2, 0.2, 4, 1.2, 15], { pack_g: 400 }),
  food('avocado', 'Avocado', [170, 2, 16, 2, 6, 5], { values_state: 'raw', g_per_pc: 140 }),
  food('feta', 'Feta', [265, 15, 22, 1.5, 0, 1100], { pack_g: 200 }),
  food('olive-oil', 'Olive oil', [884, 0, 100, 0, 0, 0], { g_per_tsp: 4.5 }),
  food('lime', 'Lime', [30, 0.7, 0.2, 8, 2.8, 2], { g_per_pc: 60 }),
  food('protein-bar', 'Protein bar', [360, 33, 13, 28, 5, 250], { g_per_pc: 55 }),
  // No values on purpose: the app names it instead of counting it as zero.
  { id: 'chili-spices', name: 'Chili spice mix' },
];

const SHOP: Partial<Record<Section, string[]>> = {
  dry: ['oats', 'walnuts', 'coffee', 'dark-chocolate', 'lentils', 'rice', 'black-beans', 'tomatoes', 'olive-oil', 'protein-bar', 'chili-spices'],
  dairy: ['milk', 'yoghurt', 'quark', 'egg', 'feta'],
  fruit_veg: ['blueberries', 'banana', 'squash', 'spinach', 'bell-pepper', 'broccoli', 'avocado', 'lime'],
  bread: ['bread'],
  meat_fish: ['chicken', 'salmon'],
};
const sectionOf = (id: string) => SECTIONS.find((s) => SHOP[s]?.includes(id)) ?? null;

const item = (key: string, id: string, amount: number, more: Partial<Item> = {}) => ({ key, ingredient_id: id, amount, unit: 'g' as const, ...more });
const cooked = (key: string, component_id: string, amount: number, more: Partial<Item> = {}) => ({ key, component_id, amount, unit: 'g' as const, ...more });
const step = (phase: Step['phase'], title: string, text: string, minutes?: number, components: string[] = []) => ({ phase, title, text, components, timer_s: minutes ? minutes * 60 : null });
const component = (basis: 'dry' | 'raw', main_item: string, fridge_days: number, more = {}) => ({ basis, main_item, fridge_days, freezer: true, thaw: 'Overnight in the fridge', reheat: 'In the pan with a splash of water', ...more });

const RECIPES: (Partial<RecipeInput> & { id: string })[] = [
  {
    id: 'cooked-lentils', title: 'Cooked lentils', concept: 'One pot for several meals.', base_servings: 4, component: component('dry', 'l', 4),
    items: [item('l', 'lentils', 240, { state: 'dry' })],
    steps: [step('batch', 'Simmer', 'Boil {l} in salted water until soft. Drain.', 22), step('store', 'Weigh and box', 'Weigh the cooked lentils, let them cool and put them in the fridge.')],
  },
  {
    id: 'seared-chicken', title: 'Seared chicken', base_servings: 3, component: component('raw', 'c', 4),
    items: [item('c', 'chicken', 400, { state: 'raw' }), item('o', 'olive-oil', 1, { unit: 'tsp' })],
    steps: [step('batch', 'Sear', 'Heat {o} and sear {c} on both sides until cooked through.', 12), step('store', 'Weigh and box', 'Weigh the chicken, let it cool and put it in the fridge.')],
  },
  {
    id: 'roasted-squash', title: 'Roasted squash', base_servings: 3, component: component('raw', 'q', 4, { freezer: false }),
    items: [item('q', 'squash', 750, { state: 'raw' })],
    steps: [step('batch', 'Roast', 'Cut {q} into cubes and roast at 200 °C until lightly browned.', 35), step('store', 'Weigh and box', 'Weigh the squash, let it cool and put it in the fridge.')],
  },
  {
    id: 'black-bean-chili', title: 'Black bean chili', concept: 'One pot, measured in portions.', base_servings: 3, component: component('raw', 'c', 3, { dish: true, reheat: 'In a pot until steaming hot' }),
    items: [item('c', 'chicken', 400, { state: 'raw' }), item('b', 'black-beans', 240), item('t', 'tomatoes', 400), item('p', 'bell-pepper', 300, { state: 'raw' }), item('s', 'chili-spices', 2, { unit: 'tsp' })],
    steps: [step('batch', 'Brown', 'Dice {c} and brown it in a dry pot.', 8), step('batch', 'Simmer', 'Add {p}, {b}, {t} and {s}. Simmer with the lid on.', 30), step('store', 'Weigh and box', 'Weigh the whole pot and fill the boxes.')],
  },
  {
    id: 'overnight-oats', title: 'Overnight oats with blueberries', concept: 'Ready when you wake up.',
    items: [item('o', 'oats', 60), item('m', 'milk', 150), item('q', 'quark', 150), item('b', 'blueberries', 80), item('w', 'walnuts', 15)],
    steps: [step('store', 'Mix', 'Stir {o}, {m} and {q} together and leave them in the fridge overnight.'), step('finish', 'Serve', 'Top with {b} and {w}.')],
  },
  {
    id: 'eggs-on-toast', title: 'Eggs and avocado on toast',
    items: [item('e', 'egg', 2, { unit: 'pc' }), item('b', 'bread', 80), item('a', 'avocado', 70, { state: 'raw' }), item('s', 'spinach', 40, { state: 'raw' })],
    steps: [step('cook_now', 'Eggs', 'Boil {e} until the yolk is just soft.', 7), step('finish', 'Plate', 'Toast {b}, mash {a} on top, then add {s} and the eggs.')],
  },
  {
    id: 'lentil-feta-bowl', title: 'Lentil bowl with feta', concept: 'A box from the fridge plus something fresh.', notes: 'The lime goes on at the end, never into the box.',
    items: [cooked('l', 'cooked-lentils', 70, { state: 'dry', group: 'Bowl' }), item('p', 'bell-pepper', 120, { state: 'raw', group: 'Bowl' }), item('s', 'spinach', 50, { state: 'raw', group: 'Finish' }), item('f', 'feta', 40, { group: 'Finish' }), item('li', 'lime', 0.5, { unit: 'pc', group: 'Finish' })],
    steps: [step('reheat', 'Warm', 'Warm {l} with a splash of water.', 3, ['cooked-lentils']), step('cook_now', 'Pepper', 'Dice {p} and brown it in a dry pan.', 4), step('finish', 'Finish', 'Fold in {s}, crumble {f} over it and squeeze {li} on top.')],
  },
  {
    id: 'chicken-rice-bowl', title: 'Chicken, rice and broccoli', concept: 'After training.',
    items: [cooked('c', 'seared-chicken', 180, { state: 'raw' }), item('r', 'rice', 80, { state: 'dry' }), item('b', 'broccoli', 200, { state: 'raw' }), item('o', 'olive-oil', 1, { unit: 'tsp' })],
    steps: [step('cook_now', 'Rice', 'Boil {r} until tender.', 12), step('cook_now', 'Broccoli', 'Steam {b}.', 6), step('reheat', 'Chicken', 'Warm {c} in the pan.', 4, ['seared-chicken']), step('finish', 'Plate', 'Plate everything and finish with {o}.')],
  },
  {
    id: 'salmon-squash', title: 'Salmon with roasted squash and lentils',
    items: [item('s', 'salmon', 125, { state: 'raw' }), cooked('q', 'roasted-squash', 250, { state: 'raw' }), cooked('l', 'cooked-lentils', 50, { state: 'dry' }), item('g', 'spinach', 50, { state: 'raw' })],
    steps: [step('cook_now', 'Salmon', 'Sear {s} skin side down, then turn it for the last minute.', 6), step('reheat', 'Squash and lentils', 'Warm {q} and {l} with a splash of water.', 4, ['roasted-squash', 'cooked-lentils']), step('finish', 'Plate', 'Fold {g} into the lentils and plate everything.')],
  },
  {
    id: 'chili-with-avocado', title: 'Chili with avocado and quark',
    items: [cooked('ch', 'black-bean-chili', 1, { unit: 'pc' }), item('r', 'rice', 60, { state: 'dry' }), item('a', 'avocado', 50, { state: 'raw' }), item('q', 'quark', 50)],
    steps: [step('cook_now', 'Rice', 'Boil {r} until tender.', 12), step('reheat', 'Chili', 'Warm {ch} in a pot until steaming hot.', 6, ['black-bean-chili']), step('finish', 'Serve', 'Top with {a} and {q}.')],
  },
];

const LUNCHES = ['lentil-feta-bowl', 'chicken-rice-bowl', 'lentil-feta-bowl', 'chili-with-avocado'];
const DINNERS = ['chicken-rice-bowl', 'salmon-squash', 'eggs-on-toast', 'salmon-squash'];

export function demo(store: Store, plan: Plan) {
  const T = today();
  const day = (n: number) => addDays(T, n);
  const at = (n: number, time: string) => `${day(n)}T${time}:00.000Z`;
  for (const f of FOODS) store.saveIngredient({ ...f, section: sectionOf(f.id) }, null);
  for (const r of RECIPES) store.saveRecipe(r, null);

  const from_date = day(-60);
  plan.change([
    { kind: 'target', id: `gym/${from_date}`, data: { kcal_min: 2000, kcal_max: 2300, protein_min: 120, protein_max: 150, fat_min: 55, fat_max: 80, carbs_min: 200, carbs_max: 260 } },
    { kind: 'target', id: `rest/${from_date}`, data: { kcal_min: 1750, kcal_max: 2050, protein_min: 110, protein_max: 140, fat_min: 55, fat_max: 80, carbs_min: 140, carbs_max: 200 } },
    { kind: 'rules', data: { text: 'Use what is open first.\nChicken and rice after training.\nFish twice a week.' } },
  ]);

  const FIRST = -28;
  const LAST = 6;
  const pick = <V>(list: V[], n: number) => list[(n - FIRST) % list.length]!;
  for (let n = FIRST; n <= LAST; n++) {
    const meal = (slot: string, position: number, data: object) => ({ kind: 'meal', id: `${day(n)}-${slot}`, data: { date: day(n), position, ...data } });
    const meals = [
      meal('breakfast', 1, { role: 'Breakfast', recipe_id: 'overnight-oats' }),
      meal('coffee', 2, { role: 'Coffee', title: 'Flat white', items: [item('c', 'coffee', 60), item('m', 'milk', 130)] }),
      meal('lunch', 3, { role: 'Lunch', recipe_id: pick(LUNCHES, n) }),
      meal('snack', 4, n % 3 ? { role: 'Snack', title: 'Yoghurt, banana and chocolate', items: [item('y', 'yoghurt', 200), item('b', 'banana', 1, { unit: 'pc' }), item('d', 'dark-chocolate', 20)] } : { role: 'Snack', title: 'Protein bar and banana', items: [item('p', 'protein-bar', 1, { unit: 'pc' }), item('b', 'banana', 1, { unit: 'pc' })] }),
      meal('dinner', 5, n % 13 === 4 ? { role: 'Dinner', title: 'Pizza with friends', estimate: { kcal: 900, protein_g: 35, fat_g: 35, carbs_g: 105 } } : { role: 'Dinner', recipe_id: pick(DINNERS, n) }),
    ];
    plan.change([{ kind: 'day', id: day(n), data: { type: n % 2 ? 'rest' : 'gym' } }, ...meals]);
    if (n < 0) plan.change(meals.map((m) => ({ kind: 'eaten', id: m.id, data: { status: 'eaten' } })));
  }

  // Counted two evenings ago, cooked the evening before.
  const lot = (ingredient_id: string, amount: number, place: string, more = {}) => ({ kind: 'stock', id: ingredient_id, data: { ingredient_id, amount, place, counted_at: at(-2, '20:00'), ...more } });
  const level = (ingredient_id: string, value: string) => ({ kind: 'stock', id: ingredient_id, data: { ingredient_id, level: value, place: 'cupboard' } });
  plan.change([
    lot('milk', 1600, 'fridge', { use_by: day(3) }), lot('quark', 1000, 'fridge', { use_by: day(5) }), lot('yoghurt', 700, 'fridge', { use_by: day(2), best_before: true }),
    lot('blueberries', 400, 'fridge', { use_by: day(2) }), lot('spinach', 200, 'fridge', { use_by: day(1) }), lot('feta', 200, 'fridge', { use_by: day(12) }),
    lot('bell-pepper', 480, 'fridge'), lot('broccoli', 400, 'fridge', { use_by: day(3) }), lot('egg', 8, 'fridge', { unit: 'pc', use_by: day(9) }),
    lot('salmon', 250, 'fridge', { use_by: day(1) }), lot('chicken', 1200, 'fridge', { use_by: day(1) }), lot('squash', 1600, 'cupboard'), lot('avocado', 2, 'cupboard', { unit: 'pc' }),
    lot('oats', 420, 'cupboard'), lot('rice', 900, 'cupboard'), lot('lentils', 650, 'cupboard'), lot('walnuts', 150, 'cupboard'), lot('bread', 300, 'cupboard', { rough: true }),
    lot('banana', 5, 'cupboard', { unit: 'pc' }), lot('dark-chocolate', 160, 'cupboard'), lot('protein-bar', 4, 'cupboard', { unit: 'pc' }), lot('coffee', 900, 'cupboard', { rough: true }),
    lot('black-beans', 480, 'cupboard'), lot('tomatoes', 800, 'cupboard'),
    level('olive-oil', 'low'), level('chili-spices', 'have'),
  ]);
  const box = (component_id: string, basis_g: number, cooked_g: number, boxes: object[] = []) => plan.weighed({ component_id, basis_g, cooked_g, cooked_at: at(-1, '21:30'), boxes });
  box('cooked-lentils', 190, 397);
  box('seared-chicken', 380, 288);
  box('roasted-squash', 520, 331);
  box('black-bean-chili', 3, 1240, [{ cooked_g: 827 }, { cooked_g: 413, place: 'freezer' }]);

  plan.change([
    { kind: 'task', id: 'demo-oats', data: { date: day(0), title: 'Mix the oats for tomorrow', time: '21:00' } },
    { kind: 'task', id: 'demo-shop', data: { date: day(1), title: 'Shop for the next days', about: 'shop', time: '17:00' } },
    { kind: 'task', id: 'demo-lentils', data: { date: day(3), title: 'Cook a new pot of lentils', recipe_id: 'cooked-lentils', time: '18:00' } },
    { kind: 'meal_time', id: `${day(0)}-dinner`, data: { time: '19:00', start_min: 25 } },
  ]);
  plan.propose([{ kind: 'meal', id: `${day(0)}-dinner`, base_version: 1, data: { recipe_id: 'chili-with-avocado' } }], 'The chili in the fridge has no meal yet and only keeps two more days', false);
}

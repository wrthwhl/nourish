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
  food('bread', 'Wholegrain bread', [230, 9, 3, 39, 7, 450], { pack_g: 500, g_per_pc: 40, sliced: true }),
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
type Work = NonNullable<Step['work']>;
/** A step that says what it is, so the app can put it in order. `min`: of the timer, or of work with the hands. */
const job = (phase: Step['phase'], title: string, text: string, key: string, kind: Work['kind'], min: number, more: Partial<Work> & { components?: string[] } = {}) => {
  const { components = [], ...work } = more;
  return { phase, title, text, components, timer_s: kind === 'hands' ? null : min * 60, work: { key, kind, min: kind === 'hands' ? min : null, estimate: false, after: [], place: '', hint: '', cues: [], evening: false, ...work } };
};
const component = (basis: 'dry' | 'raw', main_item: string, fridge_days: number, more = {}) => ({ basis, main_item, fridge_days, freezer: true, thaw: 'Overnight in the fridge', reheat: 'In the pan with a splash of water', ...more });

const RECIPES: (Partial<RecipeInput> & { id: string })[] = [
  {
    id: 'cooked-lentils', title: 'Cooked lentils', concept: 'One pot for several meals.', base_servings: 4, component: component('dry', 'l', 4),
    items: [item('l', 'lentils', 240, { state: 'dry' })],
    steps: [
      job('batch', 'Lentils', 'Simmer {l} in salted water', 'boil', 'free', 22, { place: 'pot', hint: 'Soft, but still whole' }),
      job('batch', 'Lentils', 'Drain the lentils', 'drain', 'hands', 1, { after: ['boil'] }),
      job('store', 'Weigh and box', 'Weigh and box the lentils', 'weigh', 'hands', 2, { hint: 'Into the fridge within the hour' }),
    ],
  },
  {
    id: 'seared-chicken', title: 'Seared chicken', base_servings: 3, component: component('raw', 'c', 4),
    items: [item('c', 'chicken', 400, { state: 'raw' }), item('o', 'olive-oil', 1, { unit: 'tsp' })],
    steps: [
      job('batch', 'Chicken', 'Pat {c} dry', 'dry', 'hands', 1),
      job('batch', 'Chicken', 'Heat {o} and sear the chicken on both sides', 'sear', 'stay', 12, { after: ['dry'], place: 'pan', hint: 'Done at 74 °C in the middle', cues: [{ left_s: 360, text: 'Turn the chicken' }] }),
      job('store', 'Weigh and box', 'Weigh and box the chicken', 'weigh', 'hands', 2, { hint: 'Into the fridge within the hour' }),
    ],
  },
  {
    id: 'roasted-squash', title: 'Roasted squash', base_servings: 3, component: component('raw', 'q', 4, { freezer: false }),
    items: [item('q', 'squash', 750, { state: 'raw' })],
    steps: [
      job('batch', 'Oven', 'Heat the oven to 200 °C', 'oven', 'free', 10, { place: 'oven' }),
      job('batch', 'Squash', 'Cut {q} into cubes', 'cut', 'hands', 5),
      job('batch', 'Squash', 'Roast the squash on a tray', 'roast', 'free', 35, { after: ['oven', 'cut'], place: 'oven', hint: 'Soft and lightly browned' }),
      job('store', 'Weigh and box', 'Weigh and box the squash', 'weigh', 'hands', 2),
    ],
  },
  {
    id: 'black-bean-chili', title: 'Black bean chili', concept: 'One pot, measured in portions.', base_servings: 3, component: component('raw', 'c', 3, { dish: true, reheat: 'In a pot until steaming hot' }),
    items: [item('c', 'chicken', 400, { state: 'raw' }), item('b', 'black-beans', 240), item('t', 'tomatoes', 400), item('p', 'bell-pepper', 300, { state: 'raw' }), item('s', 'chili-spices', 2, { unit: 'tsp' })],
    steps: [
      job('batch', 'Get ready', 'Dice {c} and {p}', 'cut', 'hands', 6),
      job('batch', 'Chicken', 'Brown the chicken in a dry pot', 'brown', 'stay', 8, { after: ['cut'], place: 'pot', hint: 'Until it has color' }),
      job('batch', 'Chili', 'Add the pepper, {b}, {t} and {s}, simmer', 'simmer', 'free', 30, { after: ['brown'], place: 'pot', hint: 'Lid on. Thick, not watery', cues: [{ left_s: 600, text: 'Stir, and add water if it sticks' }] }),
      job('store', 'Weigh and box', 'Weigh the whole pot and fill the boxes', 'weigh', 'hands', 3),
    ],
  },
  {
    id: 'overnight-oats', title: 'Overnight oats with blueberries', concept: 'Ready when you wake up.',
    items: [item('o', 'oats', 60), item('m', 'milk', 150), item('q', 'quark', 150), item('b', 'blueberries', 80), item('w', 'walnuts', 15)],
    steps: [
      job('store', 'Mix', 'Stir {o}, {m} and {q} together', 'mix', 'hands', 3, { evening: true, hint: 'Leave them in the fridge overnight' }),
      job('finish', 'Serve', '{b} and {w} on top', 'serve', 'hands', 1),
    ],
  },
  {
    id: 'eggs-on-toast', title: 'Eggs and avocado on toast',
    items: [item('e', 'egg', 2, { unit: 'pc' }), item('b', 'bread', 80, { note: '2 slices' }), item('a', 'avocado', 70, { state: 'raw' }), item('s', 'spinach', 40, { state: 'raw' })],
    steps: [
      job('cook_now', 'Eggs', 'Boil {e}', 'boil', 'free', 7, { place: 'pot', hint: 'The yolk is just soft' }),
      job('cook_now', 'Toast', 'Toast {b}', 'toast', 'hands', 2),
      job('cook_now', 'Avocado', 'Mash {a}', 'mash', 'hands', 1),
      job('finish', 'Plate', 'Avocado on the toast\n{s} and the eggs on top', 'plate', 'hands', 1),
    ],
  },
  {
    id: 'lentil-feta-bowl', title: 'Lentil bowl with feta', concept: 'A box from the fridge plus something fresh.', notes: 'The lime goes on at the end, never into the box.',
    items: [cooked('l', 'cooked-lentils', 70, { state: 'dry', group: 'Bowl' }), item('p', 'bell-pepper', 120, { state: 'raw', group: 'Bowl' }), item('s', 'spinach', 50, { state: 'raw', group: 'Finish' }), item('f', 'feta', 40, { group: 'Finish' }), item('li', 'lime', 0.5, { unit: 'pc', group: 'Finish' })],
    steps: [
      job('reheat', 'Lentils', 'Warm {l} with a splash of water', 'warm', 'free', 3, { place: 'pot', hint: 'Until steaming hot', components: ['cooked-lentils'] }),
      job('cook_now', 'Pepper', 'Dice {p}', 'dice', 'hands', 2),
      job('cook_now', 'Pepper', 'Brown the pepper in a dry pan', 'brown', 'stay', 4, { after: ['dice'], place: 'pan', hint: 'Until it has color' }),
      job('finish', 'Plate', 'Lentils and pepper\nFold in {s}\n{f} and {li} on top', 'plate', 'hands', 2),
    ],
  },
  {
    id: 'chicken-rice-bowl', title: 'Chicken, rice and broccoli', concept: 'After training.',
    items: [cooked('c', 'seared-chicken', 180, { state: 'raw' }), item('r', 'rice', 80, { state: 'dry', range: { least: 50, most: 200 } }), item('b', 'broccoli', 200, { state: 'raw' }), item('o', 'olive-oil', 1, { unit: 'tsp' })],
    steps: [
      job('cook_now', 'Rice', 'Boil {r}', 'rice', 'free', 12, { place: 'pot', hint: 'Tender, water gone' }),
      job('cook_now', 'Broccoli', 'Cut {b}', 'cut', 'hands', 2),
      job('cook_now', 'Broccoli', 'Steam the broccoli', 'steam', 'free', 6, { after: ['cut'], place: 'pot 2', hint: 'A knife goes in easily' }),
      job('reheat', 'Chicken', 'Warm {c}', 'warm', 'stay', 4, { place: 'pan', hint: 'Until steaming hot', components: ['seared-chicken'] }),
      job('finish', 'Plate', 'Rice, broccoli and chicken\n{o} on top', 'plate', 'hands', 1),
    ],
  },
  {
    id: 'salmon-squash', title: 'Salmon with roasted squash and lentils',
    items: [item('s', 'salmon', 125, { state: 'raw' }), cooked('q', 'roasted-squash', 250, { state: 'raw' }), cooked('l', 'cooked-lentils', 50, { state: 'dry' }), item('g', 'spinach', 50, { state: 'raw' })],
    steps: [
      job('cook_now', 'Salmon', 'Pat {s} dry', 'dry', 'hands', 1),
      job('cook_now', 'Salmon', 'Sear the salmon, skin side down', 'sear', 'stay', 6, { after: ['dry'], place: 'pan', hint: 'Done at 52 °C in the middle', cues: [{ left_s: 60, text: 'Turn the salmon' }] }),
      job('reheat', 'Squash and lentils', 'Warm {q} and {l} with a splash of water', 'warm', 'free', 4, { place: 'pot', hint: 'Until steaming hot', components: ['roasted-squash', 'cooked-lentils'] }),
      job('finish', 'Plate', 'Lentils with {g} folded in\nSquash and salmon', 'plate', 'hands', 2),
    ],
  },
  {
    id: 'chili-with-avocado', title: 'Chili with avocado and quark',
    items: [cooked('ch', 'black-bean-chili', 1, { unit: 'pc' }), item('r', 'rice', 60, { state: 'dry', range: { least: 50, most: 200 } }), item('a', 'avocado', 50, { state: 'raw' }), item('q', 'quark', 50)],
    steps: [
      job('cook_now', 'Rice', 'Boil {r}', 'rice', 'free', 12, { place: 'pot', hint: 'Tender, water gone' }),
      job('reheat', 'Chili', 'Warm {ch}', 'warm', 'free', 6, { place: 'pot 2', hint: 'Until steaming hot', components: ['black-bean-chili'] }),
      job('finish', 'Plate', 'Rice and chili\n{a} and {q} on top', 'plate', 'hands', 1),
    ],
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
    { kind: 'task', id: 'demo-lunchbox', data: { date: day(0), title: 'Put the lunch box next to the keys', time: '21:00' } },
    { kind: 'task', id: 'demo-shop', data: { date: day(1), title: 'Shop for the next days', about: 'shop', time: '17:00' } },
    { kind: 'task', id: 'demo-shop-again', data: { date: day(4), title: 'Shop again', about: 'shop' } },
    { kind: 'task', id: 'demo-lentils', data: { date: day(3), title: 'Cook a new pot of lentils', recipe_id: 'cooked-lentils', time: '18:00' } },
    { kind: 'meal_time', id: `${day(0)}-dinner`, data: { time: '19:00', start_min: 25 } },
  ]);
  plan.propose([{ kind: 'meal', id: `${day(0)}-dinner`, base_version: 1, data: { recipe_id: 'chili-with-avocado' } }], 'The chili in the fridge has no meal yet and only keeps two more days', false);
}

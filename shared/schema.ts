// The shape of every record. The API, the Claude connector and the phone all use these.
import * as z from 'zod';

export const UNITS = ['g', 'ml', 'tsp', 'tbsp', 'pc', 'pinch'] as const;
export const STATES = ['dry', 'raw', 'cooked', 'as_sold'] as const;
export const PHASES = ['batch', 'store', 'reheat', 'cook_now', 'finish'] as const;
export const NUTRIENTS = ['kcal', 'protein_g', 'fat_g', 'carbs_g', 'fibre_g', 'sodium_mg'] as const;

export type Unit = (typeof UNITS)[number];
export type State = (typeof STATES)[number];
export type Phase = (typeof PHASES)[number];
export type Nutrient = (typeof NUTRIENTS)[number];

const id = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use lowercase words joined by hyphens, e.g. "beluga-lentils"');
const value = z.number().nonnegative().nullable();
const text = z.string().default('');

// Fields left out of a save keep their stored value. For a new record they get the defaults below.
/** Sections of a shop, in the order of the shopping list. */
export const SECTIONS = ['fruit_veg', 'bread', 'dairy', 'meat_fish', 'dry', 'frozen', 'drinks', 'other'] as const;
export type Section = (typeof SECTIONS)[number];
export const ingredientSchema = z.object({
  id,
  name: z.string().min(1),
  kcal: value.describe('per 100 g; null means unknown, never guess'),
  protein_g: value,
  fat_g: value,
  carbs_g: value,
  fibre_g: value,
  sodium_mg: value.describe('per 100 g. From a label: salt in g x 400'),
  values_state: z.enum(['dry', 'raw', 'as_sold']).describe('what the values per 100 g refer to'),
  source: z.string().describe('where the values come from, e.g. "Migros Bio Belugalinsen label"'),
  verified_on: z.iso.date().nullable().describe('date the values were checked against the source'),
  loss_notes: z.string().describe('what happens to the weight in cooking'),
  g_per_pc: z.number().positive().nullable(),
  g_per_tsp: z.number().positive().nullable(),
  opened_days: z.number().int().positive().nullable().describe('days it keeps once opened'),
  migros_id: z.string().nullable().describe('Migros product uid'),
  pack_g: z.number().positive().nullable(),
  section: z.enum(SECTIONS).nullable().describe('where it is in the shop, for the order of the shopping list. dairy includes eggs, dry is everything on the shelf that keeps: grains, tins, nuts, oil, spices, sweets'),
  undated: z.boolean().describe('true when its packs need no date, such as salt: then the app does not ask for one. Only when Marco said so'),
  sliced: z.boolean().describe('true for food in slices, such as bread: the app then plans it in whole slices only. g_per_pc is what one slice weighs and has to be known'),
});
export const ingredientChange = ingredientSchema.partial().required({ id: true });
export const INGREDIENT_DEFAULTS = {
  kcal: null, protein_g: null, fat_g: null, carbs_g: null, fibre_g: null, sodium_mg: null,
  values_state: 'as_sold', source: '', verified_on: null, loss_notes: '',
  g_per_pc: null, g_per_tsp: null, opened_days: null, migros_id: null, pack_g: null, section: null, undated: false, sliced: false,
};

export const itemSchema = z.object({
  key: z.string().regex(/^\w+$/).describe('short name to use in step text. {key} is shown as amount, unit and name ("100 g Orange"), {key#} as amount and unit ("100 g")'),
  group: text.describe('heading, e.g. "Pan" or "Finish"'),
  ingredient_id: z.string().nullable().default(null),
  component_id: z.string().nullable().default(null).describe('id of a recipe that is a component'),
  amount: z.number().nonnegative().describe('for base_servings'),
  unit: z.enum(UNITS),
  state: z.enum(STATES).default('as_sold').describe('state in which the amount is weighed'),
  note: text,
});

/** How far the amount of a food may change when the app fits a day to its targets. */
export const rangeSchema = z.object({ least: z.number().int().min(0).max(100), most: z.number().int().min(100).max(400) });
/** In a recipe a food also says how far its amount may change. */
const recipeItemSchema = itemSchema.extend({
  range: rangeSchema.optional().describe('how far the app may change this amount to make a day fit the targets, in percent of the recipe. Set it for every food when you prepare a recipe: a lot for a side such as rice (50 to 200), little for spices, acid and what gives the dish its taste (90 to 110), 100 to 100 for what must stay. Whole pieces never change. Left out: 60 to 150'),
});
export const KINDS = ['hands', 'stay', 'free', 'away'] as const;
/** What the app needs to put steps in order and to say "Wait" or "free". */
export const workSchema = z.object({
  key: z.string().regex(/^[a-z0-9]+$/, 'use lowercase letters and digits').describe('short name of this step for "after", e.g. "sear"'),
  kind: z.enum(KINDS).describe('hands: work without a timer, such as cutting, mixing or searing by color. stay: cooks on a timer (timer_s) and the cook stays at the stove. free: cooks on a timer without the cook. away: takes hours, such as chilling'),
  min: z.number().positive().nullable().default(null).describe('minutes, only for kind hands. The others have timer_s'),
  estimate: z.boolean().default(false).describe('true when the time is your estimate and not from the recipe or Marco'),
  after: z.array(z.string()).default([]).describe('keys of the steps that must be done before. Plating needs none: phase finish comes after everything'),
  place: text.describe('what it needs for itself: "pan", "pan 2", "pot", "oven". Two steps in the same place never run at once'),
  hint: text.describe('how it looks when it is done, one short line. Everything that cooks needs one'),
  cues: z.array(z.object({ left_s: z.number().int().positive().describe('seconds left on the timer'), text: z.string().min(1) })).default([]).describe('short checks while this timer runs, such as nudging the tray'),
  evening: z.boolean().default(false).describe('true for what belongs to the evening before, such as soaking. It is not part of cook mode'),
});
/** One line on the phone, read at the stove. */
export const LINE = 95;

export const stepSchema = z.object({
  title: text,
  text: z.string().min(1).describe('use {key} or {key#} for amounts so they scale. Both already contain the unit, and {key} also the name: write "Blend {quark#} quark" or "Blend {quark}", never "{quark} quark" or "{quark#} g"'),
  phase: z.enum(PHASES),
  timer_s: z.number().int().positive().nullable().default(null),
  components: z.array(z.string()).default([]),
  work: workSchema.optional().describe('what kind of work the step is. With it the app puts the steps in order, fills the pages and says when to wait. Either every step has it or none. One step is then one job in one place, in one line of at most 95 characters that starts with what to do. Two batches are two steps. Only a step of phase finish may be a list, one line per thing'),
});

/** What does not fit in the `work` of some steps, in words for whoever wrote them. */
export function workProblems(steps: { text: string; phase: Phase; timer_s: number | null; work?: z.output<typeof workSchema> }[]): { step: number; message: string }[] {
  const out: { step: number; message: string }[] = [];
  if (!steps.some((s) => s.work)) return out;
  const say = (step: number, message: string) => out.push({ step, message });
  const by = new Map<string, number>();
  steps.forEach((s, i) => {
    if (s.work && by.has(s.work.key)) say(i, `the key "${s.work.key}" is used twice`);
    if (s.work) by.set(s.work.key, i);
  });
  steps.forEach((s, i) => {
    const w = s.work;
    if (!w) return say(i, 'says no "work", but other steps do. Give it to all steps or to none');
    if (w.kind === 'hands') {
      if (s.timer_s) say(i, 'work with the hands has no timer. Make it "stay" or "free", or put the time into "min"');
      if (!w.min) say(i, 'needs its minutes in "min"');
      if (w.cues.length) say(i, 'checks ("cues") need a timer');
    } else {
      if (!s.timer_s) say(i, `kind "${w.kind}" needs a timer (timer_s)`);
      else if (s.timer_s < 60) say(i, 'a timer under one minute is none: make it "hands"');
      if (w.min) say(i, 'has a timer, so leave "min" out');
      for (const c of w.cues) if (s.timer_s && c.left_s >= s.timer_s) say(i, `the check "${c.text}" is due before the timer starts`);
    }
    if (s.text.includes('\n') && s.phase !== 'finish') say(i, 'is several lines. One step is one job, only plating may be a list');
    for (const k of w.after) {
      const before = by.get(k);
      if (before === undefined) say(i, `comes after "${k}", but no step has that key`);
      else if (w.evening && !steps[before]!.work?.evening) say(i, `is for the evening before, but comes after "${k}", which is not`);
    }
  });
  // Steps that wait for each other.
  const done = new Set<number>();
  const loops = (i: number, way: number[]): boolean => {
    if (way.includes(i)) return true;
    if (done.has(i)) return false;
    const found = (steps[i]!.work?.after ?? []).some((k) => by.has(k) && loops(by.get(k)!, [...way, i]));
    done.add(i);
    return found;
  };
  const loop = steps.findIndex((_, i) => loops(i, []));
  if (loop >= 0) say(loop, 'waits for a step that waits for this one');
  return out;
}

export const componentSchema = z.object({
  basis: z.enum(['dry', 'raw']),
  main_item: z.string().describe('key of the item whose weight the component is measured by'),
  fridge_days: z.number().int().positive().nullable().default(null),
  freezer: z.boolean().default(false),
  dish: z.boolean().default(false).describe('true for a mixed dish such as chili: stored, planned and eaten in portions (unit "pc"), base_servings is the number of portions it makes. Leave out of it what is added fresh when serving. false for food measured by weight, such as lentils'),
  thaw: text,
  reheat: text.describe('how to warm it, such as "6 minutes in a covered pot". Anything here puts the food under Warm. Leave it empty for food that is eaten cold, never write "eat it cold"'),
});

const recipeFields = z.object({
  id,
  title: z.string().min(1),
  concept: z.string().describe('the idea and preferences behind the dish'),
  notes: z.string(),
  base_servings: z.number().positive().describe('the servings all amounts are written for'),
  component: componentSchema.nullable().describe('set when this recipe makes storable food.'),
  items: z.array(recipeItemSchema).describe('replaces the whole list'),
  steps: z.array(stepSchema).describe('replaces the whole list'),
});
export const recipeChange = recipeFields.partial().required({ id: true });
export const RECIPE_DEFAULTS = { concept: '', notes: '', base_servings: 1, component: null, items: [], steps: [] };

export const recipeSchema = recipeFields
  .superRefine((r, ctx) => {
    const fail = (message: string, path: (string | number)[]) => ctx.addIssue({ code: 'custom', message, path });
    const keys = new Set<string>();
    r.items.forEach((it, i) => {
      if (keys.has(it.key)) fail(`key "${it.key}" is used twice`, ['items', i, 'key']);
      keys.add(it.key);
      if (!it.ingredient_id === !it.component_id) fail('set either ingredient_id or component_id', ['items', i]);
    });
    r.steps.forEach((s, i) => {
      for (const k of placeholderKeys(s.text)) if (!keys.has(k)) fail(`{${k}} is not an item of this recipe`, ['steps', i, 'text']);
    });
    for (const p of workProblems(r.steps)) fail(p.message, ['steps', p.step, 'work']);
    if (r.component) {
      const main = r.items.find((it) => it.key === r.component!.main_item);
      if (!main) fail('main_item is not an item of this recipe', ['component', 'main_item']);
      else if (main.unit !== 'g' || main.amount <= 0) fail('the main item must be weighed in g', ['component', 'main_item']);
    }
  });

export function placeholderKeys(t: string): string[] {
  return [...new Set([...t.matchAll(/\{(\w+)#?\}/g)].map((m) => m[1]!))];
}

// ---------- weekly plan ----------

export const DAY_TYPES = ['gym', 'rest'] as const;
export type DayType = (typeof DAY_TYPES)[number];
export const RULES_ID = 'rules';

const date = z.iso.date();
const limit = z.number().nonnegative().nullable();

export const daySchema = z.object({
  id: date.describe('the date, e.g. "2026-12-28"'),
  type: z.enum(DAY_TYPES).nullable(),
  note: z.string().describe('e.g. prep to do on this day'),
  okay: z.partialRecord(z.enum(['kcal', 'protein_g', 'fat_g', 'carbs_g']), z.number()).nullable().describe('the user said this day is fine although it is off its targets: how far off each value was, over as plus, under as minus. Only when the user says so, never your own choice. null: not said'),
});
export const DAY_DEFAULTS = { type: null, note: '', okay: null };

const targetFields = z.object({
  id: z.string(),
  day_type: z.enum(DAY_TYPES),
  from_date: date.describe('first day these targets hold. Earlier days keep the older ones'),
  kcal_min: limit, kcal_max: limit, protein_min: limit, protein_max: limit, fat_min: limit, fat_max: limit, carbs_min: limit, carbs_max: limit,
});
export const targetSchema = targetFields.refine((t) => t.id === `${t.day_type}/${t.from_date}`, 'id must be day_type/from_date');
export const TARGET_DEFAULTS = { kcal_min: null, kcal_max: null, protein_min: null, protein_max: null, fat_min: null, fat_max: null, carbs_min: null, carbs_max: null };

export const rulesSchema = z.object({ id: z.literal(RULES_ID), text: z.string() });

const mealFields = z.object({
  id: z.string().regex(/^[\w-]+$/),
  date,
  position: z.number().int().describe('order in the day'),
  role: z.string().min(1).describe('e.g. "Coffee", "Lunch", "Post-gym dinner"'),
  title: z.string().describe('what the meal is, in two to six words. Leave out when the name of the recipe or the role says enough'),
  recipe_id: z.string().nullable(),
  servings: z.number().positive(),
  changes: z.array(z.object({
    key: z.string().describe('key of the recipe item'),
    amount: z.number().nonnegative().describe('for the whole meal, in the unit of the recipe item. 0 means left out'),
  })).describe('only where the meal differs from the recipe; replaces the whole list'),
  items: z.array(itemSchema.omit({ group: true })).describe('ingredients or components on top of the recipe, or instead of one, for the whole meal; replaces the whole list'),
  estimate: z.object({
    kcal: value.default(null), protein_g: value.default(null), fat_g: value.default(null), carbs_g: value.default(null), fibre_g: value.default(null), sodium_mg: value.default(null),
  }).nullable().describe('macros for the whole meal, only when it cannot be calculated, e.g. eating out. null inside means not estimated'),
  also_cook: z.array(z.string()).describe('ids of components to cook together with this meal and put away for later meals, e.g. all the salmon now, half of it for Saturday. The amount is worked out from those meals. Replaces the whole list'),
  steps: z.array(stepSchema).nullable().describe('own steps of this meal, only when those of the recipe do not fit what it really has. All steps, not only the changed ones. Foods from "items" are called {added_key} here. null: the steps of the recipe'),
  note: z.string(),
});
export const MEAL_DEFAULTS = { title: '', recipe_id: null, servings: 1, changes: [], items: [], estimate: null, also_cook: [], steps: null, note: '' };
export const mealSchema = mealFields.superRefine((m, ctx) => {
  const twice = (list: { key: string }[]) => list.find((x, i) => list.findIndex((y) => y.key === x.key) !== i)?.key;
  const fail = (message: string, path: string[]) => ctx.addIssue({ code: 'custom', message, path });
  if (twice(m.changes)) fail(`key "${twice(m.changes)}" is used twice`, ['changes']);
  if (twice(m.items)) fail(`key "${twice(m.items)}" is used twice`, ['items']);
  if (new Set(m.also_cook).size !== m.also_cook.length) fail('a component is in the list twice', ['also_cook']);
  if (m.changes.length && !m.recipe_id) fail('changes need a recipe', ['changes']);
  for (const p of workProblems(m.steps ?? [])) fail(`step ${p.step + 1}: ${p.message}`, ['steps']);
  if (m.items.some((it) => !it.ingredient_id === !it.component_id)) fail('set either ingredient_id or component_id', ['items']);
});

// ---------- tasks and times ----------

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use a time like "15:00"');
const exact = z.boolean().describe('true when the time matters to the minute, false for "around 9:00"');
const important = z.boolean().describe('true repeats the reminder: exact after 10 and 30 minutes, otherwise once after 2 hours. Only when forgetting it does real harm');

const taskFields = z.object({
  id: z.string().regex(/^[\w-]+$/),
  date,
  position: z.number().describe('order in the day, shared with the meals. Leave out: it is placed by its time'),
  title: z.string().trim().min(1).describe('short, what to do, e.g. "Take the soup out of the freezer"'),
  note: z.string(),
  about: z.enum(['prep', 'shop']),
  recipe_id: z.string().nullable().describe('recipe or component to cook, if there is one: the task then opens its steps'),
  cook: z.number().positive().nullable().describe('only when recipe_id is a component: how much to cook, portions of a dish, otherwise dry or raw grams of its main ingredient. Then food for all of it is on the shopping list, and later meals eat from it. Always give it when more is cooked than planned meals need, for example to freeze the rest'),
  time: time.nullable().describe('when to do it and be reminded, Swiss time. For a shop, early enough before it closes. null means no reminder'),
  exact, important,
  status: z.enum(['open', 'done', 'dropped']).describe('dropped means not needed'),
});
export const taskSchema = taskFields;
export const TASK_DEFAULTS = { note: '', about: 'prep', recipe_id: null, cook: null, time: null, exact: false, important: false, status: 'open' };

const mealTimeFields = z.object({
  id: z.string().describe('id of the meal'),
  time: time.describe('when to eat, Swiss time'),
  exact, important,
  start_min: z.number().int().min(0).max(1440).nullable().describe('remind him to start cooking this many minutes before. null for eating out or when there is nothing to cook'),
});
export const mealTimeSchema = mealTimeFields;
export const MEAL_TIME_DEFAULTS = { exact: false, important: false, start_min: null };

export const reminderSettingsSchema = z.object({ prep: z.boolean(), cook: z.boolean(), shop: z.boolean(), evening: z.boolean(), evening_at: time });
export const REMINDER_DEFAULTS = { prep: true, cook: true, shop: true, evening: true, evening_at: '20:00' };

// ---------- supplements and medicines ----------

export const TIMINGS = ['time', 'fat', 'free'] as const;
const supplementFields = z.object({
  id: z.string().regex(/^[\w-]+$/),
  name: z.string().trim().min(1).max(40).describe('short, as in the notification, e.g. "Zinc"'),
  product: z.string().describe('brand and full product name'),
  strength: z.string().describe('per unit, as on the label, e.g. "15 mg zinc per tablet"'),
  medicine: z.boolean(),
  prescribed: z.boolean().describe('true when it needs a prescription'),
  amount: z.number().positive().describe('taken at once, in unit'),
  unit: z.string().trim().min(1).describe('singular, e.g. "tablet", "softgel", "g"'),
  timing: z.enum(TIMINGS).describe('time: daily at a fixed time. fat: daily with the planned meal that has the most fat. free: only now and then, never reminded of or counted as missed'),
  time: time.nullable().describe('only for timing "time": remind when it is not ticked by then, Swiss time'),
  hint: z.string().max(60).describe('a few words for the day view, e.g. "First thing in the morning"'),
  remind: z.boolean(),
  important: z.boolean().describe('true repeats the reminder every 2 hours until it is ticked'),
  note: z.string().describe('why, and what the doctor or leaflet says, with the source'),
  link: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
  from_date: date,
  until_date: date.nullable().describe('last day he took it. null: still takes it'),
  count: z.number().nonnegative().nullable().describe('how much is there right now, in unit. A new count replaces the calculated amount. null: never counted'),
  counted_at: z.iso.datetime().nullable().describe('set by the app when count is saved'),
  pack: z.number().positive().nullable().describe('in one pack, in unit'),
  warn_at: z.number().nonnegative().describe('say so when only this many doses are left'),
  ordered_on: date.nullable().describe('ordered or renewed, not here yet. Emptied by a new count'),
});
export const SUPPLEMENT_DEFAULTS = { product: '', strength: '', medicine: false, prescribed: false, unit: 'capsule', timing: 'free', time: null, hint: '', remind: true, important: false, note: '', link: '', until_date: null, count: null, counted_at: null, pack: null, warn_at: 14, ordered_on: null };
export const supplementSchema = supplementFields.superRefine((s, ctx) => {
  if ((s.timing === 'time') !== (s.time !== null)) ctx.addIssue({ code: 'custom', message: s.time ? 'only for timing "time"' : 'set a time', path: ['time'] });
  if (s.until_date && s.until_date < s.from_date) ctx.addIssue({ code: 'custom', message: 'is before the first day', path: ['until_date'] });
});

const intakeFields = z.object({
  id: z.string().regex(/^[\w-]+\/\d{4}-\d\d-\d\d$/, 'use supplement id/date, e.g. "zinc/2026-12-28"'),
  supplement_id: z.string(),
  date,
  status: z.enum(['taken', 'skipped']),
  amount: z.number().positive().describe('really taken, in the unit of the supplement. Leave out for the usual amount'),
  at: z.iso.datetime().describe('set by the app'),
});
export const intakeSchema = intakeFields;

// ---------- stock and shopping ----------

export const PLACES = ['fridge', 'freezer', 'cupboard'] as const;
export type Place = (typeof PLACES)[number];
export const LEVELS = ['have', 'low', 'empty'] as const;
const moment = z.iso.datetime();

const stockFields = z.object({
  id: z.string(),
  ingredient_id: z.string().nullable(),
  component_id: z.string().nullable().describe('already cooked food, such as a box of lentils'),
  batch_id: z.string().nullable().describe('for a box: the weighed batch it comes from'),
  amount: z.number().nonnegative().nullable().describe('what was there when it was counted or bought. For cooked food the dry or raw weight it was made from, never the cooked weight. 0 means none left'),
  unit: z.enum(['g', 'pc']),
  level: z.enum(LEVELS).nullable().describe('instead of an amount, for oil, spices and the like'),
  rough: z.boolean().describe('true when the amount is not exact'),
  place: z.enum(PLACES),
  use_by: date.nullable().describe('the date on the pack'),
  best_before: z.boolean().describe('true when use_by is a best-before date ("mindestens haltbar bis"): the food still counts after it. false for a use-by date ("zu verbrauchen bis") and for cooked food: not planned after it'),
  date_guess: z.boolean().describe('true when use_by is his own estimate and stands on no pack, as for loose vegetables. With use_by null: it has no date on purpose, as when frozen at home. A new date sets it to false'),
  reserve: z.boolean().describe('emergency pack: the plan never uses it up. When Marco agreed to a plan that uses this pack, set it to false, or the shopping list asks for the same food again'),
  note: z.string(),
  counted_at: moment.describe('set by the app when the amount is saved'),
});
export const STOCK_DEFAULTS = { ingredient_id: null, component_id: null, batch_id: null, amount: null, unit: 'g', level: null, rough: false, use_by: null, best_before: false, date_guess: false, reserve: false, note: '' };
export const stockSchema = stockFields.superRefine((s, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message, path: [] });
  if (!s.ingredient_id === !s.component_id) fail('set either ingredient_id or component_id');
  if ((s.amount === null) === (s.level === null)) fail('give either an amount or a level');
  if (s.component_id && s.level) fail('cooked food needs an amount');
  if (s.batch_id && !s.component_id) fail('only cooked food comes from a batch');
  if (s.best_before && s.component_id) fail('cooked food has a use-by date, not a best-before date');
});

/** One food that was eaten or cooked. `key` is that of the recipe item it was planned as. */
const plainFood = itemSchema.omit({ group: true, note: true });
const foodSchema = plainFood.extend({ batch_id: z.string().optional().describe('set by the app: the pot it came from, when something else than the recipe went into it') });
export type Food = z.output<typeof foodSchema>;

/** Cooked food that was weighed. What went in is the weight of the component's main item. */
const batchFields = z.object({
  id: z.string(),
  component_id: z.string(),
  basis_g: z.number().positive().describe('dry or raw weight of the main ingredient that went in. For a dish: the number of portions, for example 2'),
  cooked_g: z.number().positive().describe('weight after cooking, before anything was eaten'),
  cooked_at: moment.describe('when it was weighed'),
  note: z.string(),
  items: z.array(plainFood).min(1).nullable().describe('only when something else than the recipe went in: everything that did, for the whole batch, also food from a box (component_id). null: as in the recipe, scaled'),
});
export const batchSchema = batchFields.superRefine(({ items }, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['items'] });
  const twice = items?.find((f, i) => items.findIndex((g) => g.key === f.key) !== i);
  if (twice) fail(`key "${twice.key}" is used twice`);
  if (items?.some((f) => !f.ingredient_id === !f.component_id)) fail('set either ingredient_id or component_id');
});
export const weighedSchema = batchFields.partial({ id: true, cooked_at: true, note: true, items: true }).extend({
  boxes: z.array(z.object({
    cooked_g: z.number().positive(), place: z.enum(PLACES).default('fridge'),
    use_by: date.nullable().default(null).describe('leave out to use the fridge days of the recipe'),
  })).default([]).describe('leave out for one box with everything'),
});

/** What Marco did with a planned meal. Only an eaten meal comes off the stock. */
const eatenFields = z.object({
  id: z.string().describe('id of the meal'),
  status: z.enum(['eaten', 'skipped']),
  at: moment.describe('set by the app: about when it was eaten'),
  foods: z.array(foodSchema).nullable().describe('everything that was eaten; replaces the whole list. Leave out: the app keeps what was planned. For other amounts use "amounts"'),
});
export const eatenSchema = eatenFields.superRefine(({ foods }, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message, path: ['foods'] });
  const twice = foods?.find((f, i) => foods.findIndex((g) => g.key === f.key) !== i);
  if (twice) fail(`key "${twice.key}" is used twice`);
  if (foods?.some((f) => !f.ingredient_id === !f.component_id)) fail('set either ingredient_id or component_id');
});
/** A meal ticked on the phone without internet and sent later. */
export const tickedSchema = z.object({
  id: z.string(),
  status: z.enum(['eaten', 'skipped']),
  at: moment.describe('when it was ticked'),
  version: z.number().int().optional().describe('of the meal as the phone showed it'),
  sure: z.boolean().default(false).describe('Marco saw what is different now and still wants it'),
});
/** Food that was eaten without being planned. It becomes a meal that is already eaten. */
export const loggedSchema = z.object({
  id: z.string().regex(/^[\w-]+$/).optional().describe('set by the app'),
  date: date.optional().describe('leave out for today'),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use a time like 16:30').optional().describe('when he ate it, if he says so. Leave out for just now'),
  role: z.string().trim().min(1).default('Snack').describe('"Snack", or the meal it was'),
  title: z.string().trim().default('').describe('what it was, in two to six words, e.g. "Coffee with shortbread" or "Cake at a birthday". Leave out when the role or the name of a single food says enough'),
  foods: z.array(z.object({
    ingredient_id: z.string().optional(),
    component_id: z.string().optional().describe('cooked food from the fridge'),
    name: z.string().trim().min(1).optional().describe('only used by the app: new food without values'),
    amount: z.number().positive(),
    unit: z.enum(UNITS).default('g'),
    state: z.enum(STATES).optional().describe('leave out: an ingredient counts in the state of its values, a component in cooked weight'),
  }).refine((f) => [f.ingredient_id, f.component_id, f.name].filter(Boolean).length === 1, 'set either ingredient_id or component_id')).default([]),
  estimate: mealSchema.shape.estimate.default(null),
}).refine((l) => l.foods.length || (l.estimate && l.title), 'give foods, or an estimate with a title');

/** Only in a change: what differs from what was planned or saved before. */
const eatenAmounts = z.array(z.object({
  key: z.string().describe('key of the food, as in "ate" or in the recipe. Foods added to the meal start with "added_"'),
  amount: z.number().nonnegative().optional().describe('in the unit of the food. 0 means not eaten'),
  cooked_g: z.number().nonnegative().optional().describe('instead of amount, for food from a weighed box'),
}).refine((a) => (a.amount === undefined) !== (a.cooked_g === undefined), 'give either amount or cooked_g')).describe('only the foods whose amount differed');

const shoppingFields = z.object({
  id: z.string(),
  ingredient_id: z.string().nullable(),
  name: z.string().describe('only for things that are not an ingredient'),
  amount: z.number().positive().nullable().describe('extra amount on top of what the plan needs'),
  unit: z.enum(['g', 'pc']),
  note: z.string().describe('why, e.g. "20% off this week"'),
  wanted: z.boolean().describe('true for an extra item, false when this only records that a calculated item was sent'),
  packs: z.number().int().positive().nullable().describe('how many packs were put on the Migros list'),
  sent_at: moment.nullable().describe('set by the app when packs is saved'),
});
export const SHOPPING_DEFAULTS = { ingredient_id: null, name: '', amount: null, unit: 'g', note: '', wanted: true, packs: null, sent_at: null };
export const shoppingSchema = shoppingFields.refine((s) => s.ingredient_id || s.name.trim(), 'set ingredient_id or name');

export const boughtSchema = z.object({
  ingredient_id: z.string().nullable().default(null),
  shopping_id: z.string().nullable().default(null).describe('for a shopping item that is not an ingredient; it is only taken off the list'),
  amount: z.number().positive().nullable().default(null).describe('total bought. Leave out for oil, spices and the like'),
  unit: z.enum(['g', 'pc']).default('g'),
  place: z.enum(PLACES).optional().describe('leave out to use the place of the last pack'),
  use_by: date.nullable().default(null),
  best_before: z.boolean().default(false).describe('true when use_by is a best-before date, false for a use-by date'),
  rough: z.boolean().default(false),
}).refine((b) => b.ingredient_id || b.shopping_id, 'set ingredient_id or shopping_id');

const base = z.number().int().nullable().default(null).describe('version you read; leave out only for something new');
const stockChange = z.object({ kind: z.literal('stock'), id: z.string().optional().describe('leave out for something new, such as a new pack'), base_version: base, data: stockFields.omit({ id: true }).extend({ cooked_g: z.number().nonnegative().describe('instead of amount, for a box with a batch: the cooked weight that is left') }).partial().nullable() });
const batchChange = z.object({ kind: z.literal('batch'), id: z.string(), base_version: base, data: batchFields.omit({ id: true }).partial().nullable().describe('null removes the batch and its boxes') });
const shoppingChange = z.object({ kind: z.literal('shopping'), id: z.string().optional().describe('leave out for a new item'), base_version: base, data: shoppingFields.omit({ id: true }).partial().nullable() });
/** One change. Fields left out keep their value, data null removes the record. */
const planKinds = [
  z.object({ kind: z.literal('meal'), id: z.string().optional().describe('leave out for a new meal'), base_version: base, data: mealFields.omit({ id: true }).partial().nullable() }),
  z.object({ kind: z.literal('day'), id: date, base_version: base, data: daySchema.omit({ id: true }).partial().nullable() }),
  z.object({ kind: z.literal('target'), id: z.string().describe('day_type/from_date, e.g. "gym/2026-12-28"'), base_version: base, data: targetFields.omit({ id: true, day_type: true, from_date: true }).partial().nullable() }),
  z.object({ kind: z.literal('rules'), id: z.literal(RULES_ID).default(RULES_ID), base_version: base, data: z.object({ text: z.string() }) }),
  z.object({ kind: z.literal('eaten'), id: z.string().describe('id of the meal'), base_version: base, data: eatenFields.omit({ id: true }).extend({ amounts: eatenAmounts }).partial().nullable().describe('null makes the meal open again') }),
  z.object({ kind: z.literal('task'), id: z.string().optional().describe('leave out for a new task'), base_version: base, data: taskFields.omit({ id: true }).partial().nullable() }),
  z.object({ kind: z.literal('meal_time'), id: z.string().describe('id of the meal'), base_version: base, data: mealTimeFields.omit({ id: true }).partial().nullable().describe('null: the meal has no time') }),
] as const;
const supplementKinds = [
  z.object({ kind: z.literal('supplement'), id: z.string().describe('for a new one a short id such as "zinc"'), base_version: base, data: supplementFields.omit({ id: true }).partial().nullable().describe('null removes it with its history. If he only stopped taking it, set until_date') }),
  z.object({ kind: z.literal('intake'), id: intakeFields.shape.id.describe('supplement id/date, e.g. "zinc/2026-12-28"'), base_version: base, data: intakeFields.pick({ status: true, amount: true, at: true }).partial().nullable().describe('null: not ticked') }),
] as const;
export const supplementChange = z.discriminatedUnion('kind', supplementKinds);
export const mealPlanChange = z.discriminatedUnion('kind', planKinds);
export const kitchenChange = z.discriminatedUnion('kind', [stockChange, shoppingChange, batchChange]);
export const extraChange = shoppingChange;
export const planChangeSchema = z.discriminatedUnion('kind', [...planKinds, ...supplementKinds, stockChange, shoppingChange, batchChange]);

type Stamps = { version: number; created_at: string; updated_at: string };
export type IngredientInput = z.input<typeof ingredientSchema>;
export type Ingredient = z.output<typeof ingredientSchema> & Stamps;
export type RecipeInput = z.input<typeof recipeSchema>;
export type RecipeData = z.output<typeof recipeSchema>;
export type Item = z.output<typeof itemSchema> & { range?: z.output<typeof rangeSchema> };
export type Step = z.output<typeof stepSchema>;
export type Component = z.output<typeof componentSchema>;
export type Recipe = RecipeData & Stamps;
export type Day = z.output<typeof daySchema> & Stamps;
export type MealData = z.output<typeof mealSchema>;
export type Meal = MealData & Stamps;
export type Target = z.output<typeof targetSchema> & Stamps;
export type Rules = z.output<typeof rulesSchema> & Stamps;
export type Lot = z.output<typeof stockSchema> & Stamps;
export type Batch = z.output<typeof batchSchema> & Stamps;
export type Eaten = z.output<typeof eatenSchema> & Stamps;
export type Task = z.output<typeof taskSchema> & Stamps;
export type Supplement = z.output<typeof supplementSchema> & Stamps;
export type Intake = z.output<typeof intakeSchema> & Stamps;
export type MealTime = z.output<typeof mealTimeSchema> & Stamps;
export type ReminderSettings = z.output<typeof reminderSettingsSchema>;
export type ShoppingItem = z.output<typeof shoppingSchema> & Stamps;
export type PlanChange = z.output<typeof planChangeSchema>;
export type PlanChangeInput = z.input<typeof planChangeSchema>;

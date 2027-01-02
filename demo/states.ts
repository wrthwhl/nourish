// The states the demo in a page can start in: where it opens, what was eaten, and what is done before anybody sees it.
// Everything here is made up and written for the default start, Friday 1 January 2027, 18:00. With another date the kitchen is made around that day.
import type { open } from '../server/plan.ts';
import { addDays } from '../shared/plan.ts';
import type { PlanChangeInput } from '../shared/schema.ts';

type Plan = ReturnType<typeof open>['plan'];
/** A day by its distance from the first one. */
type Day = (n: number) => string;
export type State = {
  about: string;
  path: string | ((d: Day) => string);
  /** Meals of the first day that are eaten. */
  ate?: string[];
  /** It is later than the start: how many days, at what time, and what was eaten until then. */
  later?: { days: number; time: string; ate: [day: number, slots: string[]][] };
  /** Changes the kitchen before it is shown. */
  fill?: (plan: Plan, d: Day) => void;
  /** What is tapped and typed after it opened. */
  then?: (d: Day) => Promise<unknown>;
};

export const START = { day: '2027-01-01', time: '18:00' };
export const SLOTS = ['breakfast', 'coffee', 'lunch', 'snack'];

// ---------- taps ----------

async function until<V>(find: () => V | null | undefined | false): Promise<V> {
  for (let n = 0; n < 100; n++) {
    const v = find();
    if (v) return v;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error(`Not there: ${find}`);
}
const all = <E extends HTMLElement>(what: string) => [...document.querySelectorAll<E>(what)];
const starting = (text: string, what = 'button') => () => all(what).find((b) => b.textContent!.trim().startsWith(text));
const tap = async (text: string, what?: string) => (await until(starting(text, what))).click();
const says = (text: string) => until(() => document.querySelector('main')!.textContent!.includes(text));
function type(field: HTMLInputElement | HTMLTextAreaElement, text: string) {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** So many things are in the basket. */
async function tick(n: number) {
  const open = () => all('main section ul.rows .tick[aria-checked=false]');
  for (; n > 0; n--) {
    const before = (await until(() => (open().length ? open() : null))).length;
    open()[0]!.click();
    await until(() => open().length < before);
  }
}
const basket = async () => { await tap('Done shopping'); await until(starting('Put into the pantry')); };
const putAway = async () => { await tap('Put into the pantry'); await until(() => document.querySelector('main [role=status]')); };
/** Starts a prep of chili and lentils and turns its pages. */
async function inPrep(pages: number) {
  await tap('Black bean chili', 'main button, main [role=checkbox]');
  (await until(() => document.querySelector<HTMLButtonElement>('button.start-cooking:not(:disabled)'))).click();
  for (let n = 1; n <= pages; n++) {
    await says(`Page ${n} of`);
    await tap('Next');
  }
  await says(`Page ${pages + 1} of`);
}
async function weigh(dry: string, cooked: string) {
  const fields = await until(() => { const f = all<HTMLInputElement>('main input:not([type=checkbox]):not([type=date])'); return f.length > 1 && f; });
  type(fields[0]!, dry);
  type(fields[1]!, cooked);
}

/** Made up, in the form of a real one. */
export const RECEIPT = `Beispielmarkt Musterdorf
Datum 02.01.2027 17:12
Artikel Menge Preis Gespart Total
Spinat 250g 1 2.95 2.95 1
Milch 1kg 2 1.90 3.80 1
Bananen 0.186 2.90 0.55 1
Peperoni 2 Stk 1 2.40 2.40 1
Heidelbeeren 250g 1 4.95 4.95 1
Joghurt nature 500g 1 1.60 1.60 1
Lachsfilet 250g 1 11.50 11.50 1
Feta 200g 1 3.20 3.20 1
Quark Dessert 125g 1 1.20 1.20 1
Haushaltspapier 1 4.95 4.95 2
Total CHF 37.10
Mastercard 37.10`;

// ---------- states ----------

const suggested = (plan: Plan, d: Day) => plan.propose([{ kind: 'meal', id: `${d(2)}-dinner`, base_version: 1, data: { recipe_id: 'chicken-rice-bowl' } }], 'Sunday is a gym day, and your rule says chicken and rice after training', false);
const noLentils = (plan: Plan) => plan.change(plan.kitchen().foods.find((f) => f.component_id === 'cooked-lentils')!.lots.map((l): PlanChangeInput => ({ kind: 'stock', id: l.id, base_version: l.version, data: { amount: 0 } })));
/** Saturday, just before the shopping trip. */
const SHOP = { path: '/shopping', later: { days: 1, time: '17:30', ate: [[0, ['dinner']], [1, SLOTS]] } } satisfies Partial<State>;

/** An empty day, with everything Claude suggests for it. The app has worked out the amounts. */
const planned = (plan: Plan, d: Day) => {
  const meal = (role: string, data: object) => ({ kind: 'meal' as const, data: { date: d(7), role, ...data } });
  const food = (key: string, ingredient_id: string, amount: number) => ({ key, ingredient_id, amount, unit: 'g' as const });
  const day = [
    { kind: 'day' as const, id: d(7), data: { type: 'gym' as const } }, meal('Breakfast', { recipe_id: 'overnight-oats' }), meal('Lunch', { recipe_id: 'salmon-squash' }),
    meal('Snack', { title: 'Yoghurt with walnuts', items: [food('y', 'yoghurt', 200), food('w', 'walnuts', 20)] }), meal('Dinner', { recipe_id: 'chicken-rice-bowl' }),
  ];
  plan.propose(plan.fit(day).changes, 'A gym day with chicken and rice after training', false);
};

/** Made up, no real products. */
const toTake = (plan: Plan, d: Day) => {
  const made = (id: string, name: string, medicine: boolean, time: string): PlanChangeInput => ({ kind: 'supplement', id, data: { name, medicine, amount: 1, unit: 'tablet', timing: 'time', time, from_date: d(0) } });
  plan.change([made('example-medicine', 'Example medicine', true, '09:00'), made('example-vitamin', 'Example vitamin', false, '20:00')]);
  plan.change([{ kind: 'intake', id: `example-medicine/${d(0)}`, data: { status: 'taken' } }]);
};

export const STATES: Record<string, State> = {
  today: { about: 'The evening of a day, dinner is still to come', path: '/' },
  week: { about: 'The plan of a week, with two suggestions', path: '/plan', fill: suggested },
  suggestions: { about: 'All suggestions on their own page', path: '/suggestions', fill: suggested },
  day: { about: 'One day of the plan', path: (d) => `/day/${d(1)}` },
  planned: { about: 'A whole day suggested by Claude, with amounts that fit the targets', path: (d) => `/day/${d(7)}`, fill: planned, then: async () => (await until(() => document.querySelector<HTMLElement>('.days-beside > :not([inert]) .day-line summary'))).click() },
  leaves: { about: 'One of two things to take is ticked, so one leaf of the bowl is pale', path: '/', fill: toTake },
  add: { about: 'Choosing a dish for a new meal', path: (d) => `/day/${d(1)}/new` },
  amount: { about: 'Changing an amount of a meal', path: (d) => `/meal/${d(1)}-lunch`, then: () => tap('80 g') },
  targets: { about: 'Targets and planning rules', path: '/targets' },
  talk: {
    about: 'A message to Claude, ready to be sent. The made-up Claude answers', path: (d) => `/meal/${d(1)}-dinner`,
    then: async () => {
      (await until(() => document.querySelector<HTMLButtonElement>('.dock button.talk:not(:disabled)'))).click();
      type(await until(() => document.querySelector<HTMLTextAreaElement>('dialog.sheet[open] textarea')), 'A smaller dinner on Saturday, please');
    },
  },
  empty: {
    about: 'Claude has planned the empty days of next week, each day is a suggestion', path: (d) => `/plan/${d(7)}`,
    then: async () => {
      await tap('Let Claude plan', '.days-beside > :not([inert]) button, main button');
      (await until(() => document.querySelector<HTMLButtonElement>('dialog.sheet[open] form button.primary:not(:disabled)'))).click();
    },
  },
  prep: { about: 'Choosing what to cook for several days', path: '/prep', then: () => tap('Black bean chili', 'main button, main [role=checkbox]') },
  along: { about: 'A meal whose lentils are cooked for later meals, too', path: (d) => `/meal/${d(1)}-dinner`, fill: noLentils },
  tonight: { about: 'A dinner that cooks lentils for later meals, too, on its own evening', path: (d) => `/meal/${d(1)}-dinner`, fill: noLentils, later: { days: 1, time: '17:30', ate: [[0, ['dinner']], [1, SLOTS]] } },
  cooking: { about: 'Cooking two things at once, second page', path: '/prep', then: () => inPrep(1) },
  weigh: { about: 'Weighing what was cooked', path: '/prep', then: async () => { await inPrep(3); await weigh('120', '300'); } },
  box: { about: 'Cooked food in the fridge that no meal uses', path: '/food/c/black-bean-chili' },
  thaw: {
    about: 'The evening before: something has to come out of the freezer', path: (d) => `/day/${d(2)}`,
    later: { days: 2, time: '20:00', ate: [[0, ['dinner']], [1, [...SLOTS, 'dinner']], [2, ['breakfast', 'coffee', 'lunch']]] },
    then: async () => (await until(starting('Take out of the freezer', '.thaw .title'))).scrollIntoView({ block: 'center' }),
  },
  list: { ...SHOP, about: 'The shopping list', then: () => tap('Baby spinach', 'button.line') },
  shop: { ...SHOP, about: 'In the shop, three things are in the basket', then: () => tick(3) },
  bought: { ...SHOP, about: 'Saying what was bought, the whole list is filled in', then: basket },
  receipt: {
    ...SHOP, about: 'The same, read from a made-up receipt',
    then: async () => {
      await basket();
      await tap('Paste a receipt');
      type(await until(() => document.querySelector<HTMLTextAreaElement>('main form .field textarea')), RECEIPT);
      await tap('Read receipt');
      await until(starting('+ Another receipt'));
    },
  },
  dates: { ...SHOP, about: 'Entering the dates of what was bought', then: async () => { await basket(); await putAway(); } },
  yesterday: { about: 'The morning after a day nobody ticked', path: '/', ate: [], later: { days: 1, time: '08:00', ate: [] } },
  forgot: { about: 'The day after a shopping trip nobody ticked', path: '/shopping', later: { days: 2, time: '10:00', ate: [[0, ['dinner']], [1, [...SLOTS, 'dinner']]] } },
  pantry: {
    ...SHOP, about: 'The pantry', path: '/stock',
    fill: (plan, d) => plan.bought([{ ingredient_id: 'spinach', amount: 250, unit: 'g', place: 'fridge', use_by: d(5) }, { ingredient_id: 'bell-pepper', amount: 2, unit: 'pc', place: 'fridge' }]),
  },
};

// ---------- options ----------

export type Options = { state: State; path: string; day: string; time: string; ate: string[] };
/** From the name or the address of the frame: only a state ("week"), or more ("state=week&at=2027-03-05T09:00&ate=breakfast&path=/plan"). */
export function optionsOf(text: string): Options {
  const all = new URLSearchParams(text.includes('=') ? text : { state: text });
  const name = all.get('state') || 'today';
  if (!Object.hasOwn(STATES, name)) throw new Error(`There is no state "${name}". There are: ${Object.keys(STATES).join(', ')}`);
  const state = STATES[name]!;
  const at = all.get('at') ?? `${START.day}T${START.time}`;
  const [, day, time] = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)$/.exec(at) ?? [];
  if (!day || !time || Number.isNaN(Date.parse(`${at}Z`))) throw new Error(`"${at}" is not a time like 2027-01-01T18:00`);
  const ate = all.get('ate')?.split(',').filter(Boolean) ?? state.ate ?? SLOTS;
  const wrong = ate.find((s) => ![...SLOTS, 'dinner'].includes(s));
  if (wrong) throw new Error(`There is no meal "${wrong}". There are: ${SLOTS.join(', ')}, dinner`);
  const path = all.get('path') ?? (typeof state.path === 'string' ? state.path : state.path((n) => addDays(day, n)));
  if (!/^\/(?!\/)/.test(path)) throw new Error(`The path "${path}" has to start with one /`);
  return { state, path, day, time, ate };
}

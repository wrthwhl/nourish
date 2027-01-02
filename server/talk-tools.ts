// What Claude can do while the user talks to it. Every change goes through Plan.propose, so it can be undone.
import * as z from 'zod';
import type Anthropic from '@anthropic-ai/sdk';
import { formatFood, toGrams } from '../shared/amounts.ts';
import { addDays, today } from '../shared/plan.ts';
import { DAY_TYPES, LEVELS, PLACES, RULES_ID, STATES, UNITS, type PlanChangeInput } from '../shared/schema.ts';
import { answerSchema, check } from './ask.ts';
import { see, type App, type TalkContext } from './ask-context.ts';
import { fittedText, refuseUnfit } from './fitted.ts';
import type { DayView, Proposed } from './plan.ts';
import { StoreError } from './tables.ts';

/** `text` is what the user reads next to Undo. */
export type Made = { id: string; text: string };
/** What Claude was shown and has done for one message. */
export type State = Pick<TalkContext, 'versions' | 'packs'> & { changes: Made[]; /** Meals whose plan was changed at once. */ meals: string[] };
/** `earlier`: changes from messages before this one. `several`: this round changes more than one meal. */
export type Doing = { app: App; state: State; earlier: string[]; several: boolean; /** Changes made before this round. */ before: string[]; /** Saves completely or not at all. */ tx: <T>(fn: () => T) => T };

const date = z.iso.date().describe('like 2026-12-28');
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'use a time like 18:30');
const reason = z.string().min(1).describe('one short sentence the user reads: what changes, and why if it is your idea');
const asked = z.boolean().describe('true only when the user clearly asked for exactly this. false for your own idea or choice: then the user has to accept it first');
const food = z.string().describe('id in square brackets');
const by = { use_by: date.nullable().default(null), best_before: z.boolean().default(false).describe('true for a best-before date, false for a use-by date') };

const meal = answerSchema.shape.meals.element.extend({
  estimate: z.object({ kcal: z.number().nullable(), protein_g: z.number().nullable(), fat_g: z.number().nullable(), carbs_g: z.number().nullable() }).nullable().default(null).describe('macros of a meal whose foods are not known, such as eating out. Only with values the user gave or agreed to. Then recipe_id is "none"'),
  time: time.nullable().default(null).describe('when to eat, only if the user says so. null: stays'),
  remove: z.boolean().default(false).describe('true takes the meal out of the plan'),
});
/** What the day is measured by. Missing fibre or sodium is not worth a sentence each time. */
const MAIN = new Set<string>(['kcal', 'protein_g', 'fat_g', 'carbs_g']);
/** Everything Claude does not have to say. */
const FILL = { date: null, role: null, title: null, recipe_id: null, amounts: [], add: [], steps: null };
const meals = z.array(z.preprocess((m) => (typeof m === 'object' && m ? { id: null, ...FILL, ...m } : m), meal)).min(1);

type Tool<S extends z.ZodType> = { about: string; input: S; run: (input: z.output<S>, d: Doing) => string };
const tool = <S extends z.ZodType>(t: Tool<S>) => t as unknown as Tool<z.ZodType>;

const plural = (n: number) => (n === 1 ? '' : 's');
const list = (all: string[]) => all.join(', ');
const shortDate = (d: string) => new Date(`${d}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const nameOf = ({ store }: App, id: string) => store.everyRecipe().get(id)?.title ?? store.everyIngredient().get(id)?.name;
/** Whether an id is cooked food or an ingredient, as records name it. */
function which({ store }: App, id: string): { ingredient_id: string } | { component_id: string } {
  if (store.everyRecipe().get(id)?.component) return { component_id: id };
  if (store.getIngredient(id)) return { ingredient_id: id };
  throw new StoreError(400, `There is no food with the id "${id}". Use an id from the lists, or a name for new food`);
}

function dayNow(app: App, day: string): string {
  const eye = see(app);
  const { days } = eye.days(day, day);
  return days.map((d: DayView) => [`${day}${day === today() ? ' (today)' : ''} now. ${eye.total(d)}`, ...eye.targets(d)].join('. ')).join('');
}
/** Suggestions for the same message belong together. */
const joining = ({ state, before }: Doing) => ({ now: state.changes.map((c) => c.id).filter((id) => !before.includes(id)), message: before });
/** Remembers a change for the phone and says what Claude has to know about it. */
function done({ app, state }: Doing, c: Proposed, text: string, more: string[] = []): string {
  state.changes = state.changes.filter((x) => !c.replaced.some((r) => r.id === x.id));
  state.changes.push({ id: c.id, text });
  for (const m of c.meals) forget(state, app, m.id);
  return [c.status === 'open' ? `Shown to the user as suggestion [change ${c.id}]. Nothing is changed until they accept it.${replacedText(c)}` : `Saved [change ${c.id}]. The user can undo it.`, ...more].join('\n');
}
/** Claude has to know when something it suggested before is gone. */
export const replacedText = (c: Proposed) => c.replaced.filter((r) => r.lost).map((r) => ` It replaced the open suggestion "${r.reason}", because only one can be open for the same days. If that is still wanted, suggest everything together again.`).join('');
/** The next change of this meal starts from what it is now. */
function forget(state: State, { plan }: App, id: string) {
  try {
    state.versions[id] = plan.meal(id).version;
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    delete state.versions[id];
  }
}

export const TOOLS = {
  log_food: tool({
    about: 'Save what the user ate or drank that is not a planned meal. It counts as eaten at once and comes off the pantry. Only what they say they had. For a planned meal use mark_meal.',
    input: z.object({
      foods: z.array(z.object({
        food: food.nullable().default(null), name: z.string().trim().min(1).nullable().default(null).describe('only for food that is in no list. It is saved without values, so it is not counted'),
        amount: z.number().positive(), unit: z.enum(UNITS).default('g').describe('pc is a piece, or a portion of a dish'), state: z.enum(STATES).nullable().default(null).describe('null: as its values are given, cooked food as cooked weight'),
      })).default([]),
      estimate: z.object({ title: z.string().min(1), kcal: z.number().nullable(), protein_g: z.number().nullable(), fat_g: z.number().nullable(), carbs_g: z.number().nullable() }).nullable().default(null).describe('instead of foods, only with numbers the user gave or agreed to'),
      role: z.string().default('Snack').describe('"Snack", or the meal it was, such as "Lunch"'),
      title: z.string().nullable().default(null).describe('what it was, in two to six words, such as "Coffee with shortbread". null for a single food, or when the role says enough'),
      time: time.nullable().default(null).describe('only if the user says when'), date: date.nullable().default(null).describe('null: today'),
    }),
    run: (i, d) => {
      const { app } = d;
      // Saved like this it would count as nothing. A usual weight is a better guess than none.
      const unweighed = i.foods.flatMap((f) => {
        const ing = f.food && f.unit !== 'g' ? app.store.everyIngredient().get(f.food) : undefined;
        return ing && ing.kcal !== null && toGrams(f.amount, f.unit, ing) === null ? [ing.name] : [];
      });
      if (unweighed.length) throw new StoreError(400, `Nothing saved: the app does not know what one piece or spoon weighs of ${list(unweighed)}. Log a usual weight in g, without peel or stone, and tell the user which weight you took`);
      const { change, id, day } = app.plan.proposeLogged({
        role: i.role, ...(i.title && { title: i.title }), ...(i.time && { time: i.time }), ...(i.date && { date: i.date }),
        foods: i.foods.map((f) => ({ ...(f.food ? which(app, f.food) : { name: f.name ?? undefined }), amount: f.amount, unit: f.unit, ...(f.state && { state: f.state }) })),
        ...(i.estimate && { title: i.estimate.title, estimate: { kcal: i.estimate.kcal, protein_g: i.estimate.protein_g, fat_g: i.estimate.fat_g, carbs_g: i.estimate.carbs_g } }),
      }, true);
      const m = app.plan.meal(id);
      d.state.versions[id] = m.version;
      const had = m.recipe.items.map((x) => `${formatFood(x.amount, x.unit, !!x.component_id)} ${m.recipe.names[x.key]}`);
      const gaps = [...new Set(m.macros.gaps.filter((g) => !g.nutrients.length || g.nutrients.some((n) => MAIN.has(n))).map((g) => g.name))];
      return done(d, change, `Ate ${had.length ? list(had) : m.title}${day.date === today() ? '' : `, ${shortDate(day.date)}`}`, [`It is meal ${id}.`, ...(gaps.length ? [`Not counted, or only in part, because values are missing: ${list(gaps)}. Say so.`] : []), dayNow(app, day.date)]);
    },
  }),

  mark_meal: tool({
    about: 'Mark a planned meal as eaten or skipped, correct amounts of a meal that is already eaten, or open it again. If other food was used than planned, first use change_meals (asked: true), then this. What they had on top goes into log_food.',
    input: z.object({
      meal: z.string().describe('id of the meal'), status: z.enum(['eaten', 'skipped', 'open']),
      amounts: z.array(z.object({ key: z.string(), amount: z.number().nonnegative().nullable().default(null).describe('in the unit shown, 0 for not eaten'), cooked_g: z.number().nonnegative().nullable().default(null).describe('instead of amount: cooked weight, for food from a weighed box') })).default([]).describe('only foods whose amount was different'),
    }),
    run: (i, d) => {
      const { plan } = d.app;
      const m = plan.meal(i.meal);
      if (i.status === 'open' && !m.eaten) throw new StoreError(400, 'It is still open');
      const data = i.status === 'open' ? null : { status: i.status, ...(i.status === 'eaten' && i.amounts.length && { amounts: i.amounts.map((a) => ({ key: a.key, ...(a.cooked_g !== null ? { cooked_g: a.cooked_g } : { amount: a.amount ?? undefined }) })) }) };
      const text = `${m.recipe.title}: ${i.status === 'open' ? 'open again' : i.status}${m.date === today() ? '' : `, ${shortDate(m.date)}`}`;
      const c = plan.propose([{ kind: 'eaten', id: m.id, base_version: m.eaten?.version ?? null, data }], text, true);
      const less = i.status === 'eaten' ? plan.lessInBox([m.id]).map((l) => `The box had only ${Math.round(l.had)} g of ${l.name} instead of ${Math.round(l.planned)} g, so that is what was saved. Tell the user.`) : [];
      forget(d.state, d.app, m.id);
      return done(d, c, text, [...less, dayNow(d.app, m.date)]);
    },
  }),

  change_meals: tool({
    about: 'Change what is planned: foods and amounts of a meal, another recipe, another day, a new meal, or remove one. For a new dish of your own choice leave its amounts out: the app works them out, so the day meets the targets. Give only what changes. All meals of one idea go into one call. Changes to more than one meal always become a suggestion. Only one suggestion is open for the same days, a newer one replaces it: if the user wants something extra and the day has to make room for it, both go into the same call.',
    input: z.object({ reason, asked, meals,
      amounts_said: z.array(food).default([]).describe('foods whose amount the user said. All other amounts of a new dish are worked out by the app'),
      kinds: z.array(z.object({ date, type: z.enum(DAY_TYPES) })).default([]).describe('only when you plan an empty day for which gym or rest is not chosen yet. Then its targets are known. Only with asked: false'),
      fits_not: z.boolean().default(false).describe('true only after the app said that a day does not fit and no other dish helps'),
    }),
    run: (i, d) => {
      const { app, state } = d;
      const { plan } = app;
      const gone = i.meals.filter((m) => m.remove);
      const rest = i.meals.filter((m) => !m.remove);
      const removing = gone.map((m): PlanChangeInput => {
        if (!m.id || !(m.id in state.versions)) throw new StoreError(400, `No meal "${m.id}"`);
        if (plan.meal(m.id).eaten) throw new StoreError(400, 'This meal is already marked as eaten or skipped. Use mark_meal');
        return { kind: 'meal', id: m.id, base_version: state.versions[m.id]!, data: null };
      });
      const named = gone.map((m) => plan.meal(m.id!));
      // An empty day is planned before the shopping: what is not at home goes on the list.
      const empties = !gone.length && rest.every((m) => !m.id && m.date && !plan.week(m.date).days.find((x) => x.date === m.date)!.meals.length);
      const result = check(app, { meals: rest }, state.versions, i.asked || empties, removing);
      const times = result.changes.flatMap((c, n): PlanChangeInput[] => {
        const at = rest[n]!.time;
        return at ? [{ kind: 'meal_time', id: c.id!, base_version: result.meals[n]!.before?.time?.version ?? null, data: { time: at } }] : [];
      });
      const ids = [...result.changes, ...removing].map((c) => c.id!);
      // Not left to Claude: more than one meal is never changed without a yes.
      const now = i.asked && !d.several && new Set([...ids, ...state.meals]).size === 1;
      const kinds = i.kinds.map(({ date, type }): PlanChangeInput => {
        const day = plan.week(date).days.find((x) => x.date === date)!;
        if (i.asked || day.type || day.meals.length) throw new StoreError(400, `"kinds" is only for an empty day without a kind. Leave out ${date}`);
        return { kind: 'day', id: date, base_version: day.version, data: { type } };
      });
      const all = [...kinds, ...result.changes, ...times, ...removing];
      const fitted = i.asked ? { changes: all, days: [], slices: [] } : plan.fit(all, i.amounts_said, true);
      if (!i.fits_not) refuseUnfit(fitted.days);
      const c = plan.propose(fitted.changes, i.reason, now, joining(d));
      if (now) state.meals.push(...ids);
      const text = [
        ...result.meals.map(({ before, after }) => `${before ? 'Changed' : 'New'}: ${after.recipe.title}, ${shortDate(after.date)}`),
        ...named.map((m) => `Removed: ${m.recipe.title}, ${shortDate(m.date)}`),
      ].join('. ');
      for (const id of now ? ids : []) forget(state, app, id);
      const days = now ? [...new Set([...result.meals.map((m) => m.after.date), ...named.map((m) => m.date)])].map((x) => dayNow(app, x)) : c.days.map((x) => `${x.date} would be: ${see(app).total(x.after)}`);
      return done(d, c, now ? text : c.reason, [...fitted.slices, ...fittedText(fitted.days), ...(i.asked && !now ? ['It became a suggestion because more than one meal changes.'] : []), ...result.missing.map((m) => `${m}. It is on the shopping list once this is saved.`), ...days]);
    },
  }),

  change_tasks: tool({
    about: 'Add, change, finish or remove tasks, such as thawing or going to the shop. A time gives a reminder on the phone.',
    input: z.object({ reason, asked, tasks: z.array(z.object({
      id: z.string().nullable().default(null).describe('null for a new task'), title: z.string().min(1).nullable().default(null).describe('null: stays'), date: date.nullable().default(null).describe('null: stays, today for a new task'), time: time.nullable().default(null).describe('null: stays'),
      status: z.enum(['open', 'done', 'dropped']).nullable().default(null).describe('dropped: not needed. null: stays'), shop: z.boolean().default(false).describe('true for a new task that means going to a shop. The app then gives it its own shopping list: what meals after it need'),
    })).min(1) }),
    run: (i, d) => {
      const { plan } = d.app;
      const olds = i.tasks.map((t) => (t.id ? plan.task(t.id) : null));
      const changes = i.tasks.map((t, n): PlanChangeInput => {
        const old = olds[n];
        if (!old && !t.title) throw new StoreError(400, 'A new task needs a title');
        return { kind: 'task', ...(old && { id: old.id, base_version: old.version }), data: { ...(t.title && { title: t.title }), ...(old ? t.date && { date: t.date } : { date: t.date ?? today(), about: t.shop ? 'shop' as const : 'prep' as const }), ...(t.time && { time: t.time }), ...(t.status && { status: t.status }) } };
      });
      // Several that were done are a fact, several that change are a new plan.
      const now = i.asked && (i.tasks.length === 1 || i.tasks.every((t) => t.id && t.status === 'done' && !t.title && !t.date && !t.time));
      const text = i.tasks.map((t, n) => `${!olds[n] ? 'New task' : t.status === 'done' ? 'Done' : t.status === 'dropped' ? 'Not needed' : 'Task changed'}: ${t.title ?? olds[n]!.title}`).join('. ');
      return done(d, plan.propose(changes, i.reason, now, joining(d)), now ? text : i.reason);
    },
  }),

  count_pantry: tool({
    about: 'Save how much of a food is really there now, when the user says so. A count replaces what the app calculated. Not for food that was just bought (bought), eaten (log_food, mark_meal) or cooked (weighed).',
    input: z.object({ counts: z.array(z.object({
      food, pack: z.number().int().positive().nullable().default(null).describe('number of the pack, if the pantry lists several. With a total over all packs, count each of them'),
      amount: z.number().nonnegative().nullable().default(null).describe('0 for none left'), unit: z.enum(['g', 'pc']).default('g'), cooked_g: z.number().nonnegative().nullable().default(null).describe('instead of amount: cooked weight left in a box'),
      level: z.enum(LEVELS).nullable().default(null).describe('instead of amount, for oil, spices and the like'), place: z.enum(PLACES).nullable().default(null).describe('null: stays'), ...by,
    })).min(1) }),
    run: (i, d) => {
      const { app, state } = d;
      const lots = app.plan.kitchen().foods.flatMap((f) => f.lots);
      const changes = i.counts.map((c): PlanChangeInput => {
        const ids = state.packs[c.food] ?? [];
        if (ids.length > 1 && !c.pack) throw new StoreError(400, `The pantry has ${ids.length} packs of "${c.food}". Say for each one, by its number, what is left`);
        const old = lots.find((l) => l.id === ids[(c.pack ?? 1) - 1]);
        if (c.pack && c.pack > 1 && !old) throw new StoreError(400, `There is no pack ${c.pack} of "${c.food}"`);
        if ([c.amount, c.cooked_g, c.level].filter((x) => x !== null).length > 1) throw new StoreError(400, 'Give only one of amount, cooked_g and level');
        const data = {
          ...(c.cooked_g !== null && { cooked_g: c.cooked_g }), ...(c.amount !== null && { amount: c.amount, unit: c.unit, level: null }), ...(c.level !== null && { level: c.level, amount: null }),
          ...(c.place && { place: c.place }), ...(c.use_by && { use_by: c.use_by, best_before: c.best_before }),
        };
        if (!Object.keys(data).length) throw new StoreError(400, 'Say what is there');
        return old ? { kind: 'stock', id: old.id, base_version: old.version, data } : { kind: 'stock', data: { ...which(app, c.food), place: 'cupboard', ...data } };
      });
      const text = `Counted: ${list(i.counts.map((c) => `${nameOf(app, c.food)} ${c.level ?? (c.cooked_g !== null ? `${c.cooked_g} g cooked` : c.amount !== null ? formatFood(c.amount, c.unit, !!app.store.everyRecipe().get(c.food)?.component) : 'updated')}`))}`;
      return done(d, app.plan.propose(changes, text, true), text, short(app));
    },
  }),

  bought: tool({
    about: 'Save food the user bought or got: new packs in the pantry, and off the shopping list.',
    input: z.object({ items: z.array(z.object({
      food: food.nullable().default(null), item: z.string().nullable().default(null).describe('id of a shopping list item that is not a food'), amount: z.number().positive().nullable().default(null).describe('total bought. null for oil, spices and the like'),
      unit: z.enum(['g', 'pc']).default('g'), place: z.enum(PLACES).nullable().default(null).describe('null: where it was last time'), ...by,
    })).min(1) }),
    run: (i, d) => {
      const { app } = d;
      const items = i.items.map((b) => {
        const kind = b.food ? which(app, b.food) : null;
        if (kind && 'component_id' in kind) throw new StoreError(400, `"${b.food}" is cooked food. Use weighed or count_pantry`);
        if (!kind && !b.item) throw new StoreError(400, 'Give a food or an item');
        return { ingredient_id: kind?.ingredient_id ?? null, shopping_id: b.item, amount: b.amount, unit: b.unit, ...(b.place && { place: b.place }), use_by: b.use_by, best_before: b.best_before };
      });
      const rows = app.plan.kitchen().items;
      const text = `Bought: ${list(i.items.map((b) => [b.amount && formatFood(b.amount, b.unit, false), (b.food && nameOf(app, b.food)) ?? rows.find((r) => r.id === b.item)?.name].filter(Boolean).join(' ')))}`;
      return done(d, app.plan.proposeBought(items), text);
    },
  }),

  shopping_list: tool({
    about: 'Put something on the shopping list, or take off an item the user added. What planned meals need is on it by itself.',
    input: z.object({
      add: z.array(z.object({ food: food.nullable().default(null), name: z.string().trim().min(1).nullable().default(null).describe('for something that is no known food'), amount: z.number().positive().nullable().default(null), unit: z.enum(['g', 'pc']).default('g'), note: z.string().default('') })).default([]),
      remove: z.array(z.string()).default([]).describe('ids of items'),
    }).refine((s) => s.add.length + s.remove.length > 0, 'give something to add or remove'),
    run: (i, d) => {
      const { app } = d;
      const { items } = app.plan.kitchen();
      const adding = i.add.map((a): PlanChangeInput => {
        const kind = a.food ? which(app, a.food) : null;
        if (kind && 'component_id' in kind) throw new StoreError(400, `"${a.food}" is cooked, not bought`);
        if (!kind && !a.name) throw new StoreError(400, 'Give a food or a name');
        const old = kind && items.find((x) => x.ingredient_id === kind.ingredient_id);
        const data = { amount: a.amount, unit: a.unit, note: a.note, wanted: true, ...(kind ? kind : { name: a.name! }) };
        return old ? { kind: 'shopping', id: old.id, base_version: old.version, data } : { kind: 'shopping', data };
      });
      const off = i.remove.map((id) => {
        const old = items.find((x) => x.id === id);
        if (!old) throw new StoreError(404, `No item "${id}" on the shopping list. What planned meals need cannot be taken off`);
        return old;
      });
      const text = [
        ...(i.add.length ? [`On the shopping list: ${list(i.add.map((a) => a.name ?? nameOf(app, a.food!)!))}`] : []),
        ...(off.length ? [`Off the shopping list: ${list(off.map((o) => o.name || nameOf(app, o.ingredient_id!)!))}`] : []),
      ].join('. ');
      return done(d, app.plan.propose([...adding, ...off.map((o): PlanChangeInput => ({ kind: 'shopping', id: o.id, base_version: o.version, data: null }))], text, true), text);
    },
  }),

  weighed: tool({
    about: 'Save cooked food that was weighed: it becomes a box in the pantry, and what went in comes off. Needs both weights.',
    input: z.object({
      food: food.describe('id of a recipe that makes storable food'), went_in: z.number().positive().describe('dry or raw weight of its main ingredient in g. For a dish: number of portions'), cooked_g: z.number().positive().describe('weight after cooking, before anything was eaten'),
      place: z.enum(PLACES).default('fridge'), use_by: date.nullable().default(null).describe('null: from the recipe'),
    }),
    run: (i, d) => {
      const { change } = d.app.plan.proposeWeighed({ component_id: i.food, basis_g: i.went_in, cooked_g: i.cooked_g, boxes: [{ cooked_g: i.cooked_g, place: i.place, use_by: i.use_by }] });
      return done(d, change, `Weighed: ${nameOf(d.app, i.food)}, ${i.cooked_g} g cooked`);
    },
  }),

  change_day: tool({
    about: 'Set whether a day is a gym or a rest day. Its targets follow. Only when the user says so.',
    input: z.object({ date, type: z.enum(DAY_TYPES) }),
    run: (i, d) => {
      const day = d.app.plan.week(i.date).days.find((x) => x.date === i.date)!;
      const text = `${shortDate(i.date)}: ${i.type} day`;
      return done(d, d.app.plan.propose([{ kind: 'day', id: i.date, base_version: day.version, data: { type: i.type } }], text, true), text, [dayNow(d.app, i.date)]);
    },
  }),

  suggest_planning: tool({
    about: 'Suggest other targets or planning rules. The user always has to accept it.',
    input: z.object({
      reason,
      rule: z.object({ old: z.string().nullable().describe('the line to replace, exactly as shown. null adds a line'), text: z.string().describe('empty removes the old line') }).nullable().default(null),
      target: z.object({ day_type: z.enum(DAY_TYPES), from_date: date.describe('first day it holds'), kcal_min: z.number().optional(), kcal_max: z.number().optional(), protein_min: z.number().optional(), protein_max: z.number().optional(), fat_min: z.number().optional(), fat_max: z.number().optional(), carbs_min: z.number().optional(), carbs_max: z.number().optional() }).nullable().default(null).describe('only the limits that change'),
    }).refine((s) => s.rule || s.target, 'give a rule or a target'),
    run: (i, d) => {
      const { plan } = d.app;
      const changes: PlanChangeInput[] = [];
      if (i.rule) {
        const { old, text } = i.rule;
        const rules = plan.rules();
        // Claude does not see every line, so it only ever touches the one it names.
        const lines = (rules?.text ?? '').split('\n').filter(Boolean);
        const at = old === null ? -1 : lines.findIndex((l) => l.replace(/\bMarco\b/g, 'the user').trim() === old.trim());
        if (old !== null && at < 0) throw new StoreError(400, 'There is no such line in the planning rules');
        if (at >= 0) lines.splice(at, 1, ...(text.trim() ? [text.trim()] : []));
        else if (text.trim()) lines.push(text.trim());
        changes.push({ kind: 'rules', id: RULES_ID, base_version: rules?.version ?? null, data: { text: lines.join('\n') } });
      }
      if (i.target) {
        const { day_type, from_date, ...given } = i.target;
        const before = plan.planning().targets.filter((t) => t.day_type === day_type && t.from_date <= from_date).sort((a, b) => a.from_date.localeCompare(b.from_date)).at(-1);
        const { kcal_min, kcal_max, protein_min, protein_max, fat_min, fat_max, carbs_min, carbs_max } = before ?? {};
        changes.push({ kind: 'target', id: `${day_type}/${from_date}`, base_version: before?.from_date === from_date ? before.version : null, data: { kcal_min, kcal_max, protein_min, protein_max, fat_min, fat_max, carbs_min, carbs_max, ...given } });
      }
      return done(d, plan.propose(changes, i.reason, false), i.reason);
    },
  }),

  settle: tool({
    about: 'Undo a change from this conversation, or accept or decline a suggestion from an earlier message, when the user says so.',
    input: z.object({ change: z.string(), what: z.enum(['undo', 'accept', 'decline']) }),
    run: ({ change, what }, { app, state, earlier }) => {
      if (!earlier.includes(change) && !(what !== 'accept' && state.changes.some((c) => c.id === change))) throw new StoreError(400, what === 'accept' && state.changes.some((c) => c.id === change) ? 'The user has not seen this suggestion yet. They have to accept it' : `There is no change "${change}" in this conversation`);
      const c = app.plan.resolve(change, what);
      for (const m of [...c.meals.map((x) => x.id), ...Object.keys(state.versions)]) forget(state, app, m);
      return { undo: 'Undone.', accept: 'Accepted and saved.', decline: 'Declined.' }[what];
    },
  }),

  read_days: tool({
    about: 'Read days that are not shown yet, past or planned, with averages for past ones. At most 14 days.',
    input: z.object({ from: date, to: date }),
    run: ({ from, to }, { app, state }) => {
      if (to < from || to > addDays(from, 13)) throw new StoreError(400, 'Give 1 to 14 days');
      const eye = see(app, state.versions);
      const { days, portions } = eye.days(from, to);
      const { average } = from < today() ? app.plan.log(from, to) : { average: null };
      const t = average?.macros.totals;
      return [
        ...days.map((d) => eye.dayText(d, portions, true)),
        ...(t ? [`Average over the ${average.days} day${plural(average.days)} that are over and fully marked: ${Math.round(t.kcal)} kcal, protein ${Math.round(t.protein_g)} g, fat ${Math.round(t.fat_g)} g, carbs ${Math.round(t.carbs_g)} g, fibre ${Math.round(t.fibre_g)} g, sodium ${Math.round(t.sodium_mg)} mg`] : []),
      ].join('\n\n');
    },
  }),

  read_recipe: tool({
    about: 'Read the foods and steps of a recipe.',
    input: z.object({ id: z.string() }),
    run: ({ id }, { app }) => see(app).recipeText(id),
  }),
};

/** Foods the app cannot place any more after a count. */
function short({ plan }: App): string[] {
  const lines = plan.kitchen().shopping.lines.filter((l) => l.why.length && l.buy);
  return lines.length ? [`Planned meals still need, not at home: ${list(lines.map((l) => `${l.name} ${formatFood(l.buy!.amount, l.buy!.unit, false)}`))}`] : [];
}

let made: Anthropic.Beta.BetaTool[] | undefined;
/** The same for every message, so it can come from the cache. */
export const toolList = (): Anthropic.Beta.BetaTool[] => (made ??= Object.entries(TOOLS).map(([name, t]) => {
  const { $schema, ...input_schema } = z.toJSONSchema(t.input, { io: 'input' });
  return { name, description: t.about, input_schema: input_schema as Anthropic.Beta.BetaTool['input_schema'] };
}));

/** Does what Claude asked for. What is wrong goes back to Claude, which can correct it. */
export function runTool(name: string, input: unknown, d: Doing): { text: string; wrong: boolean } {
  const t = Object.hasOwn(TOOLS, name) ? TOOLS[name as keyof typeof TOOLS] : null;
  if (!t) return { text: `There is no tool "${name}"`, wrong: true };
  const r = t.input.safeParse(input);
  if (!r.success) return { text: r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; '), wrong: true };
  try {
    return { text: d.tx(() => t.run(r.data, d)), wrong: false };
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    if (e.status !== 409) return { text: e.message, wrong: true };
    // The user changed it on the phone meanwhile: show what is there now.
    const eye = see(d.app, d.state.versions);
    const { days, portions } = eye.days(today(), addDays(today(), 3));
    return { text: `${e.message}\nThe plan now:\n${days.map((x) => eye.dayText(x, portions, true)).join('\n')}`, wrong: true };
  }
}

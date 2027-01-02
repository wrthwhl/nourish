// The Claude connector: the same functions as the API, described for Claude.
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { doubled, formatAmount, formatFood } from '../shared/amounts.ts';
import { addDays, dayMacros, today, type MealMacros } from '../shared/plan.ts';
import { cookText, type Along } from '../shared/prep.ts';
import { NUTRIENTS, boughtSchema, loggedSchema, extraChange, ingredientChange, kitchenChange, mealPlanChange, recipeChange, supplementChange, weighedSchema, type PlanChangeInput, type Task } from '../shared/schema.ts';
import type { Kitchen } from '../shared/stock.ts';
import { doseText, type Due } from '../shared/supplements.ts';
import { salty } from '../shared/log.ts';
import { TITLES } from './ask.ts';
import { StoreError, type Store } from './db.ts';
import { fittedText, refuseUnfit } from './fitted.ts';
import { LOG_DAYS, type ChangeView, type DayView, type MealView, type Plan, type Proposed } from './plan.ts';

const INSTRUCTIONS = `Nourish is Marco's kitchen app: recipes, components (recipes that make storable food), ingredient values and the weekly plan.
- Show Marco what you want to add or change and save only after his OK. Never delete without asking.
- Read a record before changing it and pass its version as base_version. If a save is refused as outdated, read again and keep the newer change.
- Never invent nutrition values. Leave unknown ones null and say so. Give the source.
- Macros are calculated. Do not write them into notes. Mention anything listed under gaps.
- Put {key} or {key#} in step text instead of typed amounts, so amounts scale. {key} is shown with unit and name ("100 g Orange"), {key#} with the unit ("100 g"). So never write a unit after either, or the food's name after {key}: "Blend {quark#} quark", not "Blend {quark} quark".
- Link shared batch food (cooked lentils, seared chicken) as a component instead of repeating its steps.
- Steps: give every step of a recipe its "work". Then the app puts them in order, fills the pages of cook mode and says when to wait, without you. Your part is to say what each step is:
  - One step is one job in one place, one short line that starts with what to do. The amount stands where the food is first used, and not again. How it looks when it is done goes into "hint".
  - One timer is for one job and starts where that job starts: "sear until golden, then reduce for 6 minutes" is two steps, the first without a timer. Two batches in the pan are two steps.
  - Give each step what must come before it, and the pan, pot or oven it needs. Do not force an order that cooking does not need: the app runs things side by side.
  - What is due while a timer runs belongs to that timer, as a cue. What belongs to the evening before is marked "evening". Optional things are no steps.
  - If a time, a pan or a step is missing, ask Marco. Times for cutting and mixing may be your estimate: mark them so and tell him.
- Acid (yuzu, lime) goes in per serving, never into a batch. Greens, spinach, avocado and quark dollops go in at reheat or serving. Sear mushrooms dry, first.
- Amounts of a plan: you choose the dishes, Nourish works out the amounts. Suggest new dishes without amounts, a whole day or week in one suggestion. Nourish then changes as few amounts as it can, so each day meets its targets for calories, protein, fat and carbs. How far each food may change stands in the recipe ("range", in percent). Set it for every food when you prepare a recipe, and show it to Marco with the rest. Amounts Marco said stay: name those foods in amounts_said. Food with sliced true, such as bread, is planned in whole slices: Nourish rounds what you suggest, and keeps what Marco said.
- Weekly plan: read get_plan first. It holds the targets for gym and rest days and Marco's planning rules. Follow them, and use only these targets, not remembered ones.
- Marco decides about the plan. What you come up with yourself goes in as a suggestion (suggest_plan_change). Use change_plan only for what Marco asked for directly ("put dinner with friends on Thursday") or agreed to in this chat.
${TITLES.replace('Titles of meals', '- Titles of meals:').replaceAll('\n- ', '\n  - ')}
- Tasks: what to do on a day besides meals (thaw, bake, prep, go to the shop) is a task (change_plan or suggest_plan_change, kind task), not part of the day note. A task with a time reminds Marco on his phone. Use a time only when it helps, "exact" only when minutes matter, "important" only when forgetting it does real harm. Boxes of cooked food need no task for thawing: the day before, the app itself says to take them out. When you plan, look for what needs a task: thawing raw food, long cooking, use-by dates, shop closures. The app knows no opening hours: for a shop, set a time early enough before it closes. If the task is cooking a recipe, give recipe_id, and in cook how much. The same when it turns food from a box into something to keep, such as pies filled with cooked lentils: what it makes is a component of its own (dish true, base_servings the number of pieces, the boxed food and the rest as items). Show Marco that recipe, save it, then link the task. A task that is only text keeps no food for itself: the app goes on saying that the lentils have no meal, and afterwards they are still in the fridge and the pies nowhere. Chopping and other small steps belong to the meal, not in a task. Set status done only when Marco says it is done. Mention late_tasks and ask.
- Meals have a time only when it matters (kind meal_time). start_min is when to start cooking before it: estimate it from the steps, say that it is your estimate, and let him correct it. Leave it out when he eats out.
- Stock: Marco sees it in the app as "Pantry" (fridge, freezer and cupboard). Read get_stock first. What Marco states about his stock ("3 eggs left", "the oats are finished") is saved right away with change_stock, as a new count. If it does not fit what Nourish expects, or it is unclear what he means, ask first. If he says it is only a test, save nothing.
- Dates: a use-by date ("zu verbrauchen bis", and all cooked food) is a limit, nothing is planned after it. A best-before date ("mindestens haltbar bis", best_before true) is not: the food still counts, so do not suggest buying it again or throwing it away. If past_best_before is there, tell Marco to look, smell and taste first. Never guess which kind it is: ask, or leave best_before out, then it counts as use-by.
- A fact never changes the plan by itself. Check it against what planned meals still need. If it causes a problem, say so and suggest a change or buying more.
- A planned meal only comes off the stock when it is confirmed. Set it to eaten or skipped (change_plan, kind eaten) only when Marco says so. Nourish then keeps what he ate, with the planned amounts. If something differed ("I only had half the lentils"), give it in amounts with the key of the food, in the same change or later; ate in get_plan lists the keys. That changes neither the plan nor the recipe, and the plan of an eaten meal can no longer be changed. If he had something else on top, send the whole list as foods. A meal takes what was in its box and nothing else. If the answer contains less_in_box, tell him; if he ate more, correct it with amounts. Never ask whether he ate before or after counting. If the answer contains left_now, some food was counted that same day and Nourish worked out what is probably left. Tell him these amounts ("about 107 g lentils should be left"). If he sees another amount, save it as a count. Mention open meals (open_meals) when he talks about food or shopping, and ask. Never assume.
- Ate something that was not planned ("I had a Barebells bar", "two beers at the pub"): save it right away with log_food, with the time if he says it. Nourish is his only food log: write it nowhere else. Check list_ingredients first. If Nourish does not have the food, look up the label (Migros connector, producer, retailer), show Marco the values with their source, and save it with save_ingredient after his OK, then log it. For drinks, the label is per 100 ml: enter those values, set g_per_tsp to 5, so that 1 ml counts as 1 g, and g_per_pc to the size of the can or bottle. Only when there is no label and no recipe, log it as an estimate with a title.
- Cooked food: when Marco cooked something and weighed it, save it with record_batch (dry or raw weight that went in, cooked weight that came out). It takes the ingredients off the stock and makes the boxes, so do not count those too. The cooking factor is different for every batch: never use a fixed one, and ask for the weight he did not give. Boxes from a batch show cooked grams; count them with change_stock and cooked_g. A box without a batch only has the dry or raw weight it was made from.
- Dishes in portions, such as chili: a component with dish true. Its recipe holds only what is cooked in the pot, base_servings is how many portions that makes. Plan it as an item with component_id, amount in portions, unit "pc" and state as_sold (1 = one portion), plus what is added fresh as its own items, never its single ingredients. After cooking, record_batch with basis_g = number of portions and the cooked weight of the whole pot. If something else than the recipe went in (more meat, a leftover from a box), give everything that went in as items, for the whole pot: macros and stock then follow that pot, the recipe stays as it is.
- Cook once, eat twice: when a later meal needs cooked food that an earlier meal cooks anyway (could_also_cook, for example salmon tonight and cold on Saturday), plan both together: the later meal uses the component, and the earlier one gets also_cook with its id. Cook mode then says how much goes into the pan for which meal, and asks for the weight of the rest. Never put this only into a day note. Cooked and weighed, the rest is saved with record_batch: basis_g is only the part that was put away.
- Boxes are never emptied to the gram. When stays_in_box shows a few grams, it is probably inaccuracy: plan the whole box (amount_if_box_is_empty) when you set the amount yourself. After he ate, ask whether the box is empty; if so, save that amount.
- When you tell him what to weigh for a meal, use from_boxes in get_plan (cooked grams) if it is there, otherwise the dry or raw amount to cook. Do not write cooked weights into notes. A meal item from a component can also be planned in cooked grams (state cooked).
- Shopping: get_shopping_list says what is missing. Before sending it, ask about open meals and "unsure" items, and look ahead: days after the plan, shop closures, promotions for products Marco uses. If Marco asks for something himself ("add bananas"), that is his decision: put it on the list right away with change_stock (kind shopping), never as a suggestion. If he already has enough, still add it and mention what he has. Only your own ideas go through suggest_shopping, with a reason. Use ingredient_id if Nourish has the food. A shopping trip is a task with about shop. The app puts what is missing on the last trip before the meal that needs it (trips), so fresh food is bought late. no_trip_in_time names what none brings in time: suggest a trip, another meal or another day. Without a time a trip covers dinner that day and everything later. When he has bought what is on a trip, set its task to done. Nourish's list is not his Migros list: say which one it is on, and offer to put it on Migros too.
- Supplements and medicines: read get_supplements. Each has its own dose, tick and history. Tick with change_supplements (kind intake) only what Marco says he took; "I took everything" means the daily ones of that day, not those with timing free. Timing "fat" goes with the planned meal that has the most fat, at home if possible; the app works out which (to_take in get_plan). You may suggest a better time or meal and say why, with a source; save it after his OK. Never change the dose of a medicine unless he says that his doctor or pharmacist changed it. The app checks no interactions: do not say it does. For a missed dose, side effects or a combination, give what the leaflet says with its source and point to his doctor or pharmacist. When something is stopped, set until_date, so the history stays. When he counts or gets a new pack, save count (what is there now, in total). low names what to order or renew.
- Recipes: Nourish holds the recipes. When Marco wants to cook something it does not have, look in this order: 1. his old "Kitchen recipes" page, 2. the recipe worked out in this chat, 3. a new one, saying that it is new and untested. Show it with ingredients, steps and missing values, save it with save_recipe after his OK, and link it to the planned meal (recipe_id, and take out the items that the recipe now covers). A planned dish that he has to cook or reheat should have a recipe; offer it when it is missing. Smoothies, coffees and other food without real steps need none: the app shows their ingredients as a list to tick.
- Migros: his Migros list follows the next trip in Nourish. Read it with the Migros connector, give everything on it to compare_migros_list, and show Marco what to add, change and take off as one short list. One OK is for all of it. Then set each product to "quantity" with the connector (it replaces the number, 0 takes it off) and save what worked with record_migros_list. Change nothing else there: what he put on it himself stays. Do not work out packs yourself, except for packs_unknown: look at the product, and "quantity" is then "was" minus "ours" plus the packs it takes.
  - gone: sent, but no longer there. He does not tick items off, they disappear when he buys them, so it was probably bought. Ask before you add it again. If he bought it, use record_purchase. If he took it off himself, record 0 and do not add it again unless he wants it.
  - no_product: look for a product at Migros and suggest one. After his OK save its id (migros_id) and the weight of a pack (pack_g) with save_ingredient, so he is only asked once. Then compare again. Things that are no food have no product in Nourish: record them with their shopping_id.
- Eating out or anything without a recipe or label: estimate the macros, save them as estimate, tell Marco the numbers and that they are estimated. Never use an estimate for food whose values are in Nourish, and never put estimates into ingredients.
- The plan is what is planned. Only meals marked as eaten were eaten: for those, ate and macros are what he really had. eaten_so_far is the part of the day total he has eaten.
- How a week or month went: get_log. Its averages only use the days that count (over, every meal answered, something eaten). Say how many days that were and name the ones left out. Name estimates and what is not counted. It takes 31 days at most: for longer, call it once per month and weight the averages by their number of days. Nourish starts at first_day; older days are in the old Thymer log.
- Known limit: Nourish runs on Cloudflare's free plan, meant for 10 ms of computing time per request. Some connector calls have taken up to 46 ms without being refused. If a call fails with a server error (such as 503 or Cloudflare error 1102), this may be why. For a read, try once more. For a save, read the record first to see whether it was saved. If it keeps failing, tell Marco and mention this limit instead of retrying.`;

const baseVersion = z.number().int().nullable().default(null).describe('version you read; leave out only for a new record');
const read = { readOnlyHint: true, openWorldHint: false };
const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const remove = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

function run(fn: () => unknown) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(fn()) }] };
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    return { isError: true, content: [{ type: 'text' as const, text: e.message }] };
  }
}

const rounded = (m: MealMacros) => Object.fromEntries(NUTRIENTS.map((n) => [n, Math.round(m.totals[n])]));
const gaps = (m: MealMacros) => m.gaps.map((g) => `${g.name}: ${g.reason}${g.nutrients.length && g.nutrients.length < NUTRIENTS.length ? ` (${g.nutrients.join(', ')})` : ''}`);
const amounts = (m: MealView) => m.recipe.items.map((it) => (it.amount === 0 ? `left out: ${m.recipe.names[it.key]}` : `${formatFood(it.amount, it.unit, !!it.component_id)} ${m.recipe.names[it.key]}${it.state === 'as_sold' ? '' : ` (${it.state})`}`));
/** Leaves out what is empty, so a week stays short. */
const short = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length)));
const forClaude = ({ id, version, date, role, recipe_id, servings, changes, items, estimate, note, steps, own_steps, recipe, macros, eaten, time }: MealView, { portions, rest, along }: { portions: Kitchen['cooked'] } & Pick<Kitchen, 'rest' | 'along'>) => short({
  id, version, role, title: recipe.title, recipe_id, servings, changes, items: items.map(short), estimate: estimate && short(estimate), note,
  status: eaten?.status ?? (date < today() ? 'open' : 'planned'), eaten_version: eaten?.version, time: time && short({ time: time.time, exact: time.exact, important: time.important || null, start_min: time.start_min, version: time.version }),
  ...(eaten?.status === 'eaten' ? { ate: amounts({ recipe } as MealView).map((a, i) => `${recipe.items[i]!.key}: ${a}`) } : { amounts: recipe_id ? amounts({ recipe } as MealView) : [] }), from_boxes: Object.entries(portions[id] ?? {}).map(([k, p]) => `${formatAmount(p.cooked_g, 'g')} cooked ${recipe.names[k]}`),
  stays_in_box: Object.entries(rest[id] ?? {}).map(([k, r]) => `${k}: only ${formatAmount(r.cooked_g ?? r.basis_g, 'g')}${r.cooked_g === null ? '' : ' cooked'}`),
  steps: steps?.map(short) ?? null, steps_do_not_fit: own_steps === 'unfit' ? 'these steps name a food the meal does not have, so those of the recipe count' : null,
  also_cook: (along[id] ?? []).filter((a) => a.set).map(alongText), could_also_cook: (along[id] ?? []).filter((a) => !a.set).map(alongText), macros: rounded(macros),
});
const basisText = (t: Pick<Along, 'g' | 'dish' | 'basis'>) => (t.g === null || t.dish ? '' : ` ${t.basis}`);
const alongText = (a: Along) => `${a.component_id}: ${cookText(a).replace('~', 'about ')}${basisText(a)} for ${a.meals.map((m) => `${m.title}, ${m.date}`).join(' and ')}`;
const soFar = ({ meals }: DayView) => {
  const eaten = meals.filter((m) => m.eaten?.status === 'eaten');
  return eaten.length && meals.some((m) => !m.eaten) ? { eaten_so_far: rounded(dayMacros(eaten.map((m) => m.macros))) } : {};
};
const taskForClaude = ({ created_at, updated_at, important, ...t }: Task) => short({ ...t, important: important || null });
const change = (c: ChangeView) => ({
  id: c.id, status: c.status, reason: c.reason, dates: c.dates, still_fits: c.current, other: c.other,
  meals: c.meals.map((m) => ({ id: m.id, date: m.date, before: m.before && amounts(m.before), after: m.after && amounts(m.after) })),
  day_totals: c.days.map((d) => ({ date: d.date, now: rounded(d.before.macros), then: rounded(d.after.macros), checks: d.after.checks })),
});
/** Tell Marco, or suggest again with everything in it. */
const replaced = (c: Proposed) => (c.replaced.length ? { replaced: c.replaced.map((r) => ({ reason: r.reason, still_in_this_one: !r.lost })) } : {});
const toTake = (d: Due) => short({ id: d.id, name: d.name, dose: d.dose, with_meal: d.with?.title, away_from_home: d.with?.out || null, remind_at: d.remind ? d.at : null, now_and_then: d.timing === 'free' || null, status: d.intake?.status ?? 'not ticked', intake_version: d.intake?.version });
function planForClaude(plan: Plan, date: string) {
  const { from, days, open, late, changes, portions, rest, along } = plan.weekWithPortions(date);
  const { targets, rules, changes: more } = plan.planning();
  const done = [...plan.done('plan', date), ...plan.done('targets')];
  return {
    today: today(), week_from: from, rules, targets: targets.map(({ created_at, updated_at, ...t }) => t),
    days: days.map((d) => ({
      date: d.date, type: d.type, note: d.note, ...(d.okay && { okay: 'The user said this day is fine as it is' }), version: d.version, total: rounded(d.macros), ...soFar(d), checks: d.checks, gaps: gaps(d.macros),
      most_sodium_from: d.macros.sodium.map((s) => `${s.name} ${Math.round(s.sodium_mg)} mg`), meals: d.meals.map((m) => forClaude(m, { portions, rest, along })), tasks: d.tasks.map(taskForClaude), to_take: d.take.map(toTake),
    })),
    open_meals: open, late_tasks: late.map(taskForClaude),
    changes: [...changes, ...more, ...done].map(change),
  };
}

const size = (a: { amount: number; unit: 'g' | 'pc' | (string & {}) } | null, component = false) => a && formatFood(a.amount, a.unit as 'g', component);
function stockForClaude(plan: Plan) {
  const { today: now, until, foods, open, changes, to_cook } = plan.kitchen();
  return {
    today: now, planned_until: until, open_meals: open,
    to_cook: to_cook.map((t) => ({ component_id: t.component_id, title: t.title, amount: `${cookText(t).replace('~', 'about ')}${basisText(t)}${t.g !== null ? '' : t.dish ? ', weight of a portion unknown' : `, ${t.basis} weight unknown`}`, for_meals: t.meals.map((m) => `${m.title}, ${m.date}`), ...(t.with && { [t.with.set ? 'planned_with_meal' : 'could_be_cooked_with_meal']: `${t.with.id} (${t.with.title}, ${t.with.date})` }), ...(t.task && { cooked_by_task: `${t.task.id} (${t.task.title}, ${t.task.date})` }) })),
    foods: foods.map((f) => short({
      name: f.name, ingredient_id: f.ingredient_id, component_id: f.component_id, left: f.cooked_left === null ? size(f.left, !!f.component_id) : `${formatAmount(f.cooked_left, 'g')} cooked`, [f.component?.dish ? 'portions' : 'made_from']: f.component_id && size(f.left, true), left_if_open_meals_were_eaten: size(f.if_eaten, !!f.component_id),
      planned_meals_need: f.needed.map((a) => size(a, !!f.component_id)).join(' + '), more_used_than_was_there: f.short || null, not_counted: f.unclear,
      packs: f.lots.map(({ id, version, left, unit, level, rough, counted, place, use_by, reserve, note, counted_at, too_late_for, batch, cooked_left, needed_by, best_before, date_guess, went_in }) => short({
        id, version, left: left === null ? null : size({ amount: left, unit }, !!f.component_id), not_as_in_recipe: went_in, cooked_left: cooked_left === null ? null : formatAmount(cooked_left, 'g'), batch: batch && `${batch.id}, version ${batch.version}: ${formatFood(batch.basis_g, f.component?.dish ? 'pc' : 'g', true)} gave ${formatAmount(batch.cooked_g, 'g')} on ${today(new Date(batch.cooked_at))}`,
        for_meals: f.component_id ? needed_by.map((n) => `${n.title}, ${n.date}`) : [], level, rough: rough || null, place, use_by, best_before: best_before || null, date_is_his_estimate: (date_guess && !!use_by) || null, past_best_before: (best_before && use_by! < now) || null, emergency_pack: reserve || null, note,
        [counted ? 'counted_at' : 'calculated_since']: counted_at, expires_before: too_late_for,
      })),
    })),
    changes: [...changes, ...plan.done('pantry')].map(change),
  };
}
function supplementsForClaude(plan: Plan) {
  const { today: now, supplements, changes } = plan.supplements();
  return {
    today: now,
    supplements: supplements.map(({ created_at, updated_at, days, supply, count, ...s }) => short({
      ...s, dose: doseText(s), left: supply && doseText({ amount: supply.left, unit: s.unit }), doses_left: supply?.doses, low: supply?.low || null,
      // Free ones are never missed.
      last_4_weeks: { taken: days.filter((d) => d.status === 'taken').map((d) => d.date), skipped: days.filter((d) => d.status === 'skipped').map((d) => d.date), ...(s.timing !== 'free' && { not_ticked: days.filter((d) => !d.status && d.date < now).map((d) => d.date) }) },
    })),
    changes: [...changes, ...plan.done('supplements')].map(change),
  };
}
function logForClaude(plan: Plan, from: string, to: string) {
  const { first, days, average, foods, dishes } = plan.log(from, to);
  const list = (all: typeof foods, n: number) => all.slice(0, n).map((t) => ({ name: t.name, times: t.times, kcal: Math.round(t.kcal) }));
  return {
    from, to, first_day: first,
    average_per_day: average && short({ days: average.days, macros: rounded(average.macros), contains_estimates: average.macros.estimated || null, target: average.target && short(average.target), checks: average.checks, not_counted: gaps(average.macros) }),
    days: days.filter((d) => d.state !== 'later' && !(d.state === 'empty' && (!first || d.date < first))).map((d) => short({
      date: d.date, type: d.type, counts: d.state === 'counted' ? null : `no: ${{ open: `${d.open} open meals`, today: 'not over yet', skipped: 'all skipped', empty: 'nothing logged' }[d.state as 'open']}`,
      eaten: d.state === 'empty' || d.state === 'skipped' ? null : rounded(d.macros), estimated: d.macros.estimated || null,
    })),
    foods: list(foods, 40), dishes: list(dishes, 20), most_sodium_from: salty(foods, dishes).slice(0, 10).map((t) => `${t.name} ${Math.round(t.sodium_mg)} mg`),
  };
}
function shoppingForClaude(plan: Plan, until?: string) {
  const k = plan.kitchen(until);
  return {
    today: k.today, until: k.until, open_meals: k.open,
    buy: k.shopping.lines.map((l) => short({
      name: l.name, ingredient_id: l.ingredient_id, amount: size(l.buy), estimated_from_last_batch: l.about || null, amount_if_open_meals_were_eaten: size(l.if_eaten), packs: l.packs, pack_g: l.pack_g, migros_id: l.migros_id,
      why: l.why, on_migros_list: l.sent, shopping_id: l.shopping_id, version: k.items.find((i) => i.id === l.shopping_id)?.version ?? null,
    })),
    ...(k.shopping.trips.length && { trips: k.shopping.trips.map((t) => short({ task_id: t.id, date: t.date, time: t.time, title: t.title, buy: t.lines.map((l) => l.buy ? `${l.name}: ${size(l.buy)}` : l.name) })) }),
    ...(k.shopping.no_trip.length && { no_trip_in_time: k.shopping.no_trip.map((l) => short({ name: l.name, amount: size(l.buy), why: l.why })) }),
    ...(k.shopping.asked.length && { trips_not_answered: k.shopping.asked.map((t) => ({ task_id: t.id, date: t.date, title: t.title })) }),
    unsure: k.shopping.unsure, changes: [...k.changes, ...plan.done('pantry')].map(change),
  };
}

export function mcpHandler(store: Store, plan: Plan) {
  /** Says what should be left when food was counted the same day, and what a box did not have. */
  const withLeft = (c: ChangeView, ids: string[], touched = ids) => {
    const left = ids.length && c.status === 'accepted' ? plan.leftNow(ids) : [];
    const text = (l: (typeof left)[number], a: 'left' | 'other') => `${size(l[a], l.key.startsWith('c/'))}${l.cooked ? ' cooked' : ''}`;
    const { rest, weigh } = touched.length && c.status === 'accepted' ? plan.after(touched) : { rest: [], weigh: [] };
    const less = ids.length && c.status === 'accepted' ? plan.lessInBox(ids) : [];
    return { ...change(c), ...(less.length && { less_in_box: less.map((l) => `${l.name}: the box had ${formatAmount(l.had, 'g')}, ${formatAmount(l.planned, 'g')} planned`) }), ...(rest.length && { stays_in_box: rest.map((r) => ({ meal_id: r.meal_id, key: r.key, name: r.name, only: `${formatAmount(r.g, 'g')}${r.cooked ? ' cooked' : ''}`, amount_if_box_is_empty: r.amount })) }), ...(weigh.length && { to_put_away: weigh.map(alongText) }), ...(left.length && { left_now: left.map((l) => ({ name: l.name, probably: text(l, 'left'), or: text(l, 'other') })) }) };
  };
  /** Says so when new steps of a meal name a food it does not have. */
  const checkSteps = <T extends object>(answer: T, c: ChangeView, changes: PlanChangeInput[]): T => {
    if (!changes.some((x) => x.kind === 'meal' && x.data?.steps)) return answer;
    const wrong = c.meals.filter((m) => (m.after ?? plan.meal(m.id)).own_steps === 'unfit').map((m) => m.id);
    return wrong.length ? { ...answer, correct_now: `The steps of ${wrong.join(', ')} name a food the meal does not have, so those of the recipe count. Foods from "items" are called {added_key}.` } : answer;
  };
  // Described once. Every request gets a new server, and working all this out again would take too much computing time on Cloudflare.
  const tools: ((server: McpServer) => void)[] = [];
  const tool = <S extends z.ZodObject = z.ZodObject>(name: string, about: { description: string; annotations: typeof read; inputSchema?: S }, fn: (input: z.infer<S>) => Promise<ReturnType<typeof run>>) => {
    if (about.inputSchema) describedOnce(about.inputSchema);
    tools.push((server) => void server.registerTool(name, about as { inputSchema: z.ZodObject }, fn as (input: object) => ReturnType<typeof fn>));
  };

  tool('list_recipes', { description: 'List all recipes and components (id and title).', annotations: read }, async () =>
    run(() => store.listRecipes()));

  tool('get_recipe', {
    description: 'Read one recipe with amounts, steps, version and calculated macros per serving. gaps names what could not be counted.',
    inputSchema: z.object({ id: z.string() }), annotations: read,
  }, async ({ id }) => run(() => store.viewRecipe(id)));

  tool('save_recipe', {
    description: 'Create or change a recipe. Send only the fields that change; items and steps are replaced as whole lists. Ingredients and components must exist first.',
    inputSchema: z.object({ base_version: baseVersion, recipe: recipeChange }), annotations: write,
  }, async ({ base_version, recipe }) => run(() => {
    const saved = store.saveRecipe(recipe, base_version);
    const twice = recipe.steps ? saved.steps.flatMap((s, i) => doubled(s.text, saved.names).map((d) => `step ${i + 1}: ${d}`)) : [];
    return twice.length ? { ...saved, correct_now: ['Saved, but these steps show a unit or a name twice. Correct them and save again:', ...twice] } : saved;
  }));

  tool('delete_recipe', {
    description: 'Remove a recipe. Only after Marco said yes. Refused while other recipes use it.',
    inputSchema: z.object({ id: z.string(), base_version: z.number().int() }), annotations: remove,
  }, async ({ id, base_version }) => run(() => (store.deleteRecipe(id, base_version), { deleted: id })));

  tool('list_ingredients', {
    description: 'List ingredients with values per 100 g, source, version and where they are used. Check here before creating one, to avoid duplicates.',
    inputSchema: z.object({ search: z.string().optional().describe('part of the name') }), annotations: read,
  }, async ({ search }) => run(() => {
    const q = search?.toLowerCase();
    return store.listIngredients().filter((i) => !q || i.name.toLowerCase().includes(q) || i.id.includes(q));
  }));

  tool('save_ingredient', {
    description: 'Create or change an ingredient. Send only the fields that change.',
    inputSchema: z.object({ base_version: baseVersion, ingredient: ingredientChange }), annotations: write,
  }, async ({ base_version, ingredient }) => run(() => store.saveIngredient(ingredient, base_version)));

  tool('delete_ingredient', {
    description: 'Remove an ingredient. Only after Marco said yes. Refused while a recipe uses it.',
    inputSchema: z.object({ id: z.string(), base_version: z.number().int() }), annotations: remove,
  }, async ({ id, base_version }) => run(() => (store.deleteIngredient(id, base_version), { deleted: id })));

  tool('get_plan', {
    description: 'Read the week that contains a date: meals with amounts and macros, tasks and times, day totals against the targets, planning rules, open suggestions and your earlier changes. Meals and days carry the version needed for a change.',
    inputSchema: z.object({ date: z.iso.date().optional().describe('any day of the week; default today') }), annotations: read,
  }, async ({ date }) => run(() => planForClaude(plan, date ?? today())));

  tool('get_log', {
    description: `What Marco really ate in a period: each day, the average per day against the targets, days left out and why, most frequent foods and dishes, main sodium sources. At most ${LOG_DAYS} days. For reports and questions like "how was last week". For single meals use get_plan.`,
    inputSchema: z.object({ from: z.iso.date(), to: z.iso.date().optional().describe('last day; default 6 days after from') }), annotations: read,
  }, async ({ from, to }) => run(() => logForClaude(plan, from, to ?? addDays(from, 6))));

  const changeInput = z.object({
    reason: z.string().min(1).describe('one short sentence, shown to Marco'),
    changes: z.array(mealPlanChange).min(1).describe('saved together or not at all'),
  });
  const suggestInput = changeInput.extend({
    amounts_said: z.array(z.string()).default([]).describe('ids of foods whose amount Marco said. They stay as they are'),
    fits_not: z.boolean().default(false).describe('true only after Nourish said that a day does not fit and no other dish helps'),
  });
  tool('suggest_plan_change', {
    description: 'Suggest changes to meals, their times, tasks, days (gym or rest, note), targets or planning rules (not for confirming meals). Nothing changes until Marco accepts. Only one suggestion is open for the same days: a newer one replaces it, so put everything into one. For a new dish leave its amounts out: Nourish works them out, so each day meets its targets, and says what it took (fitted). If no amounts do, nothing is suggested yet: choose another dish. Returns the effect on the day totals and what it replaced.',
    inputSchema: suggestInput, annotations: write,
  }, async ({ reason, changes, amounts_said, fits_not }) => run(() => {
    const fitted = plan.fit(changes, amounts_said);
    if (!fits_not) refuseUnfit(fitted.days);
    const c = plan.propose(fitted.changes, reason, false);
    const how = [...fitted.slices, ...fittedText(fitted.days)];
    return { ...checkSteps(change(c), c, changes), ...(how.length && { fitted: how }), ...replaced(c) };
  }));

  tool('change_plan', {
    description: 'Change the plan now, or confirm a meal and correct what he ate (kind eaten). Only for what Marco asked for directly or agreed to in this chat, otherwise use suggest_plan_change. Marco sees it marked as your change and can undo it.',
    inputSchema: changeInput, annotations: write,
  }, async ({ reason, changes }) => run(() => {
    const c = plan.propose(changes, reason, true);
    return checkSteps(withLeft(c, changes.flatMap((x) => (x.kind === 'eaten' && x.data?.status === 'eaten' ? [x.id] : [])), changes.flatMap((x) => ((x.kind === 'meal' || x.kind === 'eaten') && x.data && x.id ? [x.id] : []))), c, changes);
  }));

  tool('log_food', {
    description: 'Save food Marco ate that was not planned (a bar, a beer, a snack, a meal out as an estimate). It counts as eaten at once and comes off the stock. Only what he says he ate. For a planned meal use change_plan (kind eaten). Returns the day so far. Marco can undo it.',
    inputSchema: loggedSchema, annotations: write,
  }, async (input) => run(() => {
    const { change: c, id, day } = plan.proposeLogged(input);
    return { ...withLeft(c, [id]), day: { date: day.date, total: rounded(day.macros), ...soFar(day), checks: day.checks, gaps: gaps(day.macros), ate: amounts(day.meals.find((m) => m.id === id)!) } };
  }));

  tool('resolve_plan_change', {
    description: 'Accept or decline an open suggestion, or undo a change you made. Only after Marco said so.',
    inputSchema: z.object({ id: z.string(), action: z.enum(['accept', 'decline', 'undo']) }), annotations: write,
  }, async ({ id, action }) => run(() => change(plan.resolve(id, action))));

  tool('get_stock', {
    description: 'What Marco has at home: amounts left, use-by dates, what planned meals still need, past meals not confirmed yet, and cooked food that no box covers (to_cook), which he can cook in a prep session in the app. Read this first for any question about food at home.', annotations: read,
  }, async () => run(() => stockForClaude(plan)));

  tool('get_supplements', {
    description: 'Supplements and medicines Marco takes: dose, when, what is left, and what he ticked in the last 4 weeks.', annotations: read,
  }, async () => run(() => supplementsForClaude(plan)));

  tool('change_supplements', {
    description: 'Add or change a supplement or medicine (kind supplement), or tick what Marco says he took (kind intake). Only what he said or agreed to in this chat. A medicine dose only when his doctor or pharmacist changed it. Marco can undo it.',
    inputSchema: z.object({ reason: changeInput.shape.reason, changes: z.array(supplementChange).min(1).describe('saved together or not at all') }), annotations: write,
  }, async ({ reason, changes }) => run(() => change(plan.propose(changes, reason, true))));

  tool('get_shopping_list', {
    description: 'What to buy for the planned meals, minus the stock, plus staples running low and extras. "unsure" names food that could not be counted: ask Marco about it.',
    inputSchema: z.object({ until: z.iso.date().optional().describe('last day to cover; default everything planned') }), annotations: read,
  }, async ({ until }) => run(() => shoppingForClaude(plan, until)));

  tool('change_stock', {
    description: 'Save what Marco said about his stock (a count, a new pack, a use-by date, a level) or about the shopping list (an extra he asked for). Saving an amount is a new count and replaces the calculated one. If he counted several packs of a food, send all of them together. Marco can undo it.',
    inputSchema: z.object({ reason: changeInput.shape.reason, changes: z.array(kitchenChange).min(1).describe('saved together or not at all') }), annotations: write,
  }, async ({ reason, changes }) => run(() => change(plan.propose(changes, reason, true))));

  tool('compare_migros_list', {
    description: 'What has to change on Marco\'s Migros list so that it fits his next shopping trip, in packs. Give everything that is on that list now. Saves and sends nothing. "quantity" is what to set the product to, what Marco put there himself is included and stays.',
    inputSchema: z.object({ on_list: z.array(z.object({ migros_id: z.string().describe('product id from the Migros connector'), quantity: z.number().int().nonnegative() })).describe('empty only if the Migros list is empty') }), annotations: read,
  }, async ({ on_list }) => run(() => {
    const { trip, no_product, packs_unknown, ...v } = plan.migros(on_list);
    return short({
      next_trip: trip ?? 'none planned, so this is everything that is missing', ...v, open_meals: plan.kitchen().open,
      no_product: no_product.map((n) => short({ ...n, amount: size(n.amount) })), packs_unknown: packs_unknown.map((n) => ({ ...n, amount: size(n.amount) })),
    });
  }));

  tool('record_migros_list', {
    description: 'After the Migros list was changed: how many packs of each food are on it for Nourish now ("ours" from compare_migros_list), 0 when it was taken off. Only what the Migros connector confirmed. Marco can undo it.',
    inputSchema: z.object({ items: z.array(z.object({ ingredient_id: z.string().optional(), shopping_id: z.string().optional().describe('only for an item without an ingredient_id'), packs: z.number().int().nonnegative() }).refine((i) => i.ingredient_id || i.shopping_id, 'give ingredient_id or shopping_id')).min(1) }), annotations: write,
  }, async ({ items }) => run(() => change(plan.sentToMigros(items))));

  tool('record_batch', {
    description: 'Marco cooked a component (lentils, chicken, chili) and weighed it: dry or raw weight in (for a dish the number of portions), cooked weight out. Makes the boxes and takes the ingredients off the stock. The component must exist as a recipe. Marco can undo it.',
    inputSchema: weighedSchema.omit({ id: true }), annotations: write,
  }, async (batch) => run(() => {
    const { change: c, id } = plan.proposeWeighed(batch);
    return withLeft(c, [id]);
  }));

  tool('suggest_shopping', {
    description: 'Your own ideas for extra shopping items, for example a promotion or food for the days after the plan. They are on the list only after Marco accepts. Not for something he asked for: use change_stock.',
    inputSchema: z.object({ reason: changeInput.shape.reason, changes: z.array(extraChange).min(1) }), annotations: write,
  }, async ({ reason, changes }) => run(() => { const c = plan.propose(changes, reason, false); return { ...change(c), ...replaced(c) }; }));

  tool('record_purchase', {
    description: 'Put what Marco bought into the stock and take it off the shopping list. Only what he says he bought or what is on his receipt. Give the amount in g or pieces, the place for new food, and the date on the pack if known, with best_before true if it is a best-before date.',
    inputSchema: z.object({ items: z.array(boughtSchema).min(1) }), annotations: write,
  }, async ({ items }) => run(() => change(plan.proposeBought(items))));

  tool('export_plan', { description: 'For the backup script only: the whole plan and stock as stored. Use get_plan to read it.', annotations: read }, async () =>
    run(() => plan.export()));

  return createMcpHandler(() => {
    const server = new McpServer({ name: 'nourish', version: '0.1.0' }, { instructions: INSTRUCTIONS });
    for (const add of tools) add(server);
    return server;
  });
}

/** Keeps the description of the input that Claude reads. */
function describedOnce(schema: z.ZodObject) {
  const standard = schema['~standard'];
  let json: Record<string, unknown> | undefined;
  Object.defineProperty(schema, '~standard', { value: { ...standard, jsonSchema: { ...standard.jsonSchema, input: (o: Parameters<typeof standard.jsonSchema.input>[0]) => (json ??= standard.jsonSchema.input(o)) } } });
}

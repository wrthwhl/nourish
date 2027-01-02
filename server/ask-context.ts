// What Claude gets to see, as plain text. Supplements and medicines never belong in here.
import type { Ingredient } from '../shared/schema.ts';
import { formatAmount, formatFood } from '../shared/amounts.ts';
import { isDish, measure, recipeMacros, type Totals } from '../shared/macros.ts';
import { addDays, monday, today } from '../shared/plan.ts';
import type { Food, Portion } from '../shared/stock.ts';
import type { Store } from './db.ts';
import type { DayView, MealView, Plan } from './plan.ts';
import { StoreError } from './tables.ts';

export type App = { store: Store; plan: Plan };
/** Days shown from the day of the meal on, or from today. */
const DAYS = 4;
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit' });

/** Leaves out every text that names a supplement or medicine. */
export function withoutSupplements(names: string[]): (text: string) => string {
  const escape = (w: string) => w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  const words = names.flatMap((n) => {
    const w = n.toLowerCase().split(/[\s-]+/).filter(Boolean);
    // Also short names: "Vitamin D" and the first word alone. Rather one note too many left out than one too few.
    return [w.join(' '), w.slice(0, 2).join(' '), ...(w[0] && w[0].length > 3 ? [w[0]] : [])].filter(Boolean);
  }).map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(w)}(?![\\p{L}\\p{N}])`, 'u'));
  return (text) => {
    const plain = text.toLowerCase().replace(/[\s-]+/g, ' ');
    return /supplement|medicine|medicament|medication|vitamin|omega\W?\d|\b(tablet|capsule|softgel|pill)s?\b/.test(plain) || words.some((w) => w.test(plain)) ? '' : text;
  };
}

const macros = (t: Totals) => `${Math.round(t.kcal)} kcal, protein ${Math.round(t.protein_g)} g, fat ${Math.round(t.fat_g)} g, carbs ${Math.round(t.carbs_g)} g`;
const weekday = (date: string) => new Date(`${date}T12:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });

/** One line for each food of a meal: its key, amount, name and id. */
function foods(m: MealView, portions: Record<string, Portion> = {}): string[] {
  return m.recipe.items.map((i) => {
    const cooked = portions[i.key];
    const amount = i.amount === 0 ? 'left out' : `${formatFood(i.amount, i.unit, !!i.component_id)}${i.unit === 'g' && i.state !== 'as_sold' ? ` ${i.state}` : ''}${cooked && i.state !== 'cooked' && i.unit === 'g' ? ` (= ${formatAmount(cooked.cooked_g, 'g')} cooked)` : ''}`;
    return `${i.key}: ${amount}, ${m.recipe.names[i.key]} [${i.component_id ?? i.ingredient_id}]`;
  });
}

const there = (f: Food) => f.lots.filter((l) => (l.left === null ? l.level !== 'empty' : l.left > 0.5 || (l.unit === 'pc' && l.left > 0.01)));
/** With `numbers`, several packs are numbered, so that one of them can be named. */
function pantry(f: Food, numbers = false): string | null {
  const lots = there(f);
  const packs = lots.map((l, n) => {
    const size = l.cooked_left !== null && f.component?.dish ? `${formatFood(l.left!, 'pc', true)} (${formatAmount(l.cooked_left, 'g')} cooked)`
      : l.cooked_left !== null ? `${formatAmount(l.cooked_left, 'g')} cooked (made from ${formatAmount(l.left!, 'g')} ${f.component?.basis})` : l.left === null ? (l.level === 'low' ? 'running low' : 'have it') : formatFood(l.left, l.unit!, !!f.component_id);
    const late = l.use_by && l.use_by < today();
    return (numbers && lots.length > 1 ? `pack ${n + 1}: ` : '') + [size, l.place, l.use_by && `${l.best_before ? 'best before' : 'use by'}${l.date_guess ? ' about (own estimate)' : ''} ${l.use_by}${late ? (l.best_before ? ' (over, but may still be good)' : ' (OVER)') : ''}`, l.reserve && 'EMERGENCY PACK',
      f.component && l.needed_by.length && `for ${l.needed_by.map((n) => n.date).join(', ')}`].filter(Boolean).join(', ');
  });
  if (!packs.length) return null;
  const need = f.needed.map((a) => formatFood(a.amount, a.unit, !!f.component_id)).join(' + ');
  return `${f.name} [${f.component_id ?? f.ingredient_id}]: ${packs.join(' | ')}${need ? `; planned meals need ${need}` : ''}`;
}

export type Context = { text: string; /** Versions of the meals shown, to notice changes made meanwhile. */ versions: Record<string, number> };

/** The kitchen in words. `versions` fills up with the meals that were described. */
export function see({ store, plan }: App, versions: Context['versions'] = {}) {
  const clean = withoutSupplements(plan.supplements().supplements.map((s) => s.name));
  const note = (label: string, text: string) => (clean(text).trim() ? [`${label}: ${clean(text).trim()}`] : []);
  const look = { ingredient: (id: string) => store.everyIngredient().get(id), recipe: (id: string) => store.everyRecipe().get(id) };

  /** All days from one to another, with the cooked weights of their food. */
  const days = (from: string, to: string) => {
    const weeks = [plan.weekWithPortions(from)];
    while (weeks.at(-1)!.days.at(-1)!.date < to) weeks.push(plan.weekWithPortions(addDays(weeks.at(-1)!.days.at(-1)!.date, 1)));
    const portions = Object.assign({}, ...weeks.map((w) => w.portions)) as Record<string, Record<string, Portion>>;
    return { portions, days: weeks.flatMap((w) => w.days).filter((d) => d.date >= from && d.date <= to) };
  };
  const targets = (d: DayView) => {
    const range = (n: 'kcal' | 'protein' | 'fat' | 'carbs') => { const [a, b] = [d.target![`${n}_min`], d.target![`${n}_max`]]; return a === null && b === null ? [] : [`${n} ${a ?? 'up'} to ${b ?? 'open'}`]; };
    return d.target ? [`Targets: ${(['kcal', 'protein', 'fat', 'carbs'] as const).flatMap(range).join(', ')}`] : [];
  };
  const total = (d: DayView) => `Planned and eaten so far: ${macros(d.macros.totals)}${d.macros.estimated ? ' (partly estimated)' : ''}`;
  /** `more` adds what the user can also talk about: times and tasks. */
  const dayText = (d: DayView, portions: Record<string, Record<string, Portion>>, more = false): string => [
    `${weekday(d.date)} ${d.date}${d.date === today() ? ' (today)' : ''}, ${d.type ? `${d.type} day` : 'type of day not chosen'}${d.okay ? '. The user said the day is fine as it is' : ''}`,
    ...note('Note', d.note),
    ...targets(d),
    total(d),
    ...d.meals.map((m) => {
      versions[m.id] = m.version;
      const list = m.estimate && !m.recipe.items.length ? 'eaten out, estimated' : foods(m, portions[m.id]).join('; ');
      return `- ${clean(m.role) || 'Meal'} [meal ${m.id}]${m.recipe.title === m.role ? '' : ` "${clean(m.recipe.title)}"`}${m.recipe_id ? ` recipe ${m.recipe_id}` : ''}${more && m.time ? ` at ${m.time.time}` : ''}, ${m.eaten?.status ?? 'planned'}: ${macros(m.macros.totals)}. ${list}`;
    }),
    ...(more ? d.tasks.flatMap((t) => (clean(t.title) ? [`- Task [task ${t.id}] "${t.title}"${t.time ? ` at ${t.time}` : ''}, ${t.status}`] : [])) : []),
  ].join('\n');

  /** Suggestions that wait for a yes. They are not in the plan yet. */
  const open = (): string[] => {
    const list = plan.suggestions().filter((c) => c.current).map((c) => [
      `- "${clean(c.reason)}"`,
      ...c.meals.map((m) => `  ${m.date} ${clean((m.after ?? m.before)!.recipe.title)}: ${m.after ? foods(m.after).join('; ') || 'estimated' : 'taken out'}`),
      ...c.other.filter(clean).map((o) => `  ${o}`),
    ].join('\n'));
    const why = { day: 'not on that day', dish: 'not this dish for now, on any day', none: 'no reason given' };
    const noes = plan.noes().filter((n) => clean(n.dish)).map((n) => `- "${clean(n.dish)}" on ${n.date}: ${why[n.why ?? 'none']}`);
    return [...(list.length ? [`# Open suggestions, not accepted yet\n${list.join('\n')}`] : []), ...(noes.length ? [`# The user said no to this. Do not suggest it again, unless they ask for it\n${noes.join('\n')}`] : [])];
  };

  const perAmount = (i: Ingredient) => {
    const all = (['kcal', 'protein_g', 'fat_g', 'carbs_g'] as const).map((n) => [n.replace('_g', ''), i[n]] as const);
    return `${all.every(([, v]) => v === null) ? 'values unknown' : `${all.map(([n, v]) => `${n} ${v ?? 'unknown'}`).join(', ')} per 100 g ${i.values_state}`}${i.g_per_pc ? `, 1 ${i.sliced ? 'slice' : 'piece'} = ${i.g_per_pc} g${i.sliced ? ', planned in whole slices' : ''}` : ''}`;
  };
  const values = (known: Set<string>) => [...known].sort().flatMap((id) => {
    const [r, i] = [look.recipe(id), look.ingredient(id)];
    const by = r && measure(r);
    if (r && by) {
      const { totals } = recipeMacros(r, look);
      const per = by.unit === 'pc' ? 1 : 100;
      return [`${id}: ${macros(Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, (v / by.size) * per])) as Totals)} per ${isDish(r) ? 'portion' : `100 g ${by.state}`}`];
    }
    return i ? [`${id}: ${perAmount(i)}`] : [];
  });
  /** Food at home and in these days. */
  const known = (all: Food[], shown: DayView[]) => new Set([...all.filter((f) => pantry(f)).map((f) => f.component_id ?? f.ingredient_id!), ...shown.flatMap((d) => d.meals).flatMap((m) => m.recipe.items.map((i) => i.component_id ?? i.ingredient_id!))]);

  const stepsText = (steps: MealView['recipe']['steps']) => (steps.length ? ['Steps:', ...steps.flatMap((s) => (clean(s.text) ? [`- ${s.title} (${s.phase}${s.timer_s ? `, timer ${s.timer_s} s` : ''}): ${s.text}`] : []))].join('\n') : 'No steps');
  const mealText = (meal: MealView, head: string) => [
    `# ${head}: ${clean(meal.role) || 'Meal'} [meal ${meal.id}] on ${meal.date}`,
    ...(meal.recipe_id ? [`Recipe "${clean(meal.recipe.title)}" [${meal.recipe_id}]`] : ['No recipe']),
    ...note('Note of the meal', meal.note), ...note('Notes of the recipe', (meal.recipe_id && look.recipe(meal.recipe_id)?.notes) || ''),
    'Foods, by key:', ...foods(meal, meal.recipe.cooked),
    stepsText(meal.recipe.steps),
  ].join('\n');
  const recipeText = (id: string) => {
    const r = store.viewRecipe(id);
    const names = (i: (typeof r.items)[number]) => (i.component_id ? look.recipe(i.component_id)?.title : look.ingredient(i.ingredient_id!)?.name) ?? i.key;
    return [
      `Recipe "${clean(r.title)}" [${r.id}], for ${r.base_servings} ${r.base_servings === 1 ? 'serving' : 'servings'}`, ...note('Notes', r.notes),
      `One serving: ${macros(r.macros_per_serving.totals)}`,
      'Foods, by key:', ...r.items.map((i) => `${i.key}: ${formatFood(i.amount, i.unit, !!i.component_id)}${i.unit === 'g' && i.state !== 'as_sold' ? ` ${i.state}` : ''}, ${names(i)} [${i.component_id ?? i.ingredient_id}]`),
      stepsText(r.steps as MealView['recipe']['steps']),
    ].join('\n');
  };
  const now = () => `Now: ${weekday(today())} ${today()}, ${clock.format(new Date())}`;
  const rules = () => `# Planning rules of the user\n${(plan.rules()?.text ?? 'none').replace(/\bMarco\b/g, 'the user').split('\n').map(clean).filter(Boolean).join('\n')}`;
  const recipes = () => `# Recipes\n${store.listRecipes().map((r) => `${r.id}: ${clean(r.title)}`).join('\n')}`;
  return { clean, look, stepsText, days, dayText, targets, total, values, perAmount, known, mealText, recipeText, open, now, rules, recipes, versions };
}

/** What Claude sees when the app asks by itself. With a meal, that one is shown in full. */
export function askContext(app: App, meal_id: string | null): Context {
  const { plan } = app;
  const eye = see(app);
  const meal = meal_id === null ? null : plan.meal(meal_id);
  const from = meal && meal.date < today() ? meal.date : today();
  const { days, portions } = eye.days(from, addDays(meal && meal.date > from ? meal.date : from, DAYS - 1));
  const kitchen = plan.kitchen();
  // Claude has to keep the steps that still fit, so it has to see them.
  const steps = days.flatMap((d) => d.meals).filter((m) => !m.eaten && m.id !== meal_id).flatMap((m) => {
    const its = m.own_steps === 'used' ? m.steps! : (m.recipe_id && eye.look.recipe(m.recipe_id)?.steps) || [];
    return its.length ? [`[meal ${m.id}] ${eye.stepsText(its as MealView['recipe']['steps'])}`] : [];
  });
  const open = eye.open();
  return {
    versions: eye.versions,
    text: [
      eye.now(), eye.rules(),
      `# Plan\n${days.map((d) => eye.dayText(d, portions)).join('\n\n')}`,
      ...(steps.length ? [`# Steps of the planned meals\n${steps.join('\n')}`] : []),
      ...open,
      `# Pantry\n${kitchen.foods.flatMap((f) => pantry(f) ?? []).join('\n')}`,
      `# Values\n${eye.values(eye.known(kitchen.foods, days)).join('\n')}`,
      eye.recipes(),
      ...(meal ? [eye.mealText(meal, 'The meal the user asks about')] : []),
    ].join('\n\n'),
  };
}

/** The page that is open while the user talks, and the text of the step when cooking. */
export type Screen = { path: string; step: string };
/** `packs`: ids of the packs of each food, in the order shown. */
export type TalkContext = Context & { packs: Record<string, string[]> };

/** What Claude sees when the user talks to it, on any page: like askContext, and what can be changed besides meals. */
export function talkContext(app: App, screen: Screen): TalkContext {
  const { store, plan } = app;
  const eye = see(app);
  const { clean } = eye;
  const [, section, id = '', more] = decodeURI(screen.path).split('/');
  const cooking = screen.path.endsWith('/cook');
  const gone = 'The page the user has open no longer exists.';
  const open = <T>(read: () => T): T | null => {
    try {
      return read();
    } catch (e) {
      if (e instanceof StoreError && e.status === 404) return null;
      throw e;
    }
  };
  const meal = section === 'meal' ? open(() => plan.meal(id)) : null;
  const kitchen = plan.kitchen();
  const near = eye.days(today(), addDays(today(), DAYS - 1));
  // The open day may be another one.
  const other = [meal?.date, section === 'day' && /^\d{4}-\d\d-\d\d$/.test(id) ? id : undefined].find((d) => d && !near.days.some((x) => x.date === d));
  const far = other ? eye.days(other, other) : { days: [], portions: {} };
  // So is the rest of an open week, for planning what is empty in it.
  const week = section === 'plan' && /^\d{4}-\d\d-\d\d$/.test(id) ? addDays(monday(id), 6) : section === 'plan' ? addDays(monday(today()), 6) : '';
  const then = addDays(today(), DAYS);
  const coming = week >= then ? eye.days(monday(week) > then ? monday(week) : then, week) : { days: [], portions: {} };
  const days = [...far.days, ...near.days, ...coming.days].sort((a, b) => a.date.localeCompare(b.date));
  const portions = { ...far.portions, ...near.portions, ...coming.portions };
  const packs: TalkContext['packs'] = {};
  for (const f of kitchen.foods) if (f.lots.length) packs[(f.component_id ?? f.ingredient_id)!] = (there(f).length ? there(f) : f.lots).map((l) => l.id);
  const known = eye.known(kitchen.foods, days);
  const rest = store.listIngredients().filter((i) => !known.has(i.id) && clean(i.name));
  const step = clean(screen.step) ? ` right now and is at this step: "${clean(screen.step)}". The steps before it are done` : cooking ? ' right now' : '';

  const page = () => {
    if (section === 'meal') return meal ? `${eye.mealText(meal, 'The meal the user has open')}${cooking ? `\nThe user is cooking this meal${step}.` : ''}` : gone;
    if (section === 'r' && id) {
      const text = open(() => eye.recipeText(id));
      return text ? `# The user has this recipe open\n${text}${cooking ? `\nThe user is cooking it${step}.` : ''}` : gone;
    }
    if (section === 'food' || (section === 'ingredients' && id)) {
      const food = section === 'food' ? [id, more].filter(Boolean).join('/') : id;
      const f = kitchen.foods.find((x) => x.key === food || x.ingredient_id === food);
      const name = f?.name ?? eye.look.ingredient(food)?.name ?? eye.look.recipe(food.replace(/^\w\//, ''))?.title;
      return name && clean(name) ? `# The user has this food open: ${name} [${f?.component_id ?? f?.ingredient_id ?? food.replace(/^\w\//, '')}]` : gone;
    }
    if (section === 'day') return `# The user has the day ${id} open`;
    if (section === 'plan') return `# The user has the plan of the week with ${id || today()} open`;
    if (section === 'shopping') return '# The user has the shopping list open';
    if (section === 'prep') return `# The user has the page for cooking ahead open${cooking ? ` and is cooking${step}` : ''}`;
    if (section === 'stock') return '# The user has the pantry open';
    return '';
  };
  const lines = kitchen.shopping.lines.flatMap((l) => (clean(l.name) ? [`${l.name}${l.ingredient_id ? ` [${l.ingredient_id}]` : ''}${l.buy ? `: ${formatFood(l.buy.amount, l.buy.unit, false)}` : ''}${l.shopping_id ? ` [item ${l.shopping_id}]` : ''}`] : []));
  const { trips, no_trip } = kitchen.shopping;
  const named = (list: { name: string }[]) => list.map((l) => l.name).filter(clean).join(', ') || 'nothing';
  const byTrip = !trips.length ? '' : `\nBy shopping trip:\n${trips.map((t) => `[task ${t.id}] ${t.date}${t.time ? ` ${t.time}` : ''}: ${named(t.lines)}`).join('\n')}${no_trip.length ? `\nNo trip brings this in time: ${no_trip.filter((l) => clean(l.name)).map((l) => `${l.name} for ${l.why.join(', ')}`).join('; ')}` : ''}`;
  const text = [
    eye.now(), eye.rules(),
    `# Plan\n${days.map((d) => eye.dayText(d, portions, true)).join('\n\n')}`, ...eye.open(),
    ...(kitchen.open.length ? [`# Past meals not marked as eaten or skipped yet\n${kitchen.open.map((m) => `[meal ${m.id}] ${clean(m.role)}, ${m.date}: ${clean(m.title)}`).join('\n')}`] : []),
    `# Pantry\n${kitchen.foods.flatMap((f) => pantry(f, true) ?? []).filter(clean).join('\n')}`,
    `# Shopping list\n${lines.join('\n') || 'empty'}${byTrip}`,
    `# Values\n${eye.values(known).join('\n')}`,
    `# Other foods the app knows, not at home\n${rest.map((i) => `${i.name} [${i.id}]: ${eye.perAmount(i)}`).join('\n') || 'none'}`,
    eye.recipes(), page(),
  ].filter(Boolean).join('\n\n');
  return { text, versions: eye.versions, packs };
}

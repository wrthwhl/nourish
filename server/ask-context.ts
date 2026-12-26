// What Claude gets to see when it is asked about a meal, as plain text. Supplements and medicines never belong in here.
import { formatAmount, formatFood } from '../shared/amounts.ts';
import { isDish, measure, recipeMacros, type Totals } from '../shared/macros.ts';
import { addDays, today } from '../shared/plan.ts';
import type { Food, Portion } from '../shared/stock.ts';
import type { Store } from './db.ts';
import type { DayView, MealView, Plan } from './plan.ts';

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

function pantry(f: Food): string | null {
  const packs = f.lots.filter((l) => (l.left === null ? l.level !== 'empty' : l.left > 0.5 || (l.unit === 'pc' && l.left > 0.01))).map((l) => {
    const size = l.cooked_left !== null ? `${formatAmount(l.cooked_left, 'g')} cooked (made from ${formatAmount(l.left!, 'g')} ${f.component?.basis})` : l.left === null ? (l.level === 'low' ? 'running low' : 'have it') : formatFood(l.left, l.unit!, !!f.component_id);
    const late = l.use_by && l.use_by < today();
    return [size, l.place, l.use_by && `${l.best_before ? 'best before' : 'use by'} ${l.use_by}${late ? (l.best_before ? ' (over, but may still be good)' : ' (OVER)') : ''}`, l.reserve && 'EMERGENCY PACK',
      f.component && l.needed_by.length && `for ${l.needed_by.map((n) => n.date).join(', ')}`].filter(Boolean).join(', ');
  });
  if (!packs.length) return null;
  const need = f.needed.map((a) => formatFood(a.amount, a.unit, !!f.component_id)).join(' + ');
  return `${f.name} [${f.component_id ?? f.ingredient_id}]: ${packs.join(' | ')}${need ? `; planned meals need ${need}` : ''}`;
}

export type Context = { text: string; /** Versions of the meals shown, to notice changes made meanwhile. */ versions: Record<string, number> };

export function askContext({ store, plan }: App, meal_id: string | null): Context {
  const clean = withoutSupplements(plan.supplements().supplements.map((s) => s.name));
  const note = (label: string, text: string) => (clean(text).trim() ? [`${label}: ${clean(text).trim()}`] : []);
  const meal = meal_id === null ? null : plan.meal(meal_id);
  const from = meal && meal.date < today() ? meal.date : today();
  const to = addDays(meal && meal.date > from ? meal.date : from, DAYS - 1);
  const weeks = [plan.weekWithPortions(from)];
  if (weeks[0]!.days.at(-1)!.date < to) weeks.push(plan.weekWithPortions(to));
  const portions = Object.assign({}, ...weeks.map((w) => w.portions)) as Record<string, Record<string, Portion>>;
  const days = weeks.flatMap((w) => w.days).filter((d) => d.date >= from && d.date <= to);
  const versions: Context['versions'] = {};

  const dayText = (d: DayView): string => {
    const range = (n: 'kcal' | 'protein' | 'fat' | 'carbs') => { const [a, b] = [d.target![`${n}_min`], d.target![`${n}_max`]]; return a === null && b === null ? [] : [`${n} ${a ?? 'up'} to ${b ?? 'open'}`]; };
    return [
      `${weekday(d.date)} ${d.date}${d.date === today() ? ' (today)' : ''}, ${d.type ? `${d.type} day` : 'type of day not chosen'}`,
      ...note('Note', d.note),
      ...(d.target ? [`Targets: ${(['kcal', 'protein', 'fat', 'carbs'] as const).flatMap(range).join(', ')}`] : []),
      `Planned and eaten so far: ${macros(d.macros.totals)}${d.macros.estimated ? ' (partly estimated)' : ''}`,
      ...d.meals.map((m) => {
        versions[m.id] = m.version;
        const list = m.estimate && !m.recipe.items.length ? 'eaten out, estimated' : foods(m, portions[m.id]).join('; ');
        return `- ${clean(m.role) || 'Meal'} [meal ${m.id}]${m.recipe.title === m.role ? '' : ` "${clean(m.recipe.title)}"`}${m.recipe_id ? ` recipe ${m.recipe_id}` : ''}, ${m.eaten?.status ?? 'planned'}: ${macros(m.macros.totals)}. ${list}`;
      }),
    ].join('\n');
  };

  const kitchen = plan.kitchen();
  const known = new Set([...kitchen.foods.filter((f) => pantry(f)).map((f) => f.component_id ?? f.ingredient_id!), ...days.flatMap((d) => d.meals).flatMap((m) => m.recipe.items.map((i) => i.component_id ?? i.ingredient_id!))]);
  const look = { ingredient: (id: string) => store.everyIngredient().get(id), recipe: (id: string) => store.everyRecipe().get(id) };
  const values = [...known].sort().flatMap((id) => {
    const [r, i] = [look.recipe(id), look.ingredient(id)];
    const by = r && measure(r);
    if (r && by) {
      const { totals } = recipeMacros(r, look);
      const per = by.unit === 'pc' ? 1 : 100;
      return [`${id}: ${macros(Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, (v / by.size) * per])) as Totals)} per ${isDish(r) ? 'portion' : `100 g ${by.state}`}`];
    }
    if (!i) return [];
    const v = (['kcal', 'protein_g', 'fat_g', 'carbs_g'] as const).map((n) => `${n.replace('_g', '')} ${i[n] ?? 'unknown'}`).join(', ');
    return [`${id}: ${v} per 100 g ${i.values_state}${i.g_per_pc ? `, 1 piece = ${i.g_per_pc} g` : ''}`];
  });

  const own = meal && [
    `# The meal the user asks about: ${clean(meal.role) || 'Meal'} [meal ${meal.id}] on ${meal.date}`,
    ...(meal.recipe_id ? [`Recipe "${clean(meal.recipe.title)}" [${meal.recipe_id}]`] : ['No recipe']),
    ...note('Note of the meal', meal.note), ...note('Notes of the recipe', (meal.recipe_id && look.recipe(meal.recipe_id)?.notes) || ''),
    'Foods, by key:', ...foods(meal, meal.recipe.cooked),
    ...(meal.recipe.steps.length ? ['Steps:', ...meal.recipe.steps.flatMap((s) => (clean(s.text) ? [`- ${s.title} (${s.phase}${s.timer_s ? `, timer ${s.timer_s} s` : ''}): ${s.text}`] : []))] : ['No steps']),
  ].join('\n');
  return {
    versions,
    text: [
      `Now: ${weekday(today())} ${today()}, ${clock.format(new Date())}`,
      `# Planning rules of the user\n${(plan.rules()?.text ?? 'none').replace(/\bMarco\b/g, 'the user').split('\n').map(clean).filter(Boolean).join('\n')}`,
      `# Plan\n${days.map(dayText).join('\n\n')}`,
      `# Pantry\n${kitchen.foods.flatMap((f) => pantry(f) ?? []).join('\n')}`,
      `# Values\n${values.join('\n')}`,
      `# Recipes\n${store.listRecipes().map((r) => `${r.id}: ${clean(r.title)}`).join('\n')}`,
      ...(own ? [own] : []),
    ].join('\n\n'),
  };
}

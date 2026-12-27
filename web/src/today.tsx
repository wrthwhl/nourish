// Today's next meal, opened: what to do for each part of it. The ticks only mean "ready" and stay on this phone.
import { useEffect } from 'preact/hooks';
import type { DayView, MealView } from '../../server/plan.ts';
import { dayMacros } from '../../shared/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import { barOf, nextMeal, partsOf, type Part } from '../../shared/today.ts';
import { useConfirm } from './confirm.tsx';
import { inAll } from './along.tsx';
import { load, useData, useLocal } from './data.ts';
import { makes, ticked } from './meals.tsx';
import { Link } from './nav.tsx';
import { range, shortDate, shown } from './plan.tsx';
import { allThatIsLeft, namedAmount, shortName } from './recipe.tsx';

const WORD: Record<Part['what'], string> = { cook: 'Cook', reheat: 'Reheat', take_out: 'Take out', finish: 'Add at serving' };

/** What was eaten so far, against the targets of the day. */
export function SoFar({ day }: { day: DayView }) {
  const eaten = dayMacros(day.meals.filter((m) => m.eaten?.status === 'eaten').map((m) => m.macros));
  return (
    <section class="card so-far" aria-label="Eaten so far">
      {(['kcal', 'protein_g'] as const).map((n) => {
        const c = day.checks.find((x) => x.nutrient === n);
        const bar = c && barOf(eaten.totals[n], c.min, c.max);
        return (
          <div key={n}>
            <p><b>{shown(eaten, n)}</b> {n === 'kcal' ? 'kcal' : 'g protein'}</p>
            {bar && <div class="bar" aria-hidden="true"><i class="zone" style={{ left: `${bar.from}%`, width: `${bar.to - bar.from}%` }} /><i style={{ width: `${bar.value}%` }} /></div>}
            {c && <small class="quiet">Target {range(c.min, c.max)}</small>}
          </div>
        );
      })}
    </section>
  );
}

export function NextMeal({ day, reload }: { day: DayView; reload: string }) {
  const meal = nextMeal(day.meals);
  const confirm = useConfirm([reload], (id) => ticked(day.meals.find((m) => m.id === id)!), true);
  const { eat, skip, busy, message, result } = confirm;
  if (!meal) return result ? <section class="card">{result}</section> : null;
  const title = meal.recipe.title;
  const cooks = meal.can_cook || makes(meal);
  return (
    <>
      {result && <section class="card">{result}</section>}
      <section class="card next" aria-label="Next meal">
        <p class="quiet">Next{meal.role !== title && ` · ${meal.role}`}{meal.time && ` · ${timeText(meal.time)}`}</p>
        <h2><Link to={`/meal/${meal.id}`}>{title} <span aria-hidden="true">▸</span></Link></h2>
        <Parts key={meal.id} id={meal.id} version={`${meal.version}`} />
        {meal.note && <p class="quiet">{meal.note}</p>}
        {message && <p class="bad" role="alert">{message}</p>}
        <div class="row">
          {cooks && <Link class="button primary" to={`/meal/${meal.id}/cook`}>{meal.can_cook ? 'Start cooking' : 'Make it'}</Link>}
          <button class={cooks ? 'button' : 'primary'} disabled={busy} onClick={() => eat([meal.id])}>Eaten</button>
          <button class="link" disabled={busy} onClick={() => skip(meal.id)}>Skip</button>
        </div>
      </section>
    </>
  );
}

function Parts({ id, version }: { id: string; version: string }) {
  const path = `meals/${id}`;
  const { data: meal, error } = useData<MealView>(path);
  const [{ ready }, setReady] = useLocal<{ ready: string[] }>(`ready.${id}`, { ready: [] });
  // The meal was changed on another page.
  useEffect(() => { if (meal && `${meal.version}` !== version) void load(path).catch(() => {}); }, [version]);
  if (!meal) return error ? <p class="bad">{error}</p> : null;
  const parts = partsOf(meal, meal.sources ?? {});
  if (!parts.length) return null;
  const plain = !meal.recipe_id;
  return (
    <ul class="parts">
      {parts.map((p) => {
        const on = ready.includes(p.key);
        const names = p.items.map((i) => shortName(meal.recipe, i)).join(', ');
        const [first] = p.items;
        const from = meal.sources?.[first!.key];
        const word = p.what === 'finish' && plain ? 'Add' : WORD[p.what];
        const frozen = p.items.filter((i) => meal.sources?.[i.key]?.place === 'freezer').map((i) => shortName(meal.recipe, i));
        const along = meal.along?.filter((a) => a.set && (a.key ? p.items.some((i) => i.key === a.key) : p.what === 'cook')) ?? [];
        const notes = [
          ...along.map((a) => inAll(meal.recipe, a, meal.servings)),
          p.what === 'take_out' || p.what === 'reheat' ? p.items.map((i) => allThatIsLeft(meal.recipe, i)).filter(Boolean).join(', ') : '',
          p.component_id && 'no box there',
          (p.what === 'take_out' || p.what === 'reheat') && from?.use_by && `use by ${shortDate(from.use_by)}`,
          p.what === 'take_out' && plain && from?.reheat && `to reheat: ${from.reheat}`,
          frozen.length > 0 && `from the freezer${p.items.length > 1 ? `: ${frozen.join(', ')}` : ''}`,
        ].filter(Boolean);
        const text = (
          <span class="name">
            <b>{word}</b> {p.what === 'cook' && !p.component_id ? names : p.items.map((i) => namedAmount(meal.recipe, i, meal.servings)).join(', ')}
            {notes.length > 0 && <small class="note">{notes.join(' · ')}</small>}
          </span>
        );
        return (
          <li key={p.key} class={on ? 'on' : ''}>
            <button class="mark" role="checkbox" aria-checked={on} aria-label={`Ready: ${word} ${names}`} onClick={() => setReady({ ready: on ? ready.filter((k) => k !== p.key) : [...ready, p.key] })}><span>{on && '✓'}</span></button>
            {p.what === 'cook' ? <Link to={p.component_id ? `/r/${p.component_id}/cook` : `/meal/${id}/cook`}>{text}</Link> : text}
            {p.min && <small class="min quiet">{p.min} min</small>}
          </li>
        );
      })}
    </ul>
  );
}

// Today's next meal, opened: what to do for each part of it.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Ahead, DayView, MealView } from '../../server/plan.ts';
import { formatFood } from '../../shared/amounts.ts';
import { drawingOf } from '../../shared/drawing.ts';
import { dayMacros, today } from '../../shared/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import { missingText, nextMeal, partsOf, type Part } from '../../shared/today.ts';
import type { Thaw } from '../../shared/stock.ts';
import { useConfirm } from './confirm.tsx';
import { inAll } from './along.tsx';
import { load, post, useData, useShared } from './data.ts';
import { Drawing } from './drawing.tsx';
import { makes, ticked } from './meals.tsx';
import { Link } from './nav.tsx';
import { Bar, range, shortDate, shown, useChange } from './plan.tsx';
import { allThatIsLeft, namedAmount, shortName } from './recipe.tsx';
import { offerUndo } from './undo.tsx';

const WORD: Record<Part['what'], string> = { cook: 'Cook', reheat: 'Reheat', take_out: 'Take out', finish: 'Add at serving' };

/** What was eaten so far, against the targets of the day. */
export function SoFar({ day }: { day: DayView }) {
  const eaten = dayMacros(day.meals.filter((m) => m.eaten?.status === 'eaten').map((m) => m.macros));
  return (
    <section class="card so-far" aria-label="Eaten so far">
      {(['kcal', 'protein_g'] as const).map((n) => {
        const c = day.checks.find((x) => x.nutrient === n);
        return (
          <div key={n}>
            <p><b>{shown(eaten, n)}</b> {n === 'kcal' ? 'kcal' : 'g protein'}</p>
            {c && <Bar value={eaten.totals[n]} min={c.min} max={c.max} />}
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
  const { eat, skip, message, result } = confirm;
  if (!meal) return result ? <section class="card">{result}</section> : null;
  const title = meal.recipe.title;
  const cooks = meal.can_cook || makes(meal);
  const drawn = drawingOf(meal.recipe);
  return (
    <>
      {result && <section class="card">{result}</section>}
      <section class="card next" aria-label="Next meal">
        {drawn.length > 0 && <Drawing foods={drawn} large />}
        <p class="quiet">Next{meal.role !== title && ` · ${meal.role}`}{meal.time && ` · ${timeText(meal.time)}`}</p>
        <h2><Link to={`/meal/${meal.id}`}>{title} <span aria-hidden="true">▸</span></Link></h2>
        <Parts key={meal.id} id={meal.id} version={`${meal.version}`} />
        {meal.note && <p class="quiet">{meal.note}</p>}
        {message && <p class="bad" role="alert">{message}</p>}
        <div class="row">
          {cooks && <Link class="button primary" to={`/meal/${meal.id}/cook`}>{meal.can_cook ? 'Start cooking' : 'Make it'}</Link>}
          <button class={cooks ? 'button' : 'primary'} onClick={() => eat([meal.id])}>Eaten</button>
          <button class="link" onClick={() => skip(meal.id)}>Skip</button>
        </div>
      </section>
    </>
  );
}

/** A frozen box for tomorrow. Nothing is stored for it: once the box is in the fridge, the row is gone. */
export function ThawRow({ thaw: t, reload }: { thaw: Thaw; reload: string }) {
  const { message, busy, change } = useChange('kitchen', 'today', reload);
  // Only Marco can judge how long food keeps, so the date is asked when a later meal is planned from the same box.
  const [use_by, setUseBy] = useState<string>();
  const move = async (use_by = t.meal.date) => {
    const saved = change({ kind: 'stock', id: t.lot_id, base_version: t.version, data: { place: 'fridge', use_by } });
    offerUndo(`In the fridge, use by ${shortDate(use_by)}: ${t.name}`, saved, async () => {
      if (!(await saved)) return;
      try {
        await post('plan', { changes: [{ kind: 'stock', id: t.lot_id, base_version: t.version + 1, data: { place: 'freezer', use_by: t.use_by } }] }, ['kitchen', 'today', reload]);
      } catch (e) {
        return `Not undone: ${(e as Error).message}`;
      }
    });
  };
  return (
    <li class="task">
      <div class="thaw">
        <button class="mark" disabled={busy} aria-label={`Taken out: ${t.name}`} onClick={() => (t.also.length ? setUseBy(t.meal.date) : void move())}><span /></button>
        <div class="name">
          <span class="title">Take out of the freezer: {t.name}</span>
          <small class="sum">{formatFood(t.amount.amount, t.amount.unit, !t.cooked)}{t.cooked && ' cooked'} · for tomorrow, {t.meal.title}</small>
          {message && <small class="note bad" role="alert">{message}</small>}
        </div>
      </div>
      {use_by !== undefined && (
        <form class="thaw-date" onSubmit={(e) => { e.preventDefault(); if (use_by) void move(use_by); }}>
          <label class="field">Also planned for {t.also.map((m) => shortDate(m.date)).join(', ')}. Use by?<input type="date" required min={today()} value={use_by} onChange={(e) => setUseBy(e.currentTarget.value)} /></label>
          <div class="row"><button class="primary" disabled={busy}>In the fridge</button><button type="button" class="link" onClick={() => setUseBy(undefined)}>Cancel</button></div>
        </form>
      )}
    </li>
  );
}

/** What the pantry says about today. Loaded again whenever the day changes. */
export function useAhead(now: boolean, week: unknown): Ahead | undefined {
  const data = useShared<Ahead>(now ? 'today' : '');
  const known = useRef(week);
  useEffect(() => {
    if (now && known.current && known.current !== week) void load('today').catch(() => {});
    known.current = week;
  }, [week, now]);
  return now ? data : undefined;
}

function Parts({ id, version }: { id: string; version: string }) {
  const path = `meals/${id}`;
  const { data: meal, error } = useData<MealView>(path);
  // The meal was changed on another page.
  useEffect(() => { if (meal && `${meal.version}` !== version) void load(path).catch(() => {}); }, [version]);
  if (!meal) return error ? <p class="bad">{error}</p> : null;
  const parts = partsOf(meal, meal.sources ?? {});
  const all = missingText(Object.values(meal.lacks ?? {}).flat());
  if (!parts.length) return all.length ? <p class="bad">{all.join(' · ')}</p> : null;
  const plain = !meal.recipe_id;
  return (
    <ul class="parts">
      {parts.map((p) => {
        const names = p.items.map((i) => shortName(meal.recipe, i)).join(', ');
        const [first] = p.items;
        const from = meal.sources?.[first!.key];
        const word = p.what === 'finish' && plain ? 'Add' : WORD[p.what];
        const frozen = p.items.filter((i) => meal.sources?.[i.key]?.place === 'freezer').map((i) => shortName(meal.recipe, i));
        /** A frozen box: warm it as it is, or cook the food fresh. Fresh food is used before a frozen box. */
        const box = p.items.find((i) => i.component_id && meal.sources?.[i.key]?.place === 'freezer');
        const along = meal.along?.filter((a) => a.set && (a.key ? p.items.some((i) => i.key === a.key) : p.what === 'cook')) ?? [];
        const notes = [
          ...along.map((a) => inAll(meal.recipe, a, meal.servings)),
          p.what === 'take_out' || p.what === 'reheat' ? p.items.map((i) => allThatIsLeft(meal.recipe, i)).filter(Boolean).join(', ') : '',
          p.component_id && (meal.fresh?.some((f) => f.recipe.id === p.component_id) ? 'cooked in the steps of this meal' : 'no box there'),
          (p.what === 'take_out' || p.what === 'reheat') && from?.use_by && `use by ${shortDate(from.use_by)}`,
          p.what === 'take_out' && plain && from?.reheat && `to reheat: ${from.reheat}`,
          frozen.length > 0 && `${box ? 'still frozen' : 'from the freezer'}${p.items.length > 1 ? `: ${frozen.join(', ')}` : ''}`,
        ].filter(Boolean);
        const missing = p.items.flatMap((i) => missingText(meal.lacks?.[i.key]));
        const text = (
          <span class="name">
            <b>{word}</b> {p.what === 'cook' && !p.component_id ? names : p.items.map((i) => namedAmount(meal.recipe, i, meal.servings)).join(', ')}
            {notes.length > 0 && <small class="note">{notes.join(' · ')}</small>}
            {missing.length > 0 && <small class="note bad">{missing.join(' · ')}</small>}
          </span>
        );
        const min = p.min && <small class="min quiet">{p.min} min</small>;
        return (
          <li key={p.key}>
            {p.what === 'cook' ? <Link to={p.component_id && !meal.fresh?.some((f) => f.recipe.id === p.component_id) ? `/r/${p.component_id}/cook` : `/meal/${id}/cook`}>{text}{min}<span class="quiet" aria-hidden="true">›</span></Link> : <>{text}{min}{box && <Link class="fresh" to={`/r/${box.component_id}/cook`}>Cook it fresh</Link>}</>}
          </li>
        );
      })}
    </ul>
  );
}

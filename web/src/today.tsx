// Today: how far the day is, and what the next meal needs.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Ahead, DayView, MealView, Tonight } from '../../server/plan.ts';
import { formatFood } from '../../shared/amounts.ts';
import { type Check, dayMacros, today } from '../../shared/plan.ts';
import { gapOf, heightOf, levelOf, overBy } from '../../shared/week.ts';
import { WORDS, missingText, partsOf, startAt, toBuyText, wordOf } from '../../shared/today.ts';
import type { Thaw } from '../../shared/stock.ts';
import { inAll } from './along.tsx';
import { load, post, useData, useLocal, useShared } from './data.ts';
import { makes } from './meals.tsx';
import { Link } from './nav.tsx';
import { gapText, onDay, shortDate, shown, useChange } from './plan.tsx';
import { allThatIsLeft, namedAmount, shortName } from './recipe.tsx';
import { VALUES, ValueSign, valueName } from './signs.tsx';
import { offerUndo } from './undo.tsx';

/** How far the day is, as four columns beside the title: filled with what was eaten, paler with what is still planned. The dashed line is the lower limit, the solid one the upper, at the same height for all. Below it says how far the whole day is off its target. Only more than the upper limit changes the color of what was eaten: less is not over yet. A tap leads to all numbers. */
export function SoFar({ day }: { day: DayView }) {
  const eaten = dayMacros(day.meals.filter((m) => m.eaten?.status === 'eaten').map((m) => m.macros));
  const checks = VALUES.flatMap((n) => day.checks.find((c) => c.nutrient === n) ?? []);
  if (!checks.length) return null;
  const said = checks.map((c) => `${c.nutrient === 'kcal' ? 'kcal' : valueName(c.nutrient)} ${shown(eaten, c.nutrient)} eaten, the whole day ${gapText(c)}`).join('. ');
  const upTo = (value: number, c: Check) => ({ height: `${heightOf(value, c) * 100}%` });
  return (
    <button class="so-far" aria-label={`${said}. Show the day total`} onClick={(e) => (e.currentTarget.closest('.days-beside > *') ?? document).querySelector('.day-total')?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}>
      <span class="columns" aria-hidden="true">{checks.map((c) => (
        <span key={c.nutrient}>
          <i class={`planned ${overBy(c.value, c)}`} style={upTo(c.value, c)} />
          <i class={`eaten ${overBy(eaten.totals[c.nutrient], c)}`} style={upTo(eaten.totals[c.nutrient], c)} />
          <ValueSign n={c.nutrient} silent />
        </span>
      ))}</span>
      <span class="off-by" aria-hidden="true">{checks.map((c) => <small key={c.nutrient} class={levelOf(c)}>{c.state === 'ok' ? '✓' : `${c.state === 'over' ? '+' : '−'}${Math.round(gapOf(c))}${c.state === 'under' && c.at_least ? '?' : ''}`}</small>)}</span>
    </button>
  );
}

/** The next meal shows a little more in its own place in the list: its foods, and the way to the first step. */
export function NextMore({ meal, takes }: { meal: MealView; /** Minutes until it is ready. */ takes?: number }) {
  const start = startAt(meal.time?.time, takes);
  return (
    <div class="next-more">
      {takes && <p>{start ? <><b>Start at {start}</b>, it takes {takes} min</> : `Takes ${takes} min`}</p>}
      <Parts key={meal.id} id={meal.id} version={`${meal.version}`} />
      {meal.note && <p class="quiet">{meal.note}</p>}
      {(meal.can_cook || makes(meal)) && <Link class="button primary" to={`/meal/${meal.id}/cook`}>Prepare now</Link>}
    </div>
  );
}

/** A step for the evening before. The tick is only on this phone: nothing else depends on it. */
export function TonightRow({ tonight: t }: { tonight: Tonight }) {
  const [done, setDone] = useLocal<{ text: string }>(`tonight.${t.key}`, { text: '' });
  const on = done.text === t.text;
  return (
    <li class={`task ${on ? 'eaten' : ''}`}>
      <div class="thaw">
        <button class="mark" role="checkbox" aria-checked={on} aria-label={t.text} onClick={() => setDone({ text: on ? '' : t.text })}><span>{on && '✓'}</span></button>
        <div class="name">
          <span class="title">{t.text}</span>
          <small class="sum">This evening, for tomorrow: {t.meal.title}{t.hint && `. ${t.hint}`}</small>
        </div>
      </div>
    </li>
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
  const sources = meal.sources ?? {};
  const all = missingText(Object.values(meal.lacks ?? {}).flat());
  const rows = partsOf(meal, sources).flatMap((p) => p.items.map((item) => ({ p, item, word: wordOf(p, item, sources[item.key]) })));
  if (!rows.length) return all.length ? <p class="bad">{all.join(' · ')}</p> : null;
  return (
    <dl class="parts">
      {WORDS.map((word) => {
        const mine = rows.filter((r) => r.word === word);
        return mine.length > 0 && <div key={word}><dt>{word}</dt><dd>{mine.map(({ p, item: i }) => {
          const from = sources[i.key];
          const ready = word !== 'Cook';
          const notes = [
            ...(meal.along?.filter((a) => a.set && (a.key ? a.key === i.key : p.what === 'cook' && p.items[0] === i)) ?? []).map((a) => inAll(meal.recipe, a, meal.servings)),
            i.component_id && ready && allThatIsLeft(meal.recipe, i),
            i.component_id && ready && from?.use_by && `use by ${shortDate(from.use_by)}`,
            word === 'Warm' && p.what === 'take_out' && from?.reheat,
            word !== 'Thaw' && from?.place === 'freezer' && 'from the freezer',
          ].filter(Boolean);
          const missing = missingText(meal.lacks?.[i.key], meal.recipe.names[i.key]);
          notes.push(...toBuyText(meal.lacks?.[i.key], meal.recipe.names[i.key]!, onDay));
          return (
            <p key={i.key}>{namedAmount(meal.recipe, i, meal.servings)}{notes.length > 0 && <small class="quiet"> {notes.join(' · ')}</small>}{missing.length > 0 && <small class="bad"> {missing.join(' · ')}</small>}
              {/* A frozen box: warm it as it is, or cook the food fresh. */}
              {word === 'Thaw' && <> <Link class="link" to={`/r/${i.component_id}/cook`}>Cook it fresh</Link></>}</p>
          );
        })}</dd></div>;
      })}
    </dl>
  );
}

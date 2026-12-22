// Marks planned meals as eaten or skipped. Only then do they come off the stock.
import { useState } from 'preact/hooks';
import type { KitchenView, MealView } from '../../server/plan.ts';
import { today } from '../../shared/plan.ts';
import type { PlanChangeInput } from '../../shared/schema.ts';
import type { OpenMeal } from '../../shared/stock.ts';
import { useData } from './data.ts';
import { shortDate, useChange } from './plan.tsx';

const eaten = (id: string, counted = false): PlanChangeInput => ({ kind: 'eaten', id, data: { status: 'eaten', counted } });
const list = (names: string[]) => (names.length > 2 ? `${names[0]} and ${names.length - 1} other foods` : names.join(' and '));

function useConfirm(reload: string[], title: (id: string) => string) {
  const { data } = useData<KitchenView>('kitchen');
  const { message, busy, change } = useChange('kitchen', ...reload);
  const [asking, setAsking] = useState<string[]>([]);
  /** Food counted on the same day may or may not contain the meal, so ask. */
  const eat = async (ids: string[]) => {
    const unsure = ids.filter((id) => data?.ask[id]);
    const clear = ids.filter((id) => !unsure.includes(id));
    if (clear.length && !(await change(...clear.map((id) => eaten(id))))) return;
    setAsking(unsure);
  };
  const [first, ...others] = asking;
  const answer = async (counted: boolean) => (await change(eaten(first!, counted))) && setAsking(others);
  const question = first && (
    <div class="ask" role="alert">
      <p><b>{title(first)}:</b> before or after counting?</p>
      <p class="quiet">You entered {list(data?.ask[first] ?? [])} the same day.</p>
      <div class="confirm"><button disabled={busy} onClick={() => answer(true)}>Before</button><button disabled={busy} onClick={() => answer(false)}>After</button></div>
    </div>
  );
  return { eat, skip: (id: string) => change({ kind: 'eaten', id, data: { status: 'skipped' } }), change, busy: busy || !data, message, question };
}

/** Meals that are still open, by day. */
export function ConfirmCard({ meals, reload, title, folded = false }: { meals: OpenMeal[]; reload: string[]; title?: string; folded?: boolean }) {
  const { eat, skip, busy, message, question } = useConfirm(reload, (id) => meals.find((m) => m.id === id)?.title ?? '');
  if (!meals.length) return null;
  const days = [...Map.groupBy(meals, (m) => m.date)];
  const heading = title ?? `${meals.length} ${meals.length === 1 ? 'meal' : 'meals'} not confirmed`;
  const body = (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {question}
      {days.map(([date, list]) => (
        <div key={date}>
          {!title && <p class="quiet" style={{ margin: '8px 0 0' }}>{shortDate(date)}</p>}
          {list.map((m) => (
            <div class="confirm" key={m.id}>
              <span class="name">{m.title}{m.role !== m.title && <small> {m.role}</small>}</span>
              <button disabled={busy} aria-label={`Eaten: ${m.title}`} onClick={() => eat([m.id])}>Eaten</button>
              <button disabled={busy} aria-label={`Skipped: ${m.title}`} onClick={() => skip(m.id)}>Skipped</button>
            </div>
          ))}
          {list.length > 1 && <button class="link" disabled={busy} onClick={() => eat(list.map((m) => m.id))}>All eaten</button>}
        </div>
      ))}
    </>
  );
  return folded ? <details class="card"><summary>{heading}</summary>{body}</details> : <section class="card"><h2>{heading}</h2>{body}</section>;
}

export function MealConfirm({ meal, reload }: { meal: MealView; reload: string[] }) {
  const { eat, skip, change, busy, message, question } = useConfirm(reload, () => meal.recipe.title);
  const e = meal.eaten;
  if (meal.date > today() && !e) return null;
  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {question}
      <div class="confirm" style={{ marginBottom: '8px' }}>
        {e ? <><span class="name"><b>{e.status === 'eaten' ? 'Eaten' : 'Skipped'}</b>{e.status === 'eaten' && <small class="note">Correct the amounts below if they differed.</small>}</span>
          <button class="link" disabled={busy} onClick={() => change({ kind: 'eaten', id: meal.id, base_version: e.version, data: null })}>Undo</button></>
          : <><span class="name">Did you have this?</span><button disabled={busy} onClick={() => eat([meal.id])}>Eaten</button><button disabled={busy} onClick={() => skip(meal.id)}>Skipped</button></>}
      </div>
    </>
  );
}

// Food no planned meal uses before its use-by date: asked when it is put away, and again on Today when it has a day or two left.
import { useState } from 'preact/hooks';
import type { KitchenView, MealView, WeekView } from '../../server/plan.ts';
import { formatFood } from '../../shared/amounts.ts';
import { today } from '../../shared/plan.ts';
import { freeze, type TooLate, type Unplanned } from '../../shared/stock.ts';
import { load, post, useData, useLocal, useNet } from './data.ts';
import { Link, weekPath } from './nav.tsx';
import { Fold, shortDate, useChange } from './plan.tsx';
import { plainKey } from './amount.tsx';
import { openTalk, type TalkData } from './talk.tsx';
import { offerUndo } from './undo.tsx';

const nameOf = (u: Unplanned) => `${formatFood(u.amount.amount, u.amount.unit, !!u.item.component_id && !u.cooked)} ${u.name}`;
const until = (date: string) => (date === today() ? 'today' : shortDate(date));

/** "Decide later" counts for one food and one day, on this phone. */
function useLater() {
  const [{ put }, set] = useLocal<{ put: Record<string, string> }>('nourish-later', { put: {} });
  const now = today();
  return { open: (u: Unplanned) => put[u.lot_id] !== now, later: (u: Unplanned) => set({ put: { ...Object.fromEntries(Object.entries(put).filter(([, d]) => d === now)), [u.lot_id]: now } }) };
}

/** Right after food was put away: everything at once, not one question after another. */
export function NoMealYet({ list, reload = [] }: { list: Unplanned[]; reload?: string[] }) {
  const { open, later } = useLater();
  const shown = list.filter(open);
  if (!shown.length) return null;
  return <section class="card" aria-label="No meal uses this"><h2>No meal uses this in time</h2>{shown.map((u) => <One key={u.lot_id} of={u} reload={reload} later={() => later(u)} />)}</section>;
}

/** One line on Today. What Claude already speaks about is left out. */
export function UseUp({ list, reload }: { list: Unplanned[]; reload: string[] }) {
  const { open, later } = useLater();
  const { data: talk } = useData<TalkData>('talk');
  const shown = list.filter((u) => open(u) && !talk?.notice?.why.some((w) => w.includes(u.name)));
  if (!shown.length) return null;
  const [first] = shown;
  return (
    <Fold title={shown.length === 1 ? `${nameOf(first!)}, use by ${until(first!.use_by)}` : `${shown.length} foods to use up`} text={shown.length === 1 ? 'No meal uses it yet' : shown.map((u) => u.name).join(', ')}>
      {shown.map((u) => <One key={u.lot_id} of={u} reload={reload} later={() => later(u)} />)}
    </Fold>
  );
}

function One({ of: u, reload, later }: { of: Unplanned; reload: string[]; later: () => void }) {
  const { message, busy, change } = useChange('kitchen', ...reload);
  const [planning, setPlanning] = useState(false);
  const [wrong, setWrong] = useState('');
  const freezeIt = async () => {
    setWrong('');
    const lot = (await load<KitchenView>('kitchen').catch(() => undefined))?.foods.flatMap((f) => f.lots).find((l) => l.id === u.lot_id);
    if (!lot) return setWrong('That did not work. Please try again.');
    await change(...freeze(lot, Math.min(lot.left!, lot.spare!)));
  };
  return (
    <div class="unplanned">
      <p><b>{nameOf(u)}</b> <span class="quiet">use by {until(u.use_by)}</span></p>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <div class="row">
        <button aria-expanded={planning} onClick={() => setPlanning(!planning)}>Plan it</button>
        {u.freezer && <button disabled={busy} onClick={freezeIt}>Freeze it</button>}
        <button class="link" onClick={later}>Decide later</button>
      </div>
      {planning && <PlanIt of={u} reload={reload} />}
    </div>
  );
}

/** The meals that are still to come while the food keeps. */
function PlanIt({ of: u, reload }: { of: Unplanned; reload: string[] }) {
  const now = today();
  const first = weekPath(now);
  const last = weekPath(u.use_by);
  const { data: week } = useData<WeekView>(first);
  const { data: then } = useData<WeekView>(last);
  const { data: claude } = useData<TalkData>('talk');
  const { offline } = useNet();
  const { message, busy, change } = useChange('kitchen', first, last, ...reload);
  if (!week || !then) return <p class="quiet">Loading…</p>;
  const days = [...week.days, ...(last === first ? [] : then.days)].filter((d) => d.date >= now && d.date <= u.use_by);
  const meals = days.flatMap((d) => d.meals.filter((m) => !m.eaten && !m.estimate));
  const add = async (m: MealView) => {
    let key = (u.item.component_id ?? u.item.ingredient_id)!.replace(/\W/g, '_');
    while ([...m.items, ...m.recipe.items].some((i) => plainKey(i.key) === key)) key += '_2';
    const ok = await change({ kind: 'meal', id: m.id, base_version: m.version, data: { items: [...m.items, { ...u.item, key, note: '' }] } });
    if (ok) offerUndo(`${u.name} added: ${m.recipe.title}`, Promise.resolve(true), async () => {
      try {
        await post('plan', { changes: [{ kind: 'meal', id: m.id, base_version: m.version + 1, data: { items: m.items } }] }, ['kitchen', first, last, ...reload]);
      } catch (e) {
        return `Not undone: ${(e as Error).message}`;
      }
    }, `/meal/${m.id}`);
  };
  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {meals.length > 0 && <p class="quiet">Add all of it to:</p>}
      <ul class="rows pick">
        {meals.map((m) => <li key={m.id}><button disabled={busy} onClick={() => add(m)}>{m.recipe.title} <small class="quiet">{m.date === now ? 'today' : shortDate(m.date)}</small></button></li>)}
        <li><Link to={`/day/${now}/new`}>A new meal</Link></li>
        {claude?.ready && <li><button disabled={offline} onClick={() => openTalk(`No meal uses ${nameOf(u)}, use by ${until(u.use_by)}. Where does it fit best?`)}>Ask Claude where it fits</button></li>}
      </ul>
    </>
  );
}

/** "Salmon is only good until Fri 1 Jan", on the meal itself. */
export const LateFood = ({ late }: { late?: TooLate }) => <>{late?.foods.map((f) => <p class="quiet" key={f.name}>{f.name} at home is only good until {until(f.use_by)}, so this meal needs new.</p>)}</>;

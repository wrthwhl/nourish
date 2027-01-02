// Food no planned meal uses before its use-by date: asked when it is put away, and again on Today when it has a day or two left.
import { useState } from 'preact/hooks';
import type { ChangeView, KitchenView, MealView, ShareView, WeekView } from '../../server/plan.ts';
import { formatFood } from '../../shared/amounts.ts';
import type { Fit } from '../../shared/fits.ts';
import { today } from '../../shared/plan.ts';
import type { PlanChangeInput } from '../../shared/schema.ts';
import { freeze, type TooLate, type Unplanned } from '../../shared/stock.ts';
import { asksAbout } from '../../shared/today.ts';
import { load, post, useData, useLocal, useNet } from './data.ts';
import { Link, weekPath } from './nav.tsx';
import { Fold, shortDate, useChange } from './plan.tsx';
import { plainKey } from './amount.tsx';
import { openTalk, type TalkData } from './talk.tsx';
import { offerUndo } from './undo.tsx';

const nameOf = (u: Unplanned) => `${formatFood(u.amount.amount, u.amount.unit, !!u.item.component_id && !u.cooked)} ${u.name}`;
const until = (date: string) => (date === today() ? 'today' : shortDate(date));

/** "Decide later" counts for one food and one day, on this phone. */
export function useLater() {
  const [{ put }, set] = useLocal<{ put: Record<string, string> }>('nourish-later', { put: {} });
  const now = today();
  return { open: (u: Unplanned) => put[u.lot_id] !== now, later: (u: Unplanned) => set({ put: { ...Object.fromEntries(Object.entries(put).filter(([, d]) => d === now)), [u.lot_id]: now } }) };
}

/** Right after food was put away: everything at once, not one question after another. */
export function NoMealYet({ list, reload = [], put }: { list: Unplanned[]; reload?: string[]; /** From a page that has to know when nothing is left to ask. */ put?: ReturnType<typeof useLater> }) {
  const own = useLater();
  const { open, later } = put ?? own;
  const shown = list.filter(open);
  if (!shown.length) return null;
  return <section class="card" aria-label="No meal uses this"><h2>No meal uses this in time</h2>{shown.map((u) => <One key={u.lot_id} of={u} reload={reload} later={() => later(u)} />)}</section>;
}

/** What Today asks about: not what Claude already speaks about or suggests to use. */
export function useToUse(list: Unplanned[], changes: ChangeView[]) {
  const { open, later } = useLater();
  const { data: talk } = useData<TalkData>('talk');
  const shown = list.filter((u) => open(u) && !asksAbout(changes, u) && !talk?.notice?.why.some((w) => w.includes(u.name)));
  const [first] = shown;
  return { shown, later, title: !first ? '' : shown.length === 1 ? `${nameOf(first)}, use by ${until(first.use_by)}` : `${shown.length} foods to use up` };
}

/** One line on Today. */
export const UseUp = ({ of: { shown, later, title }, reload }: { of: ReturnType<typeof useToUse>; reload: string[] }) => (shown.length === 0 ? null : (
  <Fold title={title} text={shown.length === 1 ? 'No meal uses it yet' : shown.map((u) => u.name).join(', ')}>
    {shown.map((u) => <One key={u.lot_id} of={u} reload={reload} later={() => later(u)} />)}
  </Fold>
));

/** `own`: on the page of the food, which already names it. There a box has its own buttons for freezing. */
export function One({ of: u, reload, later, own }: { of: Unplanned; reload: string[]; later: () => void; own?: boolean }) {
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
      {own ? <p><b>No meal uses {formatFood(u.amount.amount, u.amount.unit, !!u.item.component_id && !u.cooked)} of it in time</b></p> : <p><b>{nameOf(u)}</b> <span class="quiet">use by {until(u.use_by)}</span></p>}
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <div class="row">
        <button aria-expanded={planning} onClick={() => setPlanning(!planning)}>Plan it</button>
        {!(own && u.item.component_id) && u.freezer && <button disabled={busy} onClick={freezeIt}>Freeze it</button>}
        <button class="link" onClick={later}>Decide later</button>
      </div>
      {planning && <PlanIt of={u} reload={reload} done={() => setPlanning(false)} />}
    </div>
  );
}

/** The meals that are still to come while the food keeps. */
function PlanIt({ of: u, reload, done }: { of: Unplanned; reload: string[]; /** Something may be left over, then the line stays. */ done: () => void }) {
  const now = today();
  const first = weekPath(now);
  const last = weekPath(u.use_by);
  const { data: week } = useData<WeekView>(first);
  const { data: then } = useData<WeekView>(last);
  const [asked, setMore] = useState(false);
  const { data: places } = useData<{ fits: Fit[]; share: ShareView | null }>(`fits/${u.lot_id}`);
  const fits = places?.fits;
  const share = places?.share;
  const { data: claude } = useData<TalkData>('talk');
  const { offline } = useNet();
  const { message, busy, change, run } = useChange('kitchen', 'fixes', first, last, ...reload);
  if (!week || !then) return <p class="quiet">Loading…</p>;
  const days = [...week.days, ...(last === first ? [] : then.days)].filter((d) => d.date >= now && d.date <= u.use_by);
  const more = asked || (fits?.length === 0 && !share);
  const meals = days.flatMap((d) => d.meals.filter((m) => !m.eaten && !m.estimate));
  const undo = (text: string, meal_id: string, back: PlanChangeInput) => offerUndo(text, Promise.resolve(true), async () => {
    try {
      await post('plan', { changes: [back] }, ['kitchen', first, last, ...reload]);
    } catch (e) {
      return `Not undone: ${(e as Error).message}`;
    }
  }, `/meal/${meal_id}`);
  const add = async (m: MealView) => {
    let key = (u.item.component_id ?? u.item.ingredient_id)!.replace(/\W/g, '_');
    while ([...m.items, ...m.recipe.items].some((i) => plainKey(i.key) === key)) key += '_2';
    if (await change({ kind: 'meal', id: m.id, base_version: m.version, data: { items: [...m.items, { ...u.item, key, note: '' }] } }))
      undo(`${u.name} added: ${m.recipe.title}`, m.id, { kind: 'meal', id: m.id, base_version: m.version + 1, data: { items: m.items } });
  };
  const take = async (f: Fit) => {
    if (!(await change(f.change))) return;
    undo(`${f.title}: ${f.text}`, f.meal_id, f.back);
    done();
  };
  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {places && (fits!.length > 0 || share) && (
        <ul class="rows pick">
          {share && <li><button disabled={busy} onClick={async () => { if (await run(`share/${u.lot_id}`, {})) done(); }}>{share.meals === 1 ? 'Add it to the meal that uses it' : `Share it between ${share.meals} meals`}<small class="note">{share.text}{share.over.length > 0 && <span class="bad">. Then over your targets: {share.over.map(shortDate).join(', ')}</span>}</small></button></li>}
          {fits!.map((f, n) => <li key={f.meal_id}><button disabled={busy} onClick={() => take(f)}>{f.title} <small class="quiet">{until(f.date)}{n === 0 && ' · recommended'}</small><small class="note">{f.text}{f.left && `. ${f.left} are left over`}</small></button></li>)}
        </ul>
      )}
      {fits?.length === 0 && !share && <p class="quiet">Nothing similar to replace in a planned meal.</p>}
      {claude?.ready && <p><button class="link" disabled={offline} onClick={() => openTalk(`No meal uses ${nameOf(u)}, use by ${until(u.use_by)}. Where does it fit best?`)}>Ask Claude where it fits</button></p>}
      {!more && <p><button class="link" onClick={() => setMore(true)}>Add it to another meal</button></p>}
      {more && <>
        <p class="quiet">Add all of it, on top of what is planned:</p>
        <ul class="rows pick">
          {meals.map((m) => <li key={m.id}><button disabled={busy} onClick={() => add(m)}>{m.recipe.title} <small class="quiet">{until(m.date)}</small></button></li>)}
          <li><Link to={`/day/${now}/new`}>A new meal</Link></li>
        </ul>
      </>}
    </>
  );
}

/** "Salmon is only good until Fri 1 Jan", on the meal itself. */
export const LateFood = ({ late }: { late?: TooLate }) => <>{late?.foods.map((f) => <p class="quiet" key={f.name}>{f.name} at home is only good until {until(f.use_by)}, so this meal needs new.</p>)}</>;

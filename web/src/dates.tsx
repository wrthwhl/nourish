// Packs whose date is missing, to enter them in one go: right after shopping or from the pantry.
import { useState } from 'preact/hooks';
import type { KitchenView } from '../../server/plan.ts';
import { addDays, today } from '../../shared/plan.ts';
import type { Undated } from '../../shared/stock.ts';
import { ApiError, load, post, save, useData } from './data.ts';
import { Fixes } from './fixes.tsx';
import { Link } from './nav.tsx';
import { Back, shortDate, useChange } from './plan.tsx';
import { KindOfDate, PLACE, amount } from './stock.tsx';
import { offerUndo } from './undo.tsx';

const GUESSES: [string, number][] = [['3 days', 3], ['1 week', 7], ['2 weeks', 14]];
const kitchen = () => load<KitchenView>('kitchen');
const reason = (e: unknown) => (e instanceof ApiError ? e.message : 'That did not work. Please try again.');

/** On the pantry, only when a date is missing. */
export const DatesLink = ({ count }: { count: number }) => (count ? <Link to="/stock/dates" class="prep-link">{count} {count === 1 ? 'date' : 'dates'} missing ▸</Link> : null);

export function DatesPage() {
  const { data, error } = useData<KitchenView>('kitchen');
  return (
    <>
      <Back to="/stock" />
      <h1>Missing dates</h1>
      <Fixes />
      {!data ? <p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p>
        : data.dates.length ? <MissingDates list={data.dates} /> : <p class="message">No date is missing.</p>}
    </>
  );
}

export const MissingDates = ({ list, reload = [] }: { list: Undated[]; reload?: string[] }) => <ul class="rows">{list.map((u) => <Missing key={u.lot_id} of={u} reload={reload} />)}</ul>;

function Missing({ of: u, reload }: { of: Undated; reload: string[] }) {
  const { message, busy, run } = useChange('kitchen', 'fixes', ...reload);
  const [none, setNone] = useState(false);
  const [picked, setBest] = useState<boolean>();
  // Like the last pack. Without one an estimate is no limit: a rough guess should not take good food off the plan.
  const best = picked ?? (none ? u.kind !== 'use' : u.kind === 'best');
  const [wrong, setWrong] = useState('');
  const date = async (use_by: string, guess = false) => {
    setWrong('');
    const ok = await run('dated', { changes: [{ kind: 'stock', id: u.lot_id, base_version: u.version, data: { use_by, best_before: best, date_guess: guess } }] });
    if (ok) offerUndo(`${u.name}: ${best ? 'best before' : 'use by'} ${guess ? 'about ' : ''}${shortDate(use_by)}`, Promise.resolve(true), async () => {
      try {
        const lot = (await kitchen()).foods.flatMap((f) => f.lots).find((l) => l.id === u.lot_id);
        if (lot) await post('plan', { changes: [{ kind: 'stock', id: lot.id, base_version: lot.version, data: { use_by: null, best_before: false } }] }, ['kitchen', ...reload]);
      } catch (e) {
        return reason(e);
      }
    });
  };
  const never = async () => {
    setWrong('');
    const problem = await needsDate(u.ingredient, false, reload);
    if (problem) setWrong(problem);
    else offerUndo(`${u.name} needs no date`, Promise.resolve(true), () => needsDate({ id: u.ingredient.id, version: u.ingredient.version + 1 }, true, reload));
  };
  return (
    <li class="undated">
      <div class="item"><div class="name"><b>{u.name}</b><small class="note">{u.rough && '~'}{amount(u.amount)} · {PLACE[u.place]}</small></div>
        {!none && <input type="date" aria-label={`${best ? 'Best before' : 'Use by'}, ${u.name}`} disabled={busy} onChange={(e) => { const d = e.currentTarget.value; if (d >= '2024') void date(d); }} />}</div>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <div class="kind"><KindOfDate best={best} disabled={busy} onChange={setBest} /><button class="link" aria-expanded={none} onClick={() => setNone(!none)}>{none ? 'It has a date' : 'No date on it?'}</button></div>
      {none && (
        <>
          <p>How long does it keep?</p>
          <div class="choice" role="group" aria-label={`Keeps about, ${u.name}`}>{GUESSES.map(([text, days]) => <button key={days} disabled={busy} onClick={() => date(addDays(today(), days), true)}>{text}</button>)}</div>
          <p class="quiet">{best ? 'Your estimate. It still counts after that.' : 'Your estimate. No meal uses it after that.'}</p>
          <button class="link" disabled={busy} onClick={never}>{u.name} never needs a date</button>
        </>
      )}
    </li>
  );
}

/** Whether the app asks for dates of a food. Gives back what went wrong. */
export async function needsDate(food: { id: string; version: number }, needed: boolean, reload: string[] = []): Promise<string | undefined> {
  try {
    await save(`ingredients/${food.id}`, { undated: !needed }, food.version);
    await Promise.all(['kitchen', 'ingredients', ...reload].map((p) => load(p)));
  } catch (e) {
    return reason(e);
  }
}

// Packs whose date is missing, to enter them in one go: right after shopping or from the pantry.
import { useState } from 'preact/hooks';
import type { KitchenView } from '../../server/plan.ts';
import { addDays, today } from '../../shared/plan.ts';
import type { Undated } from '../../shared/stock.ts';
import { ApiError, load, post, save, useData } from './data.ts';
import { Link } from './nav.tsx';
import { Back, shortDate, useChange } from './plan.tsx';
import { PLACE, PackDate, amount } from './stock.tsx';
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
      {!data ? <p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p>
        : data.dates.length ? <MissingDates list={data.dates} /> : <p class="message">No date is missing.</p>}
    </>
  );
}

export const MissingDates = ({ list, reload = [] }: { list: Undated[]; reload?: string[] }) => <>{list.map((u) => <Missing key={u.lot_id} of={u} reload={reload} />)}</>;

function Missing({ of: u, reload }: { of: Undated; reload: string[] }) {
  const { message, busy, change } = useChange('kitchen', ...reload);
  const [best, setBest] = useState(u.best);
  const [none, setNone] = useState(false);
  const [wrong, setWrong] = useState('');
  const date = async (use_by: string, guess = false) => {
    setWrong('');
    const ok = await change({ kind: 'stock', id: u.lot_id, base_version: u.version, data: { use_by, best_before: guess || best, date_guess: guess } });
    if (ok) offerUndo(`${u.name}: ${guess ? 'about' : best ? 'best before' : 'use by'} ${shortDate(use_by)}`, Promise.resolve(true), async () => {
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
    <section class="card undated">
      <div class="item"><div class="name"><b>{u.name}</b><small class="note">{u.rough && '~'}{amount(u.amount)} · {PLACE[u.place]}</small></div>
        <button class="link" aria-expanded={none} onClick={() => setNone(!none)}>No date on it?</button></div>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      {none ? (
        <>
          <p class="quiet">How long does it keep? Your estimate:</p>
          <div class="choice" role="group" aria-label={`Keeps about, ${u.name}`}>{GUESSES.map(([text, days]) => <button key={days} disabled={busy} onClick={() => date(addDays(today(), days), true)}>{text}</button>)}</div>
          <button class="link" disabled={busy} onClick={never}>{u.name} never needs a date</button>
        </>
      ) : <PackDate date="" best={best} disabled={busy} brief onChange={(d, b) => { if (b !== best) setBest(b); else if (d >= '2024') void date(d); }} />}
    </section>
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

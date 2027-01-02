// The page after the plate: what goes into which box. Only the place is chosen here, the weights are known from the scale.
import type { KitchenView } from '../../server/plan.ts';
import { formatAmount } from '../../shared/amounts.ts';
import { shareText, type Pot } from '../../shared/fresh.ts';
import { addDays, today } from '../../shared/plan.ts';
import { shares, type ToCook } from '../../shared/prep.ts';
import { freeze } from '../../shared/stock.ts';
import { useData } from './data.ts';
import { shortDate, useChange } from './plan.tsx';

/** What no later meal needs gets a box, too. */
const SPARE = 'spare';
const LITTLE = 10; // cooked grams

/** One pot. `frozen`: whose part is in the freezer, by the id of the meal. */
export function Boxes({ pot, batch_id, meals, frozen, set }: { pot: Pot; batch_id?: string; /** The later meals it is for. */ meals: ToCook['meals']; frozen: string[]; set: (frozen: string[]) => void }) {
  const { data: kitchen } = useData<KitchenView>('kitchen');
  const { message, busy, change } = useChange('kitchen');
  const c = pot.recipe.component!;
  const title = <h2>{pot.recipe.title}</h2>;
  const when = (m: { title: string; date: string }, part = '') => <span class="name"><b>{m.title}</b><small class="note">{shortDate(m.date)}{part}</small></span>;
  if (!batch_id) return (
    <section class="card boxes">
      {title}
      {meals.map((m) => <div class="confirm" key={m.id}>{when(m, `: ${shareText(m.basis_g / pot.whole)} of the pot`)}</div>)}
      <p class="quiet">It was not weighed, so in parts. Fridge or freezer is asked after you ate.</p>
    </section>
  );
  const lots = kitchen?.foods.find((f) => f.component_id === pot.recipe.id)?.lots.filter((l) => l.batch_id === batch_id && l.left) ?? [];
  const batch = lots[0]?.batch;
  if (!batch) return kitchen ? null : <p class="quiet">Loading…</p>;
  const factor = batch.cooked_g / batch.basis_g;
  // As the plan stands now: a little more or less may have been shared out after weighing.
  const needs = Map.groupBy(lots.flatMap((l) => l.needed_by), (n) => n.meal_id);
  const rows = shares(meals, batch.basis_g, batch.cooked_g).map((m) => ({ ...m, g: needs.get(m.id)?.reduce((n, x) => n + x.g, 0) ?? m.g }));
  const spare = lots.reduce((n, l) => n + (l.spare ?? 0), 0) * factor;
  const cold = lots.find((l) => l.place === 'fridge');
  const keeps = cold?.use_by ?? (c.fridge_days === null ? null : addDays(today(), c.fridge_days));
  const freezeIt = async (id: string, g: number) => {
    if (cold && (await change(...freeze(cold, Math.min(cold.left!, g / factor))))) set([...frozen, id]);
  };
  const chill = async (id: string, g: number) => {
    const box = lots.filter((l) => l.place === 'freezer').toSorted((a, b) => Math.abs(a.left! - g / factor) - Math.abs(b.left! - g / factor))[0];
    if (box && (await change({ kind: 'stock', id: box.id, base_version: box.version, data: { place: 'fridge', use_by: keeps } }))) set(frozen.filter((x) => x !== id));
  };
  const row = (id: string, name: preact.ComponentChildren, g: number, date = '') => {
    /** Cooked too early for that meal. */
    const late = !!keeps && date > keeps;
    const cool = frozen.includes(id);
    return (
      <li key={id}>
        <div class="confirm">{name}<b>{formatAmount(g, 'g')}</b></div>
        {c.freezer && !(late && cool) && (
          <div class="choice" role="group" aria-label="Where it goes">
            <button disabled={busy} aria-pressed={!cool} onClick={() => cool && keeps && chill(id, g)}>Fridge</button>
            <button disabled={busy || (!cool && !cold)} aria-pressed={cool} onClick={() => cool || freezeIt(id, g)}>Freezer</button>
          </div>
        )}
        {late && <p class="quiet">{cool ? 'Into the freezer, it' : 'It'} doesn't keep that long in the fridge.</p>}
      </li>
    );
  };
  return (
    <section class="card boxes">
      {title}
      {message && <p class="bad" role="alert">{message}</p>}
      <ul>
        {rows.map((m) => row(m.id, when(m), m.g, m.date))}
        {spare >= LITTLE && row(SPARE, <span class="name"><b>Spare</b><small class="note">No meal needs it yet</small></span>, spare)}
      </ul>
      {cold?.use_by && <p class="quiet">In the fridge until {shortDate(cold.use_by)}.</p>}
    </section>
  );
}

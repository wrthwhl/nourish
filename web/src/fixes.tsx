// What the app changed by itself, because it was too small to ask: said once, with Undo.
import { today } from '../../shared/plan.ts';
import { useData, useLocal } from './data.ts';
import { useChange } from './plan.tsx';

/** `meal`: on the page of that meal, where it stays as long as it can be undone. */
export function Fixes({ reload = [], meal }: { reload?: string[]; meal?: string }) {
  const { data } = useData<{ id: string; text: string; meals: string[] }[]>('fixes');
  // Read on this phone. Later it is still in the list of changes.
  const [{ seen }, set] = useLocal<{ seen: Record<string, string> }>('nourish-fixes', { seen: {} });
  const { message, busy, run } = useChange('fixes', 'kitchen', ...reload);
  const list = (data ?? []).filter((f) => (meal ? f.meals.includes(meal) : !seen[f.id]));
  if (!list.length) return message ? <p class="bad" role="alert">{message}</p> : null;
  return (
    <section class="card" role="status">
      <h2>Changed in your plan</h2>
      {message && <p class="bad" role="alert">{message}</p>}
      {list.map((f) => (
        <div class="item" key={f.id}>
          <div class="name">{f.text}</div>
          <button class="link" disabled={busy} onClick={() => run(`plan-changes/${f.id}/undo`, {})}>Undo</button>
          {!meal && <button class="link" onClick={() => set({ seen: { ...Object.fromEntries(Object.entries(seen).slice(-20)), [f.id]: today() } })}>OK</button>}
        </div>
      ))}
    </section>
  );
}

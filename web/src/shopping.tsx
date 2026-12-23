// What to buy: what planned meals need minus the stock, staples running low, and extras.
import { useState } from 'preact/hooks';
import type { KitchenView } from '../../server/plan.ts';
import { PLACES, type Place } from '../../shared/schema.ts';
import type { Bought, Line } from '../../shared/stock.ts';
import { ConfirmCard } from './confirm.tsx';
import { forget, parseNumber, useData } from './data.ts';
import { Suggestions, newId, useChange } from './plan.tsx';
import { PLACE, PackDate, Pick, Tabs, amount, mealText, swissDay } from './stock.tsx';

export function ShoppingPage() {
  const [until, setUntil] = useState('');
  const path = until ? `kitchen?until=${until}` : 'kitchen';
  const { data, error } = useData<KitchenView>(path);
  const { message, busy, change } = useChange('kitchen', path);
  const [ticked, setTicked] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [buying, setBuying] = useState(false);
  if (!data) return <><Tabs shopping /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const { lines, unsure } = data.shopping;
  const chosen = lines.filter((l) => ticked.includes(l.key));
  const extra = (d: object) => change({ kind: 'shopping', id: newId(), data: d }).then((ok) => ok && setAdding(false));
  const remove = (l: Line) => {
    const row = data.items.find((i) => i.id === l.shopping_id)!;
    return change({ kind: 'shopping', id: row.id, base_version: row.version, data: null });
  };
  if (buying && chosen.length) return <BoughtForm lines={chosen} kitchen={data} path={path} close={(done) => { setBuying(false); if (done) setTicked([]); }} />;
  return (
    <>
      <Tabs shopping />
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {message && <p class="bad" role="alert">{message}</p>}
      <ConfirmCard meals={data.open} reload={[path]} folded />
      <Suggestions changes={data.changes} reload={path} />
      <label class="field">For meals until<input type="date" min={data.today} value={data.until} onChange={(e) => { forget('kitchen?'); setUntil(e.currentTarget.value); }} /></label>
      {lines.length > 0 ? (
        <ul class="rows" style={{ marginTop: '8px' }}>
          {lines.map((l) => (
            <li key={l.key} class={`tickable ${ticked.includes(l.key)}`}>
              <button class="tick" role="checkbox" aria-checked={ticked.includes(l.key)} aria-label={`Bought: ${l.name}`} onClick={() => setTicked((t) => (t.includes(l.key) ? t.filter((k) => k !== l.key) : [...t, l.key]))}>{ticked.includes(l.key) && '✓'}</button>
              <span class="name"><b>{l.name}</b>
                {l.sent && <small class="quiet">On your Migros list since {swissDay(l.sent.at)}</small>}
                <small>{l.why.map(mealText).join(' · ')}</small>
                {data.foods.some((f) => f.key === l.key && f.lots.some((x) => x.reserve)) && <small>You have an emergency pack</small>}
                {l.if_eaten && <small class="bad">{l.buy ? `${amount(l.if_eaten)} if you ate the open meals` : 'Only if you ate the open meals'}</small>}
              </span>
              <span class="end"><b>{l.packs ? `${l.packs} ${l.packs === 1 ? 'pack' : 'packs'}` : l.buy ? `${l.about ? '~' : ''}${amount(l.buy)}` : l.if_eaten ? amount(l.if_eaten) : ''}</b>
                {l.packs && l.buy && <small class="quiet">need {l.about && '~'}{amount(l.buy)}</small>}
                {l.shopping_id && data.items.find((i) => i.id === l.shopping_id)?.wanted && <button class="link" disabled={busy} aria-label={`Take ${l.name} off the list`} onClick={() => remove(l)}>{l.ingredient_id ? 'Remove extra' : 'Remove'}</button>}
              </span>
            </li>
          ))}
        </ul>
      ) : <p class="message">{data.foods.length ? 'Nothing to buy.' : 'Enter what is in your pantry first, then the list shows what is missing.'}</p>}
      <div style={{ marginTop: '12px' }}>
        {adding ? <section class="card"><Pick placeholder="What do you need?" pick={(i) => extra({ ingredient_id: i.id })} other={(name) => extra({ name })} /><button class="link" onClick={() => setAdding(false)}>Cancel</button></section>
          : <p class="add-row"><button onClick={() => setAdding(true)}>+ Item</button></p>}
      </div>
      {unsure.length > 0 && (
        <details class="card" open={unsure.length <= 6}>
          <summary>Not sure ({unsure.length})</summary>
          <p class="quiet">Your plan needs this, but Nourish cannot tell whether you have enough.</p>
          {unsure.map((u) => <div class="item" key={`${u.name}/${u.reason}`}><div class="name">{u.name}<small class="note">{u.reason}</small></div><b>{u.need}</b></div>)}
        </details>
      )}
      {chosen.length > 0 && <div class="save-bar"><button class="primary" style={{ width: '100%', minHeight: '54px' }} onClick={() => setBuying(true)}>Bought ({chosen.length})</button></div>}
    </>
  );
}

type Typed = { text: string; unit: 'g' | 'pc'; place: Place; use_by: string; best: boolean };

/** Puts what was bought into the stock, after a look at the amounts. */
function BoughtForm({ lines, kitchen, path, close }: { lines: Line[]; kitchen: KitchenView; path: string; close: (done: boolean) => void }) {
  const { message, busy, run } = useChange('kitchen', path);
  const [wrong, setWrong] = useState('');
  const start = (l: Line): Typed => {
    const lots = kitchen.foods.find((f) => f.key === l.key)?.lots ?? [];
    const want = l.buy ?? l.if_eaten;
    // Pieces stay pieces, otherwise whole packs in grams.
    const full = l.packs && l.pack_g && want?.unit !== 'pc' ? l.packs * l.pack_g : want?.amount;
    return { text: full ? String(+full.toFixed(1)) : '', unit: want?.unit === 'pc' ? 'pc' : 'g', place: lots.find((x) => !x.reserve)?.place ?? 'fridge', use_by: '', best: lots.some((x) => x.best_before) };
  };
  const [typed, setTyped] = useState<Record<string, Typed>>(() => Object.fromEntries(lines.map((l) => [l.key, start(l)])));
  const set = (key: string, t: Partial<Typed>) => setTyped({ ...typed, [key]: { ...typed[key]!, ...t } });
  const leveled = (l: Line) => kitchen.foods.find((f) => f.key === l.key)?.lots.some((x) => x.level);
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      const items: Bought[] = [];
      for (const l of lines) {
        const t = typed[l.key]!;
        const n = parseNumber(t.text);
        const counts = l.ingredient_id && !leveled(l);
        if (counts && !n) return setWrong(`How much ${l.name} did you buy?`);
        items.push({ ingredient_id: l.ingredient_id, shopping_id: l.shopping_id, ...(counts && { amount: n, unit: t.unit, place: t.place, use_by: t.use_by || null, best_before: t.best }) });
      }
      if (await run('bought', { items })) close(true);
    }}>
      <button type="button" class="back" onClick={() => close(false)}>‹ Back</button>
      <h1>What did you buy?</h1>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      {lines.map((l) => {
        const t = typed[l.key]!;
        return (
          <section class="card" key={l.key}>
            <h2>{l.name}</h2>
            {!l.ingredient_id ? <p class="quiet">Comes off the list.</p> : leveled(l) ? <p class="quiet">Marked as “have it”.</p> : (
              <>
                <div class="field">Amount<span class="row" style={{ minWidth: 0 }}>
                  <input class="number" inputMode="decimal" aria-label={`Amount of ${l.name}`} value={t.text} onInput={(e) => set(l.key, { text: e.currentTarget.value })} />
                  <select aria-label="Unit" value={t.unit} onChange={(e) => set(l.key, { unit: e.currentTarget.value as 'g' | 'pc' })}><option>g</option><option>pc</option></select></span></div>
                <label class="field">Place<select value={t.place} onChange={(e) => set(l.key, { place: e.currentTarget.value as Place })}>{PLACES.map((p) => <option key={p} value={p}>{PLACE[p]}</option>)}</select></label>
                <PackDate date={t.use_by} best={t.best} onChange={(use_by, best) => set(l.key, { use_by, best })} />
              </>
            )}
          </section>
        );
      })}
      <button class="primary" disabled={busy} style={{ width: '100%', minHeight: '54px' }}>Put into the pantry</button>
    </form>
  );
}

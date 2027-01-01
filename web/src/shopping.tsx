// What to buy: what planned meals need minus the stock, staples running low, and extras.
import { useState } from 'preact/hooks';
import type { KitchenView } from '../../server/plan.ts';
import { PLACES, type Place } from '../../shared/schema.ts';
import { briefly, bySection } from '../../shared/shopping.ts';
import type { Bought, Line } from '../../shared/stock.ts';
import { ConfirmCard } from './confirm.tsx';
import { MissingDates } from './dates.tsx';
import { SECTION } from './ingredients.tsx';
import { Link } from './nav.tsx';
import { forget, parseNumber, useData, useLocal } from './data.ts';
import { Suggestions, newId, useChange } from './plan.tsx';
import { Fixes } from './fixes.tsx';
import { NoMealYet } from './unplanned.tsx';
import { PLACE, Pick, Tabs, amount, mealText, swissDay } from './stock.tsx';

export function ShoppingPage() {
  const [until, setUntil] = useState('');
  const path = until ? `kitchen?until=${until}` : 'kitchen';
  const { data, error } = useData<KitchenView>(path);
  const { message, busy, change } = useChange('kitchen', path);
  // Kept on the phone: in the shop it is locked and unlocked all the time.
  const [{ ticked }, setTicks] = useLocal<{ ticked: string[] }>('nourish-basket', { ticked: [] });
  const [open, setOpen] = useState('');
  const [adding, setAdding] = useState(false);
  const [buying, setBuying] = useState(false);
  /** What was just put away, in words. */
  const [stored, setStored] = useState<string[]>([]);
  /** The missing dates were put off. */
  const [later, setLater] = useState(false);
  if (!data) return <><Tabs shopping /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const { lines, unsure } = data.shopping;
  const { dates } = data;
  const chosen = lines.filter((l) => ticked.includes(l.key));
  const groups = bySection(lines.filter((l) => !ticked.includes(l.key)));
  /** Forgets ticks of what is no longer on the list. */
  const tick = (key: string) => setTicks({ ticked: ticked.includes(key) ? ticked.filter((k) => k !== key) : [...ticked.filter((k) => lines.some((l) => l.key === k)), key] });
  const extra = (d: object) => change({ kind: 'shopping', id: newId(), data: d }).then((ok) => ok && setAdding(false));
  const remove = (l: Line) => {
    const row = data.items.find((i) => i.id === l.shopping_id)!;
    return change({ kind: 'shopping', id: row.id, base_version: row.version, data: null });
  };
  const rows = (list: Line[]) => (
    <ul class="rows">
      {list.map((l) => {
        const on = ticked.includes(l.key);
        const shown = open === l.key;
        const extraRow = data.items.find((i) => i.id === l.shopping_id)?.wanted;
        return (
          <li key={l.key}>
            <div class={`tickable ${on}`}>
              <button class="tick" role="checkbox" aria-checked={on} aria-label={`In the basket: ${l.name}`} onClick={() => tick(l.key)}>{on && '✓'}</button>
              <button class="line" aria-expanded={shown} onClick={() => setOpen(shown ? '' : l.key)}>
                <span class="name"><b>{l.name}</b><small>{briefly(l).join(' · ')}</small></span>
                <b class="much">{l.packs ? `${l.packs} ${l.packs === 1 ? 'pack' : 'packs'}` : l.buy ? `${l.about ? '~' : ''}${amount(l.buy)}` : l.if_eaten ? amount(l.if_eaten) : ''}</b>
              </button>
            </div>
            {shown && (
              <div class="why">
                {l.why.length > 0 && <ul>{l.why.map((w) => <li key={w}>{mealText(w)}</li>)}</ul>}
                {l.packs && l.buy && <p>You need {l.about && '~'}{amount(l.buy)}{l.pack_g && `, a pack has ${amount({ amount: l.pack_g, unit: 'g' })}`}</p>}
                {l.if_eaten && l.buy && <p class="bad">{amount(l.if_eaten)} if you ate the open meals</p>}
                {data.foods.some((f) => f.key === l.key && f.lots.some((x) => x.reserve)) && <p>You have an emergency pack</p>}
                {l.sent && <p>On your Migros list since {swissDay(l.sent.at)}</p>}
                <div class="row">
                  {l.ingredient_id && <Link class="link" to={`/ingredients/${l.ingredient_id}`}>{l.section ? 'Edit food' : 'Set section'}</Link>}
                  {extraRow && <button class="link" disabled={busy} onClick={() => remove(l)}>{l.ingredient_id ? 'Remove extra' : 'Remove'}</button>}
                </div>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (buying && chosen.length) return <BoughtForm lines={chosen} kitchen={data} path={path} close={(done) => { setBuying(false); setLater(false); setStored(done ?? []); if (done) setTicks({ ticked: [] }); }} />;
  return (
    <>
      <Tabs shopping />
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {message && <p class="bad" role="alert">{message}</p>}
      {stored.length > 0 && <section class="card" role="status"><p>{stored.map((s) => <span class="note" key={s}>✓ {s}</span>)}</p>{(later || !dates.length) && <button class="link" onClick={() => setStored([])}>OK</button>}</section>}
      <Fixes reload={[path]} />
      {stored.length > 0 && !later && dates.length > 0 && <section><h2>{dates.length === 1 ? 'One date is missing' : `${dates.length} dates are missing`}</h2><MissingDates list={dates} reload={[path]} /><p class="add-row"><button onClick={() => setLater(true)}>Later</button></p></section>}
      {stored.length > 0 && (later || !dates.length) && <NoMealYet list={data.unplanned.filter((u) => u.fresh && !u.item.component_id)} reload={[path]} />}
      <ConfirmCard meals={data.open} reload={[path]} folded />
      <Suggestions changes={data.changes} reload={path} />
      <label class="field">For meals until<input type="date" min={data.today} value={data.until} onChange={(e) => { forget('kitchen?'); setUntil(e.currentTarget.value); }} /></label>
      {lines.length > 0 && <div class="basket"><div class="bar" aria-hidden="true"><i style={{ width: `${(chosen.length / lines.length) * 100}%` }} /></div><small class="quiet" role="status">{chosen.length} of {lines.length} in the basket</small></div>}
      {groups.map(([s, list]) => <section key={s}>{(groups.length > 1 || s !== 'other') && <h2 class="aisle">{SECTION[s]}</h2>}{rows(list)}</section>)}
      {chosen.length > 0 && <section class="in-basket"><h2 class="aisle">In the basket</h2>{rows(chosen)}</section>}
      {!lines.length && <p class="message">{data.foods.length ? 'Nothing to buy.' : 'Enter what is in your pantry first, then the list shows what is missing.'}</p>}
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

type Typed = { text: string; unit: 'g' | 'pc'; place: Place };

/** Puts what was bought into the stock, after a look at the amounts. */
function BoughtForm({ lines, kitchen, path, close }: { lines: Line[]; kitchen: KitchenView; path: string; close: (done?: string[]) => void }) {
  const { message, busy, run } = useChange('kitchen', path);
  const [wrong, setWrong] = useState('');
  const start = (l: Line): Typed => {
    const lots = kitchen.foods.find((f) => f.key === l.key)?.lots ?? [];
    const want = l.buy ?? l.if_eaten;
    // Pieces stay pieces, otherwise whole packs in grams.
    const full = l.packs && l.pack_g && want?.unit !== 'pc' ? l.packs * l.pack_g : want?.amount;
    return { text: full ? String(+full.toFixed(1)) : '', unit: want?.unit === 'pc' ? 'pc' : 'g', place: lots.find((x) => !x.reserve)?.place ?? 'fridge' };
  };
  const [typed, setTyped] = useState<Record<string, Typed>>(() => Object.fromEntries(lines.map((l) => [l.key, start(l)])));
  const set = (key: string, t: Partial<Typed>) => setTyped({ ...typed, [key]: { ...typed[key]!, ...t } });
  /** "In the pantry: 1 kg Milk, 6 pc Egg" */
  const told = () => {
    const there = lines.filter((l) => l.ingredient_id);
    const other = lines.filter((l) => !l.ingredient_id);
    const what = (l: Line) => { const t = typed[l.key]!; return leveled(l) ? l.name : `${amount({ amount: parseNumber(t.text)!, unit: t.unit })} ${l.name}`; };
    return [...(there.length ? [`In the pantry: ${there.map(what).join(', ')}`] : []), ...(other.length ? [`Off the list: ${other.map((l) => l.name).join(', ')}`] : [])];
  };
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
        items.push({ ingredient_id: l.ingredient_id, shopping_id: l.shopping_id, ...(counts && { amount: n, unit: t.unit, place: t.place }) });
      }
      if (await run('bought', { items })) close(told());
    }}>
      <button type="button" class="back" onClick={() => close()}>‹ Back</button>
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
              </>
            )}
          </section>
        );
      })}
      <button class="primary" disabled={busy} style={{ width: '100%', minHeight: '54px' }}>Put into the pantry</button>
    </form>
  );
}

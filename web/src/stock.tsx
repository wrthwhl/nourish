// What is at home: by place, with what expires first on top.
import { useState } from 'preact/hooks';
import type { IngredientView } from '../../server/db.ts';
import type { KitchenView } from '../../server/plan.ts';
import { formatAmount } from '../../shared/amounts.ts';
import { addDays, today } from '../../shared/plan.ts';
import { LEVELS, PLACES, type Place } from '../../shared/schema.ts';
import type { Amount, Food, LotView } from '../../shared/stock.ts';
import { ConfirmCard } from './confirm.tsx';
import { parseNumber, useData, useDraft } from './data.ts';
import { Link, goUp, swap } from './nav.tsx';
import { Back, Suggestions, newId, shortDate, useChange } from './plan.tsx';

export const amount = (a: Amount) => formatAmount(a.amount, a.unit);
export const PLACE: Record<Place, string> = { fridge: 'Fridge', freezer: 'Freezer', cupboard: 'Cupboard' };
export const LEVEL = { have: 'Have it', low: 'Running low', empty: 'Empty' } as const;
const inexact = (l: LotView) => l.rough || !l.counted;
const lotText = (l: LotView) => (l.level ? LEVEL[l.level] : `${inexact(l) ? '~' : ''}${formatAmount(l.left!, l.unit)}`);
/** "late/2026-12-26" as words. */
export const mealText = (w: string) => w.replace(/\/(\d{4}-\d\d-\d\d)$/, (_, d) => `, ${shortDate(d)}`);
export const swissDay = (at: string) => shortDate(today(new Date(at)));

export const Tabs = ({ shopping }: { shopping: boolean }) => (
  <div class="two">
    <Link to="/stock" aria-current={shopping ? undefined : 'page'}>At home</Link>
    <Link to="/shopping" aria-current={shopping ? 'page' : undefined}>Shopping list</Link>
  </div>
);

export function StockPage() {
  const { data, error } = useData<KitchenView>('kitchen');
  const [search, setSearch] = useState('');
  if (!data) return <><Tabs shopping={false} /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const q = search.trim().toLowerCase();
  const foods = data.foods.filter((f) => f.name.toLowerCase().includes(q));
  const gone = (f: Food) => f.left?.amount === 0 && !f.lots.some((l) => l.reserve);
  const soon = (f: Food) => f.lots.some((l) => l.use_by && l.use_by <= addDays(data.today, 3) && l.left !== 0 && !l.reserve);
  const first = foods.filter((f) => soon(f) && !gone(f));
  const rest = foods.filter((f) => !first.includes(f) && !gone(f));
  const at = (p: Place) => rest.filter((f) => f.lots[0]!.place === p);
  const sections: [string, Food[]][] = [['Use first', first], ...PLACES.map((p): [string, Food[]] => [PLACE[p], at(p)]), ['Used up', foods.filter(gone)]];
  return (
    <>
      <Tabs shopping={false} />
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      <ConfirmCard meals={data.open} reload={[]} folded />
      <input class="search" type="search" placeholder="Search your stock" aria-label="Search your stock" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      {foods.some((f) => f.if_eaten) && <p class="quiet">* if you ate the meals not confirmed yet</p>}
      {!foods.length && <p class="message">{q ? 'Not in your stock.' : 'Nothing entered yet. Add food here, or tell Claude what you have.'}</p>}
      {sections.map(([title, list]) => list.length > 0 && (
        <section key={title}>
          <h2 style={{ marginTop: '20px' }}>{title}</h2>
          <ul class="rows stock">{list.map((f) => <FoodRow key={f.key} food={f} />)}</ul>
        </section>
      ))}
      <p style={{ marginTop: '14px' }}><Link to="/stock/new" class="wide-button center">+ Add food</Link></p>
      <Suggestions changes={data.changes.filter((c) => c.status === 'accepted')} reload="kitchen" />
    </>
  );
}

function FoodRow({ food: f }: { food: Food }) {
  const packs = f.lots.filter((l) => !l.reserve);
  const spare = f.lots.filter((l) => l.reserve);
  const dates = packs.map((l) => l.use_by).filter((d): d is string => !!d).sort();
  const level = packs.find((l) => l.level)?.level;
  const expired = dates[0] && dates[0] < today();
  return (
    <li>
      <Link to={`/food/${f.key}`}>
        <span class="name">{f.name}
          {dates[0] && <small class={expired ? 'bad' : 'quiet'}>{expired ? 'was to be used by' : 'use by'} {shortDate(dates[0])}</small>}
          {packs.some((l) => l.too_late_for.length) && !expired && <small class="bad">planned after that date</small>}
          {spare.length > 0 && <small class="quiet">{spare.length} emergency {spare.length === 1 ? 'pack' : 'packs'}</small>}
          {(f.short || f.unclear.length > 0) && <small class="bad">please count again</small>}
        </span>
        <span class="end">
          {level ? <span class={level === 'have' ? 'quiet' : 'bad'}>{LEVEL[level]}</span> : packs.length > 0 && <>{packs.some(inexact) && f.left!.amount > 0 ? '~' : ''}{amount(f.left!)}</>}
          {f.if_eaten && <small class="quiet">{amount(f.if_eaten)} if eaten*</small>}
          {!level && f.needed.length > 0 && <small class="quiet">plan needs {f.needed.map(amount).join(' + ')}</small>}
        </span>
      </Link>
    </li>
  );
}

// ---------- one food ----------

export function FoodPage({ id }: { id: string }) {
  const { data, error } = useData<KitchenView>('kitchen');
  const [adding, setAdding] = useState(false);
  const food = data?.foods.find((f) => f.key === id);
  if (!food) return <><Back to="/stock" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? (data ? 'Not in your stock.' : 'Loading…')}</p></>;
  return (
    <>
      <Back to="/stock" />
      <h1>{food.name}</h1>
      {food.component_id && <p class="quiet">Cooked food. The amount is the dry or raw weight it was made from.</p>}
      {food.needed.length > 0 && <p>Your plan needs {food.needed.map(amount).join(' + ')}.</p>}
      {food.if_eaten && <p>If you ate the meals that are not confirmed yet, {amount(food.if_eaten)} would be left.</p>}
      {food.short && <p class="bad">Your meals used more than was there. Please count again.</p>}
      {food.unclear.map((u) => <p class="bad" key={u}>Not counted. {u}</p>)}
      {food.lots.map((l) => <Pack key={l.id} lot={l} />)}
      {adding ? <NewPack food={food} close={() => setAdding(false)} />
        : !food.lots.some((l) => l.level) && <button class="wide-button" onClick={() => setAdding(true)}>+ Another pack</button>}
    </>
  );
}

function Pack({ lot }: { lot: LotView }) {
  const { message, busy, change } = useChange('kitchen');
  const [draft, setDraft] = useDraft<string | undefined>(`stock/${lot.id}`, undefined);
  const [rough, setRough] = useState(lot.rough);
  const [sure, setSure] = useState(false);
  const set = (data: object) => change({ kind: 'stock', id: lot.id, base_version: lot.version, data });
  return (
    <section class="card">
      {message && <p class="bad" role="alert">{message}</p>}
      {lot.level ? (
        <div class="choice" role="group" aria-label="How much is left">{LEVELS.map((v) => <button key={v} aria-pressed={lot.level === v} disabled={busy} onClick={() => set({ level: v })}>{LEVEL[v]}</button>)}</div>
      ) : draft === undefined ? (
        <div class="item">
          <div class="name"><b>{lotText(lot)}</b><small class="note">{lot.counted ? `${lot.rough ? 'estimated' : 'counted'} ${swissDay(lot.counted_at)}` : `calculated since ${swissDay(lot.counted_at)}`}</small></div>
          <button class="amount" onClick={() => { setRough(lot.rough); setDraft(String(+lot.left!.toFixed(1))); }}>Count</button>
        </div>
      ) : (
        <form class="amount-form" onSubmit={async (e) => {
          e.preventDefault();
          const n = parseNumber(draft);
          if (n != null && (await set({ amount: n, rough }))) setDraft(undefined);
        }}>
          <input class="number" inputMode="decimal" autoFocus aria-label={`Amount in ${lot.unit}`} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> {lot.unit}
          <label class="row"><input type="checkbox" checked={rough} onChange={(e) => setRough(e.currentTarget.checked)} /> about</label>
          <button class="primary" disabled={busy}>Save</button>
          <button type="button" class="link" onClick={() => set({ amount: 0, rough: false }).then((ok) => ok && setDraft(undefined))}>None left</button>
          <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
        </form>
      )}
      {lot.too_late_for.length > 0 && <p class="bad">Not used for {lot.too_late_for.map(mealText).join('; ')}: that is after the use-by date.</p>}
      <label class="field">Use by<input type="date" value={lot.use_by ?? ''} disabled={busy} onChange={(e) => set({ use_by: e.currentTarget.value || null })} /></label>
      <label class="field">Place<select value={lot.place} disabled={busy} onChange={(e) => set({ place: e.currentTarget.value })}>{PLACES.map((p) => <option key={p} value={p}>{PLACE[p]}</option>)}</select></label>
      {!lot.level && <label class="field">Emergency pack, not for the plan<input type="checkbox" checked={lot.reserve} disabled={busy} onChange={(e) => set({ reserve: e.currentTarget.checked })} /></label>}
      {lot.note && <p class="quiet">{lot.note}</p>}
      <div class="row">
        {sure ? <><span>Remove this entry?</span><button class="danger" disabled={busy} onClick={() => change({ kind: 'stock', id: lot.id, base_version: lot.version, data: null })}>Remove</button><button class="link" onClick={() => setSure(false)}>Keep</button></>
          : <button class="danger" onClick={() => setSure(true)}>Remove</button>}
      </div>
    </section>
  );
}

type Known = Pick<Food, 'ingredient_id' | 'component_id' | 'name'> & { lots: LotView[] };

/** A new pack. For food not yet in the stock, oil and spices can have a level instead of an amount. */
function NewPack({ food, close, levels = false }: { food: Known; close: () => void; levels?: boolean }) {
  const { message, busy, change } = useChange('kitchen');
  const last = food.lots.find((l) => !l.reserve);
  const [by, setBy] = useState<'g' | 'pc' | 'level'>(last?.unit ?? 'g');
  const [text, setText] = useState('');
  const [rough, setRough] = useState(false);
  const [place, setPlace] = useState<Place>(last?.place ?? 'fridge');
  const [useBy, setUseBy] = useState('');
  const [wrong, setWrong] = useState('');
  return (
    <form class="card" onSubmit={async (e) => {
      e.preventDefault();
      const n = parseNumber(text);
      if (by !== 'level' && n == null) return setWrong('Give an amount.');
      const data = { ingredient_id: food.ingredient_id, component_id: food.component_id, place, use_by: useBy || null, ...(by === 'level' ? { level: 'have' as const } : { amount: n!, unit: by, rough }) };
      if (await change({ kind: 'stock', id: newId(), data })) close();
    }}>
      <h2>{food.lots.length ? 'Another pack' : food.name}</h2>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <div class="choice" role="group" aria-label="Measured in">
        {([['g', 'Grams'], ...(food.component_id ? [] : [['pc', 'Pieces']]), ...(levels && !food.component_id ? [['level', 'No amount']] : [])] as [typeof by, string][]).map(([v, t]) => <button type="button" key={v} aria-pressed={by === v} onClick={() => { setBy(v); if (v === 'level') setPlace('cupboard'); }}>{t}</button>)}
      </div>
      {by === 'level' ? <p class="quiet">For oil, spices and the like: have it, running low or empty.</p> : (
        <div class="row">
          <input class="number" inputMode="decimal" aria-label="Amount" autoFocus value={text} onInput={(e) => setText(e.currentTarget.value)} /> {by}
          <label class="row"><input type="checkbox" checked={rough} onChange={(e) => setRough(e.currentTarget.checked)} /> about</label>
        </div>
      )}
      <label class="field">Place<select value={place} onChange={(e) => setPlace(e.currentTarget.value as Place)}>{PLACES.map((p) => <option key={p} value={p}>{PLACE[p]}</option>)}</select></label>
      {by !== 'level' && <label class="field">Use by<input type="date" value={useBy} onChange={(e) => setUseBy(e.currentTarget.value)} /></label>}
      <button class="primary" disabled={busy}>Save</button> <button type="button" class="link" onClick={close}>Cancel</button>
    </form>
  );
}

export function NewFood() {
  const { data } = useData<KitchenView>('kitchen');
  const [picked, setPicked] = useState<IngredientView>();
  return (
    <>
      <Back to="/stock" />
      <h1>Add food</h1>
      {picked ? <NewPack levels food={{ ingredient_id: picked.id, component_id: null, name: picked.name, lots: [] }} close={() => goUp('/stock')} />
        : <Pick placeholder="Search ingredients" pick={(i) => (data?.foods.some((f) => f.ingredient_id === i.id) ? swap(`/food/i/${i.id}`) : setPicked(i))} />}
    </>
  );
}

export function Pick({ placeholder, pick, other }: { placeholder: string; pick: (i: IngredientView) => void; other?: (name: string) => void }) {
  const { data } = useData<IngredientView[]>('ingredients');
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const found = q ? (data ?? []).filter((i) => i.name.toLowerCase().includes(q)).slice(0, 8) : [];
  return (
    <>
      <input class="search" type="search" placeholder={placeholder} aria-label={placeholder} autoFocus value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      {(found.length > 0 || (q && other)) && (
        <ul class="rows pick">
          {found.map((i) => <li key={i.id}><button onClick={() => pick(i)}>{i.name}</button></li>)}
          {q && other && <li><button onClick={() => other(search.trim())}>“{search.trim()}” <small class="quiet">not food</small></button></li>}
        </ul>
      )}
      {q && !found.length && !other && <p class="quiet">Nothing found. Ask Claude to add it as an ingredient.</p>}
    </>
  );
}

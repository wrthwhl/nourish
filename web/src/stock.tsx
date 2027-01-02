// What is at home: by place, with what expires first on top.
import { useState } from 'preact/hooks';
import type { IngredientView } from '../../server/db.ts';
import type { KitchenView } from '../../server/plan.ts';
import { formatAmount, formatFood, formatPortions } from '../../shared/amounts.ts';
import { addDays, today } from '../../shared/plan.ts';
import { LEVELS, PLACES, type Place } from '../../shared/schema.ts';
import { freeze, type Amount, type Food, type LotView, type Unplanned } from '../../shared/stock.ts';
import { ConfirmCard } from './confirm.tsx';
import { DatesLink, needsDate } from './dates.tsx';
import { parseNumber, useData, useDraft } from './data.ts';
import { Link, goUp, swap } from './nav.tsx';
import { PrepLink } from './prep.tsx';
import { Back, ByClaude, newId, shortDate, useChange } from './plan.tsx';
import { typeHere } from './typing.ts';
import { One, useLater } from './unplanned.tsx';

export const amount = (a: Amount) => formatAmount(a.amount, a.unit);
export const PLACE: Record<Place, string> = { fridge: 'Fridge', freezer: 'Freezer', cupboard: 'Cupboard' };
export const LEVEL = { have: 'Have it', low: 'Running low', empty: 'Empty' } as const;
const g = (n: number) => formatAmount(n, 'g');
const inexact = (l: LotView) => l.rough || !l.counted;
const lotText = (l: LotView) => (l.level ? LEVEL[l.level] : `${inexact(l) ? '~' : ''}${l.cooked_left !== null ? `${isDish(l) ? `${formatPortions(l.left!)}, ` : ''}${g(l.cooked_left)} cooked` : formatFood(l.left!, l.unit, !!l.component_id)}`);
/** Food bought by the piece is counted in pieces, as on the shopping list, with the weight next to it. */
const inPieces = (f: Pick<Food, 'piece_g'>, a: Amount | null) => (f.piece_g && a?.unit === 'g' ? amount({ amount: +(a.amount / f.piece_g).toFixed(1), unit: 'pc' }) : null);
const either = (f: Pick<Food, 'piece_g'>) => (a: Amount) => inPieces(f, a) ?? amount(a);
/** Cooked food in portions, such as chili. */
const isDish = (l: LotView) => !!l.component_id && l.unit === 'pc';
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
  const late = data.late.filter((l) => !l.covered);
  const q = search.trim().toLowerCase();
  const boxes = data.foods.flatMap((f) => f.lots.filter((l) => f.component_id && !l.reserve && l.left).map((lot) => ({ f, lot })))
    .filter(({ f }) => f.name.toLowerCase().includes(q)).sort((a, b) => (a.lot.use_by ?? '9').localeCompare(b.lot.use_by ?? '9'));
  const frozen = boxes.filter((b) => b.lot.place === 'freezer').length;
  const isBox = (f: Food) => boxes.some((b) => b.f === f);
  const foods = data.foods.filter((f) => !isBox(f) && f.name.toLowerCase().includes(q));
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
      <input class="search" type="search" placeholder="Search your pantry" aria-label="Search your pantry" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      <PrepLink />
      <DatesLink count={data.dates.length} />
      {!q && late.length > 0 && (
        <details class="card late">
          <summary>{late.length === 1 ? 'One meal is' : `${late.length} meals are`} planned after a use-by date</summary>
          <p class="quiet">{data.shopping.trips.length ? 'No shopping trip brings new food in time.' : 'They need new food, which is on the shopping list, or an earlier day.'}</p>
          {late.map((l) => <div class="item" key={l.meal_id}><div class="name"><Link to={`/meal/${l.meal_id}`}>{l.title}</Link>, {shortDate(l.date)}<small class="note">{l.foods.map((f) => `${f.name}, use by ${shortDate(f.use_by)}`).join(' · ')}</small></div></div>)}
        </details>
      )}
      {(foods.length > 0 || boxes.length > 0) && <p class="quiet">Tap an amount to count.</p>}
      {foods.some((f) => f.if_eaten) && <p class="quiet">* if you ate the meals not confirmed yet</p>}
      {!foods.length && !boxes.length && <p class="message">{q ? 'Not in your pantry.' : 'Nothing entered yet. Add food here, or tell Claude what you have.'}</p>}
      {boxes.length > 0 && (
        <section>
          <h2 style={{ marginTop: '20px' }}>Cooked{frozen > 0 && <small class="quiet"> · {frozen} {frozen === 1 ? 'box' : 'boxes'} in the freezer</small>}</h2>
          <ul class="rows stock">{boxes.map(({ f, lot }) => <BoxRow key={lot.id} food={f} lot={lot} today={data.today} />)}</ul>
        </section>
      )}
      {sections.map(([title, list]) => list.length > 0 && (
        <section key={title}>
          <h2 style={{ marginTop: '20px' }}>{title}</h2>
          <ul class="rows stock">{list.map((f) => <FoodRow key={f.key} food={f} />)}</ul>
        </section>
      ))}
      <p class="add-row"><Link to="/stock/new">+ Food</Link> <Link to="/stock/cooked">+ Cooked food</Link></p>
      <ByClaude page="pantry" reload="kitchen" />
    </>
  );
}

const dateText = (l: LotView) => l.date_guess ? `${l.best_before ? 'best before' : 'use by'} about ${shortDate(l.use_by!)}, your estimate` : `${l.best_before ? 'best before' : 'use by'} ${shortDate(l.use_by!)}${l.best_before && l.use_by! < today() ? ', check it before use' : ''}`;

export const KindOfDate = ({ best, disabled, onChange }: { best: boolean; disabled?: boolean; onChange: (best: boolean) => void }) => (
  <select aria-label="Kind of date" value={best ? 'best' : 'use'} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value === 'best')}><option value="use">Use by</option><option value="best">Best before</option></select>
);

/** The date on a pack, and which kind it is. */
export function PackDate({ date, best, disabled, brief, onChange }: { date: string; best: boolean; disabled?: boolean; /** Without the explanation. */ brief?: boolean; onChange: (date: string, best: boolean) => void }) {
  return (
    <>
      <div class="field">
        <KindOfDate best={best} disabled={disabled} onChange={(b) => onChange(date, b)} />
        <input type="date" aria-label={best ? 'Best before' : 'Use by'} value={date} disabled={disabled} onChange={(e) => onChange(e.currentTarget.value, best)} />
      </div>
      {best && !brief && <p class="quiet">Still counts after this date. Look, smell and taste first.</p>}
    </>
  );
}

/** When a box needs attention: it expires, or nobody plans to eat it in time. */
function warning(l: LotView, now: string): { text: string; bad: boolean } {
  if (l.use_by && l.use_by < now) return { text: `was to be used by ${shortDate(l.use_by)}`, bad: true };
  const spare = l.batch ? (l.spare! * l.batch.cooked_g) / l.batch.basis_g : l.spare!;
  const unplanned = !l.needed_by.length ? 'no meal planned' : isDish(l) && !l.batch ? (spare >= 0.1 ? `${formatPortions(spare)} not planned` : '') : spare >= 10 ? `${g(spare)} not planned` : '';
  if (l.use_by && l.use_by <= addDays(now, 1)) return { text: `use by ${l.use_by === now ? 'today' : 'tomorrow'}${unplanned && `, ${unplanned}`}`, bad: false };
  return { text: unplanned, bad: false };
}

function BoxRow({ food: f, lot, today: now }: { food: Food; lot: LotView; today: string }) {
  const warn = warning(lot, now);
  const next = lot.needed_by[0];
  const [counting, setCounting] = useState(false);
  return (
    <li>
      <div class="countable"><Link to={`/food/${f.key}`}>
        <span class="name">{f.name}
          <small class="quiet">{[lot.batch && `cooked ${swissDay(lot.batch.cooked_at)}`, lot.use_by && lot.use_by > addDays(now, 1) && `use by ${shortDate(lot.use_by)}`, lot.place === 'freezer' && 'freezer'].filter(Boolean).join(' · ')}</small>
          {warn.text && <small class={warn.bad ? 'bad' : 'quiet'}>{warn.text}</small>}
          {(f.short || f.unclear.length > 0) && <small>please count again</small>}
        </span></Link>
        <button class="end" aria-expanded={counting} aria-label={`Count ${f.name}, ${lotText(lot)}`} onClick={() => setCounting(!counting)}>
          {isDish(lot) ? <>{inexact(lot) ? '~' : ''}{formatPortions(lot.left!)}{lot.cooked_left !== null && <small class="quiet">{g(lot.cooked_left)}</small>}</>
            : lot.cooked_left !== null ? `${inexact(lot) ? '~' : ''}${g(lot.cooked_left)}` : <>{lotText(lot)}<small class="quiet">before cooking</small></>}
          {next && <small class="quiet">{isDish(lot) && !lot.batch ? formatPortions(next.g) : g(next.g)} {next.date === now ? 'today' : shortDate(next.date)}{lot.needed_by.length > 1 && ` + ${lot.needed_by.length - 1} more`}</small>}
        </button>
      </div>
      {counting && <CountHere lots={[lot]} done={() => setCounting(false)} />}
    </li>
  );
}

function FoodRow({ food: f }: { food: Food }) {
  const packs = f.lots.filter((l) => !l.reserve);
  const spare = f.lots.filter((l) => l.reserve);
  const first = packs.filter((l) => l.use_by).sort((a, b) => a.use_by!.localeCompare(b.use_by!));
  // A use-by date in the past matters more than any other date.
  const next = first.find((l) => !l.best_before && l.use_by! < today()) ?? first[0];
  const level = packs.find((l) => l.level)?.level;
  const expired = next && !next.best_before && next.use_by! < today();
  const [counting, setCounting] = useState(false);
  // With packs of different dates, how much has the early one.
  const same = packs.filter((l) => next && l.use_by === next.use_by && l.best_before === next.best_before);
  const part = same.length > 0 && same.length < packs.filter((l) => l.left !== 0).length && same.every((l) => l.left && l.unit === same[0]!.unit) ? `${same.some(inexact) ? '~' : ''}${either(f)({ amount: same.reduce((n, l) => n + l.left!, 0), unit: same[0]!.unit! })} ` : '';
  return (
    <li>
      <div class="countable"><Link to={`/food/${f.key}`}>
        <span class="name">{f.name}
          {next && <small class={expired ? 'bad' : 'quiet'}>{part}{expired ? `was to be used by ${shortDate(next.use_by!)}` : dateText(next)}</small>}
          {spare.length > 0 && <small class="quiet">{spare.length} emergency {spare.length === 1 ? 'pack' : 'packs'}</small>}
          {(f.short || f.unclear.length > 0) && <small>please count again</small>}
        </span></Link>
        <button class="end" disabled={!packs.length} aria-expanded={counting} aria-label={`Count ${f.name}`} onClick={() => setCounting(!counting)}>
          {level ? <span class={level === 'have' ? 'quiet' : ''}>{LEVEL[level]}</span> : packs.length > 0 && <>{packs.some(inexact) && f.left!.amount > 0 ? '~' : ''}{either(f)(f.left!)}{inPieces(f, f.left) && <small class="quiet">{amount(f.left!)}</small>}</>}
          {f.if_eaten && <small class="quiet">{either(f)(f.if_eaten)} if eaten*</small>}
          {!level && f.needed.length > 0 && <small class="quiet">plan needs {f.needed.map(either(f)).join(' + ')}</small>}
        </button>
      </div>
      {counting && <CountHere lots={packs} piece_g={f.piece_g} done={() => setCounting(false)} />}
    </li>
  );
}

// ---------- one food ----------

export function FoodPage({ id }: { id: string }) {
  const { data, error } = useData<KitchenView>('kitchen');
  const [adding, setAdding] = useState(false);
  const food = data?.foods.find((f) => f.key === id);
  if (!food) return <><Back to="/stock" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? (data ? 'Not in your pantry.' : 'Loading…')}</p></>;
  return (
    <>
      <Back to="/stock" />
      <h1>{food.name}</h1>
      {food.component_id && food.lots.some((l) => !l.batch && !isDish(l)) && <p class="quiet">Not weighed after cooking: the amount is the dry or raw weight it was made from.</p>}
      {food.needed.length > 0 && !food.component_id && <p>Your plan needs {food.needed.map(either(food)).join(' + ')}.</p>}
      {food.if_eaten && !food.component_id && <p>If you ate the meals that are not confirmed yet, {either(food)(food.if_eaten)} would be left.</p>}
      {food.short && <p class="bad">Your meals used more than was there. Please count again.</p>}
      {food.unclear.map((u) => <p class="bad" key={u}>Not counted. {u}</p>)}
      {food.undated && <NoDate food={food.undated} />}
      {food.lots.map((l) => <Pack key={l.id} lot={l} component={food.component} piece_g={food.piece_g} unplanned={data!.unplanned.find((u) => u.lot_id === l.id)} />)}
      {food.component_id ? <p class="add-row"><Link to={`/stock/cooked/${food.component_id}`}>+ Weigh another batch</Link></p>
        : adding ? <NewPack food={food} close={() => setAdding(false)} />
        : !food.lots.some((l) => l.level) && <p class="add-row"><button onClick={() => setAdding(true)}>+ Another pack</button></p>}
    </>
  );
}

function NoDate({ food }: { food: { id: string; version: number } }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  return (
    <>
      <p class="quiet">Needs no date. <button class="link" disabled={busy} onClick={async () => { setBusy(true); setMessage(await needsDate(food, true)); setBusy(false); }}>Ask for dates again</button></p>
      {message && <p class="bad" role="alert">{message}</p>}
    </>
  );
}

const counted = (l: LotView) => (l.counted ? `${l.rough ? 'estimated' : l.batch?.cooked_at === l.counted_at ? 'weighed' : 'counted'} ${swissDay(l.counted_at)}` : `calculated since ${swissDay(l.counted_at)}`);

/** Typing what is left: on the page of the food, and right in the list. */
function Count({ lot, piece_g = null, done }: { lot: LotView; piece_g?: number | null; done: () => void }) {
  const { message, busy, change } = useChange('kitchen');
  const { batch } = lot;
  /** A dish is counted in portions, or on the scale if its batch was weighed. */
  const dish = isDish(lot);
  const [weighed, setWeighed] = useState(!!batch && !dish);
  /** Food bought by the piece can be counted or weighed. */
  const countable = !batch && !dish && lot.unit === 'g' ? piece_g : null;
  const [pieces, setPieces] = useState(!!countable);
  const factor = countable && pieces ? countable : 1;
  const shown = (weighed: boolean) => String(+(weighed ? lot.cooked_left ?? lot.left! : lot.left!).toFixed(weighed ? 0 : dish ? 2 : 1));
  const inPc = () => String(+(lot.left! / countable!).toFixed(1));
  const [draft, setDraft] = useState(countable ? inPc() : shown(weighed));
  const [rough, setRough] = useState(lot.rough);
  const unit = weighed ? 'g cooked' : dish ? 'portions' : lot.component_id ? 'g before cooking' : lot.unit;
  const set = async (n: number, rough: boolean) => { if (await change({ kind: 'stock', id: lot.id, base_version: lot.version, data: { ...(weighed && n ? { cooked_g: n } : { amount: n }), rough } })) done(); };
  return (
    <form class="amount-form" onSubmit={(e) => {
      e.preventDefault();
      const n = parseNumber(draft);
      if (n != null) void set(factor === 1 ? n : draft === inPc() ? lot.left! : +(n * factor).toFixed(1), rough); // Rounded pieces must not change what nobody corrected.
    }}>
      {message && <p class="bad" role="alert">{message}</p>}
      <input class="number" inputMode="decimal" ref={typeHere} aria-label={`Amount in ${countable && pieces ? 'pieces' : unit}`} value={draft} onFocus={(e) => e.currentTarget.select()} onInput={(e) => setDraft(e.currentTarget.value)} />{' '}
      {dish && batch ? <select aria-label="Measured in" value={weighed ? 'g' : 'pc'} onChange={(e) => { const g = e.currentTarget.value === 'g'; setWeighed(g); setDraft(shown(g)); }}><option value="pc">portions</option><option value="g">g cooked</option></select>
        : countable ? <select aria-label="Measured in" value={pieces ? 'pc' : 'g'} onChange={(e) => { const pc = e.currentTarget.value === 'pc'; setPieces(pc); setDraft(pc ? inPc() : shown(false)); }}><option value="pc">pc</option><option value="g">g</option></select> : unit}
      <label class="row"><input type="checkbox" checked={rough} onChange={(e) => setRough(e.currentTarget.checked)} /> about</label>
      <button class="primary" disabled={busy}>Save</button>
      <button type="button" class="link" disabled={busy} onClick={() => set(0, false)}>None left</button>
      <button type="button" class="link" onClick={done}>Cancel</button>
    </form>
  );
}

const Levels = ({ lot, busy, set }: { lot: LotView; busy: boolean; set: (level: LotView['level']) => void }) => (
  <div class="choice" role="group" aria-label="How much is left">{LEVELS.map((v) => <button key={v} aria-pressed={lot.level === v} disabled={busy} onClick={() => set(v)}>{LEVEL[v]}</button>)}</div>
);

/** In the list, below its row. Several packs are counted one by one. */
function CountHere({ lots, piece_g = null, done }: { lots: LotView[]; piece_g?: number | null; done: () => void }) {
  const { message, busy, change } = useChange('kitchen');
  return (
    <div class="count-here">
      {message && <p class="bad" role="alert">{message}</p>}
      {lots.map((l) => (
        <div key={l.id}>
          {lots.length > 1 && <small class="note">{[PLACE[l.place], l.use_by && dateText(l), lotText(l)].filter(Boolean).join(' · ')}</small>}
          {l.level ? <Levels lot={l} busy={busy} set={async (level) => { if (await change({ kind: 'stock', id: l.id, base_version: l.version, data: { level } })) done(); }} /> : <Count key={l.version} lot={l} piece_g={piece_g} done={done} />}
        </div>
      ))}
    </div>
  );
}

function Pack({ lot, component, piece_g, unplanned }: { lot: LotView; component: Food['component']; piece_g: number | null; /** No meal uses it in time. */ unplanned?: Unplanned }) {
  const { message, busy, change } = useChange('kitchen');
  const [counting, setCounting] = useState(false);
  const [sure, setSure] = useState(false);
  const set = (data: object) => change({ kind: 'stock', id: lot.id, base_version: lot.version, data });
  const { batch } = lot;
  const warn = warning(lot, today());
  const { open, later } = useLater();
  const ask = !!unplanned && open(unplanned);
  return (
    <section class="card">
      {message && <p class="bad" role="alert">{message}</p>}
      {lot.level ? (
        <Levels lot={lot} busy={busy} set={(level) => void set({ level })} />
      ) : !counting ? (
        <div class="item">
          <div class="name"><b>{lot.unit === 'g' && piece_g && !lot.level ? `${inexact(lot) ? '~' : ''}${inPieces({ piece_g }, { amount: lot.left!, unit: 'g' })}, ${amount({ amount: lot.left!, unit: 'g' })}` : lotText(lot)}</b><small class="note">{counted(lot)}</small></div>
          <button class="amount" onClick={() => setCounting(true)}>Count</button>
        </div>
      ) : <Count lot={lot} piece_g={piece_g} done={() => setCounting(false)} />}
      {batch && <Batch batch={batch} made={component?.dish ? formatPortions(batch.basis_g) : `${g(batch.basis_g)} ${component?.basis ?? 'before cooking'}`} />}
      {lot.went_in.length > 0 && <p class="quiet">Not as in the recipe. In it: {lot.went_in.join(', ')}.</p>}
      {lot.component_id && lot.needed_by.map((n) => <p key={n.meal_id}><Link to={`/meal/${n.meal_id}`}>{n.title}</Link>, {shortDate(n.date)}: <b>{batch ? g(n.g) : isDish(lot) ? formatPortions(n.g) : `${g(n.g)} before cooking`}</b></p>)}
      {unplanned && ask && <One of={unplanned} reload={[]} later={() => later(unplanned)} own />}
      {lot.component_id && lot.left !== 0 && warn.text && !(unplanned && ask) && <p class={warn.bad ? 'bad' : 'quiet'}>{warn.text.replace(/^./, (x) => x.toUpperCase())}</p>}
      {lot.too_late_for.length > 0 && <details class="too-old"><summary>Too old for {lot.too_late_for.length === 1 ? 'one meal' : `${lot.too_late_for.length} meals`}</summary><ul>{lot.too_late_for.map((m) => <li key={m}>{mealText(m)}</li>)}</ul></details>}
      {lot.component_id ? <label class="field">Use by<input type="date" value={lot.use_by ?? ''} disabled={busy} onChange={(e) => set({ use_by: e.currentTarget.value || null })} /></label>
        : <PackDate date={lot.use_by ?? ''} best={lot.best_before} disabled={busy} onChange={(d, best_before) => set({ use_by: d || null, best_before })} />}
      {lot.date_guess && lot.use_by && <p class="quiet">This date is your estimate.</p>}
      {lot.component_id ? component?.freezer && (lot.place === 'freezer' ? <div class="confirm"><button disabled={busy} onClick={() => set({ place: 'fridge' })}>Move to the fridge</button></div> : !!lot.left && <Freeze lot={lot} busy={busy} save={(part) => change(...freeze(lot, part))} />)
        : <label class="field">Place<select value={lot.place} disabled={busy} onChange={(e) => set({ place: e.currentTarget.value })}>{PLACES.map((p) => <option key={p} value={p}>{PLACE[p]}</option>)}</select></label>}
      {!lot.level && !batch && <label class="field">Emergency pack, not for the plan<input type="checkbox" checked={lot.reserve} disabled={busy} onChange={(e) => set({ reserve: e.currentTarget.checked })} /></label>}
      {lot.note && <p class="quiet">{lot.note}</p>}
      <div class="row">
        {sure ? <><span>{batch ? 'Remove the whole batch? What went in goes back to your stock.' : 'Remove this entry?'}</span><button class="danger" disabled={busy} onClick={() => change(batch ? { kind: 'batch', id: batch.id, base_version: batch.version, data: null } : { kind: 'stock', id: lot.id, base_version: lot.version, data: null })}>Remove</button><button class="link" onClick={() => setSure(false)}>Keep</button></>
          : <button class="danger" onClick={() => setSure(true)}>{batch ? 'Entered by mistake' : 'Remove'}</button>}
      </div>
    </section>
  );
}

/** All of a box, or a part of it. Suggests what no meal needs. Typed as it is on the scale: cooked grams if it was weighed, a dish in portions. */
function Freeze({ lot, busy, save }: { lot: LotView; busy: boolean; save: (part: number) => Promise<boolean> }) {
  const [draft, setDraft] = useDraft<string | undefined>(`freeze/${lot.id}`, undefined);
  const [wrong, setWrong] = useState('');
  const dish = isDish(lot);
  const factor = !dish && lot.batch ? lot.batch.cooked_g / lot.batch.basis_g : 1;
  const left = lot.left! * factor;
  const shown = (n: number) => String(+n.toFixed(dish ? 2 : 0));
  const unit = dish ? 'portions' : lot.batch ? 'g cooked' : 'g before cooking';
  if (draft === undefined) return (
    <div class="confirm">
      <button disabled={busy} onClick={() => save(lot.left!)}>Freeze all, {dish ? formatPortions(lot.left!) : g(left)}</button>
      <button disabled={busy} onClick={() => setDraft(shown(lot.spare && lot.needed_by.length ? lot.spare * factor : left / 2))}>Freeze a part</button>
    </div>
  );
  return (
    <form class="amount-form" onSubmit={async (e) => {
      e.preventDefault();
      const n = parseNumber(draft);
      if (!n || n > left + 0.5) return setWrong(`Give an amount up to ${shown(left)}.`);
      setWrong('');
      if (await save(Math.min(lot.left!, n / factor))) setDraft(undefined);
    }}>
      <input class="number" inputMode="decimal" ref={typeHere} aria-label={`Freeze, in ${unit}`} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> {unit} of {shown(left)}
      <button class="primary" disabled={busy}>Freeze</button>
      <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
      {wrong && <p class="bad" role="alert">{wrong}</p>}
    </form>
  );
}

/** What went in and came out. The cooked weight can be corrected, then all boxes and meals follow. */
function Batch({ batch: b, made }: { batch: NonNullable<LotView['batch']>; made: string }) {
  const { message, busy, change } = useChange('kitchen');
  const [draft, setDraft] = useDraft<string | undefined>(`batch/${b.id}`, undefined);
  if (draft === undefined) return <div class="item"><div class="name">Cooked weight<small class="note">from {made}, {swissDay(b.cooked_at)}</small></div><button class="amount" aria-label={`Correct the cooked weight, ${g(b.cooked_g)}`} onClick={() => setDraft(String(b.cooked_g))}>{g(b.cooked_g)}</button></div>;
  return (
    <form class="amount-form" onSubmit={async (e) => {
      e.preventDefault();
      const n = parseNumber(draft);
      if (n && (await change({ kind: 'batch', id: b.id, base_version: b.version, data: { cooked_g: n } }))) setDraft(undefined);
    }}>
      {made} gave <input class="number" inputMode="decimal" ref={typeHere} aria-label="Cooked weight in g" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> g cooked
      <button class="primary" disabled={busy}>Save</button>
      <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
      {message && <p class="bad" role="alert">{message}</p>}
    </form>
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
  const [best, setBest] = useState(!!last?.best_before);
  const [wrong, setWrong] = useState('');
  return (
    <form class="card" onSubmit={async (e) => {
      e.preventDefault();
      const n = parseNumber(text);
      if (by !== 'level' && n == null) return setWrong('Give an amount.');
      const data = { ingredient_id: food.ingredient_id, component_id: food.component_id, place, use_by: useBy || null, best_before: best && !!useBy, ...(by === 'level' ? { level: 'have' as const } : { amount: n!, unit: by, rough }) };
      if (await change({ kind: 'stock', id: newId(), data })) close();
    }}>
      <h2>{food.lots.length ? 'Another pack' : food.name}</h2>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <div class="choice" role="group" aria-label="Measured in">
        {([['g', 'Grams'], ...(food.component_id ? [] : [['pc', 'Pieces']]), ...(levels && !food.component_id ? [['level', 'No amount']] : [])] as [typeof by, string][]).map(([v, t]) => <button type="button" key={v} aria-pressed={by === v} onClick={() => { setBy(v); if (v === 'level') setPlace('cupboard'); }}>{t}</button>)}
      </div>
      {by === 'level' ? <p class="quiet">For oil, spices and the like: have it, running low or empty.</p> : (
        <div class="row">
          <input class="number" inputMode="decimal" aria-label="Amount" ref={typeHere} value={text} onInput={(e) => setText(e.currentTarget.value)} /> {by}
          <label class="row"><input type="checkbox" checked={rough} onChange={(e) => setRough(e.currentTarget.checked)} /> about</label>
        </div>
      )}
      <label class="field">Place<select value={place} onChange={(e) => setPlace(e.currentTarget.value as Place)}>{PLACES.map((p) => <option key={p} value={p}>{PLACE[p]}</option>)}</select></label>
      {by !== 'level' && (food.component_id ? <label class="field">Use by<input type="date" value={useBy} onChange={(e) => setUseBy(e.currentTarget.value)} /></label>
        : <PackDate date={useBy} best={best} onChange={(d, b) => { setUseBy(d); setBest(b); }} />)}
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

export function Pick({ placeholder, pick, other, boxes = [] }: { placeholder: string; /** Cooked food that can be picked too. */ boxes?: { name: string; pick: () => void }[]; pick: (i: IngredientView) => void; other?: (name: string) => void }) {
  const { data } = useData<IngredientView[]>('ingredients');
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const found = q ? (data ?? []).filter((i) => i.name.toLowerCase().includes(q)).slice(0, 8) : [];
  const cooked = q ? boxes.filter((b) => b.name.toLowerCase().includes(q)) : [];
  return (
    <>
      <input class="search" type="search" placeholder={placeholder} aria-label={placeholder} ref={typeHere} value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      {(found.length > 0 || cooked.length > 0 || (q && other)) && (
        <ul class="rows pick">
          {cooked.map((b) => <li key={b.name}><button type="button" onClick={b.pick}>{b.name} <small class="quiet">cooked</small></button></li>)}
          {found.map((i) => <li key={i.id}><button type="button" onClick={() => pick(i)}>{i.name}</button></li>)}
          {q && other && <li><button onClick={() => other(search.trim())}>“{search.trim()}” <small class="quiet">not food</small></button></li>}
        </ul>
      )}
      {q && !found.length && !cooked.length && !other && <p class="quiet">Nothing found. You can add it as an ingredient in a chat with Claude.</p>}
    </>
  );
}

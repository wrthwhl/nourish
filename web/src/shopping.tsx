// What to buy: what planned meals need minus the stock, staples running low, and extras.
import { useRef, useState } from 'preact/hooks';
import type { IngredientView } from '../../server/db.ts';
import type { KitchenView } from '../../server/plan.ts';
import { PLACES, type Place } from '../../shared/schema.ts';
import { briefly, byMeals, bySection, toBuy } from '../../shared/shopping.ts';
import { addDays, today } from '../../shared/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import { boughtOf, productsOf, type Match, type Product, type ReceiptView } from '../../shared/receipt.ts';
import type { Bought, Line, Trip } from '../../shared/stock.ts';
import { ConfirmCard } from './confirm.tsx';
import { DatesLink, MissingDates } from './dates.tsx';
import { SECTION } from './ingredients.tsx';
import { Link, weekPath } from './nav.tsx';
import { openTalk, type TalkData } from './talk.tsx';
import { forget, parseNumber, send, useData, useLocal } from './data.ts';
import { Suggestions, newId, onDay, shortDate, useChange } from './plan.tsx';
import { Fixes } from './fixes.tsx';
import { typeHere } from './typing.ts';
import { NoMealYet, useLater } from './unplanned.tsx';
import { PLACE, Pick, Tabs, amount, mealText, swissDay } from './stock.tsx';

/** How much to take off the shelf: packs, whole pieces, or what is needed. */
const shelf = (l: Line) => (l.packs ? `${l.packs} ${l.packs === 1 ? 'pack' : 'packs'}` : l.buy ? `${l.about ? '~' : ''}${amount(toBuy(l, l.buy))}` : l.if_eaten ? amount(toBuy(l, l.if_eaten)) : '');

/** `list`: the id of a trip, or "all" for everything together. */
export function ShoppingPage({ list: start }: { list?: string }) {
  const [view, setView] = useState(start);
  const [until, setUntil] = useState('');
  const path = until ? `kitchen?until=${until}` : 'kitchen';
  const { data, error } = useData<KitchenView>(path);
  const { message, busy, change } = useChange('kitchen', path);
  // Kept on the phone: in the shop it is locked and unlocked all the time.
  const [{ ticked }, setTicks] = useLocal<{ ticked: string[] }>('nourish-basket', { ticked: [] });
  const [open, setOpen] = useState('');
  const [adding, setAdding] = useState(false);
  /** "What did you buy?" is open. The id of a trip: it is over, and this answers whether Marco went. */
  const [buying, setBuying] = useState<boolean | string>(false);
  /** What was just put away, in words. */
  const [stored, setStored] = useState<string[]>([]);
  /** The packs that were there before: only what was just bought is asked about. */
  const [before, setBefore] = useState<string[]>([]);
  const put = useLater();
  /** The trip that was just used, while something is still on its list. */
  const [used, setUsed] = useState<string>();
  /** The missing dates were put off. */
  const [later, setLater] = useState(false);
  if (!data) return <><Tabs shopping /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const { unsure, trips, no_trip, asked } = data.shopping;
  const trip = view === 'all' ? undefined : trips.find((t) => t.id === view) ?? trips[0];
  const lines = trip?.lines ?? data.shopping.lines;
  /** Each trip has its own ticks: the same food can be on two lists. */
  const keyOf = (l: Line) => (trip ? `${trip.id}/${l.key}` : l.key);
  const chosen = lines.filter((l) => ticked.includes(keyOf(l)));
  const groups = bySection(lines.filter((l) => !ticked.includes(keyOf(l))));
  /** Forgets ticks of what is no longer on the list. */
  const tick = (key: string) => setTicks({ ticked: ticked.includes(key) ? ticked.filter((k) => k !== key) : [...ticked.filter((k) => data.shopping.lines.some((l) => l.key === k || k.endsWith(`/${l.key}`))), key] });
  const extra = (d: object) => change({ kind: 'shopping', id: newId(), data: d }).then((ok) => ok && setAdding(false));
  const remove = (l: Line) => {
    const row = data.items.find((i) => i.id === l.shopping_id)!;
    return change({ kind: 'shopping', id: row.id, base_version: row.version, data: null });
  };
  const rows = (list: Line[]) => (
    <ul class="rows">
      {list.map((l) => {
        const on = ticked.includes(keyOf(l));
        const shown = open === l.key;
        const extraRow = data.items.find((i) => i.id === l.shopping_id)?.wanted;
        return (
          <li key={l.key}>
            <div class={`tickable ${on}`}>
              <button class="tick" role="checkbox" aria-checked={on} aria-label={`In the basket: ${l.name}`} onClick={() => tick(keyOf(l))}>{on && '✓'}</button>
              <button class="line" aria-expanded={shown} onClick={() => setOpen(shown ? '' : l.key)}>
                <span class="name"><b>{l.name}</b><small>{briefly(l).join(' · ')}</small></span>
                <b class="much">{shelf(l)}</b>
              </button>
            </div>
            {shown && (
              <div class="why">
                {l.why.length > 0 && <ul>{l.why.map((w) => <li key={w}>{mealText(w)}</li>)}</ul>}
                {l.buy && (l.packs || amount(toBuy(l, l.buy)) !== amount(l.buy)) && <p>You need {l.about && '~'}{amount(l.buy)}{l.packs ? l.pack_g && `, a pack has ${amount({ amount: l.pack_g, unit: 'g' })}` : l.buy.unit === 'g' && `, one weighs about ${amount({ amount: l.g_per_pc!, unit: 'g' })}`}</p>}
                {l.if_eaten && l.buy && <p>{amount(l.if_eaten)} if you ate the open meals</p>}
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
  // Asked about a trip that is over: what the next trip brings was not on its list.
  const past = typeof buying === 'string';
  const all = past ? data.shopping.lines : lines;
  const got = past && no_trip.length ? no_trip : chosen.length ? chosen : all;
  if (buying) return <BoughtForm lines={all} got={got.map((l) => l.key)} kitchen={data} ends={(every) => (past ? buying : trip ? (every ? trip.id : undefined) : asked[0]?.id)} reload={[path, 'today', weekPath(trip?.date), weekPath()]} close={(done, ended) => {
    setBuying(false);
    setLater(false);
    setStored(done ?? []);
    if (!done) return;
    setBefore(data.foods.flatMap((f) => f.lots.map((l) => l.id)));
    setTicks({ ticked: [] });
    setUsed(ended ? undefined : trip?.id);
  }} />;
  // One question after another, each only about what was just bought.
  const dates = data.dates.filter((u) => !before.includes(u.lot_id));
  const no_meal = data.unplanned.filter((u) => !u.item.component_id && !before.includes(u.lot_id) && put.open(u));
  const open_trip = trips.find((t) => t.id === used && t.lines.length > 0);
  const ask = !stored.length ? undefined : dates.length && !later ? 'dates' : no_meal.length ? 'no_meal' : open_trip ? 'trip' : 'nothing';
  const older = data.dates.length - dates.length;
  /** In the shop, or on the day of the trip: then this is the next thing to do. */
  const now = chosen.length > 0 || (!stored.length && !asked.length && trip?.date === data.today && lines.length > 0);
  return (
    <>
      <Tabs shopping />
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {message && <p class="bad" role="alert">{message}</p>}
      {stored.length > 0 && <section class="card" role="status"><p>{stored.map((s) => <span class="note" key={s}>✓ {s}</span>)}</p>{ask === 'nothing' && <button class="link" onClick={() => setStored([])}>OK</button>}</section>}
      <Fixes reload={[path]} />
      {ask === 'dates' && <section><h2>{dates.length === 1 ? 'One date is missing' : `${dates.length} dates are missing`}</h2><MissingDates list={dates} reload={[path]} /><p class="add-row"><button onClick={() => setLater(true)}>Later</button></p></section>}
      {ask === 'no_meal' && <NoMealYet list={no_meal} reload={[path]} put={put} />}
      {ask === 'trip' && <TripDone trip={open_trip!} reload={['kitchen', path]} close={() => setUsed(undefined)} />}
      {ask && ask !== 'dates' && data.dates.length > 0 && <p><DatesLink count={data.dates.length} /></p>}
      {ask === 'dates' && older > 0 && <p class="quiet">Older food without a date is under <Link to="/stock/dates">Missing dates</Link> in the pantry.</p>}
      {asked.length > 0 && <Asked trip={asked[0]!} reload={['kitchen', path]} bought={() => setBuying(asked[0]!.id)} />}
      <ConfirmCard meals={data.open} reload={[path]} folded />
      <Suggestions changes={data.changes} reload={path} />
      {trips.length > 0 && (
        <div class="choice" role="group" aria-label="Shopping trip">
          {trips.map((t) => <button key={t.id} aria-pressed={t === trip} onClick={() => setView(t.id)}>{t.date === data.today ? 'Today' : shortDate(t.date)} ({t.lines.length})</button>)}
          <button aria-pressed={!trip} onClick={() => setView('all')}>All ({data.shopping.lines.length})</button>
        </div>
      )}
      {trip && <p class="quiet">{[trip.title, timeText(trip), trip.note].filter(Boolean).join(' · ')} <Link class="link" to={`/task/${trip.id}`}>Change</Link></p>}
      {trip && no_trip.length > 0 && <NoTrip lines={no_trip} today={data.today} reload={['kitchen', path]} />}
      {!trip && <label class="field">For meals until<input type="date" min={data.today} value={data.until} onChange={(e) => { forget('kitchen?'); setUntil(e.currentTarget.value); }} /></label>}
      {lines.length > 0 && <div class="basket"><div class="bar" aria-hidden="true"><i style={{ width: `${(chosen.length / lines.length) * 100}%` }} /></div><small class="quiet" role="status">{chosen.length} of {lines.length} in the basket</small></div>}
      {groups.map(([s, list]) => <section key={s}>{(groups.length > 1 || s !== 'other') && <h2 class="aisle">{SECTION[s]}</h2>}{rows(list)}</section>)}
      {chosen.length > 0 && <details class="in-basket"><summary>In the basket ({chosen.length})</summary>{rows(chosen)}</details>}
      {!lines.length && <p class="message">{data.foods.length ? (trip ? 'Nothing to buy on this trip.' : 'Nothing to buy.') : 'Enter what is in your pantry first, then the list shows what is missing.'}</p>}
      <div style={{ marginTop: '12px' }}>
        {adding ? <section class="card"><Pick placeholder="What do you need?" pick={(i) => extra({ ingredient_id: i.id })} other={(name) => extra({ name })} /><button class="link" onClick={() => setAdding(false)}>Cancel</button></section>
          : <p class="add-row"><button onClick={() => setAdding(true)}>+ Item</button>{!now && !stored.length && lines.length > 0 && <button onClick={() => setBuying(true)}>Done shopping</button>}</p>}
        {!(trip && no_trip.length > 0) && <NewTrip first={!trips.length} day={addDays(data.today, 1)} reload={['kitchen', path]} />}
      </div>
      {unsure.length > 0 && (
        <details class="card" open={unsure.length <= 6}>
          <summary>Not sure ({unsure.length})</summary>
          <p class="quiet">Your plan needs this, but Nourish cannot tell whether you have enough.</p>
          {unsure.map((u) => <div class="item" key={`${u.name}/${u.reason}`}><div class="name">{u.name}<small class="note">{u.reason}</small></div><b>{u.need}</b></div>)}
        </details>
      )}
      {now && <div class="save-bar"><button class="primary" style={{ width: '100%', minHeight: '54px' }} onClick={() => setBuying(true)}>Done shopping</button></div>}
    </>
  );
}

/** A trip of a past day. What was on its list counts as missing until Marco says so. */
function Asked({ trip: t, reload, bought }: { trip: { id: string; version: number; title: string; date: string }; reload: string[]; bought: () => void }) {
  const { message, busy, change } = useChange(...reload, 'today', weekPath(t.date), weekPath());
  const set = (data: object) => change({ kind: 'task', id: t.id, base_version: t.version, data });
  return (
    <section class="ask">
      <p><b>Did you go shopping {onDay(t.date)}?</b></p>
      {message && <p class="bad" role="alert">{message}</p>}
      <div class="confirm">
        <button onClick={bought}>Yes</button>
        <button disabled={busy} onClick={() => set({ date: today(), time: null })}>I go today</button>
        <button disabled={busy} onClick={() => set({ status: 'dropped' })}>No, drop it</button>
      </div>
    </section>
  );
}

/** Not everything on the list was bought. */
function TripDone({ trip: t, reload, close }: { trip: Trip; reload: string[]; close: () => void }) {
  const { message, busy, change } = useChange(...reload, 'today', weekPath(t.date));
  return (
    <section class="ask">
      <p><b>{t.lines.length} still on this list. Is the trip done?</b></p>
      {message && <p class="bad" role="alert">{message}</p>}
      <div class="confirm">
        <button disabled={busy} onClick={async () => { if (await change({ kind: 'task', id: t.id, base_version: t.version, data: { status: 'done' } })) close(); }}>Yes, done</button>
        <button onClick={close}>Not yet</button>
      </div>
    </section>
  );
}

/** Missing for meals before the first trip that could bring it. */
function NoTrip({ lines, today: now, reload }: { lines: Line[]; today: string; reload: string[] }) {
  const { data: claude } = useData<TalkData>('talk');
  const meals = [...new Set(lines.flatMap((l) => l.why))].sort((a, b) => a.slice(-10).localeCompare(b.slice(-10)));
  const first = meals[0]?.slice(-10) ?? now;
  return (
    <section class="ask">
      <p><b>No trip brings this in time</b></p>
      {byMeals(lines).map((list) => <div class="item" key={list[0]!.key}><div class="name">{list.map((l) => `${shelf(l)} ${l.name}`.trim()).join(', ')}<small class="note">{list[0]!.why.length > 2 ? `for ${list[0]!.why.length} meals, the first is ${mealText([...list[0]!.why].sort((a, b) => a.slice(-10).localeCompare(b.slice(-10)))[0]!)}` : `for ${list[0]!.why.map(mealText).join(' and ')}`}</small></div></div>)}
      <NewTrip day={first < now ? now : first} reload={reload} />
      {claude?.ready && <p><button class="link" onClick={() => openTalk(`No shopping trip brings ${lines.map((l) => l.name).join(', ')} in time for ${meals.map(mealText).join('; ')}. What could I cook instead, or which meals could I move?`)}>Ask Claude for another meal</button></p>}
    </section>
  );
}

/** `first`: none is planned yet. */
function NewTrip({ day, first, reload }: { day: string; first?: boolean; reload: string[] }) {
  const [date, setDate] = useState<string>();
  const [time, setTime] = useState('');
  const { message, busy, change } = useChange(...reload, 'today', weekPath(date ?? day));
  if (date === undefined) return <><p class="add-row"><button onClick={() => setDate(day)}>+ Shopping trip</button></p>{first && <p class="quiet">With a day for it, each trip gets its own list, and the app says what comes too late.</p>}</>;
  return (
    <form class="card" onSubmit={async (e) => {
      e.preventDefault();
      if (await change({ kind: 'task', id: newId(), base_version: null, data: { title: 'Shopping', about: 'shop', date, time: time || null } })) setDate(undefined);
    }}>
      <h2>New shopping trip</h2>
      {message && <p class="bad" role="alert">{message}</p>}
      <label class="field">Day<input type="date" required min={today()} value={date} onInput={(e) => setDate(e.currentTarget.value)} /></label>
      <label class="field">Time<input type="time" value={time} onInput={(e) => setTime(e.currentTarget.value)} /></label>
      <p class="quiet">{time ? 'For the meals after it. Reminds you once.' : 'Without a time: for dinner that day and everything later.'}</p>
      <div class="row"><button class="primary" disabled={busy || !date}>Save</button><button type="button" class="link" onClick={() => setDate(undefined)}>Cancel</button></div>
    </form>
  );
}

type Typed = { text: string; unit: 'g' | 'pc'; place: Place };
/** What can be bought: a line of the list, or something else that came along. */
type Row = Pick<Line, 'key' | 'name' | 'ingredient_id' | 'shopping_id'>;
/** A line of the receipt. `sure` once Claude, an earlier answer or Marco says what it is. */
type Printed = Product & Omit<Match, 'text'>;
/** Claude needs a moment for a long receipt. */
const READING_MS = 75_000;

/** Puts what was bought into the stock. The whole list is filled in, so only what was different has to be changed. `got`: what is ticked at first. */
function BoughtForm({ lines: now, got: first, kitchen, ends, reload, close }: { lines: Line[]; got: string[]; kitchen: KitchenView; /** The trip that is done with this. */ ends: (everything: boolean) => string | undefined; reload: string[]; close: (done?: string[], ended?: string) => void }) {
  // Stays as it was opened: saving loads the list again, and then it may be that of the next trip.
  const [lines] = useState(now);
  const { message, busy, run } = useChange('kitchen', ...reload);
  const [wrong, setWrong] = useState('');
  const placeOf = (key: string): Place => kitchen.foods.find((f) => f.key === key)?.lots.find((x) => !x.reserve)?.place ?? 'fridge';
  const start = (l: Line): Typed => {
    const needed = l.buy ?? l.if_eaten;
    const want = needed && (l.packs ? needed : toBuy(l, needed));
    // Pieces stay pieces, otherwise whole packs in grams.
    const full = l.packs && l.pack_g && want?.unit !== 'pc' ? l.packs * l.pack_g : want?.amount;
    return { text: full ? String(+full.toFixed(1)) : '', unit: want?.unit === 'pc' ? 'pc' : 'g', place: placeOf(l.key) };
  };
  const [typed, setTyped] = useState<Record<string, Typed>>(() => Object.fromEntries(lines.map((l) => [l.key, start(l)])));
  const [got, setGot] = useState(first);
  const [more, setMore] = useState<Row[]>([]);
  const [adding, setAdding] = useState(false);
  const { data: foods } = useData<IngredientView[]>('ingredients');
  const [printed, setPrinted] = useState<Printed[]>([]);
  const [pasting, setPasting] = useState(false);
  const [note, setNote] = useState('');
  /** Rows that are being changed. */
  const [open, setOpen] = useState<string[]>([]);
  /** The amount that was just tapped. Fields that are open by themselves do not bring up the keyboard. */
  const tapped = useRef<string | undefined>(undefined);
  const set = (key: string, t: Partial<Typed>) => setTyped({ ...typed, [key]: { ...typed[key]!, ...t } });
  const rows: Row[] = [...lines, ...more];
  const bought = rows.filter((r) => got.includes(r.key));
  const leveled = (r: Row) => kitchen.foods.find((f) => f.key === r.key)?.lots.some((x) => x.level);
  /** The row of a food, also one that is not there yet. */
  const keyOf = (id: string) => rows.find((r) => r.ingredient_id === id)?.key ?? kitchen.foods.find((f) => f.ingredient_id === id)?.key ?? id;
  const empty = (i: IngredientView): Typed => ({ text: '', unit: i.g_per_pc && !i.pack_g && !i.sliced ? 'pc' : 'g', place: placeOf(keyOf(i.id)) });
  const add = (i: IngredientView) => {
    const key = keyOf(i.id);
    setAdding(false);
    if (!rows.some((r) => r.key === key)) {
      setMore([...more, { key, name: i.name, ingredient_id: i.id, shopping_id: null }]);
      setTyped({ ...typed, [key]: { ...empty(i), text: i.pack_g ? String(i.pack_g) : '' } });
    }
    setGot([...got.filter((k) => k !== key), key]);
    setOpen([...open, key]);
  };
  /** What a receipt says about these foods: its amounts count, and what it has is bought. `only`: nothing else is. */
  const use = (all: Printed[], ids: string[], only = false) => {
    setPrinted(all);
    const next = { ...typed };
    const extra = [...more];
    for (const id of ids) {
      const food = foods?.find((f) => f.id === id);
      const mine = all.filter((p) => p.ingredient_id === id && p.sure);
      if (!food || !mine.length) continue;
      const key = keyOf(id);
      if (!rows.some((r) => r.key === key)) extra.push({ key, name: food.name, ingredient_id: id, shopping_id: null });
      const old = next[key] ?? empty(food);
      const parts = mine.map((p) => boughtOf(p, food));
      const count = mine.reduce((n, p) => n + p.count, 0);
      const same = parts.every((p) => p && p.unit === parts[0]!.unit);
      // Not on the receipt and no usual pack: right if it is as many pieces as on the list, otherwise it is asked.
      next[key] = same ? { ...old, text: String(parts.reduce((n, p) => n + p!.amount, 0)), unit: parts[0]!.unit } : old.unit === 'pc' && parseNumber(old.text) === count ? old : { ...old, text: '' };
    }
    setTyped(next);
    setMore(extra);
    const here = [...ids.filter((id) => all.some((p) => p.ingredient_id === id && p.sure)).map(keyOf), ...lines.filter((l) => l.shopping_id && all.some((p) => p.item === l.shopping_id)).map((l) => l.key)];
    setGot([...new Set([...(only ? more.map((m) => m.key) : got.filter((k) => !ids.some((id) => keyOf(id) === k))), ...here])]);
  };
  const read = async (text: string) => {
    const products = productsOf(text);
    if (!products.length) return setNote('No products found in this text.');
    setNote('');
    try {
      const { lines: found, problem } = await send<ReceiptView>('receipt', { lines: products.map((p) => p.text) }, READING_MS);
      const fresh = found.map(({ text: t, ...m }): Printed => ({ ...products.find((p) => p.text === t)!, ...m }));
      const all = [...printed, ...fresh];
      use(all, [...new Set(all.flatMap((p) => (p.sure && p.ingredient_id) || []))], !printed.length);
      setPasting(false);
      if (problem) setNote(`${problem}. You can pick the foods yourself.`);
    } catch (e) {
      setNote((e as Error).message);
    }
  };
  /** Marco says what a line is. null: no food, undefined: open again. */
  const say = (p: Printed, id: string | null | undefined) => {
    const all = printed.map((x) => (x === p ? { ...x, ingredient_id: id ?? null, item: null, no_food: id === null, sure: id !== undefined } : x));
    use(all, [...new Set([id, p.sure && p.ingredient_id].filter((x) => typeof x === 'string'))]);
  };
  const unclear = printed.filter((p) => !p.sure);
  const no_food = printed.filter((p) => p.sure && p.no_food);
  const learned = () => printed.filter((p) => p.sure && !p.item && (p.no_food || got.includes(keyOf(p.ingredient_id!)))).map((p) => ({ text: p.text, ingredient_id: p.ingredient_id }));
  const fromReceipt = (r: Row) => printed.filter((p) => p.sure && (p.ingredient_id ? p.ingredient_id === r.ingredient_id : p.item && p.item === r.shopping_id));
  const missed = printed.length ? rows.filter((r) => !got.includes(r.key) && !fromReceipt(r).length) : [];
  const list = (these: Row[]) => these.length > 0 && (
    <ul class="rows">
      {these.map((r) => {
        const t = typed[r.key]!;
        const on = got.includes(r.key);
        const counts = r.ingredient_id && !leveled(r);
        const n = parseNumber(t.text);
        const from = fromReceipt(r);
        const shown = on && counts && (open.includes(r.key) || !n);
        return (
          <li key={r.key}>
            <div class="tickable">
              <button type="button" class={`tick ${on}`} role="checkbox" aria-checked={on} aria-label={`Bought: ${r.name}`} onClick={() => setGot(on ? got.filter((k) => k !== r.key) : [...got, r.key])}>{on && '✓'}</button>
              <div class="line">
                <span class={`name ${on ? '' : 'quiet'}`}><b>{r.name}</b><small>{!on ? 'Not bought' : !r.ingredient_id ? 'Comes off the list' : leveled(r) ? 'Marked as “have it”' : PLACE[t.place]}{on && from.length > 0 && ` · ${from.map((p) => p.text).join(', ')}`}</small></span>
                {on && counts && !shown && <button type="button" class="amount" aria-label={`Change ${r.name}, ${amount({ amount: n!, unit: t.unit })}`} onClick={() => { tapped.current = r.key; setOpen([...open, r.key]); }}>{amount({ amount: n!, unit: t.unit })}</button>}
              </div>
            </div>
            {shown && (
              <div class="row">
                <input class="number" inputMode="decimal" placeholder="?" aria-label={`Amount of ${r.name}`} value={t.text} ref={(el) => { if (el && tapped.current === r.key) { tapped.current = undefined; typeHere(el); } }} onFocus={(e) => { setOpen([...open, r.key]); e.currentTarget.select(); }} onInput={(e) => set(r.key, { text: e.currentTarget.value })} />
                <select aria-label="Unit" value={t.unit} onChange={(e) => set(r.key, { unit: e.currentTarget.value as 'g' | 'pc' })}><option>g</option><option>pc</option></select>
                <select aria-label="Place" value={t.place} onChange={(e) => set(r.key, { place: e.currentTarget.value as Place })}>{PLACES.map((p) => <option key={p} value={p}>{PLACE[p]}</option>)}</select>
                {from.length === 1 && <button type="button" class="link" onClick={() => say(from[0]!, undefined)}>Wrong food</button>}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
  /** "In the pantry: 1 kg Milk, 6 pc Egg" */
  const told = () => {
    const there = bought.filter((r) => r.ingredient_id);
    const other = bought.filter((r) => !r.ingredient_id);
    const what = (r: Row) => { const t = typed[r.key]!; return leveled(r) ? r.name : `${amount({ amount: parseNumber(t.text)!, unit: t.unit })} ${r.name}`; };
    return [...(there.length ? [`In the pantry: ${there.map(what).join(', ')}`] : []), ...(other.length ? [`Off the list: ${other.map((r) => r.name).join(', ')}`] : [])];
  };
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      const items: Bought[] = [];
      for (const r of bought) {
        const t = typed[r.key]!;
        const n = parseNumber(t.text);
        const counts = r.ingredient_id && !leveled(r);
        if (counts && !n) return setWrong(`How much ${r.name} did you buy?`);
        items.push({ ingredient_id: r.ingredient_id, shopping_id: r.shopping_id, ...(counts && { amount: n, unit: t.unit, place: t.place }) });
      }
      const trip = ends(lines.every((l) => got.includes(l.key)));
      if (await run('bought', { items, ...(trip && { trip }), ...(printed.length && { learned: learned() }) })) close(told(), trip);
    }}>
      <button type="button" class="back" onClick={() => close()}>‹ Back</button>
      <h1>What did you buy?</h1>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      {pasting ? <PasteReceipt read={read} busy={busy} close={() => { setPasting(false); setNote(''); }} /> : (
        <>
          <p class="quiet">Untick what you didn’t get. Tap an amount if it was different.</p>
          <p class="add-row"><button type="button" onClick={() => setPasting(true)}>{printed.length ? '+ Another receipt' : 'Paste a receipt'}</button></p>
        </>
      )}
      {note && <p role="status">{note}</p>}
      {unclear.length > 0 && <section><h2>Which food is this?</h2><ul class="rows">{unclear.map((p) => <WhichFood key={p.text} line={p} foods={foods} say={(id) => say(p, id)} />)}</ul></section>}
      {no_food.length > 0 && <details class="in-basket"><summary>No food ({no_food.length})</summary><ul class="rows">{no_food.map((p) => <li key={p.text}><div class="item"><div class="name">{p.text}</div><button type="button" class="link" onClick={() => say(p, undefined)}>It is food</button></div></li>)}</ul></details>}
      {missed.length > 0 && <h2>Bought</h2>}
      {list(rows.filter((r) => !missed.includes(r)))}
      {missed.length > 0 && <details class="in-basket"><summary>On your list, not on the receipt ({missed.length})</summary>{list(missed)}</details>}
      {adding ? <section class="card" onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}><Pick placeholder="What else did you buy?" pick={add} /><button type="button" class="link" onClick={() => setAdding(false)}>Cancel</button></section>
        : <p class="add-row"><button type="button" onClick={() => setAdding(true)}>+ Something else</button></p>}
      {bought.length > 0 && !adding && !pasting && <div class="save-bar"><button class="primary" disabled={busy} style={{ width: '100%', minHeight: '54px' }}>Put into the pantry</button></div>}
    </form>
  );
}

function PasteReceipt({ read, busy, close }: { read: (text: string) => Promise<void>; busy: boolean; close: () => void }) {
  const [text, setText] = useState('');
  const [reading, setReading] = useState(false);
  return (
    <section class="card">
      <label class="field wide">Text of the receipt<textarea rows={6} value={text} ref={typeHere} onInput={(e) => setText(e.currentTarget.value)} /></label>
      <p class="quiet">Only the names of products leave your phone. Shop, card, customer number and prices stay here.</p>
      <div class="row">
        <button type="button" class="primary" disabled={busy || reading || !text.trim()} onClick={async () => { setReading(true); await read(text); setReading(false); }}>{reading ? 'Reading…' : 'Read receipt'}</button>
        <button type="button" class="link" onClick={close}>Cancel</button>
      </div>
    </section>
  );
}

/** A line of the receipt that nobody is sure about. */
function WhichFood({ line, foods, say }: { line: Printed; foods?: IngredientView[]; say: (id: string | null) => void }) {
  const [other, setOther] = useState(false);
  const guess = foods?.find((f) => f.id === line.ingredient_id);
  return (
    <li class="which">
      <b>{line.text}</b>
      {other ? <div onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}><Pick placeholder="Name of the food" pick={(i) => say(i.id)} /><button type="button" class="link" onClick={() => setOther(false)}>Cancel</button></div> : (
        <div class="confirm">
          {guess && <button type="button" onClick={() => say(guess.id)}>{guess.name}</button>}
          <button type="button" onClick={() => setOther(true)}>{guess ? 'Other food' : 'Pick the food'}</button>
          <button type="button" onClick={() => say(null)}>No food</button>
        </div>
      )}
    </li>
  );
}

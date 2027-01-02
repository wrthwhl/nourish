// Cooked food goes on the scale once: that makes the boxes, and later meals show cooked grams.
import { useState } from 'preact/hooks';
import type { RecipeSummary, RecipeView } from '../../server/db.ts';
import type { PrepRecipe, ToCook } from '../../shared/prep.ts';
import { shares } from '../../shared/prep.ts';
import type { KitchenView, PrepView } from '../../server/plan.ts';
import type { IngredientView } from '../../server/db.ts';
import { formatAmount, formatPortions, scale } from '../../shared/amounts.ts';
import { isDish } from '../../shared/macros.ts';
import { addDays, today } from '../../shared/plan.ts';
import type { Food, Place } from '../../shared/schema.ts';
import { Left } from './confirm.tsx';
import { parseNumber, useData, useDraft } from './data.ts';
import { Link } from './nav.tsx';
import { Back, newId, shortDate, useChange } from './plan.tsx';
import { Pick } from './stock.tsx';
import { Fixes } from './fixes.tsx';
import { NoMealYet } from './unplanned.tsx';

const g = (n: number) => formatAmount(n, 'g');

/** `rest`: only the part of a meal's food that is put away, not a batch of its own. */
type Stored = { place: Place; use_by: string };
type Extra = { draft?: string; rest?: boolean; /** The page for the boxes comes later: here only the weights. */ boxesNext?: boolean; onSaved?: (id: string) => void };
/** On the recipe it opens with a tap, in the last step of cooking it is already open. A prep session keeps what was saved itself (`onSaved`). */
export function WeighCard({ recipe, servings, open = false, ...extra }: { recipe: PrepRecipe; servings: number; open?: boolean } & Extra & Chosen) {
  const [shown, setShown] = useState(open);
  const main = recipe.items.find((i) => i.key === recipe.component!.main_item)!;
  if (!shown && !open) return <p class="add-row"><button onClick={() => setShown(true)}>Weigh what you cooked</button></p>;
  return <Weigh recipe={recipe} basis={isDish(recipe) ? +servings.toFixed(2) : +scale(main.amount, recipe.base_servings, servings).toFixed(0)} {...extra} />;
}

/** A weight that can hardly be right is asked about, never refused: how much water food takes up differs each time. */
const odd = (basis: 'dry' | 'raw', before: number, after: number, rest: boolean) =>
  basis === 'dry' ? (after < before ? `Less than the ${g(before)} that went in dry. Is that right?` : after > before * (rest ? 3 : 4) ? `That is a lot for ${g(before)} dry. Did more go in, or is the pot in it?` : '')
    : after > before * 1.1 ? `More than the ${g(before)} that went in raw. Is the pot in it?` : '';

function Weigh({ recipe, basis, draft = '', rest = false, boxesNext = false, meals, onSaved }: { recipe: PrepRecipe; basis: number | null } & Extra & Chosen) {
  const c = recipe.component!;
  const field = `weigh/${recipe.id}${draft}`;
  const { message, busy, run } = useChange('kitchen', 'fixes');
  const [into, setInto] = useDraft(`${field}/in`, basis === null ? '' : String(basis));
  const [cooked, setCooked] = useDraft(`${field}/out`, '');
  const [second, setSecond] = useDraft<string | undefined>(`${field}/second`, undefined);
  const keeps = c.fridge_days === null ? '' : addDays(today(), c.fridge_days);
  /** Each box has its own place and date. */
  const [stored, setStored] = useDraft<Stored[]>(`${field}/stored`, [{ place: 'fridge', use_by: keeps }, { place: 'fridge', use_by: keeps }]);
  const dish = isDish(recipe);
  const pot = usePot(recipe, field);
  const [wrong, setWrong] = useState('');
  const [saved, setSaved] = useState<string>();
  const name = recipe.names[c.main_item];
  if (saved) return <Weighed id={saved} recipe={recipe} again={() => { pot.reset(); setCooked(''); setSecond(undefined); setStored(stored.map(() => ({ place: 'fridge', use_by: keeps }))); setSaved(undefined); }} />;
  const [a, b, two] = [into, cooked, second ?? ''].map(parseNumber);
  const used = second === undefined ? stored.slice(0, 1) : stored;
  const store = (i: number, s: Partial<Stored>) => setStored(stored.map((x, at) => (at === i ? { ...x, ...s } : x)));
  return (
    <form class="card weigh" onSubmit={async (e) => {
      e.preventDefault();
      if (!a || !b) return setWrong(dish ? 'Give the portions and the weight.' : 'Give both weights.');
      const items = dish && !rest ? pot.items(a) : null;
      if (items === undefined) return setWrong('Give an amount for everything that went in.');
      if (second !== undefined && (!two || two >= b)) return setWrong('The second box must weigh less than everything together.');
      if (used.some((s) => s.place === 'fridge' && !s.use_by)) return setWrong('Give a use-by date.');
      setWrong('');
      const id = newId();
      // What does not keep until its meal goes into the freezer, the rest into the fridge.
      const cold = boxesNext && meals ? shares(meals.freeze, a, b).reduce((n, m) => n + m.g, 0) : 0;
      const boxes = cold > 0 && cold < b ? [{ cooked_g: b - cold, place: 'fridge', use_by: stored[0]!.use_by }, { cooked_g: cold, place: 'freezer', use_by: null }] : (two ? [b - two, two] : [b]).map((cooked_g, i) => ({ cooked_g, place: stored[i]!.place, use_by: stored[i]!.place === 'fridge' ? stored[i]!.use_by : null }));
      if (await run('weighed', { id, component_id: recipe.id, basis_g: a, cooked_g: b, boxes, items })) (onSaved ?? setSaved)(id);
    }}>
      <h2>{rest ? 'Weigh what you put away' : 'Weigh what you cooked'}</h2>
      <p class="quiet">{rest ? 'Only the rest, not what you eat now, and without the box.' : 'Before you eat from it, and without the box.'}</p>
      <label class="field">{dish ? 'Portions' : `${name}, ${c.basis}`}{rest && ', this part'}<span><input class="number" inputMode="decimal" value={into} onInput={(e) => setInto(e.currentTarget.value)} />{!dish && ' g'}</span></label>
      <label class="field">{rest ? 'Cooked, this part' : 'Cooked, all together'}<span><input class="number" inputMode="decimal" value={cooked} onInput={(e) => setCooked(e.currentTarget.value)} /> g</span></label>
      {!dish && !!a && !!b && odd(c.basis, a, b, rest) && <p class="note" role="status"><b>{odd(c.basis, a, b, rest)}</b></p>}
      {second !== undefined && <label class="field">Of that in the second box<span><input class="number" inputMode="decimal" value={second} onInput={(e) => setSecond(e.currentTarget.value)} /> g</span></label>}
      {!rest && <ForMeals id={recipe.id} basis={a} cooked={b} boxes={second !== undefined} meals={meals} />}
      {dish && !rest && <Pot pot={pot} recipe={recipe} portions={a || recipe.base_servings} />}
      {(!boxesNext || c.fridge_days === null) && used.map(({ place, use_by }, i) => {
        const which = used.length > 1 ? `${i ? 'Second' : 'First'} box` : '';
        const weight = !which || !b || !two || two >= b ? '' : `, ${g(i ? two : b - two)}`;
        return (
          <div key={i} role="group" aria-label={which || 'The box'}>
            {which && <p><b>{which}</b>{weight}</p>}
            {c.freezer && !boxesNext && <label class="field">Freeze it<input type="checkbox" checked={place === 'freezer'} onChange={(e) => store(i, { place: e.currentTarget.checked ? 'freezer' : 'fridge' })} /></label>}
            {place === 'fridge' && <label class="field">Use by<input type="date" value={use_by} onChange={(e) => store(i, { use_by: e.currentTarget.value })} /></label>}
          </div>
        );
      })}
      {used.some((s) => s.place === 'fridge') && c.fridge_days === null && <p class="quiet">This recipe has no fridge days yet, so please choose a date.</p>}
      {(wrong || message) && <p class="bad" role="alert">{wrong || message}</p>}
      <button class="primary" disabled={busy}>Save</button>{' '}
      {!boxesNext && <button type="button" class="link" onClick={() => setSecond(second === undefined ? '' : undefined)}>{second === undefined ? 'Split into 2 boxes' : 'Only one box'}</button>}
    </form>
  );
}

/** The meals a pot is for, when that was chosen: `keep` by id, and those whose part goes into the freezer. */
type Chosen = { meals?: { keep: string[]; freeze: ToCook['meals'] } };
/** What each planned meal takes, before the boxes are filled. */
function ForMeals({ id, basis, cooked, boxes, meals }: { id: string; basis?: number | null; cooked?: number | null; boxes: boolean } & Chosen) {
  const { data } = useData<PrepView>('prep');
  const need = data?.to_cook.find((t) => t.component_id === id);
  if (!need) return null;
  const { keep, freeze } = meals ?? { keep: need.meals.map((m) => m.id), freeze: [] };
  const all = [...need.meals.filter((m) => keep.includes(m.id)), ...freeze.filter((f) => !need.meals.some((m) => m.id === f.id))];
  const known = !!basis && !!cooked;
  return (
    <div class="ask">
      <p><b>{known ? 'Your meals take' : 'It is for'}</b></p>
      {shares(all, basis || 1, cooked || 0).map((m) => <p key={m.id}>{m.title}, {m.date === today() ? 'today' : shortDate(m.date)}{freeze.some((f) => f.id === m.id) && ', to freeze'}{known && <>: <b>{g(m.g)}</b></>}</p>)}
      {!known ? <p class="quiet">Type the cooked weight to see how much each one takes.</p> : boxes && <p class="quiet">So you can choose what goes into which box.</p>}
    </div>
  );
}

type Extras = { key: string; name: string; ingredient_id: string | null; component_id: string | null; text: string; unit: Food['unit']; state: Food['state']; /** Typed as cooked grams from its box. */ factor: number }[];
/** What really went into the pot. Nothing is saved while it is as in the recipe. */
function usePot(recipe: PrepRecipe, field: string) {
  const [typed, setTyped] = useDraft<Record<string, string>>(`${field}/pot`, {});
  const [extras, setExtras] = useDraft<Extras>(`${field}/extras`, []);
  const amountOf = (key: string, portions: number) => +scale(recipe.items.find((i) => i.key === key)!.amount, recipe.base_servings, portions).toFixed(2);
  return {
    typed, setTyped, extras, setExtras, amountOf,
    reset: () => { setTyped({}); setExtras([]); },
    /** null: as in the recipe. undefined: an amount is missing. */
    items: (portions: number): Omit<Food, 'batch_id'>[] | null | undefined => {
      const all = [
        ...recipe.items.map(({ group, note, ...i }) => ({ ...i, amount: typed[i.key] === undefined ? amountOf(i.key, portions) : parseNumber(typed[i.key]!) })),
        ...extras.map(({ name, text, factor, ...x }) => { const n = parseNumber(text); return { ...x, amount: n ? +(n * factor).toFixed(4) : null }; }),
      ];
      if (all.some((i) => i.amount == null)) return undefined;
      const same = !extras.length && recipe.items.every((i) => typed[i.key] === undefined || parseNumber(typed[i.key]!) === amountOf(i.key, portions));
      return same ? null : (all as Omit<Food, 'batch_id'>[]).filter((i) => i.amount > 0);
    },
  };
}

function Pot({ pot, recipe, portions }: { pot: ReturnType<typeof usePot>; recipe: PrepRecipe; portions: number }) {
  const { data: kitchen } = useData<KitchenView>('kitchen');
  const [adding, setAdding] = useState(false);
  const { typed, setTyped, extras, setExtras } = pot;
  const changed = Object.keys(typed).length > 0 || extras.length > 0;
  const add = (x: Omit<Extras[number], 'key' | 'text'>) => {
    const base = (x.ingredient_id ?? x.component_id)!.replace(/\W/g, '_');
    let key = base;
    for (let n = 2; [...recipe.items, ...extras].some((i) => i.key === key); n++) key = `${base}_${n}`;
    setExtras([...extras, { ...x, key, text: '' }]);
    setAdding(false);
  };
  const boxes = (kitchen?.foods ?? []).filter((f) => f.component_id && f.component_id !== recipe.id && f.cooked_left && f.left?.amount).map((f) => ({
    name: f.name, pick: () => add({ name: f.name, ingredient_id: null, component_id: f.component_id, unit: f.left!.unit, state: f.component!.dish ? 'as_sold' : f.component!.basis, factor: f.left!.amount / f.cooked_left! }),
  }));
  const pick = (i: IngredientView) => add({ name: i.name, ingredient_id: i.id, component_id: null, unit: 'g', state: i.values_state, factor: 1 });
  return (
    <details class="pot" open={changed}>
      <summary>Something else than in the recipe?</summary>
      <p class="quiet">For the whole pot. The recipe stays as it is.</p>
      {recipe.items.map((i) => <label class="field" key={i.key}>{recipe.names[i.key]}<span><input class="number" inputMode="decimal" value={typed[i.key] ?? String(pot.amountOf(i.key, portions))} onFocus={(e) => e.currentTarget.select()} onInput={(e) => setTyped({ ...typed, [i.key]: e.currentTarget.value })} /> {i.unit}</span></label>)}
      {extras.map((x) => <div class="field" key={x.key}><span>{x.name}{x.component_id && <small class="note">cooked weight</small>} <button type="button" class="link" aria-label={`Remove ${x.name}`} onClick={() => setExtras(extras.filter((y) => y.key !== x.key))}>Remove</button></span>
        <span><input class="number" inputMode="decimal" aria-label={`Amount of ${x.name}`} value={x.text} onInput={(e) => setExtras(extras.map((y) => (y.key === x.key ? { ...y, text: e.currentTarget.value } : y)))} /> {x.component_id ? 'g' : x.unit}</span></div>)}
      {adding ? <><Pick placeholder="What else went in?" pick={pick} boxes={boxes} /><button type="button" class="link" onClick={() => setAdding(false)}>Cancel</button></>
        : <button type="button" class="link" onClick={() => setAdding(true)}>+ Something else</button>}
    </details>
  );
}

/** Says at once how much goes on the plate. */
export function Weighed({ id, recipe, again, boxesNext }: { id: string; recipe: PrepRecipe; again?: () => void; /** What is left over stands on the page for the boxes. */ boxesNext?: boolean }) {
  const { data } = useData<KitchenView>('kitchen');
  const [checking, setChecking] = useState(true);
  const boxes = data?.foods.find((f) => f.component_id === recipe.id)?.lots.filter((l) => l.batch_id === id) ?? [];
  const batch = boxes[0]?.batch;
  const meals = Map.groupBy(boxes.flatMap((l) => l.needed_by), (n) => n.meal_id);
  return (
    <section class="card" role="status">
      <h2>Saved</h2>
      {batch && <p>{isDish(recipe) ? formatPortions(batch.basis_g) : `${g(batch.basis_g)} ${recipe.component!.basis}`} gave <b>{g(batch.cooked_g)}</b> cooked.</p>}
      {[...meals.values()].map((n) => <p key={n[0]!.meal_id}><Link to={`/meal/${n[0]!.meal_id}`}>{n[0]!.title}</Link>, {n[0]!.date === today() ? 'today' : shortDate(n[0]!.date)}: <b>{g(n.reduce((s, x) => s + x.g, 0))}</b></p>)}
      {checking && <Left ids={[id]} title="Taken out of your pantry" reload={[]} close={() => setChecking(false)} />}
      {!boxesNext && <p><Link to={`/food/c/${recipe.id}`}>See the box</Link>{again && <> · <button class="link" onClick={again}>Another batch</button></>}</p>}
      <Fixes />
      {!boxesNext && <NoMealYet list={data?.unplanned.filter((u) => u.batch_id === id) ?? []} />}
    </section>
  );
}

/** From the stock: first choose what was cooked. */
export function WeighPage({ id }: { id?: string }) {
  const { data: recipes } = useData<RecipeSummary[]>('recipes');
  const [picked, setPicked] = useState(id);
  return (
    <>
      <Back to="/stock" />
      <h1>Cooked food</h1>
      {picked ? <Picked id={picked} />
        : <>
          <ul class="rows pick">{recipes?.filter((r) => r.is_component).map((r) => <li key={r.id}><button onClick={() => setPicked(r.id)}>{r.title}</button></li>)}</ul>
          <p class="quiet">Something else? Ask Claude for a short recipe first, so the app knows what it is made of.</p>
        </>}
    </>
  );
}
function Picked({ id }: { id: string }) {
  const { data, error } = useData<RecipeView>(`recipes/${id}`);
  if (!data) return <p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p>;
  return <><p><b>{data.title}</b></p>{data.component ? <Weigh recipe={data} basis={null} /> : <p class="message">This recipe makes no food to store.</p>}</>;
}

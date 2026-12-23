// Cooked food goes on the scale once: that makes the boxes, and later meals show cooked grams.
import { useState } from 'preact/hooks';
import type { RecipeSummary, RecipeView } from '../../server/db.ts';
import type { PrepRecipe } from '../../shared/prep.ts';
import type { KitchenView } from '../../server/plan.ts';
import { formatAmount, scale } from '../../shared/amounts.ts';
import { addDays, today } from '../../shared/plan.ts';
import type { Place } from '../../shared/schema.ts';
import { Left } from './confirm.tsx';
import { parseNumber, useData, useDraft } from './data.ts';
import { Link } from './nav.tsx';
import { Back, newId, shortDate, useChange } from './plan.tsx';

const g = (n: number) => formatAmount(n, 'g');

/** `rest`: only the part of a meal's food that is put away, not a batch of its own. */
type Extra = { draft?: string; rest?: boolean; onSaved?: (id: string) => void };
/** On the recipe it opens with a tap, in the last step of cooking it is already open. A prep session keeps what was saved itself (`onSaved`). */
export function WeighCard({ recipe, servings, open = false, ...extra }: { recipe: PrepRecipe; servings: number; open?: boolean } & Extra) {
  const [shown, setShown] = useState(open);
  const main = recipe.items.find((i) => i.key === recipe.component!.main_item)!;
  if (!shown && !open) return <p class="add-row"><button onClick={() => setShown(true)}>Weigh what you cooked</button></p>;
  return <Weigh recipe={recipe} basis={+scale(main.amount, recipe.base_servings, servings).toFixed(0)} {...extra} />;
}

function Weigh({ recipe, basis, draft = '', rest = false, onSaved }: { recipe: PrepRecipe; basis: number | null } & Extra) {
  const c = recipe.component!;
  const field = `weigh/${recipe.id}${draft}`;
  const { message, busy, run } = useChange('kitchen');
  const [into, setInto] = useDraft(`${field}/in`, basis === null ? '' : String(basis));
  const [cooked, setCooked] = useDraft(`${field}/out`, '');
  const [second, setSecond] = useDraft<string | undefined>(`${field}/second`, undefined);
  const [place, setPlace] = useState<Place>('fridge');
  const [useBy, setUseBy] = useDraft(`${field}/by`, c.fridge_days === null ? '' : addDays(today(), c.fridge_days));
  const [wrong, setWrong] = useState('');
  const [saved, setSaved] = useState<string>();
  const name = recipe.names[c.main_item];
  if (saved) return <Weighed id={saved} recipe={recipe} again={() => { setCooked(''); setSecond(undefined); setSaved(undefined); }} />;
  const [a, b, two] = [into, cooked, second ?? ''].map(parseNumber);
  return (
    <form class="card weigh" onSubmit={async (e) => {
      e.preventDefault();
      if (!a || !b) return setWrong('Give both weights.');
      if (second !== undefined && (!two || two >= b)) return setWrong('The second box must weigh less than everything together.');
      if (place === 'fridge' && !useBy) return setWrong('Give a use-by date.');
      setWrong('');
      const id = newId();
      const use_by = place === 'fridge' ? useBy : null;
      const boxes = (two ? [b - two, two] : [b]).map((cooked_g) => ({ cooked_g, place, use_by }));
      if (await run('weighed', { id, component_id: recipe.id, basis_g: a, cooked_g: b, boxes })) (onSaved ?? setSaved)(id);
    }}>
      <h2>{rest ? 'Weigh what you put away' : 'Weigh what you cooked'}</h2>
      <p class="quiet">{rest ? 'Only the rest, not what you eat now, and without the box.' : 'Before you eat from it, and without the box.'}</p>
      <label class="field">{name}, {c.basis}{rest && ', this part'}<span><input class="number" inputMode="decimal" value={into} onInput={(e) => setInto(e.currentTarget.value)} /> g</span></label>
      <label class="field">{rest ? 'Cooked, this part' : 'Cooked, all together'}<span><input class="number" inputMode="decimal" value={cooked} onInput={(e) => setCooked(e.currentTarget.value)} /> g</span></label>
      {second !== undefined && <label class="field">Of that in the second box<span><input class="number" inputMode="decimal" value={second} onInput={(e) => setSecond(e.currentTarget.value)} /> g</span></label>}
      {c.freezer && <label class="field">Freeze it<input type="checkbox" checked={place === 'freezer'} onChange={(e) => setPlace(e.currentTarget.checked ? 'freezer' : 'fridge')} /></label>}
      {place === 'fridge' && <label class="field">Use by<input type="date" value={useBy} onChange={(e) => setUseBy(e.currentTarget.value)} /></label>}
      {place === 'fridge' && c.fridge_days === null && <p class="quiet">This recipe has no fridge days yet, so please choose a date.</p>}
      {(wrong || message) && <p class="bad" role="alert">{wrong || message}</p>}
      <button class="primary" disabled={busy}>Save</button>{' '}
      <button type="button" class="link" onClick={() => setSecond(second === undefined ? '' : undefined)}>{second === undefined ? 'Split into 2 boxes' : 'Only one box'}</button>
    </form>
  );
}

/** Says at once how much goes on the plate. */
export function Weighed({ id, recipe, again }: { id: string; recipe: PrepRecipe; again?: () => void }) {
  const { data } = useData<KitchenView>('kitchen');
  const [checking, setChecking] = useState(true);
  const boxes = data?.foods.find((f) => f.component_id === recipe.id)?.lots.filter((l) => l.batch_id === id) ?? [];
  const batch = boxes[0]?.batch;
  const meals = Map.groupBy(boxes.flatMap((l) => l.needed_by), (n) => n.meal_id);
  return (
    <section class="card" role="status">
      <h2>Saved</h2>
      {batch && <p>{g(batch.basis_g)} {recipe.component!.basis} gave <b>{g(batch.cooked_g)}</b> cooked.</p>}
      {[...meals.values()].map((n) => <p key={n[0]!.meal_id}><Link to={`/meal/${n[0]!.meal_id}`}>{n[0]!.title}</Link>, {n[0]!.date === today() ? 'today' : shortDate(n[0]!.date)}: <b>{g(n.reduce((s, x) => s + x.g, 0))}</b></p>)}
      {batch && !meals.size && <p class="quiet">No planned meal uses it yet.</p>}
      {checking && <Left ids={[id]} title="Taken out of your pantry" reload={[]} close={() => setChecking(false)} />}
      <p><Link to={`/food/c/${recipe.id}`}>See the box</Link>{again && <> · <button class="link" onClick={again}>Another batch</button></>}</p>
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

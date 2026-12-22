// One planned meal: its own amounts, which never change the recipe.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { IngredientView, RecipeSummary, RecipeView } from '../../server/db.ts';
import type { MealView, WeekView } from '../../server/plan.ts';
import { formatAmount } from '../../shared/amounts.ts';
import { isAdded } from '../../shared/plan.ts';
import type { Item, MealData, Nutrient, Unit } from '../../shared/schema.ts';
import { Cook } from './cook.tsx';
import { load, parseNumber, useData, useDraft, useLocal } from './data.ts';
import { MacroCard, NUTRIENT } from './macros.tsx';
import { Link, go, goUp, weekPath } from './nav.tsx';
import { MealConfirm } from './confirm.tsx';
import { Back, NoteCard, amountText, longDate, useChange } from './plan.tsx';
import type { Progress } from './recipe.tsx';

const plainKey = (key: string) => key.replace(/^added_/, '');

export function MealPage({ id, cooking }: { id: string; cooking: boolean }) {
  const { data: meal, error } = useData<MealView>(`meals/${id}`);
  const [progress, setProgress] = useLocal<Progress>(`meal.${id}`, { servings: 0, step: 0, finishOnly: false, used: {} });
  if (!meal) return <><Back to="/plan" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  if (cooking) return <Cook recipe={meal.recipe} home={`/meal/${id}`} servings={meal.servings} progress={progress} update={(p) => setProgress({ ...progress, ...p })} />;
  return <Meal meal={meal} error={error} />;
}

function Meal({ meal, error }: { meal: MealView; error?: string }) {
  const week = weekPath(meal.date);
  const { data } = useData<WeekView>(week);
  const { message, busy, change } = useChange(`meals/${meal.id}`, week);
  const removing = useChange(week);
  const [adding, setAdding] = useState(false);
  const [sure, setSure] = useState(false);
  const { recipe } = meal;
  const set = (d: Partial<MealData>) => change({ kind: 'meal', id: meal.id, base_version: meal.version, data: d });
  const lost = meal.changes.filter((c) => !recipe.items.some((i) => i.key === c.key));

  /** null goes back to the amount in the recipe. */
  const setAmount = (key: string, amount: number | null) => {
    if (isAdded(key)) return set({ items: meal.items.flatMap((i) => (i.key !== plainKey(key) ? [i] : amount ? [{ ...i, amount }] : [])) });
    const others = meal.changes.filter((c) => c.key !== key);
    return set({ changes: amount === null ? others : [...others, { key, amount }] });
  };
  const day = data?.days.find((d) => d.date === meal.date)?.meals ?? [];
  const at = day.findIndex((m) => m.id === meal.id);
  const move = (by: number) => {
    const order = day.toSpliced(at, 1).toSpliced(at + by, 0, day[at]!);
    return change(...order.flatMap((m, i) => (m.position === i + 1 ? [] : [{ kind: 'meal' as const, id: m.id, base_version: m.version, data: { position: i + 1 } }])));
  };
  const remove = async () => {
    if (await removing.run('plan', { changes: [{ kind: 'meal', id: meal.id, base_version: meal.version, data: null }] })) goUp(`/day/${meal.date}`);
  };
  const groups = [...new Set(recipe.items.map((i) => i.group))];

  return (
    <>
      <Back to={`/day/${meal.date}`} />
      <h1>{recipe.title}</h1>
      <p class="quiet">{meal.role}, {longDate(meal.date)}{meal.recipe_id && <> · <Link to={`/r/${meal.recipe_id}`}>Recipe</Link></>}</p>
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {(message || removing.message) && <p class="bad" role="alert">{message || removing.message}</p>}
      {meal.recipe_id && (
        <div class="scaling">
          <button aria-label="Fewer servings" disabled={busy || meal.servings <= 0.5} onClick={() => set({ servings: meal.servings - 0.5 })}>−</button>
          <output>{meal.servings} {meal.servings === 1 ? 'serving' : 'servings'}</output>
          <button aria-label="More servings" disabled={busy} onClick={() => set({ servings: meal.servings + 0.5 })}>+</button>
          <button class="primary" style={{ marginLeft: 'auto' }} disabled={!recipe.steps.length} onClick={() => go(`/meal/${meal.id}/cook`)}>Cook ▸</button>
        </div>
      )}
      <MealConfirm meal={meal} reload={[`meals/${meal.id}`, week]} />
      {lost.length > 0 && (
        <p class="bad" role="alert">You changed the amount of {lost.map((c) => `"${c.key}"`).join(', ')}, but the recipe no longer has it.{' '}
          <button class="link" onClick={() => set({ changes: meal.changes.filter((c) => !lost.includes(c)) })}>Forget it</button></p>
      )}
      {groups.map((g) => (
        <section class="card items" key={g}>
          {g && <h2>{g}</h2>}
          {recipe.items.filter((i) => i.group === g).map((i) => <Row key={i.key} meal={meal} item={i} save={setAmount} />)}
        </section>
      ))}
      {adding ? <AddFood meal={meal} save={(item) => set({ items: [...meal.items, item] })} close={() => setAdding(false)} />
        : <button class="wide-button" onClick={() => setAdding(true)}>+ Add an ingredient</button>}
      {(meal.estimate || (!meal.recipe_id && !meal.items.length)) && <Estimate meal={meal} save={(estimate) => set({ estimate })} />}
      <MacroCard perServing={meal.macros} title={meal.estimate ? 'This meal (contains an estimate)' : 'This meal'} />
      <NoteCard field={`meal/${meal.id}`} title="Note" value={meal.note} save={(note) => set({ note })} />
      <section class="card">
        <h2>Place in the plan</h2>
        <label class="field">Day<input type="date" value={meal.date} onChange={(e) => e.currentTarget.value && set({ date: e.currentTarget.value })} /></label>
        <div class="row">
          <button class="link" disabled={busy || at <= 0} onClick={() => move(-1)}>Earlier in the day</button>
          <button class="link" disabled={busy || at < 0 || at === day.length - 1} onClick={() => move(1)}>Later in the day</button>
        </div>
        <div class="row">
          {sure ? <><span>Remove this meal?</span><button class="danger" onClick={remove}>Remove</button><button class="link" onClick={() => setSure(false)}>Keep</button></>
            : <button class="danger" onClick={() => setSure(true)}>Remove from the plan</button>}
        </div>
      </section>
    </>
  );
}

function Row({ meal, item, save }: { meal: MealView; item: Item; save: (key: string, amount: number | null) => Promise<boolean> }) {
  const [draft, setDraft] = useDraft<string | undefined>(`meal/${meal.id}/${item.key}`, undefined);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== undefined;
  useEffect(() => input.current?.select(), [editing]);
  const name = meal.recipe.names[item.key];
  const original = meal.from_recipe[item.key];
  const out = item.amount === 0;
  const done = async (amount: number | null) => (await save(item.key, amount)) && setDraft(undefined);
  return (
    <div class={`item ${out ? 'out' : ''}`}>
      <div class="name">
        {out ? <s>{name}</s> : item.component_id ? <Link to={`/r/${item.component_id}`}>{name}</Link> : name}
        {item.note && <small class="note">{item.note}</small>}
        {original !== undefined && <small class="note">Recipe: {formatAmount(original, item.unit)}</small>}
      </div>
      {draft === undefined ? (
        <button class="amount" aria-label={`Change amount of ${name}`} onClick={() => setDraft(String(+(out ? original ?? 0 : item.amount).toFixed(2)))}>{out ? 'left out' : amountText(meal, item.key)}</button>
      ) : (
        <form class="amount-form" onSubmit={(e) => {
          e.preventDefault();
          const n = parseNumber(draft);
          if (n !== null && n !== undefined) void done(n);
        }}>
          <input class="number" inputMode="decimal" ref={input} aria-label={`Amount in ${item.unit}`} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> {item.unit}
          <button class="primary">Save</button>
          {!out && <button type="button" class="link" onClick={() => done(0)}>{isAdded(item.key) ? 'Remove' : 'Leave out'}</button>}
          {original !== undefined && <button type="button" class="link" onClick={() => done(null)}>As in recipe</button>}
          <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
        </form>
      )}
    </div>
  );
}

type Food = { id: string; name: string; component: boolean; units: Unit[] };

/** Search an ingredient or component, then give the amount. */
function AddFood({ meal, save, close }: { meal: MealView; save: (item: MealData['items'][number]) => Promise<boolean>; close: () => void }) {
  const { data: ingredients } = useData<IngredientView[]>('ingredients');
  const { data: recipes } = useData<RecipeSummary[]>('recipes');
  const [search, setSearch] = useState('');
  const [food, setFood] = useState<Food>();
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<Unit>('g');
  const [message, setMessage] = useState('');
  const all: Food[] = [
    ...(ingredients ?? []).map((i): Food => ({ id: i.id, name: i.name, component: false, units: [...(i.g_per_pc ? ['pc' as const] : []), 'g', ...(i.g_per_tsp ? ['tsp' as const, 'tbsp' as const, 'ml' as const] : [])] })),
    ...(recipes ?? []).filter((r) => r.is_component).map((r): Food => ({ id: r.id, name: r.title, component: true, units: ['g'] })),
  ];
  const q = search.trim().toLowerCase();
  const found = q ? all.filter((f) => f.name.toLowerCase().includes(q)).slice(0, 8) : [];
  const [basis, setBasis] = useState<'dry' | 'raw'>();
  const pick = async (f: Food) => {
    setFood(f);
    setUnit(f.units[0]!);
    if (f.component) setBasis((await load<RecipeView>(`recipes/${f.id}`).catch(() => null))?.component?.basis);
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    const n = parseNumber(amount);
    if (!food || !n) return setMessage('Give an amount.');
    if (food.component && !basis) return setMessage('No connection to Nourish');
    let key = food.id.replace(/\W/g, '_');
    while (meal.items.some((i) => i.key === key)) key += '_2';
    const state = food.component ? basis! : ingredients!.find((i) => i.id === food.id)!.values_state;
    if (await save({ key, ingredient_id: food.component ? null : food.id, component_id: food.component ? food.id : null, amount: n, unit, state, note: '' })) close();
  };
  return (
    <section class="card">
      <h2>Add an ingredient</h2>
      {food ? (
        <form onSubmit={submit}>
          <p><b>{food.name}</b>{food.component && basis && <span class="quiet"> · {basis} weight</span>} <button type="button" class="link" onClick={() => setFood(undefined)}>Other</button></p>
          <div class="row">
            <input class="number" inputMode="decimal" aria-label="Amount" autoFocus value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
            <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.currentTarget.value as Unit)}>{food.units.map((u) => <option key={u}>{u}</option>)}</select>
            <button class="primary">Add</button><button type="button" class="link" onClick={close}>Cancel</button>
          </div>
          {message && <p class="bad">{message}</p>}
        </form>
      ) : (
        <>
          <input class="search" type="search" placeholder="Search" aria-label="Search ingredients" autoFocus value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
          {found.length > 0 && <ul class="rows pick">{found.map((f) => <li key={f.id}><button onClick={() => pick(f)}>{f.name}{f.component && <small class="quiet"> component</small>}</button></li>)}</ul>}
          {q && !found.length && <p class="quiet">Nothing found. Ask Claude to add it with its values.</p>}
          <button class="link" onClick={close}>Cancel</button>
        </>
      )}
    </section>
  );
}

const ESTIMATED: Nutrient[] = ['kcal', 'protein_g', 'fat_g', 'carbs_g'];

function Estimate({ meal, save }: { meal: MealView; save: (e: MealData['estimate']) => Promise<boolean> }) {
  const e = meal.estimate;
  const typed = () => Object.fromEntries(ESTIMATED.map((n) => [n, String(e?.[n] ?? '')]));
  // A new estimate opens ready to type in.
  const [draft, setDraft] = useDraft<Record<string, string> | undefined>(`meal/${meal.id}/estimate`, e && ESTIMATED.every((n) => e[n] === null) ? typed() : undefined);
  const [message, setMessage] = useState('');
  if (!draft) return (
    <section class="card">
      <h2>Estimate</h2>
      <div class="editable">
        <div class="text">{e && ESTIMATED.some((n) => e[n] !== null) ? ESTIMATED.map((n) => `${NUTRIENT[n][0]} ${e[n] ?? '?'} ${NUTRIENT[n][1]}`).join(' · ') : <span class="quiet">For food without a recipe or label. Type it in, or ask Claude.</span>}</div>
        <button class="link" aria-label="Edit estimate" onClick={() => setDraft(typed())}>Edit</button>
      </div>
    </section>
  );
  return (
    <form class="card" onSubmit={async (ev) => {
      ev.preventDefault();
      const values = ESTIMATED.map((n) => [n, parseNumber(draft[n]!)] as const);
      if (values.some(([, v]) => v === undefined)) return setMessage('Only numbers, please.');
      const none = values.every(([, v]) => v === null);
      const estimate = none ? null : { fibre_g: null, sodium_mg: null, ...e, ...Object.fromEntries(values) } as MealData['estimate'];
      if (await save(estimate)) setDraft(undefined);
    }}>
      <h2>Estimate for the whole meal</h2>
      {ESTIMATED.map((n) => <label class="field" key={n}>{NUTRIENT[n][0]}<span><input class="number" inputMode="decimal" placeholder="?" value={draft[n]} onInput={(ev) => setDraft({ ...draft, [n]: ev.currentTarget.value })} /> {NUTRIENT[n][1]}</span></label>)}
      {message && <p class="bad">{message}</p>}
      <button class="primary">Save</button> <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
    </form>
  );
}

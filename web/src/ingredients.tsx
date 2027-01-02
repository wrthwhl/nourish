import { Title } from './top.tsx';
import { useState } from 'preact/hooks';
import type { IngredientView } from '../../server/db.ts';
import { NUTRIENTS, SECTIONS, type Nutrient, type Section } from '../../shared/schema.ts';
import { ApiError, load, parseNumber, save, useData, useDraft } from './data.ts';
import { NUTRIENT } from './macros.tsx';
import { Link, goUp } from './nav.tsx';
import { Back } from './plan.tsx';

export const SECTION: Record<Section, string> = {
  fruit_veg: 'Fruit and vegetables', bread: 'Bread', dairy: 'Dairy and eggs', meat_fish: 'Meat and fish', dry: 'Tins, grains and spices', frozen: 'Frozen', drinks: 'Drinks', other: 'Other',
};
const missing = (i: IngredientView) => NUTRIENTS.filter((n) => i[n] === null).length;

export function IngredientList() {
  const { data, error } = useData<IngredientView[]>('ingredients');
  const [search, setSearch] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const count = data?.filter(missing).length ?? 0;
  const found = data?.filter((i) => i.name.toLowerCase().includes(search.trim().toLowerCase()) && (!onlyMissing || missing(i)));
  return (
    <>
      <Back to="/more" />
      <Title>Ingredients</Title>
      <input class="search" type="search" placeholder="Search ingredients" aria-label="Search ingredients" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      {(count > 0 || onlyMissing) && <button class="toggle" role="switch" aria-checked={onlyMissing} onClick={() => setOnlyMissing(!onlyMissing)}>Missing values ({count})</button>}
      {error && <p class="message bad">{error}</p>}
      {data?.length === 0 && <p class="message">No ingredients yet.</p>}
      {!!data?.length && !found?.length && <p class="message">Nothing found.</p>}
      {!!found?.length && (
        <ul class="rows">
          {found.map((i) => (
            <li key={i.id}>
              <Link to={`/ingredients/${i.id}`}>
                <span class="glide" style={{ viewTransitionName: `ingredient-${i.id}` }}>{i.name}</span>
                {missing(i) === 6 ? <small class="quiet">no values yet</small>
                  : missing(i) > 0 ? <small class="quiet">{missing(i)} missing</small>
                  : <small class="quiet">{i.kcal} kcal · {i.protein_g} g protein</small>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const NUMBERS = [...NUTRIENTS, 'g_per_pc', 'g_per_tsp', 'opened_days', 'pack_g'] as const;
type NumberField = (typeof NUMBERS)[number];
const EXTRA: [NumberField, string, string][] = [
  ['g_per_pc', 'Weight per piece or slice', 'g'], ['g_per_tsp', 'Weight per tsp', 'g'], ['pack_g', 'Pack size', 'g'], ['opened_days', 'Keeps once opened', 'days'],
];
const TEXTS = { source: 'Source of the values', verified_on: 'Checked on', loss_notes: 'Cooking loss', migros_id: 'Migros product number' } as const;

export function IngredientPage({ id }: { id: string }) {
  const { data, error } = useData<IngredientView[]>('ingredients');
  const ing = data?.find((i) => i.id === id);
  return (
    <>
      <button class="back" onClick={() => goUp('/ingredients')}>‹ Back</button>
      {ing ? <Form ing={ing} /> : <p class={`message ${error ? 'bad' : ''}`}>{error ?? (data ? 'No such ingredient.' : 'Loading…')}</p>}
    </>
  );
}

function Form({ ing }: { ing: IngredientView }) {
  const [draft, setDraft] = useDraft<Record<string, string>>(`ingredient/${ing.id}`, {});
  const [base, setBase] = useDraft(`ingredient/${ing.id}/base`, ing.version);
  const [message, setMessage] = useState<{ text: string; bad: boolean }>();
  const dirty = Object.keys(draft).length > 0;
  const stored = ing as unknown as Record<string, string | number | null>;
  const field = (name: string) => ({
    name,
    value: draft[name] ?? String(stored[name] ?? ''),
    onInput: (e: { currentTarget: { value: string } }) => {
      if (!dirty) setBase(ing.version);
      setMessage(undefined);
      setDraft({ ...draft, [name]: e.currentTarget.value });
    },
  });
  const number = (name: NumberField, label: string, unit: string) => (
    <label class="field" key={name}>{label}<span><input class="number" inputMode="decimal" placeholder="?" {...field(name)} /> {unit}</span></label>
  );

  /** Without the weight of a slice there are no whole ones. */
  const weighed = !!parseNumber(draft.g_per_pc ?? String(ing.g_per_pc ?? ''));

  const submit = async (e: Event) => {
    e.preventDefault();
    const change: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(draft)) {
      if ((NUMBERS as readonly string[]).includes(k)) {
        const n = parseNumber(v);
        if (n === undefined) return setMessage({ text: `"${v}" is not a number.`, bad: true });
        change[k] = n;
      } else if (k === 'sliced') change[k] = v === 'true';
      else change[k] = (k === 'verified_on' || k === 'migros_id' || k === 'section') && !v.trim() ? null : v.trim();
    }
    if (!weighed && (ing.sliced || change.sliced)) change.sliced = false;
    try {
      await save(`ingredients/${ing.id}`, change, base);
      await load('ingredients');
      setDraft({});
      setMessage({ text: 'Saved.', bad: false });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const now = await load<IngredientView[]>('ingredients').catch(() => []);
        setBase(now.find((i) => i.id === ing.id)?.version ?? base);
        setMessage({ text: 'This was changed elsewhere meanwhile. Check the values, then save again.', bad: true });
      } else setMessage({ text: (err as Error).message, bad: true });
    }
  };

  return (
    <form onSubmit={submit}>
      <h1 class="glide" style={{ viewTransitionName: `ingredient-${ing.id}` }}>{ing.name}</h1>
      <section class="card">
        <h2>Per 100 g</h2>
        {(NUTRIENTS as readonly Nutrient[]).map((n) => number(n, ...NUTRIENT[n]))}
        <p class="quiet">Labels list salt: sodium in mg = salt in g × 400. Empty means unknown.</p>
        <label class="field">Values are for
          <select {...field('values_state')} onChange={field('values_state').onInput}>
            <option value="as_sold">as sold</option><option value="dry">dry</option><option value="raw">raw</option>
          </select>
        </label>
        <label class="field wide">{TEXTS.source}<input {...field('source')} /></label>
        <label class="field">{TEXTS.verified_on}<input type="date" {...field('verified_on')} /></label>
      </section>
      <section class="card">
        <h2>In the kitchen</h2>
        <label class="field wide">Name<input {...field('name')} required /></label>
        <label class="field">Section in the shop
          <select {...field('section')} onChange={field('section').onInput}>
            <option value="">not known</option>{SECTIONS.map((s) => <option key={s} value={s}>{SECTION[s]}</option>)}
          </select>
        </label>
        {EXTRA.map((x) => number(...x))}
        {weighed && (
          <label class="field">Planned in
            <select {...field('sliced')} onChange={field('sliced').onInput}>
              <option value="false">any amount</option><option value="true">whole slices</option>
            </select>
          </label>
        )}
        <label class="field wide">{TEXTS.loss_notes}<input {...field('loss_notes')} /></label>
        <label class="field">{TEXTS.migros_id}<input {...field('migros_id')} /></label>
      </section>
      {ing.used_in.length > 0 && <section class="card"><h2>Used in</h2>{ing.used_in.map((u) => <p key={u.id}><Link to={`/r/${u.id}`}>{u.title}</Link></p>)}</section>}
      <div class="save-bar">
        {message && <p class={message.bad ? 'bad' : ''} role="status">{message.text}</p>}
        {dirty && <><button class="primary">Save</button> <button type="button" class="link" onClick={() => setDraft({})}>Discard</button></>}
      </div>
    </form>
  );
}

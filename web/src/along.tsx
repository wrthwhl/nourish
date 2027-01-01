// Cook once, eat twice: food that a meal cooks for later meals too.
import type { RecipeView } from '../../server/db.ts';
import type { MealView } from '../../server/plan.ts';
import { formatAmount, formatPortions, scale } from '../../shared/amounts.ts';
import { cookText as howMuch, servingsFor, type Along } from '../../shared/prep.ts';
import { useState } from 'preact/hooks';
import { addDays, today } from '../../shared/plan.ts';
import { parseNumber, useData, useLocal } from './data.ts';
import { shortDate, useChange } from './plan.tsx';
import type { Rest } from './recipe.tsx';
import { StepText, shortName, stepsUsing, type Cookable, type Whole } from './recipe.tsx';
import { WeighCard } from './weigh.tsx';

const g = (n: number) => formatAmount(n, 'g');
const forWhom = (a: Along) => a.meals.map((m) => `${m.title}, ${shortDate(m.date)}`).join(' and ');

/** "300 g in all: 150 g of it for egg salad, Sat 26 Dec" */
export function inAll(recipe: Cookable, a: Along, servings: number) {
  const item = recipe.items.find((i) => i.key === a.key);
  const own = item?.unit === 'g' ? scale(item.amount, recipe.base_servings, servings) : null;
  const what = own === null || a.g === null ? `Also ${howMuch(a)} ${a.title}` : `Cook ${a.about ? '~' : ''}${g(own + a.g)} in all, ${howMuch(a)} of it`;
  return `${what} for ${forWhom(a)}`;
}

/** What goes into the pot in this step, for this meal and later ones together. Serving is only about this meal. */
export function wholeAt(recipe: Cookable, along: Along[], index: number, servings: number): Whole {
  const out: Whole = {};
  for (const a of along) {
    if (!a.key) continue;
    const uses = stepsUsing(recipe, a.key);
    const cooks = ['cook_now', 'batch'].includes(recipe.steps[index]!.phase);
    if (!uses.includes(index) || (index !== uses[0] && !cooks)) continue;
    for (const [key, more] of Object.entries(a.adds)) {
      const item = recipe.items.find((i) => i.key === key);
      if (!item) continue;
      const before = out[key] ?? { amount: scale(item.amount, recipe.base_servings, servings), about: false, part: false };
      out[key] = { amount: before.amount + more, about: before.about || !!a.about, part: before.part || key === a.key };
    }
  }
  return out;
}

/** In the step that cooks the food: the whole amount, and how the later part is done. */
export function CookAlong({ along: a, recipe, servings }: { along: Along; recipe: Cookable; servings: number }) {
  const { data } = useData<RecipeView>(`recipes/${a.component_id}`);
  const item = recipe.items.find((i) => i.key === a.key);
  const steps = data?.component ? data.steps.filter((s) => s.phase !== 'store') : [];
  return (
    <section class="card along">
      <h2>{item ? shortName(recipe, item) : a.title}</h2>
      <p><b>{inAll(recipe, a, servings)}.</b></p>
      {data && steps.length > 0 && <><p class="quiet">The {howMuch(a)} for later, as its recipe says:</p>{steps.map((s, i) => <p key={i}><StepText text={s.text} recipe={data} servings={a.g === null ? data.base_servings : servingsFor(data, a.g)} /></p>)}</>}
    </section>
  );
}

/** The rest goes on the scale and into its box. */
export function PutAway({ along: a }: { along: Along }) {
  const { data } = useData<RecipeView>(`recipes/${a.component_id}`);
  if (!data?.component) return null;
  return <><p class="quiet put-away">{a.title}, for {forWhom(a)}</p><WeighCard recipe={data} servings={a.g === null ? data.base_servings : servingsFor(data, a.g)} open rest draft={`/${a.meals[0]!.id}`} /></>;
}

/** A pot this meal needs anyway: big enough for later meals too, or only for this one. The choice stays on the phone, the plan only changes by weighing. */
export function PotChoice({ along: a, only, set }: { along: Along; only: boolean; set: (only: boolean) => void }) {
  const n = a.meals.length + 1;
  const much = (x: number) => `${a.about ? '~' : ''}${a.dish ? formatPortions(x) : `${g(x)} ${a.basis}`}`;
  if (!a.own || a.g === null) return null;
  return (
    <div class="ask">
      <p><b>{a.title}</b></p>
      <div class="choice pot-for" role="group" aria-label={`How much ${a.title}`}>
        <button type="button" aria-pressed={!only} onClick={() => set(false)}>For {n} meals<small>{much(a.own + a.g)}</small></button>
        <button type="button" aria-pressed={only} onClick={() => set(true)}>Only this meal<small>{much(a.own)}</small></button>
      </div>
      {!only && <p class="quiet">Also for {forWhom(a)}.</p>}
    </div>
  );
}

/** Cooked for later meals, but never on the scale: put away in dry or raw weight, after one look at the amount. */
export function PutRest({ id, rest, set, reload }: { id: string; rest: Rest[]; set: (rest: Rest[]) => void; reload: string[] }) {
  return <>{rest.map((r) => <PutOne key={r.key} id={id} rest={r} done={() => set(rest.filter((x) => x.key !== r.key))} reload={reload} />)}</>;
}
function PutOne({ id, rest: r, done, reload }: { id: string; rest: Rest; done: () => void; reload: string[] }) {
  const { message, busy, run } = useChange('kitchen', ...reload);
  const [text, setText] = useState(String(r.g));
  const [use_by, setUseBy] = useState(r.days === null ? '' : addDays(today(), r.days));
  const amount = parseNumber(text);
  return (
    <form class="card" onSubmit={async (e) => {
      e.preventDefault();
      if (amount && use_by && (await run('rest', { meal_id: id, component_id: r.component_id, g: amount, use_by }))) done();
    }}>
      <h2>Rest of the {r.title.replace(/^./, (c) => c.toLowerCase())}</h2>
      {r.for.length > 0 && <p class="quiet">For {r.for.map(shortDate).join(' and ')}. Nobody weighed it, so its cooked weight is not known.</p>}
      {message && <p class="bad" role="alert">{message}</p>}
      <label class="field">{r.dish ? 'Portions' : `Before cooking, ${r.basis}`}<span><input class="number" inputMode="decimal" value={text} onInput={(e) => setText(e.currentTarget.value)} />{!r.dish && ' g'}</span></label>
      <label class="field">Use by<input type="date" required value={use_by} onChange={(e) => setUseBy(e.currentTarget.value)} /></label>
      <div class="row"><button class="primary" disabled={busy || !amount}>Put into the pantry</button><button type="button" class="link" onClick={done}>Nothing left</button></div>
    </form>
  );
}
/** The same on Today, for a meal that was ticked there. */
export function RestOf({ id, reload }: { id: string; reload: string[] }) {
  const [progress, set] = useLocal<{ rest?: Rest[] }>(`meal.${id}`, {});
  return <PutRest id={id} rest={progress.rest ?? []} set={(rest) => set((now) => ({ ...now, rest }))} reload={reload} />;
}

/** On the page of the meal: decide it, or put it away after eating. */
export function AlongCard({ meal, busy, set }: { meal: MealView; busy: boolean; set: (also_cook: string[]) => Promise<boolean> }) {
  const list = meal.along ?? [];
  if (meal.eaten) return <>{list.map((a) => <PutAway key={a.component_id} along={a} />)}</>;
  return (
    <>
      {list.map((a) => (
        <div class="ask" key={a.component_id}>
          <p>{a.set ? <b>{inAll(meal.recipe, a, meal.servings)}</b> : <>{forWhom(a)} needs {howMuch(a)} {a.title}. Cook it together with this meal?</>}</p>
          {a.set ? <button class="link" disabled={busy} onClick={() => set(meal.also_cook.filter((id) => id !== a.component_id))}>Not with this meal</button>
            : <button class="primary" disabled={busy} onClick={() => set([...meal.also_cook, a.component_id])}>Yes, cook it too</button>}
        </div>
      ))}
    </>
  );
}

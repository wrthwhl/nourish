// Cook once, eat twice: food that a meal cooks for later meals too.
import type { RecipeView } from '../../server/db.ts';
import type { MealView } from '../../server/plan.ts';
import { formatAmount, scale } from '../../shared/amounts.ts';
import { servingsFor, type Along } from '../../shared/prep.ts';
import { useData } from './data.ts';
import { shortDate } from './plan.tsx';
import { StepText, shortName, type Cookable } from './recipe.tsx';
import { WeighCard } from './weigh.tsx';

const g = (n: number) => formatAmount(n, 'g');
const howMuch = (a: Along) => (a.g === null ? `${g(a.cooked_g)} cooked` : `${a.about ? '~' : ''}${g(a.g)}`);
const forWhom = (a: Along) => a.meals.map((m) => `${m.title}, ${shortDate(m.date)}`).join(' and ');

/** "300 g in all: 150 g of it for egg salad, Sat 26 Dec" */
export function inAll(recipe: Cookable, a: Along, servings: number) {
  const item = recipe.items.find((i) => i.key === a.key);
  const own = item?.unit === 'g' ? scale(item.amount, recipe.base_servings, servings) : null;
  const what = own === null || a.g === null ? `Also ${howMuch(a)} ${a.title}` : `Cook ${a.about ? '~' : ''}${g(own + a.g)} in all, ${howMuch(a)} of it`;
  return `${what} for ${forWhom(a)}`;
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
      {data && steps.length > 0 && <><p class="quiet">The part for later:</p>{steps.map((s, i) => <p key={i}><StepText text={s.text} recipe={data} servings={a.g === null ? data.base_servings : servingsFor(data, a.g)} /></p>)}</>}
    </section>
  );
}

/** The rest goes on the scale and into its box. */
export function PutAway({ along: a }: { along: Along }) {
  const { data } = useData<RecipeView>(`recipes/${a.component_id}`);
  if (!data?.component) return null;
  return <><p class="quiet put-away">{a.title}, for {forWhom(a)}</p><WeighCard recipe={data} servings={a.g === null ? data.base_servings : servingsFor(data, a.g)} open rest draft={`/${a.meals[0]!.id}`} /></>;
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

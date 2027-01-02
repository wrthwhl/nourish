// One planned meal: its own amounts, which never change the recipe.
import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { IngredientView, RecipeSummary, RecipeView } from '../../server/db.ts';
import type { KitchenView, MealView, WeekView } from '../../server/plan.ts';
import { formatFood, stepKeys } from '../../shared/amounts.ts';
import { drawingOf } from '../../shared/drawing.ts';
import { isDish, measure } from '../../shared/macros.ts';
import { isAdded, sameStep, today } from '../../shared/plan.ts';
import { missingText, toBuyText, unknownFood } from '../../shared/today.ts';
import type { Item, MealData, Nutrient, Unit } from '../../shared/schema.ts';
import { canBox, inPot, isMore, withFresh, type Pan, type Pot } from '../../shared/fresh.ts';
import { mainItem, potFor, servingsFor, type Along, type PotFor } from '../../shared/prep.ts';
import { AlongCard, PanChoice, PotChoice, PutRest } from './along.tsx';
import { BoxRest, MealAmount, PotAmount, plainKey, useMealEdit } from './amount.tsx';
import { Cook, Gather } from './cook.tsx';
import { load, parseNumber, useData, useDraft, useLocal } from './data.ts';
import { Drawing } from './drawing.tsx';
import { MacroCard, NUTRIENT } from './macros.tsx';
import { Link, go, goUp, weekPath } from './nav.tsx';
import { MealConfirm } from './confirm.tsx';
import { openTalk, type TalkData } from './talk.tsx';
import { MealTimeCard } from './task.tsx';
import { Back, Dishes, NoteCard, longDate, onDay, useChange, withArticle } from './plan.tsx';
import { StepText, itemAmount, madeFrom, shareOf, shortName, type Progress, type Rest, type Update } from './recipe.tsx';
import { WeighCard, Weighed } from './weigh.tsx';
import { Boxes } from './boxes.tsx';
import { Fixes } from './fixes.tsx';
import { LateFood } from './unplanned.tsx';

export function MealPage({ id, cooking }: { id: string; cooking: boolean }) {
  const { data: meal, error } = useData<MealView>(`meals/${id}`);
  const [progress, setProgress] = useLocal<Progress>(`meal.${id}`, { servings: 0, step: 0, finishOnly: false, used: {} });
  if (!meal) return <><Back to="/plan" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  if (cooking && (meal.can_cook || meal.recipe.items.length)) return <CookMeal meal={meal} progress={progress} update={(p) => setProgress((now) => ({ ...now, ...(typeof p === 'function' ? p(now) : p) }))} />;
  return <Meal meal={meal} error={error} cooked={!!progress.cooked && !meal.eaten && meal.date <= today()} later={() => setProgress({ ...progress, cooked: false })}
    rest={progress.rest ?? []} setRest={(rest) => setProgress({ ...progress, rest })} choices={progress.potFor ?? {}} choose={(potFor) => setProgress({ ...progress, potFor })} />;
}

const without = <T,>(all: Record<string, T> | undefined, key: string) => Object.fromEntries(Object.entries(all ?? {}).filter(([k]) => k !== key));

/** Amounts changed while cooking count for this meal. */
function CookMeal({ meal, progress, update: save }: { meal: MealView; progress: Progress; update: Update }) {
  const { message, busy, setAmount } = useMealEdit(meal);
  const weighed = progress.pots ?? {};
  // Once a pot is weighed there is a box and nothing left to cook. The steps stay as they were.
  const begun = progress.step > 0 || Object.values(progress.used).some((u) => u.length) || Object.keys(weighed).length > 0;
  const kept = begun ? (progress.fresh ?? []).filter((f) => !meal.fresh?.some((x) => x.key === f.key) && meal.recipe.items.some((i) => i.key === f.key && i.amount > 0)) : [];
  const fresh = [...(meal.fresh ?? []), ...kept];
  const isFresh = (a: Along) => fresh.some((f) => f.recipe.id === a.component_id);
  const all = [...(meal.along ?? []), ...(progress.along ?? []).filter((a) => kept.some((f) => f.recipe.id === a.component_id) && !meal.along?.some((x) => x.component_id === a.component_id))];
  const choices = progress.potFor ?? {};
  const pan = progress.pan ?? {};
  /** What is too much for this meal and not for a later one either. */
  const extra = Object.fromEntries(Object.entries(pan).filter(([, p]) => !p.eat));
  const { recipe, along, pots } = withFresh(meal.recipe, fresh, all.flatMap((a) => (isFresh(a) ? potFor(a, choices[a.component_id]) ?? [] : a.set ? a : [])), progress.sizes, Object.fromEntries(Object.entries(extra).map(([k, p]) => [k, p.g])));
  const remember = JSON.stringify([fresh, all.filter(isFresh)]);
  useEffect(() => { if (fresh.length) save({ fresh, along: all.filter(isFresh) }); }, [remember]);
  const update: Update = (p) => save((now) => {
    const next = typeof p === 'function' ? p(now) : p;
    const done = { ...weighed, ...next.pots };
    const at = next.cooked ? Infinity : next.step ?? -1;
    const open = pots.filter((p) => p.whole > p.own && !done[p.key]);
    const passed = open.filter((p) => at > p.at).map((p): Rest => {
      const c = p.recipe.component!;
      return { key: p.key, component_id: p.recipe.id, title: p.recipe.title, g: +(p.whole - p.own).toFixed(2), basis: c.basis, dish: isDish(p.recipe), days: c.fridge_days, freezer: c.freezer, for: [...new Set(all.filter((a) => a.component_id === p.recipe.id).flatMap((a) => potFor(a, choices[a.component_id])?.meals ?? []).map((m) => m.date))] };
    });
    const inPan = next.pan ?? now.pan ?? {};
    const foods = Object.entries(inPan).flatMap(([key, p]): Rest[] => {
      const i = meal.recipe.items.find((x) => x.key === key);
      return p.eat || !i?.ingredient_id ? [] : [{ key, component_id: '', food: { id: i.ingredient_id, state: i.state as 'raw' | 'dry' }, title: recipe.names[key]!, g: +(p.g - p.own).toFixed(2), basis: i.state, dish: false, days: null, for: [] }];
    });
    const kept = (next.rest ?? now.rest ?? []).filter((r) => (r.food ? !inPan[r.key] : open.some((p) => p.key === r.key) && !passed.some((x) => x.key === r.key)));
    const rest = [...kept, ...passed, ...foods];
    return next.cooked ? { ...next, rest, fresh: [], along: [], pots: {}, sizes: {}, potFor: {}, pan: {}, boxing: false, frozen: {} } : { ...next, rest };
  });
  const View = recipe.steps.length ? Cook : Gather;
  const { steps } = recipe;
  const text = steps.map((s) => s.text).join();
  const before = useRef({ text, steps });
  // Claude may change the steps meanwhile. Then the page starts over, at the step where the cook is.
  useLayoutEffect(() => {
    if (before.current.text !== text) update({ step: sameStep(before.current.steps, steps, progress.step), used: {} });
    before.current = { text, steps };
  }, [text]);
  /** The later meals a pot is for. */
  const laterOf = (p: Pot) => { const a = all.find((x) => x.component_id === p.recipe.id); return a ? potFor(a, choices[a.component_id])?.meals ?? [] : []; };
  const filled = pots.filter((p) => p.whole > p.own);
  const boxes = filled.length > 0 ? filled.map((p) => <Boxes key={p.key} pot={p} batch_id={weighed[p.key]} meals={laterOf(p)} frozen={progress.frozen?.[p.key] ?? []} set={(ids) => update({ frozen: { ...progress.frozen, [p.key]: ids } })} />) : undefined;
  const atStep = (index: number, last: boolean) => pots.map((p) => {
    const a = all.find((x) => x.component_id === p.recipe.id);
    const id = weighed[p.key];
    const chosen = laterOf(p);
    const meals = { keep: [meal.id, ...chosen.map((m) => m.id)], freeze: chosen.filter((m) => a?.frozen?.includes(m)) };
    return (
      <Fragment key={p.key}>
        {last && !stepKeys(steps[index]!.text).includes(p.key) && <p>On your plate: <StepText text={`{${p.key}}`} recipe={recipe} servings={meal.servings} /></p>}
        {index === p.from && a && !id && <PotChoice along={a} own={p.own} choice={choices[a.component_id]} set={(c) => update({ potFor: { ...choices, [a.component_id]: c }, sizes: without(progress.sizes, p.key), pan: without(pan, p.key) })} />}
        {id ? index === p.at && <Weighed id={id} recipe={p.recipe} boxesNext />
          : p.whole > p.own && (index === p.at || last) && <WeighCard recipe={p.recipe} servings={servingsFor(p.recipe, p.whole)} open meals={meals} draft={`/${meal.id}/${p.whole}`} boxesNext onSaved={(id) => { update({ pots: { ...weighed, [p.key]: id }, frozen: { ...progress.frozen, [p.key]: meals.freeze.map((m) => m.id) } }); void load(`meals/${meal.id}`).catch(() => {}); }} />}
      </Fragment>
    );
  });
  /** What goes into a pot for this meal is changed by its main ingredient. The rest follows. */
  const plate = (i: Item) => {
    const p = pots.find((x) => i.key.startsWith(inPot(x.key, '')));
    if (!p) return shareOf(recipe, i.key) ? null : i;
    const item = meal.recipe.items.find((x) => x.key === p.key)!;
    return i.key === inPot(p.key, mainItem(p.recipe).key) && recipe.share[p.key] !== undefined && item.unit === 'g' && item.state !== 'cooked' && !weighed[p.key] ? item : null;
  };
  /** Clearly more than this meal eats: the plate stays as it is, and the rest is asked about right there. */
  const maybeMore = (i: Item) => {
    const pot = pots.find((p) => p.key === i.key);
    return pot ? !pot.later && !isDish(pot.recipe) : canBox(i, recipe.steps) && !along.some((a) => a.key === i.key);
  };
  const setPan = (key: string, to?: Pan) => update((now) => {
    const others = without(now.pan, key);
    return { pan: to ? { ...others, [key]: to } : others, rest: (now.rest ?? []).filter((r) => r.key !== key) };
  });
  const saveAmount = async (key: string, n: number | null) => {
    const i = meal.recipe.items.find((x) => x.key === key)!;
    const own = pan[key]?.own ?? i.amount;
    if (n && own > 0 && maybeMore(i) && isMore(n, own)) {
      // All eaten until now, and another amount typed: ask again.
      if (pan[key]?.eat && !(await setAmount(key, meal.from_recipe[key] === own ? null : own))) return false;
      setPan(key, { g: n, own, eat: false });
      return true;
    }
    if (!(await setAmount(key, n))) return false;
    if (pan[key]) setPan(key);
    return true;
  };
  const eatAll = async (key: string, eat: boolean) => {
    const p = pan[key]!;
    if (await setAmount(key, eat ? p.g : meal.from_recipe[key] === p.own ? null : p.own)) setPan(key, { ...p, eat });
  };
  const amount = (i: Item, used: () => void, inPan = false) => {
    const item = plate(i);
    const pot = pots.find((p) => i.key === inPot(p.key, mainItem(p.recipe).key));
    // For later meals too: this is the size of the pot. The plate stays as planned, the rest is for the boxes.
    if (pot && pot.later > 0 && !weighed[pot.key] && !isDish(pot.recipe)) return <PotAmount name={recipe.names[i.key]!} text={itemAmount(recipe, i, meal.servings)} amount={i.amount} used={used} save={(g) => update((now) => ({ sizes: { ...now.sizes, [pot.key]: g } }))} />;
    const share = shareOf(recipe, i.key);
    return item ? <MealAmount meal={meal} item={item} pan={inPan ? extra[item.key]?.g : undefined} save={saveAmount} used={used} /> : <b class="fixed">{share ? `${share} of it` : itemAmount(recipe, i, meal.servings)}</b>;
  };
  const below = (i: Item, used: () => void, inPan = false) => {
    const item = plate(i);
    const p = item && pan[item.key];
    return <>
      {i === item && <BoxRest meal={meal} item={i} busy={busy} save={setAmount} used={used} />}
      {inPan && p && <PanChoice name={shortName(recipe, i).replace(/^./, (c) => c.toLowerCase())} pan={p} state={i.state} busy={busy} set={(eat) => void eatAll(item.key, eat)} />}
    </>;
  };
  return <View key={text} atStep={atStep} boxes={boxes} stops={pots.filter((p) => p.whole > p.own).map((p) => p.at)} recipe={recipe} home={`/meal/${meal.id}`} servings={meal.servings} progress={progress} update={update} message={message} along={along}
    amount={amount} pan={Object.fromEntries(Object.entries(extra).filter(([k]) => !pots.some((p) => p.key === k)))} below={below} />;
}

/** `cooked`: just cooked, so the question whether it was eaten comes first. `later` puts it back to its place. */
function Meal({ meal, error, cooked, later, rest, setRest, choices, choose }: { rest: Rest[]; setRest: (rest: Rest[]) => void; meal: MealView; error?: string; cooked: boolean; later: () => void; choices: Record<string, PotFor>; choose: (choices: Record<string, PotFor>) => void }) {
  const week = weekPath(meal.date);
  const { message, busy, set, setUndo, setFoods, setAmount, eaten } = useMealEdit(meal);
  const removing = useChange(`meals/${meal.id}`, week);
  const [taken, setTaken] = useState<{ date: string; other: MealView }>();
  const [adding, setAdding] = useState(false);
  const [sure, setSure] = useState(false);
  const [other, setOther] = useState(false);
  const { recipe } = meal;
  const drawn = drawingOf(recipe);
  const unknown = unknownFood(meal.lacks);
  // Cooked with this meal anyway, and later meals need it too.
  const own = eaten ? [] : (meal.along ?? []).flatMap((a) => { const f = meal.fresh?.find((x) => x.recipe.id === a.component_id); return f ? [{ ...a, own: f.g }] : []; });
  const lost = meal.changes.filter((c) => !recipe.items.some((i) => i.key === c.key));

  const moveTo = async (date: string) => { if (await setUndo(`Moved to ${longDate(date)}`, { date })) setTaken(undefined); };
  /** A day with the same meal already: two dinners are seldom meant. */
  const move = async (date: string) => {
    if (date === meal.date) return setTaken(undefined);
    const there = (await load<WeekView>(weekPath(date)).catch(() => undefined))?.days.find((d) => d.date === date)?.meals;
    const other = eaten ? undefined : there?.find((m) => !m.eaten && m.role.toLowerCase() === meal.role.toLowerCase());
    return other ? setTaken({ date, other }) : moveTo(date);
  };
  const swapWith = async () => {
    const { date, other } = taken!;
    if (await removing.changeUndo(`Swapped with ${other.recipe.title}`,
      { kind: 'meal', id: meal.id, base_version: meal.version, data: { date, position: other.position } },
      { kind: 'meal', id: other.id, base_version: other.version, data: { date: meal.date, position: meal.position } })) setTaken(undefined);
  };
  const remove = async () => {
    if (await removing.changeUndo(`Removed: ${meal.recipe.title}`, { kind: 'meal', id: meal.id, base_version: meal.version, data: null })) goUp(`/day/${meal.date}`);
  };
  // What was added comes first: it is often there instead of something the recipe has and this meal leaves out.
  const groups = [...new Set([...recipe.items.filter((i) => isAdded(i.key)), ...recipe.items].map((i) => i.group))];
  const note = <NoteCard field={`meal/${meal.id}`} title="Note for this meal" value={meal.note} save={(note) => set({ note })} />;
  const start = !meal.eaten && (recipe.items.length > 0 || (meal.recipe_id && recipe.steps.length > 0)) && <button class={cooked ? 'link' : 'primary start-cooking'} onClick={() => go(`/meal/${meal.id}/cook`)}>{cooked ? 'Show the steps again' : meal.can_cook ? 'Start cooking' : 'Make it'}</button>;
  const add = !adding && <div class="add-row"><button onClick={() => setAdding(true)}>+ Ingredient</button></div>;

  return (
    <>
      <Back to={`/day/${meal.date}`} />
      <div class="titled">
        <div>
          <h1>{recipe.title}</h1>
          <p class="quiet">{meal.role}, {longDate(meal.date)}{meal.recipe_id && <> · <Link to={`/r/${meal.recipe_id}`}>Recipe</Link></>}</p>
          {!meal.eaten && !cooked && <button class="link" aria-expanded={other} onClick={() => setOther(!other)}>{other ? 'Keep this dish' : meal.recipe_id ? 'Another dish' : 'Pick a dish'}</button>}
        </div>
        {drawn.length > 0 && <Drawing foods={drawn} large />}
      </div>
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {other && <section><p class="quiet">What you changed for this meal goes with the old dish.</p><Dishes date={meal.date} instead={meal.id} now={meal.recipe_id} busy={busy} pick={async (d) => { if (await setUndo(`Now ${d.title}`, { recipe_id: d.id, title: '', changes: [], items: [], estimate: null, also_cook: [], steps: null })) setOther(false); }} /></section>}
      {(message || removing.message) && <p class="bad" role="alert">{message || removing.message}</p>}
      {meal.recipe_id && !eaten && !cooked && (
        <div class="scaling">
          <button aria-label="Fewer servings" disabled={busy || meal.servings <= 0.5} onClick={() => setUndo('Fewer servings', { servings: meal.servings - 0.5 })}>−</button>
          <output>{meal.servings} {meal.servings === 1 ? 'serving' : 'servings'}</output>
          <button aria-label="More servings" disabled={busy} onClick={() => setUndo('More servings', { servings: meal.servings + 0.5 })}>+</button>
        </div>
      )}
      {!cooked && start}
      {meal.own_steps && !eaten && (
        <p class="quiet">{meal.own_steps === 'unfit' ? `The steps made for this meal no longer fit its foods${meal.recipe_id ? ', so those of the recipe count' : ''}.` : meal.recipe_id ? 'Steps changed for this meal.' : 'This meal has its own steps.'}{' '}
          <button class="link" disabled={busy} onClick={() => setUndo('Own steps removed', { steps: null })}>{meal.own_steps === 'unfit' ? 'Forget them' : meal.recipe_id ? "Use the recipe's steps" : 'Remove them'}</button></p>
      )}
      {meal.note && note}
      <MealConfirm meal={meal} reload={[`meals/${meal.id}`, week]} later={cooked ? later : undefined} />
      {eaten && <PutRest id={meal.id} rest={rest} set={setRest} reload={[`meals/${meal.id}`, week]} />}
      {cooked && start}
      {own.map((a) => <PotChoice key={a.component_id} along={a} own={a.own} choice={choices[a.component_id]} set={(c) => choose({ ...choices, [a.component_id]: c })} />)}
      <AlongCard meal={{ ...meal, along: meal.along?.filter((a) => !own.some((x) => x.component_id === a.component_id)) }} busy={busy} set={(also_cook) => set({ also_cook })} />
      {!eaten && lost.length > 0 && (
        <p class="bad" role="alert">You changed the amount of {lost.map((c) => `"${c.key}"`).join(', ')}, but the recipe no longer has it.{' '}
          <button class="link" onClick={() => set({ changes: meal.changes.filter((c) => !lost.includes(c)) })}>Forget it</button></p>
      )}
      {eaten && groups.length > 0 && <h2>What you ate</h2>}
      {groups.map((g) => (
        <section class="card items" key={g}>
          {g && <h2>{g}</h2>}
          {recipe.items.filter((i) => i.group === g).map((i) => <Row key={i.key} meal={meal} item={i} busy={busy} save={setAmount} />)}
          {g === groups.at(-1) && add}
        </section>
      ))}
      <LateFood late={meal.late} />
      {!meal.eaten && <Fixes meal={meal.id} reload={[`meals/${meal.id}`, week]} />}
      {unknown.length > 0 && <p class="quiet">Not in your pantry list, so Nourish can't tell whether you have it: {unknown.join(', ')}.</p>}
      {!groups.length && !adding && <section class="card items">{add}</section>}
      {adding && <AddFood meal={meal} save={(item) => (eaten ? setFoods([...recipe.items, { ...item, key: `added_${item.key}` }]) : set({ items: [...meal.items, item] }))} close={() => setAdding(false)} />}
      {(meal.estimate || (!meal.recipe_id && !meal.items.length)) && <Estimate meal={meal} save={(estimate) => set({ estimate })} />}
      <MacroCard perServing={meal.macros} title={meal.estimate ? 'This meal (contains an estimate)' : 'This meal'} />
      <div class="adds">
        <MealTimeCard meal={meal} reload={[`meals/${meal.id}`, week]} />
        {!meal.note && note}
      </div>
      <section class="card">
        <label class="field">Day<input type="date" value={taken?.date ?? meal.date} onChange={(e) => e.currentTarget.value && move(e.currentTarget.value)} /></label>
        {taken && (
          <div class="ask">
            <p><b>{longDate(taken.date)} already has {withArticle(taken.other.role)}:</b> {taken.other.recipe.title}</p>
            <div class="confirm">
              <button disabled={busy} onClick={swapWith}>Swap the two</button>
              <button disabled={busy} onClick={() => moveTo(taken.date)}>Have both</button>
              <button class="link" onClick={() => setTaken(undefined)}>Cancel</button>
            </div>
          </div>
        )}
        <div class="row">
          {sure ? <><span>Remove this meal?</span><button class="danger" onClick={remove}>Remove</button><button class="link" onClick={() => setSure(false)}>Keep</button></>
            : <button class="danger" onClick={() => setSure(true)}>Remove from the plan</button>}
        </div>
      </section>
    </>
  );
}

function Row({ meal, item, busy, save }: { meal: MealView; item: Item; busy: boolean; save: (key: string, amount: number | null) => Promise<boolean> }) {
  const name = meal.recipe.names[item.key];
  const original = meal.from_recipe[item.key];
  const out = item.amount === 0;
  const { data: claude } = useData<TalkData>('talk');
  const missing = out ? [] : missingText(meal.lacks?.[item.key], name);
  const toBuy = out ? [] : toBuyText(meal.lacks?.[item.key], name!, onDay);
  return (
    <div class={`item ${out ? 'out' : ''}`}>
      <div class="name">
        {out ? <s>{name}</s> : item.component_id ? <Link to={`/r/${item.component_id}`}>{name}</Link> : name}
        {!out && madeFrom(meal.recipe, item) && <small class="note">{madeFrom(meal.recipe, item)}</small>}
        {item.note && <small class="note">{item.note}</small>}
        {original !== undefined && <small class="note">Recipe: {formatFood(original, item.unit, !!item.component_id)}</small>}
        {toBuy.length > 0 && <small class="note">{toBuy.join(' · ')}</small>}
        {missing.length > 0 && (
          <small class="note"><span class="bad">{missing.join(' · ')}</span>{claude?.ready && <>{' '}
            <button class="link" onClick={() => openTalk(`I don't have enough for ${name} (${missing.join(', ')}). What could I use instead?`)}>Use something else</button></>}</small>
        )}
        <BoxRest meal={meal} item={item} busy={busy} save={save} />
      </div>
      <MealAmount meal={meal} item={item} save={save} />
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
  /** How the component is measured: dry or raw grams, or portions. */
  const [by, setBy] = useState<ReturnType<typeof measure>>(null);
  const dish = by?.unit === 'pc';
  const [cooked, setCooked] = useState(false);
  const { data: kitchen } = useData<KitchenView>('kitchen');
  const inBox = (f: Food) => f.component && !!kitchen?.foods.find((x) => x.component_id === f.id)?.cooked_left;
  const pick = async (f: Food) => {
    setFood(f);
    setUnit(f.units[0]!);
    setCooked(inBox(f));
    setBy(null);
    if (!f.component) return;
    const recipe = await load<RecipeView>(`recipes/${f.id}`).catch(() => null);
    const now = recipe && measure(recipe);
    setBy(now);
    if (now?.unit === 'pc') {
      setCooked(false);
      setUnit('pc');
      setAmount('1');
    }
  };
  const submit = async (e: Event) => {
    e.preventDefault();
    const n = parseNumber(amount);
    if (!food || !n) return setMessage('Give an amount.');
    if (food.component && !by) return setMessage('No connection to Nourish');
    let key = food.id.replace(/\W/g, '_');
    while ([...meal.items, ...meal.recipe.items].some((i) => plainKey(i.key) === key)) key += '_2';
    const state = food.component ? (cooked ? 'cooked' : by!.state) : ingredients!.find((i) => i.id === food.id)!.values_state;
    if (await save({ key, ingredient_id: food.component ? null : food.id, component_id: food.component ? food.id : null, amount: n, unit, state, note: '' })) close();
  };
  return (
    <section class="card">
      <h2>Add an ingredient</h2>
      {food ? (
        <form onSubmit={submit}>
          <p><b>{food.name}</b>{food.component && by && !dish && !inBox(food) && <span class="quiet"> · {by.state} weight</span>} <button type="button" class="link" onClick={() => setFood(undefined)}>Other</button></p>
          {inBox(food) && by && !dish && <div class="choice" role="group" aria-label="Weighed"><button type="button" aria-pressed={cooked} onClick={() => setCooked(true)}>Cooked weight</button><button type="button" aria-pressed={!cooked} onClick={() => setCooked(false)}>{by.state === 'dry' ? 'Dry' : 'Raw'} weight</button></div>}
          <div class="row">
            <input class="number" inputMode="decimal" aria-label="Amount" autoFocus value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
            {dish ? 'portions' : <select aria-label="Unit" value={unit} onChange={(e) => setUnit(e.currentTarget.value as Unit)}>{food.units.map((u) => <option key={u}>{u}</option>)}</select>}
            <button class="primary">Add</button><button type="button" class="link" onClick={close}>Cancel</button>
          </div>
          {message && <p class="bad">{message}</p>}
        </form>
      ) : (
        <>
          <input class="search" type="search" placeholder="Search" aria-label="Search ingredients" autoFocus value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
          {found.length > 0 && <ul class="rows pick">{found.map((f) => <li key={f.id}><button onClick={() => pick(f)}>{f.name}{f.component && <small class="quiet"> component</small>}</button></li>)}</ul>}
          {q && !found.length && <p class="quiet">Nothing found. You can add it with its values in a chat with Claude.</p>}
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
        <div class="text">{e && ESTIMATED.some((n) => e[n] !== null) ? ESTIMATED.map((n) => `${NUTRIENT[n][0]} ${e[n] ?? '?'} ${NUTRIENT[n][1]}`).join(' · ') : <span class="quiet">For food without a recipe or label. Type it in.</span>}</div>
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

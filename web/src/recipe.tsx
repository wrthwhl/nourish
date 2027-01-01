import { useEffect, useRef, useState } from 'preact/hooks';
import type { RecipeView } from '../../server/db.ts';
import type { MealView } from '../../server/plan.ts';
import { formatAmount, formatFood, scale, splitText, unscale } from '../../shared/amounts.ts';
import { drawingOf } from '../../shared/drawing.ts';
import { isDish } from '../../shared/macros.ts';
import { shareText, type Fresh, type Pan } from '../../shared/fresh.ts';
import { isEnough, type Along, type PotFor } from '../../shared/prep.ts';
import type { Component, Item, Phase } from '../../shared/schema.ts';
import { sorted } from '../../shared/steps.ts';
import { Cook } from './cook.tsx';
import { ApiError, load, parseNumber, save, useData, useDraft, useLocal } from './data.ts';
import { Drawing } from './drawing.tsx';
import { MacroCard } from './macros.tsx';
import { Link, go, goUp } from './nav.tsx';
import { clock } from './timers.tsx';
import { WeighCard } from './weigh.tsx';

export const PHASE: Record<Phase, string> = { batch: 'Batch', store: 'Store', reheat: 'Reheat', cook_now: 'Cook now', finish: 'Finish' };
const STATE = { dry: 'dry', raw: 'raw', cooked: 'cooked', as_sold: '' };

/** Where you are in this recipe. Kept on this phone only. used: item key -> steps where it was used (-1: ticked by hand). */
export type Progress = { servings: number; step: number; finishOnly: boolean; used: Record<string, number[]>; /** A planned meal: cooked to the end, and not answered yet whether it was eaten. */ cooked?: boolean; /** Cooked food made in the steps of this meal, as it was when cooking began: once it is weighed the app knows a box, but the steps must stay. */ fresh?: Fresh[]; along?: Along[]; /** Which later meals a pot is for, by component. */ potFor?: Record<string, PotFor>; /** The batch of each pot that was weighed, by the key of its food. */ pots?: Record<string, string>; /** Pots made bigger or smaller, by the key of their food. */ sizes?: Record<string, number>; /** Cooked for later meals and not weighed: asked once the meal is ticked. */ rest?: Rest[]; /** More in the pan than this meal eats, by the key of the food. */ pan?: Record<string, Pan> };
/** `g` as the food is measured: dry or raw grams, or portions. */
export type Rest = { key: string; /** Empty for a food that is cooked as it is: then `food`. */ component_id: string; food?: { id: string; state: 'raw' | 'dry' }; title: string; g: number; basis: string; dish: boolean; days: number | null; freezer?: boolean; for: string[] };

/** A function gets the progress at that moment, for what comes after saving. */
export type Update = (p: Partial<Progress> | ((now: Progress) => Partial<Progress>)) => void;

export function RecipePage({ id, cooking }: { id: string; cooking: boolean }) {
  const { data: recipe, error } = useData<RecipeView>(`recipes/${id}`);
  const [progress, setProgress] = useLocal<Progress>(`recipe.${id}`, { servings: 0, step: 0, finishOnly: false, used: {} });
  const [tab, setTab] = useDraft<'items' | 'steps'>(`${id}/tab`, 'items');
  if (!recipe) return <><BackButton /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;

  const servings = progress.servings || recipe.base_servings;
  const update: Update = (p) => setProgress((now) => ({ ...now, ...(typeof p === 'function' ? p(now) : p) }));
  // A component is scaled by its main ingredient, also while cooking it. A dish by its portions.
  const main = isDish(recipe) ? undefined : recipe.component?.main_item;
  if (cooking) return <Cook recipe={{ ...recipe, steps: sorted(recipe.steps).steps }} home={`/r/${id}`} servings={servings} progress={progress} update={update}
    amount={main ? (i, used) => (i.key !== main ? <b>{itemAmount(recipe, i, servings)}</b> : <label class="scale"><NumberInput label={`Amount of ${recipe.names[i.key]}`} value={+scale(i.amount, recipe.base_servings, servings).toFixed(1)}
      onSave={(g) => { update({ servings: (g * recipe.base_servings) / i.amount }); used(); }} /> {i.unit}</label>) : undefined} />;

  return (
    <>
      <BackButton />
      <div class="titled"><h1 class="glide" style={{ viewTransitionName: `title-${id}` }}>{recipe.title}</h1><Drawing foods={drawingOf(recipe)} box={!!recipe.component} large /></div>
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      <Scaling recipe={recipe} servings={servings} onChange={(s) => update({ servings: s })} />
      <div class="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'items'} onClick={() => setTab('items')}>Ingredients</button>
        <button role="tab" aria-selected={tab === 'steps'} onClick={() => setTab('steps')}>Steps</button>
        <button class="cook" disabled={!recipe.steps.length} onClick={() => go(`/r/${id}/cook`)}>Cook ▸</button>
      </div>
      {tab === 'items' ? (
        <>
          <Items recipe={recipe} servings={servings} progress={progress} update={update} />
          {recipe.component && <Storage component={recipe.component} />}
          {recipe.component && <WeighCard recipe={recipe} servings={servings} />}
          <RecipeMacros recipe={recipe} servings={servings} />
          <EditableText label="Concept" recipe={recipe} value={recipe.concept} change={(concept) => ({ concept })} />
          <EditableText label="Recipe notes" recipe={recipe} value={recipe.notes} change={(notes) => ({ notes })} />
          {recipe.used_in.length > 0 && (
            <section class="card"><h2>Used in</h2>{recipe.used_in.map((u) => <p key={u.id}><Link to={`/r/${u.id}`}>{u.title}</Link></p>)}</section>
          )}
        </>
      ) : (
        <ol class="steps">
          {recipe.steps.map((s, i) => (
            <li key={i} class="card">
              <p class="step-head"><span class={`phase ${s.phase}`}>{PHASE[s.phase]}</span> <b>{i + 1}. {s.title}</b>{s.timer_s && <span class="quiet"> · {clock(s.timer_s)}</span>}</p>
              <EditableText recipe={recipe} name={`step${i}`} value={s.text} required
                show={<StepText text={s.text} recipe={recipe} servings={servings} />}
                change={(text) => ({ steps: recipe.steps.map((x, j) => (j === i ? { ...x, text } : x)) })} />
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function RecipeMacros({ recipe, servings }: { recipe: RecipeView; servings: number }) {
  const per = recipe.macros_per_serving;
  const main = recipe.component && !isDish(recipe) && recipe.items.find((i) => i.key === recipe.component!.main_item);
  if (main) return <MacroCard perServing={per} title={`Per 100 g ${recipe.component!.basis}`} factor={(recipe.base_servings * 100) / main.amount} />;
  return <MacroCard perServing={per} title={recipe.component ? 'Per portion' : 'Per serving'} note={servings === 1 ? undefined : `${+servings.toFixed(2)} ${recipe.component ? 'portions' : 'servings'}: ${Math.round(per.totals.kcal * servings)} kcal`} />;
}

const BackButton = () => <button class="back" onClick={() => goUp('/recipes')}>‹ Back</button>;

/** Servings for a dish; the weight you have for a component ("I have a 300 g pack"). */
function Scaling({ recipe, servings, onChange }: { recipe: RecipeView; servings: number; onChange: (s: number) => void }) {
  const main = recipe.component && recipe.items.find((i) => i.key === recipe.component!.main_item);
  const reset = servings !== recipe.base_servings && <button class="link" onClick={() => onChange(0)}>Reset</button>;
  const dish = isDish(recipe);
  if (recipe.component && main && !dish) {
    return (
      <div class="scaling">
        <label>Making <NumberInput value={+scale(main.amount, recipe.base_servings, servings).toFixed(1)}
          onSave={(g) => g && onChange((g * recipe.base_servings) / main.amount)} /> g {recipe.component.basis}</label>
        {reset}
      </div>
    );
  }
  return (
    <div class="scaling">
      <button aria-label="Fewer servings" disabled={servings <= 1} onClick={() => onChange(Math.max(1, Math.ceil(servings) - 1))}>−</button>
      <output>{+servings.toFixed(2)} {dish ? 'portion' : 'serving'}{servings === 1 ? '' : 's'}</output>
      <button aria-label="More servings" onClick={() => onChange(Math.floor(servings) + 1)}>+</button>
      {reset}
    </div>
  );
}

export function NumberInput({ value, onSave, label }: { value: number; onSave: (n: number) => void; label?: string }) {
  const [draft, setDraft] = useState<string>();
  const done = () => {
    const n = parseNumber(draft ?? '');
    if (n) onSave(n);
    setDraft(undefined);
  };
  return <input class="number" inputMode="decimal" aria-label={label} value={draft ?? String(value)} onFocus={(e) => e.currentTarget.select()}
    onInput={(e) => setDraft(e.currentTarget.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />;
}

/** Steps that mention an item. */
export const stepsUsing = (recipe: Cookable, key: string) =>
  recipe.steps.flatMap((s, i) => (splitText(s.text).some((p) => typeof p !== 'string' && p.key === key) ? [i] : []));

/** A recipe, or a planned meal, which also knows what comes from a weighed box. */
export type Cookable = Omit<RecipeView, 'macros_per_serving' | 'used_in'> & Pick<MealView['recipe'], 'cooked'> & { /** Food cooked in these steps: how much of the pot this meal eats. */ share?: Record<string, number> };
/** "half": the plate of something cooked in these steps, as long as nobody weighed it. */
export const shareOf = (recipe: Cookable, key: string) => (recipe.share?.[key] === undefined || recipe.cooked?.[key] ? null : shareText(recipe.share[key]!));
const cookedPart = (recipe: Cookable, item: Item) => {
  const part = recipe.cooked?.[item.key];
  if (!part || item.state === 'cooked') return null;
  const rest = item.amount - part.basis_g;
  return { ...part, rest: isEnough(rest, item.amount) ? 0 : rest };
};
/** The box holds a little less than planned. */
export const allThatIsLeft = (recipe: Cookable, item: Item) => {
  const part = recipe.cooked?.[item.key];
  if (!part) return '';
  const planned = item.state === 'cooked' ? item.amount : (item.amount * part.cooked_g) / part.basis_g;
  return planned - part.cooked_g > 1 && isEnough(planned - part.cooked_g, planned) ? `all that is left, ${formatAmount(planned, 'g')} planned` : '';
};
/** What a cooked amount was made from. */
export const madeFrom = (recipe: Cookable, item: Item, basis?: string) => {
  const part = recipe.cooked?.[item.key];
  // Of a dish the amount already says how many portions.
  if (item.component_id && item.unit === 'pc') return allThatIsLeft(recipe, item) || null;
  return part ? [`${formatAmount(part.basis_g, 'g')} ${item.state === 'cooked' ? basis ?? 'before cooking' : STATE[item.state]}`, allThatIsLeft(recipe, item)].filter(Boolean).join(' · ') : null;
};

/** What to put on the scale: cooked grams from a box. A component is otherwise in dry or raw weight while you hold it cooked, so its amount always says which. */
export const itemAmount = (recipe: Cookable, item: Item, servings: number) => {
  const part = cookedPart(recipe, item);
  const amount = formatFood(scale(item.amount, recipe.base_servings, servings), item.unit, !!item.component_id);
  if (item.component_id && item.unit === 'pc') return `${amount}${part ? ` (${formatAmount(part.cooked_g, 'g')}${part.rest ? `, ${formatFood(part.rest, 'pc', true)} to cook` : ''})` : ''}`;
  if (part) return `${formatAmount(part.cooked_g, 'g')} cooked${part.rest ? ` + ${formatAmount(part.rest, 'g')} ${STATE[item.state]} to cook` : ''}`;
  return amount + (item.component_id && STATE[item.state] ? ` (${STATE[item.state]})` : '');
};

/** "Salmon fillets" instead of the whole product name, where only the food matters. */
export const shortName = (recipe: Cookable, item: Item) => recipe.names[item.key]!.replace(/\s*\(.*\)/, '').split(',')[0]!;
/** "119 g cooked lentils", not "119 g cooked Cooked lentils". */
export const namedAmount = (recipe: Cookable, item: Item, servings: number) => {
  const name = shortName(recipe, item);
  const amount = itemAmount(recipe, item, servings).replace(' (cooked)', '');
  return / cooked$/.test(amount) && /^cooked /i.test(name) ? `${amount} ${name.slice(7)}` : `${amount} ${name}`;
};

function Items({ recipe, servings, progress, update }: { recipe: RecipeView; servings: number; progress: Progress; update: (p: Partial<Progress>) => void }) {
  const groups = [...new Set(recipe.items.map((i) => i.group))];
  return (
    <>
      {groups.map((g) => (
        <section class="card items" key={g}>
          {g && <h2>{g}</h2>}
          {recipe.items.filter((i) => i.group === g).map((item) => {
            const steps = stepsUsing(recipe, item.key);
            const used = progress.used[item.key] ?? [];
            const state = !used.length ? 'false' : used.includes(-1) || steps.every((s) => used.includes(s)) ? 'true' : 'mixed';
            const toggle = () => {
              const { [item.key]: _, ...rest } = progress.used;
              update({ used: state === 'true' ? rest : { ...rest, [item.key]: [-1] } });
            };
            const name = recipe.names[item.key];
            return (
              <div class={`item ${state}`} key={item.key}>
                <button class="tick" role="checkbox" aria-checked={state} aria-label={`${name} used`} onClick={toggle}>{{ true: '✓', mixed: '½', false: '' }[state]}</button>
                <div class="name">
                  {item.component_id ? <Link to={`/r/${item.component_id}`}>{name}</Link> : name}
                  {!item.component_id && STATE[item.state] && <small> {STATE[item.state]}</small>}
                  {item.note && <small class="note">{item.note}</small>}
                </div>
                <Amount recipe={recipe} item={item} servings={servings} />
              </div>
            );
          })}
        </section>
      ))}
    </>
  );
}

/** Saves a change. If the recipe changed elsewhere, shows the new version and keeps what was typed. */
function useSave(recipe: RecipeView, field: string) {
  const [message, setMessage] = useState('');
  const [base, setBase] = useDraft(`${field}/base`, recipe.version);
  return {
    message,
    begin: () => {
      setBase(recipe.version);
      setMessage('');
    },
    run: async (change: object) => {
      try {
        await save(`recipes/${recipe.id}`, change, base);
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const now = await load<RecipeView>(`recipes/${recipe.id}`).catch(() => null);
          if (now) setBase(now.version);
          setMessage('This recipe was changed elsewhere meanwhile. Check it, then save again.');
        } else setMessage((e as Error).message);
        return false;
      }
    },
  };
}

function Amount({ recipe, item, servings }: { recipe: RecipeView; item: Item; servings: number }) {
  const field = `${recipe.id}/amount/${item.key}`;
  const [draft, setDraft] = useDraft<string | undefined>(field, undefined);
  const saving = useSave(recipe, field);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== undefined;
  useEffect(() => input.current?.select(), [editing]);
  const shown = +scale(item.amount, recipe.base_servings, servings).toFixed(2);
  if (draft === undefined) {
    return <button class="amount" aria-label={`Change amount of ${recipe.names[item.key]}`} onClick={() => {
      saving.begin();
      setDraft(String(shown));
    }}>{itemAmount(recipe, item, servings)}</button>;
  }
  const submit = async (e: Event) => {
    e.preventDefault();
    const n = parseNumber(draft);
    if (n === null || n === undefined) return;
    if (n === shown) return setDraft(undefined);
    const amount = unscale(n, recipe.base_servings, servings);
    if (await saving.run({ items: recipe.items.map((i) => (i.key === item.key ? { ...i, amount } : i)) })) setDraft(undefined);
  };
  return (
    <form class="amount-form" onSubmit={submit}>
      <input class="number" inputMode="decimal" ref={input} aria-label={`Amount in ${item.unit}`} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> {item.unit}
      <button class="primary">Save</button>
      <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
      {saving.message && <p class="bad">{saving.message}</p>}
    </form>
  );
}

function EditableText({ recipe, label, name = label ?? '', value, show, required, change }: {
  recipe: RecipeView; label?: string; name?: string; value: string; show?: preact.ComponentChildren; required?: boolean; change: (text: string) => object;
}) {
  const field = `${recipe.id}/text/${name}`;
  const [draft, setDraft] = useDraft<string | undefined>(field, undefined);
  const saving = useSave(recipe, field);
  const edit = () => {
    saving.begin();
    setDraft(value);
  };
  const body = draft === undefined ? (
    <div class="editable">
      <div class="text">{show ?? (value || <span class="quiet">Nothing yet</span>)}</div>
      <button class="link" aria-label={`Edit ${label ?? 'step'}`} onClick={edit}>Edit</button>
    </div>
  ) : (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (required && !draft.trim()) return;
      if (draft === value || (await saving.run(change(draft)))) setDraft(undefined);
    }}>
      <textarea aria-label={label ?? 'Step text'} rows={Math.max(4, Math.ceil(draft.length / 38))} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
      {!label && <p class="quiet">{recipe.items.map((i) => `{${i.key}} ${recipe.names[i.key]}`).join(' · ')}</p>}
      {saving.message && <p class="bad">{saving.message}</p>}
      <button class="primary">Save</button> <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
    </form>
  );
  return label ? <section class="card"><h2>{label}</h2>{body}</section> : body;
}

/** Items cooked for this meal and for later ones in the same pot: what goes in altogether. `part`: also say how much of it is for this meal. */
export type Whole = Record<string, { amount: number; about: boolean; part: boolean }>;
export const wholeAmount = (item: Item, w: Whole[string]) => `${w.about ? '~' : ''}${formatAmount(w.amount, item.unit)}`;

/** `tap`: an amount that can be changed stands in its place in the text. */
export function StepText({ text, recipe, servings, whole = {}, tap }: { text: string; recipe: Cookable; servings: number; whole?: Whole; tap?: (i: Item) => preact.ComponentChildren }) {
  return (
    <>
      {splitText(text).map((p) => {
        if (typeof p === 'string') return p;
        const item = recipe.items.find((i) => i.key === p.key);
        if (!item) return `{${p.key}}`;
        if (item.amount === 0) return <><s>{recipe.names[p.key]}</s> (left out)</>;
        const name = recipe.names[p.key]!;
        const share = shareOf(recipe, p.key);
        if (share) return <><b>{share}</b> of {p.amountOnly ? 'it' : <>the <b>{name.replace(/^./, (c) => c.toLowerCase())}</b></>}</>;
        const all = whole[p.key];
        if (all) return <><b>{wholeAmount(item, all)}{!p.amountOnly && ` ${name}`}</b>{!p.amountOnly && `${all.part ? ` (${itemAmount(recipe, item, servings)} of it for this meal)` : ''}`}</>;
        const button = tap?.(item);
        if (button) return <>{button}{!p.amountOnly && <> <b>{/cooked$/.test(itemAmount(recipe, item, servings)) ? name.replace(/^cooked /i, '') : name}</b></>}</>;
        // "119 g Cooked lentils", not "119 g cooked Cooked lentils"
        const amount = itemAmount(recipe, item, servings);
        return <><b>{!p.amountOnly && /^cooked/i.test(name) ? amount.replace(/ cooked$/, '') : amount}{!p.amountOnly && ` ${name}`}</b></>;
      })}
    </>
  );
}

export function Storage({ component, title = 'Storage' }: { component: Component; title?: string }) {
  return (
    <section class="card storage">
      <h2>{title}</h2>
      <p>{component.fridge_days ? <>Fridge <b>{component.fridge_days} days</b></> : 'Fridge days unknown'} · Freezer <b>{component.freezer ? 'yes' : 'no'}</b></p>
      {component.thaw && <p><span class="quiet">Thaw:</span> {component.thaw}</p>}
      {component.reheat && <p><span class="quiet">Reheat:</span> {component.reheat}</p>}
    </section>
  );
}

// The amounts of one planned meal: changed the same way on its page and while cooking. They never change the recipe.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { MealView } from '../../server/plan.ts';
import { formatAmount } from '../../shared/amounts.ts';
import { isAdded } from '../../shared/plan.ts';
import { isEnough } from '../../shared/prep.ts';
import type { Item, MealData, PlanChangeInput } from '../../shared/schema.ts';
import { parseNumber, useDraft } from './data.ts';
import { weekPath } from './nav.tsx';
import { amountText, useChange } from './plan.tsx';
import { itemAmount } from './recipe.tsx';

export const plainKey = (key: string) => key.replace(/^added_/, '');

export function useMealEdit(meal: MealView) {
  const { message, busy, change, changeUndo } = useChange(`meals/${meal.id}`, weekPath(meal.date));
  const { recipe } = meal;
  const set = (d: Partial<MealData>) => change({ kind: 'meal', id: meal.id, base_version: meal.version, data: d });
  const named = (key: string) => recipe.names[key] ?? key;
  /** What a new amount did, for Undo. */
  const did = (key: string, amount: number | null) => (amount === 0 ? `${isAdded(key) ? 'Removed' : 'Left out'}: ${named(key)}` : `Changed: ${named(key)}`);
  const setUndo = (text: string, d: Partial<MealData>) => changeUndo(text, { kind: 'meal', id: meal.id, base_version: meal.version, data: d });
  // Once eaten, amounts are what was eaten. The plan stays as it was.
  const eaten = meal.eaten?.status === 'eaten' ? meal.eaten : null;
  const setFoods = (items: (Omit<Item, 'group' | 'note'> & Partial<Item>)[], text?: string) => (text ? (c: PlanChangeInput) => changeUndo(text, c) : change)({ kind: 'eaten', id: meal.id, base_version: eaten!.version, data: { foods: items.map(({ group, note, ...f }) => f) } });
  /** null goes back to the amount in the recipe. */
  const setAmount = (key: string, amount: number | null) => {
    if (eaten) return setFoods(recipe.items.flatMap((i) => (i.key !== key ? [i] : isAdded(key) && !amount ? [] : [{ ...i, amount: amount ?? meal.from_recipe[key]! }])), did(key, amount));
    if (isAdded(key)) return setUndo(did(key, amount ?? 0), { items: meal.items.flatMap((i) => (i.key !== plainKey(key) ? [i] : amount ? [{ ...i, amount }] : [])) });
    const others = meal.changes.filter((c) => c.key !== key);
    return setUndo(did(key, amount), { changes: amount === null ? others : [...others, { key, amount }] });
  };
  return { message, busy, set, setUndo, setFoods, setAmount, eaten };
}

type Save = (key: string, amount: number | null) => Promise<boolean>;

/** Shows the amount. A tap opens it for typing. `used`: an amount was typed and saved, so the food is in the pan. */
export function MealAmount({ meal, item, pan, save, used }: { meal: MealView; item: Item; /** More than that is in the pan. */ pan?: number; save: Save; used?: () => void }) {
  const [draft, setDraft] = useDraft<string | undefined>(`meal/${meal.id}/${item.key}`, undefined);
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== undefined;
  useEffect(() => input.current?.select(), [editing]);
  const original = meal.from_recipe[item.key];
  const out = item.amount === 0;
  // Typed as it is on the scale: cooked grams, if all of it comes from a weighed box.
  const part = meal.recipe.cooked?.[item.key];
  const dish = !!item.component_id && item.unit === 'pc';
  const unit = dish ? 'portions' : item.unit;
  const factor = part && !dish && item.state !== 'cooked' && isEnough(item.amount - part.basis_g, item.amount) ? part.cooked_g / part.basis_g : 1;
  const done = async (amount: number | null) => {
    if (!(await save(item.key, amount))) return false;
    setDraft(undefined);
    return true;
  };
  if (draft === undefined) return <button class="amount" aria-label={`Change amount of ${meal.recipe.names[item.key]}`} onClick={() => setDraft(String(+(pan ?? (out ? original ?? 0 : item.amount * factor)).toFixed(factor === 1 ? 2 : 0)))}>{pan !== undefined ? formatAmount(pan, item.unit) : out ? 'left out' : part ? itemAmount(meal.recipe, item, meal.servings) : amountText(meal, item.key)}</button>;
  return (
    <form class="amount-form" onSubmit={(e) => {
      e.preventDefault();
      const n = parseNumber(draft);
      if (n !== null && n !== undefined) void done(factor !== 1 && n === +(item.amount * factor).toFixed(0) ? item.amount : +(n / factor).toFixed(2)).then((ok) => ok && n > 0 && used?.());
    }}>
      <input class="number" inputMode="decimal" ref={input} aria-label={`Amount in ${unit}${factor === 1 ? '' : ' cooked'}`} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> {unit}{factor === 1 ? '' : ' cooked'}
      <button class="primary">Save</button>
      {!out && <button type="button" class="link" onClick={() => done(0)}>{isAdded(item.key) ? 'Remove' : 'Leave out'}</button>}
      {original !== undefined && <button type="button" class="link" onClick={() => done(null)}>As in recipe</button>}
      <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
    </form>
  );
}

/** How much goes into a pot that is for later meals too. Grams of its main ingredient, the rest follows. */
export function PotAmount({ name, text, amount, used, save }: { name: string; text: string; amount: number; used: () => void; save: (g: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), [draft === undefined]);
  if (draft === undefined) return <button class="amount" aria-label={`Change amount of ${name}`} onClick={() => setDraft(String(+amount.toFixed(1)))}>{text}</button>;
  return (
    <form class="amount-form" onSubmit={(e) => {
      e.preventDefault();
      const n = parseNumber(draft);
      if (!n) return;
      save(n);
      used();
      setDraft(undefined);
    }}>
      <input class="number" inputMode="decimal" ref={input} aria-label="Amount in g, for the whole pot" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> g
      <button class="primary">Save</button>
      <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
    </form>
  );
}

/** So little stays in the box that it is probably just inaccuracy. Asked, never assumed. */
export function BoxRest({ meal, item, busy, save, used }: { meal: MealView; item: Item; busy: boolean; save: Save; used?: () => void }) {
  const r = meal.recipe.rest?.[item.key];
  if (!r) return null;
  const all = +(item.amount + (item.state === 'cooked' ? r.cooked_g ?? 0 : r.basis_g)).toFixed(4);
  return <small class="note rest">Only {formatAmount(r.cooked_g ?? r.basis_g, 'g')} would stay in the {item.component_id ? 'box' : 'pack'}. <button class="link" disabled={busy} onClick={() => void save(item.key, all).then((ok) => ok && used?.())}>{meal.eaten ? 'Box is empty' : 'Take all of it'}</button></small>;
}

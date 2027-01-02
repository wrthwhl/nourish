// "Ate something": food that was not planned, saved as a meal that is already eaten.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { IngredientView } from '../../server/db.ts';
import type { KitchenView, OftenFood } from '../../server/plan.ts';
import { formatAmount, formatPortions } from '../../shared/amounts.ts';
import { today } from '../../shared/plan.ts';
import { clockNow } from '../../shared/today.ts';
import type { Nutrient, Unit } from '../../shared/schema.ts';
import { forget, parseNumber, useData, useDraft } from './data.ts';
import { NUTRIENT } from './macros.tsx';
import { weekPath, swap } from './nav.tsx';
import { Back, newId, shortDate, useChange } from './plan.tsx';
import { typeHere } from './typing.ts';
import { later } from './waiting.ts';

type Chosen = { ingredient_id?: string; component_id?: string; name: string; fresh?: boolean; text: string; unit: Unit; units: Unit[] };

const unitsOf = (i?: IngredientView): Unit[] => [...(i?.g_per_pc ? ['pc' as const] : []), 'g', ...(i?.g_per_tsp ? ['ml' as const, 'tsp' as const, 'tbsp' as const] : [])];
const ESTIMATED: Nutrient[] = ['kcal', 'protein_g', 'fat_g', 'carbs_g'];

export function AtePage({ date }: { date: string }) {
  const { data: ingredients } = useData<IngredientView[]>('ingredients');
  const { data: often } = useData<OftenFood[]>('often');
  const { data: kitchen } = useData<KitchenView>('kitchen');
  const { message, sending: busy, run } = useChange(weekPath(date));
  const [id] = useDraft(`ate/${date}/id`, newId());
  const [list, setList] = useDraft<Chosen[]>(`ate/${date}`, []);
  const [time, setTime] = useDraft(`ate/${date}/time`, '');
  const [role, setRole] = useDraft(`ate/${date}/role`, 'Snack');
  const [guess, setGuess] = useDraft<Record<string, string> | null>(`ate/${date}/guess`, null);
  const [search, setSearch] = useState('');
  const [wrong, setWrong] = useState('');
  // The next thing to type is the amount.
  const [focus, setFocus] = useState<number>();
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (focus !== undefined) form.current?.querySelectorAll<HTMLInputElement>('.ate .number')[focus]?.focus();
    setFocus(undefined);
  }, [focus]);
  const q = search.trim().toLowerCase();
  const isToday = date === today();

  const boxes = (kitchen?.foods ?? []).filter((f) => f.component_id && f.cooked_left);
  const found = q ? [
    ...boxes.filter((f) => f.name.toLowerCase().includes(q)).map((f) => ({ key: f.key, name: f.name, hint: `${f.component?.dish ? `${formatPortions(f.left!.amount)}, ` : ''}${formatAmount(f.cooked_left!, 'g')} cooked`,
      // Of a dish one portion, in grams as on the scale.
      food: { component_id: f.component_id!, name: f.name, text: f.component?.dish ? String(Math.round(f.cooked_left! / Math.max(1, f.left!.amount))) : '', unit: 'g', units: ['g'] } as Chosen })),
    ...(ingredients ?? []).filter((i) => i.name.toLowerCase().includes(q)).map((i) => ({ key: i.id, name: i.name, hint: '', food: chosen(i) })),
  ].slice(0, 8) : [];
  function chosen(i: IngredientView): Chosen {
    const last = often?.find((o) => o.ingredient_id === i.id);
    const units = unitsOf(i);
    return { ingredient_id: i.id, name: i.name, text: last ? String(last.amount) : '', unit: last?.unit ?? units[0]!, units: last && !units.includes(last.unit) ? [last.unit, ...units] : units };
  }
  const add = (f: Chosen) => {
    setList([...list, f]);
    if (!f.text) setFocus(list.length);
    setSearch('');
    setWrong('');
  };
  const edit = (at: number, d: Partial<Chosen>) => setList(list.map((f, i) => (i === at ? { ...f, ...d } : f)));

  const save = async (e: Event) => {
    e.preventDefault();
    const about = { id, date, role: role.trim() || 'Snack', ...(time && { time }) };
    let body: object;
    if (guess) {
      const numbers = ESTIMATED.map((n) => [n, parseNumber(guess[n] ?? '')] as const);
      const bad = numbers.find(([, v]) => v === undefined);
      if (!guess.title?.trim()) return setWrong('Give it a name.');
      if (bad) return setWrong(`"${guess[bad[0]]}" is not a number.`);
      body = { ...about, title: guess.title, estimate: Object.fromEntries(numbers) };
    } else {
      const foods = list.map(({ ingredient_id, component_id, name, text, unit }) => ({ ...(ingredient_id ? { ingredient_id } : component_id ? { component_id } : { name }), amount: parseNumber(text), unit }));
      const empty = foods.findIndex((f) => !f.amount);
      if (empty >= 0) {
        setFocus(empty);
        return setWrong(`How much ${list[empty]!.name}?`);
      }
      body = { ...about, foods };
    }
    setWrong('');
    const title = guess?.title?.trim() || list.map((f) => `${f.text} ${f.unit} ${f.name}`).join(', ');
    // Kept for later, "just now" has to become a time.
    const kept = { ...body, ...(!time && date === today() && { time: clockNow() }) };
    if (!(await run('logged', body, () => later({ kind: 'logged', id, title, date, at: new Date().toISOString(), body: kept })))) return;
    for (const p of ['kitchen', 'often', 'ingredients']) forget(p);
    swap(`/day/${date}`, 'back');
  };

  const when = (
    <section class="card">
      <label class="field">When<input type="time" value={time} onInput={(e) => setTime(e.currentTarget.value)} /></label>
      {!time && <p class="quiet">{isToday ? 'Empty means just now.' : 'Empty means at the usual time.'}</p>}
      <label class="field wide">Call it<input value={role} onInput={(e) => setRole(e.currentTarget.value)} /></label>
    </section>
  );

  return (
    <form onSubmit={save} ref={form}>
      <Back to={`/day/${date}`} />
      <h1>What did you eat?</h1>
      <p class="quiet">{isToday ? 'Today' : shortDate(date)}. {guess ? 'It counts as eaten. Nothing comes off your pantry.' : 'It counts as eaten and comes off your pantry.'}</p>
      {guess ? (
        <>
          <section class="card">
            <h2>Estimate</h2>
            <label class="field wide">What was it?<input ref={typeHere} value={guess.title ?? ''} onInput={(e) => setGuess({ ...guess, title: e.currentTarget.value })} /></label>
            {ESTIMATED.map((n) => <label class="field" key={n}>{NUTRIENT[n][0]}<span><input class="number" inputMode="decimal" placeholder="?" value={guess[n] ?? ''} onInput={(e) => setGuess({ ...guess, [n]: e.currentTarget.value })} /> {NUTRIENT[n][1]}</span></label>)}
            <p class="quiet">For all of it. Leave empty what you don't know.</p>
            <button type="button" class="link" onClick={() => setGuess(null)}>Choose foods instead</button>
          </section>
          {when}
        </>
      ) : (
        <>
          {list.length > 0 && (
            <section class="card">
              {list.map((f, i) => (
                <div class="item ate" key={i}>
                  <span class="name">{f.name}{f.component_id && <small class="note">cooked weight</small>}{f.fresh && <small class="note">New, without values, so it is not counted yet.</small>}</span>
                  <input class="number" inputMode="decimal" aria-label={`Amount of ${f.name}`} value={f.text} onFocus={(e) => e.currentTarget.select()} onInput={(e) => edit(i, { text: e.currentTarget.value })} />
                  {f.units.length > 1 ? <select aria-label={`Unit for ${f.name}`} value={f.unit} onChange={(e) => edit(i, { unit: e.currentTarget.value as Unit, text: '' })}>{f.units.map((u) => <option key={u}>{u}</option>)}</select> : <span>{f.unit}</span>}
                  <button type="button" class="link" aria-label={`Remove ${f.name}`} onClick={() => setList(list.filter((_, x) => x !== i))}>✕</button>
                </div>
              ))}
            </section>
          )}
          <input class="search" type="search" placeholder={list.length ? 'Something else?' : 'Search'} aria-label="Search food" value={search} onInput={(e) => setSearch(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (found[0]) add(found[0].food); } }} />
          {!q && !list.length && <ul class="rows pick" style={{ marginBottom: '20px' }}><li><button type="button" onClick={() => setGuess({ title: '' })}>Ate out? Estimate it <small class="quiet">a rough guess</small></button></li></ul>}
          {q ? (
            <ul class="rows pick">
              {found.map((f) => <li key={f.key}><button type="button" onClick={() => add(f.food)}>{f.name} <small class="quiet">{f.hint}</small></button></li>)}
              {!found.some((f) => f.name.toLowerCase() === q) && <li><button type="button" onClick={() => add({ name: search.trim(), fresh: true, text: '', unit: 'g', units: ['g', 'pc'] })}>“{search.trim()}” <small class="quiet">new, without values</small></button></li>}
              {!list.length && <li><button type="button" onClick={() => setGuess({ title: search.trim() })}>“{search.trim()}” <small class="quiet">only an estimate</small></button></li>}
            </ul>
          ) : (
            <>
              {list.length > 0 && when}
              {!!often?.length && <>
                <h2>Often</h2>
                <ul class="rows pick">
                  {often.filter((o) => !list.some((f) => f.ingredient_id === o.ingredient_id)).map((o) => {
                    const i = ingredients?.find((x) => x.id === o.ingredient_id);
                    return i && <li key={o.ingredient_id}><button type="button" onClick={() => add(chosen(i))}>{o.name} <small class="quiet">{formatAmount(o.amount, o.unit)}</small></button></li>;
                  })}
                </ul>
              </>}
            </>
          )}
        </>
      )}
      {(list.length > 0 || guess) && (
        <div class="save-bar">
          {(wrong || message) && <p class="bad" role="alert">{wrong || message}</p>}
          <button class="primary" style={{ width: '100%', minHeight: '54px' }} disabled={busy}>Eaten</button>
        </div>
      )}
    </form>
  );
}

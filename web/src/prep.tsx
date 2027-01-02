// A prep session: choose what to cook ahead, then cook all of it on the same pages as a meal. Where you are is kept on this phone only.
import { useState } from 'preact/hooks';
import type { PrepView } from '../../server/plan.ts';
import { formatAmount, formatFood, tickOff } from '../../shared/amounts.ts';
import { isDish, measure } from '../../shared/macros.ts';
import { asOne, cookText, lackOf, lessOf, toList, keyOfMain, mainItem, servingsFor, together, type Pick, type PrepRecipe, type ToCook } from '../../shared/prep.ts';
import type { Task } from '../../shared/schema.ts';
import { handsTime, wholeTime } from '../../shared/steps.ts';
import { Cook, type Line } from './cook.tsx';
import { ApiError, load, parseNumber, useData, useDraft, useLocal } from './data.ts';
import { Link, goUp, swap, weekPath } from './nav.tsx';
import { Back, newId, shortDate, useChange } from './plan.tsx';
import { NumberInput, Storage, itemAmount, type Cookable } from './recipe.tsx';
import { WeighCard, Weighed } from './weigh.tsx';

/** `step` and `used` as when cooking a meal, `weighed` the batch of each recipe. No id: no session. */
type Session = { id: string; task: string; picks: Pick[]; step: number; used: Record<string, number[]>; weighed: Record<string, string> };
const NONE: Session = { id: '', task: '', picks: [], step: 0, used: {}, weighed: {} };
const useSession = () => useLocal<Session>('prep', NONE);

const g = (n: number) => formatAmount(n, 'g');
const Message = ({ error }: { error?: string }) => <><Back to="/stock" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
const chosenOf = (picks: Pick[], data: PrepView) => picks.flatMap((p) => {
  const recipe = data.components.find((c) => c.id === p.id);
  return recipe ? [{ recipe, g: p.g }] : [];
});
/** "Takes about 45 min, 15 min of it work" */
function Takes({ chosen }: { chosen: ReturnType<typeof chosenOf> }) {
  const { steps } = asOne(chosen);
  const [all, hands] = [wholeTime(steps), handsTime(steps)];
  if (!all || hands === null) return <p class="quiet">How long it takes is not known: not every step says so.</p>;
  return <p>Takes about <b>{Math.ceil(all)} min</b>{Math.ceil(hands) < Math.ceil(all) ? `, ${Math.ceil(hands)} min of it work` : ', all of it work'}</p>;
}

/** On the stock page: start one, or go back to it. */
export function PrepLink() {
  const [session] = useSession();
  return <Link to={session.id ? '/prep/cook' : '/prep'} class="prep-link">{session.id ? 'Continue prep ▸' : 'Start prep ▸'}</Link>;
}

export function PrepPage({ task }: { task?: string }) {
  const { data, error } = useData<PrepView>('prep');
  if (!data) return <Message error={error} />;
  return task ? <ForTask id={task} data={data} /> : <Choose data={data} />;
}
function ForTask({ id, data }: { id: string; data: PrepView }) {
  const { data: task, error } = useData<Task>(`tasks/${id}`);
  return task ? <Choose data={data} task={task} /> : <Message error={error} />;
}

function Choose({ data, task }: { data: PrepView; task?: Task }) {
  const [session, setSession] = useSession();
  const start = data.components.find((c) => c.id === task?.recipe_id);
  const suggested = (id: string) => data.to_cook.find((t) => t.component_id === id);
  /** Typed amounts of what is chosen. */
  const [picked, setPicked] = useDraft<Record<string, string>>(`prep/${task?.id ?? ''}`, start ? { [start.id]: task?.cook ? String(task.cook) : amountFor(start, suggested(start.id)) }
    // What the plan needs, unless a meal or a task cooks it already, or nobody knows how much.
    : Object.fromEntries(data.to_cook.filter((t) => t.g !== null && !t.with?.set && !t.task).flatMap((t) => { const c = data.components.find((x) => x.id === t.component_id); return c ? [[c.id, amountFor(c, t)]] : []; })));
  const [wrong, setWrong] = useState('');
  const [sure, setSure] = useState(false);
  const [starting, setStarting] = useState(false);
  const { message, busy, changeUndo } = useChange('prep', 'kitchen');
  const back = task ? `/task/${task.id}` : '/stock';

  if (session.id && !starting) return (
    <>
      <Back to={back} />
      <h1>Prep</h1>
      <section class="card">
        <h2>Not finished yet</h2>
        <p>{session.picks.map((p) => data.components.find((c) => c.id === p.id)?.title ?? p.id).join(', ')}</p>
        <button class="primary" onClick={() => swap('/prep/cook')}>Continue ▸</button>{' '}
        {sure ? <><span>Ticks are lost. Weighed food stays.</span> <button class="danger" onClick={() => { setSession(NONE); setSure(false); }}>Start over</button></>
          : <button class="link" onClick={() => setSure(true)}>Start over</button>}
      </section>
    </>
  );

  const toggle = (c: PrepRecipe) => {
    const { [c.id]: on, ...rest } = picked;
    setPicked(on === undefined ? { ...picked, [c.id]: amountFor(c, suggested(c.id)) } : rest);
  };
  const row = (c: PrepRecipe) => {
    const need = suggested(c.id);
    const on = picked[c.id] !== undefined;
    return (
      <li key={c.id}>
        <button role="checkbox" aria-checked={on} onClick={() => toggle(c)}>
          <span class="box">{on && '✓'}</span>
          <span class="name">{c.title}{need && <small class="note">for {need.meals.map((m) => `${m.title}, ${shortDate(m.date)}`).join(' · ')}{need.with?.set && <>. Planned together with {need.with.title}, {shortDate(need.with.date)}</>}{need.task && need.task.id !== task?.id && <>. Task: {need.task.title}, {shortDate(need.task.date)}</>}</small>}</span>
          {need && !on && <b>{cookText(need)}{need.g !== null && !need.dish && ` ${need.basis}`}</b>}
        </button>
        {on && <div class="how-much">
          <label class="field">{isDish(c) ? 'Portions' : `${c.names[mainItem(c).key]}, ${c.component!.basis}`}<span><input class="number" inputMode="decimal" value={picked[c.id]} onInput={(e) => setPicked({ ...picked, [c.id]: e.currentTarget.value })} />{!isDish(c) && ' g'}</span></label>
          {need?.about && <p class="quiet">About, for {g(need.cooked_g)} cooked. Your last batch: {need.dish ? formatFood(need.about.basis_g, 'pc', true) : `${g(need.about.basis_g)} ${need.basis}`} gave {g(need.about.cooked_g)}.</p>}
          {need?.g === null && <p class="quiet">Your plan needs {g(need.cooked_g)} cooked. You never weighed this food, so please choose {need.dish ? 'how many portions to cook' : `the ${need.basis} amount`}.</p>}
        </div>}
      </li>
    );
  };
  const begin = () => {
    const picks = Object.entries(picked).map(([id, text]) => ({ id, g: parseNumber(text) ?? 0 }));
    if (picks.some((p) => !p.g)) return setWrong('Give an amount for everything you chose.');
    setStarting(true);
    setSession({ ...NONE, id: newId(), task: task?.id ?? '', picks });
    swap('/prep/cook');
  };
  const wanted = data.components.filter((c) => suggested(c.id)).sort((a, b) => data.to_cook.indexOf(suggested(a.id)!) - data.to_cook.indexOf(suggested(b.id)!));
  const others = data.components.filter((c) => !wanted.includes(c));
  const count = Object.keys(picked).length;
  const chosen = chosenOf(Object.entries(picked).flatMap(([id, text]) => { const g = parseNumber(text); return g ? [{ id, g }] : []; }), data);
  const list = toList(chosen, data.to_cook, data);
  const lacking = together(chosen).flatMap((l) => { const lack = lackOf(l, data); return lack ? [{ l, lack, add: list.get(l.key) }] : []; });
  const less = lessOf(chosen, data);
  const onList = lacking.flatMap(({ add }) => add ?? []);
  return (
    <>
      <Back to={back} />
      <h1>Prep</h1>
      {task && <p class="quiet">{task.title}</p>}
      <h2>Your plan needs</h2>
      {wanted.length ? <ul class="rows gather choose">{wanted.map(row)}</ul> : <p class="quiet">Nothing. Your boxes cover the planned meals.</p>}
      {others.length > 0 && <><h2 style={{ marginTop: '20px' }}>{wanted.length ? 'Something else' : 'Cook something anyway'}</h2><ul class="rows gather choose">{others.map(row)}</ul></>}
      {lacking.length > 0 && <div class="ask"><p><b>Missing at home</b></p>
        {lacking.map(({ l, lack, add }) => <p key={l.key}>{formatFood(l.amount, l.unit, l.food.startsWith('c/'))} {l.name} ({lack.text}{!add && l.food.startsWith('i/') && ', on your list'})</p>)}
        {message && <p class="bad" role="alert">{message}</p>}
        <div class="confirm">
          {less.length > 0 && <button onClick={() => setPicked({ ...picked, ...Object.fromEntries(less.map((c) => [c.recipe.id, String(c.g)])) })}>Cook less: {less.map((c) => `${formatFood(c.g, isDish(c.recipe) ? 'pc' : 'g', true)} ${isDish(c.recipe) ? c.recipe.title : c.recipe.names[mainItem(c.recipe).key]}`).join(', ')}</button>}
          {onList.length > 0 && <button disabled={busy} onClick={() => changeUndo('On your shopping list', ...onList.map((add) => ({ kind: 'shopping' as const, id: newId(), data: { ...add, wanted: true, note: 'for cooking ahead' } })))}>Put on the list</button>}
        </div>
      </div>}
      {chosen.length > 0 && <Takes chosen={chosen} />}
      {wrong && <p class="bad" role="alert">{wrong}</p>}
      {count > 0 ? <p><button class="primary start-cooking" onClick={begin}>{count > 1 ? `Start with ${count} foods` : 'Start cooking'}</button></p> : <p class="quiet">Tick what you want to cook.</p>}
    </>
  );
}
const amountFor = (c: PrepRecipe, need?: ToCook) => (need ? (need.g === null ? '' : String(need.g)) : String(measure(c)!.size));

/** It stands below the last weighing, often off the screen. Kept outside, so that it only moves once. */
const show = (e: HTMLElement | null) => e?.scrollIntoView({ block: 'center' });

export function PrepCook() {
  const { data, error } = useData<PrepView>('prep');
  const [session, setSession] = useSession();
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState('');
  const { message, busy, change } = useChange('kitchen', weekPath());
  if (!session.id) return <><Back to="/stock" /><p class="message">No prep going on. <Link to="/prep">Start one</Link></p></>;
  if (!data) return <Message error={error} />;

  const update = (s: Partial<Session>) => setSession((now) => ({ ...now, ...s }));
  const chosen = chosenOf(session.picks, data);
  if (!chosen.length) return <><Back to="/stock" /><p class="message">These recipes are gone. <button class="link" onClick={() => setSession(NONE)}>End this prep</button></p></>;
  const one = chosen.length === 1;
  const { parts, ...all } = asOne(chosen);
  const recipe: Cookable = { ...chosen[0]!.recipe, ...all, id: 'prep', title: one ? chosen[0]!.recipe.title : 'Prep', base_servings: 1, component: null };
  const open = chosen.filter((c) => !session.weighed[c.recipe.id]);
  const sums = together(chosen);
  // What was weighed is already off the stock.
  const still = new Map(together(open).map((l) => [l.key, l]));
  const lackAt = (key: string) => {
    const l = still.get(key);
    return (l && lackOf(l, data)?.text) ?? '';
  };

  /** The food that decides how much is cooked can be changed until it is weighed. Whoever corrects it has it in hand, so that ticks it off. */
  const mainOf = (key: string) => open.find((c) => !isDish(c.recipe) && all.items.find((i) => i.key === key) && keyOfMain(c.recipe, chosen.indexOf(c)) === key);
  const scaled = (key: string, label: string, used: () => void) => {
    const c = mainOf(key);
    return c && <label class="scale"><NumberInput label={`Amount of ${label}`} value={+c.g.toFixed(1)} onSave={(n) => { update({ picks: session.picks.map((p) => (p.id === c.recipe.id ? { ...p, g: n } : p)) }); used(); }} /> g</label>;
  };
  const tick = (key: string) => () => setSession((now) => ({ ...now, used: tickOff(now.used, key) }));
  const lines: Line[] = sums.map((l) => ({
    key: l.key, name: l.name, items: l.items, note: one ? undefined : l.for.join(' + '), lack: lackAt(l.key),
    amount: (l.items.length === 1 && scaled(l.items[0]!, l.name, tick(l.items[0]!))) || <b>{formatFood(l.amount, l.unit, l.food.startsWith('c/'))}</b>,
  }));

  const finish = async () => {
    if (busy) return;
    if (open.length && !asking) return setAsking(true);
    if (session.task) {
      let task: Task | null = null;
      try {
        task = await load<Task>(`tasks/${session.task}`);
      } catch (e) {
        // Removed meanwhile: nothing to mark as done.
        if (!(e instanceof ApiError && e.status === 404)) return setFailed((e as Error).message);
      }
      if (task?.status === 'open' && !(await change({ kind: 'task', id: task.id, base_version: task.version, data: { status: 'done' } }))) return;
    }
    setSession(NONE);
    goUp('/stock');
  };
  const weighStep = (id: string) => parts.findIndex((p) => p.weigh && p.recipe.id === id);

  return <Cook recipe={recipe} home="/stock" servings={1} lines={lines} done={finish} message={message || failed}
    progress={{ servings: 1, finishOnly: false, step: session.step, used: session.used }}
    update={(p) => setSession((now) => {
      const { step = now.step, used = now.used } = typeof p === 'function' ? p({ servings: 1, finishOnly: false, step: now.step, used: now.used }) : p;
      return { ...now, step, used };
    })}
    amount={(i, used) => scaled(i.key, recipe.names[i.key]!, used) ?? <b>{itemAmount(recipe, i, 1)}</b>}
    below={(i) => {
      const lack = !session.used[i.key]?.length && lackAt(sums.find((l) => l.items.includes(i.key))?.key ?? '');
      return lack && <small class="note bad">{recipe.names[i.key]}: {lack}</small>;
    }}
    stops={parts.flatMap((p, i) => (p.weigh ? [i] : []))}
    atStep={(index, last) => {
      const part = parts[index]!;
      const { recipe: r } = part;
      const g = chosen.find((c) => c.recipe === r)!.g;
      const id = session.weighed[r.id];
      const others = open.filter((c) => c.recipe !== r || !part.weigh);
      return <>
        {part.weigh && (id ? <Weighed key={r.id} id={id} recipe={r} />
          : <WeighCard key={`${r.id}/${g}`} recipe={r} servings={servingsFor(r, g)} open draft={session.id} onSaved={(batch) => setSession((now) => ({ ...now, weighed: { ...now.weighed, [r.id]: batch } }))} />)}
        {part.weigh && <Storage component={r.component!} />}
        {last && others.length > 0 && <div class="ask"><p><b>Not weighed yet</b></p>{others.map((c) => <p key={c.recipe.id}>{c.recipe.title} <button class="link" onClick={() => { update({ step: weighStep(c.recipe.id) }); scrollTo(0, 0); }}>Weigh now</button></p>)}</div>}
        {last && asking && open.length > 0 && <p class="bad" role="alert" ref={show}>Your pantry does not know about {open.map((c) => c.recipe.title).join(' and ')} yet. Tap Done again to end without weighing.</p>}
      </>;
    }} />;
}

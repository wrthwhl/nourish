// A prep session: choose what to cook ahead, then one list for all of it. Where you are is kept on this phone only.
import { useState } from 'preact/hooks';
import type { PrepView } from '../../server/plan.ts';
import { formatAmount, formatFood } from '../../shared/amounts.ts';
import { isDish, measure } from '../../shared/macros.ts';
import { cookText, inOrder, mainItem, servingsFor, together, type Pick, type PrepRecipe, type ToCook } from '../../shared/prep.ts';
import type { Task } from '../../shared/schema.ts';
import { Awake, CookButtons, useScreenOn } from './cook.tsx';
import { ApiError, load, parseNumber, useData, useDraft, useLocal } from './data.ts';
import { Link, goUp, swap, weekPath } from './nav.tsx';
import { Back, newId, shortDate, useChange } from './plan.tsx';
import { PHASE, StepText } from './recipe.tsx';
import { clock, startTimer } from './timers.tsx';
import { WeighCard, Weighed } from './weigh.tsx';

/** `got` are ingredients and `done` steps that are ticked, `weighed` the batch of each recipe. No id: no session. */
type Session = { id: string; task: string; picks: Pick[]; got: string[]; done: string[]; weighed: Record<string, string> };
const NONE: Session = { id: '', task: '', picks: [], got: [], done: [], weighed: {} };
const useSession = () => useLocal<Session>('prep', NONE);

const g = (n: number) => formatAmount(n, 'g');
const Message = ({ error }: { error?: string }) => <><Back to="/stock" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
const flip = (list: string[], key: string) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]);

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
  const [picked, setPicked] = useDraft<Record<string, string>>(`prep/${task?.id ?? ''}`, start ? { [start.id]: task?.cook ? String(task.cook) : amountFor(start, suggested(start.id)) } : {});
  const [wrong, setWrong] = useState('');
  const [sure, setSure] = useState(false);
  const [starting, setStarting] = useState(false);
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
  return (
    <>
      <Back to={back} />
      <h1>Prep</h1>
      {task && <p class="quiet">{task.title}</p>}
      <h2>Your plan needs</h2>
      {wanted.length ? <ul class="rows gather choose">{wanted.map(row)}</ul> : <p class="quiet">Nothing. Your boxes cover the planned meals.</p>}
      {others.length > 0 && <><h2 style={{ marginTop: '20px' }}>{wanted.length ? 'Something else' : 'Cook something anyway'}</h2><ul class="rows gather choose">{others.map(row)}</ul></>}
      {wrong && <p class="bad" role="alert">{wrong}</p>}
      <p><button class="primary" disabled={!count} onClick={begin}>{count > 1 ? `Start with ${count} foods ▸` : 'Start ▸'}</button></p>
    </>
  );
}
const amountFor = (c: PrepRecipe, need?: ToCook) => (need ? (need.g === null ? '' : String(need.g)) : String(measure(c)!.size));

export function PrepCook() {
  const { data, error } = useData<PrepView>('prep');
  const [session, setSession] = useSession();
  const awake = useScreenOn();
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState('');
  const { message, busy, change } = useChange('kitchen', weekPath());
  if (!session.id) return <><Back to="/stock" /><p class="message">No prep going on. <Link to="/prep">Start one</Link></p></>;
  if (!data) return <Message error={error} />;

  const update = (s: Partial<Session>) => setSession({ ...session, ...s });
  const chosen = session.picks.flatMap((p) => {
    const recipe = data.components.find((c) => c.id === p.id);
    return recipe ? [{ recipe, g: p.g }] : [];
  });
  const steps = inOrder(chosen);
  const now = steps.find((s) => !session.done.includes(s.key));
  const open = chosen.filter((c) => !session.weighed[c.recipe.id]);
  const lines = together(chosen);
  // What was weighed is already off the stock.
  const still = new Map(together(open).map((l) => [l.key, l]));
  const missing = (key: string, food: string) => {
    const l = still.get(key);
    if (!l || session.got.includes(key)) return '';
    if (!(food in data.home)) return 'not in your pantry';
    if (data.empty.includes(food)) return 'empty';
    const home = data.home[food];
    if (home && home.amount < 0.5) return 'none left';
    return home && home.unit === l.unit && home.amount < l.amount - 0.5 ? `only ${formatAmount(home.amount, home.unit)} at home` : '';
  };
  const one = chosen.length === 1;

  const finish = async () => {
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

  return (
    <div class="cooking">
      <header><button class="back" onClick={() => goUp('/stock')}>‹ Close</button></header>
      <h1>{one ? chosen[0]!.recipe.title : 'Prep'}</h1>
      <h2>Get ready</h2>
      <ul class="rows gather">
        {lines.map((l) => {
          const on = session.got.includes(l.key);
          const lack = missing(l.key, l.food);
          return (
            <li key={l.key}>
              <button role="checkbox" aria-checked={on} onClick={() => update({ got: flip(session.got, l.key) })}>
                <span class="box">{on && '✓'}</span>
                <span class="name">{l.name}{!one && <small class="note">{l.for.join(' + ')}</small>}{lack && <small class="note bad">{lack}</small>}</span>
                <b>{formatAmount(l.amount, l.unit)}</b>
              </button>
            </li>
          );
        })}
      </ul>
      <h2 style={{ marginTop: '20px' }}>Steps</h2>
      <ol class="steps prep">
        {steps.map(({ key, recipe, g: weight, index }) => {
          const step = recipe.steps[index]!;
          const on = session.done.includes(key);
          const servings = servingsFor(recipe, weight);
          const weigh = step.phase === 'store';
          const title = step.title || PHASE[step.phase];
          const tick = () => update({ done: flip(session.done, key) });
          return (
            <li key={key} class={`card ${key === now?.key ? 'now' : ''} ${on ? 'done' : ''}`}>
              <button class="step-tick" role="checkbox" aria-checked={on} onClick={tick}>
                <span class="box">{on && '✓'}</span>
                <span>{!one && <small>{recipe.title}</small>}<b>{title}</b></span>
              </button>
              {!on && <p class="big"><StepText text={step.text} recipe={recipe} servings={servings} /></p>}
              {!on && step.timer_s && <button class="timer" onClick={() => startTimer(one ? title : `${recipe.title}: ${title}`, step.timer_s!)}>Start {clock(step.timer_s)} timer</button>}
              {weigh && !on && !session.weighed[recipe.id] && <WeighCard recipe={recipe} servings={servings} open={key === now?.key} draft={session.id}
                onSaved={(id) => update({ weighed: { ...session.weighed, [recipe.id]: id }, done: [...session.done, key] })} />}
              {weigh && session.weighed[recipe.id] && <Weighed id={session.weighed[recipe.id]!} recipe={recipe} />}
            </li>
          );
        })}
      </ol>
      {open.filter((c) => !steps.some((s) => s.recipe.id === c.recipe.id && s.recipe.steps[s.index]!.phase === 'store')).map((c) => (
        <section key={c.recipe.id}><p><b>{c.recipe.title}</b></p><WeighCard recipe={c.recipe} servings={servingsFor(c.recipe, c.g)} open draft={session.id} onSaved={(id) => update({ weighed: { ...session.weighed, [c.recipe.id]: id } })} /></section>
      ))}
      {asking && <div class="ask" role="alert"><p><b>Not weighed yet: {open.map((c) => c.recipe.title).join(', ')}.</b> Your pantry does not know about it. Tap Finish again to end anyway.</p></div>}
      {(message || failed) && <p class="bad" role="alert">{message || failed}</p>}
      <Awake {...awake} />
      <CookButtons><button class={`whole ${open.length ? '' : 'primary'}`} disabled={busy} onClick={finish}>{open.length ? 'Finish' : 'Finish ✓'}</button></CookButtons>
    </div>
  );
}

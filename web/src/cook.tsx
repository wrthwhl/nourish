// One step at a time, with big buttons.
import { createPortal } from 'preact/compat';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RecipeView } from '../../server/db.ts';
import { nothingLeft, stepKeys, tickOff } from '../../shared/amounts.ts';
import { isAdded } from '../../shared/plan.ts';
import type { Pan } from '../../shared/fresh.ts';
import type { Along } from '../../shared/prep.ts';
import type { Item } from '../../shared/schema.ts';
import { CookAlong, PutAway, inAll, wholeAt } from './along.tsx';
import { useData } from './data.ts';
import { goUp, here, transition, upTo } from './nav.tsx';
import { PHASE, StepText, Storage, itemAmount, madeFrom, stepsUsing, wholeAmount, type Cookable, type Progress, type Update } from './recipe.tsx';
import { StepTimer, clock, useStepTimer } from './timers.tsx';
import { WeighCard } from './weigh.tsx';

/** A planned meal asks on its page whether it was eaten, also when cooking started on Today. */
const finished = (home: string) => (home.startsWith('/meal/') ? upTo(home) : goUp(home));

const isBatch = (p: string) => p === 'batch' || p === 'store';

/** `home` is the page to return to: the recipe, or the planned meal. */
type Cooking = {
  recipe: Cookable; home: string; servings: number; progress: Progress; update: Update;
  /** An amount that can be changed, and what there is to say below it. Whoever corrects an amount has the food in hand: `used` ticks it off. */
  amount?: (i: Item, used: () => void, inPan?: boolean) => ComponentChildren; below?: (i: Item, used: () => void, inPan?: boolean) => ComponentChildren; message?: string;
  /** Foods of which more is cooked than this meal eats. */
  pan?: Record<string, Pan>;
  /** Cooked together with this meal and put away. */
  along?: Along[];
  /** What belongs to this step besides, such as weighing a pot. */
  atStep?: (index: number, last: boolean) => ComponentChildren;
  /** Several recipes at once: the ingredients added up, each with its keys in the recipe. */
  lines?: Line[];
  /** Something else than going back to the page it came from. */
  done?: () => void;
};
export type Line = { key: string; name: string; note?: string; lack?: string; amount: ComponentChildren; items: string[] };
export function Cook({ recipe, home, servings, progress, update, amount, below, message, along = [], pan = {}, atStep, lines, done }: Cooking) {
  const awake = useScreenOn();
  const [view, setView] = useState<View>('step');
  const all = recipe.steps.map((_, i) => i);
  const short = all.filter((i) => !isBatch(recipe.steps[i]!.phase));
  const canFilter = short.length > 0 && short.length < all.length;
  const chosen = canFilter && progress.finishOnly ? short : all;
  // Steps for food this meal leaves out. Each is named in the step after it, because something added may need the same step.
  const [opened, setOpened] = useState<number[]>([]);
  const left = chosen.filter((i) => !opened.includes(i) && nothingLeft(recipe.steps[i]!.text, recipe.items, along.flatMap((a) => a.key ?? [])));
  const skipped = left.length < chosen.length ? left : [];
  const visible = chosen.filter((i) => !skipped.includes(i));
  const index = visible.find((i) => i >= progress.step) ?? visible.at(-1);
  const step = index === undefined ? undefined : recipe.steps[index];
  useEffect(() => {
    here.step = step?.text ?? '';
    return () => void (here.step = '');
  }, [step?.text]);
  const place = `${location.pathname}#${index}`;
  const turn = useRef<(() => void) | null>(null);
  const timer = useStepTimer(place, step?.timer_s && view === 'step' ? () => turn.current?.() : null);
  if (index === undefined || !step) return <p class="message">This recipe has no steps.</p>;

  const at = visible.indexOf(index);
  const last = at === visible.length - 1;
  const coming = last ? undefined : recipe.steps[visible[at + 1]!];
  const keys = stepKeys(step.text);
  // Those since the step before, and at the last step also what would come after it.
  const passed = skipped.filter((i) => (i < index && i > (visible[at - 1] ?? -1)) || (last && i > index));
  const open = (i: number) => {
    setOpened([...opened, i]);
    update({ step: i });
    scrollTo(0, 0);
  };
  const items = recipe.items.filter((i) => keys.includes(i.key) && i.amount > 0);
  const extra = recipe.items.filter((i) => isAdded(i.key));
  const leave = () => goUp(home);
  // It goes into the pan with the same food. Anything else is there from the first step on.
  const nowAlong = along.filter((a) => (a.key ? stepsUsing(recipe, a.key)[0] === index : at === 0));

  const whole = wholeAt(recipe, along, index, servings, pan);

  const mark = (key: string, on: boolean) => {
    const rest = (progress.used[key] ?? []).filter((s) => s !== index && s !== -1);
    return { ...progress.used, [key]: on ? [...rest, index] : rest };
  };
  const used = (i: Item) => () => update((now) => ({ used: tickOff(now.used, i.key, index) }));
  const next = () => {
    if (last && done) return done();
    if (last) {
      update({ step: 0, used: {}, cooked: true });
      return finished(home);
    }
    let used = progress.used;
    for (const k of keys) used = { ...used, [k]: [...new Set([...(used[k] ?? []), index])] };
    transition('next-step', () => update({ step: visible[at + 1]!, used }));
    scrollTo(0, 0);
  };
  turn.current = last ? null : next;
  const previous = () => {
    transition('previous-step', () => update({ step: visible[at - 1]! }));
    scrollTo(0, 0);
  };

  return (
    <div class="cooking">
      <header>
        <button class="back" onClick={leave}>‹ Close</button>
        {canFilter && (
          <button class="toggle" role="switch" aria-checked={progress.finishOnly} onClick={() => update({ finishOnly: !progress.finishOnly })}>Finish only</button>
        )}
      </header>
      <div class="tabs" role="tablist">
        {VIEWS.map(([v, name]) => <button key={v} role="tab" aria-selected={view === v} onClick={() => { setView(v); scrollTo(0, 0); }}>{name}</button>)}
      </div>
      {view === 'items' && lines && <Together lines={lines} progress={progress} update={update} recipe={recipe} />}
      {view === 'items' && !lines && <Checklist recipe={recipe} servings={servings} progress={progress} update={update} amount={amount} below={below} along={along} />}
      {message && <p class="bad" role="alert">{message}</p>}
      {view === 'steps' && (
        <ol class="steps">
          {recipe.steps.map((s, i) => (
            <li key={i} class={`card ${i === index ? 'now' : ''}`}>
              <p class="step-head"><span class={`phase ${s.phase}`}>{PHASE[s.phase]}</span> <b>{i + 1}. {s.title}</b>{s.timer_s && <span class="quiet"> · {clock(s.timer_s)}</span>}</p>
              <p><StepText text={s.text} recipe={recipe} servings={servings} whole={wholeAt(recipe, along, i, servings, pan)} /></p>
              {skipped.includes(i) && <p class="quiet">Skipped: this meal leaves it out</p>}
              {i === index ? <span class="quiet">You are here</span>
                : <button class="link" aria-label={`Go to step ${i + 1}`} onClick={() => { if (skipped.includes(i)) setOpened([...opened, i]); update({ step: i, ...(!chosen.includes(i) && { finishOnly: false }) }); setView('step'); scrollTo(0, 0); }}>Go to this step</button>}
            </li>
          ))}
        </ol>
      )}
      {view === 'step' && <>
      <div class="progress" role="progressbar" aria-label="Steps" aria-valuemin={1} aria-valuemax={visible.length} aria-valuenow={at + 1}>
        {visible.map((i) => <i key={i} class={i <= index ? 'on' : ''} />)}
      </div>
      <article class="step" aria-live="polite">
        <p class="step-head"><span class={`phase ${step.phase}`}>{PHASE[step.phase]}</span> <span class="quiet">Step {at + 1} of {visible.length}</span></p>
        {passed.map((i) => <p class="quiet" key={i}>Skipped, left out of this meal: {recipe.steps[i]!.title || `step ${i + 1}`} <button class="link" onClick={() => open(i)}>Show</button></p>)}
        {step.title && <h1>{step.title}</h1>}
        <p class={`big ${step.text.length > 220 ? 'long' : ''}`}><StepText text={step.text} recipe={recipe} servings={servings} whole={whole} /></p>
        {step.timer_s && <StepTimer key={place} step={place} label={step.title || `Step ${index + 1}`} seconds={step.timer_s} />}
        {extra.length > 0 && <p class="quiet">Added to this meal: {extra.map((i) => `${itemAmount(recipe, i, servings)} ${recipe.names[i.key]}`).join(', ')}</p>}
                {items.length > 0 && (
          <div class="needed">
            {items.map((i) => {
              const uses = stepsUsing(recipe, i.key);
              const on = (progress.used[i.key] ?? []).some((s) => s === index || s === -1);
              const cooks = index === uses[0] || step.phase === 'cook_now' || step.phase === 'batch';
              const tick = (
                <button key={i.key} class="use" aria-pressed={on} onClick={() => update({ used: mark(i.key, !on) })}>
                  {on && '✓ '}{recipe.names[i.key]} {!amount && <b>{itemAmount(recipe, i, servings)}</b>}
                  {uses.length > 1 && <small> {uses.indexOf(index) + 1} of {uses.length}</small>}
                </button>
              );
              return amount ? <div class="use-row" key={i.key}>{tick}{amount(i, used(i), cooks)}{below?.(i, used(i), cooks)}{whole[i.key]?.part && <small class="note rest">For this meal. {wholeAmount(i, whole[i.key]!)} in all.</small>}</div> : tick;
            })}
          </div>
        )}
        {nowAlong.map((a) => <CookAlong key={a.component_id} along={a} recipe={recipe} servings={servings} />)}
        {atStep?.(index, last)}
        {last && along.map((a) => <PutAway key={a.component_id} along={a} />)}
        {step.phase === 'store' && recipe.component && <><WeighCard recipe={recipe} servings={servings} open /><Storage component={recipe.component} /></>}
        {coming && (
          <section class="coming" aria-label="Next step">
            <p><b>{timer && !timer.done ? 'When it rings' : 'Next'}: {coming.title || PHASE[coming.phase]}</b>{coming.timer_s && <span> · {clock(coming.timer_s)}</span>}</p>
            <p><StepText text={coming.text} recipe={recipe} servings={servings} whole={wholeAt(recipe, along, visible[at + 1]!, servings, pan)} /></p>
            {timer && !timer.done && <p>The page turns by itself then.</p>}
          </section>
        )}
        {step.components.map((id) => <LinkedStorage key={id} id={id} />)}
      </article>
      </>}
      <Awake {...awake} />
      <CookButtons>
        {view === 'step' ? <>
          <button disabled={at === 0} onClick={previous}>Back</button>
          <button class={step.timer_s && !timer?.done ? '' : 'primary'} onClick={next}>{last ? 'Done ✓' : timer && !timer.done ? 'Go on early' : 'Next'}</button>
        </> : <button class="primary whole" onClick={() => { setView('step'); scrollTo(0, 0); }}>Back to step {at + 1}</button>}
      </CookButtons>
    </div>
  );
}

type View = 'step' | 'items' | 'steps';
const VIEWS: [View, string][] = [['step', 'Step'], ['items', 'Ingredients'], ['steps', 'All steps']];

const isUsed = (recipe: Cookable, progress: Progress, key: string) => {
  const used = progress.used[key] ?? [];
  return used.includes(-1) || (used.length > 0 && stepsUsing(recipe, key).every((s) => used.includes(s)));
};
function Together({ lines, recipe, progress, update }: Pick<Cooking, 'recipe' | 'progress' | 'update'> & { lines: Line[] }) {
  return (
    <ul class="rows gather">
      {lines.map((l) => {
        const on = l.items.every((k) => isUsed(recipe, progress, k));
        return (
          <li key={l.key} class="with-amount">
            <button class="tick-off" role="checkbox" aria-checked={on} onClick={() => update({ used: { ...progress.used, ...Object.fromEntries(l.items.map((k) => [k, on ? [] : [-1]])) } })}>
              <span class="box">{on && '✓'}</span>
              <span class="name">{l.name}{l.note && <small class="note">{l.note}</small>}{l.lack && !on && <small class="note bad">{l.lack}</small>}</span>
            </button>
            {l.amount}
          </li>
        );
      })}
    </ul>
  );
}

/** All ingredients with this meal's amounts, to tick off. */
function Checklist({ recipe, servings, progress, update, amount, below, along = [] }: Omit<Cooking, 'home' | 'message'>) {
  // Food cooked in these steps stands here with what goes into its pot.
  const items = recipe.items.filter((i) => i.amount > 0 && recipe.share?.[i.key] === undefined);
  const hand = (i: Item) => () => update((now) => ({ used: tickOff(now.used, i.key) }));
  return (
    <>
      {[...new Set(items.map((i) => i.group))].map((g) => (
        <section key={g}>
          {g && <h2>{g}</h2>}
          <ul class="rows gather">
            {items.filter((i) => i.group === g).map((i) => {
              const on = isUsed(recipe, progress, i.key);
              return (
                <li key={i.key} class={amount && 'with-amount'}>
                  <button class="tick-off" role="checkbox" aria-checked={on} onClick={() => update({ used: { ...progress.used, [i.key]: on ? [] : [-1] } })}>
                    <span class="box">{on && '✓'}</span>
                    <span class="name">{recipe.names[i.key]}{madeFrom(recipe, i) && <small class="note">{madeFrom(recipe, i)}</small>}{i.note && <small class="note">{i.note}</small>}</span>
                    {!amount && <b>{itemAmount(recipe, i, servings)}</b>}
                  </button>
                  {amount?.(i, hand(i), true)}
                  {below?.(i, hand(i), true)}
                  {along.filter((a) => a.key === i.key).map((a) => <small class="note rest" key={a.component_id}>{inAll(recipe, a, servings)}</small>)}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}

/** Food without steps, such as a smoothie: everything at once to tick off, and the screen stays on. */
export function Gather({ recipe, home, servings, progress, update, amount, below, message, along = [] }: Cooking) {
  const awake = useScreenOn();
  const leave = () => goUp(home);
  return (
    <div class="cooking">
      <header><button class="back" onClick={leave}>‹ Close</button></header>
      <h1>{recipe.title}</h1>
      {message && <p class="bad" role="alert">{message}</p>}
      <Checklist recipe={recipe} servings={servings} progress={progress} update={update} amount={amount} below={below} along={along} />
      <Awake {...awake} />
      <CookButtons>
        <button onClick={() => update({ used: {} })}>Clear</button>
        <button class="primary" onClick={() => { update({ used: {}, cooked: true }); finished(home); }}>Done ✓</button>
      </CookButtons>
    </div>
  );
}

export const Awake = ({ on, reason, retry }: ReturnType<typeof useScreenOn>) =>
  <p class={`awake ${on ? 'on' : ''}`}>{on ? 'Screen stays on' : <button class="link" onClick={retry}>Screen can lock. {reason}</button>}</p>;

export function CookButtons({ children }: { children: preact.ComponentChildren }) {
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => setSlot(document.getElementById('dock-slot')), []);
  return slot && createPortal(<div class="cook-buttons">{children}</div>, slot);
}

function LinkedStorage({ id }: { id: string }) {
  const { data } = useData<RecipeView>(`recipes/${id}`);
  return data?.component ? <Storage component={data.component} title={data.title} /> : null;
}

/** Keeps the screen on while cooking. Browsers allow this only over HTTPS (or on this computer). */
export function useScreenOn() {
  const [on, setOn] = useState(false);
  const [reason, setReason] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let lock: WakeLockSentinel | undefined;
    let left = false;
    const ask = async () => {
      if (document.visibilityState !== 'visible' || (lock && !lock.released)) return;
      if (!navigator.wakeLock) return setReason(isSecureContext ? 'This browser cannot keep it on.' : 'Keeping it on needs HTTPS.');
      try {
        lock = await navigator.wakeLock.request('screen');
        if (left) return void lock.release();
        setOn(true);
        lock.addEventListener('release', () => setOn(false));
      } catch {
        setReason('Tap to try again.');
      }
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      left = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, [attempt]);
  return { on, reason, retry: () => setAttempt((n) => n + 1) };
}

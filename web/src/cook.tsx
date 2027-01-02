// One step at a time, with big buttons.
import { createPortal } from 'preact/compat';
import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RecipeView } from '../../server/db.ts';
import { noteFor, nothingLeft, stepKeys, tickOff } from '../../shared/amounts.ts';
import { isAdded } from '../../shared/plan.ts';
import type { Pan } from '../../shared/fresh.ts';
import type { Along } from '../../shared/prep.ts';
import type { Item } from '../../shared/schema.ts';
import { pagesOf, type Page } from '../../shared/steps.ts';
import { CookAlong, PutAway, inAll, wholeAt } from './along.tsx';
import { useData } from './data.ts';
import { goUp, here, transition, upTo } from './nav.tsx';
import { PHASE, StepText, Storage, itemAmount, madeFrom, stepsUsing, wholeAmount, type Cookable, type Progress, type Update } from './recipe.tsx';
import { StepTimer, clock, secondsLeft, startDuring, stopAt, timerAt, useTurn } from './timers.tsx';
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
  /** Steps after which something is asked, such as the weight of a pot: nothing else stands on their page after them. */
  stops?: number[];
  /** After the last step: what goes into which box. */
  boxes?: ComponentChildren;
  /** Several recipes at once: the ingredients added up, each with its keys in the recipe. */
  lines?: Line[];
  /** Something else than going back to the page it came from. */
  done?: () => void;
};
export type Line = { key: string; name: string; note?: string; lack?: string; amount: ComponentChildren; items: string[] };
export function Cook({ recipe, home, servings, progress, update, amount, below, message, along = [], pan = {}, atStep, stops, boxes, lines, done }: Cooking) {
  const awake = useScreenOn();
  const [view, setView] = useState<View>('step');
  const all = recipe.steps.map((_, i) => i);
  const short = all.filter((i) => !isBatch(recipe.steps[i]!.phase));
  const canFilter = short.length > 0 && all.some((i) => isBatch(recipe.steps[i]!.phase) && !recipe.steps[i]!.work?.evening);
  const chosen = canFilter && progress.finishOnly ? short : all;
  // Steps for food this meal leaves out. Each is named in the step after it, because something added may need the same step.
  const [opened, setOpened] = useState<number[]>([]);
  const left = chosen.filter((i) => !opened.includes(i) && nothingLeft(recipe.steps[i]!.text, recipe.items, along.flatMap((a) => a.key ?? [])));
  const skipped = left.length < chosen.length ? left : [];
  const visible = chosen.filter((i) => !skipped.includes(i));
  // Steps that say what they are: in the order of their times, several on one page. All others one by one, as they stand.
  const hidden = all.filter((i) => !visible.includes(i));
  const planned = pagesOf(recipe.steps, hidden, stops);
  const pages: Page[] = planned ?? visible.map((i) => ({ steps: [i], timer: recipe.steps[i]!.timer_s ? i : null, head: i, then: recipe.steps[i]!.timer_s ? { of: [i], left: 0 } : null, wait: 'stay', gap: 0 }));
  const inOrder = pages.flatMap((p) => p.steps);
  const fresh = progress.step === 0 && !Object.values(progress.used).some((u) => u.length);
  const found = fresh ? 0 : [pages.findIndex((p) => p.steps.includes(progress.step)), pages.findIndex((p) => p.steps.some((i) => i >= progress.step))].find((n) => n >= 0);
  const at = Math.min(found ?? pages.length - 1, pages.length - 1);
  const page = pages[at];
  const index = page?.steps[0];
  const head = page && page.head !== null ? recipe.steps[page.head] : undefined;
  const text = page?.steps.map((i) => recipe.steps[i]!.text).join('\n') ?? '';
  useEffect(() => {
    here.step = text;
    return () => void (here.step = '');
  }, [text]);
  const place = (i: number) => `${location.pathname}#${i}`;
  /** The page on which the cook said "Next" and waits for another timer. */
  const [waitsAt, setWaitsAt] = useState<number | null>(null);
  const then = page?.then ?? null;
  // Cooking is never as exact as the plan: of several, the one that rings last counts.
  const of = then && lastOf(then.of, place);
  const main = of === null ? undefined : timerAt(place(of));
  const own = page?.timer != null ? timerAt(place(page.timer)) : undefined;
  const waiting = !!then && !!main && (own ? true : page?.timer == null && waitsAt === index);
  const turn = useRef<(() => void) | null>(null);
  useTurn(waiting ? (then!.left ? { step: place(index!), during: true } : { step: place(of!) }) : null, waiting && view === 'step' ? () => turn.current?.() : null);
  const last = at === pages.length - 1;
  const coming = last ? undefined : pages[at + 1]!;
  const comingStep = coming && recipe.steps[coming.steps[0]!]!;
  const comingName = comingStep && (comingStep.title || PHASE[comingStep.phase]);
  // The next job is due before the timer rings: then that rings too.
  const due = waiting && then!.left > 0;
  useEffect(() => {
    if (due && comingName && !timerAt(place(index!), true)) startDuring(place(of!), place(index!), comingName, then!.left);
  }, [due, index]);
  if (index === undefined || !page) return <p class="message">This recipe has no steps.</p>;

  const step = recipe.steps[index]!;
  const keys = [...new Set(page.steps.flatMap((i) => stepKeys(recipe.steps[i]!.text)))];
  // Those since the step before, and at the last step also what would come after it.
  const passed = planned ? (at ? [] : skipped) : skipped.filter((i) => (i < index && i > (visible[at - 1] ?? -1)) || (last && i > index));
  const open = (i: number) => {
    setOpened([...opened, i]);
    update({ step: i });
    scrollTo(0, 0);
  };
  const items = recipe.items.filter((i) => keys.includes(i.key) && i.amount > 0);
  const extra = recipe.items.filter((i) => isAdded(i.key));
  const leave = () => goUp(home);
  // It goes into the pan with the same food. Anything else is there from the first step on.
  const nowAlong = along.filter((a) => (a.key ? page.steps.includes(inOrder.find((i) => stepsUsing(recipe, a.key!).includes(i)) ?? -1) : at === 0));

  const whole = wholeAt(recipe, along, index, servings, pan);

  const mark = (key: string, on: boolean) => {
    const rest = (progress.used[key] ?? []).filter((s) => s !== index && s !== -1);
    return { ...progress.used, [key]: on ? [...rest, index] : rest };
  };
  const used = (i: Item) => () => update((now) => ({ used: tickOff(now.used, i.key, index) }));
  const finish = () => {
    update({ step: 0, used: {}, cooked: true });
    finished(home);
  };
  const next = () => {
    if (last && done) return done();
    if (last && boxes) {
      transition('next-step', () => update({ boxing: true }));
      return scrollTo(0, 0);
    }
    if (last) return finish();
    let used = progress.used;
    for (const i of page.steps) for (const k of stepKeys(recipe.steps[i]!.text)) used = { ...used, [k]: [...new Set([...(used[k] ?? []), i])] };
    setWaitsAt(null);
    transition('next-step', () => update({ step: pages[at + 1]!.steps[0]!, used }));
    scrollTo(0, 0);
  };
  turn.current = last ? null : next;
  const goOn = () => {
    // All done here, but what comes next is not due yet.
    if (planned && !waiting && page.timer === null && then && main && !main.done && secondsLeft(main) > then.left + 30) return setWaitsAt(index);
    if (due) stopAt(place(index), true);
    next();
  };
  const previous = () => {
    if (waiting && !own) return setWaitsAt(null);
    transition('previous-step', () => update({ step: pages[at - 1]!.steps[0]! }));
    scrollTo(0, 0);
  };
  /** Something to do right away: on to the next page, this timer runs below. */
  const started = (i: number) => {
    for (const c of recipe.steps[i]!.work?.cues ?? []) startDuring(place(i), `${place(i)}/${c.left_s}`, c.text, c.left_s);
    if (planned && !then && !last) next();
  };
  // In the order in which they are cooked, what belongs to the evening before first.
  const listed = planned ? [...all.filter((i) => !inOrder.includes(i) && recipe.steps[i]!.work!.evening), ...inOrder, ...all.filter((i) => !inOrder.includes(i) && !recipe.steps[i]!.work!.evening)] : all;

  const total = pages.length + (boxes ? 1 : 0);
  const bar = (on: number) => (
    <div class="progress" role="progressbar" aria-label="Steps" aria-valuemin={1} aria-valuemax={total} aria-valuenow={on}>
      {Array.from({ length: total }, (_, n) => <i key={n} class={n < on ? 'on' : ''} />)}
    </div>
  );
  if (boxes && progress.boxing) return (
    <div class="cooking">
      <header><button class="back" onClick={leave}>‹ Close</button></header>
      {bar(total)}
      <article class="step">
        <p class="step-head"><span class="phase store">{PHASE.store}</span> <span class="quiet">Page {total} of {total}</span></p>
        <h1>Fill the boxes</h1>
        {boxes}
      </article>
      <Awake {...awake} />
      <CookButtons>
        <button onClick={() => { transition('previous-step', () => update({ boxing: false })); scrollTo(0, 0); }}>Back</button>
        <button class="primary" onClick={finish}>Done ✓</button>
      </CookButtons>
    </div>
  );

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
          {listed.map((i, n) => [recipe.steps[i]!, i, n] as const).map(([s, i, n]) => (
            <li key={i} class={`card ${page.steps.includes(i) ? 'now' : ''}`}>
              <p class="step-head"><span class={`phase ${s.phase}`}>{s.work?.evening ? 'Evening before' : PHASE[s.phase]}</span> <b>{n + 1}. {s.title}</b>{s.timer_s && <span class="quiet"> · {clock(s.timer_s)}</span>}</p>
              <p class="lines"><StepText text={s.text} recipe={recipe} servings={servings} whole={wholeAt(recipe, along, i, servings, pan)} /></p>
              {skipped.includes(i) && <p class="quiet">Skipped: this meal leaves it out</p>}
              {page.steps.includes(i) ? <span class="quiet">You are here</span>
                : !s.work?.evening && <button class="link" aria-label={`Go to step ${n + 1}`} onClick={() => { if (skipped.includes(i)) setOpened([...opened, i]); update({ step: i, ...(!chosen.includes(i) && { finishOnly: false }) }); setView('step'); scrollTo(0, 0); }}>Go to this step</button>}
            </li>
          ))}
        </ol>
      )}
      {view === 'step' && <>
      {bar(at + 1)}
      <article class="step" aria-live="polite">
        <p class="step-head"><span class={`phase ${step.phase}`}>{PHASE[step.phase]}</span> <span class="quiet">{planned ? 'Page' : 'Step'} {at + 1} of {total}</span></p>
        {passed.map((i) => <p class="quiet" key={i}>Skipped, left out of this meal: {recipe.steps[i]!.title || `step ${i + 1}`} <button class="link" onClick={() => open(i)}>Show</button></p>)}
        {planned && waiting ? <Waiting page={page} recipe={recipe} servings={servings} place={place} next={coming && comingStep && { title: comingName!, text: <StepText text={comingStep.text.split('\n')[0]!} recipe={recipe} servings={servings} whole={wholeAt(recipe, along, coming.steps[0]!, servings, pan)} /> }} />
          : planned ? <Lines cooking={{ recipe, servings, amount, below, along, pan }} page={page} title={head ? head.title : 'Get ready'} place={place} started={started} used={(i, key) => () => update((now) => ({ used: tickOff(now.used, key, i) }))} /> : <>
        {step.title && <h1>{step.title}</h1>}
        <p class={`big ${step.text.length > 220 ? 'long' : ''}`}><StepText text={step.text} recipe={recipe} servings={servings} whole={whole} /></p>
        {step.timer_s && <StepTimer key={place(index)} step={place(index)} label={step.title || `Step ${index + 1}`} seconds={step.timer_s} />}
        </>}
        {extra.length > 0 && !waiting && <p class="quiet">Added to this meal: {extra.map((i) => `${itemAmount(recipe, i, servings)} ${recipe.names[i.key]}`).join(', ')}</p>}
        {!planned && items.length > 0 && (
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
        {!(planned && waiting) && nowAlong.map((a) => <CookAlong key={a.component_id} along={a} recipe={recipe} servings={servings} />)}
        {!(planned && waiting) && page.steps.map((i, n) => <Fragment key={i}>{atStep?.(i, last && n === page.steps.length - 1)}</Fragment>)}
        {last && along.map((a) => <PutAway key={a.component_id} along={a} />)}
        {page.steps.some((i) => recipe.steps[i]!.phase === 'store') && recipe.component && <><WeighCard recipe={recipe} servings={servings} open /><Storage component={recipe.component} /></>}
        {last && boxes && <section class="coming" aria-label="Next step"><p><b>Next: Fill the boxes</b></p></section>}
        {coming && comingStep && !(planned && waiting) && (
          <section class="coming" aria-label="Next step">
            <p><b>{!then || !(main || page.timer !== null) ? 'Next' : !planned ? (waiting ? 'When it rings' : 'Next') : `Next, ${then.left ? `at ${clock(then.left)} left` : 'when it rings'}${of === null || page.timer !== null ? '' : ` (${recipe.steps[of]!.title})`}`}: {comingName}</b>{comingStep.timer_s && <span> · {clock(comingStep.timer_s)}</span>}</p>
            <p><StepText text={comingStep.text.split('\n')[0]!} recipe={recipe} servings={servings} whole={wholeAt(recipe, along, coming.steps[0]!, servings, pan)} /></p>
            {waiting && <p>The page turns by itself then.</p>}
          </section>
        )}
        {!planned && [...new Set(page.steps.flatMap((i) => recipe.steps[i]!.components))].map((id) => <LinkedStorage key={id} id={id} />)}
      </article>
      </>}
      <Awake {...awake} />
      <CookButtons>
        {view === 'step' ? <>
          <button disabled={at === 0 && !(waiting && !own)} onClick={previous}>Back</button>
          <button class={(page.timer !== null && !own?.done) || (waiting && !main?.done) ? '' : 'primary'} onClick={goOn}>{last && !boxes ? 'Done ✓' : waiting && !main?.done ? 'Go on early' : 'Next'}</button>
        </> : <button class="primary whole" onClick={() => { setView('step'); scrollTo(0, 0); }}>Back to step {at + 1}</button>}
      </CookButtons>
    </div>
  );
}

/** One page of a planned recipe: short lines, the one with the timer last. An amount that can be changed stands in its line. */
function Lines({ cooking: { recipe, servings, amount, below, along = [], pan }, page, title, place, started, used }: { cooking: Pick<Cooking, 'recipe' | 'servings' | 'amount' | 'below' | 'along' | 'pan'>; page: Page; title: string; place: (i: number) => string; started: (i: number) => void; used: (i: number, key: string) => () => void }) {
  return (
    <>
      <h1>{title}</h1>
      <ol class="acts">
        {page.steps.flatMap((i) => {
          const step = recipe.steps[i]!;
          const whole = wholeAt(recipe, along, i, servings, pan);
          const cooks = (k: string) => i === stepsUsing(recipe, k)[0] || step.phase === 'cook_now' || step.phase === 'batch';
          const own = (k: string) => whole[k]?.part;
          const lines = step.text.split('\n');
          return lines.map((line, n) => {
            const items = stepKeys(line).flatMap((k) => recipe.items.find((x) => x.key === k && x.amount > 0) ?? []);
            return (
              <li key={`${i}/${n}`}>
                <div class="act"><StepText text={line} recipe={recipe} servings={servings} whole={whole} tap={(x) => !own(x.key) && amount?.(x, used(i, x.key), cooks(x.key))} /></div>
                {n === lines.length - 1 && step.work?.hint && <p class="quiet">{step.work.hint}</p>}
                {items.map((x) => <Fragment key={x.key}>
                  {own(x.key) && amount && <div class="use-row"><span class="use">{recipe.names[x.key]} for this meal</span>{amount(x, used(i, x.key), cooks(x.key))}</div>}
                  {below?.(x, used(i, x.key), cooks(x.key))}
                </Fragment>)}
                {n === lines.length - 1 && i === page.timer && <StepTimer key={place(i)} step={place(i)} label={step.title || 'Timer'} seconds={step.timer_s!} started={() => started(i)} />}
                {n === lines.length - 1 && step.work?.cues.map((c) => <p class="cue" key={c.left_s}><b>At {clock(c.left_s)} left:</b> {c.text}</p>)}
              </li>
            );
          });
        })}
      </ol>
    </>
  );
}

/** Of these steps the one whose timer rings last. null: none was started. */
const lastOf = (steps: number[], place: (i: number) => string) => steps.reduce<number | null>((best, i) => {
  const t = timerAt(place(i));
  return t && (best === null || t.end > timerAt(place(best))!.end) ? i : best;
}, null);
const freeFor = (min: number) => (min >= 90 ? `About ${+(min / 60).toFixed(1)} hours free` : `About ${Math.round(min)} minutes free`);
/** Nothing to do right now: until when, and what comes then. */
function Waiting({ page, recipe, servings, place, next }: { page: Page; recipe: Cookable; servings: number; place: (i: number) => string; next?: { title: string; text: ComponentChildren } }) {
  const then = page.then!;
  const of = lastOf(then.of, place);
  const main = of === null ? undefined : timerAt(place(of));
  const own = page.timer === null ? null : recipe.steps[page.timer]!;
  const mine = of === page.timer;
  const cues = own?.work?.cues ?? [];
  const now = cues.find((c) => timerAt(`${place(page.timer!)}/${c.left_s}`, true)?.done);
  if (!main) return null;
  const step = recipe.steps[of!]!;
  const left = (secondsLeft(main) - then.left) / 60;
  const until = then.left ? `at ${clock(then.left)} left` : 'when it rings';
  const words = now ? 'Now' : main.done ? 'Time is up' : page.wait !== 'stay' && left >= 2 ? freeFor(left) : then.left ? `Wait until ${clock(then.left)} left` : mine || !step.title ? 'Wait until it rings' : `Wait until the ${step.title.toLowerCase()} timer rings`;
  return (
    <>
      <h1>{words}</h1>
      {now && <p class="big">{now.text}</p>}
      {!now && page.wait === 'away' && <p>You can close this. The app reminds you.</p>}
      <ol class="acts">
        {own && <li><div class="act"><StepText text={own.text} recipe={recipe} servings={servings} /></div>{own.work?.hint && <p class="quiet">{own.work.hint}</p>}<StepTimer step={place(page.timer!)} label={own.title || 'Timer'} seconds={own.timer_s!} />
          {cues.filter((c) => c !== now).map((c) => <p class="cue" key={c.left_s}><b>At {clock(c.left_s)} left:</b> {c.text}</p>)}</li>}
        {!mine && !own && <li><div class="act"><b>{step.title}</b></div><StepTimer step={place(of!)} label={step.title || 'Timer'} seconds={step.timer_s!} /></li>}
      </ol>
      {next && <section class="card then" aria-label="What comes then"><p class="quiet">{until.replace(/^./, (c) => c.toUpperCase())}: <b>{next.title}</b></p><p>{next.text}</p><p class="quiet">The page turns by itself then.</p></section>}
    </>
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
                    <span class="name">{recipe.names[i.key]}{madeFrom(recipe, i) && <small class="note">{madeFrom(recipe, i)}</small>}{i.note && <small class="note">{noteFor(i.note, servings / recipe.base_servings)}</small>}</span>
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

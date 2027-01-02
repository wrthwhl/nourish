// The week and the day: what is planned, how it adds up, and what Claude suggests.
import { whyOff } from '../../shared/fit.ts';
import { Title, Turn } from './top.tsx';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Balance, ChangeView, DayView, MealView, PlanningView, WeekView } from '../../server/plan.ts';
import type { Dish } from '../../shared/dishes.ts';
import { formatFood } from '../../shared/amounts.ts';
import { TARGETS, addDays, today, type MealMacros, dayMacros, offTarget } from '../../shared/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import { barOf, clockNow, doneText, everyDay, howText, inShort, missingText, nextMeal, placeInDay, toBuyText } from '../../shared/today.ts';
import type { Nutrient, PlanChangeInput } from '../../shared/schema.ts';
import { ApiError, NEEDS, isOffline, post, reloadShown, send, useData, useDraft, useNet } from './data.ts';
import { NUTRIENT, NotCounted } from './macros.tsx';
import { ConfirmCard, Yesterday } from './confirm.tsx';
import { MealList, entriesOf, type Entry } from './meals.tsx';
import { LoggedLater } from './offline.tsx';
import { withWaiting } from './waiting.ts';
import { StepText } from './recipe.tsx';
import { offerUndo } from './undo.tsx';
import { TakeCard } from './supplements.tsx';
import { Notice, openTalk, type TalkData } from './talk.tsx';
import { LateTasks } from './task.tsx';
import { RestOf } from './along.tsx';
import { NextMore, SoFar, ThawRow, TonightRow, useAhead } from './today.tsx';
import { Fixes } from './fixes.tsx';
import { UseUp, useToUse } from './unplanned.tsx';
import { Link, goUp, swap, weekPath } from './nav.tsx';

const format = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o });
  return (date: string) => f.format(new Date(`${date}T12:00:00Z`));
};
export const longDate = format({ weekday: 'long', day: 'numeric', month: 'long' });
export const shortDate = format({ weekday: 'short', day: 'numeric', month: 'short' });
export const dayMonth = format({ day: 'numeric', month: 'short' });
const weekday = format({ weekday: 'short' });
const number = format({ day: 'numeric' });
export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const amountText = (m: MealView, key: string) => {
  const it = m.recipe.items.find((i) => i.key === key)!;
  return formatFood(it.amount, it.unit, !!it.component_id) + (it.state === 'as_sold' ? '' : ` ${it.state}`);
};

/** Saves changes to the plan and says what went wrong. `busy` is also true without internet, `sending` is not.
 * `later` keeps a change on the phone when there is no internet. Without it, the change needs internet. */
/** "today" or "on Fri 2 Jan". */
export const onDay = (date: string) => (date === today() ? 'today' : `on ${shortDate(date)}`);

export function useChange(...reload: string[]) {
  const [message, setMessage] = useState('');
  const [sending, setBusy] = useState(false);
  const { offline } = useNet();
  const run = async (path: string, body: object, later?: () => void, done?: (answer: unknown) => void): Promise<boolean | 'later'> => {
    setBusy(true);
    setMessage('');
    try {
      if (isOffline()) throw new ApiError(0, NEEDS);
      const answer = await post(path, body, reload);
      done?.(answer);
      return true;
    } catch (e) {
      let problem = e as Error;
      if (later && e instanceof ApiError && e.status === 0) {
        try {
          later();
          return 'later';
        } catch (x) {
          problem = x as Error;
        }
      }
      setMessage(problem.message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const change = async (...changes: PlanChangeInput[]) => (await run('plan', { changes })) === true;
  /** The same, and offers Undo for a few seconds. `text` says what was done. */
  const changeUndo = async (text: string, ...changes: PlanChangeInput[]) => (await run('plan', { changes }, undefined, (answer) => offerUndo(text, Promise.resolve(true), async () => {
    try {
      await send('plan', { changes: (answer as { undo: PlanChangeInput[] }).undo });
    } catch (e) {
      return `Not undone: ${(e as Error).message}`;
    }
    await reloadShown().catch(() => {});
  }))) === true;
  return { message, busy: sending || offline, sending, run, change, changeUndo };
}

const has = (m: MealMacros, n: Nutrient) => (m.gaps.some((g) => g.nutrients.includes(n)) ? '≥ ' : m.estimated ? '~ ' : '');
export const shown = (m: MealMacros, n: Nutrient) => `${has(m, n)}${Math.round(m.totals[n])}`;
export const range = (min: number | null, max: number | null) => (min === null ? `up to ${max}` : max === null ? `from ${min}` : `${min}–${max}`);

// ---------- week ----------

export function PlanPage({ date }: { date?: string }) {
  const { data: week, error } = useData<WeekView>(weekPath(date));
  const { data: planning } = useData<PlanningView>('planning');
  const now = today();
  if (!week) return <><Title>Plan</Title><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const dates = `${dayMonth(week.from)} – ${dayMonth(addDays(week.from, 6))}`;
  const thisWeek = week.days.some((d) => d.date === now);
  const waiting = fitting(planning?.changes).length;
  const daily = everyDay(week.days.map((d) => d.meals.filter(isDish).map((m) => m.recipe.title)));
  return (
    <>
      <Turn what="Week" before={`/plan/${addDays(week.from, -7)}`} after={`/plan/${addDays(week.from, 7)}`} title={thisWeek ? 'This week' : dates} small={thisWeek ? dates : undefined} />
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      <ConfirmCard meals={week.open} reload={[weekPath(week.from)]} folded />
      <Suggestions changes={week.changes} reload={weekPath(week.from)} />
      {daily.length > 0 && <p class="quiet daily">Every day: {daily.join(', ')}</p>}
      <ul class="rows days">
        {week.days.map((d) => (
          <li key={d.date} class={d.date === now ? 'today' : ''}>
            <Link to={`/day/${d.date}`}>
              <span class="when">{weekday(d.date)} {number(d.date)} <small>{[d.date === now && 'today', d.type].filter(Boolean).join(', ')}</small></span>
              <span class="what">
                <Meals day={d} daily={daily} />
                {d.tasks.some((t) => t.status === 'open') && <span class="sum">{d.tasks.filter((t) => t.status === 'open').map((t) => (t.time ? `${timeText(t)} ${t.title}` : t.title)).join(' · ')}</span>}
              </span>
              {d.meals.length > 0 && <span class="sums"><Sum day={d} n="kcal" /><Sum day={d} n="protein_g" /></span>}
            </Link>
          </li>
        ))}
      </ul>
      <div class="row">
        <Link to="/targets" class="link">Targets and rules{waiting > 0 && ` (${waiting} suggested)`}</Link>
        <Link to={`/log/${week.from}`} class="link">Look back</Link>
        {!thisWeek && <button class="link" onClick={() => swap('/plan')}>This week</button>}
      </div>
      <ByClaude key={week.from} page={`plan/${week.from}`} reload={weekPath(week.from)} />
    </>
  );
}

/** Names the dishes. Coffee, smoothie and the like only count in the numbers, so the week fits on the screen. */
const isDish = (m: MealView) => !!(m.recipe_id || m.estimate);
function Meals({ day, daily }: { day: DayView; daily: string[] }) {
  if (!day.meals.length) return <span class="quiet">Nothing planned</span>;
  const dishes = day.meals.filter(isDish);
  if (!dishes.length) return <span class="dish">{day.meals.map((m) => m.recipe.title).join(', ')}</span>;
  const own = dishes.filter((m) => !daily.includes(m.recipe.title));
  return <>{(own.length ? own : dishes).map((m) => <span class="dish" key={m.id}>{m.recipe.title}</span>)}</>;
}

/** How far a value is on its way to the target zone. Decoration: the numbers say the same. */
export function Bar({ value, min, max }: { value: number; min: number | null; max: number | null }) {
  const bar = barOf(value, min, max);
  return bar && <span class="bar" aria-hidden="true"><i class="zone" style={{ left: `${bar.from}%`, width: `${bar.to - bar.from}%` }} /><i style={{ width: `${bar.value}%` }} /></span>;
}
function Sum({ day, n }: { day: DayView; n: 'kcal' | 'protein_g' }) {
  const c = day.checks.find((x) => x.nutrient === n);
  return (
    <span class="sum">
      <span class="numbers"><span>{shown(day.macros, n)} {n === 'kcal' ? 'kcal' : 'g protein'}</span> {c && c.state !== 'ok' && <b>{gapText(c)}</b>}</span>
      {c && <Bar value={day.macros.totals[n]} min={c.min} max={c.max} />}
    </span>
  );
}
type Check = DayView['checks'][number];
export const gapText = (c: Check) => (c.state === 'over' ? `${c.value - c.max!} over` : c.state === 'under' ? `${c.at_least ? 'up to ' : ''}${c.min! - c.value} under` : 'ok');
/** Known to be off. With something not counted, too little may still be enough. */
export const isOff = (c?: Check) => !!c && (c.state === 'over' || (c.state === 'under' && !c.at_least));

// ---------- day ----------

export function DayPage({ date, turn }: { date: string; turn?: (by: 1 | -1) => void }) {
  const path = weekPath(date);
  const { data: saved, error } = useData<WeekView>(path);
  const week = saved && withWaiting(saved);
  const { data: talk } = useData<TalkData>('talk');
  const { message, busy, sending, change, changeUndo } = useChange(path);
  const [whole, setWhole] = useState(false);
  const [retime, setRetime] = useState<{ from: number; to: number; time: string; hint: string }>();
  const askRef = useRef<HTMLFormElement>(null);
  useEffect(() => askRef.current?.scrollIntoView({ block: 'center' }), [retime?.from, retime?.to]);
  const ahead = useAhead(date === today(), saved);
  const suggested = fitting(week?.changes).filter((c) => c.dates.includes(date));
  const toUse = useToUse(ahead?.unplanned ?? [], suggested);
  const day = week?.days.find((d) => d.date === date);
  if (!week || !day) return <><Back to="/plan" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const now = date === today();
  // What Claude noticed has its own card on Today.
  const noticed = now ? talk?.notice?.change?.id : undefined;
  const changes = suggested.filter((c) => c.id !== noticed);
  const spoken = now && talk?.notice?.change?.current ? talk.notice.change : undefined;
  /** What can wait for a tap. Together they are one line, so the list of the day stays on the first screen. */
  const questions = [...(spoken ? [spoken] : []), ...changes].map(titleOf).concat(now && toUse.title ? [toUse.title] : []);
  const asked = (
    <>
      {spoken && <Notice reload={[path]} />}
      <Suggestions changes={changes} reload={path} />
      {now && <UseUp of={toUse} reload={[path, 'today']} />}
    </>
  );
  // In the evening what tomorrow needs comes first, so tasks of past days go below the list.
  const evening = now && clockNow() >= '18:00';
  const old = now && <LateTasks tasks={week.late} reload={path} />;
  const byClaude = new Set(week.by_claude);
  const entries = entriesOf(day);
  const next = now ? nextMeal(day.meals) : undefined;
  const isDone = (e: Entry) => (e.task ? e.task.status !== 'open' : !!e.meal.eaten);
  const done = now ? entries.filter(isDone) : [];
  const folded = done.length > 0 && !whole;
  const list = folded ? entries.filter((e) => !isDone(e)) : entries;
  const reorder = (from: number, to: number, time?: string) => {
    const order = entries.toSpliced(from, 1).toSpliced(to, 0, entries[from]!);
    return changeUndo(`Moved: ${entries[from]!.title}`, ...order.flatMap((e, i): PlanChangeInput[] => {
      const position = i + 1;
      const timed = e === entries[from] ? time : undefined;
      if (e.task) return e.position === position && !timed ? [] : [{ kind: 'task', id: e.id, base_version: e.task.version, data: { position, ...(timed && { time: timed }) } }];
      return [
        ...(e.position === position ? [] : [{ kind: 'meal' as const, id: e.id, base_version: e.meal.version, data: { position } }]),
        ...(timed ? [{ kind: 'meal_time' as const, id: e.id, base_version: e.meal.time!.version, data: { time: timed } }] : []),
      ];
    }));
  };
  /** Dragged past a time it no longer fits: ask for the new time first. */
  const move = async (from: number, to: number) => {
    const e = entries[from]!;
    const others = entries.toSpliced(from, 1);
    const after = others.slice(0, to).findLast((o) => o.time?.time);
    const before = others.slice(to).find((o) => o.time?.time);
    if (e.time?.time && ((after && after.time!.time! > e.time.time) || (before && before.time!.time! < e.time.time))) {
      setRetime({ from, to, time: '', hint: [after && `after ${after.time!.time}`, before && `before ${before.time!.time}`].filter(Boolean).join(' and ') });
      return false;
    }
    return reorder(from, to);
  };
  const set = (data: object) => change({ kind: 'day', id: date, base_version: day.version, data });
  const type = <DayType key={date} type={day.type} busy={busy} set={(type) => changeUndo(type === 'gym' ? 'Now a gym day' : 'Now a rest day', { kind: 'day', id: date, base_version: day.version, data: { type } })} />;
  return (
    <>
      {!now && <Back to={`/plan/${week.from}`} />}
      <Turn what="Day" turn={turn} before={`/day/${addDays(date, -1)}`} after={`/day/${addDays(date, 1)}`} title={now ? 'Today' : longDate(date)} small={now ? shortDate(date) : undefined}>{now && day.type && type}</Turn>
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {!(now && day.type) && type}
      {message && <p class="bad" role="alert">{message}</p>}
      {now && day.meals.length > 0 && <SoFar day={day} />}
      {now && <Yesterday meals={week.open} reload={[path]} />}
      {now && !spoken && <Notice reload={[path]} />}
      {questions.length > 1 ? <Fold title={`${questions.length} questions`} text={questions.join(' · ')}>{asked}</Fold> : asked}
      {now && day.meals.filter((m) => m.eaten?.status === 'eaten' && m.eaten.version > 0).map((m) => <RestOf key={m.id} id={m.id} reload={[path, 'today']} />)}
      {now && <Fixes reload={[path, 'today']} />}
      {!evening && old}
      <TakeCard key={date} day={day} reload={path} />
      {retime && entries[retime.from] && (
        <form class="ask" ref={askRef} onSubmit={async (e) => {
          e.preventDefault();
          if (retime.time && (await reorder(retime.from, retime.to, retime.time))) setRetime(undefined);
        }}>
          <p><b>{entries[retime.from]!.title}</b> is at {entries[retime.from]!.time!.time}. What is the new time, {retime.hint}?</p>
          <div class="row"><input type="time" required aria-label="New time" value={retime.time} onInput={(e) => setRetime({ ...retime, time: e.currentTarget.value })} />
            <button class="primary" disabled={busy}>Move</button><button type="button" class="link" onClick={() => setRetime(undefined)}>Leave it</button></div>
        </form>
      )}
      {done.length > 0 && <p class="done-line"><button class="link" aria-expanded={whole} onClick={() => setWhole(!whole)}>{whole && 'Hide '}{doneText(done.map((e) => (e.task ? e.task.status : e.meal!.eaten!.status)))}</button></p>}
      <MealList entries={list} next={now ? { id: next?.id, more: next && <NextMore meal={next} takes={ahead?.takes?.[next.id]} /> } : undefined} more={[...(ahead?.evening ?? []).map((t) => <TonightRow key={t.key} tonight={t} />), ...(ahead?.thaw ?? []).map((t) => <ThawRow key={t.lot_id} thaw={t} reload={path} />)]} reload={path} confirm={date <= today()} busy={sending}
        move={(from, to) => { const at = placeInDay(entries.map((e) => e.id), list.map((e) => e.id), from, to); return move(at.from, at.to); }}
        info={(m) => <>{m.eaten && <b>{m.eaten.status === 'eaten' ? 'Eaten' : 'Skipped'}{m.eaten.version === 0 && ', not sent yet'} · </b>}{shown(m.macros, 'kcal')} kcal · {shown(m.macros, 'protein_g')} g protein{!m.eaten && m.id !== next?.id && ahead?.how[m.id] && ` · ${howText(ahead.how[m.id]!, m.time?.start_min, ahead.takes?.[m.id])}`}{m.estimate && ' · estimate'}{byClaude.has(m.id) && ' · by Claude'}{day.take.some((d) => !d.intake && d.with?.id === m.id) && ` · take ${day.take.filter((d) => !d.intake && d.with?.id === m.id).map((d) => d.name).join(', ')}`}{!m.eaten && missingText(ahead?.lacks[m.id]).map((t) => <span class="note bad" key={t}>{t}</span>)}{!m.eaten && toBuyText(ahead?.lacks[m.id], '', onDay).map((t) => <span class="note" key={t}>{t}</span>)}{!m.eaten && ahead?.late.find((l) => l.meal_id === m.id)?.foods.map((f) => <span class="note" key={f.name}>{f.name} is past its date by then</span>)}</>}
        add={<>{date <= today() && <Link to={`/day/${date}/ate`}>+ Ate something</Link>}<Link to={`/day/${date}/new`}>+ Meal</Link><Link to={`/day/${date}/task`}>+ Task</Link></>} />
      {evening && old}
      <LoggedLater date={date} />
      {day.meals.length > 0 && <DayTotal day={saved.days.find((d) => d.date === date)!} />}
      {date >= today() && !suggested.length && day.meals.some((m) => !m.eaten) && offTarget(day.checks).length > 0 && <IntoTarget day={day} ask={!!talk?.ready} />}
      <NoteCard field={`day/${date}`} title="Note for the day" value={day.note} save={(note) => set({ note })} />
      <ByClaude key={date} page={`plan/${week.from}`} reload={path} date={date} />
    </>
  );
}

const HOLD = 600; // ms

/** Changes the targets of the day, so a set type only switches after a long press. */
function DayType({ type, busy, set }: { type: DayView['type']; busy: boolean; set: (type: 'gym' | 'rest') => unknown }) {
  const timer = useRef<number | undefined>(undefined);
  const switched = useRef(false);
  const [holding, setHolding] = useState(false);
  const [hint, setHint] = useState(false);
  const stop = () => { clearTimeout(timer.current); setHolding(false); };
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!type) return (
    <div class="choice" role="group" aria-label="Kind of day">
      <button disabled={busy} onClick={() => set('gym')}>Gym day</button>
      <button disabled={busy} onClick={() => set('rest')}>Rest day</button>
    </div>
  );
  const other = type === 'gym' ? 'rest' : 'gym';
  const change = () => { stop(); setHint(false); switched.current = true; set(other); };
  return (
    <div class="choice">
      <button class={`hold ${holding ? 'holding' : ''}`} style={{ '--hold': `${HOLD}ms` }} disabled={busy} aria-label={`${type === 'gym' ? 'Gym' : 'Rest'} day. Change to ${other} day`}
        onPointerDown={(e) => { if (e.button) return; switched.current = false; setHolding(true); timer.current = window.setTimeout(change, HOLD); }}
        onPointerUp={stop} onPointerLeave={stop} onPointerCancel={stop} onContextMenu={(e) => e.preventDefault()}
        onClick={(e) => {
          // Keyboard and screen reader: no accidental taps there, so switch at once.
          if (e.detail === 0) change();
          else if (!switched.current) setHint(true);
        }}><span>{type === 'gym' ? 'Gym day' : 'Rest day'}</span></button>
      {hint && <small class="quiet" role="status">Hold to change to {other} day</small>}
    </div>
  );
}

export const Back = ({ to }: { to: string }) => <button class="back" onClick={() => goUp(to)}>‹ Back</button>;

function DayTotal({ day }: { day: DayView }) {
  const m = day.macros;
  const eaten = day.meals.filter((x) => x.eaten?.status === 'eaten');
  // Only while something is still to come.
  const soFar = eaten.length > 0 && day.meals.some((x) => !x.eaten) ? dayMacros(eaten.map((x) => x.macros)) : null;
  return (
    <section class="card">
      <h2>Day total</h2>
      <div class="scroll"><table class="checks">
        {soFar && <tr class="quiet"><td></td><td>Eaten</td><td>All day</td><td>Target</td></tr>}
        {(Object.keys(NUTRIENT) as Nutrient[]).map((n) => {
          const c = day.checks.find((x) => x.nutrient === n);
          return (
            <tr key={n}>
              <th scope="row">{NUTRIENT[n][0]} <small>{NUTRIENT[n][1]}</small></th>
              {soFar && <td>{shown(soFar, n)}</td>}
              <td>{shown(m, n)}</td>
              <td class="quiet">{c && range(c.min, c.max)}{soFar && c && c.state !== 'ok' && <small class={isOff(c) ? 'off' : ''}>{gapText(c)}</small>}</td>
              {!soFar && <td class={`gap ${isOff(c) ? 'off' : 'quiet'}`}>{c && gapText(c)}</td>}
            </tr>
          );
        })}
      </table></div>
      {day.meals.some((x) => x.eaten?.status === 'skipped') && <p class="quiet">Without skipped meals.</p>}
      {!day.type && <p class="quiet">Choose gym or rest day to see the targets.</p>}
      {day.type && !day.target && <p class="quiet">No targets for a {day.type} day yet. <Link to="/targets">Set targets</Link></p>}
      {m.sodium.length > 0 && <p class="quiet">Most sodium from: {m.sodium.map((s) => `${s.name} ${Math.round(s.sodium_mg)} mg`).join(', ')}</p>}
      {m.estimated && <p class="quiet">Contains an estimate: {day.meals.filter((x) => x.estimate).map((x) => x.recipe.title).join(', ')}</p>}
      <NotCounted gaps={m.gaps} />
    </section>
  );
}

const SHORT: Record<Check['nutrient'], string> = { kcal: 'kcal', protein_g: 'g protein', fat_g: 'g fat', carbs_g: 'g carbs' };
/** A day outside its targets: other amounts, if small ones are enough. Otherwise Claude can be asked. */
function IntoTarget({ day, ask }: { day: DayView; ask: boolean }) {
  const path = weekPath(day.date);
  const { data: found } = useData<{ fix: Balance | null }>(`balance/${day.date}`);
  const { message, busy, changeUndo } = useChange(path, `balance/${day.date}`);
  const offline = useNet().offline;
  if (!found) return null;
  const data = found.fix;
  const off = whyOff(day);
  if (!data) return <>{off && <p class="quiet">Doesn’t fit the targets: {off.line}</p>}{ask && !offline ? <p><button class="link" onClick={() => openTalk(`${longDate(day.date)} is ${offTarget(day.checks).map((c) => `${Math.abs(c.value - (c.state === 'over' ? c.max! : c.min!))} ${SHORT[c.nutrient]} ${c.state}`).join(', ')}. What would bring it into the target?`)}>Ask Claude what would help</button></p> : null}</>;
  return (
    <section class="into">
      <h2>Small changes bring it into the target</h2>
      {message && <p class="bad" role="alert">{message}</p>}
      <ul class="rows">
        {data.lines.map((l) => <li key={l.key}><span class="name">{l.food}<small class="quiet">{l.meal}</small></span><span><b>{l.now}</b> <small class="quiet">instead of {l.was}</small></span></li>)}
      </ul>
      <p><button class="link" disabled={busy} onClick={() => changeUndo('Amounts changed', ...data.changes)}>Use these amounts</button></p>
    </section>
  );
}

/** Nothing there yet: one line instead of an empty card. */
export const Add = ({ what, open }: { what: string; open: () => void }) => <p class="add-row"><button onClick={open}>+ {what}</button></p>;

export function NoteCard({ field, title, value, save }: { field: string; title: string; value: string; save: (v: string) => Promise<boolean> }) {
  const [draft, setDraft] = useDraft<string | undefined>(`${field}/note`, undefined);
  if (!value && draft === undefined) return <Add what={title} open={() => setDraft('')} />;
  return (
    <section class="card">
      <h2>{title}</h2>
      {draft === undefined ? (
        <div class="editable"><div class="text">{value}</div><button class="link" aria-label={`Edit ${title.toLowerCase()}`} onClick={() => setDraft(value)}>Edit</button></div>
      ) : (
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (draft === value || (await save(draft))) setDraft(undefined);
        }}>
          <textarea aria-label={title} rows={Math.max(3, Math.ceil(draft.length / 38))} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
          <button class="primary">Save</button> <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
        </form>
      )}
    </section>
  );
}

// ---------- suggestions ----------

/** A suggestion the plan has moved on from is no question for anybody. It comes back if the change that did it is undone. */
export const fitting = (changes: ChangeView[] = []) => changes.filter((c) => c.current);
const titleOf = (c: ChangeView) => inShort(c.meals, c.other);

/** A suggestion in one line, opened with a tap. */
export const Fold = ({ title, text, children }: { title: string; text?: string; children: ComponentChildren }) => (
  <details class="card suggestion fold">
    <summary><span class="name"><b>{title}</b>{text && <small class="note">{text}</small>}</span><span class="look" aria-hidden="true" /></summary>
    {children}
  </details>
);

/** Right after accepting a suggestion. Later it is under "Changed by Claude". */
export const offerBack = (c: ChangeView, reload: string[]) => offerUndo('Changed as suggested', Promise.resolve(true), async () => {
  try {
    await post(`plan-changes/${c.id}/undo`, {}, reload);
  } catch (e) {
    return `Not undone: ${(e as Error).message}`;
  }
});

/** Open suggestions. */
export function Suggestions({ changes, reload }: { changes: ChangeView[]; reload: string }) {
  const { message, busy, run } = useChange(reload);
  const act = async (c: ChangeView, action: string) => {
    if ((await run(`plan-changes/${c.id}/${action}`, {})) && action === 'accept') offerBack(c, [reload]);
  };
  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {fitting(changes).map((c) => (
        <Fold key={c.id} title={titleOf(c)} text={c.reason}>
          {c.other.map((o) => <p key={o}>{o}</p>)}
          <Suggested change={c} />
          <div class="row">
            <button class="primary" disabled={busy} onClick={() => act(c, 'accept')}>Accept</button>
            <button class="link" disabled={busy} onClick={() => act(c, 'decline')}>Decline</button>
          </div>
        </Fold>
      ))}
    </>
  );
}

/** What a suggestion would change: foods, steps and the totals of the days. */
export const Suggested = ({ change: c }: { change: ChangeView }) => (
  <>
    {c.current ? c.meals.map((m) => <Compare key={m.id} {...m} />) : <p class="bad">The plan has changed since, so this no longer fits. Ask Claude for a new suggestion.</p>}
    {c.days.map((d) => <Effect key={d.date} {...d} />)}
  </>
);

/** What Claude changed, with Undo. Only loaded when it is opened. `date`: only what touches that day. */
export function ByClaude({ page, reload, date }: { page: string; reload: string; date?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details class="card" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Changed by Claude or the app</summary>
      {open && <Done path={`changes/${page}`} reload={reload} date={date} />}
    </details>
  );
}
function Done({ path, reload, date }: { path: string; reload: string; date?: string }) {
  const { data, error } = useData<ChangeView[]>(path);
  const { message, busy, run } = useChange(reload, path);
  const list = data?.filter((c) => !date || c.dates.includes(date));
  return (
    <>
      {(message || error) && <p class="bad" role="alert">{message || error}</p>}
      {!list ? !error && <p class="quiet">Loading…</p> : !list.length && <p class="quiet">Nothing that can still be undone.</p>}
      {list?.map((c) => (
        <div class="field" key={c.id}>
          <div>{c.reason} <small class="quiet">{[...c.dates.map(shortDate), ...c.other].join(' · ')}</small></div>
          <button class="link" disabled={busy} onClick={() => run(`plan-changes/${c.id}/undo`, {})}>Undo</button>
        </div>
      ))}
    </>
  );
}

const lines = (m: MealView | null) => {
  if (!m) return new Map<string, string>();
  type Item = MealView['recipe']['items'][number];
  const name = (i: Item) => m.recipe.names[i.key]!;
  // Nobody weighs cooked chicken raw: then it says that this is its weight before cooking.
  const text = (i: Item) => (i.component_id && (i.state === 'raw' || i.state === 'dry') && i.unit === 'g' ? `${name(i)}, ${amountText(m, i.key)} weight` : `${amountText(m, i.key)} ${name(i)}`);
  const out = new Map(m.recipe.items.filter((i) => i.amount > 0).map((i) => [i.key, text(i)]));
  if (m.estimate) out.set('/estimate', `Estimate: ${shown(m.macros, 'kcal')} kcal, ${shown(m.macros, 'protein_g')} g protein`);
  if (m.note) out.set('/note', `Note: ${m.note}`);
  return out;
};

/** Only what differs. A new or removed meal is shown in full. */
function Compare({ date, before, after }: ChangeView['meals'][number]) {
  const [a, b] = [lines(before), lines(after)];
  const keys = [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k));
  // Another dish: only what is in each, not what is not.
  const other = !!before && !!after && before.recipe_id !== after.recipe_id;
  const meal = after ?? before;
  const same = before && after;
  const head = (m: MealView) => [m.recipe.title, ...(same && before.date !== after.date ? [shortDate(m.date)] : []), ...(same && before.role !== after.role ? [m.role] : [])].join(', ');
  const renamed = same && head(before) !== head(after);
  const steps = after?.own_steps === 'used' && after.recipe.steps.length ? after.recipe.steps : null;
  return (
    <div>
      <b>{same ? `${meal!.recipe.title}, ${shortDate(date)}` : `${after ? 'New' : 'Remove'}: ${meal!.role}, ${shortDate(date)}`}</b>
      <div class="compare">
        {([['Now', before, a], ['Suggested', after, b]] as const).map(([title, m, text]) => (
          <div key={title} class={title === 'Suggested' ? 'new' : ''}>
            <h3>{title}</h3>
            {!m && <p>{title === 'Now' ? 'Not planned' : 'Removed'}</p>}
            {m && (!same || renamed) && <p>{head(m)}</p>}
            {m && keys.filter((k) => !other || text.has(k)).map((k) => <p key={k}>{text.get(k) ?? `no ${(text === a ? after : before)?.recipe.names[k] ?? (k === '/note' ? 'note' : 'estimate')}`}</p>)}
            {same && !renamed && !keys.length && <p class="quiet">{steps ? 'Same food' : 'Same food, other place in the day'}</p>}
          </div>
        ))}
      </div>
      {steps && (
        <details class="new-steps">
          <summary>New steps ({steps.length})</summary>
          <ol>{steps.map((s, i) => <li key={i}>{s.title && <b>{s.title}. </b>}<StepText text={s.text} recipe={after!.recipe} servings={after!.servings} /></li>)}</ol>
        </details>
      )}
    </div>
  );
}

function Effect({ date, before, after }: ChangeView['days'][number]) {
  const off = whyOff(after);
  const rows = TARGETS.filter(([n]) => Math.round(before.macros.totals[n]) !== Math.round(after.macros.totals[n]));
  if (!rows.length && before.type === after.type) return null;
  const open = [...new Set([before, after].flatMap((d) => d.macros.gaps).filter((g) => rows.some(([n]) => g.nutrients.includes(n))).map((g) => g.name))];
  return (
    <><div class="scroll"><table class="checks effect" aria-label={`Effect on ${shortDate(date)}`}>
      <tr><th scope="col">{shortDate(date)}</th><td class="quiet">Now</td><td class="quiet">Then</td><td class="quiet">Target</td></tr>
      {rows.map(([n]) => {
        const c = after.checks.find((x) => x.nutrient === n);
        return (
          <tr key={n}>
            <th scope="row">{NUTRIENT[n][0]} <small>{NUTRIENT[n][1]}</small></th><td>{shown(before.macros, n)}</td>
            <td><b>{shown(after.macros, n)}</b></td><td class="quiet">{c && range(c.min, c.max)}{isOff(c) && <small class="off">{gapText(c!)}</small>}</td>
          </tr>
        );
      })}
    </table></div>
    {open.length > 0 && <p class="quiet">≥ means at least. Not counted: {open.join(', ')}</p>}
    {off && <p class="quiet">{shortDate(date)} doesn’t fit the targets: {off.line}</p>}</>
  );
}

// ---------- new meal ----------

const ROLES = ['Breakfast', 'Coffee', 'Smoothie', 'Lunch', 'Dinner', 'Dessert', 'Snack'];

export const withArticle = (role: string) => `${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${role.toLowerCase()}`;

/** Dishes with what they bring, and whether the food for them is at home. `instead`: the meal that would be replaced. */
export function Dishes({ date, instead, now, busy, pick }: { date: string; instead?: string; /** Leaves this one out. */ now?: string | null; busy: boolean; pick: (d: Dish) => void }) {
  const { data, error } = useData<Dish[]>(`dishes/${date}${instead ? `?instead=${instead}` : ''}`);
  if (!data) return <p class={error ? 'bad' : 'quiet'}>{error ?? 'Loading…'}</p>;
  const list = data.filter((d) => d.id !== now);
  const groups = [['At home', list.filter((d) => !d.missing.length)], ['Something is missing', list.filter((d) => d.missing.length)]] as const;
  const at = (d: Dish, n: Nutrient) => `${d.macros.gaps.some((g) => g.nutrients.includes(n)) ? '≥ ' : ''}${Math.round(d.macros.totals[n])}`;
  return (
    <>
      {groups.map(([title, dishes]) => dishes.length > 0 && (
        <section key={title}>
          <h3>{title}</h3>
          <ul class="rows pick dishes">
            {dishes.map((d) => (
              <li key={d.id}><button disabled={busy} onClick={() => pick(d)}>
                {d.title}
                <small>{at(d, 'kcal')} kcal · {at(d, 'protein_g')} g protein</small>
                {d.missing.length > 0 && <small>Missing: {d.missing.join(', ')}</small>}
                {d.unsure.length > 0 && <small>Not in your pantry list: {d.unsure.join(', ')}</small>}
              </button></li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

export function NewMeal({ date }: { date: string }) {
  const { data: week } = useData<WeekView>(weekPath(date));
  const { message, busy, change, changeUndo } = useChange(weekPath(date));
  const [role, setRole] = useDraft(`new/${date}/role`, 'Dinner');
  /** What was picked, while the app asks about the meal that is there already. */
  const [asked, setAsked] = useState<object>();
  const there = week?.days.find((d) => d.date === date)?.meals.find((m) => !m.eaten && m.role.toLowerCase() === role.trim().toLowerCase());
  const save = async (data: object, instead?: MealView) => {
    const id = newId();
    const meal = { kind: 'meal' as const, id, data: { date, role: role.trim(), ...(instead && { position: instead.position }), ...data } };
    const ok = instead ? await changeUndo(`Replaced: ${instead.recipe.title}`, { kind: 'meal', id: instead.id, base_version: instead.version, data: null }, meal) : await change(meal);
    if (ok) swap(`/meal/${id}`);
  };
  const add = (data: object) => (!role.trim() ? undefined : there ? setAsked(data) : save(data));
  return (
    <>
      <Back to={`/day/${date}`} />
      <h1>New meal, {shortDate(date)}</h1>
      {message && <p class="bad" role="alert">{message}</p>}
      {asked && there ? (
        <section class="ask">
          <p><b>{longDate(date)} already has {withArticle(there.role)}:</b> {there.recipe.title}</p>
          <div class="confirm">
            <button disabled={busy} onClick={() => save(asked, there)}>Replace it</button>
            <button disabled={busy} onClick={() => save(asked)}>Have both</button>
            <button class="link" onClick={() => setAsked(undefined)}>Cancel</button>
          </div>
        </section>
      ) : (
        <>
          <div class="choice" role="group" aria-label="Which meal">
            {ROLES.map((r) => <button key={r} aria-pressed={role === r} onClick={() => setRole(r)}>{r}</button>)}
          </div>
          <label class="field wide">Name<input value={role} onInput={(e) => setRole(e.currentTarget.value)} /></label>
          <h2 style={{ marginTop: '16px' }}>What is it?</h2>
          <ul class="rows pick">
            <li><button disabled={busy} onClick={() => add({})}>Just ingredients</button></li>
            <li><button disabled={busy} onClick={() => add({ estimate: {} })}>Estimate <small class="quiet">eating out, no recipe</small></button></li>
          </ul>
          <Dishes date={date} busy={busy} pick={(d) => add({ recipe_id: d.id })} />
        </>
      )}
    </>
  );
}

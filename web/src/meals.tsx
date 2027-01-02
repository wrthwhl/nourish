// The meals and tasks of one day: tap the circle or swipe to confirm, drag the handle to change the order.
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { DayView, MealView } from '../../server/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import type { Task } from '../../shared/schema.ts';
import { useConfirm, type Ticked } from './confirm.tsx';
import { load, post, useNet } from './data.ts';
import { feel } from './feel.ts';
import { Link } from './nav.tsx';
import { useChange } from './plan.tsx';
import { offerUndo } from './undo.tsx';
import { afterTicks, atOnce, forgetWaiting, isOnItsWay, isSending } from './waiting.ts';

/** No steps, but enough ingredients to want the list open. Not for a coffee with milk. */
export const makes = (m: MealView) => m.recipe.items.filter((i) => i.amount > 0).length > 2;

export const ticked = (m: MealView): Ticked => ({ title: m.recipe.title, date: m.date, version: m.version });

const FAR = 90; // px to swipe before it counts
const FLICK = { px: 40, ms: 250 }; // a quick one may be shorter

/** One row of the day: a meal or a task. */
export type Entry = { id: string; position: number; title: string; time: { time: string | null; exact: boolean } | null } & ({ meal: MealView; task?: undefined } | { task: Task; meal?: undefined });
export const entriesOf = (day: DayView): Entry[] => [
  ...day.meals.map((meal): Entry => ({ id: meal.id, position: meal.position, title: meal.recipe.title, time: meal.time, meal })),
  ...day.tasks.map((task): Entry => ({ id: task.id, position: task.position, title: task.title, time: task, task })),
].sort((a, b) => a.position - b.position);

/** Takes reminders for something ticked off the phone's screen. */
export async function clearNotifications(start: string) {
  const r = await navigator.serviceWorker?.getRegistration();
  for (const n of (await r?.getNotifications()) ?? []) if (n.tag.startsWith(start)) n.close();
}

type Props = { entries: Entry[]; reload: string; /** Not for days still to come: their meals can only be skipped. */ confirm: boolean; busy: boolean; move: (from: number, to: number) => Promise<boolean>; info: (m: MealView) => ComponentChildren; add: ComponentChildren; /** Today: no "All eaten", and only the next meal leads to its steps. `more` belongs to it. */ next?: { id?: string; more: ComponentChildren } };

export function MealList({ entries, reload, confirm, busy: moving, move, info, add, next, more }: Props & { /** Rows that are not part of the order of the day. */ more?: ComponentChildren }) {
  const { eat, skip, change, message: refused, result } = useConfirm([reload], (id) => ticked(entries.find((m) => m.id === id)!.meal!), !!next);
  const tasks = useChange('kitchen', reload);
  const message = refused || tasks.message;
  const busy = moving;
  /** Without internet only meals can be ticked. */
  const { offline } = useNet();
  const setTask = (t: Task, status: Task['status']) => {
    if (status !== 'open') void clearNotifications(`task/${t.id}/`).catch(() => {});
    if (isOnItsWay(t.id)) return;
    feel('tick');
    const saved = atOnce([{ id: t.id, status, at: '' }], () => tasks.change({ kind: 'task', id: t.id, base_version: t.version, data: { status } }));
    if (status !== 'open') offerUndo(`${status === 'done' ? 'Done' : 'Not needed'}: ${t.title}`, saved, async () => {
      if (!(await saved)) return;
      try {
        await afterTicks(async () => {
          const { version } = await load<Task>(`tasks/${t.id}`);
          await post('plan', { changes: [{ kind: 'task', id: t.id, base_version: version, data: { status: 'open' } }] }, ['kitchen', reload]);
        });
      } catch (e) {
        return `Not undone: ${(e as Error).message}`;
      }
    });
  };
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; height: number }>();
  const start = useRef<{ x: number; y: number; middles: number[]; height: number } | undefined>(undefined);
  const open = entries.flatMap((e) => (e.meal && !e.meal.eaten ? [e.meal] : []));

  const grab = (e: PointerEvent, from: number) => {
    if (busy || offline || e.button) return;
    const rows = [...list.current!.children].slice(0, entries.length).map((li) => li.getBoundingClientRect());
    start.current = { x: e.clientX, y: e.clientY + scrollY, middles: rows.map((r) => r.top + scrollY + r.height / 2), height: rows[from]!.height };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    feel('grab');
  };
  /** Up or down moves the row. Sideways it is a swipe that began on the handle. */
  const pull = (e: PointerEvent, from: number) => {
    if (!start.current) return;
    const { x, y, middles, height } = start.current;
    const dy = e.clientY + scrollY - y;
    if (!drag) {
      const dx = Math.abs(e.clientX - x);
      if (dx >= 10 && dx >= Math.abs(dy)) start.current = undefined;
      if (Math.abs(dy) < 6 || Math.abs(dy) <= dx) return;
    }
    const at = middles[from]! + dy;
    const to = middles.filter((m, i) => i !== from && m < at).length;
    setDrag({ from, height, dy, to });
  };
  const drop = async () => {
    start.current = undefined;
    if (!drag) return;
    // Rows stay where they were dropped until the new order is loaded.
    if (drag.to !== drag.from) await move(drag.from, drag.to);
    setDrag(undefined);
  };
  const cancel = () => { start.current = undefined; setDrag(undefined); };
  const shift = (i: number) => {
    if (!drag) return undefined;
    if (i === drag.from) return `translateY(${drag.dy}px)`;
    if (i > drag.from && i <= drag.to) return `translateY(${-drag.height}px)`;
    if (i < drag.from && i >= drag.to) return `translateY(${drag.height}px)`;
    return undefined;
  };

  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {result}
      <ul class="rows meals" ref={list}>
        {entries.map((e, i) => {
          const { meal: m, task: t } = e;
          const state = t ? { open: '', done: 'eaten', dropped: 'skipped' }[t.status] : m!.eaten?.status ?? '';
          const words = t ? ['Done', 'Not needed'] as const : ['Eaten', 'Skipped'] as const;
          const yes = () => (t ? setTask(t, 'done') : eat([e.id]));
          const unsent = m?.eaten?.version === 0;
          const locked = busy || isOnItsWay(e.id) || (unsent ? isSending(e.id) : offline && (!!t || !!state));
          const undo = () => (unsent ? forgetWaiting(e.id) : t ? setTask(t, 'open') : change({ kind: 'eaten', id: e.id, base_version: m!.eaten!.version, data: null }));
          return (
            <li key={e.id} class={`${state} ${t ? 'task' : ''} ${drag?.from === i ? 'dragged' : drag ? 'giving-way' : ''} ${next?.id === e.id ? 'next' : ''}`} style={{ transform: shift(i) }}>
              <Swipe on={!state && !locked && !drag} words={words} right={t || confirm ? yes : undefined} left={() => (t ? setTask(t, 'dropped') : skip(e.id))}>
                {(t || confirm || state) && (
                  <button class="mark" disabled={locked} aria-label={state ? `${words[state === 'eaten' ? 0 : 1]}: ${e.title}. Tap to undo` : `${words[0]}: ${e.title}`}
                    onClick={state ? undo : yes}><span>{state === 'eaten' ? '✓' : state ? '–' : ''}</span></button>
                )}
                <Link to={t ? (t.about === 'shop' && t.status === 'open' ? `/shopping/${e.id}` : `/task/${e.id}`) : `/meal/${e.id}`} draggable={false}>
                  <span class="name">
                    {e.time?.time && <small class="time">{timeText(e.time)}</small>}
                    <span class="title">{e.title}</span>{m && m.role !== e.title && <small> {m.role}</small>}
                    <small class="sum">{t ? <>{state && <b>{words[state === 'eaten' ? 0 : 1]}{(t.note || t.important) && ' · '}</b>}{t.important && `Important${t.note ? ' · ' : ''}`}{t.note}</> : info(m!)}</small>
                  </span>
                </Link>
                {!state && (t ? t.recipe_id : !next && (m!.can_cook || makes(m!))) && <Link class="cook-now" to={t ? `/r/${t.recipe_id}/cook` : `/meal/${e.id}/cook`} draggable={false} aria-label={`${m && !m.can_cook ? 'Make' : 'Cook'}: ${e.title}`}>{m && !m.can_cook ? 'Make' : 'Cook'}</Link>}
                {entries.length > 1 && (
                  <button class="handle" aria-label={`Move ${e.title}. Drag, or use the arrow keys`} onPointerDown={(ev) => grab(ev, i)} onPointerMove={(ev) => pull(ev, i)} onPointerUp={drop} onPointerCancel={cancel}
                    onKeyDown={(ev) => {
                      const to = i + (ev.key === 'ArrowUp' ? -1 : ev.key === 'ArrowDown' ? 1 : 0);
                      if (to === i) return;
                      ev.preventDefault();
                      if (!busy && !offline && to >= 0 && to < entries.length) void move(i, to);
                    }}><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg></button>
                )}
              </Swipe>
              {next?.id === e.id && next.more}
            </li>
          );
        })}
        {more}
        <li class="add-row">{add}</li>
      </ul>
      {(open.length > 0 || entries.some((e) => e.task?.status === 'open')) && (
        <div class="row under">
          <small class="quiet">{open.length > 0 ? (confirm ? 'Swipe right: eaten. Left: skipped.' : 'Swipe left: skip a meal.') : 'Swipe right: done. Left: not needed.'}</small>
          {confirm && !next && open.length > 1 && <button class="link" onClick={() => eat(open.map((m) => m.id))}>All eaten</button>}
        </div>
      )}
    </>
  );
}

/** Slides a row sideways. Up and down still scrolls the page. Without `right` only to the left. */
export function Swipe({ on, words, right, left, children }: { on: boolean; words: readonly [string, string]; right?: () => unknown; left: () => unknown; children: ComponentChildren }) {
  const from = useRef<{ x: number; y: number; at: number; sideways: boolean } | undefined>(undefined);
  const swiped = useRef(false);
  const [dx, setDx] = useState(0);
  const end = (done: boolean) => {
    const s = from.current;
    const far = done && s?.sideways && (Math.abs(dx) >= FAR || (Math.abs(dx) >= FLICK.px && performance.now() - s.at <= FLICK.ms));
    from.current = undefined;
    setDx(0);
    if (far) (dx > 0 ? right : left)?.();
  };
  return (
    <div class={`swipe ${on ? '' : 'off'} ${dx > 0 ? 'right' : dx < 0 ? 'left' : ''} ${Math.abs(dx) >= FAR ? 'far' : ''}`}>
      {dx !== 0 && <span class="behind" aria-hidden="true">{dx > 0 ? words[0] : words[1]}</span>}
      <div class="front" style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : undefined }}
        onPointerDown={(e) => {
          swiped.current = false;
          if (on && !e.button) from.current = { x: e.clientX, y: e.clientY, at: performance.now(), sideways: false };
        }}
        onPointerMove={(e) => {
          const s = from.current;
          if (!s || !on) return;
          const x = right ? e.clientX - s.x : Math.min(0, e.clientX - s.x);
          if (!s.sideways) {
            if (Math.abs(x) < 10 || Math.abs(x) < Math.abs(e.clientY - s.y)) return;
            s.sideways = swiped.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          // Felt where letting go starts to count.
          if (Math.abs(x) >= FAR && Math.abs(dx) < FAR) feel('far');
          setDx(x);
        }}
        onPointerUp={() => end(true)} onPointerCancel={() => end(false)}
        onClickCapture={(e) => { if (swiped.current) { e.preventDefault(); e.stopPropagation(); swiped.current = false; } }}
      >{children}</div>
    </div>
  );
}

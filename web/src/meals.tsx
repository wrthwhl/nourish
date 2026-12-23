// The meals of one day: tap the circle or swipe to confirm, drag the handle to change the order.
import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import type { MealView } from '../../server/plan.ts';
import { useConfirm } from './confirm.tsx';
import { Link } from './nav.tsx';

const FAR = 90; // px to swipe before it counts

type Props = { meals: MealView[]; reload: string; confirm: boolean; busy: boolean; move: (from: number, to: number) => Promise<boolean>; info: (m: MealView) => ComponentChildren };

export function MealList({ meals, reload, confirm, busy: moving, move, info }: Props) {
  const { eat, skip, change, busy: saving, message, question } = useConfirm([reload], (id) => meals.find((m) => m.id === id)?.recipe.title ?? '');
  const busy = saving || moving;
  const list = useRef<HTMLUListElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dy: number; height: number }>();
  const start = useRef<{ y: number; middles: number[] } | undefined>(undefined);
  const open = meals.filter((m) => !m.eaten);

  const grab = (e: PointerEvent, from: number) => {
    if (busy || e.button) return;
    const rows = [...list.current!.children].map((li) => li.getBoundingClientRect());
    start.current = { y: e.clientY + scrollY, middles: rows.map((r) => r.top + scrollY + r.height / 2) };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag({ from, to: from, dy: 0, height: rows[from]!.height });
  };
  const pull = (e: PointerEvent) => {
    if (!drag || !start.current) return;
    const { y, middles } = start.current;
    const dy = e.clientY + scrollY - y;
    const at = middles[drag.from]! + dy;
    const to = middles.filter((m, i) => i !== drag.from && m < at).length;
    setDrag({ ...drag, dy, to });
  };
  const drop = async () => {
    if (!drag || !start.current) return;
    start.current = undefined;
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
      {question}
      <ul class="rows meals" ref={list}>
        {meals.map((m, i) => (
          <li key={m.id} class={`${m.eaten?.status ?? ''} ${drag?.from === i ? 'dragged' : drag ? 'giving-way' : ''}`} style={{ transform: shift(i) }}>
            <Swipe on={confirm && !m.eaten && !busy} right={() => eat([m.id])} left={() => skip(m.id)}>
              {confirm && (
                <button class="mark" disabled={busy} aria-label={m.eaten ? `${m.eaten.status === 'eaten' ? 'Eaten' : 'Skipped'}: ${m.recipe.title}. Tap to undo` : `Eaten: ${m.recipe.title}`}
                  onClick={() => (m.eaten ? change({ kind: 'eaten', id: m.id, base_version: m.eaten.version, data: null }) : eat([m.id]))}><span>{m.eaten?.status === 'eaten' ? '✓' : m.eaten ? '–' : ''}</span></button>
              )}
              <Link to={`/meal/${m.id}`} draggable={false}>
                <span class="name"><span class="title">{m.recipe.title}</span>{m.role !== m.recipe.title && <small> {m.role}</small>}<small class="sum">{info(m)}</small></span>
              </Link>
              {meals.length > 1 && (
                <button class="handle" aria-label={`Move ${m.recipe.title}. Drag, or use the arrow keys`} onPointerDown={(e) => grab(e, i)} onPointerMove={pull} onPointerUp={drop} onPointerCancel={cancel}
                  onKeyDown={(e) => {
                    const to = i + (e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0);
                    if (to === i) return;
                    e.preventDefault();
                    if (!busy && to >= 0 && to < meals.length) void move(i, to);
                  }}><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg></button>
              )}
            </Swipe>
          </li>
        ))}
      </ul>
      {confirm && open.length > 0 && (
        <div class="row under">
          <small class="quiet">Swipe right: eaten. Left: skipped.</small>
          {open.length > 1 && <button class="link" disabled={busy} onClick={() => eat(open.map((m) => m.id))}>All eaten</button>}
        </div>
      )}
    </>
  );
}

/** Slides a row sideways. Up and down still scrolls the page. */
function Swipe({ on, right, left, children }: { on: boolean; right: () => unknown; left: () => unknown; children: ComponentChildren }) {
  const from = useRef<{ x: number; y: number; sideways: boolean } | undefined>(undefined);
  const swiped = useRef(false);
  const [dx, setDx] = useState(0);
  const end = (done: boolean) => {
    const far = done && from.current?.sideways && Math.abs(dx) >= FAR;
    from.current = undefined;
    setDx(0);
    if (far) (dx > 0 ? right : left)();
  };
  return (
    <div class={`swipe ${dx > 0 ? 'right' : dx < 0 ? 'left' : ''} ${Math.abs(dx) >= FAR ? 'far' : ''}`}>
      {dx !== 0 && <span class="behind" aria-hidden="true">{dx > 0 ? 'Eaten' : 'Skipped'}</span>}
      <div class="front" style={{ transform: dx ? `translateX(${dx}px)` : undefined, transition: dx ? 'none' : undefined }}
        onPointerDown={(e) => {
          swiped.current = false;
          if (on && !e.button && !(e.target as Element).closest('.handle')) from.current = { x: e.clientX, y: e.clientY, sideways: false };
        }}
        onPointerMove={(e) => {
          const s = from.current;
          if (!s) return;
          const x = e.clientX - s.x;
          if (!s.sideways) {
            if (Math.abs(x) < 10 || Math.abs(x) < Math.abs(e.clientY - s.y)) return;
            s.sideways = swiped.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          setDx(x);
        }}
        onPointerUp={() => end(true)} onPointerCancel={() => end(false)}
        onClickCapture={(e) => { if (swiped.current) { e.preventDefault(); e.stopPropagation(); swiped.current = false; } }}
      >{children}</div>
    </div>
  );
}

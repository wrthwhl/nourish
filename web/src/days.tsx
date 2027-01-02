// Turning from day to day, or from week to week, with a swipe. The browser moves the pages itself, as a row that is wider than the screen.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addDays, monday, today } from '../../shared/plan.ts';
import type { ComponentChildren } from 'preact';
import { Beside } from './data.ts';
import { settleOn } from './nav.tsx';
import { DayPage, PlanPage } from './plan.tsx';

type Turned = (by: 1 | -1) => void;
export const Days = ({ date }: { date: string }) => <Turning date={date} by={1} to={(d) => `/day/${d}`} page={(d, turn) => <DayPage date={d} turn={turn} />} />;
/** `date`: any day of the week. */
export const Weeks = ({ date }: { date?: string }) => <Turning date={monday(date ?? today())} by={7} to={(d) => (d === monday(today()) ? '/plan' : `/plan/${d}`)} page={(d, turn) => <PlanPage date={d} turn={turn} />} />;

/** How long after a day is open the ones beside it are drawn, so they never slow it down. A finger on the page draws them at once. */
const REST = 400; // ms

/** `date` is the page in the middle, the ones beside it are `by` days away. Below, "day" stands for either. */
function Turning({ date, by: step, to, page }: { date: string; by: number; to: (date: string) => string; page: (date: string, turn: Turned) => ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState('');
  /** The days that are drawn already. They stay, so turning back shows a day as it was left. */
  const drawn = useRef<string[]>([]);
  const touched = useRef(false);
  const width = () => box.current!.clientWidth;
  /** -1 is the day before, 0 this day, 1 the day after. */
  const at = () => box.current!.scrollLeft / width() - 1;
  const center = () => { if (box.current) box.current.scrollLeft = width(); };
  const rest = () => box.current!.classList.remove('turning');

  // The day that was beside is now in the middle. Before anything is painted, so nothing is seen of it.
  useLayoutEffect(() => { rest(); center(); }, [date]);

  useEffect(() => {
    const later = setTimeout(() => setReady(date), REST);
    return () => clearTimeout(later);
  }, [date]);

  useEffect(() => {
    const el = box.current!;
    let late: ReturnType<typeof setTimeout> | undefined;
    const arrive = () => {
      clearTimeout(late);
      if (!box.current) return;
      if (touched.current) return;
      if (Math.abs(at()) < 0.5) return rest();
      settleOn(to(addDays(date, step * Math.sign(at()))));
    };
    const onScroll = () => {
      if (!box.current || Math.abs(at()) < 0.002) return;
      if (!el.classList.contains('turning')) {
        el.style.setProperty('--at', `${scrollY}px`);
        el.style.setProperty('--tall', `${(el.children[1] as HTMLElement).offsetHeight}px`);
        el.classList.add('turning');
      }
      // Not every browser says when it has arrived.
      if (!('onscrollend' in window)) {
        clearTimeout(late);
        late = setTimeout(arrive, 150);
      }
    };
    const onTouch = () => {
      // The next swipe already begins while the day still moves in.
      if (Math.abs(at()) > 0.5) arrive();
      touched.current = true;
      setReady(date);
    };
    const onLet = (e: TouchEvent) => {
      touched.current = e.touches.length > 0;
      if (!('onscrollend' in window) && !touched.current) late = setTimeout(arrive, 150);
    };
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (!by || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if ((e.target as Element).closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      turn(by);
    };
    // The phone was turned.
    const size = new ResizeObserver(() => { if (!touched.current && !el.classList.contains('turning')) center(); });
    size.observe(el);
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('scrollend', arrive);
    el.addEventListener('touchstart', onTouch, { passive: true });
    addEventListener('touchend', onLet);
    addEventListener('touchcancel', onLet);
    addEventListener('keydown', onKey);
    return () => {
      clearTimeout(late);
      size.disconnect();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('scrollend', arrive);
      el.removeEventListener('touchstart', onTouch);
      removeEventListener('touchend', onLet);
      removeEventListener('touchcancel', onLet);
      removeEventListener('keydown', onKey);
    };
  }, [date]);

  const turn: Turned = (by) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return settleOn(to(addDays(date, step * by)));
    setReady(date);
    requestAnimationFrame(() => box.current?.scrollTo({ left: width() * (1 + by), behavior: 'smooth' }));
  };

  const shown = [-1, 0, 1].map((by) => addDays(date, step * by));
  drawn.current = shown.filter((d) => d === date || ready === date || drawn.current.includes(d));
  return (
    <div class="days-beside" ref={box}>
      {shown.map((d) => (
        <div key={d} inert={d !== date}><Beside.Provider value={d !== date}>{drawn.current.includes(d) && page(d, turn)}</Beside.Provider></div>
      ))}
    </div>
  );
}

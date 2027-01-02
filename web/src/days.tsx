// Turning from day to day with a swipe. The browser moves the days itself, as a row that is wider than the screen.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { addDays } from '../../shared/plan.ts';
import { Beside } from './data.ts';
import { settleOn } from './nav.tsx';
import { DayPage } from './plan.tsx';

/** How long after a day is open the ones beside it are drawn, so they never slow it down. A finger on the page draws them at once. */
const REST = 400; // ms

export function Days({ date }: { date: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState('');
  /** The days that are drawn already. They stay, so turning back shows a day as it was left. */
  const drawn = useRef<string[]>([]);
  const touched = useRef(false);
  const width = () => box.current!.clientWidth;
  /** -1 is the day before, 0 this day, 1 the day after. */
  const at = () => box.current!.scrollLeft / width() - 1;
  const center = () => { box.current!.scrollLeft = width(); };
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
      if (touched.current) return;
      if (Math.abs(at()) < 0.5) return rest();
      settleOn(`/day/${addDays(date, Math.sign(at()))}`);
    };
    const onScroll = () => {
      if (Math.abs(at()) < 0.002) return;
      if (!el.classList.contains('turning')) {
        el.style.setProperty('--at', `${scrollY}px`);
        el.style.setProperty('--tall', `${el.offsetHeight}px`);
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

  const turn = (by: 1 | -1) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return settleOn(`/day/${addDays(date, by)}`);
    setReady(date);
    requestAnimationFrame(() => box.current?.scrollTo({ left: width() * (1 + by), behavior: 'smooth' }));
  };

  const shown = [-1, 0, 1].map((by) => addDays(date, by));
  drawn.current = shown.filter((d) => d === date || ready === date || drawn.current.includes(d));
  return (
    <div class="days-beside" ref={box}>
      {shown.map((d) => (
        <div key={d} inert={d !== date}><Beside.Provider value={d !== date}>{drawn.current.includes(d) && <DayPage date={d} turn={turn} />}</Beside.Provider></div>
      ))}
    </div>
  );
}

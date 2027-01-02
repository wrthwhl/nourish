// Moves between pages, with the browser's own page transitions where it has them.
import type { ComponentChildren } from 'preact';
import { flushSync } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { monday, today } from '../../shared/plan.ts';
import { load } from './data.ts';

type Move = 'forward' | 'back' | 'next-step' | 'previous-step';
let show: (path: string) => void = () => {};
let depth: number = history.state?.depth ?? 0;
/** How far each page was scrolled when it was left, by depth. The browser would do it too early, while the other page is still shown. */
const places = new Map<number, number>();
history.scrollRestoration = 'manual';
// After loading the app again the browser may do it.
addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });
addEventListener('pageshow', () => { history.scrollRestoration = 'manual'; });
/** Stops waiting for a page to get long enough. */
let settle = () => {};
function scrollBack(y: number) {
  settle();
  scrollTo(0, y);
  if (scrollY >= y - 1) return;
  // Not everything is loaded yet. As soon as the user does something, the place is theirs.
  const grows = new ResizeObserver(() => { scrollTo(0, y); if (scrollY >= y - 1) settle(); });
  const own = ['touchstart', 'wheel', 'keydown', 'pointerdown'];
  const late = setTimeout(() => settle(), 5000);
  settle = () => { grows.disconnect(); clearTimeout(late); for (const e of own) removeEventListener(e, settle); settle = () => {}; };
  for (const e of own) addEventListener(e, settle, { passive: true });
  grows.observe(document.body);
}

/** Runs a change of the page inside a transition. style.css says how each kind of move looks. */
export function transition(move: Move, change: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  document.documentElement.dataset.move = move;
  const t = document.startViewTransition(() => flushSync(change));
  t.ready.catch(() => {}); // a newer transition took over
}

/** The step the cook is at, so Claude knows what "now" means. Empty when nobody cooks. */
export const here = { step: '' };

/** Where the week with this day is loaded from. */
export const weekPath = (date?: string) => `plan/${monday(date ?? today())}`;

/** What a page loads first. */
export function dataFor(path: string): string {
  const [, section, id] = path.split('/');
  return section === 'r' ? `recipes/${id}` : section === 'ingredients' ? 'ingredients' : section === 'meal' ? `meals/${id}` : section === 'task' ? `tasks/${id}`
    : section === 'supplements' || section === 'supplement' ? 'supplements' : section === 'reminders' ? 'reminders' : section === 'claude' ? 'claude' : section === 'prep' ? 'prep' : section === 'suggestions' ? 'suggestions' : section === 'targets' ? 'planning' : ['stock', 'food', 'shopping'].includes(section!) ? 'kitchen' : section === 'log' ? `log/${[monday(id ?? today()), monday(today())].sort()[0]}` : section === 'plan' || section === 'day' ? weekPath(id) : 'recipes';
}

/** Gives the next page a moment to load first, so the title has somewhere to glide to. */
async function open(path: string, move: Move, { place, still = false }: { /** Where the page was left. */ place?: number; /** The phone already showed the move, such as after its own back swipe. */ still?: boolean } = {}) {
  await Promise.race([load(dataFor(path)).catch(() => {}), new Promise((ok) => setTimeout(ok, 300))]);
  if (location.pathname !== path) return;
  const change = () => {
    // Shown at once, so the page has its height before it is scrolled.
    flushSync(() => show(path));
    if (place !== undefined) scrollBack(place);
    else if (move === 'forward') { settle(); scrollTo(0, 0); }
  };
  if (still) change();
  else transition(move, change);
}

export function go(path: string) {
  if (path === location.pathname) return;
  places.set(depth, scrollY);
  // What was ahead is gone.
  for (const d of places.keys()) if (d > depth) places.delete(d);
  history.pushState({ depth: ++depth, from: location.pathname }, '', path);
  void open(path, 'forward');
}

/** Like go, but Back skips the page we leave. For moving between weeks and days. */
export function swap(path: string, move: Move = 'forward') {
  history.replaceState({ depth }, '', path);
  void open(path, move);
}

/** The page beside this one is already on the screen, such as after a swipe to the next day. Only the address is left to change. */
export function settleOn(path: string) {
  history.replaceState({ depth }, '', path);
  settle();
  scrollTo(0, 0);
  flushSync(() => show(path));
}

/** Goes back if we came from inside the app, otherwise to the given page. */
export function goUp(path: string) {
  if (depth > 0) history.back();
  else {
    history.replaceState({ depth: 0 }, '', path);
    void open(path, 'back');
  }
}

/** Goes to this very page, wherever we came from. Back then leads to where we were before. */
export function upTo(path: string) {
  if (depth > 0 && history.state?.from === path) history.back();
  else swap(path, 'back');
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    show = setPath;
    const onPop = (e: PopStateEvent) => {
      const to = e.state?.depth ?? 0;
      const move = to < depth ? 'back' : 'forward';
      places.set(depth, scrollY);
      depth = to;
      void open(location.pathname, move, { place: places.get(to) ?? 0, still: e.hasUAVisualTransition });
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  return path;
}

export function Link({ to, children, ...rest }: { to: string; children: ComponentChildren; class?: string; draggable?: boolean; 'aria-label'?: string; 'aria-current'?: 'page' | 'date' }) {
  return (
    <a href={to} {...rest} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      go(to);
    }}>{children}</a>
  );
}

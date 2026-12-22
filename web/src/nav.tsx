// Moves between pages, with the browser's own page transitions where it has them.
import type { ComponentChildren } from 'preact';
import { flushSync } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { load } from './data.ts';

type Move = 'forward' | 'back' | 'next-step' | 'previous-step';
let show: (path: string) => void = () => {};
let depth: number = history.state?.depth ?? 0;

/** Runs a change of the page inside a transition. style.css says how each kind of move looks. */
export function transition(move: Move, change: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  document.documentElement.dataset.move = move;
  const t = document.startViewTransition(() => flushSync(change));
  t.ready.catch(() => {}); // a newer transition took over
}

/** Gives the next page a moment to load first, so the title has somewhere to glide to. */
async function open(path: string, move: Move) {
  const id = /^\/r\/([^/]+)/.exec(path)?.[1];
  const wanted = id ? `recipes/${id}` : path.startsWith('/ingredients') ? 'ingredients' : 'recipes';
  await Promise.race([load(wanted).catch(() => {}), new Promise((ok) => setTimeout(ok, 300))]);
  if (location.pathname !== path) return;
  transition(move, () => {
    show(path);
    if (move === 'forward') scrollTo(0, 0);
  });
}

export function go(path: string) {
  if (path === location.pathname) return;
  history.pushState({ depth: ++depth }, '', path);
  void open(path, 'forward');
}

/** Goes back if we came from inside the app, otherwise to the given page. */
export function goUp(path: string) {
  if (depth > 0) history.back();
  else {
    history.replaceState({ depth: 0 }, '', path);
    void open(path, 'back');
  }
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    show = setPath;
    const onPop = (e: PopStateEvent) => {
      const to = e.state?.depth ?? 0;
      const move = to < depth ? 'back' : 'forward';
      depth = to;
      void open(location.pathname, move);
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);
  return path;
}

export function Link({ to, children, ...rest }: { to: string; children: ComponentChildren; class?: string; 'aria-current'?: 'page' }) {
  return (
    <a href={to} {...rest} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      go(to);
    }}>{children}</a>
  );
}

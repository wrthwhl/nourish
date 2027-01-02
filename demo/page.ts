// The app inside a frame of another page: a made-up kitchen, a fixed start and a state to open in. See README.md.
import schema from '../server/schema.sql?raw';
import { addDays } from '../shared/plan.ts';
import { swissTime } from '../shared/reminders.ts';
import { answerCopies } from './copy.ts';
import { eatenBefore, kitchen } from './kitchen.ts';
import { optionsOf } from './states.ts';

const tell = (say: string, more: object = {}) => parent !== window && parent.postMessage({ nourish: say, ...more }, '*');
try {
  await start();
  tell('ready');
} catch (e) {
  console.error(e);
  tell('failed', { why: (e as Error).message });
  if (document.querySelector('.start')) document.body.textContent = (e as Error).message;
}

async function start() {
  const { state, path, day, time, ate } = optionsOf(window.name || decodeURIComponent(location.hash.slice(1)));
  const d = (n: number) => addDays(day, n);

  const Real = Date;
  let off = swissTime(day, time) - Real.now();
  window.Date = class extends Real {
    constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + off]) as [])); }
    static override now() { return Real.now() + off; }
  } as DateConstructor;
  // Every start is a new kitchen: ticks and timers of the one before do not belong to it. Some frames may not store anything.
  try { localStorage.clear(); sessionStorage.clear(); } catch { /* then there is nothing to clear */ }

  const home = kitchen({ schema, thinks: 900, fill: ({ plan }) => { if (ate.length) plan.change(eatenBefore(ate)); } });
  if (state.later) {
    off = swissTime(d(state.later.days), state.later.time) - Real.now();
    const meals = state.later.ate.flatMap(([n, slots]) => slots.map((slot) => `${d(n)}-${slot}`));
    if (meals.length) home.plan.change(meals.map((id, n) => ({ kind: 'eaten', id, data: { status: 'eaten', at: new Date(Date.now() - (meals.length - n) * 3_600_000).toISOString() } })));
  }
  state.fill?.(home.plan, d);

  history.replaceState(null, '', path);
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const from = input instanceof Request;
    const url = new URL(from ? input.url : String(input), location.origin);
    return url.pathname.startsWith('/api/') ? home.fetch(new Request(url, from ? input : init)) : real(input, init);
  };
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    await home.run().catch((e) => console.error(e));
    busy = false;
  }, 300);
  // As in start.ts: no reminders without a server.
  delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker;
  const style = document.createElement('style');
  style.textContent = 'html { scrollbar-width: none; }';
  document.head.append(style);
  answerCopies();

  await import('../web/src/main.tsx');
  for (let n = 0; document.querySelector('.start') || !document.querySelector('main'); n++) {
    if (n > 200) throw new Error('The app did not open');
    await new Promise((ok) => setTimeout(ok, 50));
  }
  await state.then?.(d);
}

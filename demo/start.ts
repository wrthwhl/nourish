// Starts the online demo: the kitchen inside the page answers what the app asks its server, then the app starts as usual.
import schema from '../server/schema.sql?raw';
import { addDays, today } from '../shared/plan.ts';
import { kitchen } from './kitchen.ts';
import { STORIES } from './stories.ts';

type Saved = { day: string; story: string; bytes: Uint8Array };
const T = today();

const box = await new Promise<IDBDatabase | null>((ok) => {
  const r = indexedDB.open('nourish-demo', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kitchen');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ok(null); // Then a reload starts again.
});
const ask = <V>(mode: IDBTransactionMode, what: (s: IDBObjectStore) => IDBRequest) => new Promise<V | undefined>((ok) => {
  if (!box) return ok(undefined);
  const r = what(box.transaction('kitchen', mode).objectStore('kitchen'));
  r.onsuccess = () => ok(r.result as V);
  r.onerror = () => ok(undefined);
});

const wanted = new URLSearchParams(location.search).get('story');
let saved = wanted ? undefined : await ask<Saved>('readonly', (s) => s.get('now'));
// The plan is made around today, so yesterday's kitchen no longer fits.
if (saved?.day !== T) saved = undefined;
if (!saved && !wanted && location.pathname === '/') {
  location.replace('/stories');
  await new Promise(() => {});
}
const story = STORIES.find((s) => s.id === (wanted ?? saved?.story));
if (!saved) {
  // Ticks, timers and copies belong to the kitchen before.
  localStorage.clear();
  sessionStorage.clear();
}
const TIMES: Record<string, string> = { breakfast: '07:30', coffee: '09:00', lunch: '12:30', snack: '16:00' };
const home = kitchen({
  schema, saved: saved?.bytes,
  fill: ({ plan }) => story && plan.change(story.ate.map((slot) => ({ kind: 'eaten', id: `${T}-${slot}`, data: { status: 'eaten', at: new Date(`${T}T${TIMES[slot]}:00`).toISOString() } }))),
});
if (wanted) history.replaceState(null, '', (story?.path ?? '/').replace('{today}', T).replace('{tomorrow}', addDays(T, 1)));

let kept = saved ? home.sql.changes : -1;
/** Before an answer goes out, so a reload right after it finds everything. */
async function keep() {
  const now = home.sql.changes;
  if (now === kept) return;
  kept = now;
  await ask('readwrite', (s) => s.put({ day: T, story: story?.id ?? 'free', bytes: home.sql.copy() } satisfies Saved, 'now'));
}
await keep();

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const req = new Request(input, init);
  if (!new URL(req.url).pathname.startsWith('/api/')) return real(input, init);
  const res = await home.fetch(req);
  await keep();
  return res;
};
let busy = false;
setInterval(async () => {
  if (busy) return;
  busy = true;
  await home.run().then(keep).catch((e) => console.error(e));
  busy = false;
}, 300);
// Reminders come from a server, and there is none. Without this the app knows it cannot show any, and does not look for its service worker.
delete (Navigator.prototype as { serviceWorker?: unknown }).serviceWorker;

const bar = document.createElement('aside');
bar.className = 'demo-bar';
bar.setAttribute('aria-label', 'Demo');
const add = (to: Element, tag: string, text: string, href?: string) => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (href) e.setAttribute('href', href);
  to.append(e);
  return e;
};
if (story) {
  const d = document.createElement('details');
  add(d, 'summary', `Demo: ${story.title}`);
  add(d, 'p', story.situation);
  add(d, 'p', `Your goal: ${story.goal}`);
  const p = add(d, 'p', '');
  add(p, 'a', 'Start again', `/?story=${story.id}`);
  p.append(' · ');
  add(p, 'a', 'Questions and other stories', `/stories#${story.id}`);
  d.open = !!wanted;
  bar.append(d);
} else {
  const p = add(bar, 'p', 'Demo with a made-up kitchen. ');
  add(p, 'a', 'Stories to try', '/stories');
}
const style = document.createElement('style');
style.textContent = `.demo-bar { max-width: 640px; margin: 0 auto; padding: calc(4px + env(safe-area-inset-top)) 16px 4px; font-size: 0.9rem; border-bottom: 1px solid var(--line); }
.demo-bar summary { display: flex; align-items: center; min-height: 44px; font-weight: 700; color: var(--teal); cursor: pointer; }
.demo-bar > p { margin: 0; min-height: 44px; display: flex; align-items: center; gap: 4px; }`;
document.head.append(style);
document.body.prepend(bar);

await import('../web/src/main.tsx');

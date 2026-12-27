// Countdown timers. They stay visible on every page and survive a reload. Nourish knows them too, so they ring when the phone is locked.
import { useEffect, useState } from 'preact/hooks';
import { isOffline, send, useNet } from './data.ts';
import { feel } from './feel.ts';
import { clearNotifications } from './meals.tsx';
import { Link } from './nav.tsx';

/** `known`: Nourish will send a notification. false: it knows the timer, but no phone gets reminders. */
type Timer = { id: string; label: string; end: number; done: boolean; url: string; known?: boolean };
const KEY = 'timers';
const STOP = 'timers.stop';
const AGAIN = 10_000;
/** A notification may have rung already when the app is opened later than this. */
const LATE = 5000;
const read = <T,>(key: string): T[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]');
  } catch {
    return [];
  }
};
let timers = read<Timer>(KEY).map((t) => ({ ...t, id: String(t.id), url: t.url ?? '/' }));
/** Stopped here, but Nourish does not know it yet. */
let stopped = read<string>(STOP);
/** Those that rang here. The notification for them comes a moment later. */
const rang = new Set<string>();
let redraw = () => {};
let audio: AudioContext | undefined;

function set(next: Timer[]) {
  timers = next;
  store(KEY, timers);
  redraw();
}
function store(key: string, list: unknown[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
}

let telling = false;
let told = 0;
/** Tells Nourish what it does not know yet. What fails is tried again. */
async function tell() {
  if (telling) return;
  telling = true;
  told = Date.now();
  try {
    for (const id of stopped) {
      await send('timers/stop', { id });
      store(STOP, (stopped = stopped.filter((s) => s !== id)));
    }
    for (const t of timers) {
      const seconds = (t.end - Date.now()) / 1000;
      if (t.done || t.known !== undefined || seconds <= 0) continue;
      const { rings } = (await send('timers', { id: t.id, label: t.label, seconds, url: t.url })) as { rings: boolean };
      // Stopped in the meantime: the next round takes it back.
      set(timers.map((x) => (x.id === t.id ? { ...x, known: rings } : x)));
    }
  } catch {} finally {
    telling = false;
  }
}
const untold = () => stopped.length > 0 || timers.some((t) => !t.done && t.known === undefined);

export function startTimer(label: string, seconds: number) {
  audio ??= new AudioContext(); // phones only allow sound after a tap, so prepare it here
  void audio.resume();
  feel('tick');
  set([...timers, { id: Date.now().toString(36), label, end: Date.now() + seconds * 1000, done: false, url: location.pathname }]);
  void tell();
}

function stop(t: Timer) {
  if (!t.done) store(STOP, (stopped = [...stopped, t.id]));
  set(timers.filter((x) => x.id !== t.id));
  void clearNotifications(`timer/${t.id}`).catch(() => {});
  if (!t.done) void tell();
}

function ring() {
  if (audio) {
    for (const at of [0, 0.35, 0.7, 1.4, 1.75, 2.1]) {
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      const t = audio.currentTime + at;
      tone.frequency.value = 880;
      tone.connect(volume).connect(audio.destination);
      volume.gain.setValueAtTime(0.3, t);
      volume.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      tone.start(t);
      tone.stop(t + 0.3);
    }
  }
  feel('ring');
}

/** Marks what has run out. Rings only when no notification did it already. */
function look() {
  const now = Date.now();
  const over = timers.filter((t) => !t.done && now >= t.end);
  if (!over.length) return false;
  const loud = over.filter((t) => !t.known || (document.visibilityState === 'visible' && now - t.end < LATE));
  for (const t of loud) rang.add(t.id);
  set(timers.map((t) => (now >= t.end ? { ...t, done: true } : t)));
  if (loud.length) ring();
  return true;
}

// The service worker asks before it shows a notification: not needed when the timer rings here, on the screen.
navigator.serviceWorker?.addEventListener('message', (e) => {
  const id = e.data?.timer as string | undefined;
  if (!id) return;
  look();
  e.ports[0]?.postMessage(rang.has(id) && document.visibilityState === 'visible');
});

export const clock = (s: number) => {
  const left = Math.max(0, Math.ceil(s));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
};

export function Timers() {
  const [, tick] = useState(0);
  const { offline } = useNet();
  redraw = () => tick((n) => n + 1);
  useEffect(() => {
    const beat = setInterval(() => {
      if (untold() && !isOffline() && Date.now() - told > AGAIN) void tell();
      if (timers.length && !look()) redraw();
    }, 500);
    return () => clearInterval(beat);
  }, []);
  if (!timers.length) return null;
  const running = timers.filter((t) => !t.done);
  return (
    <div class="timers">
      {timers.map((t) => (
        <button key={t.id} class={t.done ? 'done' : ''} aria-label={`${t.label} timer, remove`}
          onClick={() => (t.done || confirm(`Stop the ${t.label} timer?`)) && stop(t)}>
          <span>{t.label}</span> <b>{t.done ? 'done' : clock((t.end - Date.now()) / 1000)}</b> <span aria-hidden="true">×</span>
        </button>
      ))}
      {running.some((t) => t.known === false) ? <small class="quiet">Rings only while Nourish is open. <Link to="/reminders">Turn on reminders</Link></small>
        : offline && running.some((t) => t.known === undefined) && <small class="quiet">No internet: keep Nourish open to hear it.</small>}
    </div>
  );
}

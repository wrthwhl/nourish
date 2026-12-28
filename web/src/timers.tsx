// Countdown timers. They stay visible on every page and survive a reload. Nourish knows them too, so they ring when the phone is locked.
import { useEffect, useState } from 'preact/hooks';
import { isOffline, send, useNet } from './data.ts';
import { feel } from './feel.ts';
import { clearNotifications } from './meals.tsx';
import { canPush, reachesHere, turnOnPush } from './push.ts';

/** `known`: Nourish will send a notification. false: it knows the timer, but this phone gets no reminders. */
type Timer = { id: string; label: string; end: number; done: boolean; url: string; known?: boolean; /** Stopped on the notification. */ quiet?: boolean };
const KEY = 'timers';
const STOP = 'timers.stop';
const AGAIN = 10_000;
/** As long as Nourish sends notifications, see RINGS in server/reminders.ts. */
const RING_FOR = 5 * 60_000;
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
      const known = rings && (await reachesHere());
      // Stopped in the meantime: the next round takes it back.
      set(timers.map((x) => (x.id === t.id ? { ...x, known } : x)));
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

/** Reminders are on now, so Nourish can ring for the timers that are running. */
function tellAgain() {
  set(timers.map(({ known, ...t }) => (known === false && !t.done ? t : { ...t, known })));
  void tell();
}

function stop(t: Timer) {
  store(STOP, (stopped = [...stopped, t.id]));
  set(timers.filter((x) => x.id !== t.id));
  void clearNotifications(`timer/${t.id}`).catch(() => {});
  navigator.vibrate?.(0);
  void tell();
}

/** One round of the alarm, as loud as the phone's media volume allows. */
function ring() {
  if (audio) for (const at of [0, 0.25, 0.5, 1, 1.25, 1.5]) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const t = audio.currentTime + at;
    // Not a pure tone: that is hard to hear over a hood or a frying pan.
    tone.type = 'square';
    tone.frequency.value = at % 0.5 ? 1320 : 990;
    tone.connect(volume).connect(audio.destination);
    volume.gain.setValueAtTime(0.7, t);
    volume.gain.setValueAtTime(0.7, t + 0.15);
    volume.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    tone.start(t);
    tone.stop(t + 0.22);
  }
  feel('ring');
}
const ROUND = 2500;
let last = 0;
/** Without a tap since the page was loaded there is no sound, then the notification has to ring. */
const canRing = (t: Timer) => audio?.state === 'running' && (document.visibilityState === 'visible' || !t.known);

/** Marks what has run out, and rings until it is stopped. */
function look() {
  const now = Date.now();
  if (timers.some((t) => !t.done && now >= t.end)) set(timers.map((t) => (now >= t.end ? { ...t, done: true } : t)));
  if (now - last < ROUND) return;
  if (timers.some((t) => t.done && !t.quiet && now - t.end < RING_FOR && canRing(t))) {
    last = now;
    ring();
  }
}

navigator.serviceWorker?.addEventListener('message', (e) => {
  const { timer, stopped: id } = e.data ?? {};
  // Stopped on the notification.
  if (id) set(timers.map((t) => (t.id === id ? { ...t, done: true, quiet: true } : t)));
  // The service worker asks before it shows a notification: not needed when the timer rings here, on the screen.
  if (!timer) return;
  look();
  const t = timers.find((x) => x.id === timer);
  e.ports[0]?.postMessage(!!t?.done && document.visibilityState === 'visible' && canRing(t));
});

export const clock = (s: number) => {
  const left = Math.max(0, Math.ceil(s));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
};

/** Too important for small print: food burns. */
function Silent() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const turnOn = async () => {
    setBusy(true);
    setProblem('');
    try {
      await turnOnPush();
      tellAgain();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="silent" role="alert">
      <p><b>You won't hear this when the phone is locked.</b> {canPush ? 'Notifications are off.' : 'This browser has no notifications. Keep Nourish open.'}</p>
      {problem && <p class="bad">{problem}</p>}
      {canPush && <button class="primary" disabled={busy} onClick={turnOn}>{busy ? 'One moment…' : 'Turn on'}</button>}
    </div>
  );
}

export function Timers() {
  const [, tick] = useState(0);
  const { offline } = useNet();
  redraw = () => tick((n) => n + 1);
  useEffect(() => {
    const beat = setInterval(() => {
      if (untold() && !isOffline() && Date.now() - told > AGAIN) void tell();
      look();
      if (timers.length) redraw();
    }, 500);
    return () => clearInterval(beat);
  }, []);
  if (!timers.length) return null;
  const running = timers.filter((t) => !t.done);
  return (
    <div class="timers">
      {timers.map((t) => (
        <button key={t.id} class={t.done ? 'done' : ''} aria-label={t.done ? `Time is up: ${t.label}. Stop` : `${t.label} timer, remove`}
          onClick={() => (t.done || confirm(`Stop the ${t.label} timer?`)) && stop(t)}>
          {t.done ? <><span>Time is up: {t.label}</span> <b>Stop</b></> : <><span>{t.label}</span> <b>{clock((t.end - Date.now()) / 1000)}</b> <span aria-hidden="true">×</span></>}
        </button>
      ))}
      {running.some((t) => t.known === false) ? <Silent />
        : offline && running.some((t) => t.known === undefined) && <small class="quiet">No internet: keep Nourish open to hear it.</small>}
    </div>
  );
}

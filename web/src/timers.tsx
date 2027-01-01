// Countdown timers. They stay visible on every page and survive a reload. Nourish knows them too, so they ring when the phone is locked.
import { useEffect, useState } from 'preact/hooks';
import { doubt } from '../../shared/timers.ts';
import { isOffline, send, useNet } from './data.ts';
import { feel } from './feel.ts';
import { clearNotifications } from './meals.tsx';
import { Link } from './nav.tsx';
import { blocked, canPush, reachesHere, thisPhone, turnOnPush } from './push.ts';

/** `known`: Nourish will send a notification. false: it knows the timer, but this phone gets no reminders. */
type Timer = { id: string; label: string; end: number; done: boolean; url: string; known?: boolean; asked?: number; arrived?: boolean; /** The step of a cooking page it belongs to. */ step?: string; /** Something to do while another timer runs: a check, or the next page. Only shown once it is due. */ during?: string };
const KEY = 'timers';
const STOP = 'timers.stop';
/** What came out of the alarm test on this phone. `due`: when the test rings, until it is answered. */
const HEARD = 'timers.heard';
const TEST = 'test-';
const TEST_IN = 15;
/** For a shorter timer the check would only get in the way of the alarm. */
const CHECK_FROM = 45;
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
const readOne = <T extends object>(key: string): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}');
  } catch {
    return {} as T;
  }
};
let timers = read<Timer>(KEY).map((t) => ({ ...t, id: String(t.id), url: t.url ?? '/' }));
/** Stopped here, but Nourish does not know it yet. */
let stopped = read<string>(STOP);
let alarm = readOne<{ due?: number; heard?: boolean }>(HEARD);
const watching = new Set<() => void>();
const redraw = () => watching.forEach((f) => f());
/** Draws again when a timer changes, and while one runs twice a second. */
function useTimers() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    watching.add(f);
    return () => void watching.delete(f);
  }, []);
}
/** The timers of steps that are on the open page, in the line they belong to. */
const inLine = new Set<string>();
let audio: AudioContext | undefined;

function set(next: Timer[]) {
  timers = next;
  store(KEY, timers);
  redraw();
}
function setAlarm(next: typeof alarm) {
  store(HEARD, (alarm = next));
  redraw();
}
function store(key: string, list: object) {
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
      change(t.id, { known });
      if (known && seconds >= CHECK_FROM) void check(t.id);
    }
  } catch {} finally {
    telling = false;
  }
}
const change = (id: string, to: Partial<Timer>) => set(timers.map((x) => (x.id === id ? { ...x, ...to } : x)));

/** Has a quiet notification sent to this phone. The service worker says when it arrived. */
async function check(id: string) {
  const phone = await thisPhone().catch(() => null);
  // A computer without notifications: another device rings.
  if (!phone) return;
  change(id, { asked: Date.now() });
  const { check } = (await send('timers/check', { id, phone }).catch(() => ({ check: 'failed' }))) as { check: string };
  if (check === 'gone') change(id, { known: false });
}
const untold = () => stopped.length > 0 || timers.some((t) => !t.done && t.known === undefined);

export function startTimer(label: string, seconds: number, { start = '', step, during }: { start?: string; step?: string; during?: string } = {}) {
  audio ??= new AudioContext(); // phones only allow sound after a tap, so prepare it here
  void audio.resume();
  feel('tick');
  set([...timers, { id: start + Date.now().toString(36), label, end: Date.now() + seconds * 1000, done: false, url: location.pathname, ...(step && { step }), ...(during && { during }) }]);
  void tell();
}

/** Reminders are on now, so Nourish can ring for the timers that are running. */
function tellAgain() {
  set(timers.map(({ known, asked, arrived, ...t }) => (known === false && !t.done ? t : { ...t, known, asked, arrived })));
  void tell();
}

/** What is due while it runs goes with it. */
const duringOf = (t: Timer) => timers.filter((x) => t.step && !t.during && x.during === t.step && !x.done);
function stop(t: Timer) {
  const all = [t, ...duringOf(t)];
  store(STOP, (stopped = [...stopped, ...all.map((x) => x.id)]));
  set(timers.filter((x) => !all.includes(x)));
  for (const x of all) void clearNotifications(`timer/${x.id}`).catch(() => {});
  navigator.vibrate?.(0);
  void tell();
}

/** It takes longer. Nourish gets a new timer for it, because the old one may have rung already. */
function longer(t: Timer, seconds: number) {
  const all = [t, ...duringOf(t)];
  stop(t);
  set([...timers, ...all.map((x, n) => ({ id: Date.now().toString(36) + (n || ''), label: x.label, end: Math.max(x.end, Date.now()) + seconds * 1000, done: false, url: x.url, ...(x.step && { step: x.step }), ...(x.during && { during: x.during }) }))]);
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
/** Without a tap since the page was loaded there is no sound, then the notification has to ring. The alarm test is about the notification. */
const canRing = (t: Timer) => !t.id.startsWith(TEST) && audio?.state === 'running' && (document.visibilityState === 'visible' || !t.known);

/** Marks what has run out, and rings until it is stopped. */
function look() {
  const now = Date.now();
  if (timers.some((t) => !t.done && now >= t.end)) set(timers.map((t) => (now >= t.end ? { ...t, done: true } : t)));
  // What was due while another timer ran is over when that one rings.
  for (const t of timers.filter((x) => x.during && timers.some((m) => m.step === x.during && !m.during && m.done))) stop(t);
  if (now - last < ROUND) return;
  if (timers.some((t) => t.done && now - t.end < RING_FOR && canRing(t))) {
    last = now;
    ring();
  }
}

navigator.serviceWorker?.addEventListener('message', (e) => {
  const { timer, stopped: id, arrived } = e.data ?? {};
  if (arrived) {
    // Stopped before it came.
    if (timers.some((t) => t.id === arrived)) change(arrived, { arrived: true });
    else void clearNotifications(`timer/${arrived}`).catch(() => {});
  }
  // Stopped on the notification.
  if (id) set(timers.filter((t) => t.id !== id));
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
  const denied = canPush && Notification.permission === 'denied';
  const turnOn = async () => {
    setBusy(true);
    setProblem('');
    try {
      await turnOnPush();
      forgetTest();
      tellAgain();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="silent" role="alert">
      <p><b>You won't hear this when the phone is locked.</b> {canPush ? (denied ? blocked() : 'Notifications are off.') : 'This browser has no notifications. Keep Nourish open.'}</p>
      {problem && !denied && <p class="bad">{problem}</p>}
      {canPush && !denied && <button class="primary" disabled={busy} onClick={turnOn}>{busy ? 'One moment…' : 'Turn on'}</button>}
    </div>
  );
}

/** What Nourish knows about being heard. It never promises it: the phone may be muted a minute later. */
function Heard({ what }: { what: ReturnType<typeof doubt> }) {
  if (what === 'off') return <Silent />;
  if (what === 'fine') return <small class="quiet">Reaches this phone. Check that it isn't on silent.</small>;
  if (what === 'untested') return <small class="quiet">Reaches this phone, but nobody has heard it yet. <Link to="/reminders">Test the alarm</Link></small>;
  if (!what) return null;
  return (
    <div class="silent" role="alert">
      <p><b>You may not hear this when the phone is locked.</b> {what === 'offline' ? 'There is no internet.' : what === 'late' ? 'The check did not reach this phone.' : 'You did not hear the last test.'}</p>
      <p>{what === 'unheard' ? <Link to="/reminders">What to check</Link> : "Keep Nourish open or use the phone's own timer."}</p>
    </div>
  );
}

/** Rings the way a real timer does, also with the app open, then asks. Only the cook can say whether it was heard. */
export function AlarmTest() {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, []);
  const tests = timers.filter((t) => t.id.startsWith(TEST));
  const begin = () => {
    tests.forEach(stop);
    setAlarm({ ...alarm, due: Date.now() + TEST_IN * 1000 });
    startTimer('Alarm test', TEST_IN, { start: TEST });
  };
  const answer = (heard: boolean) => {
    timers.filter((t) => t.id.startsWith(TEST)).forEach(stop);
    setAlarm({ heard });
  };
  const left = alarm.due === undefined ? 0 : (alarm.due - Date.now()) / 1000;
  return (
    <section class="card">
      <h2>Timer alarm</h2>
      {alarm.due !== undefined && left > 0 ? <p role="status">Lock the phone now. It rings in {Math.ceil(left)} seconds.</p>
        : alarm.due !== undefined ? (
          <>
            <p role="status"><b>Did you hear it?</b> It rings every 10 seconds until you stop it.</p>
            <div class="row"><button class="primary" onClick={() => answer(true)}>Yes</button><button onClick={() => answer(false)}>No</button></div>
          </>
        ) : (
          <>
            {alarm.heard === undefined ? <p>Hear once how a timer rings when the phone is locked. Nourish cannot know how loud your phone is.</p>
              : alarm.heard ? <p>You heard the last test. Silent mode or a low volume can still mute a timer.</p> : (
                <>
                  <p>You did not hear the last test. Check in the phone settings:</p>
                  <ul>
                    <li>Notification volume is up, silent mode is off</li>
                    <li>Do Not Disturb is off, or lets Nourish through</li>
                    <li>Notifications of Nourish may make a sound</li>
                    <li>Battery use of Nourish or Chrome is not "Restricted"</li>
                    <li>"Notification cooldown" is off, if there is one</li>
                  </ul>
                </>
              )}
            <button class={alarm.heard ? '' : 'primary'} onClick={begin}>{alarm.heard === undefined ? 'Test the alarm' : 'Test again'}</button>
          </>
        )}
    </section>
  );
}

/** For a phone that gets notifications anew: what was heard before says nothing now. */
export const forgetTest = () => setAlarm({});

const isTyping = () => !!document.activeElement?.matches('input:not([type=checkbox]), textarea') || !!document.querySelector('.amount-form, form.weigh');
/** Timers that rang while the cook was busy on another page, or that already turned the page. */
const passed = new Set<string>();
export const timerAt = (step: string, during = false) => timers.findLast((t) => t.step === step && !!t.during === during);
export const secondsLeft = (t: Timer) => Math.max(0, (t.end - Date.now()) / 1000);
/** Draws a page again when a timer changes. `waiting`: the one the cook waits for. `turn` opens the next page when it rings, but only for who is waiting here, and never while typing. */
export function useTurn(waiting: { step: string; during?: boolean } | null, turn: (() => void) | null) {
  useTimers();
  const mine = waiting ? timerAt(waiting.step, waiting.during) : undefined;
  useEffect(() => {
    for (const t of timers) if (t.done && t !== mine && !t.during) passed.add(t.id);
    if (!turn || !mine?.done || passed.has(mine.id) || isTyping()) return;
    passed.add(mine.id);
    // The page says it from now on.
    if (mine.during) setTimeout(() => stop(mine), ROUND);
    turn();
  });
}
/** Rings while the timer of `of` runs, when `left` seconds are left on it. Nothing when that is over already. */
export function startDuring(of: string, step: string, label: string, left: number) {
  const main = timerAt(of);
  const seconds = main ? secondsLeft(main) - left : 0;
  if (seconds > 0) startTimer(label, seconds, { step, during: of });
}
export const stopAt = (step: string, during: boolean) => {
  const t = timerAt(step, during);
  if (t) stop(t);
};

/** Stands in the line of the step it belongs to: start it, and then how long it still takes. */
export function StepTimer({ step, label, seconds, started }: { step: string; label: string; seconds: number; started?: () => void }) {
  useTimers();
  useEffect(() => {
    inLine.add(step);
    redraw();
    return () => {
      inLine.delete(step);
      redraw();
    };
  }, [step]);
  const t = timerAt(step);
  if (!t) return <button class="timer" onClick={() => { startTimer(label, seconds, { step }); started?.(); }}>Start {clock(seconds)} timer</button>;
  return (
    <div class="running" role="group" aria-label={`${label} timer`}>
      <b>{t.done ? 'Time is up' : `${clock((t.end - Date.now()) / 1000)} left`}</b>
      <button onClick={() => longer(t, 60)}>+1 min</button>
      <button onClick={() => (t.done || confirm(`Stop the ${label} timer?`)) && stop(t)}>Stop</button>
    </div>
  );
}

export function Timers() {
  const { offline } = useNet();
  useTimers();
  useEffect(() => {
    const beat = setInterval(() => {
      if (untold() && !isOffline() && Date.now() - told > AGAIN) void tell();
      look();
      if (timers.length) redraw();
    }, 500);
    return () => clearInterval(beat);
  }, []);
  if (!timers.length) return null;
  return (
    <div class="timers">
      {timers.filter((t) => t.done || (!t.during && (!t.step || !inLine.has(t.step)))).map((t) => (t.done && t.during ? (
        <div key={t.id} class="done" role="alert">
          <span>Now: {t.label}</span>
          <button onClick={() => stop(t)}>OK</button>
        </div>
      ) : t.done ? (
        <div key={t.id} class="done" role="alert">
          <span>Time is up: {t.label}</span>
          {!t.id.startsWith(TEST) && <button onClick={() => longer(t, 60)}>+1 min</button>}
          <button aria-label={`Time is up: ${t.label}. Stop`} onClick={() => stop(t)}>Stop</button>
        </div>
      ) : (
        <button key={t.id} aria-label={`${t.label} timer, remove`} onClick={() => confirm(`Stop the ${t.label} timer?`) && stop(t)}>
          <span>{t.label}</span> <b>{clock((t.end - Date.now()) / 1000)}</b> <span aria-hidden="true">×</span>
        </button>
      )))}
      <Heard what={doubt(timers.filter((t) => !t.id.startsWith(TEST)), !offline && navigator.onLine, alarm.heard, Date.now())} />
    </div>
  );
}

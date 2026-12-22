// Countdown timers. They stay visible on every page and survive a reload.
import { useEffect, useState } from 'preact/hooks';

type Timer = { id: number; label: string; end: number; done: boolean };
const KEY = 'timers';
let timers: Timer[] = [];
try {
  timers = JSON.parse(localStorage.getItem(KEY) ?? '[]');
} catch {}
let redraw = () => {};
let audio: AudioContext | undefined;

function set(next: Timer[]) {
  timers = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(timers));
  } catch {}
  redraw();
}

export function startTimer(label: string, seconds: number) {
  audio ??= new AudioContext(); // phones only allow sound after a tap, so prepare it here
  void audio.resume();
  set([...timers, { id: Date.now(), label, end: Date.now() + seconds * 1000, done: false }]);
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
  navigator.vibrate?.([200, 100, 200]);
}

export const clock = (s: number) => {
  const left = Math.max(0, Math.ceil(s));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
};

export function Timers() {
  const [, tick] = useState(0);
  redraw = () => tick((n) => n + 1);
  useEffect(() => {
    const beat = setInterval(() => {
      if (!timers.length) return;
      if (timers.some((t) => !t.done && Date.now() >= t.end)) {
        set(timers.map((t) => (Date.now() >= t.end ? { ...t, done: true } : t)));
        ring();
      } else redraw();
    }, 500);
    return () => clearInterval(beat);
  }, []);
  if (!timers.length) return null;
  return (
    <div class="timers">
      {timers.map((t) => (
        <button key={t.id} class={t.done ? 'done' : ''} aria-label={`${t.label} timer, remove`}
          onClick={() => (t.done || confirm(`Stop the ${t.label} timer?`)) && set(timers.filter((x) => x.id !== t.id))}>
          <span>{t.label}</span> <b>{t.done ? 'done' : clock((t.end - Date.now()) / 1000)}</b> <span aria-hidden="true">×</span>
        </button>
      ))}
    </div>
  );
}

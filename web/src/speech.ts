// Listens with a model at Cloudflare and reads aloud with the phone's own voice.
import { request } from './data.ts';

export type Listening = { done: Promise<string>; /** Finished speaking. */ stop: () => void; /** Throws everything away. */ cancel: () => void };
export type Doing = 'starting' | 'listening' | 'working';

const LANGUAGE = 'en-GB';
const LONGEST = 30_000;
/** So long a pause means: finished. A tap is faster. */
const SILENCE = 1000;
/** Without a word for so long, nobody is speaking. */
const NOBODY = 8000;
/** What `done` is refused with after `cancel`. */
export const STOPPED = 'Stopped';
const NOTHING = 'Nothing was heard';
const REASONS: Record<string, string> = { NotAllowedError: 'The microphone is not allowed. Allow it in the settings of this app', NotFoundError: 'There is no microphone' };

export const canListen = () => !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in globalThis;

/** Call it from a tap: phones only then allow the microphone. */
export function listen(doing: (what: Doing) => void): Listening {
  let stopped = false;
  let cancelled = false;
  let finish = () => {};
  // Made during the tap, later some phones keep it silent.
  const audio = new AudioContext();
  const work = async (): Promise<string> => {
    doing('starting');
    let mic: MediaStream | undefined;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }).catch((e: Error) => {
        throw new Error(REASONS[e.name] ?? `The microphone does not work (${e.name})`);
      });
      if (cancelled) throw new Error(STOPPED);
      const recorder = new MediaRecorder(mic, { audioBitsPerSecond: 32_000 });
      const parts: Blob[] = [];
      recorder.addEventListener('dataavailable', (e) => parts.push(e.data));
      const over = new Promise<void>((ok) => recorder.addEventListener('stop', () => ok()));
      finish = () => recorder.state !== 'inactive' && recorder.stop();
      recorder.start();
      doing('listening');
      if (stopped) finish();
      const spoke = await untilSilent(audio, mic, over, () => finish());
      doing('working');
      if (cancelled) throw new Error(STOPPED);
      // Whoever taps has said something, also when it was too quiet to notice.
      if (!spoke && !stopped) throw new Error(NOTHING);
      const sound = new Blob(parts, { type: recorder.mimeType });
      const { text } = await request<{ text: string }>('speech', { method: 'POST', body: sound, headers: { 'Content-Type': sound.type || 'application/octet-stream' } });
      if (cancelled) throw new Error(STOPPED);
      if (!text) throw new Error(NOTHING);
      return text;
    } finally {
      mic?.getTracks().forEach((t) => t.stop());
      void audio.close();
    }
  };
  const done = work();
  const stop = () => {
    stopped = true;
    finish();
  };
  return { done, stop, cancel: () => { cancelled = true; finish(); } };
}

/** Follows how loud it is. A fan is loud too, but even: a voice is what stands out from the quietest moments. */
async function untilSilent(audio: AudioContext, mic: MediaStream, over: Promise<void>, stop: () => void) {
  const meter = audio.createAnalyser();
  meter.fftSize = 2048;
  audio.createMediaStreamSource(mic).connect(meter);
  void audio.resume();
  const wave = new Float32Array(meter.fftSize);
  const start = performance.now();
  const detector = voiceDetector();
  let last = start;
  let spoke = false;
  /** Some phones give no loudness at all. Then only a tap or the longest time ends it. */
  let works = false;
  const timer = setInterval(() => {
    meter.getFloatTimeDomainData(wave);
    const now = performance.now();
    const loud = Math.sqrt(wave.reduce((s, x) => s + x * x, 0) / wave.length);
    works ||= loud > 0;
    if (detector(loud)) {
      last = now;
      spoke = true;
    }
    if (now - start > LONGEST || (works && now - last > (spoke ? SILENCE : NOBODY))) stop();
  }, 50);
  await over;
  clearInterval(timer);
  return spoke;
}

/** Tells from one loudness after the other (20 a second) whether somebody speaks. */
export function voiceDetector() {
  const recent: number[] = [];
  return (loud: number): boolean => {
    // Even without a pause, the quietest of the last three seconds lies between two words.
    if (recent.push(loud) > 60) recent.shift();
    const quiet = [...recent].sort((a, b) => a - b)[Math.floor(recent.length / 10)]!;
    return recent.length > 4 && loud > Math.max(0.008, quiet * 2.5);
  };
}

/** Reads a text aloud. */
export function speak(text: string): void {
  if (!('speechSynthesis' in globalThis)) return;
  speechSynthesis.cancel();
  const said = new SpeechSynthesisUtterance(text);
  said.lang = LANGUAGE;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').startsWith('en'));
  const voice = voices.find((v) => v.lang.replace('_', '-') === LANGUAGE) ?? voices[0];
  if (voice) said.voice = voice;
  speechSynthesis.speak(said);
}
export const quiet = () => globalThis.speechSynthesis?.cancel();

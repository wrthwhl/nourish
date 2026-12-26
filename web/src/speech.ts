// Listens and speaks. Two ways to turn speech into text: the phone's browser, or a model at Cloudflare.
import { request } from './data.ts';

/** `browser` hears English, `swiss` is the same set to Swiss German. */
export type Method = 'browser' | 'swiss' | 'cloudflare';
/** `wait_ms`: from the last sound of the voice until the text was there. */
export type Heard = { text: string; wait_ms: number; /** What else the browser thought it could be. */ guesses?: string[] };
export type Listening = { done: Promise<Heard>; /** Finished speaking. */ stop: () => void; /** Throws everything away. */ cancel: () => void };
export type Doing = 'starting' | 'listening' | 'working';

const LANGUAGE = 'en-GB';
const LONGEST = 30_000;
const SILENCE = 1500;
/** Without a word for so long, nobody is speaking. */
const NOBODY = 8000;
/** A browser that never answers. */
const PATIENCE = 5000;

type Recognition = EventTarget & {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number; start(): void; stop(): void; abort(): void;
};
const Recognition = (): (new () => Recognition) | undefined => (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;

export const canListen = (method: Method) => (method !== 'cloudflare' ? !!Recognition() : !!navigator.mediaDevices?.getUserMedia && 'MediaRecorder' in globalThis);

/** Call it from a tap: phones only then allow the microphone. With names of food, the browser's guess that fits them best is taken. */
export function listen(method: Method, doing: (what: Doing) => void, partly: (text: string) => void = () => {}, names: string[] = []): Listening {
  return method === 'cloudflare' ? atCloudflare(doing) : inBrowser(method === 'swiss' ? 'de-CH' : LANGUAGE, names, doing, partly);
}

const plain = (s: string) => s.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
/** The guess with the most words from the names. The browser's own order decides between equals. */
export function bestGuess(guesses: string[], names: string[]): string {
  const words = [...new Set(names.flatMap((n) => n.split(/[^\p{L}]+/u)).map(plain))].filter((w) => w.length > 4);
  const fits = (g: string) => words.filter((w) => plain(g).includes(w)).length;
  return guesses.reduce((best, g) => (fits(g) > fits(best) ? g : best), guesses[0] ?? '');
}

const NOTHING = 'Nothing was heard';
const REASONS: Record<string, string> = {
  'not-allowed': 'The microphone is not allowed. Allow it in the settings of this app', 'service-not-allowed': 'This phone does not allow speech recognition here',
  'audio-capture': 'There is no microphone', 'no-speech': NOTHING, network: 'Speech recognition has no connection', 'language-not-supported': 'This phone does not recognise this language',
};

function inBrowser(lang: string, names: string[], doing: (what: Doing) => void, partly: (text: string) => void): Listening {
  const r = new (Recognition()!)();
  Object.assign(r, { lang, interimResults: true, continuous: false, maxAlternatives: 10 });
  let text = '';
  let first = '';
  let guesses: string[] = [];
  let last = 0;
  let problem = '';
  let give!: (h: Heard) => void;
  let refuse!: (e: Error) => void;
  const done = new Promise<Heard>((ok, no) => { give = ok; refuse = no; });
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    doing('working');
    r.stop();
    giveUp ??= setTimeout(() => {
      problem ||= 'Speech recognition does not answer';
      r.abort();
      end();
    }, PATIENCE);
  };
  const longest = setTimeout(stop, LONGEST);
  const end = () => {
    clearTimeout(longest);
    clearTimeout(giveUp);
    if (text) give({ text, wait_ms: Math.round(performance.now() - last), guesses: guesses.filter((g) => g !== text) });
    else refuse(new Error(problem || NOTHING));
  };
  r.addEventListener('audiostart', () => doing('listening'));
  r.addEventListener('result', (e) => {
    const parts = [...(e as unknown as { results: Iterable<ArrayLike<{ transcript: string }>> }).results].map((x) => Array.from(x, (a) => a.transcript.trim()));
    const now = parts.map((p) => p[0]).join(' ').trim();
    // The last word that was new is the closest to the end of speaking a browser tells.
    if (now.toLowerCase() !== first.toLowerCase()) last = performance.now();
    first = now;
    text = parts.map((p) => bestGuess(p, names)).join(' ').trim();
    guesses = [...new Set(parts.flat())];
    partly(text);
  });
  r.addEventListener('error', (e) => {
    const { error } = e as unknown as { error: string };
    problem ||= REASONS[error] ?? `Speech recognition failed (${error})`;
  });
  r.addEventListener('end', end);
  doing('starting');
  r.start();
  return { done, stop, cancel: () => { text = ''; problem = 'Stopped'; r.abort(); end(); } };
}

function atCloudflare(doing: (what: Doing) => void): Listening {
  let stopped = false;
  let cancelled = false;
  let finish = () => {};
  // Made during the tap, later some phones keep it silent.
  const audio = new AudioContext();
  const work = async (): Promise<Heard> => {
    doing('starting');
    let mic: MediaStream | undefined;
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } }).catch((e: Error) => {
        throw new Error(e.name === 'NotAllowedError' ? REASONS['not-allowed'] : e.name === 'NotFoundError' ? REASONS['audio-capture'] : `The microphone does not work (${e.name})`);
      });
      if (cancelled) throw new Error('Stopped');
      const recorder = new MediaRecorder(mic, { audioBitsPerSecond: 32_000 });
      const parts: Blob[] = [];
      recorder.addEventListener('dataavailable', (e) => parts.push(e.data));
      const over = new Promise<void>((ok) => recorder.addEventListener('stop', () => ok()));
      finish = () => recorder.state !== 'inactive' && recorder.stop();
      recorder.start();
      doing('listening');
      if (stopped) finish();
      const { spoke, last } = await untilSilent(audio, mic, over, () => finish());
      doing('working');
      if (cancelled) throw new Error('Stopped');
      // Whoever taps has said something, also when it was too quiet to notice.
      if (!spoke && !stopped) throw new Error(NOTHING);
      const sound = new Blob(parts, { type: recorder.mimeType });
      const { text } = await request<{ text: string }>('speech', { method: 'POST', body: sound, headers: { 'Content-Type': sound.type || 'application/octet-stream' } });
      if (cancelled) throw new Error('Stopped');
      if (!text) throw new Error(NOTHING);
      return { text, wait_ms: Math.round(performance.now() - last()) };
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
  const end = performance.now();
  return { spoke, last: () => (spoke ? last : end) };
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

/** Reads a text aloud with the phone's own voice. Resolves with the name of the voice when it is over. */
export function speak(text: string): Promise<string> {
  if (!('speechSynthesis' in globalThis)) return Promise.reject(new Error('This phone cannot read aloud'));
  speechSynthesis.cancel();
  const said = new SpeechSynthesisUtterance(text);
  said.lang = LANGUAGE;
  const voices = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').startsWith('en'));
  const voice = voices.find((v) => v.lang.replace('_', '-') === LANGUAGE) ?? voices[0];
  if (voice) said.voice = voice;
  return new Promise((ok, no) => {
    said.onend = () => ok(voice?.name ?? 'unknown voice');
    said.onerror = (e) => no(new Error(`Reading aloud failed (${e.error})`));
    speechSynthesis.speak(said);
  });
}
export const quiet = () => globalThis.speechSynthesis?.cancel();

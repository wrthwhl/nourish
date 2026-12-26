// A test of what understands speech best on this phone. Goes away once that is decided. Results stay on the phone until they are copied.
import { useEffect, useRef, useState } from 'preact/hooks';
import { useData, useLocal } from './data.ts';
import { Back } from './plan.tsx';
import { canListen, listen, quiet, speak, type Doing, type Heard, type Listening, type Method } from './speech.ts';

const SENTENCES = [
  'I had 200 grams of Magerquark and two mandarins.',
  'Leave out the Zucchetti.',
  'There are three eggs left.',
  'I only ate half of the lentils.',
  'What can I cook in fifteen minutes?',
  'I bought 500 grams of Pouletgeschnetzeltes.',
  'Move dinner to tomorrow.',
  'I had a slice of Zopf with butter and a Cervelat.',
  "I don't have a lime.",
  'We had Älplermagronen at a restaurant.',
  'The box only had 120 grams of chicken.',
  'Put Rüebli, Nüsslisalat and oat milk on the shopping list.',
];
const FAN_FROM = 8;
const REOPEN_AT = 6;
const NAMES: Record<Method, string> = { browser: "Phone's browser", cloudflare: 'Cloudflare' };
const METHODS = Object.keys(NAMES) as Method[];
const ALOUD = ['I moved the lentil salad to tomorrow, because the salmon has to be eaten today.', 'About 200 grams of Magerquark are left, use by Tuesday.'];

type Result = Partial<Heard> & { right?: boolean; problems: string[]; /** Which start of the app it was. */ start: number };
type Results = { all: Record<string, Result>; voice?: { name: string; good?: boolean } };
const START = Math.round(performance.timeOrigin);

export function SpeechTest() {
  const { data } = useData<{ ready: boolean }>('speech');
  const [results, setResults] = useLocal<Results>('nourish.speech-test', { all: {} });
  const [method, setMethod] = useState<Method>('browser');
  const next = (m: Method) => SENTENCES.findIndex((_, i) => results.all[`${m}/${i}`]?.right === undefined);
  const [at, setAt] = useState<number>();
  const [doing, setDoing] = useState<Doing>();
  const [text, setText] = useState('');
  const [message, setMessage] = useState('');
  const now = useRef<Listening | undefined>(undefined);
  // Results arrive later, so they must not overwrite newer ones.
  const latest = useRef(results);
  latest.current = results;
  useEffect(() => () => {
    now.current?.cancel();
    quiet();
  }, []);

  const i = at ?? next(method);
  const key = `${method}/${i}`;
  const result = results.all[key];
  const there = method === 'browser' ? canListen('browser') : canListen('cloudflare') && !!data?.ready;
  const put = (d: Partial<Result>) => {
    const { all, ...rest } = latest.current;
    setResults(latest.current = { ...rest, all: { ...all, [key]: { ...(all[key] ?? { problems: [] }), start: START, ...d } } });
  };

  const talk = async () => {
    if (now.current) return now.current.stop();
    setText('');
    setMessage('');
    try {
      now.current = listen(method, setDoing, setText);
      const heard = await now.current.done;
      put({ ...heard, right: undefined });
    } catch (e) {
      const problem = (e as Error).message;
      if (problem === 'Stopped') return;
      setMessage(problem);
      put({ problems: [...(latest.current.all[key]?.problems ?? []), problem] });
    } finally {
      now.current = undefined;
      setDoing(undefined);
    }
  };
  const judge = (right: boolean) => {
    put({ right });
    setText('');
    setMessage('');
    setAt(undefined);
  };
  const choose = (m: Method) => {
    now.current?.cancel();
    setMethod(m);
    setAt(undefined);
    setText('');
    setMessage('');
  };
  const read = async (n: number) => {
    setMessage('');
    try {
      setResults({ ...results, voice: { ...results.voice, name: await speak(ALOUD[n]!) } });
    } catch (e) {
      setMessage((e as Error).message);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summary(results));
      setMessage('Copied. Paste it into the chat.');
    } catch {
      setMessage('Copying does not work here. Select the text below instead.');
    }
  };

  return (
    <>
      <Back to="/claude" />
      <h1>Speech test</h1>
      <p class="quiet">Read each sentence as you would say it. Nothing here goes to Claude or changes your kitchen.</p>
      <div class="choice" role="group" aria-label="Method">
        {METHODS.map((m) => <button key={m} aria-pressed={m === method} onClick={() => choose(m)}>{NAMES[m]} {SENTENCES.filter((_, n) => results.all[`${m}/${n}`]?.right !== undefined).length}/{SENTENCES.length}</button>)}
      </div>
      <p class="quiet">{method === 'browser' ? 'The sound goes to the maker of the browser, in Chrome normally Google.' : 'The sound goes to Cloudflare, which does not keep it.'}</p>
      {!there ? <p class="bad">{method === 'cloudflare' && !data ? 'Loading…' : 'This does not work on this phone.'}</p> : i < 0 ? (
        <section class="card">
          <p>All {SENTENCES.length} sentences are done{METHODS.some((m) => next(m) >= 0) ? ', now the other method' : ''}.</p>
          <button class="link" onClick={() => {
            setResults({ ...results, all: Object.fromEntries(Object.entries(results.all).filter(([k]) => !k.startsWith(`${method}/`))) });
          }}>Start again</button>
        </section>
      ) : (
        <section class="card speech">
          <p class="quiet">Sentence {i + 1} of {SENTENCES.length}{i >= FAN_FROM && <b> · with the fan on</b>}</p>
          {i === REOPEN_AT && result?.right === undefined && results.all[`${method}/${i - 1}`]?.start === START && <p class="bad">First close the app completely and open it again.</p>}
          <p class="say">{SENTENCES[i]}</p>
          <button class={`talk ${doing ?? ''}`} aria-label={doing ? 'Finished speaking' : 'Talk'} disabled={doing === 'working'} onClick={talk}>
            {doing === 'starting' ? 'Wait…' : doing === 'listening' ? 'Listening · tap when done' : doing === 'working' ? 'One moment…' : result?.text ? 'Say it again' : 'Talk'}
          </button>
          <div aria-live="polite">
            {doing && text && <p class="quiet">{text}</p>}
            {!doing && result?.text && <>
              <p>Heard: <b>{result.text}</b></p>
              <p class="quiet">{(result.wait_ms! / 1000).toFixed(1)} s after you stopped speaking</p>
              <p>Are the foods and amounts right?</p>
              <div class="row"><button class="primary" onClick={() => judge(true)}>Right</button><button class="toggle" onClick={() => judge(false)}>Wrong</button></div>
            </>}
          </div>
          {!doing && !result?.text && result?.problems.length ? <button class="link" onClick={() => judge(false)}>It does not work, next</button> : null}
        </section>
      )}
      {message && <p class="message" role="alert">{message}</p>}
      <section class="card">
        <h2>Reading aloud</h2>
        <p>Is this voice good enough to listen to while you cook?</p>
        <div class="row">{ALOUD.map((_, n) => <button key={n} class="toggle" onClick={() => read(n)}>Sentence {n + 1}</button>)}</div>
        {results.voice?.name && <div class="choice" role="group" aria-label="The voice is">
          {[true, false].map((good) => <button key={String(good)} aria-pressed={results.voice?.good === good} onClick={() => setResults({ ...results, voice: { ...results.voice!, good } })}>{good ? 'Good enough' : 'Not good enough'}</button>)}
        </div>}
      </section>
      <section class="card">
        <h2>Results</h2>
        <button class="primary" onClick={copy}>Copy results</button>
        <details class="new-steps"><summary>Show them</summary><pre class="results">{summary(results)}</pre></details>
      </section>
    </>
  );
}

function summary({ all, voice }: Results): string {
  const lines = METHODS.map((m) => {
    const list = SENTENCES.map((s, i) => ({ s, i, r: all[`${m}/${i}`] })).filter((x) => x.r);
    const right = list.filter((x) => x.r!.right).length;
    const waits = list.flatMap((x) => x.r!.wait_ms ?? []).sort((a, b) => a - b);
    return [
      `${NAMES[m]}: ${right} of ${list.filter((x) => x.r!.right !== undefined).length} right, usual wait ${waits.length ? `${(waits[Math.floor(waits.length / 2)]! / 1000).toFixed(1)} s, longest ${(waits.at(-1)! / 1000).toFixed(1)} s` : '-'}, app opened ${new Set(list.map((x) => x.r!.start)).size} times`,
      ...list.map(({ i, r }) => `${i + 1}. ${r!.right === undefined ? 'open' : r!.right ? 'right' : 'WRONG'} · ${r!.text ?? '-'} · ${r!.wait_ms ?? '-'} ms${r!.problems.length ? ` · problems: ${r!.problems.join('; ')}` : ''}`),
    ].join('\n');
  });
  return [...lines, `Voice: ${voice ? `${voice.name}, ${voice.good === undefined ? 'not judged' : voice.good ? 'good enough' : 'not good enough'}` : 'not tried'}`,
    `Installed app: ${matchMedia('(display-mode: standalone)').matches ? 'yes' : 'no'}`, navigator.userAgent].join('\n\n');
}

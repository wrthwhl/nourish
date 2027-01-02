// The button in the menu, round while cooking, and the sheet behind it: talking to Claude. It only listens after a tap.
import type { ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { NoticeView } from '../../server/notices.ts';
import type { TalkChange, TalkTurn, TalkView } from '../../server/talk.ts';
import { Beside, load, reloadShown, send, useData, useLocal, useNet } from './data.ts';
import { go, here } from './nav.tsx';
import { inShort } from '../../shared/today.ts';
import { Fold, Suggested, offerBack, useChange } from './plan.tsx';
import { STOPPED, canListen, listen, quiet, speak, type Doing, type Listening } from './speech.ts';

/** `hears`: speech can be turned into text. */
export type TalkData = TalkView & { hears: boolean; /** What Claude noticed by itself. */ notice: NoticeView | null };
export const ALOUD = 'nourish.aloud';
const SEEN = 'nourish.talk';
const NOTICED = 'nourish.noticed';
/** Time to stop a wrong text before it is sent. */
const CORRECT = 2000;

let open = (_text?: string) => {};
/** Opens the sheet and listens. Call it from a tap. With a text it is only written into the field, to be sent or changed. */
export const openTalk = (text?: string) => open(text);

const isThinking = (t?: TalkTurn) => t?.state === 'waiting' || t?.state === 'asking';
const Bubble = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.500c5 0 8.800 3.300 8.800 7.700S17 18.900 12 18.900c-1 0-2-.1-2.900-.4L4.500 20.700l1-3.900c-1.500-1.400-2.300-3.300-2.300-5.600 0-4.400 3.800-7.700 8.800-7.700zM8.300 10v2.600M12 8.300v6M15.700 10v2.600" /></svg>
);
const Mic = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.500 11a6.500 6.500 0 0 0 13 0M12 17.500V21" /></svg>
);

/** On the page of a meal. Only there when Claude can be asked. */
/** What Claude noticed by itself: on Today, and in the sheet when it opens from another page. */
export function Notice({ reload = [], talk }: { reload?: string[]; talk?: () => void }) {
  const { data } = useData<TalkData>('talk');
  const { offline } = useNet();
  const { message, busy, run } = useChange('talk', ...reload);
  const n = data?.notice;
  const beside = useContext(Beside);
  useEffect(() => { if (!beside && n && !isSeen(n)) { try { localStorage.setItem(NOTICED, n.id); } catch {} noticeSeen(); } }, [n?.id, beside]);
  if (!n) return message ? <p class="bad" role="alert">{message}</p> : null;
  const c = n.change;
  const accept = async () => {
    if (await run(`plan-changes/${c!.id}/accept`, {})) offerBack(c!, ['talk', ...reload]);
  };
  const why = n.why.map((w) => <p class="quiet" key={w}>{w}</p>);
  const body = (
    <>
      {c && <Suggested change={c} />}
      {message && <p class="bad" role="alert">{message}</p>}
      <div class="row">
        {c?.current && <button class="primary" disabled={busy} onClick={accept}>Accept</button>}
        <button class={c?.current ? 'link' : ''} disabled={busy} onClick={() => run(`notices/${n.id}/close`, {})}>{c?.current ? 'Decline' : 'OK'}</button>
        <button class="link" disabled={busy || offline} onClick={() => (talk ?? openTalk)()}>Talk about it</button>
      </div>
    </>
  );
  // On Today it is one line, so the next meal stays on the first screen.
  if (c?.current && !talk) return <Fold title={inShort(c.meals, c.other)} text={n.text || n.why[0]}>{n.text && why}{body}</Fold>;
  return <section class="card suggestion" aria-label="Claude noticed something"><h2>Claude noticed</h2>{why}{n.text && <p>{n.text}</p>}{body}</section>;
}
const isSeen = (n: NoticeView) => { try { return localStorage.getItem(NOTICED) === n.id; } catch { return true; } };
/** The round button loses its dot. */
let noticeSeen = () => {};
let atStart = false;
/** Opens the sheet once the app is there. It does not listen yet: a link from anywhere could lead here. */
export const talkAtStart = () => void (atStart = true);

/** Where Claude cannot know what is meant, the text is only begun. */
const QUICK: [name: string, text: string, ask: boolean][] = [
  ['Something is missing', "I don't have ", false], ['Smaller', 'I want something smaller.', true], ['Less time', 'I have less time than this needs. Make it quicker.', true],
];

/** `menu` draws the menu around the button. Without it, while cooking, the button stands next to Back and Next. */
export function Talk({ path, menu }: { path: string; menu?: (claude?: ComponentChildren) => ComponentChildren }) {
  const { data, error } = useData<TalkData>('talk');
  const { offline } = useNet();
  const { message: refused, busy, run } = useChange('talk');
  const [shown, setShown] = useState(false);
  const [{ id: seen }, setSeen] = useLocal(SEEN, { id: '' });
  const [{ on: aloud }] = useLocal(ALOUD, { on: true });
  const [doing, setDoing] = useState<Doing>();
  const [text, setText] = useState('');
  const [spoken, setSpoken] = useState(false);
  /** Counts down until the text is sent. */
  const [going, setGoing] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const sheet = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const ear = useRef<Listening | undefined>(undefined);
  /** Stays the same until the message has arrived, so sending it again does not say it twice. */
  const message = useRef(crypto.randomUUID());
  /** The message asked on this phone while the sheet is open, to read its answer aloud. */
  const asked = useRef('');

  const all = data?.turns ?? [];
  // A conversation that is over and was read is not shown again.
  const turns = data?.over && all.at(-1)?.id === seen && !shown ? [] : all;
  const last = turns.at(-1);
  const newest = turns.flatMap((t) => t.changes).findLast((c) => c.status === 'open' && c.view?.current)?.id;
  const thinking = isThinking(last);
  const [, again] = useState(0);
  noticeSeen = () => again((n) => n + 1);
  const [own, setOwn] = useState(false);
  const newNotice = !!data?.notice && !isSeen(data.notice);
  const news = (!!last && !thinking && last.id !== seen) || newNotice;
  const hears = !!data?.hears && canListen();
  const [, section, , mode] = path.split('/');

  useEffect(() => {
    if (!thinking) return;
    const t = setInterval(() => document.visibilityState === 'visible' && void load('talk').catch(() => {}), shown ? 800 : 3000);
    return () => clearInterval(t);
  }, [thinking, shown]);
  // Saved, undone, accepted, noticed: the page behind shows it.
  const state = [data?.notice?.id, ...all.flatMap((t) => t.changes.map((c) => c.id + c.status))].join();
  const known = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    if (known.current !== undefined && known.current !== state) void reloadShown().catch(() => {});
    known.current = state;
  }, [state, !data]);
  useEffect(() => {
    if (!shown || !last || thinking) return;
    setSeen({ id: last.id });
    if (asked.current !== last.id) return;
    asked.current = '';
    if (last.spoken && aloud && last.answer && document.visibilityState === 'visible') speak(last.answer);
  }, [shown, last?.id, thinking]);
  useEffect(() => {
    if (!data || !atStart) return;
    atStart = false;
    setOwn(newNotice);
    setShown(true);
  }, [!data]);
  useLayoutEffect(() => {
    if (shown && !sheet.current?.open) sheet.current?.showModal();
    if (shown) end.current?.scrollIntoView({ block: 'start' });
  }, [shown, turns.length, thinking, doing]);
  useEffect(() => {
    if (!going) return;
    const t = setTimeout(() => void say(text, true), CORRECT);
    return () => clearTimeout(t);
  }, [going]);

  const hear = () => {
    quiet();
    setProblem('');
    setGoing(false);
    const mine = (ear.current = listen(setDoing));
    mine.done.then((heard) => {
      // What was typed before stays.
      setText((t) => [t.trim(), heard].filter(Boolean).join(' '));
      setSpoken(true);
      setGoing(true);
    }, (e: Error) => e.message !== STOPPED && setProblem(e.message)).finally(() => ear.current === mine && setDoing(undefined));
  };
  open = (begun) => {
    setProblem('');
    setShown(true);
    setOwn(newNotice);
    if (begun) {
      setText(begun);
      setSpoken(false);
      return;
    }
    if (hears && !thinking && !news && !data?.full && !offline) hear();
  };
  const close = () => {
    setOwn(false);
    ear.current?.cancel();
    quiet();
    setGoing(false);
    setDoing(undefined);
    sheet.current?.close();
    setShown(false);
  };
  async function say(what: string, aloudAfter: boolean) {
    setGoing(false);
    if (!what.trim() || sending) return;
    quiet();
    setSending(true);
    setProblem('');
    const id = message.current;
    try {
      await send('talk', { id, said: what, spoken: aloudAfter, screen: { path: location.pathname, step: here.step } });
      message.current = crypto.randomUUID();
      asked.current = id;
      setText('');
      setSpoken(false);
      await load('talk');
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  const act = (c: TalkChange, what: 'accept' | 'decline' | 'undo') => run(`plan-changes/${c.id}/${what}`, {});

  const button = <button class={`${menu ? 'talk' : 'claude'} ${thinking ? 'thinking' : ''}`} disabled={!data} aria-label={thinking ? 'Claude is thinking' : newNotice ? 'Claude noticed something' : news ? 'Claude has answered' : 'Talk to Claude'} onClick={() => openTalk()}><Bubble />{menu && 'Claude'}{news && <i />}</button>;
  // Until it is known whether Claude is on, its place in the menu stays.
  if (!data || (!data.ready && !shown)) return <>{menu?.(data || error ? undefined : button)}</>;
  const locked = sending || offline;
  return (
    <>
      {menu ? menu(button) : button}
      <dialog class="sheet" ref={sheet} aria-label="Claude" onCancel={(e) => { e.preventDefault(); close(); }} onClick={(e) => e.target === e.currentTarget && close()}>
        <div class="inside">
          <header>
            <h2>Claude</h2>
            {turns.length > 0 && !thinking && <button class="link" disabled={busy} onClick={() => run('talk/close', {})}>New</button>}
            <button class="link" aria-label="Close" onClick={close}>✕</button>
          </header>
          <div class="said" aria-live="polite">
            {own && <Notice talk={() => (hears && !thinking ? hear() : field.current?.focus())} />}
            {!turns.length && !own && !doing && !text && <p class="quiet">Say what you ate, what is left, or what you want instead. Claude sees the page you have open.</p>}
            {turns.map((t) => <div key={t.id} ref={t === last ? end : undefined}><Said turn={t} newest={newest} busy={busy || isThinking(t)} act={act} /></div>)}
            {thinking && <p role="status">Claude is thinking… <small class="quiet">You can close this, the button shows when there is an answer.</small></p>}
          </div>
          {(problem || refused) && <p class="bad" role="alert">{problem || refused}</p>}
          {offline && <p class="quiet">Claude needs internet.</p>}
          {data.full ? <p class="quiet">The limit for this month is reached. <button class="link" onClick={() => { close(); go('/claude'); }}>Change it</button></p>
            : doing ? (
              <div class="row hearing" role="status">
                <button class={`mic ${doing}`} aria-label="Done speaking" disabled={doing === 'working'} onClick={() => ear.current?.stop()}><Mic /></button>
                <span>{doing === 'starting' ? 'One moment…' : doing === 'listening' ? <><b>Listening.</b> Tap when you are done.</> : 'Writing it down…'}</span>
                <button class="link" onClick={() => { ear.current?.cancel(); setDoing(undefined); setTimeout(() => field.current?.focus()); }}>Type</button>
              </div>
            ) : !thinking && (
              <form onSubmit={(e) => { e.preventDefault(); void say(text, spoken); }}>
                {section === 'meal' && mode !== 'new' && !text && !turns.length && (
                  <div class="choice quick">{QUICK.map(([name, what, now]) => <button key={name} type="button" disabled={locked} onClick={() => { if (now) return void say(what, false); setText(what); field.current?.focus(); }}>{name}</button>)}</div>
                )}
                <textarea ref={field} aria-label="Message to Claude" rows={text.length > 60 ? 4 : text || !last ? 2 : 1} maxLength={1000} enterkeyhint="send" placeholder={last ? 'Write back' : 'I had two eggs'} value={text} onPointerDown={() => setGoing(false)} onFocus={() => setGoing(false)}
                  onInput={(e) => { setGoing(false); setText(e.currentTarget.value); if (!e.currentTarget.value) setSpoken(false); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void say(text, spoken); } }} />
                {going && <p class="going"><i style={{ animationDuration: `${CORRECT}ms` }} />Tap the text to correct it.</p>}
                <div class="row">
                  {hears && <button type="button" class="mic" aria-label="Speak" disabled={locked} onClick={hear}><Mic /></button>}
                  {text.trim() && <button class="primary" disabled={locked}>Send</button>}
                  {going && <button type="button" class="link" onClick={() => { setGoing(false); setText(''); setSpoken(false); }}>Discard</button>}
                </div>
              </form>
            )}
        </div>
      </dialog>
    </>
  );
}

/** `newest`: the suggestion that gets the yellow button. */
function Said({ turn, newest, busy, act }: { turn: TalkTurn; newest?: string; busy: boolean; act: (c: TalkChange, what: 'accept' | 'decline' | 'undo') => void }) {
  return (
    <div>
      <p class="asked">{turn.said}</p>
      {turn.answer && <p>{turn.answer}</p>}
      {turn.problem && <p class="bad">{turn.problem}</p>}
      {turn.changes.map((c) => c.status === 'open' && c.view ? (
        <section class="card suggestion" key={c.id}>
          <h3>Claude suggests</h3>
          <p>{c.view.reason}</p>
          {c.view.other.map((o) => <p key={o}>{o}</p>)}
          <Suggested change={c.view} />
          <div class="row">
            {c.view.current && <button class={c.id === newest ? 'primary' : ''} disabled={busy} onClick={() => act(c, 'accept')}>Accept</button>}
            <button class="link" disabled={busy} onClick={() => act(c, 'decline')}>{c.view.current ? 'Decline' : 'Remove'}</button>
          </div>
        </section>
      ) : (
        <div class={`saved ${c.status}`} key={c.id}>
          <span>{c.status === 'accepted' ? '✓ ' : c.status === 'undone' ? 'Undone: ' : c.status === 'replaced' ? 'Replaced: ' : 'Declined: '}{c.text}</span>
          {c.status === 'accepted' && c.current && <button class="link" disabled={busy} onClick={() => act(c, 'undo')}>Undo</button>}
        </div>
      ))}
    </div>
  );
}

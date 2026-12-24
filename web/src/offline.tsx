// What to know without internet: the line on top, what is not sent yet, and what Nourish did not take.
import { Component, type ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { today } from '../../shared/plan.ts';
import { clockNow } from '../../shared/today.ts';
import { Left } from './confirm.tsx';
import { isOffline, setOffline, useChanges, useNet } from './data.ts';
import { keepAgain, keeping, removeAll } from './keep.ts';
import { Link, weekPath } from './nav.tsx';
import { shortDate } from './plan.tsx';
import { arrivedMeals, check, flush, forgetWaiting, freshAt, isSending, refreshCopies, seenArrived, tryAgain, waiting, type Waiting } from './waiting.ts';

const RETRY = 15_000;

/** Keeps an eye on the connection while the app is open. */
export function startOffline() {
  if (!navigator.onLine) setOffline(true);
  addEventListener('offline', () => setOffline(true));
  addEventListener('online', () => void check());
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void check());
  let n = 0;
  setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (isOffline() || waiting().some((w) => !w.refused)) void check();
    // Something may have been changed here or by Claude.
    else if (++n % 4 === 0) void refreshCopies();
  }, RETRY);
  setTimeout(() => void check(), 2000);
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
    void navigator.storage?.persist?.().catch(() => {});
  }
}

const asOf = (at?: number) => {
  if (!at) return '';
  const day = today(new Date(at));
  return ` As of ${day === today() ? '' : `${shortDate(day)}, `}${clockNow(new Date(at))}.`;
};

export function OfflineBar() {
  const { offline, slow } = useNet();
  const list = waiting();
  const open = list.filter((w) => !w.refused).length;
  const refused = list.filter((w) => w.refused);
  const arrived = arrivedMeals();
  const entries = `${open} ${open === 1 ? 'entry' : 'entries'} not sent yet`;
  return (
    <>
      {offline ? <p class="offline" role="status"><b>No internet.{asOf(freshAt())}</b> You can tick meals and log food. Other changes need internet.{open > 0 && ` ${entries}.`}</p>
        : slow ? <p class="offline" role="status"><b>Slow internet.{asOf(freshAt())}</b></p>
        : open > 0 && <p class="offline" role="status"><b>{entries}.</b> <button class="link" onClick={() => void flush()}>Send now</button></p>}
      {refused.map((w) => (
        <section class="card refused" key={w.id} role="alert">
          <h2>Not saved</h2>
          <p><b>{w.title}</b>{w.kind === 'tick' && `: ${w.status}`}, {shortDate(w.date)}</p>
          <p class="bad">{w.refused}.</p>
          {w.kind === 'tick' && <p class="quiet"><Link to={`/meal/${w.id}`}>Look at the meal</Link>, then try again if you still want it.</p>}
          <div class="row">
            <button class="primary" disabled={offline} onClick={() => void tryAgain(w.id)}>Try again</button>
            <button class="link" onClick={() => forgetWaiting(w.id)}>Remove</button>
          </div>
        </section>
      ))}
      {!offline && arrived.length > 0 && <Left key={arrived.join()} ids={arrived} title={arrived.length === 1 ? 'Your meal is sent' : `${arrived.length} meals are sent`} reload={[weekPath()]} close={seenArrived} />}
    </>
  );
}

/** Food that was logged for this day and is still only on the phone. */
export function LoggedLater({ date }: { date: string }) {
  useChanges();
  const list = waiting().filter((w): w is Waiting => w.kind === 'logged' && w.date === date && !w.refused);
  if (!list.length) return null;
  return (
    <section class="card">
      <h2>Not sent yet</h2>
      {list.map((w) => (
        <div class="confirm" key={w.id}>
          <span class="name">{w.title}<small class="note">Eaten. Counts once it is sent.</small></span>
          <button class="link" disabled={isSending(w.id)} aria-label={`Remove ${w.title}`} onClick={() => forgetWaiting(w.id)}>Remove</button>
        </div>
      ))}
    </section>
  );
}

/** On the page Reminders. */
export function CopiesCard() {
  useChanges();
  const [on, setOn] = useState(keeping());
  const [sure, setSure] = useState(false);
  const unsent = waiting().length;
  if (!('caches' in globalThis)) return null;
  const remove = async () => {
    await removeAll();
    location.href = '/';
  };
  return (
    <section class="card">
      <h2>Without internet</h2>
      {on ? (
        <>
          <p>This device keeps this week and the next, recipes, pantry and supplements. Without internet they open without the login, so only the lock of this device protects them.</p>
          {unsent > 0 ? <p class="quiet">{unsent} {unsent === 1 ? 'entry is' : 'entries are'} not sent yet. Send or remove {unsent === 1 ? 'it' : 'them'} first.</p>
            : sure ? <><p>Also removes timers, ticks and an open prep session on this device. Nourish itself stays as it is.</p><div class="row"><button class="danger" onClick={remove}>Remove</button><button class="link" onClick={() => setSure(false)}>Keep</button></div></>
            : <button class="danger" onClick={() => setSure(true)}>Remove data from this device</button>}
        </>
      ) : (
        <>
          <p>Nothing is kept on this device, so Nourish needs internet here. A copy would open without the login, also your supplements. Only turn it on where nobody else can get in.</p>
          <button class="primary" onClick={() => { keepAgain(); setOn(true); void refreshCopies(); }}>Keep a copy</button>
        </>
      )}
    </section>
  );
}

/** A page that cannot be drawn leaves a way out, instead of an empty screen. */
export class Safe extends Component<{ path: string; children: ComponentChildren }, { failedAt?: string }> {
  state: { failedAt?: string } = {};
  componentDidCatch(e: unknown) {
    console.error(e);
    this.setState({ failedAt: this.props.path });
  }
  render() {
    if (this.state.failedAt !== this.props.path) return this.props.children;
    return <><h1>That did not work</h1><p>{isOffline() ? 'This page needs internet once more.' : 'Something went wrong on this page.'}</p><p><button class="primary" onClick={() => location.reload()}>Try again</button></p></>;
  }
}

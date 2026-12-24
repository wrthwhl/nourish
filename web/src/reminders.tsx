// Turns reminders on or off for this phone, and sends a test.
import { useEffect, useState } from 'preact/hooks';
import type { RemindersView } from '../../server/reminders.ts';
import { load, useData } from './data.ts';
import { Link } from './nav.tsx';
import { CopiesCard } from './offline.tsx';
import { Back, useChange } from './plan.tsx';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/Zurich' });
const can = 'serviceWorker' in navigator && 'PushManager' in window;
const KINDS = [
  ['prep', 'Prep', 'tasks with a time'],
  ['cook', 'Start cooking', 'meals with a time'],
  ['shop', 'Shopping and use up', 'shop tasks, food that runs out'],
  ['evening', 'Evening check', 'at most once a day, only if there is something'],
] as const;
const BLOCKED = 'Notifications for Nourish are blocked. Allow them in the phone settings, under Apps, Nourish, Notifications.';

export function RemindersPage() {
  const { data, error } = useData<RemindersView>('reminders');
  const { message, busy, run } = useChange('reminders');
  /** The address of this phone, null when reminders are off here. */
  const [here, setHere] = useState<string | null>();
  const [problem, setProblem] = useState('');
  useEffect(() => {
    if (!can) return;
    void navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then((s) => setHere(s?.endpoint ?? null), () => setHere(null));
  }, []);
  // While waiting for the test or an answer to it.
  const waiting = !!data?.test && data.test.answer !== 'done' && (!!data.test.due_at || Date.now() - Date.parse(data.test.sent_at ?? '') < 180_000);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => document.visibilityState === 'visible' && void load('reminders').catch(() => {}), 3000);
    return () => clearInterval(t);
  }, [waiting]);

  const turnOn = async () => {
    setProblem('');
    try {
      if ((await Notification.requestPermission()) !== 'granted') return setProblem(BLOCKED);
      await navigator.serviceWorker.register('/sw.js');
      const { pushManager } = await navigator.serviceWorker.ready;
      // One made with another key would no longer work.
      await (await pushManager.getSubscription())?.unsubscribe();
      const s = (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: data!.key })).toJSON();
      if (await run('reminders/phone', { endpoint: s.endpoint, ...s.keys })) setHere(s.endpoint!);
    } catch (e) {
      setProblem(`That did not work: ${(e as Error).message}`);
    }
  };
  const turnOff = async () => {
    const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!(await run('reminders/remove', { endpoint: here }))) return;
    await s?.unsubscribe();
    setHere(null);
  };

  if (!data) return <><Back to="/plan" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p><CopiesCard /></>;
  const on = !!here && data.phones.includes(here);
  const { test } = data;
  return (
    <>
      <Back to="/plan" />
      <h1>Reminders</h1>
      {(message || problem) && <p class="bad" role="alert">{message || problem}</p>}
      <section class="card">
        <h2>This phone</h2>
        {!can ? <p>This browser cannot show reminders.</p> : on ? (
          <>
            <p>Reminders are on.</p>
            <div class="row"><button class="link" disabled={busy} onClick={turnOff}>Turn off</button></div>
          </>
        ) : (
          <>
            <p>Reminders are off.</p>
            <button class="primary" disabled={busy || here === undefined} onClick={turnOn}>Turn on</button>
          </>
        )}
      </section>
      <section class="card">
        <h2>Remind me of</h2>
        {KINDS.map(([kind, name, what]) => (
          <div class="switch" key={kind}>
            <div>{name}<small class="quiet">{what}</small></div>
            <button class="toggle" role="switch" aria-checked={data.settings[kind]} aria-label={name} disabled={busy} onClick={() => run('reminders/settings', { [kind]: !data.settings[kind] })}>{data.settings[kind] ? 'On' : 'Off'}</button>
          </div>
        ))}
        <p class="quiet">Supplements and medicines have their own switch. <Link to="/supplements">Open the list</Link></p>
        {data.settings.evening && (
          <label class="field">Evening check at<input type="time" value={data.settings.evening_at} onChange={(e) => e.currentTarget.value && run('reminders/settings', { evening_at: e.currentTarget.value })} /></label>
        )}
        <p class="quiet">When to stay quiet is up to your phone, for example with Do Not Disturb.</p>
      </section>
      {on && (
        <section class="card">
          <h2>Test</h2>
          <p>Arrives after 15 seconds, so you can lock the phone first. "Later" sends it again after 1 minute.</p>
          <button class="primary" disabled={busy} onClick={() => run('reminders/test', {})}>Send a test</button>
          {test && (
            <p class="quiet" role="status">
              {test.sent_at ? `Sent at ${time(test.sent_at)}.` : 'On its way…'}
              {test.answered_at && ` You chose ${test.answer === 'done' ? 'Done' : 'Later'} at ${time(test.answered_at)}.`}
            </p>
          )}
        </section>
      )}
      <CopiesCard />
    </>
  );
}

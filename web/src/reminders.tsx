// Turns reminders on or off for this phone, and sends a test.
import { useEffect, useState } from 'preact/hooks';
import type { RemindersView } from '../../server/reminders.ts';
import { load, useData } from './data.ts';
import { Link } from './nav.tsx';
import { CopiesCard } from './offline.tsx';
import { Back, useChange } from './plan.tsx';
import { blocked, canPush as can, isPhone, turnOnPush } from './push.ts';
import { AlarmTest, forgetTest } from './timers.tsx';

const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Europe/Zurich' });
const KINDS = [
  ['prep', 'Prep', 'tasks with a time'],
  ['cook', 'Start cooking', 'meals with a time'],
  ['shop', 'Shopping and use up', 'shop tasks, food that runs out'],
  ['evening', 'Evening check', 'at most once a day, only if there is something'],
] as const;

export function RemindersPage() {
  const { data, error } = useData<RemindersView>('reminders');
  const { message, busy, run } = useChange('reminders');
  /** The address of this phone, null when reminders are off here. */
  const [here, setHere] = useState<string | null>();
  const [problem, setProblem] = useState('');
  const [turning, setTurning] = useState(false);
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
    setTurning(true);
    try {
      setHere(await turnOnPush());
      forgetTest();
    } catch (e) {
      setProblem((e as Error).message);
    } finally {
      setTurning(false);
    }
  };
  const turnOff = async () => {
    const s = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
    if (!(await run('reminders/remove', { endpoint: here }))) return;
    await s?.unsubscribe();
    setHere(null);
  };

  if (!data) return <><Back to="/more" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p><CopiesCard /></>;
  const on = !!here && data.phones.includes(here);
  const no = can && Notification.permission === 'denied';
  const { test } = data;
  return (
    <>
      <Back to="/more" />
      <h1>Reminders</h1>
      {(message || problem) && <p class="bad" role="alert">{message || problem}</p>}
      <section class="card">
        <h2>{isPhone() ? 'This phone' : 'This computer'}</h2>
        {!can ? <p>This browser cannot show reminders.</p> : on ? (
          <>
            <p>Reminders are on.</p>
            <div class="row"><button class="link" disabled={busy} onClick={turnOff}>Turn off</button></div>
          </>
        ) : (
          <>
            <p>{no && !problem ? blocked() : 'Reminders are off.'}</p>
            <button class={no ? '' : 'primary'} disabled={busy || turning || here === undefined} onClick={turnOn}>Turn on</button>
          </>
        )}
      </section>
      {on && <AlarmTest />}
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
          <h2>Reminder test</h2>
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

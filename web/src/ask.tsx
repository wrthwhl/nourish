// The settings of Claude in the app, what it costs and what it sees.
import { useState } from 'preact/hooks';
import type { ClaudeView } from '../../server/purse.ts';
import { parseNumber, useData, useDraft, useLocal } from './data.ts';
import { Back, useChange } from './plan.tsx';
import { ALOUD, type TalkData } from './talk.tsx';
import { typeHere } from './typing.ts';

const dollars = (n: number) => `$${n.toFixed(2)}`;
const month = () => new Date().toLocaleDateString('en-GB', { month: 'long', timeZone: 'Europe/Zurich' });

export function ClaudePage() {
  const { data, error } = useData<ClaudeView>('claude');
  const { data: talk } = useData<TalkData>('talk');
  const [{ on: aloud }, setAloud] = useLocal(ALOUD, { on: true });
  const { message, busy, run } = useChange('claude', 'talk');
  const [limit, setLimit] = useDraft<string | undefined>('claude/limit', undefined);
  const [wrong, setWrong] = useState('');
  if (!data) return <><Back to="/more" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  return (
    <>
      <Back to="/more" />
      <h1>Claude in the app</h1>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <section class="card">
        <div class="switch">
          <div>Talk to Claude<small class="quiet">with the round button, on every page</small></div>
          <button class="toggle" role="switch" aria-checked={data.active} aria-label="Talk to Claude" disabled={busy} onClick={() => run('claude', { active: !data.active })}>{data.active ? 'On' : 'Off'}</button>
        </div>
        <div class="switch">
          <div>Speak up by itself<small class="quiet">when a change causes a new problem</small></div>
          <button class="toggle" role="switch" aria-checked={data.notices && data.active} aria-label="Speak up by itself" disabled={busy || !data.active} onClick={() => run('claude', { notices: !data.notices })}>{data.notices && data.active ? 'On' : 'Off'}</button>
        </div>
        {!data.key && <p class="bad">There is no key for Claude yet, so it cannot be asked.</p>}
        {talk?.hears && (
          <div class="switch">
            <div>Read answers aloud<small class="quiet">only when you spoke, on this phone</small></div>
            <button class="toggle" role="switch" aria-checked={aloud} aria-label="Read answers aloud" onClick={() => setAloud({ on: !aloud })}>{aloud ? 'On' : 'Off'}</button>
          </div>
        )}
      </section>
      <section class="card">
        <h2>What Claude may do</h2>
        <p><b>Saves at once, with Undo</b></p>
        <ul>
          <li>What you ate</li>
          <li>Pantry and shopping list</li>
          <li>A change you ask for, to one meal or task</li>
        </ul>
        <p><b>Only suggests</b></p>
        <ul>
          <li>Its own ideas</li>
          <li>Changes to more than one meal</li>
          <li>Targets and planning rules</li>
        </ul>
        <p class="quiet">Never adds recipes or nutrition values, and never orders anything.</p>
      </section>
      <section class="card">
        <h2>What Claude sees</h2>
        <ul>
          <li>What you say, and the page you have open</li>
          <li>Plan, pantry, food values and planning rules</li>
          <li><b>Never supplements or medicines</b></li>
        </ul>
        <p class="quiet">A message that names one is stopped here. Speech can write a name wrong, so look at the text before it is sent.</p>
        {talk?.hears && <p class="quiet">The microphone is only on after you tap. The sound goes to Cloudflare to be turned into text and is not kept.</p>}
        <p class="quiet">Conversations are deleted after 30 days.</p>
      </section>
      <details class="card">
        <summary>When it speaks up</summary>
        <ul>
          <li>A day newly misses its targets</li>
          <li>Food has to be used up by the day after tomorrow, and no meal needs it</li>
          <li>A planned meal lacks food, and no shopping trip brings it in time</li>
        </ul>
        <p>The app looks 1 minute after unplanned food and 10 minutes after other changes. It asks Claude only about something new, at most 5 times a day.</p>
        <p class="quiet">You see a card on Today. A notification only comes for food that expires today or tomorrow, between 8:00 and 21:00.</p>
      </details>
      <details class="card" open={limit !== undefined}>
        <summary>Costs: {dollars(data.used_usd)} of {dollars(data.limit_usd)} in {month()}{data.full && <span class="bad"> · limit reached</span>}</summary>
        {limit === undefined ? <button class="link" onClick={() => setLimit(String(data.limit_usd))}>Change the limit</button> : (
          <form class="row" onSubmit={async (e) => {
            e.preventDefault();
            const n = parseNumber(limit);
            if (n === null || n === undefined || n > 100) return setWrong('Give a number from 0 to 100.');
            setWrong('');
            if (await run('claude', { limit_usd: n })) setLimit(undefined);
          }}>
            $ <input class="number" inputMode="decimal" aria-label="Limit per month in dollars" ref={typeHere} value={limit} onInput={(e) => setLimit(e.currentTarget.value)} /> a month
            <button class="primary" disabled={busy}>Save</button><button type="button" class="link" onClick={() => setLimit(undefined)}>Cancel</button>
          </form>
        )}
        <p class="quiet">An estimate. The bill in the Claude Console counts.</p>
      </details>
    </>
  );
}

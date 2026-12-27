// The settings of Claude in the app, what it costs and what it sees.
import { useState } from 'preact/hooks';
import type { ClaudeView } from '../../server/purse.ts';
import { parseNumber, useData, useDraft, useLocal } from './data.ts';
import { Back, useChange } from './plan.tsx';
import { ALOUD, type TalkData } from './talk.tsx';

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
        <p><b>Save at once</b>, with Undo: what you ate, what is in the pantry or on the shopping list, and a change you ask for to one meal or task.</p>
        <p><b>Only suggest</b>: its own ideas, changes to more than one meal, targets and planning rules.</p>
        <p class="quiet">It cannot add recipes or nutrition values, and it cannot order anything.</p>
      </section>
      <section class="card">
        <h2>When it speaks up</h2>
        <p>When a day newly misses its targets, food has to be used up by the day after tomorrow and no meal needs it, or a planned meal lacks food.</p>
        <p>Nourish looks 1 minute after unplanned food and 10 minutes after your last other change. Claude is only asked if something is new, at most 5 times a day. If it does not matter, you see nothing.</p>
        <p class="quiet">It shows as a card on Today. You only get a notification for food that expires today or tomorrow, between 8:00 and 21:00.</p>
      </section>
      <section class="card">
        <h2>Costs</h2>
        <p><b>{dollars(data.used_usd)}</b> of {dollars(data.limit_usd)} used in {month()}{data.full && <span class="bad"> · limit reached</span>}</p>
        {limit === undefined ? <button class="link" onClick={() => setLimit(String(data.limit_usd))}>Change the limit</button> : (
          <form class="row" onSubmit={async (e) => {
            e.preventDefault();
            const n = parseNumber(limit);
            if (n === null || n === undefined || n > 100) return setWrong('Give a number from 0 to 100.');
            setWrong('');
            if (await run('claude', { limit_usd: n })) setLimit(undefined);
          }}>
            $ <input class="number" inputMode="decimal" aria-label="Limit per month in dollars" autoFocus value={limit} onInput={(e) => setLimit(e.currentTarget.value)} /> a month
            <button class="primary" disabled={busy}>Save</button><button type="button" class="link" onClick={() => setLimit(undefined)}>Cancel</button>
          </form>
        )}
        <p class="quiet">Worked out by Nourish from the length of each answer. The bill in the Claude Console counts.</p>
      </section>
      <section class="card">
        <h2>What Claude sees</h2>
        <p>What you say, the page you have open, your plan, pantry, food values and planning rules. Never supplements or medicines.</p>
        <p>A message that names one is stopped here. If speech recognition writes the name wrong, Nourish may not notice. Look at the text before it is sent.</p>
        {talk?.hears && <p class="quiet">The microphone is only on after you tap. The sound goes to Cloudflare to be turned into text and is not kept.</p>}
        <p class="quiet">Conversations are deleted here after 30 days.</p>
      </section>
    </>
  );
}

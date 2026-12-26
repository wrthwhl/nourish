// Asking Claude about one meal, on its page and while cooking. The answer is a suggestion: nothing changes before Accept.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AskView, ClaudeView } from '../../server/asks.ts';
import type { MealView } from '../../server/plan.ts';
import { forget, load, parseNumber, useData, useDraft, useNet } from './data.ts';
import { Link, weekPath } from './nav.tsx';
import { Back, Suggested, useChange } from './plan.tsx';

/** Asked at once, except where Claude cannot know what is meant. */
const QUICK: [name: string, question: string, ask: boolean][] = [
  ['Something is missing', "I don't have ", false], ['Smaller', 'I want something smaller.', true], ['Less time', 'I have less time than this needs. Make it quicker.', true],
];

/** `step` is the text of the step the cook is at. */
export function AskCard({ meal, step = '', accepted }: { meal: MealView; step?: string; accepted?: (after: MealView) => void }) {
  const path = `asks/${meal.id}`;
  const { data } = useData<AskView>(path);
  const { offline } = useNet();
  const { message, busy, run } = useChange(path, `meals/${meal.id}`, weekPath(meal.date));
  const [draft, setDraft] = useDraft<string | undefined>(`meal/${meal.id}/ask`, undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const turns = data?.turns ?? [];
  const last = turns.at(-1);
  const thinking = last?.state === 'waiting' || last?.state === 'asking';
  useEffect(() => {
    if (!thinking) return;
    const t = setInterval(() => document.visibilityState === 'visible' && void load(path).catch(() => {}), 2000);
    return () => clearInterval(t);
  }, [thinking, path]);
  if (!data || meal.eaten || (!data.ready && !last)) return null;

  const ask = async (question: string) => {
    if (await run('asks', { meal_id: meal.id, question, thread: turns[0]?.id ?? null, at_step: step })) setDraft(undefined);
  };
  const answer = async (yes: boolean) => {
    const { change } = data;
    if (!change) return void (await run(`asks/${last!.id}/close`, {}));
    if (!(await run(`plan-changes/${change.id}/${yes ? 'accept' : 'decline'}`, {}))) return;
    setDraft(undefined);
    // It may also have changed another day.
    forget('plan/');
    forget('kitchen');
    if (yes) void load(weekPath(meal.date)).catch(() => {});
    const after = change.meals.find((m) => m.id === meal.id)?.after;
    if (yes && after?.own_steps === 'used') accepted?.(after);
  };
  const form = draft !== undefined && (
    <form onSubmit={(e) => { e.preventDefault(); if (draft.trim()) void ask(draft); }}>
      <textarea ref={input} aria-label={last ? 'Write back' : 'Question for Claude'} rows={2} maxLength={500} autoFocus placeholder={last ? 'No, keep the avocado' : 'What should change?'} value={draft} onInput={(e) => setDraft(e.currentTarget.value)} />
      {!last && (
        <div class="choice quick">
          {QUICK.map(([name, text, now]) => <button key={name} type="button" disabled={busy} onClick={() => { if (now) return void ask(text); setDraft(text); input.current?.focus(); }}>{name}</button>)}
        </div>
      )}
      <div class="row"><button class="primary" disabled={busy || !draft.trim()}>Ask</button><button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button></div>
    </form>
  );
  const problem = message && <p class="bad" role="alert">{message}</p>;
  const full = data.full && <p class="quiet">The limit for this month is reached. <Link to="/claude">Change it</Link></p>;

  if (!last) return draft === undefined
    ? <p><button class="ask-claude" disabled={offline} onClick={() => setDraft('')}>Ask Claude</button>{offline && <small class="quiet"> Needs internet</small>}</p>
    : <section class="card"><h2>Ask Claude</h2>{problem}{full || form}{full && <button class="link" onClick={() => setDraft(undefined)}>Close</button>}</section>;

  const { change } = data;
  return (
    <section class="card suggestion" aria-live="polite">
      <h2>Claude</h2>
      {turns.map((t) => (
        <div key={t.id}>
          <p class="asked">{t.question}</p>
          {t.text && t !== last && <p class="quiet">{t.text}</p>}
        </div>
      ))}
      {thinking && <p role="status">Claude is thinking… <small class="quiet">You can leave this page, the answer waits here.</small></p>}
      {last.state === 'failed' && <p class="bad">{last.problem}</p>}
      {last.text && <p>{last.text}</p>}
      {change && <Suggested change={change} />}
      {problem}
      {!thinking && (
        <>
          <div class="row">
            {change?.current && <button class="primary" disabled={busy} onClick={() => answer(true)}>Accept</button>}
            {last.state === 'failed' && data.ready && !data.full && data.may_reply && <button class="primary" disabled={busy} onClick={() => ask(last.question)}>Try again</button>}
            <button class="link" disabled={busy} onClick={() => answer(false)}>{change?.current ? 'Decline' : 'Close'}</button>
            {last.state === 'answered' && data.ready && !data.full && data.may_reply && draft === undefined && <button class="link" disabled={busy} onClick={() => setDraft('')}>Write back</button>}
          </div>
          {full || form}
        </>
      )}
    </section>
  );
}

// ---------- settings ----------

const dollars = (n: number) => `$${n.toFixed(2)}`;
const month = () => new Date().toLocaleDateString('en-GB', { month: 'long', timeZone: 'Europe/Zurich' });

export function ClaudePage() {
  const { data, error } = useData<ClaudeView>('claude');
  const { message, busy, run } = useChange('claude');
  const [limit, setLimit] = useDraft<string | undefined>('claude/limit', undefined);
  const [wrong, setWrong] = useState('');
  if (!data) return <><Back to="/plan" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  return (
    <>
      <Back to="/plan" />
      <h1>Claude in the app</h1>
      {(message || wrong) && <p class="bad" role="alert">{message || wrong}</p>}
      <section class="card">
        <div class="switch">
          <div>Ask Claude<small class="quiet">about a meal, on its page and while cooking</small></div>
          <button class="toggle" role="switch" aria-checked={data.active} aria-label="Ask Claude" disabled={busy} onClick={() => run('claude', { active: !data.active })}>{data.active ? 'On' : 'Off'}</button>
        </div>
        {!data.key && <p class="bad">There is no key for Claude yet, so it cannot be asked.</p>}
        <p class="quiet">Claude only suggests. Nothing changes until you accept it.</p>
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
        <p>The meal, the next days, your pantry, food values and planning rules. Never supplements or medicines.</p>
        <p class="quiet">Questions and answers are deleted here after 30 days.</p>
      </section>
      <section class="card">
        <h2>Talking to Claude</h2>
        <p>Not there yet. First a test shows what understands you best.</p>
        <p><Link to="/speech-test">Speech test ▸</Link></p>
      </section>
    </>
  );
}

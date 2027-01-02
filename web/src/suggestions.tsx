// Suggestions: one line on a day, a count on the week, and the page that shows all of them.
import { useContext, useEffect, useState } from 'preact/hooks';
import type { Balance, ChangeView, DayView, Meaning, Suggestion } from '../../server/plan.ts';
import { formatFood } from '../../shared/amounts.ts';
import { isWhole, whyOff } from '../../shared/fit.ts';
import { today } from '../../shared/plan.ts';
import type { PlanChangeInput } from '../../shared/schema.ts';
import { clearlyOff, effectText, inText, mostUrgent, offWords, okayOf, useUpText } from '../../shared/suggest.ts';
import { inShort } from '../../shared/today.ts';
import { levelOf } from '../../shared/week.ts';
import { Beside, load, post, send, useCached, useData, useNet, useShared } from './data.ts';
import { Link } from './nav.tsx';
import { Back, Suggested, fitting, longDate, lines, offerBack, shortDate, useChange } from './plan.tsx';
import { SwapSign } from './signs.tsx';
import { openTalk, useNotice, type TalkData } from './talk.tsx';
import { One, type useToUse } from './unplanned.tsx';
import { offerUndo } from './undo.tsx';

const count = (n: number) => (n === 1 ? '1 suggestion' : `${n} suggestions`);
/** Open suggestions of all days that still fit the plan, the next day first. Loaded by the page or by the menu, whoever is there. */
export function useSuggestions(): Suggestion[] | undefined {
  const all = useShared<Suggestion[]>('suggestions');
  return all && fitting(all).sort((a, b) => a.dates[0]!.localeCompare(b.dates[0]!));
}
/** Amounts that bring a day into its targets, worked out again whenever its meals change. Nothing without a day. */
function useFix(day: DayView | null) {
  const path = day ? `balance/${day.date}` : '';
  const beside = useContext(Beside);
  const found = useCached<{ fix: Balance | null }>(path);
  useEffect(() => { if (path && !(beside && found)) void load(path).catch(() => {}); }, [path, beside, day?.meals.map((m) => `${m.id}${m.version}${m.eaten?.version}`).join()]);
  return found;
}

/** The round button on the week. Nothing without suggestions. */
export const Count = ({ n }: { n: number }) => (n ? <Link class="count" to="/suggestions" aria-label={count(n)}><SwapSign silent /><span>{n}</span></Link> : null);

/** What a suggestion changes, in words: the new dish instead of the old one. Of the same dish only what is different. */
export function Means({ change: c, day }: { change: ChangeView; /** The page names the day already. */ day?: string }) {
  return (
    <>
      {c.meals.map(({ id, date, before: a, after: b }) => {
        const on = date === day ? '' : `${shortDate(date)}: `;
        if (!a || !b) return <p key={id}>{on}{b ? <>New{b.role !== b.recipe.title && ` for ${b.role.toLowerCase()}`}: <b>{b.recipe.title}</b></> : <><b>Leave out</b> {a?.recipe.title}</>}</p>;
        if (a.recipe.title !== b.recipe.title) return <p key={id}>{on}<b>{b.recipe.title}</b> instead of {a.recipe.title}</p>;
        if (a.date !== b.date) return <p key={id}><b>{b.recipe.title}</b> on {shortDate(b.date)} instead of {shortDate(a.date)}</p>;
        const [was, now] = [lines(a), lines(b)];
        const keys = [...new Set([...was.keys(), ...now.keys()])].filter((k) => was.get(k) !== now.get(k));
        return <p key={id}>{on}{b.recipe.title}: {keys.length === 0 ? 'other steps or another place in the day' : keys.length > 3 ? 'other amounts' : keys.map((k, i) => <span key={k}>{i > 0 && ', '}{now.get(k) ? <><b>{now.get(k)}</b>{was.get(k) && ` instead of ${was.get(k)}`}</> : <><b>without</b> {was.get(k)}</>}</span>)}</p>;
      })}
      {c.other.map((o) => <p key={o}>{o.replace(/^(\d{4}-\d\d-\d\d): (.)/, (_, d: string, first: string) => (d === day ? '' : `${shortDate(d)}: `) + first.toUpperCase())}</p>)}
    </>
  );
}

/** Says yes or no to a suggestion, both with Undo. */
export function useAnswer(...reload: string[]) {
  const { message, busy, run } = useChange(...reload);
  const accept = async (c: ChangeView) => { if (await run(`plan-changes/${c.id}/accept`, {})) offerBack(c, reload); };
  /** `okay`: what else is saved with the no, and how it is taken back. */
  const decline = async (c: ChangeView, text = 'Declined', back?: () => Promise<unknown>) => {
    if (await run(`plan-changes/${c.id}/decline`, {})) offerUndo(text, Promise.resolve(true), async () => {
      try {
        await back?.();
        await post(`plan-changes/${c.id}/reopen`, {}, reload);
      } catch (e) {
        return `Not undone: ${(e as Error).message}`;
      }
    });
  };
  return { message, busy, run, accept, decline };
}

/**
 * The one place on a day for everything that waits for an answer. One line: food that has to be used comes before any number.
 * A tap opens what it is about and the answers.
 */
export function DayLine({ day, all, toUse, reload }: { day: DayView; all?: Suggestion[]; toUse: ReturnType<typeof useToUse>; reload: string[] }) {
  const now = today();
  const { date } = day;
  const beside = useContext(Beside);
  const notice = useNotice(date === now && !beside);
  const open = day.meals.some((m) => !m.eaten);
  const mine = (all ?? []).filter((c) => c.dates.includes(date));
  const off = open && isWhole(day) ? clearlyOff(day.checks) : [];
  const own = off.length > 0 && !mine.length && !day.okay;
  const found = useFix(own && date >= now ? day : null);
  const fix = found?.fix;
  const { message, busy, accept, decline } = useAnswer('suggestions', 'talk', ...reload);
  const { message: refused, busy: saving, run, changeUndo } = useChange('suggestions', 'talk', ...reload);
  const { offline } = useNet();
  const claude = useCached<TalkData>('talk');
  if (date < now || !all) return null;
  const food = mostUrgent([...mine.flatMap((c) => c.uses), ...toUse.shown.map((u) => ({ name: u.name, use_by: u.use_by, best_before: false }))]);
  const worst = off[0];
  const other = mine[0] ? inShort(mine[0].meals, mine[0].other) : notice && !notice.change ? notice.why[0] : undefined;
  if (!food && !worst && !other) return null;

  const fixes = mine.length + toUse.shown.length + (fix ? 1 : 0);
  const quiet = day.okay && !mine.length;
  const okay = (data: PlanChangeInput[]) => changeUndo('OK’d. Nobody asks again unless it gets further off', ...data);
  const fine: PlanChangeInput = { kind: 'day', id: date, base_version: day.version, data: { okay: okayOf(day.checks) } };
  /** No to the suggestion, and the day stays as it is. */
  const asIs = async (c: Suggestion) => {
    if (!worst) return decline(c);
    let undo: PlanChangeInput[] = [];
    if (await run('plan', { changes: [fine] }, undefined, (a) => { undo = (a as { undo: PlanChangeInput[] }).undo; })) await decline(c, 'OK’d. Nobody asks again unless it gets further off', () => send('plan', { changes: undo }));
  };
  const askClaude = !claude?.ready || offline ? null : <button class="link" onClick={() => openTalk(`${longDate(date)} is ${off.map(offWords).join(', ')}. What would bring it into the target?`)}>Ask Claude</button>;
  const why = found && !fix ? whyOff(day) : null;
  const foods = toUse.shown.map((u) => <One key={u.lot_id} of={u} reload={reload} later={() => toUse.later(u)} />);
  /** What the line names comes first inside, too. */
  const first = toUse.shown.some((u) => u.name === food?.name);
  return (
    <details class="day-line">
      <summary>
        {food ? <b>{useUpText(food, now)}</b> : worst ? <b class={quiet ? 'quiet' : levelOf(worst)}>{offWords(worst)}</b> : <b>{other}</b>}
        {fixes > 0 ? <span class="see"><SwapSign silent />See {food || worst ? (fixes > 1 ? `${fixes} fixes` : 'fix') : fixes > 1 ? count(fixes) : 'suggestion'}</span> : quiet ? <span class="okayed">✓ OK’d</span> : worst ? found && <span class="okayed">No suggestion</span> : <span class="see">See why</span>}
      </summary>
      {(message || refused) && <p class="bad" role="alert">{message || refused}</p>}
      {first && foods}
      {mine.map((c) => {
        const d = c.days.find((x) => x.date === date);
        const effect = d && effectText(d.before.checks, d.after.checks);
        return (
          <div class="fix" key={c.id}>
            <Means change={c} day={date} />
            {effect && <p class="quiet">{effect.text}</p>}
            <div class="row">
              <button class={c === mine[0] ? 'primary' : ''} disabled={busy || saving} onClick={() => accept(c)}>Accept</button>
              <button class="link" disabled={busy || saving} onClick={() => asIs(c)}>{worst ? 'OK as is' : 'No'}</button>
              <Link class="link" to={`/suggestions/${c.id}`}>See details</Link>
            </div>
          </div>
        );
      })}
      {fix && (
        <div class="fix">
          {food && <p><b class={levelOf(worst!)}>{offWords(worst!)}</b></p>}
          {fix.lines.map((l) => <p key={l.key}>{l.meal}: <b>{l.now} {l.food}</b> instead of {l.was}</p>)}
          <p class="quiet">Then the day is on target</p>
          <div class="row">
            <button disabled={saving} onClick={() => changeUndo('Amounts changed', ...fix.changes)}>Use these amounts</button>
            <button class="link" disabled={saving} onClick={() => okay([fine])}>OK as is</button>
          </div>
        </div>
      )}
      {!first && foods}
      {notice && !notice.change && (
        <div class="fix">
          {notice.why.filter((w) => w !== other || food || worst).map((w) => <p class="quiet" key={w}>{w}</p>)}
          {notice.text && <p>{notice.text}</p>}
          <div class="row">
            <button disabled={saving} onClick={() => run(`notices/${notice.id}/close`, {})}>OK</button>
            <button class="link" disabled={offline} onClick={() => openTalk()}>Talk about it</button>
          </div>
        </div>
      )}
      {found && !fix && (
        <div class="fix">
          {food && <p><b class={levelOf(worst!)}>{offWords(worst!)}</b></p>}
          <p>Amounts within 10% are not enough.{why?.unsure && ` ${why.line}`}</p>
          <div class="row"><button disabled={saving} onClick={() => okay([fine])}>OK as is</button>{askClaude}</div>
        </div>
      )}
      {quiet && worst && (
        <div class="fix">
          <p>You OK’d this day. Nobody asks again unless it gets further off.</p>
          <div class="row"><button disabled={saving} onClick={() => changeUndo('No longer OK’d', { ...fine, data: { okay: null } })}>Look for a fix</button></div>
        </div>
      )}
    </details>
  );
}

/** All suggestions, the next day first. `id`: the one that was tapped comes first. */
export function SuggestionsPage({ id }: { id?: string }) {
  const { data, error } = useData<Suggestion[]>('suggestions');
  const { message, busy, run, accept, decline } = useAnswer('suggestions', 'talk');
  const [no, setNo] = useState<ChangeView>();
  if (!data) return <><Back to="/plan" /><h1>Suggestions</h1><p class={error ? 'bad' : ''}>{error ?? 'Loading…'}</p></>;
  const list = fitting(data).sort((a, b) => +(b.id === id) - +(a.id === id) || a.dates[0]!.localeCompare(b.dates[0]!));
  const all = async () => {
    const done: ChangeView[] = [];
    for (const c of list) {
      if (!(await run(`plan-changes/${c.id}/accept`, {}))) break;
      done.unshift(c);
    }
    if (done.length) offerUndo(done.length === list.length ? 'All changed as suggested' : `${done.length} changed as suggested`, Promise.resolve(true), async () => {
      try {
        for (const c of done) await send(`plan-changes/${c.id}/undo`, {});
      } catch (e) {
        return `Not undone: ${(e as Error).message}`;
      }
      for (const c of done) await send(`plan-changes/${c.id}/reopen`, {}).catch(() => {});
      await load('suggestions').catch(() => {});
    });
  };
  // Undo brings it back: then the question why is gone.
  const why = no && !data.some((c) => c.id === no.id) ? no : undefined;
  return (
    <>
      <Back to={id ? `/day/${list[0]?.id === id ? list[0].dates[0] : today()}` : '/plan'} />
      <h1>{list.length ? count(list.length) : 'Suggestions'}</h1>
      {message && <p class="bad" role="alert">{message}</p>}
      {why && <WhyNot key={why.id} change={why} done={() => setNo(undefined)} />}
      {!list.length && <p class="quiet">Nothing waits for an answer.</p>}
      {list.map((c) => <Card key={c.id} change={c} main={list.length === 1} busy={busy} accept={accept} decline={async (c) => { await decline(c); setNo(c); }} />)}
      {list.length > 1 && <p><button class="primary accept-all" disabled={busy} onClick={all}>{list.length === 2 ? 'Accept both' : `Accept all ${list.length}`}</button></p>}
    </>
  );
}

/** After a no: what Claude should keep in mind. Only asked where a dish was suggested, and without an answer the day alone counts. */
function WhyNot({ change: c, done }: { change: ChangeView; done: () => void }) {
  const { message, busy, run } = useChange();
  const [said, setSaid] = useState(false);
  const dish = c.meals.length === 1 && c.meals[0]!.after && c.meals[0]!.after.recipe.title !== c.meals[0]!.before?.recipe.title ? c.meals[0]!.after : undefined;
  if (!dish) return null;
  const say = async (why: 'day' | 'dish') => { if (await run(`plan-changes/${c.id}/why`, { why })) setSaid(true); };
  return (
    <section class="ask" role="status">
      <p><b>No to:</b> {dish.recipe.title}, {shortDate(dish.date)}</p>
      {message && <p class="bad" role="alert">{message}</p>}
      {said ? <p class="quiet">Claude keeps that in mind.</p> : (
        <div class="confirm">
          <button disabled={busy} onClick={() => say('day')}>Not that day</button>
          <button disabled={busy} onClick={() => say('dish')}>Not this dish for now</button>
          <button class="link" onClick={done}>No reason</button>
        </div>
      )}
    </section>
  );
}

const names = (list: string[]) => (list.length > 3 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(', '));
/** "decide by 18:45", "decide by Sat 2 Jan, something has to be bought". */
function byText({ by }: Meaning, date?: string): string {
  if (!by) return '';
  const day = by.date === today() ? 'today' : shortDate(by.date);
  // The day of the meal itself stands right before this.
  return ` · decide by ${by.time && by.date === date ? by.time : by.time ? `${day}, ${by.time}` : day}${by.why === 'thaw' ? ', something has to thaw' : by.why === 'buy' ? ', something has to be bought' : ''}`;
}

/** A suggestion to answer, on its page and in the conversation with Claude. `main`: it has the yellow button. */
export function Card({ change: c, main, busy, accept, decline }: { change: ChangeView & { uses?: Suggestion['uses'] }; main: boolean; busy: boolean; accept: (c: ChangeView) => unknown; decline: (c: ChangeView) => unknown }) {
  const { data } = useData<{ meaning: Meaning | null }>(`suggestions/${c.id}`);
  const claude = useCached<TalkData>('talk');
  const { offline } = useNet();
  const m = data?.meaning;
  const meals = c.meals.some((x) => x.after?.recipe.items.length);
  const good = [
    ...c.days.flatMap((d) => { const e = effectText(d.before.checks, d.after.checks); return e ? [{ ok: e.good, text: c.days.length > 1 ? `${shortDate(d.date)}: ${e.text}` : e.text }] : []; }),
    ...(c.uses ?? []).map((u) => ({ ok: true, text: useUpText(u, today()).replace(/^Use/, 'Uses') })),
    ...(m ? [
      ...(!meals ? [] : m.buy.length ? [{ ok: false, text: `Goes on the shopping list: ${names(m.buy)}` }] : [{ ok: true, text: 'Nothing new has to be bought' }]),
      ...(m.thaw.length ? [{ ok: false, text: `Has to come out of the freezer: ${names(m.thaw)}` }] : []),
      ...m.cook.map((x) => ({ ok: false, text: c.uses?.some((u) => u.name === x) ? `That is not enough, more ${inText(x)} has to be cooked` : `${x} has to be cooked for it` })),
      ...m.left.map((u) => ({ ok: false, text: `${formatFood(u.amount.amount, u.amount.unit, true)} ${inText(u.name)} then has no meal, use by ${shortDate(u.use_by)}` })),
      ...(m.min ? [{ ok: m.min.now < m.min.was, text: `${m.min.now} min instead of ${m.min.was}` }] : []),
    ] : []),
  ];
  const about = c.meals.length === 1 && (c.meals[0]!.after ?? c.meals[0]!.before);
  return (
    <section class="suggested">
      {c.dates.length > 0 && <small class="quiet">{c.dates.map((d) => (d === today() ? 'Today' : shortDate(d))).join(', ')}{about && `, ${about.role.toLowerCase()}`}{m && byText(m, c.dates[0])}</small>}
      <Means change={c} day={c.dates[0]} />
      <p class="quiet">{c.reason}</p>
      {c.current && good.length > 0 && <ul class="effects">{good.map((g) => <li key={g.text} class={g.ok ? 'good' : ''}>{g.text}</li>)}</ul>}
      <div class="row">
        {c.current && <button class={main ? 'primary' : ''} disabled={busy} onClick={() => accept(c)}>Accept</button>}
        {c.current && about && c.uses && claude?.ready && <button class="link" disabled={offline} onClick={() => openTalk(`Another idea for ${about.role.toLowerCase()} on ${longDate(about.date)}, please, not ${about.recipe.title}.`)}>Another idea</button>}
        <button class="link" disabled={busy} onClick={() => decline(c)}>{c.current ? 'No' : 'Remove'}</button>
      </div>
      {c.current ? (c.meals.length > 0 || c.days.length > 0) && <details><summary>Amounts and numbers</summary><Suggested change={c} /></details> : <Suggested change={c} />}
    </section>
  );
}

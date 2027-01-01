// Supplements and medicines: what to take today, the list, and one of them with its supply and history.
import { useState } from 'preact/hooks';
import type { DayView, SupplementView, SupplementsView, WeekView } from '../../server/plan.ts';
import { today } from '../../shared/plan.ts';
import { SUPPLEMENT_DEFAULTS, type Supplement } from '../../shared/schema.ts';
import { doseText, lowText, type Due } from '../../shared/supplements.ts';
import { load, parseNumber, post, useData, useDraft } from './data.ts';
import { Swipe, clearNotifications } from './meals.tsx';
import { Link, goUp } from './nav.tsx';
import { Back, ByClaude, newId, shortDate, useChange } from './plan.tsx';
import { offerUndo } from './undo.tsx';

const clockText = (time: string) => time.replace(/^0/, '');
const whenText = (d: Due) => [
  d.with ? `${d.with.out ? 'Take along, with' : 'With'} ${d.with.title}` : d.timing === 'fat' ? 'With a fatty meal' : '',
  d.hint, d.timing === 'time' && !d.hint ? `By ${clockText(d.at!)}` : '',
].filter(Boolean).join(' · ');

/** Each one with its own tick. Those taken only now and then wait below. */
export function TakeCard({ day, reload }: { day: DayView; reload: string }) {
  const { message, busy, change } = useChange(reload);
  const can = day.date <= today();
  if (!day.take.length) return null;
  const set = (list: Due[], status: 'taken' | 'skipped' | null) => {
    const ids = list.map((d) => d.id);
    if (status) for (const d of list) if (!day.take.some((o) => o.at === d.at && o.timing === d.timing && !o.intake && !ids.includes(o.id))) void clearNotifications(`take/${day.date}/${d.timing}/${d.at}`).catch(() => {});
    const saved = change(...list.map((d) => ({ kind: 'intake' as const, id: `${d.id}/${day.date}`, base_version: d.intake?.version ?? null, data: status && { status } })));
    if (status) offerUndo(`${status === 'taken' ? 'Taken' : 'Skipped'}: ${list.length > 2 ? `all ${list.length}` : list.map((d) => d.name).join(', ')}`, saved, async () => {
      if (!(await saved)) return;
      try {
        const now = (await load<WeekView>(reload)).days.find((d) => d.date === day.date)?.take.filter((d) => ids.includes(d.id) && d.intake) ?? [];
        if (now.length) await post('plan', { changes: now.map((d) => ({ kind: 'intake', id: `${d.id}/${day.date}`, base_version: d.intake!.version, data: null })) }, [reload]);
      } catch (e) {
        return `Not undone: ${(e as Error).message}`;
      }
    });
    return saved;
  };
  const daily = day.take.filter((d) => d.at);
  const free = day.take.filter((d) => !d.at);
  const open = daily.filter((d) => !d.intake);
  const row = (d: Due) => {
    const state = d.intake?.status;
    return (
      <li key={d.id} class={state === 'taken' ? 'eaten' : state ?? ''}>
        <Swipe on={can && !state && !busy} words={['Taken', 'Skipped']} right={() => set([d], 'taken')} left={() => set([d], 'skipped')}>
          {can && <button class="mark" disabled={busy} aria-label={state ? `${state === 'taken' ? 'Taken' : 'Skipped'}: ${d.name}. Tap to undo` : `Taken: ${d.name}`} onClick={() => set([d], state ? null : 'taken')}><span>{state === 'taken' ? '✓' : state ? '–' : ''}</span></button>}
          <Link to={`/supplement/${d.id}`}><span class="name"><span class="title">{d.name}</span> <small>{d.dose}</small><small class="sum">{state === 'skipped' && <b>Skipped · </b>}{whenText(d)}</small></span></Link>
          {can && !state && d.at && <button class="link quiet" disabled={busy} aria-label={`Skip: ${d.name}`} onClick={() => set([d], 'skipped')}>Skip</button>}
        </Swipe>
      </li>
    );
  };
  return (
    <section class="take">
      {message && <p class="bad" role="alert">{message}</p>}
      <details open={open.length > 0 && can}>
        <summary>To take{can && daily.length > 0 && <small class="quiet"> {open.length ? `${open.length} of ${daily.length} open` : 'all done ✓'}</small>}</summary>
        <ul class="rows meals">{daily.map(row)}</ul>
        {can && open.length > 1 && <div class="row under"><span /><button class="link" disabled={busy} onClick={() => set(open, 'taken')}>All taken</button></div>}
        {free.length > 0 && (
          <details open={free.some((d) => d.intake)}>
            <summary class="quiet">Now and then ({free.length})</summary>
            <ul class="rows meals">{free.map(row)}</ul>
          </details>
        )}
      </details>
    </section>
  );
}

const supplyText = (s: Supplement & { supply: SupplementView['supply'] }) =>
  s.supply ? `${doseText({ amount: s.supply.left, unit: s.unit })} left, ${s.timing === 'free' ? `${s.supply.doses} times` : `${s.supply.doses} ${s.supply.doses === 1 ? 'day' : 'days'}`}` : 'not counted yet';
const TIMING = { time: 'At a time', fat: 'With a fatty meal', free: 'Now and then' } as const;
const plan = (s: Supplement) => (s.timing === 'time' ? `Daily, by ${clockText(s.time!)}` : s.timing === 'fat' ? 'Daily, with a fatty meal' : 'Now and then');

export function SupplementsPage() {
  const { data, error } = useData<SupplementsView>('supplements');
  if (!data) return <><Back to="/more" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  const now = data.supplements.filter((s) => !s.until_date || s.until_date >= data.today);
  const sections: [string, SupplementView[]][] = [['Medicines', now.filter((s) => s.medicine)], ['Supplements', now.filter((s) => !s.medicine)], ['Stopped', data.supplements.filter((s) => !now.includes(s))]];
  return (
    <>
      <Back to="/more" />
      <h1>Supplements and medicines</h1>
      {error && <p class="message bad">{error}. You see the last loaded version.</p>}
      {!data.supplements.length && <p class="message">Nothing entered yet. Add it here.</p>}
      {sections.map(([title, list]) => list.length > 0 && (
        <section key={title}>
          <h2 style={{ marginTop: '20px' }}>{title}</h2>
          <ul class="rows stock">
            {list.map((s) => (
              <li key={s.id}>
                <Link to={`/supplement/${s.id}`}>
                  <span class="name">{s.name} <small style={{ display: 'inline' }}>{doseText(s)}</small>
                    <small>{title === 'Stopped' ? `until ${shortDate(s.until_date!)}` : plan(s)}</small>
                    {title !== 'Stopped' && <small class={s.supply?.low && !s.ordered_on ? 'bad' : ''}>{supplyText(s)}{s.ordered_on && ` · ${s.prescribed ? 'renewed' : 'ordered'} ${shortDate(s.ordered_on)}`}</small>}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p class="add-row"><Link to="/supplement/new">+ Supplement or medicine</Link></p>
      <p class="quiet">Nourish does not check doses or whether things go together. Ask your doctor or pharmacist.</p>
      <ByClaude page="supplements" reload="supplements" />
    </>
  );
}

export function SupplementPage({ id }: { id: string }) {
  const { data, error } = useData<SupplementsView>('supplements');
  const [editing, setEditing] = useState(id === 'new');
  if (id === 'new') return <><Back to="/supplements" /><h1>New</h1><Form done={() => goUp('/supplements')} /></>;
  const s = data?.supplements.find((x) => x.id === id);
  if (!s) return <><Back to="/supplements" /><p class={`message ${error || data ? 'bad' : ''}`}>{error ?? (data ? 'Not found' : 'Loading…')}</p></>;
  if (editing) return <><button class="back" onClick={() => setEditing(false)}>‹ Cancel</button><h1>{s.name}</h1><Form key={s.version} old={s} done={() => setEditing(false)} /></>;
  return (
    <>
      <Back to="/supplements" />
      <h1>{s.name}</h1>
      <section class="card">
        <p><b>{doseText(s)}</b>{s.strength && <> · {s.strength}</>}</p>
        <p>{plan(s)}{s.hint && ` · ${s.hint}`}</p>
        {s.timing === 'fat' && <p class="quiet">The planned meal with the most fat, at home if possible.</p>}
        {s.timing !== 'free' && <p class="quiet">{!s.remind ? 'No reminder.' : s.important ? 'Reminds you every 2 hours until it is ticked.' : 'Reminds you once if it is not ticked.'}</p>}
        {s.product && <p>{s.product}{s.prescribed && ' · needs a prescription'}</p>}
        {s.note && <p style={{ whiteSpace: 'pre-wrap' }}>{s.note}</p>}
        <div class="row">{s.link && <a class="link" style={{ paddingLeft: 0 }} href={s.link} target="_blank" rel="noreferrer">Product page</a>}<button class="link" onClick={() => setEditing(true)}>Edit</button></div>
      </section>
      <SupplyCard s={s} />
      <History s={s} />
      <Stop s={s} />
    </>
  );
}

function SupplyCard({ s }: { s: SupplementView }) {
  const { message, busy, change } = useChange('supplements');
  const [draft, setDraft] = useDraft(`supplement/${s.id}/count`, '');
  const count = parseNumber(draft);
  const save = (data: object) => change({ kind: 'supplement', id: s.id, base_version: s.version, data });
  return (
    <section class="card">
      <h2>Supply</h2>
      {message && <p class="bad" role="alert">{message}</p>}
      <p class={s.supply?.low && !s.ordered_on ? 'bad' : ''}>{s.supply?.low && !s.ordered_on ? lowText(s, s.supply.doses) : supplyText(s)}</p>
      {s.ordered_on && <p class="quiet">{s.prescribed ? 'Renewed' : 'Ordered'} {shortDate(s.ordered_on)}, not here yet.</p>}
      <form class="row" onSubmit={async (e) => { e.preventDefault(); if (typeof count === 'number' && (await save({ count }))) setDraft(''); }}>
        <label>I have <input class="number" inputMode="decimal" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /> {units(s.unit)}</label>
        <button class="primary" disabled={busy || typeof count !== 'number'}>Save count</button>
      </form>
      <p class="quiet">Tick what you took today first.</p>
      <div class="row">
        {s.pack && s.supply && <button class="link" style={{ paddingLeft: 0 }} disabled={busy} onClick={() => save({ count: +(s.supply!.left + s.pack!).toFixed(4) })}>+ New pack of {+s.pack.toFixed(2)}</button>}
        {s.supply?.low && !s.ordered_on && <button class="link" disabled={busy} onClick={() => save({ ordered_on: today() })}>{s.prescribed ? 'Renewed' : 'Ordered'}</button>}
      </div>
    </section>
  );
}

function History({ s }: { s: SupplementView }) {
  const taken = s.days.filter((d) => d.status === 'taken').length;
  const past = s.days.filter((d) => d.status || d.date < today());
  if (!past.length) return null;
  return (
    <section class="card">
      <h2>Last 4 weeks</h2>
      <p>Taken on {taken} of {past.length} {past.length === 1 ? 'day' : 'days'}</p>
      <ul class="history">
        {past.toReversed().map((d) => {
          const text = d.status === 'taken' ? `taken${d.amount !== s.amount ? `, ${doseText({ amount: d.amount!, unit: s.unit })}` : ''}` : d.status === 'skipped' ? 'skipped' : s.timing === 'free' ? 'not taken' : 'not ticked';
          return <li key={d.date}><Link class={d.status ?? (s.timing === 'free' ? 'free' : 'open')} to={`/day/${d.date}`} aria-label={`${shortDate(d.date)}: ${text}`}>{+d.date.slice(8)}<span>{d.status === 'taken' ? '✓' : d.status ? '–' : s.timing === 'free' ? '' : '?'}</span></Link></li>;
        })}
      </ul>
      <p class="quiet">✓ taken{s.timing !== 'free' && ', – skipped, ? not ticked'}. Tap a day to correct it.</p>
    </section>
  );
}

function Stop({ s }: { s: SupplementView }) {
  const { message, busy, change } = useChange('supplements');
  const [ask, setAsk] = useState<'stop' | 'remove'>();
  const stopped = !!s.until_date;
  const act = async (data: object | null) => { if (await change({ kind: 'supplement', id: s.id, base_version: s.version, data })) { setAsk(undefined); if (!data) goUp('/supplements'); } };
  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {!ask ? (
        <div class="row">
          {stopped ? <button class="link" disabled={busy} onClick={() => act({ until_date: null })}>Taking it again</button> : <button class="link" onClick={() => setAsk('stop')}>Stopped taking it</button>}
          <button class="danger" onClick={() => setAsk('remove')}>Remove</button>
        </div>
      ) : (
        <div class="ask" role="alert">
          <p>{ask === 'stop' ? <>Today is the last day. The history stays.{s.medicine && ' Do not stop a medicine without asking your doctor.'}</> : 'Remove it with its history? If you only stopped, use "Stopped taking it".'}</p>
          <div class="row"><button class={ask === 'stop' ? 'primary' : 'danger'} disabled={busy} onClick={() => act(ask === 'stop' ? { until_date: today() } : null)}>{ask === 'stop' ? 'Stop after today' : 'Remove'}</button><button class="link" onClick={() => setAsk(undefined)}>Cancel</button></div>
        </div>
      )}
    </>
  );
}

const units = (unit: string) => doseText({ amount: 2, unit }).slice(2);
const num = (n: number | null | undefined) => (n == null ? '' : String(n));
function Form({ old, done }: { old?: SupplementView; done: () => void }) {
  const { message, busy, change } = useChange('supplements');
  const s = { ...SUPPLEMENT_DEFAULTS, name: '', amount: 1, ...old };
  const [d, setD] = useDraft(`supplement/${old?.id ?? 'new'}`, {
    name: s.name, product: s.product, strength: s.strength, medicine: s.medicine, prescribed: s.prescribed, amount: num(s.amount), unit: s.unit, timing: s.timing as Supplement['timing'], time: s.time ?? '10:00',
    hint: s.hint, remind: s.remind, important: s.important, note: s.note, link: s.link, pack: num(s.pack), warn_at: num(s.warn_at),
  });
  const set = (v: Partial<typeof d>) => setD({ ...d, ...v });
  const [amount, pack, warn_at] = [parseNumber(d.amount), parseNumber(d.pack), parseNumber(d.warn_at)];
  const ok = d.name.trim() && d.unit.trim() && !!amount && pack !== undefined && pack !== 0 && typeof warn_at === 'number' && (d.timing !== 'time' || d.time);
  const text = (key: 'name' | 'product' | 'strength' | 'hint' | 'link', label: string, more: object = {}) =>
    <label class="field wide">{label}<input value={d[key]} onInput={(e) => set({ [key]: e.currentTarget.value })} {...more} /></label>;
  const number = (key: 'pack' | 'warn_at', label: string, after: string) =>
    <label class="field">{label}<span><input class="number" inputMode="decimal" value={d[key]} onInput={(e) => set({ [key]: e.currentTarget.value })} /> {after}</span></label>;
  const pick = <T,>(label: string, value: T, options: [T, string][], choose: (v: T) => void) => (
    <div class="choice" role="group" aria-label={label}>{options.map(([v, name]) => <button type="button" key={name} aria-pressed={value === v} onClick={() => choose(v)}>{name}</button>)}</div>
  );
  return (
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (ok && (await change({ kind: 'supplement', id: old?.id ?? newId(), base_version: old?.version ?? null, data: { ...d, amount: amount!, pack: pack ?? null, warn_at: warn_at!, time: d.timing === 'time' ? d.time : null } }))) done();
    }}>
      {message && <p class="bad" role="alert">{message}</p>}
      <section class="card">
        {pick('Kind', d.medicine, [[true, 'Medicine'], [false, 'Supplement']], (medicine) => set({ medicine, ...(!medicine && { prescribed: false }) }))}
        {text('name', 'Name, as in the reminder', { required: true, maxLength: 40 })}
        <div class="field">Dose<span><input class="number" inputMode="decimal" required aria-label="Amount" value={d.amount} onInput={(e) => set({ amount: e.currentTarget.value })} /> <input style={{ width: '7em' }} required aria-label="Unit, such as capsule" value={d.unit} onInput={(e) => set({ unit: e.currentTarget.value })} /></span></div>
        {text('strength', 'Strength')}
        {text('product', 'Product')}
        {d.medicine && pick('Prescription', d.prescribed, [[true, 'Prescription'], [false, 'No prescription']], (prescribed) => set({ prescribed }))}
      </section>
      <section class="card">
        <h2>When</h2>
        {pick('When', d.timing, (Object.entries(TIMING) as [Supplement['timing'], string][]), (timing) => set({ timing }))}
        {d.timing === 'time' && <label class="field">Remind if not ticked by<input type="time" required value={d.time} onInput={(e) => set({ time: e.currentTarget.value })} /></label>}
        {d.timing === 'free' ? <p class="quiet">Tick it when you take it. No reminder.</p> : <>
          {pick('Reminder', d.remind, [[true, 'Remind'], [false, 'No reminder']], (remind) => set({ remind }))}
          {d.remind && pick('How important', d.important, [[false, 'Once'], [true, 'Until ticked']], (important) => set({ important }))}
        </>}
        {text('hint', 'Hint for the day', { maxLength: 60, placeholder: 'e.g. first thing in the morning' })}
      </section>
      <section class="card">
        <h2>Supply and notes</h2>
        {number('pack', 'Pack size', units(d.unit))}
        {number('warn_at', 'Say so at', 'times left')}
        <label class="field wide">Note<textarea rows={4} value={d.note} onInput={(e) => set({ note: e.currentTarget.value })} /></label>
        {text('link', 'Link', { type: 'url' })}
      </section>
      <button class="primary" disabled={busy || !ok}>Save</button>
    </form>
  );
}

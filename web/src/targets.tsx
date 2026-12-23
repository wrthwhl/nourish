// Targets for gym and rest days, and the planning rules Claude reads.
import { useState } from 'preact/hooks';
import type { PlanningView } from '../../server/plan.ts';
import { TARGETS, targetFor, today } from '../../shared/plan.ts';
import { DAY_TYPES, RULES_ID, type DayType, type Target } from '../../shared/schema.ts';
import { parseNumber, useData, useDraft } from './data.ts';
import { NUTRIENT } from './macros.tsx';
import { Back, ByClaude, NoteCard, Suggestions, shortDate, useChange } from './plan.tsx';

const NAME: Record<DayType, string> = { gym: 'Gym day', rest: 'Rest day' };

export function TargetsPage() {
  const { data, error } = useData<PlanningView>('planning');
  const { message, change } = useChange('planning');
  return (
    <>
      <Back to="/plan" />
      <h1>Targets and rules</h1>
      {error && <p class="message bad">{error}</p>}
      {message && <p class="bad" role="alert">{message}</p>}
      {!data ? !error && <p class="message">Loading…</p> : (
        <>
          <Suggestions changes={data.changes} reload="planning" />
          <ByClaude page="targets" reload="planning" />
          {DAY_TYPES.map((t) => <TargetCard key={t} type={t} all={data.targets} change={change} />)}
          <NoteCard field="rules" title="Planning rules" value={data.rules?.text ?? ''} save={(text) => change({ kind: 'rules', base_version: data.rules?.version ?? null, data: { text } })} />
          <p class="quiet">Claude reads these before planning.</p>
        </>
      )}
    </>
  );
}

const range = (t: Target, name: (typeof TARGETS)[number][1]) => {
  const [min, max] = [t[`${name}_min`], t[`${name}_max`]];
  return min === null && max === null ? 'no target' : min === null ? `up to ${max}` : max === null ? `from ${min}` : `${min}–${max}`;
};

function TargetCard({ type, all, change }: { type: DayType; all: Target[]; change: ReturnType<typeof useChange>['change'] }) {
  const now = today();
  const current = targetFor(now, type, all);
  const later = all.filter((t) => t.day_type === type && t.from_date > now).reverse();
  const [draft, setDraft] = useDraft<Record<string, string> | undefined>(`target/${type}`, undefined);
  const [message, setMessage] = useState('');
  const start = () => setDraft({ from: now, ...Object.fromEntries(TARGETS.flatMap(([, n]) => [`${n}_min`, `${n}_max`]).map((k) => [k, String((current as Record<string, unknown> | null)?.[k] ?? '')])) });
  const show = (t: Target) => (
    <table class="checks">{TARGETS.map(([n, name]) => <tr key={n}><th scope="row">{NUTRIENT[n][0]}</th><td>{range(t, name)} {NUTRIENT[n][1]}</td></tr>)}</table>
  );
  if (draft) {
    const field = (k: string, label: string) => <input class="number" inputMode="decimal" aria-label={label} placeholder="–" value={draft[k]} onInput={(e) => setDraft({ ...draft, [k]: e.currentTarget.value })} />;
    return (
      <form class="card" onSubmit={async (e) => {
        e.preventDefault();
        const { from, ...numbers } = draft;
        const values = Object.fromEntries(Object.entries(numbers).map(([k, v]) => [k, parseNumber(v)]));
        if (Object.values(values).some((v) => v === undefined)) return setMessage('Only numbers, please.');
        const wrong = TARGETS.find(([, n]) => values[`${n}_min`] != null && values[`${n}_max`] != null && values[`${n}_min`]! > values[`${n}_max`]!);
        if (wrong) return setMessage(`${NUTRIENT[wrong[0]][0]}: the first number is higher than the second.`);
        if (!from) return setMessage('Choose a date.');
        const id = `${type}/${from}`;
        if (await change({ kind: 'target', id, base_version: all.find((t) => t.id === id)?.version ?? null, data: values as Record<string, number | null> })) setDraft(undefined);
      }}>
        <h2>{NAME[type]}</h2>
        {TARGETS.map(([n, name]) => <div class="field" key={n}>{NUTRIENT[n][0]}<span class="range">{field(`${name}_min`, `${NUTRIENT[n][0]} from`)} – {field(`${name}_max`, `${NUTRIENT[n][0]} to`)} {NUTRIENT[n][1]}</span></div>)}
        <label class="field">From day<input type="date" value={draft.from} onInput={(e) => setDraft({ ...draft, from: e.currentTarget.value })} /></label>
        <p class="quiet">Empty means no limit. Earlier days keep their targets.</p>
        {message && <p class="bad">{message}</p>}
        <button class="primary">Save</button> <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
      </form>
    );
  }
  return (
    <section class="card">
      <div class="editable"><h2 style={{ flex: 1, paddingTop: '10px' }}>{NAME[type]}{current && <span class="quiet"> · since {shortDate(current.from_date)}</span>}</h2><button class="link" aria-label={`Change targets for ${NAME[type].toLowerCase()}`} onClick={start}>Change</button></div>
      {current ? show(current) : <p class="quiet">No targets yet</p>}
      {later.map((t) => (
        <div key={t.id}>
          <div class="field"><b>From {shortDate(t.from_date)}</b><button class="danger" onClick={() => change({ kind: 'target', id: t.id, base_version: t.version, data: null })}>Remove</button></div>
          {show(t)}
        </div>
      ))}
    </section>
  );
}

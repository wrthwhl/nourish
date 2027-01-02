// One task: what to do, when, and how much it matters. Also the time of a meal.
import { useState } from 'preact/hooks';
import type { RecipeSummary, RecipeView } from '../../server/db.ts';
import type { MealView } from '../../server/plan.ts';
import { isDish } from '../../shared/macros.ts';
import { mainItem } from '../../shared/prep.ts';
import { TASK_DEFAULTS, type Task } from '../../shared/schema.ts';
import { timeText } from '../../shared/reminders.ts';
import { today } from '../../shared/plan.ts';
import { parseNumber, useData, useDraft } from './data.ts';
import { go, goUp, weekPath } from './nav.tsx';
import { Add, Back, newId, shortDate, useChange } from './plan.tsx';

type When = { time: string; exact: boolean; important: boolean };

function WhenFields({ value, reminds = true, set }: { value: When; reminds?: boolean; set: (v: Partial<When>) => void }) {
  return (
    <>
      <label class="field">Time<input type="time" value={value.time} onInput={(e) => set({ time: e.currentTarget.value })} /></label>
      {value.time && (
        <>
          <div class="choice" role="group" aria-label="How exact">
            <button type="button" aria-pressed={!value.exact} onClick={() => set({ exact: false })}>Around then</button>
            <button type="button" aria-pressed={value.exact} onClick={() => set({ exact: true })}>Exactly</button>
          </div>
          <div class="choice" role="group" aria-label="How important">
            <button type="button" aria-pressed={!value.important} onClick={() => set({ important: false })}>Normal</button>
            <button type="button" aria-pressed={value.important} onClick={() => set({ important: true })}>Important</button>
          </div>
          {reminds && <p class="quiet">{!value.important ? 'Reminds you once.' : value.exact ? 'Reminds you again after 10 and 30 minutes.' : 'Reminds you again after 2 hours.'}</p>}
        </>
      )}
    </>
  );
}

/** How much of a storable food to cook. All of it is then on the shopping list, not only what planned meals eat. */
function CookAmount({ id, value, set }: { id: string; value: string; set: (v: string) => void }) {
  const { data: r } = useData<RecipeView>(`recipes/${id}`);
  if (!r?.component) return null;
  const dish = isDish(r);
  return (
    <>
      <label class="field">{dish ? 'Portions' : `${r.names[mainItem(r).key]}, ${r.component.basis}`}<span><input class="number" inputMode="decimal" value={value} onInput={(e) => set(e.currentTarget.value)} />{!dish && ' g'}</span></label>
      <p class="quiet">{value.trim() ? 'Food for all of it is on the shopping list.' : 'Empty: only what your planned meals need is on the shopping list.'}</p>
    </>
  );
}

export function TaskPage({ id }: { id: string }) {
  const { data: task, error } = useData<Task>(`tasks/${id}`);
  if (!task) return <><Back to="/plan" /><p class={`message ${error ? 'bad' : ''}`}>{error ?? 'Loading…'}</p></>;
  return <TaskForm key={task.version} task={task} date={task.date} />;
}

export function TaskForm({ task, date }: { task?: Task; date: string }) {
  const start = { ...TASK_DEFAULTS, title: '', ...task, date, time: task?.time ?? '' };
  const [draft, setDraft] = useDraft(`task/${task?.id ?? `new/${date}`}`, { title: start.title, note: start.note, date, about: start.about as Task['about'], recipe_id: start.recipe_id as string | null, cook: start.cook === null ? '' : String(start.cook), time: start.time, exact: start.exact, important: start.important });
  const { message, busy, change } = useChange(weekPath(date), ...(draft.date === date ? [] : [weekPath(draft.date)]));
  const { data: recipes } = useData<RecipeSummary[]>('recipes');
  const [sure, setSure] = useState(false);
  const stores = task?.status === 'open' && recipes?.some((r) => r.id === task.recipe_id && r.is_component);
  const set = (v: Partial<typeof draft>) => setDraft({ ...draft, ...v });
  const stored = draft.about === 'prep' && !!recipes?.some((r) => r.id === draft.recipe_id && r.is_component);
  const cook = stored ? parseNumber(draft.cook) : null;
  const wrong = cook === undefined || (cook !== null && cook <= 0);
  const back = `/day/${date}`;
  /** Something to start: then "Save" is not the next thing to do, until something was typed. */
  const starts = !!task && (stores || !!task.recipe_id || (task.about === 'shop' && task.status === 'open'));
  const typed = draft.title !== start.title || draft.note !== start.note || draft.date !== date || draft.time !== start.time || draft.about !== start.about || draft.recipe_id !== start.recipe_id || draft.cook !== (start.cook === null ? '' : String(start.cook));
  /** One yellow button: what was typed has to be saved first. */
  const first = typed ? 'link' : 'primary';
  return (
    <>
      <Back to={back} />
      <h1>{task ? 'Task' : `New task, ${shortDate(date)}`}</h1>
      {message && <p class="bad" role="alert">{message}</p>}
      {task?.about === 'shop' && task.status === 'open' && <button class={first} onClick={() => go(`/shopping/${task.id}`)}>Open its list ▸</button>}
      {task && (stores ? <button class={first} onClick={() => go(`/prep/task/${task.id}`)}>Start prep ▸</button>
        : task.recipe_id ? <button class={first} onClick={() => go(`/r/${task.recipe_id}/cook`)}>Cook ▸</button>
        : task.about === 'prep' && task.status === 'open' && <button class="link" onClick={() => go(`/prep/task/${task.id}`)}>Start a prep session ▸</button>)}
      <form class="card" onSubmit={async (e) => {
        e.preventDefault();
        if (wrong) return;
        if (await change({ kind: 'task', id: task?.id ?? newId(), base_version: task?.version ?? null, data: { ...draft, cook: recipes ? cook : task?.cook ?? null, time: draft.time || null } })) goUp(back);
      }}>
        <label class="field wide">What<input required value={draft.title} onInput={(e) => set({ title: e.currentTarget.value })} /></label>
        <label class="field">Day<input type="date" required value={draft.date} onInput={(e) => set({ date: e.currentTarget.value })} /></label>
        <WhenFields value={draft} set={set} />
        {!draft.time && <p class="quiet">Without a time there is no reminder.{draft.about === 'shop' && ' The list then covers dinner that day and everything later.'}</p>}
        <div class="choice" role="group" aria-label="Kind">
          <button type="button" aria-pressed={draft.about === 'prep'} onClick={() => set({ about: 'prep' })}>Prep</button>
          <button type="button" aria-pressed={draft.about === 'shop'} onClick={() => set({ about: 'shop' })}>Shopping</button>
        </div>
        {draft.about === 'prep' && (
          <label class="field wide">Recipe<select value={draft.recipe_id ?? ''} onChange={(e) => set({ recipe_id: e.currentTarget.value || null, cook: '' })}>
            <option value="">None</option>{(recipes ?? []).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
          </select></label>
        )}
        {stored && <CookAmount id={draft.recipe_id!} value={draft.cook} set={(v) => set({ cook: v })} />}
        {wrong && <p class="bad">Please give a number, or leave it empty.</p>}
        <label class="field wide">Note<textarea rows={2} value={draft.note} onInput={(e) => set({ note: e.currentTarget.value })} /></label>
        <button class={starts && !typed ? 'link' : 'primary'} disabled={busy || !draft.title.trim()}>Save</button>
      </form>
      {task && (
        <div class="row">
          {sure ? <><span>Remove this task?</span><button class="danger" disabled={busy} onClick={async () => { if (await change({ kind: 'task', id: task.id, base_version: task.version, data: null })) goUp(back); }}>Remove</button><button class="link" onClick={() => setSure(false)}>Keep</button></>
            : <button class="danger" onClick={() => setSure(true)}>Remove</button>}
        </div>
      )}
    </>
  );
}

/** Tasks of past days that are still open. Nothing moves by itself. */
export function LateTasks({ tasks, reload }: { tasks: Task[]; reload: string }) {
  const { message, busy, change } = useChange(reload);
  if (!tasks.length) return null;
  const set = (t: Task, data: Partial<Task>) => change({ kind: 'task', id: t.id, base_version: t.version, data });
  return (
    <section class="card">
      <h2>Not done yet</h2>
      {message && <p class="bad" role="alert">{message}</p>}
      {tasks.map((t) => (
        <div key={t.id}>
          <div>{t.title} <small class="quiet">{shortDate(t.date)}</small></div>
          <div class="confirm wrap">
            {t.about === 'shop' ? <button aria-label={`Bought: ${t.title}`} onClick={() => go('/shopping/all')}>Bought it</button>
              : <button disabled={busy} aria-label={`Done: ${t.title}`} onClick={() => set(t, { status: 'done' })}>Done</button>}
            <button disabled={busy} aria-label={`Move to today: ${t.title}`} onClick={() => set(t, { date: today(), time: null })}>Move to today</button>
            <button disabled={busy} aria-label={`Not needed: ${t.title}`} onClick={() => set(t, { status: 'dropped' })}>Not needed</button>
          </div>
        </div>
      ))}
    </section>
  );
}

/** When to eat, and when to start cooking. Only for meals where it matters. */
export function MealTimeCard({ meal, reload }: { meal: MealView; reload: string[] }) {
  const { message, busy, change } = useChange(...reload);
  const [draft, setDraft] = useDraft<(When & { start: string }) | undefined>(`meal/${meal.id}/time`, undefined);
  const t = meal.time;
  const edit = () => setDraft({ time: t?.time ?? '', exact: t?.exact ?? false, important: t?.important ?? false, start: t?.start_min?.toString() ?? '' });
  if (!draft && !t) return <Add what="Time" open={edit} />;
  if (!draft) return (
    <section class="card">
      <h2>Time</h2>
      <div class="editable">
        <div class="text">{`${timeText(t!)}${t!.start_min === null ? '' : `, start cooking ${t!.start_min} min before`}${t!.important ? ', important' : ''}`}</div>
        <button class="link" aria-label="Edit time" onClick={edit}>Edit</button>
      </div>
    </section>
  );
  const start = draft.start.trim() === '' ? null : Number(draft.start);
  const wrong = start !== null && !(Number.isInteger(start) && start >= 0 && start <= 1440);
  return (
    <form class="card" onSubmit={async (e) => {
      e.preventDefault();
      if (wrong) return;
      const same = !draft.time && !t;
      if (same || (await change({ kind: 'meal_time', id: meal.id, base_version: t?.version ?? null, data: draft.time ? { time: draft.time, exact: draft.exact, important: draft.important, start_min: start } : null }))) setDraft(undefined);
    }}>
      <h2>Time</h2>
      {message && <p class="bad" role="alert">{message}</p>}
      <WhenFields value={draft} reminds={start !== null} set={(v) => setDraft({ ...draft, ...v })} />
      {draft.time && <label class="field">Start cooking before<span><input class="number" inputMode="numeric" value={draft.start} onInput={(e) => setDraft({ ...draft, start: e.currentTarget.value })} /> min</span></label>}
      {wrong && <p class="bad">Whole minutes, please.</p>}
      {draft.time && start === null && <p class="quiet">Without minutes there is no reminder, for example when eating out.</p>}
      <button class="primary" disabled={busy}>Save</button> <button type="button" class="link" onClick={() => setDraft(undefined)}>Cancel</button>
    </form>
  );
}

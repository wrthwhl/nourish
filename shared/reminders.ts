// Works out which reminders are due, from tasks and meal times. Never stored: moving or ticking something changes them at once.
import { addDays, today } from './plan.ts';
import type { ReminderSettings, Task } from './schema.ts';
import type { Due } from './supplements.ts';

export type Action = { action: 'done' | 'later' | 'stop'; title: string };
/** `times` is when to send, `useful` how long each one still makes sense. All in ms. `insist`: "Later" does not end the repeats. */
export type Reminder = { id: string; times: number[]; useful: number; later: number; title: string; body: string; url: string; actions: Action[]; insist?: boolean };
/** A meal whose cooking has a start. */
export type Cooking = { id: string; date: string; title: string; time: string; exact: boolean; important: boolean; start_min: number };
/** `due_at` is only set after "Later". */
export type Sent = { due_at: string | null; sent_at: string | null; answer: string | null };

const MIN = 60_000;
const BUTTONS: Action[] = [{ action: 'done', title: 'Done' }, { action: 'later', title: 'Later' }];

const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich', dateStyle: 'short', timeStyle: 'medium' });
/** The moment of a Swiss date and time, in summer and in winter. */
export function swissTime(date: string, time: string): number {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  const ahead = (at: number) => Date.parse(`${clock.format(at).replace(' ', 'T')}Z`) - at;
  return wanted - ahead(wanted - ahead(wanted));
}
export const timeText = (t: { time: string | null; exact: boolean }) => (t.time ? `${t.exact ? '' : 'around '}${t.time.replace(/^0/, '')}` : '');

/** Normal: once. Important: again after 10 and 30 minutes, or once after 2 hours if the time is only rough. */
function rhythm(first: number, { exact, important }: { exact: boolean; important: boolean }) {
  const again = !important ? [] : exact ? [10, 30] : [120];
  return { times: [first, ...again.map((m) => first + m * MIN)], useful: (exact ? 60 : 240) * MIN, later: (exact ? 10 : 60) * MIN };
}

export function taskReminder(t: Task): Reminder | null {
  if (!t.time || t.status !== 'open') return null;
  return { id: `task/${t.id}/${t.date}T${t.time}`, ...rhythm(swissTime(t.date, t.time), t), title: t.title, body: [timeText(t), t.note].filter(Boolean).join('. '), url: t.about === 'shop' ? `/shopping/${t.id}` : `/day/${t.date}`, actions: BUTTONS };
}

export function cookReminder(m: Cooking): Reminder {
  return { id: `cook/${m.id}/${m.date}T${m.time}-${m.start_min}`, ...rhythm(swissTime(m.date, m.time) - m.start_min * MIN, m), title: `Start cooking: ${m.title}`, body: `For ${timeText(m)}`, url: `/meal/${m.id}/cook`, actions: BUTTONS };
}

const HOUR = 60 * MIN;
/** Important ones repeat this often, until they are ticked or the day is over. */
const REPEAT = 2 * HOUR;
const LAST = '22:00';
/** Eating out: remind this long before, while there is time to pack it. */
const PACK = 2 * HOUR;
const names = (list: Due[]) => list.map((d) => d.name).join(', ');

/** One reminder for everything that is due at the same time, naming only what is not ticked yet. */
export function takeReminders(date: string, all: Due[]): Reminder[] {
  const open = all.filter((d) => d.at && d.remind && !d.intake);
  const groups = Map.groupBy(open, (d) => `${d.timing}/${d.at}`);
  return [...groups].flatMap(([key, list]): Reminder[] => {
    const at = swissTime(date, list[0]!.at!);
    const meal = list[0]!.with;
    const body = [list.map((d) => `${d.dose} ${d.name}`).join(', '), meal && `With: ${meal.title}`].filter(Boolean).join('\n');
    const common = { later: HOUR, url: `/day/${date}` };
    const insist = list.some((d) => d.important);
    const times = [at];
    if (insist) for (let t = at + REPEAT; t <= swissTime(date, LAST); t += REPEAT) times.push(t);
    const take: Reminder = { ...common, id: `take/${date}/${key}`, times, useful: insist ? REPEAT : 4 * HOUR, insist, title: names(list), body, actions: [{ action: 'done', title: list.length > 1 ? 'All taken' : 'Taken' }, { action: 'later', title: 'Later' }] };
    const pack: Reminder[] = meal?.out ? [{ ...common, id: `pack/${date}/${key}`, times: [at - PACK], useful: PACK, title: `Take along: ${names(list)}`, body: `For: ${meal.title}`, actions: [{ action: 'done', title: 'Packed' }, { action: 'later', title: 'Later' }] }] : [];
    return [...pack, take];
  });
}
/** When to send this one next, or null. A time that has passed by too long, or before `since`, is left out. */
export function nextTime(r: Reminder, sent: Sent | undefined, now: number, since = 0): number | null {
  if (sent?.due_at) return Date.parse(sent.due_at);
  if (sent?.answer === 'done' || (sent?.answer && !r.insist)) return null;
  const last = Math.max(sent?.sent_at ? Date.parse(sent.sent_at) : 0, since);
  return r.times.find((t) => t > last && t + r.useful > now) ?? null;
}

/** The evening check: its id has the date, so there is one a day. */
export const eveningId = (date: string) => `evening/${date}`;
export function nextEvening(settings: ReminderSettings, last: string | null, now: number): number {
  const day = today(new Date(now));
  const at = swissTime(day, settings.evening_at);
  // Too late today counts as missed: it comes tomorrow.
  return last === day || at + 60 * MIN < now ? swissTime(addDays(day, 1), settings.evening_at) : at;
}

export type EveningInput = { date: string; meals: string[]; use_up: { name: string; use_by: string }[]; /** Still frozen, for a meal tomorrow. */ thaw?: string[]; /** Steps for the evening before, for a meal tomorrow. */ ahead?: string[]; tasks: Task[]; take?: string[]; low?: string[] };
/** null when there is nothing to say. */
export function eveningCheck({ date, meals, use_up, thaw = [], ahead = [], tasks, take = [], low = [] }: EveningInput): Reminder | null {
  const lines = [
    meals.length > 0 && `${meals.length === 1 ? `${meals[0]} is` : `${meals.length} meals are`} not confirmed.`,
    thaw.length > 0 && `Take out of the freezer for tomorrow: ${thaw.join(', ')}.`,
    ahead.length > 0 && `This evening, for tomorrow: ${ahead.join('. ')}.`,
    take.length > 0 && `Not ticked: ${take.join(', ')}.`,
    use_up.length > 0 && `Use up: ${use_up.map((f) => `${f.name} (${f.use_by === date ? 'today' : f.use_by < date ? 'overdue' : f.use_by === addDays(date, 1) ? 'tomorrow' : 'in 2 days'})`).join(', ')}.`,
    tasks.length > 0 && `Tomorrow: ${tasks.map((t) => `${timeText(t)} ${t.title}`).join(', ')}.`,
    ...low.map((l) => `${l}.`),
  ].filter(Boolean);
  return lines.length ? { id: eveningId(date), times: [], useful: 60 * MIN, later: 0, title: 'Evening check', body: lines.join('\n'), url: `/day/${date}`, actions: [] } : null;
}

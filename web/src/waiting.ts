// What was ticked or logged without internet: kept on the phone, sent in order later. Also keeps the copies up to date.
import type { MealView, WeekView } from '../../server/plan.ts';
import { addDays, monday, today } from '../../shared/plan.ts';
import type { Task } from '../../shared/schema.ts';
import { ApiError, changed, fetchCopy, isOffline, reloadShown, request, send } from './data.ts';
import { keepOnly, keeping } from './keep.ts';

type Base = { id: string; title: string; date: string; /** When it was tapped. */ at: string; /** Why Nourish did not take it. */ refused?: string };
export type Tick = Base & { kind: 'tick'; status: 'eaten' | 'skipped'; version?: number; sure?: boolean };
export type Logged = Base & { kind: 'logged'; body: object };
export type Waiting = Tick | Logged;

const KEY = 'nourish.waiting';
const FRESH = 'nourish.fresh';
const read = <T>(key: string, empty: T): T => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? empty;
  } catch {
    return empty;
  }
};

export const waiting = (): Waiting[] => read<Waiting[]>(KEY, []);
const write = (list: Waiting[]) => {
  localStorage.setItem(KEY, JSON.stringify(list));
  changed();
};

/** Keeps something to send later. Throws when the phone cannot keep it. A second tick for the same meal replaces the first. */
export function later(...entries: Waiting[]): void {
  try {
    write([...waiting().filter((w) => !entries.some((e) => e.id === w.id)), ...entries]);
  } catch {
    throw new Error('This device could not keep it. Try again with internet.');
  }
}

let sending: string | undefined;
export const isSending = (id: string) => sending === id;
const same = (a: Waiting, b: Waiting) => a.id === b.id && a.at === b.at;
export const forgetWaiting = (id: string) => write(waiting().filter((w) => w.id !== id));

/** Sends a refused entry again. For a meal that changed, this says that Marco still wants it. */
export function tryAgain(id: string): Promise<void> {
  write(waiting().map((w) => (w.id !== id ? w : { ...w, refused: undefined, ...(w.kind === 'tick' && { sure: true }) })));
  return flush();
}

/** Meals that were sent as eaten, for the questions that come after eating. */
let arrived: string[] = [];
export const arrivedMeals = () => arrived;
export function seenArrived() {
  arrived = [];
  changed();
}

let running: Promise<void> | undefined;
export const flush = (): Promise<void> => (running ??= run().finally(() => (running = undefined)));

async function run() {
  const sent: Waiting[] = [];
  const tried = (w: Waiting) => sent.some((s) => same(s, w));
  for (;;) {
    const next = waiting().find((w) => !w.refused && !tried(w));
    if (!next) break;
    sending = next.id;
    changed();
    try {
      const { id, status, at, version, sure } = next as Tick;
      await (next.kind === 'tick' ? send('ticked', { id, status, at, version, sure }) : send('logged', next.body));
      sent.push(next);
    } catch (e) {
      // Only these mean that Nourish read it and said no. Anything else: try again later.
      if (!(e instanceof ApiError) || ![400, 404, 409].includes(e.status)) break;
      write(waiting().map((w) => (same(w, next) ? { ...w, refused: e.message } : w)));
    } finally {
      sending = undefined;
    }
  }
  if (sent.length) {
    // They stay on the list until the page shows what Nourish has now.
    await reloadShown();
    arrived = [...arrived, ...sent.flatMap((w) => (w.kind === 'tick' && w.status === 'eaten' ? [w.id] : []))];
    write(waiting().filter((w) => !tried(w)));
  } else changed();
}

// ---------- ticks on their way ----------

/** Shown as ticked from the tap on, while they are being sent. Not kept: they are done in a moment, or wait above. */
export type OnItsWay = { id: string; status: 'eaten' | 'skipped' | 'done' | 'dropped' | 'open'; at: string };
let onTheirWay: OnItsWay[] = [];
export const isOnItsWay = (id: string) => onTheirWay.some((t) => t.id === id);
let line: Promise<unknown> = Promise.resolve();

/** Shows the ticks at once and sends them after those before, so an older answer never replaces a newer one. */
export function atOnce<T>(ticks: OnItsWay[], sendThem: () => Promise<T>): Promise<T> {
  onTheirWay = [...onTheirWay, ...ticks];
  changed();
  const mine = line.then(sendThem).finally(() => {
    onTheirWay = onTheirWay.filter((t) => !ticks.includes(t));
    changed();
  });
  line = mine.catch(() => {});
  return mine;
}
/** After everything that is on its way. */
export const afterTicks = <T>(what: () => Promise<T>): Promise<T> => atOnce([], what);

/** Shows ticks that are not saved yet. Version 0 means: only on this phone, -1: on its way. The totals stay as Nourish calculated them. */
export function withWaiting(week: WeekView, list = waiting(), moving = onTheirWay): WeekView {
  const ticks = new Map<string, { status: OnItsWay['status']; at: string; version: number }>([
    ...list.flatMap((w) => (w.kind === 'tick' && !w.refused ? [[w.id, { status: w.status, at: w.at, version: 0 }] as const] : [])),
    ...moving.map((t) => [t.id, { ...t, version: -1 }] as const),
  ]);
  if (!ticks.size) return week;
  const meal = (m: MealView): MealView => {
    const t = ticks.get(m.id);
    return !t || m.eaten || (t.status !== 'eaten' && t.status !== 'skipped') ? m : { ...m, eaten: { id: m.id, status: t.status, at: t.at, version: t.version, created_at: t.at, updated_at: t.at } };
  };
  const task = (x: Task): Task => {
    const t = ticks.get(x.id);
    return t && (t.status === 'done' || t.status === 'dropped' || t.status === 'open') ? { ...x, status: t.status } : x;
  };
  return { ...week, days: week.days.map((d) => ({ ...d, meals: d.meals.map(meal), tasks: d.tasks.map(task) })) };
}

// ---------- the copies ----------

type Fresh = { stamp?: string; at?: number };
/** When the copies were last known to be right. */
export const freshAt = () => read<Fresh>(FRESH, {}).at;

let refreshing: Promise<void> | undefined;
export const refreshCopies = (): Promise<void> => (refreshing ??= refresh().catch(() => {}).finally(() => (refreshing = undefined)));

/** This week and the next with everything they need, one request at a time, and only when something changed. */
async function refresh() {
  if (!keeping()) return;
  // Another day or another version of the app may calculate differently.
  const stamp = `${(await request<{ stamp: string }>('stamp')).stamp} ${today()} ${import.meta.url}`;
  const done = () => localStorage.setItem(FRESH, JSON.stringify({ stamp, at: Date.now() }));
  if (read<Fresh>(FRESH, {}).stamp === stamp) return done();
  const paths = new Set<string>();
  const get = async <T>(path: string): Promise<T | undefined> => {
    if (paths.has(path)) return undefined;
    paths.add(path);
    try {
      return await fetchCopy<T>(path);
    } catch (e) {
      // Removed in the meantime. Anything else: go on another time.
      if ((e as ApiError).status !== 404) throw e;
      return undefined;
    }
  };
  const from = monday(today());
  const weeks = [await get<WeekView>(`plan/${from}`), await get<WeekView>(`plan/${addDays(from, 7)}`)];
  for (const p of ['kitchen', 'ingredients', 'often', 'supplements', 'planning', 'prep', 'today']) await get(p);
  const recipes = await get<{ id: string }[]>('recipes');
  const days = weeks.flatMap((w) => w?.days ?? []).sort((a, b) => +(a.date < today()) - +(b.date < today()));
  for (const d of days) {
    for (const m of d.meals) await get(`meals/${m.id}`);
    for (const t of d.tasks) await get(`tasks/${t.id}`);
  }
  for (const r of recipes ?? []) await get(`recipes/${r.id}`);
  await keepOnly(paths);
  done();
}

/** Looks whether there is internet, sends what is waiting, then brings the copies up to date. */
export async function check(): Promise<void> {
  const was = isOffline();
  if (waiting().some((w) => !w.refused)) await flush();
  if (isOffline()) await request('stamp').catch(() => {});
  if (!isOffline()) await refreshCopies();
  if (was && !isOffline()) await reloadShown();
}

// Puts the steps of a recipe in order and fills the pages of cook mode. Only calculated, nothing is stored.
// Only for recipes whose steps say what kind of work they are (`work`). All others are shown one by one, as they stand.
import type { Step } from './schema.ts';

type Job = { /** Its place in the list of steps. */ i: number; key: string; kind: 'hands' | 'stay' | 'free' | 'away'; /** Minutes. */ min: number; place: string; after: string[]; /** What goes on the plate: several lines that do not count. */ list: boolean };
export type Timed = Job & { start: number; end: number };
export type Page = {
  steps: number[];
  /** The step whose timer starts on this page, always the last one. */
  timer: number | null;
  /** The step that gives the page its name. null: several small jobs, "Get ready". */
  head: number | null;
  /** When the next page is due. null: at once. `of`: the steps whose timers say so, `left`: seconds left on the last of them, 0 when it rings. */
  then: { of: number[]; left: number } | null;
  /** What to do until then, and for about how many minutes. `free`: nothing needs you, `away`: it takes hours. */
  wait: 'stay' | 'free' | 'away'; gap: number;
};
/** About as much as can be read at the stove with one look (Marco, Dec 29). */
const LINES = 3;
/** Minutes. A shorter wait is no wait, unless a timer rings at the end of it. */
const SHORT = 2;
const SAME = 0.2;
const EPS = 0.01;

/** Steps of several recipes cooked together have the recipe in front of their key. */
const partOf = (key: string) => key.match(/^(.*)__/)?.[1] ?? '';
export const withPart = (part: string, work: NonNullable<Step['work']>) => ({ ...work, key: `${part}__${work.key}`, after: work.after.map((k) => `${part}__${k}`) });

/** Storing needs what was cooked, warming what was stored, and plating everything else. Nobody has to write that down. */
const BEFORE: Partial<Record<Step['phase'], Step['phase'][]>> = { store: ['batch'], reheat: ['batch', 'store'], finish: ['batch', 'store', 'reheat', 'cook_now'] };

/** Writes down what each step waits for because of its phase, for when the phases get lost, as in a prep session. */
export const linked = (steps: Step[]): Step[] => steps.map((s) => {
  if (!s.work) return s;
  const part = partOf(s.work.key);
  const first = BEFORE[s.phase] ?? [];
  const implied = steps.flatMap((x) => (x.work && first.includes(x.phase) && (!part || partOf(x.work.key) === part) ? [x.work.key] : []));
  return { ...s, work: { ...s.work, after: [...new Set([...s.work.after, ...implied])] } };
});

/** The steps without those in `skip` and without those for the evening before. null: some do not say what they are, so nothing can be put in order. */
function jobs(steps: Step[], skip: number[]): Job[] | null {
  if (steps.some((s) => !s.work)) return null;
  const all = linked(steps).map((s, i) => {
    const w = s.work!;
    return { i, key: w.key, kind: w.kind, min: w.kind === 'hands' ? w.min! : s.timer_s! / 60, place: w.place, after: w.after, list: s.text.includes('\n') };
  });
  const by = new Map(all.map((j) => [j.key, j]));
  const out = new Set([...skip, ...steps.flatMap((s, i) => (s.work!.evening ? [i] : []))]);
  // What waited for a step that is left out waits for what came before that one.
  const real = (key: string, seen: string[] = []): string[] => {
    const j = by.get(key);
    return !j || seen.includes(key) ? [] : out.has(j.i) ? j.after.flatMap((k) => real(k, [...seen, key])) : [key];
  };
  const list = all.filter((j) => !out.has(j.i)).map((j) => ({ ...j, after: [...new Set(j.after.flatMap((k) => real(k)))] }));
  return list.length ? list : null;
}

const needsYou = (j: Job) => j.kind === 'hands' || j.kind === 'stay';
/** From the end: every step as late as possible, so that all is ready together. Never two jobs for one pair of hands, or two things in one pan. */
function order(list: Job[]): Timed[] {
  const by = new Map(list.map((j) => [j.key, j]));
  const next = new Map(list.map((j) => [j.key, list.filter((x) => x.after.includes(j.key))]));
  const lead = new Map<string, number>();
  /** The longest way to the end of this step. What takes long gets its place first. */
  const head = (j: Job): number => {
    if (!lead.has(j.key)) lead.set(j.key, j.min + Math.max(0, ...j.after.map((k) => head(by.get(k)!))));
    return lead.get(j.key)!;
  };
  const at = new Map<string, { job: Job; start: number; end: number }>();
  while (at.size < list.length) {
    let best: { job: Job; start: number; end: number } | undefined;
    for (const job of list) {
      if (at.has(job.key) || next.get(job.key)!.some((n) => !at.has(n.key))) continue;
      let end = Math.min(0, ...next.get(job.key)!.map((n) => at.get(n.key)!.start));
      for (let moved = true; moved; ) {
        moved = false;
        for (const o of at.values()) {
          const clash = (job.place && job.place === o.job.place) || (needsYou(job) && needsYou(o.job));
          if (clash && o.start < end - EPS && o.end > end - job.min + EPS) {
            end = o.start;
            moved = true;
          }
        }
      }
      if (!best || end > best.end + EPS || (Math.abs(end - best.end) <= EPS && head(job) > head(best.job))) best = { job, start: end - job.min, end };
    }
    // Steps that wait for each other. They are refused when saved, so this only keeps the app from hanging.
    if (!best) return list.map((j) => ({ ...j, start: 0, end: j.min }));
    at.set(best.job.key, best);
  }
  const first = Math.min(...[...at.values()].map((x) => x.start));
  return list.map((j) => ({ ...j, start: at.get(j.key)!.start - first, end: at.get(j.key)!.end - first }))
    .sort((a, b) => (Math.abs(a.start - b.start) > EPS ? a.start - b.start : 0) || Number(a.kind !== 'hands') - Number(b.kind !== 'hands') || a.end - b.end || a.i - b.i);
}

/** All steps with their times in minutes from the start. null: they cannot be put in order. */
export function inTime(steps: Step[], skip: number[] = []): Timed[] | null {
  const list = jobs(steps, skip);
  return list && order(list);
}
/** The steps in the order of their times, with what belongs to the evening before in front. `from`: where each was. */
export function sorted(steps: Step[]): { steps: Step[]; from: number[] } {
  const list = inTime(steps);
  const from = list ? [...steps.flatMap((s, i) => (s.work!.evening ? [i] : [])), ...list.map((j) => j.i)] : steps.map((_, i) => i);
  return { steps: from.map((i) => steps[i]!), from };
}
/** How long it takes from the first step to the last, in minutes. What runs at the same time counts once. null: not known. */
export const wholeTime = (steps: Step[], skip: number[] = []) => {
  const list = inTime(steps, skip);
  return list && Math.max(0, ...list.map((j) => j.end));
};

/** How many minutes of that are work, not waiting. */
export const handsTime = (steps: Step[], skip: number[] = []) => inTime(steps, skip)?.reduce((n, j) => n + (j.kind === 'hands' ? j.min : 0), 0) ?? null;

/** Cuts the steps into pages: a page ends when a timer starts, and after the steps in `stops`, such as one after which food goes on the scale. */
export function pagesOf(steps: Step[], skip: number[] = [], stops: number[] = []): Page[] | null {
  const list = inTime(steps, skip);
  if (!list) return null;
  const pages: (Pick<Page, 'steps' | 'timer' | 'head'> & { jobs: Timed[] })[] = [];
  let open: Timed[] = [];
  const add = (js: Timed[], head: number | null) => pages.push({ jobs: js, steps: js.map((j) => j.i), timer: js.find((j) => j.kind !== 'hands')?.i ?? null, head });
  /** `stop`: what the page is about, when it ends for something else than a timer. */
  const close = (stop?: Timed) => {
    if (!open.length) return;
    const timed = open.find((j) => j.kind !== 'hands');
    const lines = open.filter((j) => !j.list);
    const lists = open.filter((j) => j.list);
    while (lines.length > LINES) {
      const part = lines.splice(0, timed ? Math.min(LINES, lines.length - 1) : LINES);
      add(part, part.length === 1 ? part[0]!.i : null);
    }
    const head = timed ?? stop ?? lists[0] ?? lines.reduce((a, b) => (b.min > a.min ? b : a));
    add([...lines, ...lists], head.i);
    open = [];
  };
  for (const j of list) {
    if (open.length && j.start > Math.max(...open.map((o) => o.end)) + 1 + EPS) close();
    open.push(j);
    if (j.kind !== 'hands' || stops.includes(j.i)) close(j);
  }
  close();
  const timers = list.filter((j) => j.kind !== 'hands');
  return pages.map(({ jobs: js, ...page }, n) => {
    const mine = timers.find((j) => j.i === page.timer);
    const from = mine ? mine.start : Math.max(...js.map((j) => j.end));
    const after = pages[n + 1];
    const to = after ? after.jobs[0]!.start : Math.max(from, ...list.map((j) => j.end));
    const gap = to - from;
    const ring = timers.find((j) => Math.abs(j.end - to) < SAME && j.start < to - EPS);
    const long = [mine, ...timers].find((j) => j && j.start <= from + EPS && j.end > to + SAME);
    const of = ring ?? long;
    const now = gap < 0.6 || (gap < SHORT && !ring) || !of;
    const busy = timers.some((j) => j.kind === 'stay' && j.start <= from + EPS && j.end > from + EPS);
    return {
      ...page, gap, then: now ? null : ring ? { of: timers.filter((j) => j.start < to - EPS && j.end <= to + SAME).map((j) => j.i), left: 0 } : { of: [of.i], left: Math.round((of.end - to) * 60) },
      wait: mine?.kind === 'away' ? 'away' : !busy && gap >= 3 ? 'free' : 'stay',
    };
  });
}

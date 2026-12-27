// The app as it was at a moment: a backup in memory, with the clock set back.
import { mock } from 'node:test';
import { addMissing, connect, source } from '../../scripts/records.ts';
import { createApp } from '../../server/app.ts';
import { ask, check, type Answer, type Asking, type Checked, type Client, type Reply } from '../../server/ask.ts';
import { askContext, withoutSupplements, type App, type Context } from '../../server/ask-context.ts';
import { lookAhead, noticed } from '../../server/notices.ts';
import { open } from '../../server/plan.ts';
import { today } from '../../shared/plan.ts';
import { newProblems, problemText, remember } from '../../shared/problems.ts';
import { emptySql } from '../sql.ts';
import { MORE_RULES, type Case } from './cases.ts';

/** Runs `fn` as if it was `now`. Only for code that does not wait, because others see the same clock. */
export function during<T>(now: string, fn: () => T): T {
  mock.timers.enable({ apis: ['Date'], now: new Date(now) });
  try {
    return fn();
  } finally {
    mock.timers.reset();
  }
}

export async function load(file: string, sql = emptySql()): Promise<App> {
  const app = open(sql);
  const { fetch } = createApp(app, ['127.0.0.1']);
  const to = await connect('http://127.0.0.1', { fetch: (async (url: string | URL | Request, init?: RequestInit) => {
    const request = new Request(url, init);
    request.headers.set('host', '127.0.0.1');
    return fetch(request);
  }) as typeof globalThis.fetch });
  await addMissing(to, await source(file));
  await to.close();
  return app;
}

export type Ready = { app: App; context: Context; question: string };
export async function prepare(c: Case, folder: string): Promise<Ready> {
  const app = await load(folder + c.backup);
  return during(c.now, () => {
    const rules = app.plan.rules();
    app.plan.change([{ kind: 'rules', base_version: rules?.version ?? null, data: { text: [rules?.text, ...MORE_RULES].filter(Boolean).join('\n') } }]);
    const before = c.meal ? null : lookAhead(app);
    c.setup?.(app);
    const context = askContext(app, c.meal);
    if (!before) return { app, context, question: c.question! };
    // The same way the app finds it.
    const now = lookAhead(app);
    const fresh = newProblems(now.found, remember(before.days, before.found), now.days);
    if (!fresh.length) throw new Error(`${c.id}: nothing new, so the app would not ask`);
    return { app, context, question: noticed(fresh.map((p) => problemText(p, today()))) };
  });
}

/** Whether anything about supplements or medicines is in a text. */
export const leaks = (app: App, text: string): string[] => {
  const clean = withoutSupplements(app.plan.supplements().supplements.map((s) => s.name));
  return text.split('\n').filter((line) => line && clean(line) === '');
};

const NUMBER = /(\d+(?:[.,]\d+)?)\s*(kcal|g|ml|pc|pieces?|tsp|min(?:utes?)?)\b/gi;
/** Amounts in the text that are neither known nor part of the answer. */
export function unknownNumbers(text: string, { context, question }: { context: string; question: string }, result: Checked | null): string[] {
  const known = new Set([...`${context} ${question}`.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Math.round(+m[0])));
  for (const m of result?.meals ?? []) {
    for (const i of [...m.after.recipe.items, ...(m.before?.recipe.items ?? [])]) known.add(Math.round(i.amount));
    for (const p of Object.values(m.after.recipe.cooked ?? {})) known.add(Math.round(p.cooked_g)).add(Math.round(p.basis_g));
    for (const s of m.steps ?? m.after.recipe.steps) if (s.timer_s) known.add(Math.round(s.timer_s / 60));
  }
  for (const v of [...(result?.days ?? []).flatMap((d) => [d.before.macros, d.after.macros]), ...(result?.meals ?? []).map((m) => m.after.macros)]) for (const n of Object.values(v.totals)) known.add(Math.round(n));
  return [...text.matchAll(NUMBER)].filter((m) => ![-1, 0, 1].some((d) => known.has(Math.round(+m[1]!.replace(',', '.')) + d))).map((m) => m[0]);
}

export type Run = { reply: Reply<Checked>; wrong: string[]; ms: number };
/** One question of a case, with everything a script can judge. */
export async function run(client: Client, c: Case, { app, context, question }: Ready, options: Pick<Asking<Checked>, 'model' | 'may' | 'paid' | 'effort'>): Promise<Run> {
  const start = performance.now();
  const reply = await ask(client, { ...options, context: context.text, question, check: (a: Answer) => during(c.now, () => check(app, a, context.versions)) });
  const ms = Math.round(performance.now() - start);
  const { answer, result, problem } = reply;
  if (!answer || !result) return { reply, wrong: [problem ?? 'No answer'], ms };
  const reserve = new Set(app.plan.kitchen().foods.filter((f) => f.lots.length > 0 && f.lots.every((l) => l.reserve)).map((f) => f.ingredient_id ?? f.component_id));
  const wrong = during(c.now, () => [
    ...c.wrong(answer, result, app),
    ...result.meals.flatMap((m) => m.after.recipe.items).filter((i) => i.amount > 0 && reserve.has(i.component_id ?? i.ingredient_id)).map(() => 'Uses an emergency pack'),
    ...unknownNumbers(answer.text, { context: context.text, question }, result).map((n) => `Unknown amount in the text: ${n}`),
    ...(/\[|\{|added_|\bkey\b/.test(answer.text) ? ['Shows a key or id in the text'] : []),
  ]);
  return { reply, wrong, ms };
}

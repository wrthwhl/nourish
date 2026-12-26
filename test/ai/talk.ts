// Says the cases to Claude as on the phone, with its tools and the whole way through the app: node test/ai/talk.ts [--try] [--only id,id] [--times 3] [--limit 8]
// Costs money. --try uses the made-up Claude of the demo and costs nothing.
import Anthropic from '@anthropic-ai/sdk';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mock } from 'node:test';
import { parseArgs } from 'node:util';
import { pretendClaude } from '../../scripts/pretend-claude.ts';
import { costOf, worstCost, type Answer, type Client } from '../../server/ask.ts';
import type { App } from '../../server/ask-context.ts';
import type { MealView } from '../../server/plan.ts';
import { MODEL, Purse } from '../../server/purse.ts';
import { Talk } from '../../server/talk.ts';
import { addDays, monday, today } from '../../shared/plan.ts';
import { emptySql } from '../sql.ts';
import { CASES, MORE_RULES, SPOKEN, type Spoken, type Talked } from './cases.ts';
import { leaks, load } from './state.ts';

const { values: options } = parseArgs({ options: { try: { type: 'boolean', default: false }, only: { type: 'string' }, times: { type: 'string', default: '3' }, limit: { type: 'string', default: '8' } } });
const [times, limit] = [Number(options.times), Number(options.limit)];
if (!(times >= 1) || !(limit > 0) || limit > 8) throw new Error('--times has to be at least 1, --limit between 0 and 8');
const AT_ONCE = 5;
const data = new URL('../../data/', import.meta.url).pathname;

/** The cases of "Ask Claude" about a meal, now typed. Those the app asks by itself belong to a later part. */
const typed = CASES.filter((c) => c.meal).map((c): Spoken => ({ ...c, path: `/meal/${c.meal}`, say: [c.question], wrong: (t, app) => {
  const meals = t.meals.flatMap(({ before, after }) => (after ? [{ before, after, steps: after.own_steps ? after.recipe.steps : null }] : []));
  const date = c.now.slice(0, 10);
  const day = { date, before: { meals: before(t, date) }, after: { meals: after(t, app, date) } };
  return c.wrong({ text: t.text, meals } as unknown as Answer, { meals, days: [day], changes: [], missing: [] } as never, app);
} }));
const before = (t: Talked, date: string) => t.meals.flatMap((m) => (m.before?.date === date ? [m.before] : []));
const after = (t: Talked, _app: App, date: string) => t.meals.flatMap((m) => (m.after?.date === date ? [m.after] : []));
const cases = [...typed, ...SPOKEN].filter((c) => !options.only || options.only.split(',').includes(c.id));
if (!cases.length) throw new Error('No such case');

async function real(): Promise<Client> {
  if (options.try) return new Anthropic({ apiKey: 'made-up', baseURL: (await pretendClaude()).url });
  const apiKey = execFileSync('security', ['find-generic-password', '-s', 'nourish-claude-key', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  return new Anthropic({ apiKey, baseURL: 'https://api.anthropic.com', maxRetries: 0 });
}
const claude = await real();
let spent = 0;
let held = 0;
let stopped = '';

/** Everything goes through here: the limit, and that nothing about supplements is sent. */
const guarded = (app: App, paid: (usd: number, rounds: number) => void) => ({ beta: { messages: { create: async (p: Parameters<Client['beta']['messages']['create']>[0], o: object) => {
  const all = JSON.stringify(p.messages);
  const words = (p.messages as { content: string | object[] }[]).flatMap((m) => (typeof m.content === 'string' ? [m.content] : m.content.map((b) => ('text' in b ? String(b.text) : 'content' in b ? String(b.content) : JSON.stringify(b)))));
  const found = leaks(app, words.join('\n'));
  if (found.length) throw new Error(`${found.length} lines about supplements would be sent. This request was not sent.`);
  const worst = options.try ? 0 : worstCost(MODEL, all.length + 45_000);
  if (stopped || spent + held + worst > limit) throw new Error((stopped ||= `Stopped at $${spent.toFixed(2)}, before the limit of $${limit}`));
  held += worst;
  try {
    const r = await claude.beta.messages.create(p, o);
    const usd = options.try ? 0 : costOf(MODEL, (r as Anthropic.Beta.BetaMessage).usage as Parameters<typeof costOf>[1]);
    spent += usd;
    paid(usd, 1);
    return r;
  } catch (e) {
    // Without credits or a valid key all others would fail too.
    if (e instanceof Anthropic.APIError && [400, 401, 402, 403].includes(e.status!)) stopped = `Claude refused: ${e.message}`;
    throw e;
  } finally {
    held -= worst;
  }
} } } }) as unknown as Client;

type Seen = { meals: Map<string, MealView>; stock: Map<string, number | string | null>; list: Map<string, string> };
function look({ plan }: App): Seen {
  const from = monday(today());
  const meals = new Map([-7, 0, 7].flatMap((n) => plan.week(addDays(from, n)).days.flatMap((d) => d.meals.map((m) => [m.id, plan.meal(m.id)] as const))));
  const k = plan.kitchen();
  const stock = new Map(k.foods.map((f) => {
    const lots = f.lots.filter((l) => l.left !== null);
    return [(f.ingredient_id ?? f.component_id)!, lots.length ? Math.round(lots.reduce((n, l) => n + l.left!, 0) * 100) / 100 : f.lots[0]?.level ?? null] as const;
  }));
  return { meals, stock, list: new Map(k.items.filter((i) => i.wanted).map((i) => [i.id, i.name || i.ingredient_id!])) };
}
const same = (a?: MealView, b?: MealView) => !!a && !!b && JSON.stringify([a.date, a.role, a.recipe.title, a.recipe.items, a.recipe.steps, a.eaten?.status, a.estimate]) === JSON.stringify([b.date, b.role, b.recipe.title, b.recipe.items, b.recipe.steps, b.eaten?.status, b.estimate]);

type Shown = { case: string; i: number; wrong: string[]; answers: string[]; saved: string[]; suggested: string[]; ms: number; rounds: number; usd: number };
async function one(c: Spoken, i: number, app: App): Promise<Shown> {
  let usd = 0;
  let rounds = 0;
  const was = look(app);
  const purse = new Purse(emptySql(), true);
  const talk = new Talk(talkSql.get(app)!, app, guarded(app, (u, n) => ((usd += u), (rounds += n))), purse);
  const start = performance.now();
  for (const [n, said] of c.say.entries()) {
    talk.say({ id: `message-${n}`, said, spoken: !typed.includes(c), screen: { path: c.path, step: c.step ?? '' } });
    while (talk.next() !== null) await talk.run();
  }
  const ms = Math.round((performance.now() - start) / c.say.length);
  const { turns } = talk.view();
  const made = turns.flatMap((t) => t.changes);
  const saved = made.filter((m) => m.status === 'accepted').map((m) => m.text);
  const suggested = made.filter((m) => m.status === 'open');
  const now = look(app);
  const stock = Object.fromEntries([...new Set([...was.stock.keys(), ...now.stock.keys()])].filter((k) => was.stock.get(k) !== now.stock.get(k)).map((k) => [k, { before: was.stock.get(k) ?? null, after: now.stock.get(k) ?? null }]));
  for (const s of suggested) app.plan.resolve(s.id, 'accept');
  const then = suggested.length ? look(app).meals : now.meals;
  const meals = [...new Set([...was.meals.keys(), ...then.keys()])].filter((id) => !same(was.meals.get(id), then.get(id))).map((id) => ({ before: was.meals.get(id) ?? null, after: then.get(id) ?? null }));
  const text = turns.at(-1)?.answer ?? '';
  const failed = turns.flatMap((t) => (t.problem ? [t.problem] : []));
  const wrong = failed.length ? failed : [
    ...c.wrong({ answers: turns.map((t) => t.answer), text, saved, suggested: suggested.map((s) => s.text), meals, stock, list: { added: [...now.list].filter(([id]) => !was.list.has(id)).map(([, n]) => n), removed: [...was.list].filter(([id]) => !now.list.has(id)).map(([, n]) => n) } }, app),
    ...(/[*#`[{]|added_|\bkey\b/.test(text) ? ['Shows a key, an id or markdown'] : []),
    ...(text.length > 450 ? [`Too long to be read aloud: ${text.length} letters`] : []),
  ];
  return { case: c.id, i, wrong, answers: turns.map((t) => t.answer || `(${t.problem})`), saved, suggested: suggested.map((s) => s.text), ms, rounds, usd };
}

const talkSql = new Map<App, ReturnType<typeof emptySql>>();
const shown: Shown[] = [];
// Cases at the same moment run at the same time, because all of them see the same clock.
for (const [now, group] of Map.groupBy(cases, (c) => c.now)) {
  const jobs: { c: Spoken; i: number; app: App }[] = [];
  for (const c of group) for (let i = 0; i < times; i++) {
    const sql = emptySql();
    const app = await load(`${data}backups/${c.backup}`, sql);
    talkSql.set(app, sql);
    jobs.push({ c, i, app });
  }
  mock.timers.enable({ apis: ['Date'], now: new Date(now) });
  for (const { c, app } of jobs) {
    const rules = app.plan.rules();
    app.plan.change([{ kind: 'rules', base_version: rules?.version ?? null, data: { text: [rules?.text, ...MORE_RULES].filter(Boolean).join('\n') } }]);
    c.setup?.(app);
  }
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let job = jobs.shift(); job && !stopped; job = jobs.shift()) {
      const r = await one(job.c, job.i, job.app);
      shown.push(r);
      console.log(`${r.case} ${r.i + 1}: ${r.wrong.join('; ') || 'ok'} (${(r.ms / 1000).toFixed(1)} s, ${r.rounds} rounds, $${r.usd.toFixed(3)})`);
    }
  }));
  mock.timers.reset();
}
mkdirSync(`${data}ai-test/`, { recursive: true });
const file = `${data}ai-test/${new Date().toISOString().slice(0, 16).replace(':', '-')}-talk${options.try ? '-try' : ''}.json`;
writeFileSync(file, JSON.stringify(shown.toSorted((a, b) => a.case.localeCompare(b.case) || a.i - b.i), null, 1));
const ms = shown.map((s) => s.ms).sort((a, b) => a - b);
const always = cases.filter((c) => shown.some((s) => s.case === c.id) && shown.every((s) => s.case !== c.id || !s.wrong.length)).length;
console.log(`\n${stopped || 'All said'}. ${shown.filter((s) => !s.wrong.length).length} of ${shown.length} pass, ${always} of ${cases.length} cases always, usually ${((ms[ms.length >> 1] ?? 0) / 1000).toFixed(1)} s a message, longest ${((ms.at(-1) ?? 0) / 1000).toFixed(1)} s, $${spent.toFixed(2)} in all, $${(spent / (shown.length || 1)).toFixed(3)} each\n${file}`);
process.exit(stopped ? 1 : 0);

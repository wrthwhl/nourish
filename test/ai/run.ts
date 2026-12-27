// Asks Claude about the problems the app notices by itself, and writes a page for judging the answers: node test/ai/run.ts [--try] [--only id,id] [--times 3] [--limit 10] [--model sonnet|opus]
// Costs money. --try uses a made-up Claude instead and costs nothing.
import Anthropic from '@anthropic-ai/sdk';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { worstCost, type Client, type Model } from '../../server/ask.ts';
import { CASES } from './cases.ts';
import { hidden, page, type Shown } from './page.ts';
import { leaks, prepare, run } from './state.ts';

const { values: options } = parseArgs({ options: { try: { type: 'boolean', default: false }, only: { type: 'string' }, times: { type: 'string', default: '3' }, limit: { type: 'string', default: '10' }, model: { type: 'string', default: '' } } });
const [times, limit] = [Number(options.times), Number(options.limit)];
if (!(times >= 1) || !(limit > 0) || limit > 10) throw new Error('--times has to be at least 1, --limit between 0 and 10');
const MODELS = (['claude-sonnet-5-6', 'claude-opus-5-6'] satisfies Model[]).filter((m) => m.includes(options.model));
if (!MODELS.length) throw new Error('--model has to be sonnet or opus');
const AT_ONCE = 4;
const data = new URL('../../data/', import.meta.url).pathname;
// Questions of the user go through test/ai/talk.ts.
const cases = CASES.filter((c) => !c.meal).filter((c) => !options.only || options.only.split(',').includes(c.id));
if (!cases.length) throw new Error(`No such case. There are: ${CASES.map((c) => c.id).join(', ')}`);
for (const c of cases) if (!existsSync(`${data}backups/${c.backup}`)) throw new Error(`${c.id}: the backup ${c.backup} is missing`);

function client(): Client {
  if (options.try) return { beta: { messages: { create: async () => ({ model: 'made-up', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ text: 'Fine as it is.', meals: [] }) }], usage: { input_tokens: 0, output_tokens: 0 } }) } } } as unknown as Client;
  let apiKey: string;
  try {
    apiKey = execFileSync('security', ['find-generic-password', '-s', 'nourish-claude-key', '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    throw new Error('No key in the keychain. Save it with: security add-generic-password -U -s nourish-claude-key -a nourish -w');
  }
  return new Anthropic({ apiKey, baseURL: 'https://api.anthropic.com', maxRetries: 5 });
}
const claude = client();

// Everything is prepared and checked before the first question goes out.
const ready = new Map<string, Awaited<ReturnType<typeof prepare>>>();
for (const c of cases) {
  const r = await prepare(c, `${data}backups/`);
  const found = leaks(r.app, `${r.context.text}\n${r.question}`);
  if (found.length) throw new Error(`${c.id}: ${found.length} lines about supplements would be sent. Nothing was sent.`);
  ready.set(c.id, r);
}

let spent = 0;
let held = 0;
let stopped = '';
const jobs = cases.flatMap((c) => Array.from({ length: times }, (_, i) => MODELS.map((model) => ({ c, model, i }))).flat());
const shown: Shown[] = [];
async function worker() {
  for (let job = jobs.shift(); job && !stopped; job = jobs.shift()) {
    const { c, model, i } = job;
    const r = ready.get(c.id)!;
    const worst = options.try ? 0 : worstCost(model, r.context.text.length + r.question.length + 20_000);
    let holding = false;
    // The most a try can cost is set aside before it starts, so tries at the same time cannot pass the limit together.
    const may = () => {
      if (holding) held -= worst;
      holding = spent + held + worst <= limit;
      if (holding) held += worst;
      else stopped = `Stopped at $${spent.toFixed(2)}, before the limit of $${limit}`;
      return holding;
    };
    try {
      const result = await run(claude, c, r, { model, may, paid: (cost) => (spent += cost) });
      if (result.reply.models.length) {
        shown.push({ case: c.id, model, i, ...result });
        console.log(`${c.id} ${model} ${i + 1}: ${result.wrong.length ? result.wrong.join('; ') : 'ok'} (${(result.ms / 1000).toFixed(1)} s, $${result.reply.cost.toFixed(3)}${result.reply.refused.length ? `, sent back: ${result.reply.refused.join(' / ')}` : ''})`);
      }
    } catch (e) {
      if (!(e instanceof Anthropic.APIError)) throw e;
      // Without credits, a valid key or a connection, all others would fail too.
      stopped = `Claude cannot be reached: ${e.status ?? ''} ${e.message}`;
    } finally {
      if (holding) held -= worst;
    }
  }
}
await Promise.all(Array.from({ length: AT_ONCE }, worker));

const folder = `${data}ai-test/`;
mkdirSync(folder, { recursive: true });
const name = `${folder}${new Date().toISOString().slice(0, 16).replace(':', '-')}${options.try ? '-try' : ''}`;
const order = shown.sort((a, b) => cases.findIndex((c) => c.id === a.case) - cases.findIndex((c) => c.id === b.case) || a.model.localeCompare(b.model) || a.i - b.i);
writeFileSync(`${name}.json`, JSON.stringify(order.map((s) => ({ id: `${s.case}/${hidden(s)}`, ...s, reply: { ...s.reply, result: undefined } })), null, 1));
writeFileSync(`${name}.html`, page(cases.map((c) => ({ ...c, question: ready.get(c.id)!.question })), order));

console.log(`\n${stopped || 'All asked'}. Cost $${spent.toFixed(2)}`);
const middle = (list: number[]) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
for (const model of MODELS) {
  const mine = order.filter((s) => s.model === model);
  const right = cases.filter((c) => mine.some((s) => s.case === c.id) && mine.every((s) => s.case !== c.id || !s.wrong.length)).length;
  console.log(`${model}: ${mine.filter((s) => !s.wrong.length).length} of ${mine.length} answers pass, ${right} of ${cases.length} cases always, usually ${(middle(mine.map((s) => s.ms)) / 1000).toFixed(1)} s, longest ${(Math.max(0, ...mine.map((s) => s.ms)) / 1000).toFixed(1)} s, $${(mine.reduce((n, s) => n + s.reply.cost, 0) / (mine.length || 1)).toFixed(3)} each, ${mine.filter((s) => s.reply.refused.length).length} sent back once, ${mine.filter((s) => s.reply.models.some((m) => m !== model)).length} answered by another model`);
}
console.log(`\nTo judge: ${name}.html`);
if (stopped) process.exitCode = 1;

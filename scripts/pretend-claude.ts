// A made-up Claude for the demo and the tests, costs nothing. It suggests half of every food of the open meal, and saves "150 g" of a food at home as eaten.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Answer } from '../server/ask.ts';

type Step = NonNullable<Answer['meals'][number]['steps']>[number];
export function half(context: string): Answer {
  const at = context.search(/^# The meal the user (asks about|has open)/m);
  if (at < 0) return next(context);
  const own = context.slice(at);
  const id = own.match(/\[meal ([\w-]+)\]/)?.[1];
  const amounts = [...own.matchAll(/^(\w+): (\d+(?:\.\d+)?) (?:g|ml|portions?)\b/gm)].map((m) => ({ key: m[1]!, amount: Math.round(+m[2]! * 50) / 100 }));
  const steps = [...own.matchAll(/^- (.*?) \((\w+)(?:, timer (\d+) s)?\): (.*)$/gm)].map((m): Step => ({ title: m[1]!, phase: m[2] as Step['phase'], timer_s: m[3] ? +m[3] : null, text: m[4]! }));
  if (steps.length) steps.at(-1)!.text += ' Serve it on a small plate.';
  if (!id || !amounts.length) return { text: 'Made-up answer: it is fine as it is.', meals: [] };
  return { text: 'Made-up answer: half of everything, on a small plate.', meals: [{ id, date: null, role: null, title: null, recipe_id: null, amounts, add: [], steps: steps.length ? steps : null }] };
}

/** Without an open meal: less of the first food of the next planned meal without steps. */
function next(context: string): Answer {
  const plan = context.slice(context.indexOf('# Plan'), context.search(/^# (Steps|Pantry)/m));
  const [, id, key, amount] = plan.match(/^- .*?\[meal ([\w-]+)\](?!.* recipe ).*, planned: .*?\. (\w+): (\d+)/m) ?? [];
  if (!id) return { text: 'Made-up answer: nothing planned can be changed.', meals: [] };
  return { text: 'Made-up answer: have less of this later.', meals: [{ id, date: null, role: null, title: null, recipe_id: null, amounts: [{ key: key!, amount: Math.round(+amount! / 2) }], add: [], steps: null }] };
}

type Block = { type: string; [key: string]: unknown };
/** What it does when it is talked to: one round with a tool, then a sentence. */
function talk(messages: { content: Block[] }[]): Block[] {
  const last = messages.at(-1)!.content;
  if (last[0]!.type === 'tool_result') return [{ type: 'text', text: last.some((b) => b.is_error) ? 'Made-up answer: that did not work.' : 'Made-up answer: done. Have a look.' }];
  const [context, said] = last.map((b) => String(b.text)) as [string, string];
  const words = said.split('\n').at(-1)!;
  const use = (name: string, input: object): Block[] => [{ type: 'thinking', thinking: '', signature: 'made-up' }, { type: 'tool_use', id: `tool_${messages.length}`, name, input }];
  const foods = [...context.slice(context.indexOf('# Pantry')).matchAll(/^([^\n[]+) \[([\w-]+)\]/gm)];
  const heard = words.toLowerCase().split(/\W+/).filter((w) => w.length > 3);
  const food = foods.find((f) => heard.some((w) => f[1]!.toLowerCase().includes(w)));
  const amount = words.match(/(\d+)/)?.[1];
  if (food && amount) return use('log_food', { foods: [{ food: food[2], amount: +amount }] });
  const { meals, text } = half(context);
  return meals.length ? use('change_meals', { reason: 'Half of everything', asked: false, meals }) : [{ type: 'text', text }];
}

/** `sent` are the requests it got. */
export async function pretendClaude(ms = 0) {
  const sent: any[] = [];
  /** When each request came and when it was answered, to measure what the app does in between. */
  const times: { came: number; left: number }[] = [];
  const server = createServer(async (req, res) => {
    const time = { came: performance.now(), left: 0 };
    times.push(time);
    let body = '';
    for await (const part of req) body += part;
    const r = JSON.parse(body);
    sent.push(r);
    await new Promise((ok) => setTimeout(ok, ms));
    time.left = performance.now();
    const content: Block[] = r.tools ? talk(r.messages) : [{ type: 'text', text: JSON.stringify(half(r.messages[0].content[0].text)) }];
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'msg', type: 'message', role: 'assistant', model: r.model, stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null,
      content, usage: { input_tokens: 10_000, output_tokens: 500 },
    }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  server.unref();
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sent, times, close: () => server.close() };
}

// A made-up Claude for the demo and the tests: it suggests half of every food, and costs nothing.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Answer } from '../server/ask.ts';

type Step = NonNullable<Answer['meals'][number]['steps']>[number];
export function half(context: string): Answer {
  const own = context.slice(context.lastIndexOf('# The meal the user asks about'));
  const id = own.match(/\[meal ([\w-]+)\]/)?.[1];
  const amounts = [...own.matchAll(/^(\w+): (\d+(?:\.\d+)?) (?:g|ml|portions?)\b/gm)].map((m) => ({ key: m[1]!, amount: Math.round(+m[2]! * 50) / 100 }));
  const steps = [...own.matchAll(/^- (.*?) \((\w+)(?:, timer (\d+) s)?\): (.*)$/gm)].map((m): Step => ({ title: m[1]!, phase: m[2] as Step['phase'], timer_s: m[3] ? +m[3] : null, text: m[4]! }));
  if (steps.length) steps.at(-1)!.text += ' Serve it on a small plate.';
  if (!id || !amounts.length) return { text: 'Made-up answer: it is fine as it is.', meals: [] };
  return { text: 'Made-up answer: half of everything, on a small plate.', meals: [{ id, date: null, role: null, title: null, recipe_id: null, amounts, add: [], steps: steps.length ? steps : null }] };
}

/** `sent` are the requests it got. */
export async function pretendClaude(ms = 0) {
  const sent: any[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const r = JSON.parse(body);
    sent.push(r);
    await new Promise((ok) => setTimeout(ok, ms));
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
      id: 'msg', type: 'message', role: 'assistant', model: r.model, stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify(half(r.messages[0].content[0].text)) }], usage: { input_tokens: 10_000, output_tokens: 500 },
    }));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  server.unref();
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sent, close: () => server.close() };
}

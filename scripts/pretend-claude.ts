// The made-up Claude behind an address, so the app talks to it as to the real one.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { reply } from './made-up-claude.ts';

export { half } from './made-up-claude.ts';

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
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply(r)));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  server.unref();
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, sent, times, close: () => server.close() };
}

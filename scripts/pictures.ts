// Takes the pictures of the README from the demo kitchen: npm run build, then node scripts/pictures.ts [name]. Needs Chrome.
// Look at every picture before it goes into the repository.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = '3047';
const HOME = `http://localhost:${PORT}`;
const OUT = new URL('../docs/images/', import.meta.url).pathname;
const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

type Shot = { name: string; path: string; dark?: boolean; ate?: string[]; steps?: string[]; still?: number };
/** Taps a button or link by its text, waits up to 15 s until it is there. */
const tap = (text: string, more = '') => `await until(() => [...document.querySelectorAll('button, a, summary')].find((b) => (b.getAttribute('aria-label') ?? b.textContent).trim().startsWith(${JSON.stringify(text)})${more}), (b) => b.click())`;
const D = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' });
const NEXT = new Date(Date.parse(D) + 864e5).toISOString().slice(0, 10);
const WEEK_AGO = new Date(Date.parse(D) - 7 * 864e5).toISOString().slice(0, 10);
const SHOTS: Shot[] = [
  { name: 'today', path: '/', ate: ['breakfast', 'coffee', 'lunch', 'snack'] },
  { name: 'cook', path: `/meal/${D}-dinner/cook` },
  { name: 'shopping', path: '/shopping', steps: [0, 2].map((i) => `await until(() => document.querySelectorAll('main input[type=checkbox], main [role=checkbox]')[3], () => document.querySelectorAll('main input[type=checkbox], main [role=checkbox]')[${i}].click())`) },
  { name: 'week', path: '/plan' },
  { name: 'log', path: `/log/${WEEK_AGO}` },
  { name: 'pantry', path: '/stock' },
  { name: 'recipes', path: '/recipes', dark: true },
  { name: 'ask', path: `/meal/${NEXT}-lunch`, steps: [tap('Talk to Claude'), `await until(() => document.querySelector('dialog textarea, dialog input, .sheet textarea, .sheet input, textarea'), (f) => { f.focus(); f.value = 'I want something smaller.'; f.dispatchEvent(new Event('input', { bubbles: true })); })`, tap('Send'), `await until(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Accept' && !b.disabled && b.closest('dialog')), () => {})`], still: 600 },
];

const only = process.argv[2];
const folder = mkdtempSync(join(tmpdir(), 'nourish-pictures-'));
const app = spawn('node', ['scripts/demo.ts'], { env: { ...process.env, PORT }, stdio: 'ignore' });
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${folder}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: 'ignore' });
try {
  for (let i = 0; i < 60 && !(await fetch(HOME).catch(() => null))?.ok; i++) await wait(250);
  for (let i = 0; i < 60 && !readdirSync(folder).includes('DevToolsActivePort'); i++) await wait(250);
  const port = readFileSync(join(folder, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  for (const shot of SHOTS.filter((s) => !only || s.name === only)) {
    // The same time of day in every picture: what was eaten before dinner is ticked.
    if (shot.ate) {
      const changes = shot.ate.map((slot, i) => ({ kind: 'eaten', id: `${D}-${slot}`, data: { status: 'eaten', at: new Date(`${D}T${['07:30', '09:00', '12:30', '16:00'][i]}:00`).toISOString() } }));
      const r = await fetch(`${HOME}/api/plan`, { method: 'POST', headers: { 'content-type': 'application/json', origin: HOME }, body: JSON.stringify({ changes }) });
      if (!r.ok) throw new Error(`${shot.name}: ${await r.text()}`);
    }
    const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json() as { id: string; webSocketDebuggerUrl: string };
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((ok) => ws.addEventListener('open', ok, { once: true }));
    let n = 0;
    const send = (method: string, params = {}) => new Promise<any>((ok, no) => {
      const id = ++n;
      const hear = (e: MessageEvent) => { const m = JSON.parse(e.data); if (m.id !== id) return; ws.removeEventListener('message', hear); m.error ? no(new Error(m.error.message)) : ok(m.result); };
      ws.addEventListener('message', hear);
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: shot.dark ? 'dark' : 'light' }] });
    // Half past five in the afternoon, whenever the pictures are taken.
    await send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Zurich' });
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const now = Date.now, by = new Date().setHours(17, 30, 0, 0) - now(); globalThis.Date = class extends Date { constructor(...a) { a.length ? super(...a) : super(now() + by); } static now() { return now() + by; } }; }` });
    await send('Page.navigate', { url: HOME + shot.path });
    await wait(1500);
    for (const step of shot.steps ?? []) {
      const r = await send('Runtime.evaluate', { awaitPromise: true, expression: `(async () => { const until = async (find, then) => { for (let i = 0; i < 150; i++) { const x = find(); if (x) return then(x); await new Promise((r) => setTimeout(r, 100)); } throw new Error('not found: ' + find); }; ${step}; })()` });
      if (r.exceptionDetails) throw new Error(`${shot.name}: ${r.exceptionDetails.exception?.description}`);
      await wait(500);
    }
    await wait(shot.still ?? 300);
    writeFileSync(join(OUT, `${shot.name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    console.log(shot.name);
    ws.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${tab.id}`);
  }
} finally {
  app.kill();
  chrome.kill();
  await new Promise((ok) => (chrome.exitCode === null ? chrome.once('exit', ok) : ok(0)));
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
}

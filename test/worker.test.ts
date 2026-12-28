// The service worker in the phone: when a timer that is due shows a notification.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

/** Windows of the app: whether they can be seen, and what they answer (undefined: nothing). */
async function push(id: string, windows: { visible: boolean; answer?: boolean }[]) {
  const on: Record<string, (e: object) => void> = {};
  const shown: { title: string; options: any }[] = [];
  const self = {
    addEventListener: (name: string, f: (e: object) => void) => void (on[name] = f),
    registration: { showNotification: async (title: string, options: object) => void shown.push({ title, options }) },
    clients: {
      matchAll: async () => windows.map((w) => ({
        visibilityState: w.visible ? 'visible' : 'hidden',
        postMessage: (_: object, [port]: MessagePort[]) => { if (w.answer !== undefined) port!.postMessage(w.answer); port!.close(); },
      })),
    },
  };
  runInNewContext(readFileSync(new URL('../web/public/sw.js', import.meta.url), 'utf8'), { self, MessageChannel, setTimeout, Promise, URL });
  let done: Promise<unknown> = Promise.resolve();
  on.push!({ data: { json: () => ({ id, title: 'Time is up', body: 'Rice', url: '/', actions: [] }) }, waitUntil: (p: Promise<unknown>) => (done = p) });
  await done;
  return shown;
}

test('a timer shows a notification unless it rings on the open screen', async () => {
  assert.equal((await push('timer/a', [])).length, 1);
  assert.equal((await push('timer/a', [{ visible: false, answer: true }])).length, 1);
  assert.equal((await push('timer/a', [{ visible: true, answer: false }])).length, 1);
  assert.equal((await push('timer/a', [{ visible: true }])).length, 1);
  assert.equal((await push('timer/a', [{ visible: true, answer: true }])).length, 0);
  assert.equal((await push('timer/a', []))[0]!.options.requireInteraction, true);
});

test('other reminders are always shown', async () => {
  const [shown] = await push('task/x/1', [{ visible: true, answer: true }]);
  assert.equal(shown!.options.tag, 'task/x/1');
  assert.equal(shown!.options.requireInteraction, undefined);
});

test('Stop, a tap or swiping away stops a timer, and the app opens only when needed', async () => {
  const touch = async (event: string, action: string, ok = true) => {
    const on: Record<string, (e: object) => void> = {};
    const calls: string[] = [];
    const self = {
      addEventListener: (name: string, f: (e: object) => void) => void (on[name] = f),
      clients: { matchAll: async () => [], openWindow: async (url: string) => void calls.push(`open ${url}`) },
    };
    const fetch = async (path: string, { body }: { body: string }) => (calls.push(`${path} ${body}`), { ok });
    runInNewContext(readFileSync(new URL('../web/public/sw.js', import.meta.url), 'utf8'), { self, fetch, Promise, URL });
    let done: Promise<unknown> = Promise.resolve();
    on[event]!({ action, notification: { tag: 'timer/a', data: { id: 'timer/a', url: '/r/x/cook' }, close() {} }, waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    return calls;
  };
  const stop = '/api/timers/stop {"id":"a"}';
  assert.deepEqual(await touch('notificationclick', 'stop'), [stop]);
  assert.deepEqual(await touch('notificationclose', ''), [stop]);
  assert.deepEqual(await touch('notificationclick', ''), [stop, 'open /r/x/cook']);
  assert.deepEqual(await touch('notificationclick', 'stop', false), [stop, 'open /r/x/cook']);
});

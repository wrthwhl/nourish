// Shows reminders, also when the app is closed, and keeps the app itself for when there is no internet.
// With internet the page always comes from there, so the app is never out of date and the login works.
// vite.config.ts fills in the files and the version, so the phone fetches every new version of the app.
const FILES = [];
const VERSION = 'dev';
const APP = 'nourish-app-';
const NAME = APP + VERSION;
const WAIT = 4000;

self.addEventListener('install', (e) => {
  self.skipWaiting();
  if (FILES.length) e.waitUntil(fetchApp());
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (name.startsWith(APP) && name !== NAME) await caches.delete(name);
  await self.clients.claim();
})()));

/** All files or none. Fails when the login has expired, then the old ones stay. */
async function fetchApp() {
  if (await kept('/')) return;
  const files = await caches.open(NAME);
  try {
    await files.addAll(['/', ...FILES].map((f) => new Request(f, { cache: 'reload' })));
    const page = await (await files.match('/')).text();
    if (!page.includes(FILES.find((f) => f.endsWith('.js')))) throw new Error('The page belongs to another version');
  } catch (e) {
    await caches.delete(NAME);
    throw e;
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (FILES.includes(url.pathname)) e.respondWith(kept(url.pathname).then((r) => r ?? fetch(e.request)));
  // "?login" has to reach the login, however slow the internet is.
  else if (e.request.mode === 'navigate' && !/^\/(api|mcp|cdn-cgi)\b/.test(url.pathname) && !url.searchParams.has('login')) e.respondWith(page(e.request));
});

const kept = async (path) => (await caches.open(NAME)).match(path);

async function page(request) {
  const online = fetch(request);
  online.catch(() => {});
  const copy = await kept('/');
  if (!copy) return online;
  return Promise.race([online.catch(() => copy), new Promise((ok) => setTimeout(() => ok(copy), WAIT))]);
}

self.addEventListener('push', (e) => {
  e.waitUntil(show(e.data.json()));
});

async function show(m) {
  const timer = m.id.startsWith('timer/');
  if (m.check) return check(m);
  if (timer && (await ringsInApp(m.id.slice('timer/'.length)))) return;
  // The same tag replaces the older notification instead of adding a second one, and rings again.
  await self.registration.showNotification(m.title, {
    body: m.body, tag: m.id, renotify: true, icon: '/icon-192.png', badge: '/badge.png', data: m, actions: m.actions,
    ...(timer && { requireInteraction: true, vibrate: [600, 200, 600, 200, 600, 200, 600, 200, 600, 200, 600] }),
  });
}

/** Comes when a timer starts, without a sound. The app hears that it arrived, so the alarm will too. */
async function check(m) {
  await self.registration.showNotification(m.title, { body: m.body, tag: m.id, silent: true, icon: '/icon-192.png', badge: '/badge.png', data: m });
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ arrived: m.id.slice('timer/'.length) });
}

/** A timer that rings on the open screen needs no notification. Without an answer it gets one. */
async function ringsInApp(timer) {
  const open = (await self.clients.matchAll({ type: 'window' })).filter((c) => c.visibilityState === 'visible');
  const answers = open.map((c) => new Promise((ok) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = (e) => ok(e.data === true);
    setTimeout(() => ok(false), 1000);
    c.postMessage({ timer }, [port2]);
  }));
  return (await Promise.all(answers)).includes(true);
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clicked(e.action, e.notification.data));
});

// Swiping a timer away stops it too, but not the quiet one from its start.
self.addEventListener('notificationclose', (e) => {
  if (e.notification.tag.startsWith('timer/') && !e.notification.data.check) e.waitUntil(stopTimer(e.notification.tag));
});

/** Nourish rings again and again until it knows. The open app has to be quiet as well. */
async function stopTimer(tag) {
  const id = tag.slice('timer/'.length);
  for (const c of await self.clients.matchAll({ type: 'window' })) c.postMessage({ stopped: id });
  return post('/api/timers/stop', { id });
}

async function clicked(action, m) {
  // Any tap on a timer that rings stops it. Only when the login has expired "Stop" opens the app.
  if (m.id.startsWith('timer/') && !m.check && (await stopTimer(m.id)) && action) return;
  if (action && action !== 'stop' && (await post('/api/reminders/answer', { id: m.id, action }))) return;
  // A plain tap, or the login has expired: open the app.
  const [open] = await self.clients.matchAll({ type: 'window' });
  if (!open) return self.clients.openWindow(m.url);
  await open.focus();
  // Already there, as with most timers: loading it again would only take time.
  return new URL(open.url).pathname === m.url ? undefined : open.navigate(m.url);
}

async function post(path, body) {
  try {
    const res = await fetch(path, {
      method: 'POST', redirect: 'manual', body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    });
    return res.ok;
  } catch {
    return false;
  }
}

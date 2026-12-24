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
  const m = e.data.json();
  // The same tag replaces the older notification instead of adding a second one.
  e.waitUntil(self.registration.showNotification(m.title, {
    body: m.body, tag: m.id, renotify: true, icon: '/icon-192.png', badge: '/badge.png', data: m, actions: m.actions,
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clicked(e.action, e.notification.data));
});

async function clicked(action, m) {
  if (action && (await answer(action, m.id))) return;
  // A plain tap, or the login has expired: open the app.
  const [open] = await self.clients.matchAll({ type: 'window' });
  if (!open) return self.clients.openWindow(m.url);
  await open.focus();
  return open.navigate(m.url);
}

async function answer(action, id) {
  try {
    const res = await fetch('/api/reminders/answer', {
      method: 'POST', redirect: 'manual', body: JSON.stringify({ id, action }),
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    });
    return res.ok;
  } catch {
    return false;
  }
}

// Shows reminders, also when the app is closed. It keeps no pages, so the app is never out of date because of it.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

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

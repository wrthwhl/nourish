import { serve } from '@hono/node-server';
import { dirname, join } from 'node:path';
import { createApp } from './app.ts';
import { Store } from './db.ts';

const file = process.env.DB_FILE ?? './data/nourish.db';
const port = Number(process.env.PORT ?? 3040);
const bind = process.env.BIND ?? '127.0.0.1';
const hosts = ['localhost', '127.0.0.1', ...(process.env.HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)];

const store = new Store(file);
const server = serve({ fetch: createApp(store, hosts).fetch, port, hostname: bind }, () => console.log(`Nourish on http://${bind}:${port} using ${file}`));

function backup() {
  try {
    store.backup(process.env.BACKUP_DIR ?? join(dirname(file), 'backups'));
  } catch (e) {
    console.error('Backup failed:', e);
  }
}
backup();
setInterval(backup, 6 * 60 * 60 * 1000).unref(); // refreshes today's copy

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    store.close();
    process.exit(0);
  });
}

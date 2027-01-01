import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { dirname, join } from 'node:path';
import { createApp } from './app.ts';
import { claude } from './claude.ts';
import { Notices } from './notices.ts';
import { open } from './plan.ts';
import { Purse } from './purse.ts';
import { Receipts } from './receipts.ts';
import { Reminders } from './reminders.ts';
import { FileSql } from './sqlite.ts';
import { Talk } from './talk.ts';

const file = process.env.DB_FILE ?? './data/nourish.db';
const port = Number(process.env.PORT ?? 3040);
const bind = process.env.BIND ?? '127.0.0.1';
const hosts = ['localhost', '127.0.0.1', ...(process.env.HOSTS ?? '').split(',').map((h) => h.trim()).filter(Boolean)];

const sql = new FileSql(file);
const parts = open(sql);
const reminders = new Reminders(sql, parts.plan, 'https://nourish.example.com');
const client = claude(process.env);
const purse = new Purse(sql, !!client);
const notices = new Notices(sql, parts, client, purse);
reminders.notices = () => notices.reminders();
const talk = new Talk(sql, parts, client, purse, notices);
const app = createApp({ ...parts, reminders, notices, talk, purse, receipts: new Receipts(sql, parts, client, purse) }, hosts);
setInterval(() => void reminders.run().catch((e) => console.error(e.message)), 5000).unref();
setInterval(() => void notices.run().catch((e) => console.error(e.message)), 1000).unref();
setInterval(() => void talk.run().catch((e) => console.error(e.message)), 250).unref();
app.use('/assets/*', async (c, next) => {
  await next();
  if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
});
app.use(serveStatic({ root: './web/dist' }));
app.get('*', serveStatic({ root: './web/dist', path: 'index.html' }));
const server = serve({ fetch: app.fetch, port, hostname: bind }, () => console.log(`Nourish on http://${bind}:${port} using ${file}`));

function backup() {
  try {
    sql.backup(process.env.BACKUP_DIR ?? join(dirname(file), 'backups'));
  } catch (e) {
    console.error('Backup failed:', e);
  }
}
backup();
setInterval(backup, 6 * 60 * 60 * 1000).unref(); // refreshes today's copy

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close();
    sql.close();
    process.exit(0);
  });
}

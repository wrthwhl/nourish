// The web server: API, Claude connector and the built phone interface.
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { StoreError, type Store } from './db.ts';
import { mcpHandler } from './mcp.ts';

/** `hosts` are the names the app answers to. This stops other websites from reaching it through your browser. */
export function createApp(store: Store, hosts: string[], webRoot = './web/dist') {
  const app = new Hono();

  app.use(async (c, next) => {
    const host = hostname(`http://${c.req.header('host') ?? ''}`);
    const origin = c.req.header('origin');
    if (!host || !hosts.includes(host)) return c.json({ error: 'Unknown host name' }, 403);
    if (origin && hostname(origin) !== host) return c.json({ error: 'Request from another site' }, 403);
    await next();
  });

  app.onError((e, c) => {
    if (e instanceof StoreError) return c.json({ error: e.message }, e.status);
    if (e instanceof SyntaxError) return c.json({ error: 'Not valid JSON' }, 400);
    console.error(e);
    return c.json({ error: 'Something went wrong' }, 500);
  });

  app.get('/api/health', (c) => c.json({ ok: true }));
  app.get('/api/recipes', (c) => c.json(store.listRecipes()));
  app.get('/api/recipes/:id', (c) => c.json(store.viewRecipe(c.req.param('id'))));
  app.put('/api/recipes/:id', async (c) => {
    const { base_version = null, ...data } = await body(c);
    return c.json(store.saveRecipe({ ...data, id: c.req.param('id') }, base_version));
  });
  app.delete('/api/recipes/:id', (c) => {
    store.deleteRecipe(c.req.param('id'), Number(c.req.query('base_version')));
    return c.json({ ok: true });
  });
  app.get('/api/ingredients', (c) => c.json(store.listIngredients()));
  app.put('/api/ingredients/:id', async (c) => {
    const { base_version = null, ...data } = await body(c);
    return c.json(store.saveIngredient({ ...data, id: c.req.param('id') }, base_version));
  });
  app.delete('/api/ingredients/:id', (c) => {
    store.deleteIngredient(c.req.param('id'), Number(c.req.query('base_version')));
    return c.json({ ok: true });
  });
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  const mcp = mcpHandler(store);
  app.all('/mcp', (c) => mcp.fetch(c.req.raw));

  app.use('/assets/*', async (c, next) => {
    await next();
    if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
  });
  app.use(serveStatic({ root: webRoot }));
  app.get('*', serveStatic({ root: webRoot, path: 'index.html' }));
  return app;
}

async function body(c: Context): Promise<{ base_version?: number | null; [field: string]: unknown }> {
  const data = await c.req.json<any>();
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new StoreError(400, 'Expected a JSON object');
  return data;
}

function hostname(url: string): string | null {
  return URL.canParse(url) ? new URL(url).hostname : null;
}

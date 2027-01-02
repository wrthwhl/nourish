// The web server: API, Claude connector and the built phone interface.
import { Hono, type Context } from 'hono';
import { StoreError, type Store } from './db.ts';
import { mcpHandler } from './mcp.ts';
import { addDays } from '../shared/plan.ts';
import { boughtSchema } from '../shared/schema.ts';
import type { Page, Plan } from './plan.ts';
import type { Notices } from './notices.ts';
import type { Purse } from './purse.ts';
import { learnedSchema, type Receipts } from './receipts.ts';
import type { Talk } from './talk.ts';
import type { Reminders } from './reminders.ts';
import { MAX_SOUND, hintFor, transcribe, type Ear } from './speech.ts';
import { parse } from './tables.ts';

/** `hosts` are the names the app answers to. This stops other websites from reaching it through your browser. null: there is no network, the app runs inside the page (the online demo). */
export function createApp({ store, plan, reminders, notices, talk, purse, receipts, ear }: { store: Store; plan: Plan; reminders?: Reminders; notices?: Notices; talk?: Talk; purse?: Purse; receipts?: Receipts; ear?: Ear }, hosts: string[] | null) {
  const app = new Hono();

  if (hosts) app.use(async (c, next) => {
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

  app.get('/api/plan/:date', (c) => c.json(plan.week(c.req.param('date'))));
  app.get('/api/log/:from', (c) => {
    const from = c.req.param('from');
    return c.json(plan.log(from, c.req.query('to') ?? addDays(from, 6)));
  });
  app.get('/api/today', (c) => c.json(plan.ahead()));
  app.get('/api/meals/:id', (c) => c.json(plan.meal(c.req.param('id'))));
  app.get('/api/tasks/:id', (c) => c.json(plan.task(c.req.param('id'))));
  app.get('/api/supplements', (c) => c.json(plan.supplements()));
  app.get('/api/suggestions', (c) => c.json(plan.toDecide()));
  app.get('/api/suggestions/:id', (c) => c.json({ meaning: plan.meaning(c.req.param('id')) }));
  app.post('/api/plan-changes/:id/why', async (c) => {
    plan.declinedWhy(c.req.param('id'), (await body(c)).why);
    return c.json({ ok: true });
  });
  app.get('/api/planning', (c) => c.json(plan.planning()));
  app.get('/api/kitchen', (c) => c.json(plan.kitchen(c.req.query('until'))));
  app.get('/api/dishes/:date', (c) => c.json(plan.dishes(c.req.param('date'), c.req.query('instead'))));
  app.get('/api/balance/:date', (c) => c.json({ fix: plan.balance(c.req.param('date')) }));
  app.get('/api/prep', (c) => c.json(plan.prep()));
  app.get('/api/left/:ids', (c) => {
    const ids = c.req.param('ids').split(',');
    return c.json({ left: plan.leftNow(ids), less: plan.lessInBox(ids), ...plan.after(ids) });
  });
  app.get('/api/changes/:page{plan|targets|pantry|supplements}/:date?', (c) => c.json(plan.done(c.req.param('page') as Page, c.req.param('date'))));
  app.get('/api/moved/:id', (c) => c.json(plan.moved(c.req.param('id'))));
  app.get('/api/box/:state{raw|dry}/:id', (c) => c.json(plan.box(c.req.param('id'), c.req.param('state'))));
  app.post('/api/rest', async (c) => {
    plan.putAway(await body(c));
    return c.json({ ok: true });
  });
  app.post('/api/weighed', async (c) => c.json({ id: plan.weighed(await body(c)) }));
  app.post('/api/dated', async (c) => {
    plan.dated((await body(c)).changes);
    return c.json({ ok: true });
  });
  app.get('/api/fits/:id', (c) => c.json({ fits: plan.places(c.req.param('id')), share: plan.shareView(c.req.param('id')) }));
  app.post('/api/share/:id', (c) => {
    plan.share(c.req.param('id'));
    return c.json({ ok: true });
  });
  app.get('/api/fixes', (c) => c.json(plan.fixes()));
  app.post('/api/bought', async (c) => {
    const { items, trip, learned } = await body(c);
    const names = learned === undefined ? [] : parse(learnedSchema, learned);
    plan.bought(parse(boughtSchema.array().min(1), items), typeof trip === 'string' ? trip : undefined);
    receipts?.remember(names);
    return c.json({ ok: true });
  });
  app.get('/api/often', (c) => c.json(plan.often()));
  app.get('/api/stamp', (c) => c.json({ stamp: plan.stamp() }));
  app.post('/api/ticked', async (c) => {
    plan.ticked(await body(c));
    return c.json({ ok: true });
  });
  app.post('/api/logged', async (c) => c.json({ id: plan.logged(await body(c)) }));
  app.post('/api/plan', async (c) => {
    return c.json({ ok: true, undo: plan.change((await body(c)).changes) });
  });
  app.post('/api/plan-changes/:id/:action{accept|decline|undo|reopen}', (c) => {
    plan.resolve(c.req.param('id'), c.req.param('action') as 'accept' | 'decline' | 'undo' | 'reopen');
    return c.json({ ok: true });
  });
  if (reminders) {
    app.get('/api/reminders', async (c) => c.json(await reminders.view()));
    app.post('/api/reminders/:what{phone|remove|test|answer|settings}', async (c) => {
      const data = await body(c);
      const what = c.req.param('what');
      if (what === 'phone') reminders.addPhone(data);
      else if (what === 'remove') reminders.removePhone(String(data.endpoint));
      else if (what === 'test') reminders.test();
      else if (what === 'settings') reminders.saveSettings(data);
      else reminders.answer(data);
      return c.json({ ok: true });
    });
  }
  if (reminders) {
    app.post('/api/timers', async (c) => c.json(reminders.startTimer(await body(c))));
    app.post('/api/timers/check', async (c) => c.json(await reminders.checkTimer(await body(c))));
    app.post('/api/timers/stop', async (c) => {
      reminders.stopTimer(String((await body(c)).id));
      return c.json({ ok: true });
    });
  }
  if (purse) {
    app.get('/api/claude', (c) => c.json({ ...purse.overview(), notices: notices?.active() ?? false }));
    app.post('/api/claude', async (c) => {
      const { notices: on, ...settings } = await body(c);
      if (on !== undefined && typeof on !== 'boolean') throw new StoreError(400, 'notices: true or false');
      if (on !== undefined) notices?.setActive(on);
      if (Object.keys(settings).length) purse.saveSettings(settings);
      return c.json({ ok: true });
    });
  }
  if (receipts) app.post('/api/receipt', async (c) => c.json(await receipts.read((await body(c)).lines)));
  if (talk) {
    app.get('/api/talk', (c) => c.json({ ...talk.view(), notice: notices?.view() ?? null, hears: !!ear }));
    app.post('/api/talk', async (c) => {
      talk.say(await body(c));
      return c.json({ ok: true });
    });
    app.post('/api/talk/close', (c) => {
      talk.close();
      return c.json({ ok: true });
    });
  }
  if (notices) {
    app.post('/api/notices/:id/close', (c) => {
      notices.close(c.req.param('id'));
      return c.json({ ok: true });
    });
  }
  app.post('/api/speech', async (c) => {
    if (!ear) throw new StoreError(400, 'Speech recognition is not set up');
    if (Number(c.req.header('content-length')) > MAX_SOUND) throw new StoreError(400, 'This recording is too long');
    return c.json({ text: await transcribe(ear, await c.req.arrayBuffer(), hintFor({ store, plan })) });
  });
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  const mcp = mcpHandler(store, plan);
  app.all('/mcp', (c) => mcp.fetch(c.req.raw));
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

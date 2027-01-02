// Marks planned meals as eaten or skipped. Only then do they come off the stock.
import { useEffect, useState } from 'preact/hooks';
import type { AfterMeal, MealView, Moved } from '../../server/plan.ts';
import { formatAmount, formatFood } from '../../shared/amounts.ts';
import { addDays, today } from '../../shared/plan.ts';
import type { PlanChangeInput } from '../../shared/schema.ts';
import type { LeftNow, LessInBox, OpenMeal } from '../../shared/stock.ts';
import { load, post, useChanges } from './data.ts';
import { feel } from './feel.ts';
import { Link } from './nav.tsx';
import { shortDate, useChange } from './plan.tsx';
import { offerUndo } from './undo.tsx';
import { afterTicks, atOnce, forgetWaiting, isOnItsWay, isSending, later, waiting, type Tick } from './waiting.ts';

/** What is known about a meal when it is ticked. `version` as it is on the screen. */
export type Ticked = { title: string; date: string; version?: number };

/** `link`: offers to correct a meal right after it was eaten. `busy` is for ticking, which also works without internet, `locked` for the rest. */
export function useConfirm(reload: string[], meal: (id: string) => Ticked, link = false) {
  const { message, busy: locked, run, change } = useChange('kitchen', ...reload);
  const [done, setDone] = useState<{ ids: string[]; title: string }>();
  const [moved, setMoved] = useState<Moved[]>([]);
  const tick = async (all: string[], status: Tick['status']) => {
    // A second tap on the same meal.
    const ids = all.filter((id) => !isOnItsWay(id));
    if (!ids.length) return;
    const at = new Date().toISOString();
    const name = ids.length === 1 ? meal(ids[0]!).title : `${ids.length} meals`;
    const known = ids.map((id): Tick => ({ kind: 'tick', id, status, at, ...meal(id) }));
    feel('tick');
    setDone(undefined);
    setMoved([]);
    const saved = atOnce(ids.map((id) => ({ id, status, at })), () => run('plan', { changes: ids.map((id): PlanChangeInput => ({ kind: 'eaten', id, data: { status } })) }, () => later(...known)));
    offerUndo(`${status === 'eaten' ? 'Eaten' : 'Skipped'}: ${name}`, saved, async () => {
      if (!(await saved)) return;
      const problem = await afterTicks(() => takeBack(ids, reload));
      if (!problem) { setDone(undefined); setMoved([]); }
      return problem;
    }, link && status === 'eaten' && ids.length === 1 ? `/meal/${ids[0]}` : undefined);
    if ((await saved) !== true) return;
    if (status === 'eaten') setDone({ ids, title: `${name}: eaten` });
    // A pot for later meals does not vanish with the meal that was to cook it.
    else if (ids.length === 1) setMoved(await load<Moved[]>(`moved/${ids[0]}`).catch(() => []));
  };
  const then = (...changes: PlanChangeInput[]) => {
    setDone(undefined);
    return change(...changes);
  };
  const result = moved.length ? (
    <div class="ask" role="status">
      {moved.map((m) => <p key={m.food}>{m.food}: now cooked with <Link to={`/meal/${m.meal.id}`}>{m.meal.title}</Link>, {shortDate(m.meal.date)}.</p>)}
      <button class="link" onClick={() => setMoved([])}>OK</button>
    </div>
  ) : done && <Left key={done.ids.join()} {...done} link={link} reload={reload} close={() => setDone(undefined)} />;
  return { eat: (ids: string[]) => tick(ids, 'eaten'), skip: (id: string) => tick([id], 'skipped'), change: then, locked, message, result };
}

/** Undoes ticks that were just made. Gives back what went wrong. */
async function takeBack(ids: string[], reload: string[]): Promise<string | undefined> {
  const kept = ids.filter((id) => waiting().some((w) => w.id === id));
  if (kept.some(isSending)) return 'It is being sent. Undo it on the meal in a moment.';
  kept.forEach(forgetWaiting);
  try {
    const changes: PlanChangeInput[] = [];
    for (const id of ids.filter((i) => !kept.includes(i))) {
      const { eaten } = await load<MealView>(`meals/${id}`);
      if (eaten) changes.push({ kind: 'eaten', id, base_version: eaten.version, data: null });
    }
    if (changes.length) await post('plan', { changes }, ['kitchen', ...reload, ...ids.map((id) => `meals/${id}`)]);
  } catch (e) {
    return `Not undone: ${(e as Error).message}`;
  }
}

/** Boxes that had less than planned, and food counted the same day: what should be left, so Marco can compare it with what is there. */
export function Left({ ids, title, link = false, reload, close }: { ids: string[]; title: string; link?: boolean; reload: string[]; close: () => void }) {
  const path = `left/${ids.map(encodeURIComponent).join(',')}`;
  const [data, setData] = useState<{ left: LeftNow[]; less: LessInBox[] } & AfterMeal>();
  const [answered, setAnswered] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const { message, busy, change } = useChange('kitchen', ...reload);
  useEffect(() => {
    let live = true;
    load<{ left: LeftNow[]; less: LessInBox[] } & AfterMeal>(path).then((d) => live && setData(d), () => {});
    return () => { live = false; };
  }, [path]);
  const correct = link && ids.length === 1 && <Link to={`/meal/${ids[0]}`}>Change amounts</Link>;
  const less = data?.less.map((l) => (
    <p key={`${l.meal_id}/${l.key}`}>{l.name}: the box had <b>{formatAmount(l.had, 'g')}</b>, {formatAmount(l.planned, 'g')} planned. {correct ? 'Ate more? Change the amount.' : <>Ate more? <Link to={`/meal/${l.meal_id}`}>Change the amount</Link></>}</p>
  ));
  /** Asked right after eating, because only Marco knows whether the last grams are gone. */
  const asked = <>
    {data?.rest.filter((r) => !answered.includes(`${r.meal_id}/${r.key}`)).map((r) => {
      const id = `${r.meal_id}/${r.key}`;
      const gone = async () => {
        const meal = await load<MealView>(`meals/${r.meal_id}`).catch(() => null);
        if (meal?.eaten && (await change({ kind: 'eaten', id: r.meal_id, base_version: meal.eaten.version, data: { amounts: [{ key: r.key, amount: r.amount }] } }))) setAnswered([...answered, id]);
      };
      return (
        <div class="confirm" key={id}>
          <span class="name">{r.name}: is the box empty?<small class="note">Calculated, {formatAmount(r.g, 'g')} would be left.</small></span>
          <button disabled={busy} onClick={gone}>Empty</button>
          <button disabled={busy} onClick={() => setAnswered([...answered, id])}>Some left</button>
        </div>
      );
    })}
    {data?.weigh.map((a) => <p key={`${a.meal_id}/${a.component_id}`}>{a.title} for {a.meals.map((m) => `${m.title}, ${shortDate(m.date)}`).join(' and ')}: <Link to={`/meal/${a.meal_id}`}>weigh it and put it away</Link></p>)}
  </>;
  const asking = !!data && (data.weigh.length > 0 || data.rest.some((r) => !answered.includes(`${r.meal_id}/${r.key}`)));
  // One question per food: an almost empty box has its own.
  const foods = data?.left.filter((f) => !data.rest.some((r) => f.key === `c/${r.component_id}`));
  if (!foods?.length && (less?.length || asking)) return <div class="ask" role="status"><p><b>{title}.</b></p>{message && <p class="bad" role="alert">{message}</p>}{less}{asked}<div class="row"><button class="link" onClick={close}>OK</button>{correct}</div></div>;
  if (!foods?.length) return null;
  const pick = async (f: LeftNow) => {
    if (await change(...f.fix.map(({ id, base_version, amount }): PlanChangeInput => ({ kind: 'stock', id, base_version, data: { amount } })))) setPicked([...picked, f.key]);
  };
  const text = (a: LeftNow['left'], key: string) => formatFood(a.amount, a.unit, key.startsWith('c/'));
  return (
    <div class="ask" role="status">
      {less?.length ? <><p><b>{title}.</b></p>{less}<p>Is this what is left now?</p></> : <p><b>{title}.</b> Is this what is left now?</p>}
      {asked}
      {message && <p class="bad" role="alert">{message}</p>}
      {foods.map((f) => {
        const other = picked.includes(f.key);
        return (
          <div class="confirm" key={f.key}>
            <span class="name">{f.name}{f.cooked && !/^cooked/i.test(f.name) && <small> cooked</small>}</span>
            <button aria-pressed={!other} disabled={busy || other}>{text(f.left, f.key)}</button>
            <button aria-pressed={other} disabled={busy || other} onClick={() => pick(f)}>{text(f.other, f.key)}</button>
          </div>
        );
      })}
      <p class="quiet">Something else? Count {foods.map((f, i) => <>{i > 0 && ', '}<Link to={`/food/${f.key}`}>{f.name}</Link></>)}</p>
      <div class="row"><button class="link" onClick={close}>OK</button>{correct}</div>
    </div>
  );
}

/** Meals that are still open, by day. */
export function ConfirmCard({ meals: all, reload, folded = false }: { meals: OpenMeal[]; reload: string[]; folded?: boolean }) {
  useChanges();
  const meals = all.filter((m) => !isOnItsWay(m.id) && !waiting().some((w) => w.id === m.id && !w.refused));
  const { eat, skip, message, result } = useConfirm(reload, (id) => all.find((m) => m.id === id)!);
  if (!meals.length) return result ? <section class="card">{result}</section> : null;
  const days = [...Map.groupBy(meals, (m) => m.date)];
  const heading = `${meals.length} ${meals.length === 1 ? 'meal' : 'meals'} not confirmed`;
  const body = (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {result}
      {days.map(([date, list]) => (
        <div key={date}>
          <p class="quiet" style={{ margin: '8px 0 0' }}>{shortDate(date)}</p>
          {list.map((m) => (
            <div class="confirm" key={m.id}>
              <span class="name">{m.title}{m.role !== m.title && <small> {m.role}</small>}</span>
              <button aria-label={`Eaten: ${m.title}`} onClick={() => eat([m.id])}>Eaten</button>
              <button aria-label={`Skipped: ${m.title}`} onClick={() => skip(m.id)}>Skipped</button>
            </div>
          ))}
          {list.length > 1 && <button class="link" onClick={() => eat(list.map((m) => m.id))}>All eaten</button>}
        </div>
      ))}
    </>
  );
  return folded ? <details class="card"><summary>{heading}</summary>{body}</details> : <section class="card"><h2>{heading}</h2>{body}</section>;
}

/** On Today: what was forgotten yesterday, in one line. From the day after on only Plan, Pantry and the shopping list ask. */
export function Yesterday({ meals: all, reload }: { meals: OpenMeal[]; reload: string[] }) {
  useChanges();
  const before = addDays(today(), -1);
  const meals = all.filter((m) => m.date === before && !isOnItsWay(m.id) && !waiting().some((w) => w.id === m.id && !w.refused));
  const { eat, skip, message, result } = useConfirm(reload, (id) => all.find((m) => m.id === id)!, true);
  // Several are one line, so that the next meal stays near the top.
  const [each, setEach] = useState(false);
  const many = meals.length > 1 && !each;
  if (!meals.length && !result && !message) return null;
  return (
    <section class="card" aria-label="Yesterday">
      {message && <p class="bad" role="alert">{message}</p>}
      {result}
      {many ? (
        <div class="confirm wrap">
          <span class="name"><b>{meals.length} meals yesterday</b><small class="note">{meals.map((m) => m.role).join(', ')}</small></span>
          <button onClick={() => eat(meals.map((m) => m.id))}>All eaten</button>
          <button onClick={() => setEach(true)}>One by one</button>
        </div>
      ) : meals.map((m) => (
        <div class="confirm" key={m.id}>
          <span class="name"><b>{m.role} yesterday</b>{m.title !== m.role && <small class="note">{m.title}</small>}</span>
          <button aria-label={`Eaten: ${m.title}`} onClick={() => eat([m.id])}>Eaten</button>
          <button aria-label={`Skipped: ${m.title}`} onClick={() => skip(m.id)}>Skipped</button>
        </div>
      ))}
    </section>
  );
}

/** `later`: just cooked, so it is asked with big buttons, and "Not yet" is an answer too. */
export function MealConfirm({ meal, reload, later }: { meal: MealView; reload: string[]; later?: () => void }) {
  useChanges();
  const { eat, skip, change, locked, message, result } = useConfirm(reload, () => ({ title: meal.recipe.title, date: meal.date, version: meal.version }));
  const e = meal.eaten;
  const w = e ? undefined : waiting().find((x): x is Tick => x.kind === 'tick' && x.id === meal.id && !x.refused);
  const moving = !e && isOnItsWay(meal.id);
  /** It cannot be eaten yet, but it can already be clear that it is not. */
  const ahead = meal.date > today();
  if (later && !e && !w && !moving) return (
    <section class="card" role="status">
      <h2>Cooked. Did you eat it?</h2>
      <p class="quiet">It only counts, and comes off your pantry, once you tap Eaten.</p>
      {message && <p class="bad" role="alert">{message}</p>}
      <div class="row"><button class="primary" onClick={() => eat([meal.id])}>Eaten</button><button class="link" onClick={later}>Not yet</button></div>
    </section>
  );
  return (
    <>
      {message && <p class="bad" role="alert">{message}</p>}
      {result}
      <div class="confirm" style={{ marginBottom: '8px' }}>
        {e ? <><span class="name"><b>{e.status === 'eaten' ? 'Eaten' : 'Skipped'}</b>{e.status === 'eaten' && <small class="note">Something differed? Tap its amount below. The plan and the recipe stay as they are.</small>}</span>
          <button class="link" disabled={locked} onClick={() => change({ kind: 'eaten', id: meal.id, base_version: e.version, data: null })}>Undo</button></>
          : w ? <><span class="name"><b>{w.status === 'eaten' ? 'Eaten' : 'Skipped'}</b><small class="note">Not sent yet. To change amounts, wait until it is.</small></span>
            <button class="link" disabled={isSending(w.id)} onClick={() => forgetWaiting(w.id)}>Undo</button></>
          : moving ? <span class="name" role="status"><b>Saving…</b></span>
          : ahead ? <><span class="name">Not having this?</span><button onClick={() => skip(meal.id)}>Skip it</button></>
          : <><span class="name">Did you have this?</span><button onClick={() => eat([meal.id])}>Eaten</button><button onClick={() => skip(meal.id)}>Skipped</button></>}
      </div>
    </>
  );
}

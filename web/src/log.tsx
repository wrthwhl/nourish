// Looking back: a week's average against its targets, the weeks before it, and what was eaten most.
import { useState } from 'preact/hooks';
import { most, salty, type Log, type LoggedDay, type Tally } from '../../shared/log.ts';
import { addDays, monday, today } from '../../shared/plan.ts';
import { levelOf } from '../../shared/week.ts';
import type { Nutrient } from '../../shared/schema.ts';
import { useSeries } from './data.ts';
import { NUTRIENT, NotCounted } from './macros.tsx';
import { Link, swap } from './nav.tsx';
import { Back, dayMonth, gapText, range, shortDate, shown } from './plan.tsx';
import { Turn } from './top.tsx';

const WEEKS = 8;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const WHY: Partial<Record<LoggedDay['state'], (d: LoggedDay) => string>> = { open: (d) => `${plural(d.open, 'meal')} open`, empty: () => 'nothing logged', skipped: () => 'all skipped' };

export function LookBack({ date }: { date?: string }) {
  const now = monday(today());
  const from = [monday(date ?? now), now].sort()[0]!;
  // The recent weeks stay in place while moving between them.
  const last = from > addDays(now, -7 * WEEKS) ? now : from;
  const { data, error } = useSeries<Log>(Array.from({ length: WEEKS }, (_, i) => `log/${addDays(last, -7 * i)}`), (w) => !w.first || w.from <= w.first);
  const week = data.find((w) => w.from === from);
  const first = data[0]?.first;
  const small = `${dayMonth(from)} – ${dayMonth(addDays(from, 6))}`;
  const weeks = data.toReversed();
  return (
    <>
      <Back to={`/plan/${from}`} />
      <Turn what="Week" title={from === now ? 'This week' : from === addDays(now, -7) ? 'Last week' : small} small={from >= addDays(now, -7) ? small : undefined}
        before={first && from > first ? `/log/${addDays(from, -7)}` : undefined} after={from < now ? `/log/${addDays(from, 7)}` : undefined} />
      {error && <p class="message bad">{error}{data.length > 0 && '. You see the last loaded version.'}</p>}
      {!week ? !error && <p class="message">{first === null ? 'Nothing eaten yet. This page fills up once you tick meals as eaten.' : 'Loading…'}</p> : <Average week={week} />}
      {weeks.length > 1 && <Trend weeks={weeks} from={from} />}
      {data.length > 0 && <Most weeks={data} />}
    </>
  );
}

function Average({ week: { days, average, first } }: { week: Log }) {
  const out = days.filter((d) => WHY[d.state] && (!first || d.date >= first));
  return (
    <section class="card">
      <h2>Average per day{average && <span class="quiet"> · {plural(average.days, 'day')}</span>}</h2>
      {average ? (
        <div class="scroll"><table class="checks">
          {(Object.keys(NUTRIENT) as Nutrient[]).map((n) => {
            const c = average.checks.find((x) => x.nutrient === n);
            return (
              <tr key={n}>
                <th scope="row">{NUTRIENT[n][0]} <small>{NUTRIENT[n][1]}</small></th>
                <td>{shown(average.macros, n)}</td>
                <td class="quiet">{c && range(c.min, c.max)}</td>
                <td class={`gap ${(c && levelOf(c)) || 'quiet'}`}>{c && gapText(c)}</td>
              </tr>
            );
          })}
        </table></div>
      ) : <p class="quiet">No full day yet. A day counts once it is over and every meal is ticked as eaten or skipped.</p>}
      {average && (average.target ? <p class="quiet">Targets: average of the same days, gym and rest.</p> : <p class="quiet">No comparison: not every day has targets.</p>)}
      {out.length > 0 && <p class="quiet left-out">Left out: {out.map((d, i) => <span key={d.date}>{i > 0 && ', '}<Link to={`/day/${d.date}`}>{shortDate(d.date)}</Link> ({WHY[d.state]!(d)})</span>)}</p>}
      {average && <NotCounted gaps={average.macros.gaps} />}
    </section>
  );
}

const TREND = ['kcal', 'protein_g', 'fat_g', 'carbs_g'] as const;

function Trend({ weeks, from }: { weeks: Log[]; from: string }) {
  // Always the same places, so a week does not move when older ones are loaded.
  const slots: (Log | undefined)[] = [...Array<undefined>(WEEKS - weeks.length).fill(undefined), ...weeks];
  return (
    <section class="card trend">
      <h2>Week by week</h2>
      {TREND.map((n) => <Lines key={n} n={n} slots={slots} from={from} />)}
      <div class="slots dates">{slots.map((w, i) => <button key={i} type="button" disabled={!w} class={w?.from === from ? 'here' : ''} onClick={() => w!.from !== from && swap(`/log/${w!.from}`)}>{w && dayMonth(w.from)}</button>)}</div>
      <p class="quiet">Tap a week to see it. The bar is the target, a hollow dot means that some days are missing.</p>
      <details>
        <summary>As a table</summary>
        <div class="scroll"><table class="checks">
          <tr class="quiet"><td></td><td>Days</td>{TREND.map((n) => <td key={n}>{NUTRIENT[n][0]}</td>)}</tr>
          {weeks.toReversed().map((w) => (
            <tr key={w.from}>
              <th scope="row"><Link to={`/log/${w.from}`}>{dayMonth(w.from)}</Link></th>
              <td>{w.average?.days ?? 0}</td>
              {TREND.map((n) => <td key={n}>{w.average ? shown(w.average.macros, n) : '–'}</td>)}
            </tr>
          ))}
        </table></div>
      </details>
    </section>
  );
}

const NAME = { kcal: 'kcal', protein_g: 'protein', fat_g: 'fat', carbs_g: 'carbs' } as const;

/** One value per week, on its own scale: from the smallest to the largest of values and targets. */
function Lines({ n, slots, from }: { n: (typeof TREND)[number]; slots: (Log | undefined)[]; from: string }) {
  const points = slots.map((w) => {
    const t = w?.average?.target;
    return { w, value: w?.average?.macros.totals[n], min: t?.[`${NAME[n]}_min`] ?? null, max: t?.[`${NAME[n]}_max`] ?? null };
  });
  const all = points.flatMap((p) => [p.value, p.min, p.max]).filter((v) => v != null);
  if (!all.length) return null;
  const [low, high] = [Math.min(...all), Math.max(...all)];
  const pad = (high - low || high || 1) * 0.15;
  const y = (v: number) => (1 - (v - low + pad) / (high - low + 2 * pad)) * 100;
  const x = (i: number) => ((i + 0.5) / slots.length) * 100;
  const here = points.find((p) => p.w?.from === from);
  // Weeks without a value interrupt the line.
  const line = points.map((p, i) => (p.value === undefined ? '' : `${points[i - 1]?.value === undefined ? 'M' : 'L'}${x(i)} ${y(p.value)}`)).join('');
  const text = (p: (typeof points)[number]) => (p.value === undefined ? 'no full day' : `${shown(p.w!.average!.macros, n)} ${NUTRIENT[n][1]}`);
  const goal = (p: (typeof points)[number]) => (p.min === null && p.max === null ? '' : range(p.min, p.max));
  return (
    <div class="lines">
      <p><b>{NUTRIENT[n][0]}</b> {here && <span>{text(here)}{goal(here) && <span class="quiet"> · target {goal(here)}</span>}</span>}</p>
      <div class="plot">
        <div class="slots">
          {points.map((p, i) => (
            <button key={i} type="button" tabIndex={-1} disabled={!p.w} class={p.w?.from === from ? 'here' : ''} aria-label={p.w && `Week from ${dayMonth(p.w.from)}: ${text(p)}`} title={p.w && `${dayMonth(p.w.from)}: ${text(p)}`} onClick={() => p.w!.from !== from && swap(`/log/${p.w!.from}`)}>
              {goal(p) && <i class="goal" style={{ top: `${p.max === null ? 0 : y(p.max)}%`, bottom: `${p.min === null ? 0 : 100 - y(p.min)}%` }} />}
            </button>
          ))}
        </div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d={line} vector-effect="non-scaling-stroke" /></svg>
        {points.map((p, i) => p.value !== undefined && <i key={i} class={`dot ${p.w!.average!.days < 7 ? 'part' : ''}`} style={{ left: `${x(i)}%`, top: `${y(p.value)}%` }} />)}
      </div>
    </div>
  );
}

function Most({ weeks }: { weeks: Log[] }) {
  const foods = most(weeks.map((w) => w.foods));
  const dishes = most(weeks.map((w) => w.dishes));
  if (!foods.length && !dishes.length) return null;
  const salt = salty(foods, dishes);
  const sum = salt.reduce((s, t) => s + t.sodium_mg, 0);
  const start = [weeks.at(-1)!.from, weeks[0]!.first ?? ''].sort().at(-1)!;
  const missing = weeks.some((w) => w.days.some((d) => d.macros.gaps.some((g) => g.nutrients.includes('sodium_mg'))));
  return (
    <>
      <h2 class="since">What you eat most <span class="quiet">since {dayMonth(start)}</span></h2>
      <Ranking title="Foods" list={foods} value={(t) => `${t.times} ×`} />
      <Ranking title="Dishes" list={dishes} value={(t) => `${t.times} ×`} />
      <Ranking title="Sodium" list={salt} value={(t) => `${Math.round((t.sodium_mg / sum) * 100)} %`} note={`Share of the sodium you ate${missing ? ', as far as it is known' : ''}.`} />
    </>
  );
}

const SHORT = 6;
function Ranking({ title, list, value, note }: { title: string; list: Tally[]; value: (t: Tally) => string; note?: string }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return (
    <section class="card">
      <h2>{title}</h2>
      <div class="scroll"><table class="checks ranking">
        {(all ? list : list.slice(0, SHORT)).map((t) => <tr key={t.id}><th scope="row">{t.name}</th><td>{value(t)}</td></tr>)}
      </table></div>
      {note && <p class="quiet">{note}</p>}
      {list.length > SHORT && <button type="button" class="link" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${list.length}`}</button>}
    </section>
  );
}

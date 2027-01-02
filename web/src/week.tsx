// The week at a glance: upright the two main meals of each day, with the phone turned sideways breakfast, lunch and dinner.
import { useEffect, useState } from 'preact/hooks';
import type { DayView, MealView, Suggestion, WeekView } from '../../server/plan.ts';
import { addDays, today } from '../../shared/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import { everyDay } from '../../shared/today.ts';
import { columns, gapOf, isDish, levelOf, mainMeals, onTarget } from '../../shared/week.ts';
import { Link } from './nav.tsx';
import { useData, useNet } from './data.ts';
import { longDate, number, weekday } from './plan.tsx';
import { KindSign, RoleSign, SwapSign, ValueSign, hasSign, valueName } from './signs.tsx';
import { openTalk, type TalkData } from './talk.tsx';

/** A phone on its side: then the table has the whole screen, without title and menu. style.css uses the same. */
const TURNED = matchMedia('(orientation: landscape) and (max-height: 500px)');
export function useTurned() {
  const [turned, set] = useState(TURNED.matches);
  useEffect(() => {
    const look = () => set(TURNED.matches);
    TURNED.addEventListener('change', look);
    return () => TURNED.removeEventListener('change', look);
  }, []);
  return turned;
}

/** All four values of a day: a tick when it fits, otherwise how far it is off. What is far off stands out. */
function Values({ day }: { day: DayView }) {
  if (!day.meals.length || !day.checks.length) return null;
  return (
    <span class={`values ${day.okay ? 'fine' : ''}`}>{day.checks.map((c) => {
      const way = c.state === 'over' ? 'over' : 'under';
      const most = c.state === 'under' && c.at_least ? 'up to ' : '';
      return (
        <span key={c.nutrient} class={levelOf(c)} role="img" aria-label={`${valueName(c.nutrient)} ${c.state === 'ok' ? 'on target' : `${most}${gapOf(c)}${c.nutrient === 'kcal' ? '' : ' g'} ${way}`}`}>
          <ValueSign n={c.nutrient} silent />{c.state === 'ok' ? '✓' : `${way === 'over' ? '↑' : '↓'} ${most && '≤ '}${gapOf(c)}`}
        </span>
      );
    })}{day.okay && <span class="okayed">✓ OK’d</span>}</span>
  );
}

const Date = ({ day }: { day: DayView }) => <span class="date"><small>{weekday(day.date)}</small><b>{number(day.date)}</b>{day.type && <KindSign type={day.type} />}</span>;

/** Suggestions for a day, and whether one is about this meal. */
const mineOf = (day: DayView, all: Suggestion[]) => {
  const mine = all.filter((c) => c.dates.includes(day.date));
  return { any: mine.length > 0, about: (m?: MealView) => !!m && mine.some((c) => c.meals.some((x) => x.id === m.id)) };
};

function Day({ day, all }: { day: DayView; all: Suggestion[] }) {
  const now = today();
  const main = mainMeals(day.meals);
  const { any, about } = mineOf(day, all);
  const named = main.some(about);
  const tasks = day.date < now ? [] : day.tasks.filter((t) => t.status === 'open');
  return (
    <li class={`${day.date === now ? 'today' : day.date < now ? 'over' : ''} ${any ? 'swaps' : ''}`}>
      <Link to={`/day/${day.date}`} aria-current={day.date === now ? 'date' : undefined}>
        <Date day={day} />
        <span class="what">
          {main.map((m) => <span class="one" key={m.id}>{hasSign(m.role) ? <RoleSign role={m.role} /> : <i />}<span>{m.recipe.title}{about(m) && <>{'\u00a0'}<SwapSign /></>}</span></span>)}
          {any && !named && main.length > 0 && <SwapSign />}
          {!main.length && <span class="quiet">{day.meals.map((m) => m.recipe.title).join(', ') || 'empty'}{any && <>{'\u00a0'}<SwapSign /></>}</span>}
          {tasks.length > 0 && <span class="quiet">○ {tasks.map((t) => (t.time ? `${timeText(t)} ${t.title}` : t.title)).join(' · ')}</span>}
          <Values day={day} />
        </span>
      </Link>
    </li>
  );
}

/** Writes the question for Claude, so a wish can be added before it is sent. Each day comes back as a suggestion. */
function PlanEmpty({ days }: { days: DayView[] }) {
  const { data: claude } = useData<TalkData>('talk');
  const { offline } = useNet();
  if (!days.length || !claude?.ready || claude.full || offline) return null;
  const row = days.length > 2 && addDays(days[0]!.date, days.length - 1) === days.at(-1)!.date;
  const names = row ? `${weekday(days[0]!.date)} to ${weekday(days.at(-1)!.date)}` : days.map((d) => weekday(d.date)).join(', ');
  return <p class="plan-empty"><button class="link" onClick={() => openTalk(`Plan ${days.length === 1 ? 'the empty day' : 'the empty days'}: ${days.map((d) => longDate(d.date)).join(', ')}.`)}>Let Claude plan {names}</button></p>;
}

/** The days that are over are one line, until it is opened. */
export function WeekList({ week, suggested }: { week: WeekView; suggested: Suggestion[] }) {
  const now = today();
  const over = week.days.filter((d) => d.date < now);
  const folds = over.length > 0 && over.length < week.days.length;
  const { met, of } = onTarget(over);
  const coming = folds ? week.days.filter((d) => d.date >= now) : week.days;
  // What still has to be planned. A day with a task or a suggestion has something to show.
  const empty = coming.filter((d) => d.date >= now && !d.meals.length && !d.tasks.length && !suggested.some((c) => c.dates.includes(d.date)));
  // A day with only a task has no meals either.
  const unplanned = coming.filter((d) => d.date >= now && !d.meals.length && !suggested.some((c) => c.dates.includes(d.date)));
  const rest = coming.filter((d) => !empty.includes(d));
  const daily = everyDay(week.days.map((d) => d.meals.filter(isDish).map((m) => m.recipe.title)));
  return (
    <>
      <div class="rows week">
        {empty.length > 0 && (
          <details key={week.from} open={!rest.length}>
            <summary><span><b>{empty.length === 1 ? '1 day is empty' : `${empty.length} days are empty`}</b>{empty.length < 7 && <span class="quiet"> · {empty.map((d) => weekday(d.date)).join(', ')}</span>}</span></summary>
            <ul>{empty.map((d) => <Day key={d.date} day={d} all={suggested} />)}</ul>
          </details>
        )}
        <PlanEmpty days={unplanned} />
        {folds && (
          <details>
            <summary><span><b>{weekday(over[0]!.date)}{over.length > 1 && ` to ${weekday(over.at(-1)!.date)}`}</b>{of > 0 && <span class="quiet"> · {met} of {of} on target</span>}</span></summary>
            <ul>{over.map((d) => <Day key={d.date} day={d} all={suggested} />)}</ul>
          </details>
        )}
        <ul>{rest.map((d) => <Day key={d.date} day={d} all={suggested} />)}</ul>
      </div>
      {daily.length > 0 && <p class="quiet daily">Every day: {daily.join(', ')}</p>}
    </>
  );
}

function Cell({ meal, day, add, more = 0, swaps }: { meal?: MealView; day: DayView; add: string; more?: number; swaps: (m?: MealView) => boolean }) {
  return (
    <td>{meal ? <Link to={swaps(meal) ? `/day/${day.date}` : `/meal/${meal.id}`}>{meal.recipe.title}{swaps(meal) && <>{'\u00a0'}<SwapSign /></>}{more > 0 && <small class="quiet"> +{more}</small>}</Link>
      : day.date >= today() && <Link to={`/day/${day.date}/new`} aria-label={`Add ${add}`}><span class="quiet">+</span></Link>}</td>
  );
}
export function WeekTable({ week, suggested }: { week: WeekView; suggested: Suggestion[] }) {
  const now = today();
  return (
    <table class="rows week-table">
      <thead><tr><td />{['Breakfast', 'Lunch', 'Dinner'].map((r) => <th scope="col" key={r}><span><RoleSign role={r} silent />{r}</span></th>)}<td /></tr></thead>
      <tbody>
        {week.days.map((d) => {
          const { breakfast, lunch, dinner, more } = columns(d.meals);
          const { any, about } = mineOf(d, suggested);
          return (
            <tr key={d.date} class={`${d.date === now ? 'today' : d.date < now ? 'over' : ''} ${any ? 'swaps' : ''}`}>
              <th scope="row"><Link to={`/day/${d.date}`}><Date day={d} /></Link></th>
              <Cell meal={breakfast} day={d} add="breakfast" swaps={about} /><Cell meal={lunch} day={d} add="lunch" more={more} swaps={about} /><Cell meal={dinner} day={d} add="dinner" swaps={about} />
              <td><Link to={`/day/${d.date}`}><Values day={d} /></Link></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

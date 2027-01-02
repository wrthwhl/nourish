// The week at a glance: upright the two main meals of each day, with the phone turned sideways breakfast, lunch and dinner.
import { useEffect, useState } from 'preact/hooks';
import type { DayView, MealView, WeekView } from '../../server/plan.ts';
import { today } from '../../shared/plan.ts';
import { timeText } from '../../shared/reminders.ts';
import { everyDay } from '../../shared/today.ts';
import { columns, gapOf, isDish, levelOf, mainMeals, onTarget } from '../../shared/week.ts';
import { Link } from './nav.tsx';
import { number, weekday } from './plan.tsx';
import { KindSign, RoleSign, ValueSign, hasSign, valueName } from './signs.tsx';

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
    <span class="values">{day.checks.map((c) => {
      const way = c.state === 'over' ? 'over' : 'under';
      const most = c.state === 'under' && c.at_least ? 'up to ' : '';
      return (
        <span key={c.nutrient} class={levelOf(c)} role="img" aria-label={`${valueName(c.nutrient)} ${c.state === 'ok' ? 'on target' : `${most}${gapOf(c)}${c.nutrient === 'kcal' ? '' : ' g'} ${way}`}`}>
          <ValueSign n={c.nutrient} silent />{c.state === 'ok' ? '✓' : `${way === 'over' ? '↑' : '↓'} ${most && '≤ '}${gapOf(c)}`}
        </span>
      );
    })}</span>
  );
}

const Date = ({ day }: { day: DayView }) => <span class="date"><small>{weekday(day.date)}</small><b>{number(day.date)}</b>{day.type && <KindSign type={day.type} />}</span>;

function Day({ day }: { day: DayView }) {
  const now = today();
  const main = mainMeals(day.meals);
  const tasks = day.date < now ? [] : day.tasks.filter((t) => t.status === 'open');
  return (
    <li class={day.date === now ? 'today' : day.date < now ? 'over' : ''}>
      <Link to={`/day/${day.date}`} aria-current={day.date === now ? 'date' : undefined}>
        <Date day={day} />
        <span class="what">
          {main.map((m) => <span class="one" key={m.id}>{hasSign(m.role) ? <RoleSign role={m.role} /> : <i />}<span>{m.recipe.title}</span></span>)}
          {!main.length && <span class="quiet">{day.meals.map((m) => m.recipe.title).join(', ') || 'empty'}</span>}
          {tasks.length > 0 && <span class="quiet">○ {tasks.map((t) => (t.time ? `${timeText(t)} ${t.title}` : t.title)).join(' · ')}</span>}
          <Values day={day} />
        </span>
      </Link>
    </li>
  );
}

/** The days that are over are one line, until it is opened. */
export function WeekList({ week }: { week: WeekView }) {
  const now = today();
  const over = week.days.filter((d) => d.date < now);
  const folds = over.length > 0 && over.length < week.days.length;
  const { met, of } = onTarget(over);
  const daily = everyDay(week.days.map((d) => d.meals.filter(isDish).map((m) => m.recipe.title)));
  return (
    <>
      <div class="rows week">
        {folds && (
          <details>
            <summary><span><b>{weekday(over[0]!.date)}{over.length > 1 && ` to ${weekday(over.at(-1)!.date)}`}</b>{of > 0 && <span class="quiet"> · {met} of {of} on target</span>}</span></summary>
            <ul>{over.map((d) => <Day key={d.date} day={d} />)}</ul>
          </details>
        )}
        <ul>{(folds ? week.days.filter((d) => d.date >= now) : week.days).map((d) => <Day key={d.date} day={d} />)}</ul>
      </div>
      {daily.length > 0 && <p class="quiet daily">Every day: {daily.join(', ')}</p>}
    </>
  );
}

function Cell({ meal, day, add, more = 0 }: { meal?: MealView; day: DayView; add: string; more?: number }) {
  return (
    <td>{meal ? <Link to={`/meal/${meal.id}`}>{meal.recipe.title}{more > 0 && <small class="quiet"> +{more}</small>}</Link>
      : day.date >= today() && <Link to={`/day/${day.date}/new`} aria-label={`Add ${add}`}><span class="quiet">+</span></Link>}</td>
  );
}
export function WeekTable({ week }: { week: WeekView }) {
  const now = today();
  return (
    <table class="rows week-table">
      <thead><tr><td />{['Breakfast', 'Lunch', 'Dinner'].map((r) => <th scope="col" key={r}><span><RoleSign role={r} silent />{r}</span></th>)}<td /></tr></thead>
      <tbody>
        {week.days.map((d) => {
          const { breakfast, lunch, dinner, more } = columns(d.meals);
          return (
            <tr key={d.date} class={d.date === now ? 'today' : d.date < now ? 'over' : ''}>
              <th scope="row"><Link to={`/day/${d.date}`}><Date day={d} /></Link></th>
              <Cell meal={breakfast} day={d} add="breakfast" /><Cell meal={lunch} day={d} add="lunch" more={more} /><Cell meal={dinner} day={d} add="dinner" />
              <td><Link to={`/day/${d.date}`}><Values day={d} /></Link></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

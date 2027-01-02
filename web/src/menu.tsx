// The menu at the bottom. The bowl opens today, Claude has its place next to it. Artwork of the bowl: graphics/.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { WeekView } from '../../server/plan.ts';
import { fullness } from '../../shared/drawing.ts';
import { dayMacros, today } from '../../shared/plan.ts';
import { takenByKind } from '../../shared/supplements.ts';
import { Bowl } from './bowl.tsx';
import { useShared } from './data.ts';
import { Link, weekPath } from './nav.tsx';
import { useSuggestions } from './suggestions.tsx';
import { withWaiting } from './waiting.ts';

const Icon = ({ children }: { children: ComponentChildren }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>
);
const CALENDAR = <Icon><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 2.8v4M16 2.8v4M8.500 15l2.300 2.200 4.400-4.400" /></Icon>;
const JAR = <Icon><path d="M7 3.500h10v3.200H7zM7.500 6.700C5.800 7.900 5 9 5 11v7.500a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V11c0-2-.8-3.100-2.500-4.300M5 12.500h14M5 17h14" /></Icon>;
const BOOK = <Icon><path d="M12 6.500C10 4.800 7 4.300 3.500 4.500v14c3.500-.2 6.500.3 8.500 2 2-1.700 5-2.200 8.500-2v-14C17 4.300 14 4.800 12 6.500zM12 6.500v14" /></Icon>;
const DOTS = <Icon><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3.4" /></Icon>;

const PLAN = ['plan', 'day', 'log', 'meal', 'task', 'targets', 'suggestions'];
const PANTRY = ['stock', 'food', 'shopping', 'prep'];

/** `claude`: its button. Without one, when Claude is off, recipes take the place. */
export function Menu({ path, claude }: { path: string; claude?: ComponentChildren }) {
  // The app can stay open over night.
  const [date, setDate] = useState(today());
  useEffect(() => {
    const look = () => setDate(today());
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  const data = useShared<WeekView>(weekPath(date));
  const day = data && withWaiting(data).days.find((d) => d.date === date);
  const level = day && fullness(dayMacros(day.meals.filter((m) => m.eaten?.status === 'eaten').map((m) => m.macros)), day.target);
  const leaves = takenByKind(day?.take ?? []);
  const toTake = [...new Set((day?.take ?? []).filter((d) => d.at && !d.intake).map((d) => (d.medicine ? 'medicines' : 'supplements')))];
  // The first level is just there. Only what is eaten from then on moves it.
  const before = useRef<number | null>(null);
  useEffect(() => { before.current = level ?? null; }, [level]);
  const moves = before.current !== null;
  const section = path.split('/')[1]!;
  const waiting = useSuggestions()?.length ?? 0;
  // A meal or task of today belongs to Today.
  const mine = section === 'meal' || section === 'task' ? [...(day?.meals ?? []), ...(day?.tasks ?? [])].some((x) => x.id === decodeURIComponent(path.split('/')[2] ?? '')) : `${path}/`.startsWith(`/day/${date}/`);
  const here = mine ? 'today' : PLAN.includes(section) ? 'plan' : PANTRY.includes(section) ? 'pantry' : !claude && ['recipes', 'r'].includes(section) ? 'recipes' : 'more';
  const current = (name: string) => (here === name ? 'page' as const : undefined);
  return (
    <nav>
      <Link to="/plan" aria-current={current('plan')}>{CALENDAR}Plan{waiting > 0 && section !== 'plan' && section !== 'suggestions' && <span class="dot" role="img" aria-label={`, ${waiting} suggested`}>{waiting}</span>}</Link>
      <Link to="/stock" aria-current={current('pantry')}>{JAR}Pantry</Link>
      <Link class="today" to={`/day/${date}`} aria-label={toTake.length ? `Today, ${toTake.join(' and ')} still to take` : undefined} aria-current={current('today')}>{/* Full like its picture as long as nothing is known. */}<Bowl level={level ?? 1} moves={moves} leaves={leaves} />Today</Link>
      {claude ?? <Link to="/recipes" aria-current={current('recipes')}>{BOOK}Recipes</Link>}
      <Link to="/more" aria-current={current('more')}>{DOTS}More</Link>
    </nav>
  );
}

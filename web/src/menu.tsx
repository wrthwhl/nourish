// The menu at the bottom. The bowl opens today. Artwork of the bowl: graphics/.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { today } from '../../shared/plan.ts';
import { Link } from './nav.tsx';

const Icon = ({ children }: { children: ComponentChildren }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{children}</svg>
);
const CALENDAR = <Icon><rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 2.8v4M16 2.8v4M8.500 15l2.300 2.200 4.400-4.400" /></Icon>;
const JAR = <Icon><path d="M7 3.500h10v3.200H7zM7.500 6.700C5.800 7.900 5 9 5 11v7.500a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V11c0-2-.8-3.100-2.500-4.300M5 12.500h14M5 17h14" /></Icon>;
const BOOK = <Icon><path d="M12 6.500C10 4.800 7 4.300 3.500 4.500v14c3.500-.2 6.500.3 8.500 2 2-1.700 5-2.200 8.500-2v-14C17 4.300 14 4.800 12 6.500zM12 6.500v14" /></Icon>;
const CARROT = <Icon><path d="M14.800 9.200c1.700 1.700 1.500 3.300-.2 4.700L4 20.500l6.200-10.800c1.300-1.900 3-2.100 4.600-.5zM15 9c0-3 1-5 3-6M15 9c3 0 5-1 6-3M10 12.500l1.800 1.800" /></Icon>;

const PLAN = ['plan', 'day', 'log', 'meal', 'task', 'targets', 'reminders', 'claude', 'speech-test', 'supplements', 'supplement'];
const PANTRY = ['stock', 'food', 'shopping', 'prep'];

export function Menu({ path }: { path: string }) {
  // The app can stay open over night.
  const [date, setDate] = useState(today());
  useEffect(() => {
    const look = () => setDate(today());
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  const section = path.split('/')[1]!;
  const here = path === `/day/${date}` ? 'today' : PLAN.includes(section) ? 'plan' : PANTRY.includes(section) ? 'pantry' : section === 'ingredients' ? 'ingredients' : 'recipes';
  const current = (name: string) => (here === name ? 'page' as const : undefined);
  return (
    <nav>
      <Link to="/plan" aria-current={current('plan')}>{CALENDAR}Plan</Link>
      <Link to="/stock" aria-current={current('pantry')}>{JAR}Pantry</Link>
      <Link class="today" to={`/day/${date}`} aria-current={current('today')}><img src="/bowl.svg" alt="" width="62" height="62" />Today</Link>
      <Link to="/recipes" aria-current={current('recipes')}>{BOOK}Recipes</Link>
      <Link to="/ingredients" aria-current={current('ingredients')}>{CARROT}Ingredients</Link>
    </nav>
  );
}

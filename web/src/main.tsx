import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/manrope';
import { render } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { today } from '../../shared/plan.ts';
import { load, logInAgain, useLoginExpired } from './data.ts';
import { IngredientList, IngredientPage } from './ingredients.tsx';
import { Menu } from './menu.tsx';
import { dataFor, usePath } from './nav.tsx';
import { NewMeal } from './plan.tsx';
import { Days, Weeks } from './days.tsx';
import { AtePage } from './ate.tsx';
import { LookBack } from './log.tsx';
import { MealPage } from './meal.tsx';
import { MorePage } from './more.tsx';
import { DatesPage } from './dates.tsx';
import { FoodPage, NewFood, StockPage } from './stock.tsx';
import { ShoppingPage } from './shopping.tsx';
import { OfflineBar, Safe, startOffline } from './offline.tsx';
import { ClaudePage } from './ask.tsx';
import { RemindersPage } from './reminders.tsx';
import { SupplementPage, SupplementsPage } from './supplements.tsx';
import { TaskForm, TaskPage } from './task.tsx';
import { SuggestionsPage } from './suggestions.tsx';
import { TargetsPage } from './targets.tsx';
import { RecipeList } from './recipes.tsx';
import { RecipePage } from './recipe.tsx';
import { PrepCook, PrepPage } from './prep.tsx';
import { WeighPage } from './weigh.tsx';
import './style.css';
import { Talk, talkAtStart } from './talk.tsx';
import { Timers } from './timers.tsx';
import { Undo } from './undo.tsx';

function App() {
  const path = usePath();
  const [, section, id] = path.split('/');
  const cooking = ['r', 'meal', 'prep'].includes(section!) && path.endsWith('/cook');
  const inIngredients = section === 'ingredients';
  // Timers and Undo make the bar at the bottom taller. The page then gets longer, so that its end is never under it.
  const dock = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const size = new ResizeObserver(() => document.documentElement.style.setProperty('--dock', `${dock.current!.offsetHeight}px`));
    size.observe(dock.current!);
    return () => size.disconnect();
  }, []);
  return (
    <>
      <main>
        <OfflineBar />
        <Safe path={path}>{section === 'r' && id ? <RecipePage key={id} id={id} cooking={cooking} />
          : inIngredients && id ? <IngredientPage key={id} id={id} />
          : inIngredients ? <IngredientList />
          : section === 'plan' ? <Weeks date={id} />
          : section === 'suggestions' ? <SuggestionsPage key={path} id={id} />
          : section === 'day' && id && path.endsWith('/new') ? <NewMeal key={id} date={id} />
          : section === 'day' && id && path.endsWith('/ate') ? <AtePage key={path} date={id} />
          : section === 'day' && id && path.endsWith('/task') ? <TaskForm key={path} date={id} />
          : section === 'task' && id ? <TaskPage key={id} id={id} />
          : section === 'day' && id ? <Days date={id} />
          : section === 'meal' && id ? <MealPage key={id} id={id} cooking={cooking} />
          : section === 'stock' && id === 'new' ? <NewFood />
          : section === 'stock' && id === 'cooked' ? <WeighPage key={path} id={path.split('/')[3]} />
          : section === 'stock' && id === 'dates' ? <DatesPage />
          : section === 'stock' ? <StockPage />
          : section === 'prep' && cooking ? <PrepCook />
          : section === 'prep' ? <PrepPage key={path} task={path.split('/')[3]} />
          : section === 'food' && id ? <FoodPage key={path} id={path.slice('/food/'.length)} />
          : section === 'shopping' ? <ShoppingPage key={path} list={id} />
          : section === 'log' ? <LookBack date={id} />
          : section === 'targets' ? <TargetsPage />
          : section === 'supplements' ? <SupplementsPage />
          : section === 'supplement' && id ? <SupplementPage key={id} id={id} />
          : section === 'reminders' ? <RemindersPage />
          : section === 'claude' ? <ClaudePage />
          : section === 'more' ? <MorePage />
          : <RecipeList />}</Safe>
      </main>
      <div class="dock" ref={dock}>
        {useLoginExpired() && (
          <div class="login" role="alert">Your login has expired. <button class="primary" onClick={logInAgain}>Log in again</button></div>
        )}
        <Undo />
        <Timers />
        <Talk path={path} menu={cooking ? undefined : (claude) => <Menu path={path} claude={claude} />} />
        <div id="dock-slot" />
      </div>
    </>
  );
}

// Only there to reach the login, see logInAgain.
if (location.search === '?login') history.replaceState(history.state, '', location.pathname);
// From the shortcuts on the app icon, see manifest.webmanifest.
const shortcut = new URLSearchParams(location.search).get('go');
if (shortcut) {
  history.replaceState(history.state, '', { ate: `/day/${today()}/ate`, shopping: '/shopping', pantry: '/stock' }[shortcut] ?? '/');
  if (shortcut === 'claude') talkAtStart();
}
// The app opens on today. The opening screen stays until there is something to show.
if (location.pathname === '/') history.replaceState(history.state, '', `/day/${today()}`);
startOffline();
await Promise.race([load(dataFor(location.pathname)).catch(() => {}), new Promise((ok) => setTimeout(ok, 4000))]);
const root = document.getElementById('app')!;
root.textContent = '';
render(<App />, root);

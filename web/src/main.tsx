import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/manrope';
import { render } from 'preact';
import { logInAgain, useLoginExpired } from './data.ts';
import { IngredientList, IngredientPage } from './ingredients.tsx';
import { Link, usePath } from './nav.tsx';
import { DayPage, NewMeal, PlanPage } from './plan.tsx';
import { MealPage } from './meal.tsx';
import { FoodPage, NewFood, StockPage } from './stock.tsx';
import { ShoppingPage } from './shopping.tsx';
import { RemindersPage } from './reminders.tsx';
import { SupplementPage, SupplementsPage } from './supplements.tsx';
import { TaskForm, TaskPage } from './task.tsx';
import { TargetsPage } from './targets.tsx';
import { RecipeList } from './recipes.tsx';
import { RecipePage } from './recipe.tsx';
import { Brand } from './brand.tsx';
import { PrepCook, PrepPage } from './prep.tsx';
import { WeighPage } from './weigh.tsx';
import './style.css';
import { Timers } from './timers.tsx';

function App() {
  const path = usePath();
  const [, section, id] = path.split('/');
  const cooking = ['r', 'meal', 'prep'].includes(section!) && path.endsWith('/cook');
  const inPlan = ['plan', 'day', 'meal', 'task', 'targets', 'reminders', 'supplements', 'supplement'].includes(section!);
  const inStock = ['stock', 'food', 'shopping', 'prep'].includes(section!);
  const inIngredients = section === 'ingredients';
  const mainPage = ['', 'plan', 'stock', 'shopping'].includes(section!) && !path.endsWith('/new') && !path.startsWith('/stock/') || path === '/ingredients';
  return (
    <>
      <main>
        {mainPage && <Brand />}
        {section === 'r' && id ? <RecipePage key={id} id={id} cooking={cooking} />
          : inIngredients && id ? <IngredientPage key={id} id={id} />
          : inIngredients ? <IngredientList />
          : section === 'plan' ? <PlanPage key={id} date={id} />
          : section === 'day' && id && path.endsWith('/new') ? <NewMeal key={id} date={id} />
          : section === 'day' && id && path.endsWith('/task') ? <TaskForm key={path} date={id} />
          : section === 'task' && id ? <TaskPage key={id} id={id} />
          : section === 'day' && id ? <DayPage key={id} date={id} />
          : section === 'meal' && id ? <MealPage key={id} id={id} cooking={cooking} />
          : section === 'stock' && id === 'new' ? <NewFood />
          : section === 'stock' && id === 'cooked' ? <WeighPage key={path} id={path.split('/')[3]} />
          : section === 'stock' ? <StockPage />
          : section === 'prep' && cooking ? <PrepCook />
          : section === 'prep' ? <PrepPage key={path} task={path.split('/')[3]} />
          : section === 'food' && id ? <FoodPage key={path} id={path.slice('/food/'.length)} />
          : section === 'shopping' ? <ShoppingPage />
          : section === 'targets' ? <TargetsPage />
          : section === 'supplements' ? <SupplementsPage />
          : section === 'supplement' && id ? <SupplementPage key={id} id={id} />
          : section === 'reminders' ? <RemindersPage />
          : <RecipeList />}
      </main>
      <div class="dock">
        {useLoginExpired() && (
          <div class="login" role="alert">Your login has expired. <button class="primary" onClick={logInAgain}>Log in again</button></div>
        )}
        <Timers />
        {!cooking && (
          <nav>
            <Link to="/plan" aria-current={inPlan ? 'page' : undefined}>Plan</Link>
            <Link to="/stock" aria-current={inStock ? 'page' : undefined}>Stock</Link>
            <Link to="/" aria-current={inIngredients || inPlan || inStock ? undefined : 'page'}>Recipes</Link>
            <Link to="/ingredients" aria-current={inIngredients ? 'page' : undefined}>Ingredients</Link>
          </nav>
        )}
        <div id="dock-slot" />
      </div>
    </>
  );
}

render(<App />, document.getElementById('app')!);

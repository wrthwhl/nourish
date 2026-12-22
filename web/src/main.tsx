import '@fontsource-variable/bricolage-grotesque';
import '@fontsource-variable/manrope';
import { render } from 'preact';
import { logInAgain, useLoginExpired } from './data.ts';
import { IngredientList, IngredientPage } from './ingredients.tsx';
import { Link, usePath } from './nav.tsx';
import { RecipeList } from './recipes.tsx';
import { RecipePage } from './recipe.tsx';
import './style.css';
import { Timers } from './timers.tsx';

function App() {
  const path = usePath();
  const [, section, id] = path.split('/');
  const cooking = section === 'r' && path.endsWith('/cook');
  const inIngredients = section === 'ingredients';
  return (
    <>
      <main>
        {section === 'r' && id ? <RecipePage key={id} id={id} cooking={cooking} />
          : inIngredients && id ? <IngredientPage key={id} id={id} />
          : inIngredients ? <IngredientList />
          : <RecipeList />}
      </main>
      <div class="dock">
        {useLoginExpired() && (
          <div class="login" role="alert">Your login has expired. <button class="primary" onClick={logInAgain}>Log in again</button></div>
        )}
        <Timers />
        {!cooking && (
          <nav>
            <Link to="/" aria-current={inIngredients ? undefined : 'page'}>Recipes</Link>
            <Link to="/ingredients" aria-current={inIngredients ? 'page' : undefined}>Ingredients</Link>
          </nav>
        )}
        <div id="dock-slot" />
      </div>
    </>
  );
}

render(<App />, document.getElementById('app')!);

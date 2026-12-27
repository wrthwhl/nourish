import { Title } from './top.tsx';
import { useState } from 'preact/hooks';
import type { RecipeSummary } from '../../server/db.ts';
import { useData } from './data.ts';
import { Link } from './nav.tsx';
import { Back } from './plan.tsx';

export function RecipeList() {
  const { data, error } = useData<RecipeSummary[]>('recipes');
  const [search, setSearch] = useState('');
  const found = data?.filter((r) => r.title.toLowerCase().includes(search.trim().toLowerCase()));
  const dishes = found?.filter((r) => !r.is_component) ?? [];
  const components = found?.filter((r) => r.is_component) ?? [];
  return (
    <>
      <Back to="/more" />
      <Title>Recipes</Title>
      <input class="search" type="search" placeholder="Search recipes" aria-label="Search recipes" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
      {error && <p class="message bad">{error}</p>}
      {data?.length === 0 && <p class="message">No recipes yet. You can save one in a chat with Claude.</p>}
      {!!data?.length && !found?.length && <p class="message">Nothing found.</p>}
      <Rows list={dishes} />
      {components.length > 0 && <h2>Components</h2>}
      <Rows list={components} />
    </>
  );
}

function Rows({ list }: { list: RecipeSummary[] }) {
  if (!list.length) return null;
  return (
    <ul class="rows">
      {list.map((r) => (
        <li key={r.id}>
          <Link to={`/r/${r.id}`}><span class="glide" style={{ viewTransitionName: `title-${r.id}` }}>{r.title}</span></Link>
        </li>
      ))}
    </ul>
  );
}

import type { Store } from '../server/db.ts';

/** Made-up values, easy to check by hand. */
export function seed(store: Store) {
  store.saveIngredient({ id: 'lentils', name: 'Beluga lentils', kcal: 300, protein_g: 25, fat_g: 1, carbs_g: 40, fibre_g: 20, sodium_mg: 10, values_state: 'dry' }, null);
  store.saveIngredient({ id: 'egg', name: 'Egg', kcal: 150, protein_g: 12, fat_g: 10, carbs_g: 0, fibre_g: null, sodium_mg: 140, g_per_pc: 50 }, null);
  store.saveIngredient({ id: 'pepper', name: 'Black pepper' }, null);
  store.saveRecipe({
    id: 'cooked-lentils', title: 'Cooked lentils', base_servings: 3,
    component: { basis: 'dry', main_item: 'l', fridge_days: 4, freezer: true, thaw: 'overnight in the fridge', reheat: 'pan, splash of water' },
    items: [{ key: 'l', ingredient_id: 'lentils', amount: 180, unit: 'g', state: 'dry' }],
    steps: [
      { title: 'Simmer', text: 'Simmer {l} until tender.', phase: 'batch', timer_s: 1200 },
      { title: 'Box', text: 'Cool and box.', phase: 'store' },
    ],
  }, null);
  store.saveRecipe({
    id: 'egg-lentils', title: 'Eggs on lentils',
    items: [
      { key: 'e', group: 'Pan', ingredient_id: 'egg', amount: 2, unit: 'pc' },
      { key: 'l', group: 'Plate', component_id: 'cooked-lentils', amount: 60, unit: 'g', state: 'dry' },
    ],
    steps: [
      { title: 'Lentils', text: 'Reheat {l}.', phase: 'reheat', components: ['cooked-lentils'], timer_s: 180 },
      { title: 'Eggs', text: 'Fry {e}.', phase: 'cook_now', timer_s: 5 },
      { title: 'Plate', text: 'Put {e#} of egg on the lentils.', phase: 'finish' },
    ],
  }, null);
}

import { Watched } from '../../server/tables.ts';
import { CloudSql } from '../../server/worker.ts';

/** The test object's storage, set before the tests run. */
export const current: { storage?: DurableObjectStorage } = {};

export const emptySql = () => {
  for (const t of ['intakes', 'supplements', 'reminder_settings', 'task_cooks', 'tasks', 'meal_times', 'reminders', 'timers', 'push_key', 'phones', 'shopping', 'boxes', 'best_before', 'date_guesses', 'stock', 'batch_items', 'batches', 'food_log', 'meals_eaten', 'notices', 'notice_state', 'talk_turns', 'talks', 'ask_costs', 'ask_settings', 'app_fixes', 'declined_why', 'plan_changes', 'meal_steps', 'meal_cooks', 'meal_items', 'meal_changes', 'meals', 'day_okays', 'plan_days', 'planning_rules', 'day_targets', 'step_work', 'step_components', 'steps', 'item_ranges', 'recipe_items', 'dishes', 'components', 'recipes', 'shop_sections', 'undated_foods', 'sliced_foods', 'receipt_names', 'ingredients']) current.storage!.sql.exec(`DROP TABLE IF EXISTS ${t}`);
  return new Watched(new CloudSql(current.storage!));
};

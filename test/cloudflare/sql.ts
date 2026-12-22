import { CloudSql } from '../../server/worker.ts';

/** The test object's storage, set before the tests run. */
export const current: { storage?: DurableObjectStorage } = {};

export const emptySql = () => {
  for (const t of ['step_components', 'steps', 'recipe_items', 'components', 'recipes', 'ingredients']) current.storage!.sql.exec(`DROP TABLE IF EXISTS ${t}`);
  return new CloudSql(current.storage!);
};

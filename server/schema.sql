-- Every record has a text id, created_at, updated_at and deleted_at (marked as deleted, not erased).
CREATE TABLE IF NOT EXISTS ingredients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kcal REAL, protein_g REAL, fat_g REAL, carbs_g REAL, fibre_g REAL, sodium_mg REAL, -- per 100 g, NULL = unknown
  values_state TEXT NOT NULL CHECK (values_state IN ('dry', 'raw', 'as_sold')),
  source TEXT NOT NULL,
  verified_on TEXT,
  loss_notes TEXT NOT NULL,
  g_per_pc REAL,
  g_per_tsp REAL,
  opened_days INTEGER,
  migros_id TEXT,
  pack_g REAL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS recipes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  concept TEXT NOT NULL,
  notes TEXT NOT NULL,
  base_servings REAL NOT NULL CHECK (base_servings > 0),
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- A component is a recipe that makes storable food, so it shares the recipe's id.
CREATE TABLE IF NOT EXISTS components (
  id TEXT PRIMARY KEY REFERENCES recipes(id),
  basis TEXT NOT NULL CHECK (basis IN ('dry', 'raw')),
  main_item TEXT NOT NULL, -- key of a recipe item
  fridge_days INTEGER,
  freezer INTEGER NOT NULL,
  thaw TEXT NOT NULL,
  reheat TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS recipe_items (
  id TEXT PRIMARY KEY, -- recipe id / key
  recipe_id TEXT NOT NULL REFERENCES recipes(id),
  position INTEGER NOT NULL,
  key TEXT NOT NULL,
  "group" TEXT NOT NULL,
  ingredient_id TEXT REFERENCES ingredients(id),
  component_id TEXT REFERENCES components(id),
  amount REAL NOT NULL, -- for the recipe's base servings
  unit TEXT NOT NULL,
  state TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  CHECK ((ingredient_id IS NULL) <> (component_id IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS recipe_items_recipe ON recipe_items(recipe_id);

CREATE TABLE IF NOT EXISTS steps (
  id TEXT PRIMARY KEY, -- recipe id / position
  recipe_id TEXT NOT NULL REFERENCES recipes(id),
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  text TEXT NOT NULL,
  phase TEXT NOT NULL,
  timer_s INTEGER,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS steps_recipe ON steps(recipe_id);

CREATE TABLE IF NOT EXISTS step_components (
  id TEXT PRIMARY KEY, -- step id / component id
  step_id TEXT NOT NULL REFERENCES steps(id),
  component_id TEXT NOT NULL REFERENCES components(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

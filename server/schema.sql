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

-- Where a food is in the shop. Without a row it is not known yet.
CREATE TABLE IF NOT EXISTS shop_sections (
  id TEXT PRIMARY KEY REFERENCES ingredients(id),
  section TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Food that needs no date, such as salt. Without a row the app asks for the date of each pack.
CREATE TABLE IF NOT EXISTS undated_foods (
  id TEXT PRIMARY KEY REFERENCES ingredients(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Food in slices, such as bread, planned in whole ones. g_per_pc of the ingredient is the weight of a slice.
CREATE TABLE IF NOT EXISTS sliced_foods (
  id TEXT PRIMARY KEY REFERENCES ingredients(id),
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

-- Components that are mixed dishes, such as chili: measured in portions. Without a row it is dry or raw weight.
CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY REFERENCES components(id),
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

-- How far the amount of a food may change to fit a day to its targets, in percent. Without a row the app has a limit of its own.
CREATE TABLE IF NOT EXISTS item_ranges (
  id TEXT PRIMARY KEY, -- recipe id / key
  recipe_id TEXT NOT NULL REFERENCES recipes(id),
  least INTEGER NOT NULL, most INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS item_ranges_recipe ON item_ranges(recipe_id);

-- What kind of work a step is, so the app can put steps in order. Either all steps of a recipe have it or none.
CREATE TABLE IF NOT EXISTS step_work (
  id TEXT PRIMARY KEY, -- step id
  recipe_id TEXT NOT NULL REFERENCES recipes(id),
  key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('hands', 'stay', 'free', 'away')),
  min REAL, -- only for hands, the others have the timer of the step
  estimate INTEGER NOT NULL,
  after TEXT NOT NULL, -- JSON list of keys
  place TEXT NOT NULL,
  hint TEXT NOT NULL,
  cues TEXT NOT NULL, -- JSON list
  evening INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS step_work_recipe ON step_work(recipe_id);

-- ---------- weekly plan ----------

-- Targets hold from a date on, until a newer row for the same kind of day. So past days keep theirs.
CREATE TABLE IF NOT EXISTS day_targets (
  id TEXT PRIMARY KEY, -- day type / from date
  day_type TEXT NOT NULL CHECK (day_type IN ('gym', 'rest')),
  from_date TEXT NOT NULL,
  kcal_min REAL, kcal_max REAL, protein_min REAL, protein_max REAL, fat_min REAL, fat_max REAL, carbs_min REAL, carbs_max REAL, -- NULL = no limit
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- One row, "rules": what to keep in mind when planning, in Marco's words.
CREATE TABLE IF NOT EXISTS planning_rules (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS plan_days (
  id TEXT PRIMARY KEY, -- the date
  type TEXT CHECK (type IN ('gym', 'rest')),
  note TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Why Marco said no to a suggestion: not on that day, or not this dish. Claude is told.
CREATE TABLE IF NOT EXISTS declined_why (
  id TEXT PRIMARY KEY REFERENCES plan_changes(id),
  why TEXT NOT NULL CHECK (why IN ('day', 'dish')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- "OK as is": how far off its targets a day was when Marco said that it is fine. Nobody asks again unless it gets further off.
CREATE TABLE IF NOT EXISTS day_okays (
  id TEXT PRIMARY KEY REFERENCES plan_days(id),
  gaps TEXT NOT NULL, -- JSON: {"kcal": 114}, over as plus and under as minus
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS meals (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  position INTEGER NOT NULL,
  role TEXT NOT NULL,
  title TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id),
  servings REAL NOT NULL CHECK (servings > 0),
  estimate TEXT, -- JSON with macros for the whole meal, for meals that cannot be calculated
  note TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS meals_date ON meals(date);

-- Where a meal differs from its recipe: another amount, or 0 for left out.
CREATE TABLE IF NOT EXISTS meal_changes (
  id TEXT PRIMARY KEY, -- meal id / key
  meal_id TEXT NOT NULL REFERENCES meals(id),
  key TEXT NOT NULL, -- key of a recipe item
  amount REAL NOT NULL, -- for the whole meal, in the unit of the recipe item
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS meal_changes_meal ON meal_changes(meal_id);

-- What is eaten on top of the recipe, or instead of one.
CREATE TABLE IF NOT EXISTS meal_items (
  id TEXT PRIMARY KEY, -- meal id / key
  meal_id TEXT NOT NULL REFERENCES meals(id),
  position INTEGER NOT NULL,
  key TEXT NOT NULL,
  ingredient_id TEXT REFERENCES ingredients(id),
  component_id TEXT REFERENCES components(id),
  amount REAL NOT NULL, -- for the whole meal
  unit TEXT NOT NULL,
  state TEXT NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  CHECK ((ingredient_id IS NULL) <> (component_id IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS meal_items_meal ON meal_items(meal_id);

-- What is cooked together with a meal and put away for later ones. How much is worked out from those meals.
CREATE TABLE IF NOT EXISTS meal_cooks (
  id TEXT PRIMARY KEY, -- meal id / component id
  meal_id TEXT NOT NULL REFERENCES meals(id),
  position INTEGER NOT NULL,
  component_id TEXT NOT NULL REFERENCES components(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS meal_cooks_meal ON meal_cooks(meal_id);

-- Steps of a meal that differ from its recipe. Without a row those of the recipe count.
CREATE TABLE IF NOT EXISTS meal_steps (
  id TEXT PRIMARY KEY REFERENCES meals(id),
  steps TEXT NOT NULL, -- JSON list like the steps of a recipe
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Claude's suggestions and changes. Kept, so that every change can be undone.
CREATE TABLE IF NOT EXISTS plan_changes (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('open', 'accepted', 'declined', 'undone')),
  reason TEXT NOT NULL,
  changes TEXT NOT NULL, -- JSON: what is wanted
  applied TEXT, -- JSON: what was there before, and the versions written
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Small changes the app made by itself. Without a row a change is from Claude.
CREATE TABLE IF NOT EXISTS app_fixes (
  id TEXT PRIMARY KEY REFERENCES plan_changes(id),
  lot_id TEXT NOT NULL, -- the pack or box that was a little more or less. Each only once, so an undone fix is not made again
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- ---------- stock and shopping ----------

-- One row per pack or box: what was there when it was counted or bought. What is left is calculated.
CREATE TABLE IF NOT EXISTS stock (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT REFERENCES ingredients(id),
  component_id TEXT REFERENCES components(id),
  amount REAL, -- cooked food: the dry or raw weight it was made from
  unit TEXT NOT NULL CHECK (unit IN ('g', 'pc')),
  level TEXT CHECK (level IN ('have', 'low', 'empty')), -- instead of an amount, for oil and spices
  rough INTEGER NOT NULL,
  place TEXT NOT NULL CHECK (place IN ('fridge', 'freezer', 'cupboard')),
  use_by TEXT,
  reserve INTEGER NOT NULL, -- emergency pack, never used up by the plan
  note TEXT NOT NULL,
  counted_at TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT,
  CHECK ((ingredient_id IS NULL) <> (component_id IS NULL)),
  CHECK ((amount IS NULL) <> (level IS NULL))
) STRICT;

-- Cooked food that was weighed. The cooking factor is cooked_g / basis_g, different for every batch.
CREATE TABLE IF NOT EXISTS batches (
  id TEXT PRIMARY KEY,
  component_id TEXT NOT NULL REFERENCES components(id),
  basis_g REAL NOT NULL CHECK (basis_g > 0), -- dry or raw weight of the main ingredient that went in, for a dish the number of portions
  cooked_g REAL NOT NULL CHECK (cooked_g > 0),
  cooked_at TEXT NOT NULL,
  note TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- What went into a batch, when it was not what the recipe says. Without a row the recipe counts.
CREATE TABLE IF NOT EXISTS batch_items (
  id TEXT PRIMARY KEY REFERENCES batches(id),
  items TEXT NOT NULL, -- JSON list like food_log.foods
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Which batch a box in the stock comes from.
CREATE TABLE IF NOT EXISTS boxes (
  id TEXT PRIMARY KEY REFERENCES stock(id),
  batch_id TEXT NOT NULL REFERENCES batches(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Food whose date in the stock is a best-before date. Without a row it is a use-by date.
CREATE TABLE IF NOT EXISTS best_before (
  id TEXT PRIMARY KEY REFERENCES stock(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Stock whose date is Marco's own estimate. Without a row it stands on the pack.
CREATE TABLE IF NOT EXISTS date_guesses (
  id TEXT PRIMARY KEY REFERENCES stock(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Meals Marco has confirmed. A meal without a row is still open.
CREATE TABLE IF NOT EXISTS meals_eaten (
  id TEXT PRIMARY KEY REFERENCES meals(id),
  status TEXT NOT NULL CHECK (status IN ('eaten', 'skipped')),
  at TEXT NOT NULL,
  counted INTEGER NOT NULL DEFAULT 0, -- no longer used, always 0
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Extra items, and what was put on the Migros list. What the plan needs is calculated.
CREATE TABLE IF NOT EXISTS shopping (
  id TEXT PRIMARY KEY,
  ingredient_id TEXT REFERENCES ingredients(id),
  name TEXT NOT NULL,
  amount REAL,
  unit TEXT NOT NULL,
  note TEXT NOT NULL,
  wanted INTEGER NOT NULL,
  packs INTEGER,
  sent_at TEXT,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- ---------- reminders ----------

-- Phones that get reminders. The id is the address the browser gave for this phone.
CREATE TABLE IF NOT EXISTS phones (
  id TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- What was really eaten, kept from the moment a meal is marked as eaten. Belongs to meals_eaten and shares its version.
-- Meals eaten before Dec 23 2026 have none: they are calculated from the plan.
CREATE TABLE IF NOT EXISTS food_log (
  id TEXT PRIMARY KEY REFERENCES meals(id),
  foods TEXT NOT NULL, -- JSON list: key, ingredient_id or component_id, amount, unit, state
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Proves to the notification service that this app is sending. Made on first use, in no backup.
CREATE TABLE IF NOT EXISTS push_key (
  id TEXT PRIMARY KEY CHECK (id = 'key'),
  public TEXT NOT NULL,
  private TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- What was sent and answered. What is due comes from the plan, except for the test and "Later".
CREATE TABLE IF NOT EXISTS reminders (
  id TEXT PRIMARY KEY,
  due_at TEXT,
  sent INTEGER NOT NULL,
  sent_at TEXT,
  answer TEXT CHECK (answer IN ('done', 'later')),
  answered_at TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Timers that are running in cook mode, so they also ring when the phone is locked. Forgotten a day after they rang.
CREATE TABLE IF NOT EXISTS timers (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  url TEXT NOT NULL, -- the page it was started on
  due_at TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Things to do on a day besides meals, such as prep or shopping. Shares the order of the day with the meals.
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  position REAL NOT NULL, -- 2.5 is between the meals 2 and 3
  title TEXT NOT NULL,
  note TEXT NOT NULL,
  about TEXT NOT NULL CHECK (about IN ('prep', 'shop')),
  recipe_id TEXT REFERENCES recipes(id), -- what to cook, if the task is cooking
  time TEXT, -- Swiss time, "15:00". Without one there is no reminder
  exact INTEGER NOT NULL,
  important INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'done', 'dropped')),
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS tasks_date ON tasks(date);

-- How much a task cooks: portions of a dish, otherwise dry or raw grams. Without a row only what planned meals need is counted.
CREATE TABLE IF NOT EXISTS task_cooks (
  id TEXT PRIMARY KEY REFERENCES tasks(id),
  cook REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Only for meals whose time matters.
CREATE TABLE IF NOT EXISTS meal_times (
  id TEXT PRIMARY KEY REFERENCES meals(id),
  time TEXT NOT NULL,
  exact INTEGER NOT NULL,
  important INTEGER NOT NULL,
  start_min INTEGER, -- start cooking this many minutes before. Empty: no reminder, such as eating out
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS reminder_settings (
  id TEXT PRIMARY KEY CHECK (id = 'settings'),
  prep INTEGER NOT NULL,
  cook INTEGER NOT NULL,
  shop INTEGER NOT NULL,
  evening INTEGER NOT NULL,
  evening_at TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- ---------- Claude in the app ----------

-- What Claude noticed by itself after a change. Forgotten after 30 days, and in no backup.
CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  problems TEXT NOT NULL, -- JSON: what the app noticed
  state TEXT NOT NULL CHECK (state IN ('waiting', 'asking', 'shown', 'nothing', 'failed', 'closed', 'gone')), -- closed: read or declined. gone: solved, or replaced by a newer one
  asked_at TEXT,
  answer TEXT NOT NULL,
  change_id TEXT REFERENCES plan_changes(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS notice_state (
  id TEXT PRIMARY KEY CHECK (id = 'state'),
  active INTEGER NOT NULL,
  due_at TEXT, -- when to look for new problems
  after TEXT CHECK (after IN ('food', 'change', 'claude')), -- what it waits after
  known TEXT, -- JSON: what there was at the last look
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- Talking to Claude, on any page. A conversation goes on for a while after its last message. Forgotten after 30 days, and in no backup.
CREATE TABLE IF NOT EXISTS talks (
  id TEXT PRIMARY KEY,
  closed INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- One message and what came of it. Claude may look or save several times before it answers, each time is one round.
CREATE TABLE IF NOT EXISTS talk_turns (
  id TEXT PRIMARY KEY, -- made by the phone, so a message sent twice is one
  talk_id TEXT NOT NULL REFERENCES talks(id),
  said TEXT NOT NULL,
  spoken INTEGER NOT NULL,
  screen TEXT NOT NULL, -- JSON: the page that was open
  state TEXT NOT NULL CHECK (state IN ('waiting', 'asking', 'answered', 'failed')),
  asked_at TEXT,
  rounds INTEGER NOT NULL,
  work TEXT, -- JSON: the rounds so far, only until there is an answer
  answer TEXT,
  problem TEXT, -- why there is no answer
  changes TEXT NOT NULL, -- JSON: ids of plan_changes and what they are called
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS talk_turns_talk ON talk_turns(talk_id);

-- What Claude cost, by month such as "2026-12". While it is asked, the most it can cost counts.
CREATE TABLE IF NOT EXISTS ask_costs (
  id TEXT PRIMARY KEY,
  usd REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS ask_settings (
  id TEXT PRIMARY KEY CHECK (id = 'settings'),
  active INTEGER NOT NULL,
  limit_usd REAL NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- What a line of a receipt was, once it was confirmed. Without an ingredient: no food.
CREATE TABLE IF NOT EXISTS receipt_names (
  id TEXT PRIMARY KEY, -- the name as printed, in small letters
  ingredient_id TEXT REFERENCES ingredients(id),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- ---------- supplements and medicines ----------

CREATE TABLE IF NOT EXISTS supplements (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL, -- short, as in the notification
  product TEXT NOT NULL,
  strength TEXT NOT NULL,
  medicine INTEGER NOT NULL,
  prescribed INTEGER NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0), -- taken at once
  unit TEXT NOT NULL,
  timing TEXT NOT NULL, -- time, fat or free
  time TEXT, -- Swiss time to remind at if not ticked by then, only for timing "time"
  hint TEXT NOT NULL,
  remind INTEGER NOT NULL,
  important INTEGER NOT NULL,
  note TEXT NOT NULL,
  link TEXT NOT NULL,
  from_date TEXT NOT NULL,
  until_date TEXT, -- last day, when it was stopped
  count REAL, -- what was there when it was counted. What is left is calculated
  counted_at TEXT,
  pack REAL,
  warn_at REAL NOT NULL, -- say so when only this many doses are left
  ordered_on TEXT,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;

-- What was really taken. The amount is kept, so an older dose stays in the history.
CREATE TABLE IF NOT EXISTS intakes (
  id TEXT PRIMARY KEY, -- supplement id / date
  supplement_id TEXT NOT NULL REFERENCES supplements(id),
  date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('taken', 'skipped')),
  amount REAL NOT NULL,
  at TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS intakes_date ON intakes(date);

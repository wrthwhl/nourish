# Kitchen app: spec

v1 from the design chat, Dec 22 2026. Updated the same day with the decisions made while planning stage 1 (marked **Decided**).


## Purpose
A personal app for Marco (batch cooks, uses the phone at the stove). One place for recipes, the weekly plan, prep sessions, stored boxes and the food log. Things are linked, never copied.

## Principles
1. One source of truth. Nothing is stored twice. Today view, shopping list, macros, freezer box count and week view are calculated, never stored.
2. Record where it is measured. Cooked weight is entered at the stove during prep. It gives the cooking factor (cooked g / dry or raw g) for that batch and creates the boxes. The factor varies by batch (lentils seen at 2.05, 2.12, 2.16), so it is never a constant.
3. Fridge first. Freezer space is very small, so freezing is the exception and the app shows a freezer box count.
4. Economical boxes: one box per ingredient by default, mixed only if quality does not suffer.
5. Metric units. Plain, short wording. Mobile first (big tap targets, works one-handed with messy hands).
6. Suggest, never silently change. The app (and Claude) may propose plan changes; Marco accepts them.

## Entities
- Ingredient: name, label values per 100 g (kcal, protein, fat, carbs, fibre, sodium), source (e.g. Migros product), cooking-loss notes.
- Recipe (base): title, concept and preferences, ingredient amounts, steps. A step has a phase (batch, store, reheat, cook now, finish), an optional timer and optional component links. Acid (yuzu, lime) is added per serving and never batched. Greens, spinach, avocado and quark dollop are added at reheat or serving. Mushrooms are seared dry first.
  - **Decided:** amounts are stored for the servings the recipe is written for, and calculated for any other number.
- Component: a recipe that makes storable food. Basis (dry or raw, or portions for a mixed dish such as chili), storage (fridge days, freezer yes or no, thaw, reheat). Cooked lentils and chicken keep about 4 days in the fridge.
- Plan: week of meal slots. A slot has a day, a role (e.g. post-gym, dinner), recipes plus deviations, and parts. Each part is sourced from a box (take out, reheat) or cooked fresh (cook now), or added at serving.
- Prep session: any time, not only Sunday (e.g. a new lentil batch on Wednesday noon). It has an ordered task list across recipes, combined amounts, timers, ticks. Its output is Batches.
- Batch: component, dry or raw grams in (a dish: number of portions), cooked grams out (weighed), factor, cooked-on date, and what went in if that was not the recipe.
- Box: batch, cooked grams, place (fridge or freezer), use-by, remaining grams.
- Stock: other perishables and opened items, with amounts.
  - **Decided:** use-by dates belong to stock and boxes. An ingredient only holds the general rule ("use within 2 days of opening").
  - **Decided:** stock also has a place. Marco keeps one or two packs of raw chicken in the freezer for emergencies, and does not plan to freeze cooked lentils or chicken.
  - **Decided:** a meal only comes off the stock when Marco confirms it as eaten. Nothing is assumed at the end of a day. The app points out meals that are still open.
  - **Decided:** a count by Marco replaces the calculated number.
  - **Decided (Dec 23):** the app never asks whether a meal was before or after a count. Nobody can say that for several foods at once. It shows what should be left, food by food, and Marco corrects what does not match.
  - **Decided (Dec 23):** cooked food is weighed once, before eating from it. From then on everything about it is shown and typed in cooked grams.
  - **Decided:** oil and spices are only "have it", "running low" or "empty". Oats, lentils and similar have rough amounts.
- Log: what was eaten (from boxes or fresh), with grams.

## Screens
- Today: "what's for lunch, or what do I need to do at lunch". Each part shows its action: take out, reheat, cook now, add at serving, longest job first (e.g. frozen greens before reheating chicken). A reminder and reference, not a full cook mode.
- Prep: tick tasks, timers, weigh cooked, then boxes appear.
- Cook: step by step with big buttons, keep-screen-on, voice, scaling amounts, phase chip, "finish only" filter (everything except batch and store).
- Fridge: boxes with use-by, freezer count. **Decided:** it is the top of the Pantry page (called Stock until Dec 23), not a page of its own.
- Plan: week view, macros against targets.
- Later: shopping list, food log screens.

## Integrations
- **Claude (Decided, essential):** a connector (MCP) on the app's own API. Decided Dec 26 2026: Claude also comes into the app itself (stage 7), through its API with its own key and a monthly limit Marco sets.
  - Facts and maths stay in code: macros, stock, dates, reminders. What needs judgement goes to Claude: swaps, leftovers, whether a difference matters.
  - Claude may look at any change and make suggestions. Its own ideas never change the plan: Nourish checks them, Marco accepts or declines. Everything can be undone.
  - A round button on every page opens Claude, which knows what is open. A meal can get its own steps this way, the recipe stays.
  - **Decided (Dec 26):** one Claude for every screen that Marco can talk to (stage 8). It listens only after a tap, never by itself. What Marco clearly asks for is saved at once and can be undone. Its own ideas, changes to more than one meal, targets and planning rules are always suggestions. It also speaks up when a change creates a new problem: a day off its targets, food to use up, a meal that lacks food. Code finds the problem, Claude judges whether it matters and stays silent if not.
  - **Decided (Dec 27):** Claude writes the titles of meals, by rules given to it. No calculated ones.
  - Supplements and medicines are never sent. Without Claude, internet or credits, everything else works as before.
- **Migros:** Marco mostly shops with the Migros app. The app calculates the shopping list and Claude sends it through the Migros connector. Test with one product before building it. **Decided:** Marco ticks things off in the Migros app. The list covers what is planned. Claude adds foresight (days after the plan, closures, promotions) as suggestions.
- Macro summaries: **Decided (Dec 23):** nothing is sent to Thymer for now. Claude writes a report from Nourish when Marco asks. The old Thymer log stays as it is, for days up to and including Dec 22. An average only uses days that are over and fully answered, and is compared with the targets of the same days.
  - **Decided:** no systematic migration. An old recipe moves when Marco wants to cook it again.
- **Decided:** ingredient values live only in this app. Until now they were in Claude's memory (food-values file). Once moved, that file becomes a pointer.

## Tech
**Decided:** TypeScript, Hono, SQLite, Preact with Vite. One container and one database file. Records are small and timestamped so syncing is easy later.

**Hosting:** started on the NAS at home. Decided Dec 22 2026: move to Cloudflare's free plan, one address everywhere, data stored in the EU. Marco logs in with a passkey, Claude and the Mac each have their own key for the connector. Without internet the installed app shows its own copy (stage 6). That copy opens without the login, so the phone lock protects it. Other browsers keep none unless Marco turns it on there.

## Stages
Order and progress are in [roadmap.md](roadmap.md). Ask Marco before starting each next stage.

## User stories

Today
- At lunch I open the app and see what the meal is and what I need to do: take out, reheat, cook now, or add at serving. The longest job comes first, so I know to start the frozen greens before reheating chicken and lentils.
- A meal can mix reheated parts and freshly cooked ones, and the Today view shows each part with its own action.
- One tap on "Eaten" logs the whole meal. **Decided (Dec 27):** its parts have no ticks of their own. They only meant "ready", which nothing explained, and cook mode leads through the steps.

Prep
- The purpose is to cook larger batches, so I spend less time in the kitchen and have food on days when I have no time to cook. I usually eat part of what I cook right when I cook it. Preparing something today only for a later day is the exception.
- I can start a prep session at any time, not only on a set day (e.g. a new lentil batch on Wednesday noon).
- A session shows one ordered task list across several recipes, with combined amounts, timers and ticks.
- When a component is done I weigh it cooked and type the weight. The app works out the cooking factor for that batch and creates the boxes.
- Boxes default to one per ingredient, or mixed only if quality does not suffer. I keep the amounts economical.

Fridge
- I can see my boxes with use-by dates, so I know what to eat first.
- The app prefers fridge storage and shows how many boxes are in the freezer, because my freezer space is tiny.
- The app warns me when a box is near the end of its fridge days, about 4 for cooked lentils and chicken, so I can decide to freeze it.

Recipes and Cook
- Recipes are base recipes with my general preferences. A meal can deviate from them depending on inventory or the role of the meal, without changing the base recipe.
- In Cook mode I get big buttons, the screen stays on, I can use voice, and amounts scale with servings.
- Acid (yuzu, lime) is added per serving, never batched. Greens, spinach, avocado and the quark dollop go in at reheat or serving. Mushrooms are seared dry first.
- I can filter Cook mode to the steps I need at mealtime and hide batch and store steps.

Plan
- I can see the week with its meals and my macros against targets.
- The app can propose plan changes, but only I accept them. It never changes my plan on its own.
- A count or fact I give (eggs left, peppers used) is information. It does not change my plan or shopping list unless I say so.

Food log and macros
- What I eat is logged from boxes or fresh cooking, with grams.
- Macros are calculated from the plan and the log. I can look back at past weeks, and Claude writes a report when I ask.
- Anything I eat outside the plan is logged on the phone or by telling Claude, both in one step. **Decided (Dec 23):** Nourish is the only food log.

Shopping
- The app builds my shopping list from the plan minus what I have in stock.
- In the shop I see one line per food, in the order of the shop. What I tick moves to the bottom.

General
- Every piece of information lives in one place only.
- It works on my phone with big tap targets and short text. It also works without internet. **Decided (Dec 23):** reading, ticking meals and logging food. Other changes need internet. Ticks and food wait on the phone and are sent when the app is open and has internet. A teaspoon is a level one, 5 ml.

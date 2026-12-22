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
- Component: a recipe that makes storable food. Basis (dry or raw), storage (fridge days, freezer yes or no, thaw, reheat). Cooked lentils and chicken keep about 4 days in the fridge.
- Plan: week of meal slots. A slot has a day, a role (e.g. post-gym, dinner), recipes plus deviations, and parts. Each part is sourced from a box (take out, reheat) or cooked fresh (cook now), or added at serving.
- Prep session: any time, not only Sunday (e.g. a new lentil batch on Wednesday noon). It has an ordered task list across recipes, combined amounts, timers, ticks. Its output is Batches.
- Batch: component, dry or raw grams in, cooked grams out (weighed), factor, cooked-on date.
- Box: batch, cooked grams, place (fridge or freezer), use-by, remaining grams.
- Stock: other perishables and opened items, with amounts.
  - **Decided:** use-by dates belong to stock and boxes. An ingredient only holds the general rule ("use within 2 days of opening").
- Log: what was eaten (from boxes or fresh), with grams.

## Screens
- Today: "what's for lunch, or what do I need to do at lunch". Each part shows its action: take out, reheat, cook now, add at serving, longest job first (e.g. frozen greens before reheating chicken). A reminder and reference, not a full cook mode.
- Prep: tick tasks, timers, weigh cooked, then boxes appear.
- Cook: step by step with big buttons, keep-screen-on, voice, scaling amounts, phase chip, "finish only" filter (everything except batch and store).
- Fridge: boxes with use-by, freezer count.
- Plan: week view, macros against targets.
- Later: shopping list, food log screens.

## Integrations
- **Claude (Decided, essential):** a connector (MCP) on the app's own API. An "Ask Claude" box inside the app would need a separate API key and may come later.
- **Migros:** Marco mostly shops with the Migros app. The app calculates the shopping list and Claude sends it through the Migros connector. Test with one product before building it.
- Macro summaries must be publishable as text, e.g. into Thymer (daily or weekly). The app stays the source. Keep a "last published" marker and retry later (Thymer is reachable only while Marco's Mac is on).
  - **Decided:** no systematic migration. An old recipe moves when Marco wants to cook it again.
- **Decided:** ingredient values live only in this app. Until now they were in Claude's memory (food-values file). Once moved, that file becomes a pointer.

## Tech
**Decided:** TypeScript, Hono, SQLite, Preact with Vite. One container and one database file. Records are small and timestamped so syncing is easy later.

**Hosting:** on the NAS at home first (Docker, behind Traefik). Soon after, reachable from outside, either from the NAS or a cloud host (open). That needs a login first, and the Claude phone app needs it too.

## Stages
**Decided** order:
1. Recipes, components, Claude connector
2. Plan
3. Shopping list, sent to Migros
4. Prep with the weigh step, then boxes and stock
5. Today view
6. Food log, then offline PWA (useful in shops and when cooking elsewhere; low priority)

Ask Marco before starting each next stage.

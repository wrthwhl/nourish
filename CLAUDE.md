# Nourish

Marco's kitchen app. What it should do and what is decided: `docs/spec.md`. What is done and what comes next: `docs/roadmap.md`.

This repository is public. What is private stays on the Mac and is ignored by git: `CLAUDE.local.md` (notes for Claude), `private/` (old drafts, food values, notes), `wrangler.live.jsonc` (settings of the real app), `.mcp.json`, `data/`.

## Rules
- Never put anything private into a commit, its message, a test or a screenshot: real meals, stock counts, supplements, places, people, addresses, paths on the Mac. Such notes go into `private/notes.md`. Before each push `scripts/check-private.ts` compares everything new with the real data (last backup, `private/`, settings) and stops it. Checking is Claude's job, never Marco's: look at every finding, replace what is real with made-up values, and only then add what is harmless to `private/allowed.txt` with the reason. Look at a new picture before adding it to `private/pictures.txt`. It cannot see numbers that are nowhere in the data, or a meaning in other words, so read the changes too.
- Build one stage at a time and ask Marco before starting the next.
- Keep `docs/roadmap.md` current: update it in the same commit as the work.
- Nothing is stored twice. Macros and views are calculated. If something cannot be counted, name it; never treat it as zero.
- The cooking factor (cooked / dry or raw weight) varies per batch. Never make it a constant.
- Data changes: show Marco first, save after his OK, never delete without asking. Use the connector or API, not SQL, so version checks apply.
- Never invent nutrition values. Leave them empty and name the source of those you add.
- The app refuses everyone when a login setting is missing. Keep it that way.
- Every page: rows, not cards. At most one yellow button, the next thing to do. Red only when something has to be done, so never for targets. Nothing is cut off, also not at 320 px with text one and a half times as large. No button that cannot work.
- Wording in the app: short, plain, metric. Phone first, big tap targets. Use the text sizes and corners named at the top of `web/src/style.css`, no others.

## Working in parallel
Several sessions may work here at the same time. So:
- A session that changes files works in its own worktree with its own short-lived branch. Only reading needs none.
- Create it from the local `main`, which is often ahead of GitHub: `git worktree add .claude/worktrees/<name> -b <name> main`, then `EnterWorktree` with that `path`. Not with `name`: that starts from GitHub's older state.
- The main folder stays on `main` and is only for merging, pushing and publishing, by one session at a time. The private files are only there, so a push or deploy from a worktree fails. Never copy them over to get around that.
- Before creating the worktree, mark the item in `docs/roadmap.md` with `(in progress: <branch>, since <date>)` and commit that to `main` in the main folder, the only edit made there directly. The mark goes when the item is ticked. If an item is already marked by another session, ask Marco, even if the mark looks old.
- When the work is done and tested: show Marco, merge into `main` after his OK, run the tests again there, then remove the worktree and its branch. Never remove one with work that is not merged, or one of another session, without asking.
- Commit only files you changed yourself, by name, never `git add -A`. If there are changes you did not make, leave them and tell Marco.
- Packages come from the main folder's `node_modules`. Only a branch that changes packages needs its own `npm install`.

## Where things are
- `shared/schema.ts`: the shape of every record. Start here for data changes, then `server/schema.sql`.
- `shared/amounts.ts`, `shared/macros.ts`: scaling, units, macros.
- `server/index.ts` starts the app on a normal computer (`server/sqlite.ts`), `server/worker.ts` on Cloudflare. `server/auth.ts` decides who gets in on Cloudflare.
- `server/db.ts` (recipes, ingredients) and `server/plan.ts` (weekly plan): all reading and writing, on top of `server/tables.ts`. `server/app.ts` (API) and `server/mcp.ts` (Claude connector) only call them.
- `shared/plan.ts`: turns a planned meal into what is eaten, adds up days, compares with targets. `at_least` in a check: something is not counted, so "under" may still be enough (`isOff`). A meal stores only what differs from its recipe.
- Every plan change goes through `Plan.change` (Marco) or `Plan.propose` (Claude, kept with the state before, so it can be undone).
- Only one suggestion is open for the same days: `Plan.propose` replaces or joins the others. A replaced one is `declined` with `deleted_at` set, `Plan.outcome` calls it `replaced`.
- What the code calls stock is "Pantry" on the screen.
- `docs/pantry.md`: the pantry rules in plain words. Keep it in step with `shared/stock.ts`.
- `shared/stock.ts`: what is left, needed and to buy. Only counts and purchases are stored. A meal comes off the stock only when Marco confirms it as eaten, never by itself. A new count replaces the calculated amount.
- Shopping list: `shared/shopping.ts` groups it by section, shortens the reasons and turns grams into whole pieces (`toBuy`, only on the screen: the record keeps what is needed), `web/src/shopping.tsx` shows it. The section belongs to the ingredient (table `shop_sections`), null means not known. Ticks are only on the phone until "Bought" is saved.
- What was bought: `BoughtForm` in `web/src/shopping.tsx` always opens with the whole list, ticked as bought. If something was ticked in the shop, only that is. Nothing is saved before "Put into the pantry".
- Shopping trips: tasks with `about` shop. `shared/trips.ts` says which one is in time, `kitchen` splits the list (`trips`, `no_trip`, `asked` in `shopping`). `trip` in a `Lack`: the day it is bought, then it is not missing. `Plan.bought` with a trip also ticks its task.
- Dates in the stock: `use_by` holds the date, `best_before` (table `best_before`) says it is only a best-before date. Then the food still counts after it. Cooked food always has a use-by date. `date_guess` (table `date_guesses`): the date is Marco's estimate, a new date clears it. `undated` on an ingredient (table `undated_foods`): its packs need none. `dates` in `Kitchen` lists the packs still without one, `web/src/dates.tsx` shows them. Right after "Bought" only those of what was just bought, then food without a meal, then whether the trip is done: one question after another (`ask` in `web/src/shopping.tsx`). `date_guess` without a date: frozen at home, not asked for.
- Small fixes: `Plan.fixSmall` with `shared/fix.ts` (table `app_fixes`), after weighing (`Plan.weighed`) after entering a date (`Plan.dated`), and for small rests (`useRests`) after shopping and when a plan by Claude is accepted, never from `Plan.change`, which restoring a backup uses too. `web/src/fixes.tsx` says what was done. `onTop` lets Claude's change be undone although a small fix came after it. `Plan.share`: a large extra, only on a tap.
- Where food without a meal fits: `shared/fits.ts` works out the swaps, `Plan.places` tries them out. It only swaps food that can be cooked ahead, taste is Claude's part.
- Food without a meal: `unplanned` in `Kitchen` (only use-by dates), shown by `web/src/unplanned.tsx` after putting food away and on Today. "Decide later" is only on the phone. `late` names meals planned after the use-by date of their food.
- Cooked food: a `batch` holds what went in and what came out, a box is a stock entry with a `batch_id`. Boxes are stored in dry or raw weight, cooked grams are calculated from their batch. Weighing goes through `Plan.weighed`.
- Mixed dishes such as chili: a component with `dish` (table `dishes`) is measured in portions (`pc`), all others in dry or raw grams. Always ask `measure` in `shared/macros.ts`, never the main item. `items` of a batch (table `batch_items`) is what really went into that pot, null means as in the recipe. An eaten food keeps the `batch_id` of such a pot, so its values stay.
- Cooked for later: `also_cook` on a meal (table `meal_cooks`) only names the component. `cookAlong` in `shared/prep.ts` works out how much from later meals, `web/src/along.tsx` shows it. `adds` is what the later part puts into the same pot, `wholeAt` turns it into the amounts of a step. Never put this only into a day note.
- Food a meal needs and no box has: `fresh` (`kitchen` in `shared/stock.ts`), `withFresh` in `shared/fresh.ts` puts its cooking steps before those of the meal, in one pot with what later meals need. Nothing is stored, but the phone keeps it in `Progress` once cooking began: after weighing there is a box, and the steps must not change under the cook.
- More in the pan than planned: `pan` in `Progress` (`isMore`, `canBox` in `shared/fresh.ts`), only on the phone. The meal keeps its amount, the rest becomes a box through `Plan.putAway`. `Plan.boxOf` finds or adds the component of that food.
- A task that cooks: `cook` (table `task_cooks`) is portions of a dish or dry or raw grams. `kitchen` takes the whole pot on the day of the task and later meals eat from it (`pots` in `shared/stock.ts`). null: only what planned meals need.
- `rest` in `Kitchen`: a few grams left on paper after the last planned meal. Only for asking (`BoxRest`, `Plan.after`), never assumed.
- Amounts of a meal are changed through `web/src/amount.tsx`, on its page and in cook mode.
- Cook mode skips a step when `nothingLeft` in `shared/amounts.ts` says every food in it is left out, and names it in the next step.
- Prep: `shared/prep.ts` suggests what to cook (`to_cook`: what `take` in `shared/stock.ts` found no box for), adds up ingredients and orders the steps. `asOne` makes one recipe of all of them, and `Cook` in `web/src/cook.tsx` shows it like a meal: no pages of its own. The session itself is kept on the phone only (`web/src/prep.tsx`), the stock changes only by weighing.
- What was eaten: `eaten` has a list `foods` (table `food_log`), written in `Plan.ate` when a meal is confirmed, and corrected through `amounts` or `foods`. Where there is one, `mealRecipe` uses it instead of the plan, so macros and stock follow. null: eaten before Dec 23 2026 or nothing to list, then the plan counts.
- Food outside the plan (`Plan.logged` for Marco, `Plan.proposeLogged` for Claude's `log_food`, screen `web/src/ate.tsx`): saved as a meal that is already eaten, in one step. `Plan.often` works out the frequent foods, they are never stored.
- Claude in the app: before adding a rule, ask whether it is a fact (code) or a judgement (Claude). `server/ask-context.ts` is all Claude gets to see, never supplements or medicines: whatever is sent, also what a tool returns, goes through `withoutSupplements`. `server/purse.ts` has the switch, the monthly limit and the costs, every request goes through `Purse.hold`. `web/src/ask.tsx` is the settings page. Load the SDK only when it is needed (`server/claude.ts`), it is larger than the rest of the app.
- Menu: `web/src/menu.tsx`. `Talk` draws it, because Claude's button is part of it; while cooking there is no menu and the button floats. What is not needed every day belongs into `web/src/more.tsx`.
- Talking to Claude: `web/src/talk.tsx` is the button and the sheet, `server/talk.ts` keeps the conversation, `server/talk-tools.ts` is what Claude can do. One round per alarm. A tool's change and its result are saved in one `tx`; the messages already sent, the tools and the instructions must stay the same within a message, or Claude refuses it. What may only be suggested is decided in the tools, never only in the instructions. Mark a round before it goes out, never ask twice by itself. A new page that shows one thing needs a case in `talkContext`.
- `server/ask.ts` tries a change to meals out with `Plan.trial`, which saves nothing (`check`, also used by the tools). `ask` in it is one question with one answer, used when the app asks by itself. `TITLES` there is how meals get their names, for Claude in the app and the connector.
- Claude speaks up: `server/notices.ts`, on top of `shared/problems.ts`, which finds problems of the next days and what is new since the last look. `Plan.onChange` tells it about changes: call it for a new way to change food. Looking is free, Claude is only asked about something new, at most `MOST` times a day. The card is `Notice` in `web/src/talk.tsx`.
- Speech: `web/src/speech.ts` listens and reads aloud, `server/speech.ts` passes the sound to Cloudflare's model and saves nothing. The `ai` binding is only in `wrangler.live.jsonc`: in `wrangler.jsonc` the tests would need a Cloudflare login. Without it the sheet only offers typing.
- Own steps of a meal: `steps` (table `meal_steps`), null means as in the recipe. They only count while they fit the foods (`stepsFit`), `own_steps` says whether they do.
- Looking back: `shared/log.ts` works out which days count, averages and what was eaten most, `Plan.log` reads at most `LOG_DAYS`, `web/src/log.tsx` loads one week after another. A day only counts when it is over and every meal is answered.
- Today: one list in the order of the day. `shared/today.ts` works out the next meal, what to do for each of its foods (`partsOf`, `wordOf`) and how much work the others are (`howOf`), `web/src/today.tsx` shows it. The next meal opens a little in its own place (`NextMore`) and has the only yellow button. What is done folds into one line (`doneText`): `placeInDay` turns a move in the list into a place in the whole day.
- Small drawings: `shared/drawing.ts` works out from the ids of its foods what stands for a dish and how full the bowl in the menu is, `web/src/drawing.tsx` and `web/src/bowl.tsx` draw it. Nothing is stored. A new food to draw needs a word and a drawing.
- Suggestions are one line (`Fold` in `web/src/plan.tsx`, `inShort` in `shared/today.ts`), opened with a tap. On Today several questions share one line, and `asksAbout` leaves out food that an open suggestion already uses.
- Keep computing time on Cloudflare short, plan with 10 ms per request: read lists with one query, never record by record. `Plan.together` does that for Claude's changes, which pages only load when their list is opened (`Plan.done`), `Store.everyRecipe` for recipes. `kept` in `server/tables.ts` holds both in memory until the next write: never change what they return, and write only through the `Watched` database that `open` makes. `node test/cloudflare/speed.ts` times all requests with real data.
- A meal ticked late counts from its usual time (`eatenAt`). `leftNow` gives both possible amounts for food counted the same day.
- Tasks and meal times are plan records like meals (kinds `task`, `meal_time`). `shared/reminders.ts` works out from them what to remind of and when; reminders are never stored, only what was sent or answered.
- Supplements and medicines are plan records too (kinds `supplement`, `intake`). `shared/supplements.ts` works out which meal they go with and what is left; only counts and ticks are stored. What Marco takes is health data: never put it into this repository.
- Timers: `web/src/timers.tsx` counts and rings while the app is open, and tells Nourish (table `timers`), which sends a notification at the right second and again every 10 seconds until it is stopped (`RINGS` in `server/reminders.ts`). `web/public/sw.js` leaves it out when the timer rings on the open screen, and stops it on any tap or swipe. A web app cannot set Android's own timer. `web/src/push.ts` turns notifications on, a running timer that cannot ring on this phone says so. Whether it is heard is not known, only whether it arrives: `Reminders.checkTimer` sends a quiet notification at the start, `doubt` in `shared/timers.ts` says what to warn of, `AlarmTest` in `web/src/timers.tsx` asks "Did you hear it?" and keeps the answer on the phone.
- Timers of a cooking step: `StepTimer` stands on its page (`step` in a timer says which), `useStepTimer` turns the page when it rings. `passed` holds those that rang while the cook was on another page: they never turn one.
- Order and pages of steps: `work` of a step (table `step_work`, all steps of a recipe or none) says what kind it is, `workProblems` in `shared/schema.ts` refuses what does not fit. `shared/steps.ts` works out the times from the end (`inTime`), the pages (`pagesOf`) and the whole time (`wholeTime`). `null`: a step does not say what it is, then steps are shown as they stand. Never guess it in the app. `Cook` shows a page with `Lines` and, while nothing is to do, `Waiting`; `stops` are steps after which a pot is weighed. Progress keeps a step, not a page: pages shift when a food is left out. `linked` writes down what a phase waits for, before several recipes become one (`withFresh`, `asOne`). `takes` and `evening` in `Ahead` are the whole time of a meal and the steps for the evening before (`TonightRow`, its tick is only on the phone). A timer with `during` belongs to another one: it stays hidden until it is due, and goes with it.
- Ticks show from the tap on: `atOnce` in `web/src/waiting.ts` keeps what is on its way and sends one after another, `web/src/undo.tsx` offers Undo. Vibrations only through `web/src/feel.ts`.
- Shortcuts on the app icon open `/?go=…` (`main.tsx`). They only open pages: a link from anywhere could do the same.
- `server/reminders.ts`: which phones get reminders and what is due, `server/push.ts`: encrypts and sends. On Cloudflare one alarm wakes the app (`server/worker.ts`). `web/public/sw.js` shows them.
- Without internet: `web/public/sw.js` keeps the app (page from the internet first, `?login` always), `web/src/keep.ts` the copies of the data (by itself only in the installed app, because they open without the login), `web/src/waiting.ts` what waits to be sent and when copies are loaded again (`Plan.stamp`), `web/src/offline.tsx` shows it. Only ticks (`Plan.ticked`) and food (`Plan.logged`) may wait: they must be safe to send twice. For everything else use `busy` from `useChange`, it is also true without internet. A new table with data the phone shows belongs into `COPIED` in `server/plan.ts`.
- Online demo: `demo/kitchen.ts` runs the whole app inside the visitor's page, with SQLite as WebAssembly and `scripts/made-up-claude.ts`. `demo/stories.ts` is the only place for the stories: start page, `llms.txt` for AI agents and the links come from it (`demo/pages.ts`). Code the server uses must also run in a browser, so nothing from `node:` except what `demo/vite.config.ts` replaces.
- `web/src/`: phone screens (Preact). `web/index.html` holds the opening screen, `main.tsx` replaces it once the first page has its data.

`server/schema.sql` only creates missing tables. Changing an existing table needs a migration step, which does not exist yet.

## Commands
- `npm test`: type check and tests
- `npm run build`: builds the screens into `web/dist`
- `npm run demo`: runs the app on http://localhost:3043 with a made-up kitchen (`scripts/demo-data.ts`), new every time. Use it for screenshots
- `node scripts/pictures.ts [name]`: takes the README pictures from the demo with Chrome, after `npm run build`
- `npm run demo:online`: builds the online demo and shows it on http://localhost:3044. `DEMO_SITE` is its address in `llms.txt`
- `npm run demo:publish`: publishes the online demo at https://nourish-demo.wrthwhl.workers.dev, only files and separate from the real app. From the main folder, after asking Marco
- `npm start`: runs the app on http://localhost:3040 with `data/nourish.db`
- `npm run dev` with `npm run dev:web`: same, with live reload of the screens
- `npm run test:cloudflare`: the same tests plus login and connector checks in Cloudflare's engine
- `node scripts/load.ts <file or address> <address>`: adds missing records from a draft, a backup or another copy, skips existing ones, then compares
- `node scripts/backup.ts [address]`: saves everything to `data/backups` on the Mac. Restore with `load.ts` into an empty app
- `node test/ai/run.ts`: asks Claude about problems the app noticed, with the real cases in `private/ai-cases.ts` (`test/ai/cases.ts` has their shape and loads them). Costs money, ask Marco first. `--model sonnet` asks only the one the app uses, `--try` uses a made-up Claude and is free
- `node test/ai/talk.ts`: the same for talking, with the tools and the sentences in `private/ai-cases.ts`. Costs money, ask Marco first. `--try` is free
- `node scripts/claude-key.ts`: gives the app on Cloudflare the key for asking Claude, from the keychain. Marco runs it
- `node scripts/new-key.ts claude|mac`: replaces a connector key. Marco runs `claude` himself, it shows a secret

Settings (environment): `DB_FILE`, `BACKUP_DIR`, `PORT`, `BIND`, `HOSTS` (names the app answers to, comma-separated).

## The real app
Runs on Cloudflare's free plan, data stored in the EU. Its address is in `wrangler.live.jsonc`. `.mcp.json` points there, so connector changes are real (`.mcp.example.json` shows its form).
- Settings are in `wrangler.live.jsonc`. `wrangler.jsonc` is only the public example and is used by the tests: a change to one usually belongs in the other too. Never deploy without `-c wrangler.live.jsonc`. The fingerprints of the connector keys are secrets there. The Mac's key is in its keychain (`nourish-mac-key`).
- Login is a Cloudflare Access app ("nourish", policy "Only me") where `/mcp` is a public path, because the connector has its own keys.
- To publish: ask Marco, run `node scripts/backup.ts`, then `npm run deploy` (runs all tests first). The database object can keep running the old version for a few minutes (five on Dec 25, 2026). It drops fields it does not know, so save nothing that uses a new field until an answer shows that field.
- To cut off access: a new key locks out the old one, removing the custom domain locks out everyone.

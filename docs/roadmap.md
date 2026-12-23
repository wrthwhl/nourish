# Roadmap

What is done, what is open and what comes next. This is the only place that tracks progress. What the app should do, including the user stories, is in [spec.md](spec.md).

Last updated: Dec 23 2026. Marco decides when each stage starts.

| Stage | What you get | Status |
|---|---|---|
| 1 | Recipes, components, Claude connector | Built, a few items open |
| 1b | Login and access away from home, on Cloudflare | Done |
| 2 | Weekly plan | Done |
| 3 | Simple stock list, shopping list sent to Migros | Live, stock is filled |
| 3b | What happens when during the day, with gentle reminders | In progress |
| 3c | Supplements and medicines | Plan, not approved yet |
| 4 | Prep with the weigh step, boxes, Fridge screen | Later |
| 5 | Today view with basic food log | Later |
| 6 | Full food log and summaries, then offline use | Later |

## 1. Recipes, components, Claude connector
Done
- [x] Browse, scale, edit and cook recipes, with timers and "finish only"
- [x] Macros are calculated, and anything not counted is named
- [x] Connector for Claude, with protection against silent overwrites
- [x] First ran on the NAS, moved to Cloudflare in 1b
- [x] First two recipes with three components, and 79 ingredients
- [x] Checked on the phone: screen stays on, timer makes a sound
- [x] Note added to Claude's food-values file

Open
- [ ] Voice in the cook view (may need internet, depending on the phone)
- [ ] Read and save something with the connector from Claude Code (so far only the connection is checked)
- [ ] Values for spring onion, black pepper, jerk blend and lime

## 1b. Login and access away from home
Claude chat and the Claude phone app can only use Nourish once this is done.
Decided Dec 22 2026: move from the NAS to Cloudflare's free plan, at https://nourish.example.com, data stored in the EU.

Done
- [x] Free plan tested with made-up data: fast enough, and the passkey in the password manager works on the Mac and the phone
- [x] App adapted and tested in Cloudflare's engine on the Mac: login, separate keys for Claude and the Mac, "Log in again", home screen app
- [x] Backup to the Mac and restore, tried with the real data from the NAS
- [x] Published, still empty. Checked from outside: strangers are refused
- [x] Data moved: 79 ingredients and 5 recipes, every record compared
- [x] Claude Code on the Mac connects to the new address with the Mac's key
- [x] Marco logged in on the Mac and the phone, installed the app and started a timer
- [x] Claude chat connected, on the web and the phone. Claude's key works only from Anthropic's addresses
- [x] Claude knows about the free plan's computing limit (10 ms): some connector calls took up to 14 ms, none was refused
- [x] NAS version stopped and taken out of the NAS setup. Its data is the same as what was moved
- [x] Test app, its login entry and the old NAS app with its data deleted

## 2. Weekly plan
Done
- [x] Week and day view, macros against the targets for gym and rest days. Targets change from a chosen day on
- [x] A meal can differ from its recipe without changing the recipe. Also just ingredients, or an estimate for eating out
- [x] Cook opens with the meal's own amounts
- [x] Claude suggests, Marco accepts in the app or in the chat. Every change by Claude can be undone
- [x] Rules for Claude: a fact ("3 eggs left") never changes the plan by itself, but Claude points out problems, suggests or asks
- [x] Backup and restore include the plan
- [x] Published. A full week takes about 3 ms to read on Cloudflare, saving five days at once took 12 ms, none refused
- [x] Marco's targets and planning rules. Claude's memory only points to them
- [x] Works on Marco's phone, and Claude chat reads and changes the planning rules
- [x] Claude chat checked a fact against the plan, warned and suggested. Marco accepted in the app and undid it
- [x] Plan-food skill in Marco's Claude account takes the plan from Nourish
- [x] Dec 23–27 moved from the Claude doc. Totals match the doc

## 3. Stock and shopping list
Built and tested with made-up data, live since Dec 23
- [x] Migros connector works: one product added and removed on Dec 23. The login fields had been empty. Bought items disappear from the Migros list, nothing is ticked there
- [x] Stock with amount, use-by date and place. Emergency packs in the freezer are never used up by the plan
- [x] Meals get Eaten and Skipped. Only confirmed meals come off the stock, open ones are pointed out for 14 days
- [x] Shopping list: what the plan needs minus the stock, staples running low, and extras. Food that cannot be counted is named
- [x] Claude reads and changes the stock, suggests extras, records purchases and what was sent to Migros
- [x] Backup and restore include the stock
- [x] Meals more than three weeks old no longer change the stock. This keeps the calculation short: about 3 ms on the Mac with two months of meals

Open
- [x] Kitchen inventory moved over from Thymer on Dec 23
- [x] Thymer inventory page points to Nourish, so there is only one list
- [ ] Migros product numbers and pack sizes for what Marco buys
- [x] Plan-food skill uses the stock in Nourish
- [x] Day view marks eaten and skipped meals, skipped ones no longer count in the day total, all in one list: swipe or tap the circle to confirm, drag to change the order. Gym and rest day switch with a long press. Live since Dec 23
- [ ] Marco takes one real list shopping

## 3b. Times and gentle reminders
Plan approved Dec 23. No quiet hours: the phone's own modes decide.
- [x] Test on the phone first: turn on reminders, "Send a test", the buttons Done and Later. Worked on Marco's phone on Dec 23, also locked and with Do Not Disturb

Live since Dec 23
- [x] Tasks with a time in the day view, in one list with the meals: tick, drag, "not needed". Dragged past a time that no longer fits, it asks for the new one
- [x] Open tasks of past days are shown once at the top of today
- [x] Meals can have a time and "start cooking X minutes before"
- [x] "Cook" opens the steps straight from the day list, from a task with a recipe and from the reminder to start cooking
- [x] Cook mode also shows all ingredients and all steps, with the meal's own amounts
- [x] Smoothies and other food without steps: "Make" shows the ingredients to tick, and the screen stays on
- [x] Claude puts what Marco asks for on the shopping list directly, and knows where missing recipes come from
- [x] Adding something is a quiet last line in each list instead of a big button
- [x] Reminders: normal once, important ones repeat (exact time: after 10 and 30 minutes, rough time: after 2 hours)
- [x] Evening check at 20:00: open meals, food to use up, tomorrow's early tasks
- [x] Settings: this phone, the four kinds, the evening time
- [x] Claude can read and suggest tasks and times. Backup includes them (not the reminder settings)

Open
- [ ] Measure the computing time of the evening check (first one Dec 23, 20:00)
- [ ] Try on the phone: a day with one task of each kind, one of them ignored
- [ ] Timed parts of the day notes become tasks
- [ ] Plan-food skill gets the rules for tasks and times

## 3c. Supplements and medicines (plan, not approved yet)
- [ ] "With a fatty meal": the app picks the planned meal with the most fat that day
- [ ] Each one has its own tick in the day view and its own history. "All taken" is only a shortcut
- [ ] Reminders name them. Medicines can be important, so they repeat
- [ ] Morning ones: remind at 10:00 only if not ticked by then (decided Dec 23, can be changed in the app)
- [ ] Meals away from home: prefer a meal at home, or remind to take it along
- [ ] Some are only taken now and then (after exertion, in a smoothie): can be ticked, never remind or count as missed
- [ ] Supply: count what is left, say in time what to reorder or renew
- [ ] Claude can suggest what goes with which meal and tick when Marco says so. A medicine dose only changes when Marco says it was prescribed

## 4. Prep, boxes and Fridge screen
- [ ] Start a prep session at any time: one ordered task list across recipes, with combined amounts, timers and ticks
- [ ] Weigh the cooked food. The app works out the factor for that batch and creates the boxes
- [ ] One box per ingredient by default, mixed only if quality does not suffer, amounts kept economical
- [ ] Fridge screen: what to eat first, and a freezer count
- [ ] Warning when a box nears the end of its fridge days
- [ ] Cooked amounts count in the macros, such as the roasted squash in the jerk dinner

## 5. Today view with basic food log
- [ ] Each part of the meal with its action: take out, reheat, cook now or add at serving, longest job first
- [ ] Ticking a part adds it to the food log, with grams

## 6. Full food log and summaries, then offline use
- [ ] Log anything else that was eaten, with grams
- [ ] Move bars, sweets, ready meals and drinks over from the food-values file
- [ ] Shrink Claude's food-values file to a pointer (also needs 1b)
- [ ] Daily or weekly macro summary as text, e.g. for Thymer
- [ ] Use the app offline

## Maybe later
- An "Ask Claude" box in the app (needs a paid API key)
- More page transitions
- A way to change existing database tables. Needed before the first stage that changes one

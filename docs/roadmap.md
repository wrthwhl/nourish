# Roadmap

What is done, what is open and what comes next. This is the only place that tracks progress. What the app should do, including the user stories, is in [spec.md](spec.md).

Last updated: Jan 1 2027. Marco decides when each stage starts.

| Stage | What you get | Status |
|---|---|---|
| 1 | Recipes, components, Claude connector | Built, a few items open |
| 1b | Login and access away from home, on Cloudflare | Done |
| 2 | Weekly plan | Done |
| 3 | Simple stock list, shopping list sent to Migros | Live, stock is filled |
| 3b | What happens when during the day, with gentle reminders | In progress |
| 3c | Supplements and medicines | Live |
| 4 | Prep with the weigh step, boxes, Fridge screen | Later |
| 5 | Today view with basic food log | Later |
| 6 | Full food log, looking back, offline use | Live, part C still to be tried on the phone |
| 7 | Claude inside the app: change a meal | Live, still to be tried on the phone |
| 8 | Talk to Claude anywhere, and Claude speaks up after changes | Live, still to be tried on the phone |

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
- [x] A meal says before cooking what is missing for it, on Today and on its page: "Bell pepper: 120 g missing". The meals before it take their share first. From its page: change the amount, leave it out, or ask Claude what to use instead (the question is only written down, sending it stays with Marco). Food that was never entered is named as not known, not as missing. Up to a tenth too little is not named, as with boxes (Jan 1)
- [x] A frozen box for tomorrow is shown in today's list: "Take out of the freezer: Chili". It is worked out from the plan, not stored, and named in the evening check while it is open. Ticking it puts the box into the fridge, use by the day of that meal. If a later meal is planned from the same box, it asks for the date. Still frozen on the day: the meal says so and offers cooking it fresh (Jan 1)
  - [ ] A step for the evening before, such as soaking: needs a mark on the step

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

## 3c. Supplements and medicines
Done
- [x] List with product, dose, when, notes and link, for the app and for Claude
- [x] "With a fatty meal": the planned meal with the most fat. A meal at home comes first if it has at least 10 g (our own rule of thumb), otherwise the app also reminds 2 hours before to take them along
- [x] Each one has its own tick in the day view and its own history of 4 weeks. "All taken" is only a shortcut
- [x] Some are only taken now and then: can be ticked, never remind or count as missed
- [x] Reminders name what is not ticked yet. Morning ones at 10:00. Important ones repeat every 2 hours until ticked, last at 22:00
- [x] Supply: a count, minus what was ticked. The evening check says what to order or renew on Sundays, and daily from 3 doses on
- [x] Tests on the computer and in Cloudflare's engine, backup and restore
- [x] Published, and Marco's list from Dec 23 saved in the app

Open
- [ ] Try the reminders on the phone for a day

## Design
- [x] Marco's own icon for the home screen, browser tab and notifications, the bowl on the main pages. Artwork in `graphics/`, his originals in `graphics/original/`
- [x] New Today screen: how far the day is, the next meal, then suggestions in one line and the rest of the day. "Start cooking" is the main button. Published on Dec 27
- [x] Menu: Plan, Pantry, the bowl in the middle, Claude, and "More" with recipes, ingredients, look back and settings (Marco, Dec 27). Claude's button is only round while cooking. Published on Dec 27
- [x] Swipes: a swipe may start on the handle, a quick short one counts, and supplements can be swiped too. Published on Dec 27
- [x] The parts of the next meal have no ticks any more, and meals and tasks have the same round one. Square boxes are for lists to work through. Published on Dec 27
- [x] Shopping list: one line per food, by section of the shop, ticked ones at the bottom. A tap on a line shows which meals need it. Ticks stay when the app is closed. Published on Dec 27
- [x] Shopping list: a cooking task says how much it cooks, so the whole pot is on the list and not only what planned meals eat of it. Published on Dec 27
- [x] The open cooking task has its amount, and the packs it uses are no longer marked as emergency packs
- [x] Decided Dec 27: the real ingredients get no section for now, because Marco shops with the Migros app. The list stays alphabetical without them
- [x] Week: bars against the targets instead of red text, and a dish that is there every day is named once. Published on Dec 27
- [x] Meal page: Claude only through the menu, "Start cooking" is the main button, time and note are one line while empty. Cook mode: larger text, next step in sight. Six text sizes and four corners in the whole app. Published on Dec 27
- [x] Pantry: a box that is empty except for a rounding rest no longer stays on the list as "~0 g". Published on Dec 27
- [x] The bowl in the menu fills up with the energy eaten, full where the target zone starts. Small drawings for recipes and meals, worked out from their foods. Published on Dec 27
- [x] More like a native app: timers ring on a locked phone (with reminders on), four shortcuts on the app icon, short vibrations, ticks of meals and tasks show at once with Undo. Published on Dec 28, still to be tried on the phone
- [x] Before each push everything new is compared with the real data, and stopped if any of it is in there (`scripts/check-private.ts`). Real weights, targets and a first recipe draft are replaced by made-up ones
- [x] New pictures for the README, eight instead of five. `scripts/pictures.ts` takes them from the demo, so they are easy to renew
- [ ] Reminder page: explain the error when a browser blocks push messages, and do not say "This phone" on a computer

## 4. Prep, boxes and Fridge screen
Part A, live since Dec 23:
- [x] No more "before or after counting?". The app shows what should be left per food, and one tap or a count corrects it
- [x] Weigh the cooked food. The app works out the factor for that batch, creates the boxes and takes the ingredients off the stock
- [x] Meals and cook mode show cooked grams when there is a box
- [x] Boxes on top of the Stock page: what to eat first, freezer count, warning near the end of the fridge days or when no meal uses it
- [x] Cooked amounts count in the macros once the batch is weighed, such as roasted squash
- [x] Marco's current boxes as batches, recipes for plain chicken strips and salmon, fridge days for squash

Part B, live since Dec 23:
- [x] Start a prep session at any time: one ordered task list across recipes, with combined amounts, timers and ticks
- [x] It suggests what planned meals need within the fridge days and no box covers
- [x] Weighing at the end makes the boxes, and the prep task is done
- [x] Fewer database queries: a week page needs 44 instead of 341
- [x] Computing time, second step (connector calls still took 7 to 46 ms on Cloudflare after that, limit 10 ms, none refused): recipes and Claude's changes are kept in memory until something is saved, the connector describes its tools once, and only a save works out the next reminder. Live since Dec 23
- [x] Measured on Cloudflare on Dec 23 after publishing (`wrangler tail`, entry "Nourish", 24 matched connector requests): recipes and supplements about 3 ms, stock 7 to 25, shopping list 12 to 23, a week 15 to 32, highest seen 66, none refused. The app's own pages need the login and were not measured, they use the same calculations
- [x] The 10 ms limit of the free plan does not stop the database object: a throwaway test app calculated about 600 ms there 71 times on Dec 23 and was never refused, while the front worker was cut off. Our front worker needs 0 to 1 ms. Keep requests short anyway
- [ ] Get every request under 10 ms, before stage 6. Cloudflare's pages contradict each other (30 s for the database object, but "Workers limits also apply", which is 10 ms on the free plan). An explanation Marco found on Dec 23 reads it as 10 ms, so that is what we plan with, although nothing was ever refused. On the live app: stock 7 to 25 ms, shopping list 12 to 23, a week 15 to 32, highest 66. Since then Claude's old changes are only read when opened: about a third less from a cold start on the Mac. Live through the connector after that (it still reads the old changes): stock mostly 9 to 18 ms, shopping list 7 to 14, a week 14 to 21, the first call of each after publishing up to 39. Still too much, the week first. Not measured yet: the pages themselves, they need Marco's login. The daily limits are far away: a request reads at most about 1,000 rows of 5 million a day
- [x] One-line header: bowl, title and arrows. Live since Dec 23
- [x] Menu with icons, the bowl in the middle opens today, "Stock" is now called "Pantry" in the app. Live since Dec 23
- [x] Opening screen: wordmark with the bowl as the u, "Loading…" after two seconds, "Try again" if the app does not arrive. The app opens on today, and the bowl has two leaves everywhere
- [x] Values for lime, herbs and spices, and fibre and sodium of the basics, with sources. Still open: lemongrass, lime leaves, weight of a bay leaf, fibre or sodium of a few products
- [x] Two boxes of one batch each have their own place and date (Jan 1). Before, "Freeze it" froze both
- [x] A part of a box can be frozen, the rest stays in the fridge (Jan 1)
- [ ] One box per ingredient by default, mixed only if quality does not suffer, amounts kept economical

**Cooking ahead within a meal** (Jan 1, from the story review)
- [x] Food without a box is never "warmed": its cooking steps come first in the steps of the meal. Also when the box is too small, then only the rest is cooked
- [x] One pot for this meal and the later ones it keeps for, one amount per step. "For 3 meals" is preselected, "Only this meal" is one tap
- [x] The size of the pot can be changed in the step. The plate stays as planned, the rest goes into the box
- [x] The pot is weighed once, right after its last step. Skipped: the plate is given as a share ("a bit more than a third"), never as a guessed weight
- [x] Not weighed: once the meal is ticked, the app asks for the rest ("Rest of the lentils: 100 g dry") and puts it into the pantry after a tap. Its cooked weight stays unknown
- [x] A skipped meal hands its pot to the next one that needs it, and the app says which
- [x] Single meals can be taken out of the pot. Meals it does not keep for can be added when their part is frozen
- [ ] Say where the rest goes when more or less was cooked than planned
- [x] Boxes for any food: 200 g of fish in the pan, 130 g planned, then 70 g get a box unless "I eat it all" is tapped. Up to 10% more is simply eaten. Boxing comes after eating, on Today or on the page of the meal, with place, date and, if wanted, the cooked weight
- [ ] Suggest a meal for a box that no planned meal uses

## 5. Today view with basic food log
Part A, live since Dec 23:
- [x] Today opens the next meal: cook, reheat, take out or add at serving, longest job first. Ticks only mean "ready" and stay on the phone
- [x] A box that holds up to 10% less than planned is enough: nobody cooks 5 g of lentils
- [x] Claude is told exactly how amounts in step text are shown, and right after saving if a unit or name appears twice ("100 g g of orange")

Part B, live since Dec 23:
- [x] "Eaten" keeps the foods and grams of that moment, so later recipe changes leave past days alone. A box that held a little less counts with what was there. Meals eaten before this have no entry and are still calculated from the plan
- [x] "Change amounts" after eating, without changing the plan. The plan of an eaten meal can no longer be changed, only moved
- [x] Totals show what is eaten so far and the whole day
- [x] Claude can log differences
- [x] Opening screen: the bowl in the wordmark hops while loading, with a shadow

## Review: how the pantry is calculated
Marco asked for this on Dec 23: it may be too complex and fragile. Go through it together before stage 6, and simplify where possible.
- [x] The rules in plain words with examples: `docs/pantry.md`
- [x] A box that falls short: a meal that was eaten took what was in the box and nothing else, and the app says what was missing
- [x] The macros counted the planned amount, also when the box held up to 10% less. Since part B of stage 5 they count what was there
- [x] Compared the calculation with eight real counts: no rule was wrong, but two days are too few
- [ ] Compare again in January
- [x] Four simplifications, live since Dec 23: one rule for boxes, the unused mark "already counted" removed, the shopping list estimates raw weights like prep, Claude's old changes are only read when the list is opened

## After the first real dinner (Dec 23)
Live since Dec 23 (version f826b52e):
- [x] Amounts can be changed in cook mode, in the steps and in the ingredient list. For a recipe that makes a box, the main amount scales the rest
- [x] The plan knows what is cooked for later: `also_cook` on a meal. Cook mode says how much goes into the pan for which meal, and asks to weigh the rest. Before, this was only text in the day note
- [x] A box with a few grams left on paper: the app asks, no rule decides
- [x] Claude's connector knows both, and plans them together

Live since Dec 23 (version 591f36ad):
- [x] The pantry knows best-before and use-by dates apart. Before, food past a best-before date was bought again

**After the review of the user stories** (Marco, Jan 1)
- [x] Today is one list in the order of the day, without a box on top. The next meal shows its foods under Cook, Warm, Thaw and Add, and "Prepare now". The others say "nothing to cook", "only to warm" or "to cook". What is done folds into one line such as "3 eaten"
- [ ] How long a meal takes in all (needs the order of the steps). Until then only the time from the plan is shown, and no sums
- [x] Correcting the amount of an ingredient while cooking also ticks it off, in a step and in the list, also for food without steps such as a smoothie

## 6. Full food log, looking back, offline use
Three parts, each published on its own.

**A. "Ate something"** (live since Dec 24, version b6cfb33f)
- [x] Button on today and past days: frequent foods first, search, several foods at once, cooked food from its box, a time, or only an estimate
- [x] A food Nourish does not know can be saved without values. It is listed under "Not counted"
- [x] Claude does the same in one step (`log_food`), and Marco can undo it
- [x] Times on the Mac: 3 to 8 ms per request, the other pages as before
- [x] 20 missing bars, sweets, drinks and ready meals saved
- [ ] The plan-food skill logs only into Nourish, no longer into Thymer
- [ ] Claude's food-values file becomes a pointer

**B. Looking back** (live since Dec 24, version 913000d3)
- [x] Page "Look back", opened from the week: average per day against the targets of the same days, the last 8 weeks, the most frequent foods and dishes, and where the sodium comes from
- [x] Only days count that are over, with every meal answered. The others are named
- [x] Claude reads any period up to 31 days (`get_log`), to write a report when Marco asks. Nothing goes to Thymer for now
- [x] Measured with a made-up full year: about 5 ms for a week and 6 for a month, 4 of them for the way there and back
- [x] The food skill uses `get_log` for reports
- [x] 26 missing or generic values corrected from Migros labels (avocado oil had no fat). 27 foods still have gaps, mostly fibre and sodium

**C. Without internet** (live since Dec 24, version 7a6a5a8e)
- [x] The app opens without internet, with this week and the next, recipes, pantry, ingredients and supplements. A line on top says how old they are
- [x] Eaten, Skipped and "Ate something" wait on the phone and are sent in order. Sent twice counts once
- [x] What Nourish refuses stays visible with the reason, "Try again" and "Remove"
- [x] Reminders page: "Remove data from this device"
- [x] Only the installed app keeps a copy by itself. In any other browser Marco turns it on there, because the copy opens without the login
- [ ] Try it on the phone in flight mode

## Mixed dishes in portions, such as chili
The chili of Dec 24 was planned as raw chicken and beans, so Today said to cook what was already in a box. Built and published on Dec 25:
- [x] A dish is stored, planned and eaten in portions: one box to reheat, "1 portion (540 g)"
- [x] What really went into a pot, when it was not the recipe: other amounts, extra food, a leftover from a box. Values and stock follow that pot, the recipe stays
- [x] Each meal keeps the values of the pot it came from
- [x] The connector knows both. Backup and restore include them
- [x] The whole "Next" card on Today opens the meal
- [x] Save the chili as a dish and its serving recipe
- [x] Publish

## Meal notes and skipped steps
- [x] A meal's own note stands at the top of its page, then what was added to it. Without a note the card stays at the bottom. In a recipe they are called "Recipe notes"
- [x] Cooking skips a step when the meal leaves out every food in it. The next step names what was skipped, with "Show", because something added may need the same step
- [x] Published on Dec 26

## 7. Claude inside the app
Rules in code kept covering one case and failing on the next. Claude judges such cases, code keeps doing the facts. Part A decides whether B and C are built.

**A. The test**
- [x] What Claude sees of a meal, without supplements and medicines (`server/ask-context.ts`)
- [x] One question, one answer, tried out by Nourish, sent back once with the reason if it cannot be right (`server/ask.ts`)
- [x] 12 real cases with what a good answer is, and a page for judging without knowing the model (`test/ai`)
- [x] Asked the 12 cases three times with each model (Dec 26): 72 answers for $3.48, usually about 9 seconds, longest 23. Nourish sent two back once, both only for wording
- [x] Marco judged 28 answers without knowing the model (Dec 26): none wrong. Sonnet 13 good and 1 usable, Opus 12 good and 2 usable. Sonnet costs about half ($0.033 a question, Opus $0.063) and is as fast
- [x] Cases that always passed the script's checks, after one wrong check was corrected: Sonnet 10 of 12, Opus 11. Sonnet missed the small dinner (usable) and once changed a second meal (Marco: good)
- [x] Fixed in B: when a meal without steps becomes something to prepare (a smoothie), the meal itself has to say how, not only the answer's text. When something small is asked for, it is often not much smaller
- [x] When the app asks by itself, Claude did not see the steps of the meals and wrote its own instead of keeping them. Fixed in stage 8 C
- [x] Decided (Dec 26): B is built, with Sonnet. The aim of 11 of 12 cases was missed by one, but Marco called no answer wrong
- [x] The three preferences used in the test are in the planning rules, in Marco's words

**B. "Change this meal"** (live since Dec 26)
- [x] "Ask Claude" on the meal page and in cook mode, with "Something is missing", "Smaller" and "Less time". The page can be left and the phone locked, the answer waits
- [x] The answer shows old and new amounts, new steps and the day before and after. Accept, Decline, or write back up to five times
- [x] A meal can have its own steps, the recipe stays. If they no longer fit the foods, the recipe's steps count and the app says so. Cook mode goes on at the same step. The connector knows them
- [x] Page "Claude in the app": used this month, monthly limit ($20 to start with), a switch. Nothing is asked once the limit could be passed
- [x] Each question goes out once: a lost answer is not asked again and counts with the most it can cost. Questions are deleted after 30 days
- [x] A question that names a supplement or medicine is refused, not sent
- [x] Tests with a made-up Claude, also in Cloudflare's engine, where the alarm asks. `npm run demo` has one too
- [x] The 12 cases again with Sonnet (Dec 26, $1.24): 34 of 36 answers pass, 10 of 12 cases always, usually 8 seconds. Once a second meal was changed too, once the text named a rounded amount. The small dinner is now about a third smaller, before a fifth, and the smoothie says it is one
- [x] Published, together with the meal notes and skipped steps
- [x] README: a section and a picture, made with the demo
- [x] Marco gave Cloudflare the key with `node scripts/claude-key.ts` (Dec 26)
- [ ] Try it on the phone, once while cooking

**C. Suggestions after changes**: moved to stage 8.

## 8. Talk to Claude anywhere
One Claude on every screen instead of a box for each task (Marco, Dec 26). It listens only after a tap.

**A. Speech test**
- [x] Page "Speech test": 12 sentences with German food names, by the phone's browser or by Whisper at Cloudflare, and the phone's voice reading aloud. Results stay on the phone until Marco copies them
- [x] Tried with an artificial voice: Whisper takes the recordings of Chrome, with and without fan noise. The names of the food at home as a hint help with German words, but not with all of them. It answered in 0.7 to 5 seconds
- [x] Published on Dec 26
- [x] Marco did the test in the installed app on an Android phone (Dec 26), with the TV on instead of a fan. Good enough was: 10 of 12 right, text there within 3 seconds, still works after opening the app again
  - Browser: 6 of 12 right, usually 0.7 s. German names became nonsense, and it lost the connection a few times
  - Cloudflare: 11 of 12 right, no failures, but usually 3.6 s. 1.5 s of that is the silence it waits for
  - The phone's voice reading aloud is not good enough
- [x] Second round for the browser, because it is much faster. Chrome on Android takes no word list and only one language at a time. Two ways around that: set to Swiss German, or several guesses, of which the one with the names of the food at home is taken. 8 sentences each
- [x] Marco did the second round: Swiss German 6 of 8 right, but it damages the English around the names and once an amount. Best guess 2 of 8, the phone never gave more than one guess. Below 7 of 8, so not the browser
- [x] Decided: Cloudflare listens, the phone's own voice reads aloud (good enough after a change in the phone's settings)
- [x] The test page and the browser's way of listening are gone. It waits for 1 second of silence instead of 1.5

**B. One Claude everywhere**: a button on every screen that knows what is open. What Marco clearly says is saved at once and can be undone, Claude's own ideas and changes to several meals are suggestions. Replaces "Ask Claude" on the meal. Built and published on Dec 26.
- [x] Round button above the menu, also in cook mode. A tap opens the sheet and listens, a second one stops. What it heard is shown for 2 seconds and can be corrected before it is sent. Typing always works
- [x] Claude knows the open page and the cooking step. The sheet can be closed and the phone locked, a dot on the button says that an answer is there. A spoken message is answered aloud, with a switch
- [x] 13 tools (`server/talk-tools.ts`): log food, mark and change meals, tasks, counts, purchases, shopping list, weighing, type of day, targets and rules, undo, and two for reading. At most 5 rounds a message
- [x] In code, not only in the instructions: more than one meal, targets and rules are always a suggestion. A suggestion cannot be accepted by Claude before Marco has seen it
- [x] Each round is saved and has its own alarm. A change and what Claude is told about it are saved together, so a restart loses nothing and saves nothing twice
- [x] Supplements and medicines: a message that names one is stopped, and everything Claude gets back from a tool is filtered too
- [x] Mixed dishes in the pantry are described to Claude in portions. Before, it read "827 g cooked (made from 2 g raw)"
- [x] Tests with a made-up Claude in both engines, tried at phone size with a recorded voice
- [x] Speed: pages as before (at most half a millisecond more). One round takes about 13 ms with the way to Claude and back, on Cloudflare it has to be watched
- [x] Test with the real Claude on Dec 26 (`node test/ai/talk.ts`): 10 of the 12 cases and 17 spoken sentences, each three times, $3.36 with repeats. The other two cases are about the app asking by itself and belong to C
  - First run: 74 of 81 passed. Four stopped because the Mac fell asleep, three were a mistake in the check (it did not see a removed meal)
  - Found by reading the answers and fixed: a piece of fruit without a known weight counted as nothing, now a usual weight in grams is logged and named; missing fibre was reported as "not counted"; the day total Claude got for a suggestion still had the removed meal in it; a lost connection after saving did not say that something was saved
  - After that, with the affected cases asked again: 79 of 81. The two left suggest a change to a second meal nobody asked about. Nothing wrong was saved in any run
  - Usually 5 seconds for a spoken sentence and 1 to 5 cents, 12 seconds for a change to a meal
- [x] The old "Ask Claude" on the server is gone (`/api/asks`, `Asks`). `ask` stays, part C uses it
- [x] Published on Dec 26
- [ ] Try it on the phone, once while cooking. Watch the computing time on Cloudflare

**C. Claude speaks up**: only when a change or unplanned food creates a new problem. Built and published on Dec 27.
- [x] Code finds the problems of the next three days (`shared/problems.ts`): off the targets, food to use up that no meal needs, a meal that lacks food. Only what is new or worse counts
- [x] One minute after unplanned food, otherwise 10 minutes after the last change. Changes made with Claude are taken in without a question
- [x] A dot on the button and a card on Today: accept, decline or talk about it. One at a time, at most five questions a day. What was declined does not come back, what is solved goes away
- [x] If it does not matter, Claude leaves the answer empty and nothing is shown
- [x] A notification only for food that expires today or tomorrow, between 8:00 and 21:00
- [x] Own switch in "Claude in the app". Without a key, over the limit or switched off nothing is asked, and nothing is caught up on
- [x] Claude sees the steps of the planned meals when the app asks by itself
- [x] Tests, also with the real minute in Cloudflare's engine. The made-up Claude in the demo answers too
- [x] Test with the real Claude on Dec 27 (`test/ai/run.ts`, four cases, three times each): 10 of 12, $0.48. Once it changed two meals instead of one, once it wanted less protein although the calories were fine
- [x] So too much protein is no problem any more while the calories are not over (since Jan 2 it counts like the rest: too much of it raises the question what the calories come from)
- [x] Published on Dec 27
- [ ] See for a week whether it speaks up too often

**One suggestion at a time** (Marco, Dec 27): two for the same day were open, each added up without the other.
- [x] For the same days only one suggestion is open, wherever it comes from. A newer one replaces it, and Claude is told what got lost. Other days and planning rules stay separate
- [x] What Claude suggests at the same time for one day becomes one suggestion, also tasks with meals, and the totals include all of it
- [x] Claude sees open suggestions, also from earlier conversations
- [x] Claude sees the values of every food the app knows. Before, it only had the name of what was neither at home nor planned, so it could not say what a beer would do to the day
- [x] The buttons of the next meal no longer show through the menu

**Titles of meals** (Dec 27): two different coffees were both called "Coffee".
- [x] Rules for Claude on when a meal needs its own title, what goes in and when to change it, in the app and the connector (`TITLES` in `server/ask.ts`). Food logged outside the plan can get one too

## Small points from the story review (Jan 1)
- [x] "Please count again" is gone once more of that food was bought or counted
- [x] After "Put into the pantry" the shopping list says what went in
- [x] An estimate says that nothing comes off the pantry
- [x] A meal, task or "Ate something" of today keeps Today marked in the menu
- [x] Empty days: "Let Claude plan Fri to Sun" on the week writes the question, and each day comes back as a suggestion with fitted amounts (not confirmed yet)
- [x] Suggestions write "Seared chicken, 180 g raw weight", not "180 g raw Seared chicken"
- [x] Reminders: on a computer the page says "This computer", and blocked notifications say at once where to allow them
- [x] Folded lists and links in lists are at least 44 px high to tap
- [x] Back returns to the place in the list where you were. The page after the phone's own back swipe is no longer moved a second time (read in the code, not yet tried on a phone)
- [x] A swipe turns the day on Today and on the other days, also from Sunday to Monday. It follows the finger. Meals and tasks keep their own swipe. The arrows between days are gone, the arrow keys work (tried with simulated touches, not yet on a phone)
- [x] A plan fits before it is shown: Claude chooses the dishes, the app works out the amounts, so each suggested day meets its targets. If no amounts do, Claude has to choose another dish first. A day that cannot fit says in one line what is off and why
- [ ] Say for the real recipes how far each food may change ("range"). Until then 60 to 150% of the recipe is the limit

## What came out of the planning review (Marco, Jan 2)
- [x] The week is one view: the two main meals of each day with a sign for lunch or dinner, all four values below (grey up to 5% off, orange up to 10%, red above), gym or rest as a sign. Days that are over are one line. A swipe turns the week (tried with simulated touches)
- [x] The swipe between days and between weeks also works on the empty space below the content (found by Marco on the phone, fixed with simulated touches)
- [x] The leaves of the bowl say what was taken: large for medicines, small for supplements. Pale until all of that kind is taken or skipped (Marco's idea, the details are not confirmed yet)
- [x] With the phone turned sideways the week is a table with breakfast, lunch and dinner
- [x] On a day signs stand for breakfast, lunch, dinner, snack and the like, and for kcal and protein. Breakfast, lunch and dinner change hands when a meal is moved
- [x] Gym or rest is a button with a sign next to the title. A tap offers the other kind, no more holding
- [x] Hold a meal to move it, the handle is gone. It is still there for the keyboard and screen readers (tried with simulated touches)
- [x] No more small drawings of dishes, only the bowl in the menu stays
- [x] The day total shows in the same colors as the week how far a value is off
- [x] Suggestions have their own page. The week shows how many there are and marks the days and meals in violet
- [x] Forgotten on Today and the day, added after Marco's look at the published version: the rows of meals show all four values (calories, protein, fat, carbs). Four columns beside the title of Today say how far the day is: what is eaten, paler what is still planned, a dashed line for the lower and a solid one for the upper limit of all four, and between the two lines how far the whole day is off, which also gives the column its color (Marco's pick from 15 drawings, then changed with Marco step by step). A tap leads to the numbers in the day total. The line on top names food no meal needs three days ahead, not only the day before (Jan 2)
- [x] A day and Today have one line on top for what waits for an answer: food that has to be used comes first, otherwise what is furthest off. A tap shows what would change, with Accept, "OK as is" and the details. Without a suggestion it says why
- [x] "OK as is" is kept with the day, and nobody asks again unless it gets further off. Every answer can be taken back
- [x] A suggestion on its page says until when to decide, what it brings and what it costs. "Another idea" asks Claude, a no can have a reason and is remembered, and all can be accepted at once (not confirmed yet)
- [x] A suggestion in the conversation with Claude looks like those on their page
- [x] Empty days are one line on top of the week

## Missing dates in one list (story 26, Jan 1)
- [x] The pantry says how many dates are missing. The list has every pack without one: what came today first, then the fridge, then the rest. Each date is saved at once, with Undo
- [x] "What did you buy?" no longer asks for dates, the list opens right after it
- [x] No date on it: an own estimate (3 days, 1 week, 2 weeks), marked as one and of the same kind as the last pack, or the food never needs a date. That can be taken back on the page of the food
- [x] Claude sees in the app and the connector which dates are estimates

## Keep food from going off (stories K1, K2, K4, Jan 1)
- [x] After weighing or shopping, all food no meal uses before its use-by date in one list: plan it, freeze it or decide later
- [x] Today says it in one line when a day or two is left, once per food and day
- [x] "Plan it" adds it to a meal that is still in time, with Undo, or asks Claude where it fits
- [x] Red in the pantry only for food past its use-by date. Meals planned after the date are one line above the list, and say it themselves
- [x] "Plan it" recommends a meal (story W5): instead of something similar with the same kcal, when the day still fits its targets. Only for food that can be cooked ahead, the rest is a matter of taste and goes to Claude

## Cooking pages (story C5, Marco's answers of Jan 1)
- [x] A timer stands right below the line it belongs to, with "+1 min", and what comes when it rings below it
- [x] The page turns by itself when it rings, but only for who is waiting there, and never while typing. On another page a banner says what rang. "Go on early" is always possible
- [x] Food and amount in a step are bold with a yellow line under them
- [x] A step of a recipe can say what it is (`work`): hands, stay, free or away, its minutes, its pan, what comes before, how it looks when it is done, checks while its timer runs, the evening before, and whether its time is an estimate. Claude writes it once with the recipe. The app refuses steps that do not fit, such as two that wait for each other
- [x] The order of the steps and the pages are worked out from that, without Claude and without internet. Recipes without it stay as they are
- [x] Cook mode uses these pages: about three short lines, the one with the timer last, and an amount is changed in its line. After the timer starts it says "Wait until 4:00 left", "Wait until it rings" or "About 16 minutes free", and what comes then, and it rings for the next job and for checks too. With something to do right away it goes on at once
- [x] Food cooked with a meal and a prep session use the same order, side by side. After the last step of a pot its page ends, for the scale
- [x] Today says how long a meal really takes, what runs at the same time counted once, and when to start when the meal has a time. Without the kinds of steps it says nothing it doesn't know
- [x] A step for the evening before, such as soaking, stands on Today that evening and in the evening reminder, not in cook mode
- [x] A cooked weight that can hardly be right is asked about, such as more than four times the dry weight. It can still be saved
- [ ] The real recipes get it, after Marco answered what is missing in them and with the new version online

## Prep works like cooking (story P2, Jan 1)
- [x] A prep session uses the same pages as a meal: one step at a time, ingredients, all steps, the same ticks and the same weighing, which stands at the last step of each food
- [x] Each food has one amount, added up over all recipes, and says what is missing at home, already before starting
- [x] The amount of the main food can be corrected until it is weighed, and is then ticked off
- [x] The order of the steps follows the new rules for timers (story C5), when all recipes say what their steps are

## Small fixes by the app (stories W3 and C3, Jan 1)
- [x] A little more or less from a pot, or a small rest of a pack: later meals take it by themselves, by 10% at most, when every day still meets its targets. Said once, with Undo
- [x] Also a small rest after shopping or after a plan by Claude. The page of the meal says it, with Undo. Undoing Claude's plan undoes both
- [x] A large extra stays a spare box, or is shared between the later meals with one tap, which says what each gets and which day is then over its targets
- [x] An undone fix is not made again. Today's meals, meals with their own steps and days without targets are left alone

## Shopping trips (story S1, Marco's answer of Jan 1)
- [x] A shopping trip is a task with a day, and a time if wanted. Each has its own list: what is missing goes on the last trip before it is needed
- [x] What no trip brings in time is named on the list and on the meal: plan a trip, or ask Claude for another meal
- [x] A meal says when its food is bought ("to buy on Sat 2 Jan") instead of showing it as missing. Claude no longer speaks up about such food
- [x] A trip ends when its list is bought. One of a past day is asked about
- [x] The Migros list follows the next trip (story S3): Nourish works out what to add, change and take off in packs, Claude in the chat reads and writes the list after one OK. What was put there by hand stays, and what was sent but is gone is asked about
- [ ] Once with the real Migros list, after publishing

## Walking through shopping and putting away (Jan 1)
- [x] Counting a box of a dish such as chili: in portions, or in cooked grams if it was weighed. It said "pc cooked" and took the number as grams
- [x] After "Put into the pantry": only the dates of what was just bought, then one question after another
- [x] Pantry: a food with an old and a new pack says how much has the early date
- [x] Shopping list: pieces where the weight of one is known, rounded up, and "No trip brings this in time" in fewer lines

## Saying what was bought (story S4, Marco's answer of Jan 1)
- [x] "Done shopping" opens "What did you buy?" with the whole list filled in, no ticking before. Untick what was not there, change an amount, add something else, confirm once
- [x] A trip of a past day opens the same page after "Yes", with what was on its list
- [x] "Paste a receipt" on the same page: the phone keeps shop, card, customer number and prices, only names of products are sent. Claude matches them to foods, unsure ones and what is no food are listed apart, amounts come from the receipt or the usual pack, otherwise they are asked
- [x] Confirmed matches are remembered, then Claude is no longer needed for them. They are not in the backup
- [ ] Try it with a real receipt: only made-up ones were used so far

## Planning the week (flow review, Jan 2)
- [x] Undo for a few seconds after your own changes: a meal moved or removed, another amount, more servings, gym or rest day, another order of the day
- [x] A new or moved meal goes where it belongs in the day, lunch before dinner. If that day has the same meal already, the app offers to swap the two
- [x] Another dish for a planned meal in one step, and the list of dishes shows calories, protein and what is missing, with what is at home first. A new meal asks whether to replace the one that is there
- [x] A day outside its targets offers other amounts when 10% more or less is enough and nothing has to be bought for it. Otherwise one tap asks Claude

## Demo in other pages (Jan 2)
- [x] The whole app with the made-up kitchen in a frame of another page, for blog posts, reviews and tests: one folder, no server, a fixed time and a chosen state (`demo/README.md`)

## The same rules on every page (Marco, Jan 1)
What the cook flow taught, applied to all other pages: lists instead of cards, one yellow button, red only where something has to be done, nothing cut off.
- [x] Small corrections: names and reasons wrap, wide tables scroll in their own place, targets are black, no button that cannot work, Undo after ticking a supplement, Claude's settings in short lines
- [x] Shopping and pantry: what you bought and missing dates as rows, the basket folds away, a tap on an amount in the pantry counts it there, one food without the paragraph of meals
- [x] Recipe and prep: no tick boxes outside cooking, one wide "Start cooking", changing an amount says that it changes the recipe, and what the plan needs is already ticked in prep
- [x] Today: food that an open suggestion would use is not asked about again, and several questions share one line that opens
- [x] Prep says how long it takes and how much of that is work. What is missing can be put on the shopping list, or less is cooked with one tap
- [x] While cooking and on the page of a task there is one yellow button, and Claude's button covers nothing
- [x] A pack or box no meal uses offers what else to do with it on its own page too
- [x] The pantry shows peppers and the like in pieces and lets you count them that way
- [x] Today: a day nobody ticked is one line, old tasks say what their buttons do and stand below the list in the evening, and only food that runs out today or tomorrow is asked about (since Jan 2: without any, what runs out next within three days)
- [x] A suggestion the plan has moved on from disappears, and a skipped meal no longer offers to cook it
- [x] Cooking: a page for the boxes after the plate, with fridge or freezer for each meal. Food cooked just now is not warmed again with the rest, so dinner is ready earlier
- [x] Cooking: a pot that was weighed up to two hours before is not asked about after eating, the later meals of a pot open with a tap, and the page for weighing is named after what is weighed
- [x] New pictures for the README, always as if it were half past five. The made-up Claude of the demo reads steps with several lines again, so "I want something smaller" works there

## Public repository
- [x] Private data taken out of the whole history, real settings and notes only on the Mac (Dec 26)
- [x] README, demo with a made-up kitchen, license, tests on GitHub
- [x] The 12 real cases for Claude are in `private/ai-cases.ts`, only their shape is public
- [x] Online demo with short stories, so that people and AI agents can review the app. Runs completely in the visitor's browser, at https://nourish-demo.wrthwhl.workers.dev (Dec 28)

**What an AI agent stumbled over in the demo**, and one from Marco (Dec 28)
- [x] After the last cooking step the meal asks "Did you eat it?", big and on top. Nothing is ticked by itself
- [x] Undo shows right after a suggestion is accepted, not only under "Changed by Claude"
- [x] "≥ 1965" is no longer called too low: it says "up to 35 under", not in red, and a suggestion names what is not counted
- [x] "Ate out? Estimate it" stands at the top when logging food, and searching offers it too
- [x] A tap that opens a field also puts the cursor into it, so the keyboard comes up by itself. Before, that only worked for the first such field after opening the app, and never for texts such as steps and day notes (Jan 2)
- [x] Before the boxes are filled, prep shows how much of the pot each meal takes
- [x] A step that also cooks for a later meal says the whole amount, "150 g (50 g of it for this meal)", also for what it is cooked with, such as water
- [x] Cooked food from a box that is not warmed stands under Use on Today, not under Warm or Add. Whoever prepares a recipe is told to leave the warming tip empty for it
- [x] Food in a box that a task turns into something else, such as a filling, is kept for that task and not reported as food without a meal. The app could do this already, but Claude wrote such tasks as plain text: now it is told to link them to a recipe of what they make (Jan 2)
- [x] "2 slices" next to a food follows its amount: at half of it, it says "1 slice"
- [x] Bread is planned in whole slices: a food can say so on its page ("Planned in"), with the weight of a slice. The other foods of the day make up the difference, and an amount Marco typed stays

**Forgotten and skipped meals** (Jan 1)
- [x] Today asks about yesterday's open meals, "Dinner yesterday", with Eaten and Skipped. From the day after on only Plan, Pantry and the shopping list ask
- [x] Meals of coming days can be skipped, with a swipe or on their page

**Timers that ring on a locked phone** (Dec 28)
- [x] With reminders off, a running timer says so clearly and offers to turn them on right there
- [x] When time is up it rings like an alarm, again and again until stopped, also from the notification
- [x] Each timer checks with a quiet notification whether it reaches the phone, and warns when not
- [x] Alarm test on the reminders page with "Did you hear it?"
- [ ] Tried on Marco's phone, locked

**Opening screen** (Dec 28)
- [x] It starts as the picture Android shows first, the app icon, and the bowl in it hops

## Products and ingredients (idea, Marco Dec 26, not planned yet)
- An ingredient is what a recipe asks for ("Chicken"), a product is what is bought: label values, pack size, Migros number. A pantry pack is always one product
- Products are marked "regular" or "alternative". Recipe macros are estimated from the regular ones, an eaten meal keeps the product really used
- Only shown where an ingredient has more than one product

## Maybe later
- Saturated fat as a field: nearly every label has it. Needs a way to change existing tables first
- More page transitions
- A way to change existing database tables. Needed before the first stage that changes one

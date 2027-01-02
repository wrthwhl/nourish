# How the pantry is calculated

The rules in plain words, with made-up examples. Code: `shared/stock.ts`.
Only counts, purchases and weighed batches are stored. Everything else is calculated from them.

"Used" means: switching the rule off changed something when tried with real data.
Simplified on Dec 23, as Marco decided: 18 rules became 15. Two were added the same evening (16 and 17).

## What is left
| Rule | Example | Used |
|---|---|---|
| 1. Left = last count, minus what was eaten or cooked since | Milk: 1000 g counted, two coffees with 100 g each, 800 g left | yes |
| 2. Only meals ticked as eaten come off | Dinner tonight needs 150 g salmon. It stays until "Eaten" | yes |
| 3. Counted and eaten on the same day: the time decides. A meal ticked late counts from its usual time, and the app shows both possible amounts. Not for a pot that was weighed up to two hours before the meal: it is weighed before eating | Quark counted at 14:00, smoothie eaten at 10:00: the smoothie is already in the count | yes |
| 4. Cooking a batch takes its ingredients off | 1000 g raw squash became 600 g roasted | yes |
| 5. A box weighed up to 2 hours after a meal still counts as the source of that meal | Made up: lentils weighed at 19:30, dinner eaten at 19:00 | not so far |
| 6. Counting one pack fixes the other packs of that food at what is left of them | Two packs of milk | when counting |
| 7. Counts older than 4 weeks are moved forward, so the calculation does not grow | | not so far |

## Which pack or box a meal uses
| Rule | Example | Used |
|---|---|---|
| 8. The earliest date first | Milk until Monday before milk until Friday | yes |
| 9. Nothing is planned after its use-by date ("zu verbrauchen bis", and all cooked food). A best-before date ("mindestens haltbar bis") is no limit: the food still counts, and the pantry says to check it before use. Without a mark a date is a use-by date | Squash until Friday is not used on Saturday. Yoghurt best before Wednesday is still used on Saturday, so no new yoghurt is on the list | yes |
| 9b. A pack without a date is on the list "Missing dates", what came today first. Three ways off it: the date on the pack, your own estimate (3 days, 1 week, 2 weeks, use-by or best-before like the last pack, best-before without one), or the food never needs one. Until then it counts for every meal. Cooked food, oil and spices with a level are not on the list | Loose apples: about a week. Salt: never | new, Jan 1 |
| 9c. Food with a use-by date that no planned meal needs by then is named when it is put away, and on Today when it has a day or two left: plan it, freeze it or decide later. Not for best-before dates, the freezer or less than 10 g. Food frozen at home has no date, and the app asks for one when it comes out | 280 g of chicken until Saturday, no meal | new, Jan 1 |
| 9e. A little more or less of a cooked pot goes into the later meals by itself: more to the nearest first, less off the last one, each by 10% at most. The same for a small rest of a pack once its date is known, if nothing stays over. Only if every day still meets its targets and nothing has to be bought, thawed or cooked. It is said with Undo, and not done again after Undo. Today's meals stay as they are | 215 g of lentils for two meals of 100 g: 110 g tomorrow, 105 g the day after | new, Jan 1 |
| 9f. "Plan it" first shows where such food can stand in for something similar with the same kcal: rice, lentils, chicken and other food that can be cooked ahead. Only if the day does not get further away from its targets, and the food it replaces does not go off instead. Nothing is changed without a tap. For all other food Claude can be asked | 60 g of dry lentils instead of 50 g of rice | new, Jan 1 |
| 9g. A small rest of a pack or box after the last meal that uses it is used up in the same way, also after shopping and when a plan by Claude is accepted. After a change by hand it is only offered on the meal. Undoing the plan undoes both | 105 g at home, 100 g planned: 105 g | new, Jan 1 |
| 9h. More than that stays a spare box. "Plan it" can share it between the later meals that use the food anyway, each in proportion, and says which day is then over its targets | 45 g over, meals of 100 g and 50 g: 30 g and 15 g more | new, Jan 1 |
| 9d. Red is only for food past its use-by date. A meal planned after the date says so itself, and the pantry says once how many there are | Salmon until Saturday, planned for Monday | new, Jan 1 |
| 10. Emergency packs are never planned | Two packs of chicken in the freezer | Marco's wish |
| 10b. A cooking task that says how much it cooks needs food for all of it on its day. Meals on that day after it, and later ones while it keeps, eat from that pot. Without an amount only what planned meals need counts | Four portions of soup on Friday, two of them planned: the list has food for four | new, Dec 27 |
| 10c. The same for a task that turns cooked food from a box into something else, if that is a recipe of its own and the task says how much. The box is then not reported as food without a meal. It is again when the task is removed, not needed or its day is over. Once it is made and weighed, the box is empty and the new food is in the pantry | Three portions of stew for eight pies on Saturday: no question about the stew | in tests, Jan 2 |
| 11. Oil and spices only have "have it", "low" or "empty" | Olive oil: empty, so it is on the shopping list | yes |

## Cooked food
| Rule | Example | Used |
|---|---|---|
| 12. Every batch has its own factor | Lentils 100 g dry gave 210 g. Another batch gives something else | yes |
| 13. No box: the meal is cooked fresh, so its ingredients are needed. If the plan only gives the cooked weight, the raw weight is estimated from the last batch and marked with ~ | Seared salmon: 150 g raw salmon. Squash: ~250 g raw, and 900 g are there | yes |
| 14. Planning: a box that holds up to 10% less than planned is enough. If more is missing, the rest is under "to cook" | Tonight: 110 g cooked instead of 120 g | yes |
| 15. Eaten: if there was a box, the meal took what was in it and nothing else. If more than 10% was missing, the app says so. A corrected amount changes the macros; the dry or raw food only changes when a batch is weighed | 120 g planned, the box had 50 g: 50 g eaten, dry lentils unchanged | in tests |
| 16. Cook once, eat twice: a meal can also cook food for later meals. Stored is only that it does. How much is worked out from those meals. If a meal cooks the same food anyway, the app offers it | Salmon dinner: 300 g into the pan, 150 g of it for lunch tomorrow. Afterwards the rest is weighed: 120 g | yes |
| 17. If the last planned meal leaves 10% or less of what it took in a box, the app asks whether the box is empty: when planning, while cooking and after eating. It never decides that itself | Lentils: 100 g in the box, 97 g planned, 3 g left over on paper | yes |
| 18. A mixed dish is counted in portions, not by the raw weight of its main ingredient | Soup: 2 portions, 1000 g cooked. A meal takes 1 portion, 500 g | in tests |
| 19. If something else than the recipe went into a pot, that is taken off the pantry and counted in the macros. A leftover comes out of its box. Without such a list the recipe counts | Soup with 350 g turkey and the rest of the roast chicken instead of 300 g chicken | in tests |
| 20. Cooked with a meal for later ones and not weighed: once the meal is ticked, the app asks for the rest. Putting it away makes a box in dry or raw weight, and its ingredients come off the pantry. The cooked weight stays unknown | 150 g dry lentils in the pot, 60 g for tonight: a box with 90 g dry, 150 g less in the cupboard | in tests |
| 21. More of a raw or dry food in the pan than planned, by over 10%: the plate stays as planned, and once the meal is ticked the app asks for the rest. Its box belongs to the component made of that food. If there is none, or several, the app adds a plain one ("Cooked trout fillet") without fridge days, so it asks for the date | 200 g trout in the pan, 130 g planned: 130 g eaten, a box with 70 g raw | in tests |

## Shopping trips
| Rule | Example | Used |
|---|---|---|
| 22. A trip is a shopping task in the plan. What is missing goes on the last trip before the meal that needs it, so fresh food is bought late. Extras and what runs low go on the next trip | Trips on Saturday and Tuesday: salmon for Wednesday is on Tuesday's list | new, Jan 1 |
| 23. A trip with a time covers the meals after it. Without a time it covers dinner that day and everything later | Trip on Saturday: dinner yes, lunch no | new, Jan 1 |
| 24. Food for a pot has to be there when the pot is cooked, not when it is eaten | Lentils for Thursday, cooked on Monday: on a trip before Monday | new, Jan 1 |
| 25. What stays of a pack is enough for the next trip, unless it does not keep that long once opened | 400 g needed from a pack of 1000 g, 300 g more after the next trip: one pack | new, Jan 1 |
| 26. If no trip comes in time, the list and the meal say so. Without any trip there is one list, as before | Bell pepper for today, the trip is tomorrow | new, Jan 1 |
| 27. A trip is done when everything on its list is bought, or when Marco says so. One of a past day is asked about, and its food counts as missing until then | "Did you go shopping on Tue 29 Dec?" | new, Jan 1 |
| 28. Food without a pack is bought in whole pieces where the weight of one is known, rounded up. The tenth part of a piece too little is still enough | 240 g bell pepper, one weighs 160 g: 2 pc | new, Jan 1 |
| 29. Such food is also shown in pieces at home, and can be counted in pieces or grams | 320 g bell pepper, one weighs 160 g: 2 pc | new, Jan 2 |
| 30. Food in slices, such as bread, is bought by weight or pack, never by the slice | 120 g bread, a slice weighs 40 g: 120 g | new, Jan 2 |

## Computing time
From a cold start on the Mac, middle of 21 runs with real data, before and after Claude's old changes are only read when somebody opens the list:
- Pantry: 6.1 → 4.1 ms
- Week: 6.4 → 4.0 ms

Cloudflare is slower than the Mac. Its figures are in `docs/roadmap.md`.

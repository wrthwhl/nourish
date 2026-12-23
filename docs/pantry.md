# How the pantry is calculated

The rules in plain words, with made-up examples. Code: `shared/stock.ts`.
Only counts, purchases and weighed batches are stored. Everything else is calculated from them.

"Used" means: switching the rule off changes something in the real data (9 backups from Dec 22 and 23).

## What is left
| Rule | Example | Used |
|---|---|---|
| 1. Left = last count, minus what was eaten or cooked since | Milk: 1000 g counted, two coffees with 100 g each, 800 g left | yes |
| 2. Only meals ticked as eaten come off | Dinner tonight needs 150 g salmon. It stays until "Eaten" | yes |
| 3. Counted and eaten on the same day: the time decides. A meal ticked late counts from its usual time, and the app shows both possible amounts | Quark counted at 14:00, smoothie eaten at 10:00: the smoothie is already in the count | yes |
| 4. Cooking a batch takes its ingredients off | 1000 g raw squash became 600 g roasted | yes |
| 5. A box weighed up to 2 hours after a meal still counts as the source of that meal | Made up: lentils weighed at 19:30, dinner eaten at 19:00 | not so far |
| 6. Counting one pack fixes the other packs of that food at what is left of them | Two packs of milk | when counting |
| 7. Counts older than 4 weeks are moved forward, so the calculation does not grow | | not so far |
| 8. A meal can be marked as "already in the count" | Replaced by rule 3 | no longer |

## Which pack or box a meal uses
| Rule | Example | Used |
|---|---|---|
| 9. The earliest use-by date first | Kefir until Dec 24 before kefir until Dec 31 | yes |
| 10. Nothing is planned after its use-by date | Squash until Dec 26 is not used for Dec 27 | yes |
| 11. Emergency packs are never planned | Two packs of chicken minifilet in the freezer | Marco's wish |
| 12. Oil and spices only have "have it", "low" or "empty" | Olive oil: empty, so it is on the shopping list | yes |

## Cooked food
| Rule | Example | Used |
|---|---|---|
| 13. Every batch has its own factor | Lentils 100 g dry gave 210 g. Another batch gives something else | yes |
| 14. No box: the meal is cooked fresh, so its ingredients are needed | Seared salmon: 150 g raw salmon | yes |
| 15. The box holds up to 10% less than planned: that is enough | Tonight: 108 g cooked instead of 119 g | yes |
| 16. The box holds even less: the rest comes off the dry or raw food, without saying so | Test: 60 g planned, box holds 30 g. The app takes 30 g dry lentils off, although nobody cooked them | **wrong** |
| 17. The box was counted after the meal: nothing more is taken off | | not so far |
| 18. Planned in cooked grams and no box: prep estimates the raw weight from the last batch, the shopping list says "raw weight unknown" | Squash on Dec 27: prep says 235 g raw, the shopping list does not know | **contradicts itself** |



## Computing time
A pantry page from a cold start on the Mac takes 5.7 ms: calculation 2.0, list of Claude's changes 2.0, reading 1.6, the rest 0.1. So the calculation is not the main cost. The list of Claude's changes costs as much and is folded away on the screen.

## Proposal, Marco decides
1. **One rule for boxes instead of 15 to 17 when a meal is eaten:** if there was a box, the meal took what was in it, never dry or raw food on top. The app shows "the box had 60 g, 119 g planned", and whoever cooked more corrects the amount. When planning, a missing part above 10% still shows up under "to cook".
2. **Remove 8.** Nothing uses it any more.
3. **One estimate for 18:** the shopping list uses the same "about 235 g raw" as prep.
4. **Load Claude's changes only when the list is opened.** Open suggestions stay where they are.

All other rules stay: each one is used or was Marco's wish.

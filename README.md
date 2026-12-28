<p align="center"><img src="graphics/bowl.svg" width="110" alt=""></p>

# Nourish

A kitchen app for one person who cooks in batches: recipes, a weekly plan, the pantry, prep sessions and a food log. It runs on the phone, works without internet, and Claude can read and change the plan through a connector.

I made it for my own kitchen, and it is what I cook with.

<p>
  <img src="docs/images/today.png" width="24%" alt="Today: energy so far, the next meal, and what to cook, reheat and add at serving">
  <img src="docs/images/cook.png" width="24%" alt="Cook mode: one step at a time, the amount in large type and the next step in sight">
  <img src="docs/images/ask.png" width="24%" alt="Talking to Claude: a smaller meal, with old and new amounts and what it does to the day">
  <img src="docs/images/shopping.png" width="24%" alt="The shopping list by section, worked out from the plan and the pantry">
  <img src="docs/images/week.png" width="24%" alt="The week: meals, and bars against the targets of each day">
  <img src="docs/images/pantry.png" width="24%" alt="The pantry: cooked food in boxes, with dates and what still needs it">
  <img src="docs/images/log.png" width="24%" alt="Looking back: averages against the targets, week by week">
  <img src="docs/images/recipes.png" width="24%" alt="Recipes in dark mode, each with a small drawing worked out from its ingredients">
</p>

*All data in the pictures is made up.*

## Try it

**[Open the demo](https://nourish-demo.wrthwhl.workers.dev/stories)** and pick one of six short stories, such as shopping or cooking dinner. The whole app runs in your browser with a made-up kitchen: no account, and what you change stays on your device.

**[Tell me what you noticed](https://github.com/wrthwhl/nourish/issues/new?template=feedback.yml)**, good or bad. AI agents can review it too: give yours the address `https://nourish-demo.wrthwhl.workers.dev/llms.txt`.

To run it on your own computer, you need Node 24 or newer.

```bash
npm ci
npm run demo
```

Then open http://localhost:3043, best in a narrow window. The demo kitchen is new on every start, and nothing you change is kept. The Claude button works there too, without a key: a made-up Claude logs "150 g quark" and suggests half of a meal.

## What is interesting about it

- **Nothing is stored twice.** Macros, the shopping list and what is left in the pantry are calculated from counts, purchases and eaten meals. [The pantry rules in plain words](docs/pantry.md)
- **What cannot be counted is named.** An ingredient without values is listed under "Not counted" and the total becomes "≥ 2071 kcal". It is never treated as zero.
- **Cooked food is weighed.** 240 g of dry lentils never weigh the same twice after cooking. Each batch keeps its own factor, so a box in the fridge shows cooked grams while the macros stay right.
- **Claude suggests, a person decides.** The [MCP](https://modelcontextprotocol.io) connector uses the same functions as the app. Claude's own ideas wait for a yes, every change it makes can be undone, and version checks stop it from overwriting newer data.
- **Facts are code, judgement is Claude.** Macros, stock and dates are calculated. Whether a swap or a leftover makes sense is asked. [More below](#talking-to-claude)
- **It works in a shop without reception.** The installed app opens with a copy of the data. Ticks and logged food wait on the phone and are sent later, and sending them twice counts once.
- **Reminders without a push service in between.** The app encrypts and signs web push messages itself, tested against the example in RFC 8291.

## Talking to Claude

A button on every page, also while cooking: tap it and say "I had two plums", "leave out the lime" or "what could I have instead?". Claude knows which page or cooking step is open. It never listens before the tap.

- **What you say is saved, what it thinks is suggested.** Food you ate, counts, purchases and a change you ask for are saved at once, with Undo. Claude's own ideas, changes to more than one meal, targets and rules wait for a yes. That is decided in the code, not only in the instructions.

- **Tried out before you see it.** The app applies a change to a meal without saving and checks it: does the food exist, do the steps fit the amounts? If not, Claude gets the reason and can correct itself.
- **The phone can be locked meanwhile.** Each round of the conversation is stored and has its own alarm in the Durable Object. A change and what Claude is told about it are saved in one step, so a restart in between saves nothing twice.
- **It speaks up, but rarely.** After a change the app compares the next days with before: a day off its targets, food to use up, a meal that lacks food. That costs nothing. Claude is only asked if something is new, at most five times a day, and if it does not matter nothing is shown.
- **The costs have an end.** Before each request the app sets aside the most it can cost, and stops at a monthly limit. A request whose answer got lost is never sent again by itself.
- **Health data stays out.** Supplements and medicines are not part of what Claude gets, and a message that names one from the list is refused.

The first version could only change one meal. I tested it on 12 real situations from my kitchen, and judged 28 answers without knowing which model wrote them. None was wrong. Claude Sonnet was about as good as Opus at half the price, so the app uses Sonnet: usually about 8 seconds and 3 cents a question. In the last run 34 of 36 answers passed the automatic checks. The code is in `server/talk.ts` (the conversation), `server/talk-tools.ts` (what it can do), `server/purse.ts` (costs) and `test/ai/` (the tests, without my cases).

For listening I compared the phone's browser with Whisper on Cloudflare, with English sentences full of German food names: 6 of 12 right against 11 of 12, so Cloudflare listens.

## How it is built

TypeScript throughout, with few dependencies: [Hono](https://hono.dev) for the API, [Zod](https://zod.dev) for the shape of every record, SQLite for the data and [Preact](https://preactjs.com) for the screens.

| Folder | What is in it |
|---|---|
| `shared/` | The rules: amounts, macros, stock, prep, reminders. Pure functions, used by server and phone |
| `server/` | Database, API, connector, login and push messages |
| `web/` | The phone screens and the service worker |
| `test/` | Tests, also run inside Cloudflare's own engine |

The same code runs on a normal computer with a database file, and on Cloudflare as a Worker with one Durable Object. There the login is Cloudflare Access, and the app checks it again itself: if a setting is missing, it refuses everyone.

```bash
npm test                  # type check and tests
npm run test:cloudflare   # the same tests in Cloudflare's engine, plus login and connector
```

### Your own copy

`npm start` runs it on http://localhost:3040 with an empty database in `data/`. That version has no login, so keep it on your own computer.

For Cloudflare, copy `wrangler.jsonc` to `wrangler.live.jsonc`, fill in your address, Access team, app id and email, and run `npm run deploy`. Talking to Claude is optional and needs your own key for the Claude API: `scripts/claude-key.ts` hands it to Cloudflare. Without one the button does not appear. Speech needs Cloudflare's `ai` binding, without it you type. It is made for one person in Switzerland: time zone, wording and the shop (Migros) are fixed in the code, and the connector calls its owner Marco.

## How it came to be

The first version was built in five days in December 2026 with [Claude Code](https://claude.com/claude-code). I decided what the app should do, tried every stage in my kitchen and corrected the course. Claude wrote the code. The [spec](docs/spec.md), the [roadmap](docs/roadmap.md) and [the instructions for Claude](CLAUDE.md) are all here, and so is the commit history. Private data was removed from that history before publishing, so a few old commits look smaller than they were.

## License

[MIT](LICENSE)

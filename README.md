<p align="center"><img src="graphics/bowl.svg" width="110" alt=""></p>

# Nourish

A kitchen app for one person who cooks in batches: recipes, a weekly plan, the pantry, prep sessions and a food log. It runs on the phone, works without internet, and Claude can read and change the plan through a connector.

I made it for my own kitchen, and it is what I cook with.

<p>
  <img src="docs/images/today.png" width="19%" alt="Today: the next meal, with what to cook, reheat and add at serving">
  <img src="docs/images/week.png" width="19%" alt="The week, with a change suggested by Claude waiting for an answer">
  <img src="docs/images/cook.png" width="19%" alt="Cook mode: one step at a time with a timer">
  <img src="docs/images/ask.png" width="19%" alt="Ask Claude: a smaller lunch, with old and new amounts, new steps and what it does to the day">
  <img src="docs/images/log.png" width="19%" alt="Looking back: averages against the targets">
</p>

*All data in the pictures is made up.*

## Try it

Needs Node 24 or newer.

```bash
npm ci
npm run demo
```

Then open http://localhost:3043, best in a narrow window. The demo kitchen is new on every start, and nothing you change is kept. "Ask Claude" works there too, without a key: a made-up Claude suggests half of everything.

## What is interesting about it

- **Nothing is stored twice.** Macros, the shopping list and what is left in the pantry are calculated from counts, purchases and eaten meals. [The pantry rules in plain words](docs/pantry.md)
- **What cannot be counted is named.** An ingredient without values is listed under "Not counted" and the total becomes "≥ 2071 kcal". It is never treated as zero.
- **Cooked food is weighed.** 240 g of dry lentils never weigh the same twice after cooking. Each batch keeps its own factor, so a box in the fridge shows cooked grams while the macros stay right.
- **Claude suggests, a person decides.** The [MCP](https://modelcontextprotocol.io) connector uses the same functions as the app. Claude's own ideas wait for a yes, every change it makes can be undone, and version checks stop it from overwriting newer data.
- **Facts are code, judgement is Claude.** Macros, stock and dates are calculated. Whether a swap or a leftover makes sense is asked. [More below](#asking-claude-about-a-meal)
- **It works in a shop without reception.** The installed app opens with a copy of the data. Ticks and logged food wait on the phone and are sent later, and sending them twice counts once.
- **Reminders without a push service in between.** The app encrypts and signs web push messages itself, tested against the example in RFC 8291.

## Asking Claude about a meal

No lime at home, only 15 minutes, or a big lunch: "Ask Claude" on the meal page or in cook mode suggests other amounts, foods and steps for that one meal. The recipe stays as it is.

- **Tried out before you see it.** The answer has a fixed shape. The app applies it without saving and checks it: does the food exist, do the steps fit the amounts, do the numbers in the text match? If not, Claude gets the reason and one more try.
- **Nothing changes without a yes.** You see old and new amounts and what it does to the day, then accept, decline or write back.
- **The phone can be locked meanwhile.** The question is stored and asked in the background, on Cloudflare by the Durable Object's alarm.
- **The costs have an end.** Before each question the app sets aside the most it can cost, and stops at a monthly limit. A question whose answer got lost is never sent again by itself.
- **Health data stays out.** Supplements and medicines are not part of what Claude gets, and a question that names one from the list is refused.

I tested it on 12 real situations from my kitchen before it went into the app, and judged 28 answers without knowing which model wrote them. None was wrong. Claude Sonnet was about as good as Opus at half the price, so the app uses Sonnet: usually about 8 seconds and 3 cents a question. In the last run 34 of 36 answers passed the automatic checks. The code is in `server/ask.ts` (one question), `server/asks.ts` (storing, background, costs) and `test/ai/` (the test, without my cases).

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

For Cloudflare, copy `wrangler.jsonc` to `wrangler.live.jsonc`, fill in your address, Access team, app id and email, and run `npm run deploy`. "Ask Claude" is optional and needs your own key for the Claude API: `scripts/claude-key.ts` hands it to Cloudflare. Without one the button does not appear. It is made for one person in Switzerland: time zone, wording and the shop (Migros) are fixed in the code, and the connector calls its owner Marco.

## How it came to be

The first version was built in five days in December 2026 with [Claude Code](https://claude.com/claude-code). I decided what the app should do, tried every stage in my kitchen and corrected the course. Claude wrote the code. The [spec](docs/spec.md), the [roadmap](docs/roadmap.md) and [the instructions for Claude](CLAUDE.md) are all here, and so is the commit history. Private data was removed from that history before publishing, so a few old commits look smaller than they were.

## License

[MIT](LICENSE)

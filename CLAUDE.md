# Nourish

Marco's kitchen app. What it should do and what is decided: `docs/spec.md`.

## Rules
- Build one stage at a time and ask Marco before starting the next.
- Nothing is stored twice. Macros and views are calculated. If something cannot be counted, name it; never treat it as zero.
- The cooking factor (cooked / dry or raw weight) varies per batch. Never make it a constant.
- Data changes: show Marco first, save after his OK, never delete without asking. Use the connector or API, not SQL, so version checks apply.
- Never invent nutrition values. Leave them empty and name the source of those you add.
- There is no login yet. Do not expose the app outside the home network.
- Wording in the app: short, plain, metric. Phone first, big tap targets.

## Where things are
- `shared/schema.ts`: the shape of every record. Start here for data changes, then `server/schema.sql`.
- `shared/amounts.ts`, `shared/macros.ts`: scaling, units, macros.
- `server/db.ts`: all reading and writing. `server/app.ts` (API) and `server/mcp.ts` (Claude connector) only call it.
- `web/src/`: phone screens (Preact).

`server/schema.sql` only creates missing tables. Changing an existing table needs a migration step, which does not exist yet.

## Commands
- `npm test`: type check and tests
- `npm run build`: builds the screens into `web/dist`
- `npm start`: runs the app on http://localhost:3040 with `data/nourish.db`
- `npm run dev` with `npm run dev:web`: same, with live reload of the screens
- `node scripts/load.ts <file.json> <url>`: adds new records from a draft file, skips existing ones

Settings (environment): `DB_FILE`, `BACKUP_DIR`, `PORT`, `BIND`, `HOSTS` (names the app answers to, comma-separated).

## The real app


# Ultrasuoni tracker (Apps Script backend + website)

> **Moved 2026-12-18:** the website (`site/`), the Cloudflare worker (`worker/`), `wrangler.jsonc` and `tests/worker.test.js` now live in the soundClaudio hub repo (github.com/mrc107/soundClaudio, local `../`), with their history. Deploy the site from there with `npx wrangler deploy` (worker name `djadmin`, same URL). This repo keeps the Apps Script backend (`clasp push` / `deploy-tracker`). References to `site/` and `worker/` below now mean the hub's copies.

Bound to the "Ultrasuoni tracker" Google Sheet. clasp links this folder to the script (`.clasp.json`).

| File | What |
|---|---|
| `Code.js` | Gmail sync → Links tab, Inbox API (`api_*`) |
| `Api.js` | the single backend entry point `doPost` (key + allow-list); `doGet` only prints "trackClaudio backend" (older deployments print "djAdmin backend" until redeployed) |
| `tracker.js`, `totali.js` | Tracker view and weekly totals |
| `worker/index.mjs`, `wrangler.jsonc` | Cloudflare worker: checks the Access login, adds the API key |
| `Parse.js` | pure parsing helpers (`P.*`), tested with `node --test` |
| `schema.js` | the tables' columns defined once (`SCHEMA`: Links, Releases, `_processed`, `_jobs`), JSON block read by tests and the future Python port |
| `backfill.js`, `backfill_gs.js` | "Load one more month" (Settings button): pure rules `B.*` + JSON fixtures in `tests/fixtures/backfill/`; the Google adapter (`api_backfillState`, `api_backfillStep`, `api_backfillPreview`). See `docs/backfill.md` |
| `orders.js` | "ordino" mails → Releases rows (pure planner `O.*` + Apps Script glue), called by `syncInbox` |
| `site/` | the website (plain static files): `index.html` Inbox/Tracker, `arrivals.html`, `totals.html` |
| `arrivals.js` | Arrivi backend: confirm the box, pick the Discogs release, add to Discogs, digital-version links |
| `tests/` | Node tests (parsing, totals, worker, API) |

## Workflow
1. Solo project, keep admin light. Docs and small safe fixes: `node --test`, commit straight to `master`, push.
   Use a branch + PR only for changes that could break the live app or touch Gmail/Sheet/Discogs writes.
   Open an issue only for bugs and features worth remembering, not for chores.
2. After merge: `/deploy-tracker` (or `clasp push` then `clasp deploy -i <deploymentId> -d "…"`).
   Always `-i`: a plain `clasp deploy` makes a new deployment with a new URL.
   Web-app deployment ID: `AKfycbwVvPjJ7B7nYQiN4-gabVhafaygwxbD5vVEurJSV1xBW6JKjyUqEDaf7F4jPiBmygLH`.
3. `.claspignore` keeps `.claude/`, `tests/`, docs and `.mcp.json` out of Apps Script.

## Rules
- Nothing sends email, changes labels or writes the Sheet except Marco's own button presses, with two exceptions Marco asked for on 2026-12-21:
  - `orders.js` (`logOrdersToReleases_`, run by `syncInbox` every 30 min): Marco's sent "ordino" mails → Releases rows (status `ordered`) + `_processed`. Forward-only, fills empty cells only, never touches `removed` rows. Tests: `tests/orders.test.js`.
  - Cloud scheduled task "Ultrasuoni tracker daily sync" (claude.ai/code/routines/trig_01GFeuF12uGMCudYrhNZdw3B, 21:00 Europe/Rome, Gmail + Sheets connectors): promos, lists and totali reconciliation, same rules as the `ultrasuoni-records` skill. Both share `_processed`, so no message is handled twice.
  - Writing rows: never `append_values` through the Sheets connector (on 2026-12-21 it inserted rows ABOVE the header); find the last row and write an exact range.
- New writes that happen ONLY on Marco's button press (no trigger): Settings "Load one more month" (`backfill_gs.js`) adds Links rows (promos of label `_us/z_general`), Releases orders (same rules as `orders.js`) and one `_jobs` row per month (the cloud task parses the "nuovo totale" mails), after copying Links and Releases to hidden `_bak_` tabs; `api_backfillPreview` reads only; Inbox buttons (Order/Wishlist/Skip/Reopen) remove `_us/z_general` from a thread when all its links are decided and put it back on reopen (only where `Links.zg_removed = yes`). The 30-min sync is unchanged. Nothing here is deleted or sent.
- Table columns come from `schema.js` (`linkCols_()` reads `SCHEMA.Links` lazily, so Apps Script's file load order does not matter); add a column at the END only. Rules that will move to the Python app stay in pure modules with JSON fixtures, Google calls in thin adapters.
- Releases status only moves forward: promo < wishlist < ordered < shipped < arrived < paid < collected.
- Discogs token lives in Script Properties (menu Arrivals → Set Discogs token…), never in code or cells.
- Never force a Discogs match: preselect only when exactly one vinyl release has that exact catno.
- Labels are not made here: labClaudio (`labClaudio/arrivals/arrivals.py run` in the soundClaudio hub, `../labClaudio`) on the Mac.

## Sheet formats (issue #21)
`sheetformats.js` holds idempotent setup functions (`fmt_applyAll`, run by hand on a COPY of the sheet, never by trigger or API): colours per status, price number formats, frozen key column, Totali flag for |diff| >= 1 EUR, status dropdown = `ARR.ORDER` + `removed`, one Arrivals action word `FIX MANUALLY`. Hand-made conditional-format rules are kept (only FMT's own status/FIX/diff rules are replaced). Missing tabs/columns are skipped silently; verify real headers and status values on a copy first. Tests: `tests/sheetformats.test.js`.

# Shared test fixtures (language-neutral)

These JSON files describe what the tracker's pure rules do today. They are the contract for a later Python port:
**a Python port must replay these files and produce the same `expect` values.**

| Folder | Rules | JavaScript source |
|---|---|---|
| `backfill/` | "Load one more month" rules | `backfill.js` (`B`) |
| `parse/` | link extraction, URL ids, link kinds, promo/order text rules, thread keeping | `Parse.js` (`P`) |
| `orders/` | order planning, release keys, subject parsing | `orders.js` (`O`) |
| `labels/` | the `_us/z_general` label decision (`B.threadLabelAction`) | `backfill.js` |

## Format

One file per function, named after it:

```json
{"fn": "extractUrls", "cases": [
  {"name": "what the case shows", "args": [ ...positional arguments... ], "expect": ... }
]}
```

`args` is the list of positional arguments (the case "input"), `expect` the return value (the "expected" output). Only JSON types are used. A function must not change its arguments (the replay tests check this).
Nothing here is real data: artists, titles, shops and links are invented.

## How they are made and replayed

- `parse/`, `orders/`, `labels/` are **generated** from the inputs written in `scripts/gen-fixtures.js`, by running the current JavaScript; `expect` is whatever the code returns, so they record real behaviour, including quirks (see below).
  - `node scripts/gen-fixtures.js` (same as `--check`, the default) regenerates in memory, compares with the files on disk, lists differing files and exits 1. It writes nothing. `tests/fixtures_generator_check.test.js` runs it, so a behaviour change fails `node --test` until the fixtures are regenerated on purpose.
  - `node scripts/gen-fixtures.js --write` rewrites the files. Do this only when a rule was meant to change, and review `git diff`: a changed `expect` is a changed rule.
- `backfill/` is hand-written.
- Replay in JavaScript: `tests/backfill.test.js`, `tests/fixtures_replay_parse.test.js`, `tests/fixtures_replay_orders.test.js`, `tests/fixtures_replay_labels.test.js`. Run everything with `node --test`.

## Known quirks recorded as they are (a port must copy them, or fix both sides together)

- `extractUrls` with `?utm_source=..&id=5` gives `...?&id=5` (the `?` stays, followed by `&`).
- `O.planOrders` writes `ordered` into the `values` of the existing rows it is given (in-memory only; the replay does not check argument mutation for it).
- `guessCatno("Nova 2026")` reads a word plus year as a catalogue number (`NOVA2026`).

## Not portable (use Google services)

`zgLabels_`, `syncThreads_`, `logOrdersToReleases_`, `confirmWebOrders_` and the other `*_` glue in `Code.js`, `orders.js`, `backfill_gs.js`. Their decisions live in pure functions that ARE fixtured (`B.threadLabelAction`, `O.planOrders`). `cartUrl` is pure but takes an injected `getText(url)` function, so it is not fixtured as JSON.

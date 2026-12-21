# Load one more month (Settings button)

Status: backend written on branch `backfill`, not deployed, never run against the live Gmail/Sheet. Review fixes applied (shared-thread label, paging overlap, 60 s budget, already-ordered promos, backup + preview, text dates, skipped threads, skipped orders).

## What the button does

Each press loads ONE more month of history, going backwards. The first press covers the month before "today minus 21 days" (the 30-min sync already covers the last 21 days). The next press covers the month before that, and so on. The position is `loadedBack` (a day), kept in Script Property `BACKFILL_STATE`.

For the month `from .. to` (Gmail `after:from before:to`, `to` excluded) it does three things, in this order:

1. **Promos**: mails from the configured shops in threads that carry the Gmail label `_us/z_general` (and not "totale" mails). They become Inbox cards (Links rows), same fields as the 30-min sync (`ingest_`). A link already in the sheet is never added again; if it shows up in another thread, that thread id is added to the existing row. Genres come from the `_us/z_general/.house` style sub-labels. Cards start `open`, except promos Marco already ordered: like `ingest_`, a card whose thread has an "ordino" mail of Marco's, or whose link is quoted in one, is added as `ordered` with the note `you already replied "ordino" in this thread` or `ordered via email: <subject>`. The "ordino" mails are searched once per call (`orderedSets_(query)`): sent mails to the mail-order shops from the month's `from` to `to` + 60 days (`B.markOrdered`, `B.addDays`).
2. **Orders**: Marco's sent "ordino" mails to mail-order shops in that month go into Releases through `O.planOrders` (same rules as `orders.js`, same `_processed` log, so nothing is handled twice).
3. **Totali**: the month's "nuovo totale" mails are NOT parsed in code. One row is added to the `_jobs` tab (see below) and the AI cloud task handles it later.

The website calls `api_backfillStep` again and again until it answers `finished: true`. Each call does about one minute of work (`BF.BUDGET_MS = 60 s`; it stops starting new pages when the next one might not fit), so the site calls more often, the lock is held only briefly and no proxy in between has to wait minutes and returns a human message such as `Promos 30 Oct-30 Nov: 70 threads read, 23 new cards`. Closing the browser in the middle is fine: the next press continues where it stopped.

Paging: Gmail pages are read by offset, and a thread can leave the label between two calls (an Inbox Skip/Order removes `_us/z_general`), which would shift everything. So every page after the first starts `BF.OVERLAP` (10) threads early (`search(q, max(0, offset-10), 50 + overlap)`) and only the NEW positions count toward the offset. Re-reading never duplicates (Links by id, orders by `_processed`). Drift of up to 10 threads between two calls is covered.

A promo thread that throws while being read (`getPlainBody`, parsing) is skipped, counted (`skippedThreads`, shown in the message) and never blocks the run.

If the `Releases` or `_processed` tab is missing, the orders phase is skipped: the month still counts as loaded, but the final message says `orders SKIPPED` and `BACKFILL_LAST` has `ordersSkipped: true`.

API (all in the allow-list of `Api.js`):

- `api_backfillState()` -> `{loadedBack, job: null | {from, to, phase, offset}, last: null | {at, added, orders, ordersSkipped, skippedThreads, backup, message}}`
- `api_backfillStep()` -> `{state: <same shape>, finished, message}`
- `api_backfillPreview()` -> `{from, to, promoThreads, newCards, alreadyOrdered, ordersToLog, ordersUpdates, capped}`: what the NEXT month would do, with NO write at all (no cards, no Releases rows, no log, no property, no new tab; the saved position does not move). It reads at most 150 promo threads and 100 order threads (`capped: true` when it hit either limit, so the real numbers are higher). `newCards` = promo links not yet in Links, `alreadyOrdered` = how many of them would be added as `ordered`, `ordersToLog` / `ordersUpdates` = new Releases rows / status updates the orders phase would do (plan sizes of `O.planOrders`, via the `dryRun` option of `logOrdersToReleases_`). If a run is open it describes that run's month. Press it before the first real "Load one more month".

## Backups

When a month's run starts (new run counters), before any write, the `Links` and `Releases` tabs are copied (`copyTo`) to hidden tabs `Links_bak_<month from>` and `Releases_bak_<month from>` (e.g. `Links_bak_2026-10-30`; a retry of the same month reuses them, so they never pile up). The message of the first step and the final message name them; `BACKFILL_LAST.backup` keeps the names. Unhide a tab from the sheet's "All sheets" list to restore from it. Nothing deletes them: delete old ones by hand when you are happy. If the copy fails, the run stops before writing anything.

Files: rules in `backfill.js` (pure, fixtures in `tests/fixtures/backfill/`), Google calls in `backfill_gs.js`, columns in `schema.js`.

## Label _us/z_general

On every Inbox button press (Order, Wishlist, Skip, Reopen; NOT in the 30-min sync):

- when every link of a thread is decided (`skipped`, `ordered` or `wishlist`) and the thread still has the label, the label is removed and the thread's Links rows get `zg_removed = yes`;
- when a link of such a thread is reopened, the label is put back, but only if a row of that thread has `zg_removed = yes` (so threads that lost the label some other way are left alone), and the flag is cleared.
- A link can sit in several threads. All threads of the pressed link are looked at FIRST (what to do with each label is decided before any flag changes), then the labels are changed, then the flags: skip puts the label off every thread whose links are all decided; reopen puts it back on every thread that has a `zg_removed = yes` row. Known limit: the flag is per link, so if a link sits in two threads and Marco took the label off one of them by hand, a later reopen of that link puts it back on that thread too (the other thread's flag cannot tell the two cases apart).

A missing label or thread is skipped silently. The existing archive rule is unchanged.

## The `_jobs` tab

Created on first use, header from `schema.js` (`SCHEMA._jobs`):

| column | meaning |
|---|---|
| `id` | `totali-<from>-<to>`, unique; a second press of the same month never adds a second row |
| `kind` | `totali` (the only kind today) |
| `from`, `to` | `YYYY-MM-DD`; search Gmail `after:from before:to` (`to` excluded) |
| `status` | `pending` -> `done` (set by the cloud task) |
| `created_at` | ISO time the row was added |
| `done_at` | ISO time or date the cloud task finished, empty while pending |
| `notes` | free text, e.g. what the task found or why it stopped |

Rows are written to an exact range right below the last filled row (never an insertion).

## Text to ADD to the cloud scheduled task prompt

(Task "Ultrasuoni tracker daily sync". Add this block; do not remove anything. Not applied: no cloud API was called.)

```
PENDING JOBS (_jobs tab)
After the usual daily work, open the `_jobs` tab of the Ultrasuoni tracker sheet. For every row with kind = "totali" and status = "pending":
1. Search Claudio's "nuovo totale" mails (Gmail, from Claudio's addresses, subject containing "totale") with after:<from> before:<to> (the `from` and `to` cells, YYYY-MM-DD; Gmail's before: excludes that day).
2. Reconcile each totale with the Releases tab using exactly the same rules as for today's totali (same matching, same columns, status only moves forward, filled cells are never overwritten, rows with status "removed" are not touched). Skip a mail whose message id is already in `_processed`; log each mail you handled in `_processed` (message_id, type "totale", date).
3. When all mails of the window are handled, set status = "done" and done_at = now (ISO) on that row, and put a one-line summary in notes (how many totali, how many rows changed). If something could not be matched, say so in notes and still set status "done" only if everything else is finished; otherwise leave it "pending" with the reason in notes.
Process at most 3 pending rows per run, oldest `from` first, so a long backlog never exceeds the run time. Write only exact ranges (find the last filled row first); never use append_values.
```

## Limits and things to know

- The step holds the script lock for the whole call (about a minute at most), so Inbox button presses (they wait 10 s) and the 30-min sync (it skips that run) can fail or pass while a month is loading. Press Load only when you are not working in the Inbox.
- New cards are resolved (page title, previews, deejay.de lookup) by the 30-min sync, 30 per run, so a big month fills in over a few hours.
- Gmail's date-only `after:YYYY/MM/DD` / `before:YYYY/MM/DD` mean midnight **Pacific time** (not the account's or Rome's time zone). Rome is 9 hours ahead (8 in some weeks of the year), so every window edge is shifted by about 9 h: a mail sent between 00:00 and ~09:00 Rome time on a boundary day lands in the neighbouring window. Months chain from `job.from` / `loadedBack` with the same boundary strings, so there is no gap and no overlap between two months: a mail belongs to exactly one month, just not always the Rome calendar one. (If exact Rome days ever matter, pass epoch seconds instead of dates.)
- Paging overlap covers drift of up to 10 threads between two calls (see Paging). If more than 10 already-read threads leave the label between two steps, the ones beyond can still be skipped.
- "Already ordered" is looked up in Marco's sent mails up to 60 days after the month; an order sent later than that leaves the card `open`. The sent search reads at most 300 threads.
- Web-shop confirmations found by the 30-min sync do not touch the label (that sync stays unchanged); the label moves on the next button press in that thread.

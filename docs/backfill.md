# Load one more month (Settings button)

Status: backend written on branch `backfill`, not deployed, never run against the live Gmail/Sheet.

## What the button does

Each press loads ONE more month of history, going backwards. The first press covers the month before "today minus 21 days" (the 30-min sync already covers the last 21 days). The next press covers the month before that, and so on. The position is `loadedBack` (a day), kept in Script Property `BACKFILL_STATE`.

For the month `from .. to` (Gmail `after:from before:to`, `to` excluded) it does three things, in this order:

1. **Promos**: mails from the configured shops in threads that carry the Gmail label `_us/z_general` (and not "totale" mails). They become Inbox cards (Links rows), same fields as the 30-min sync (`ingest_`). A link already in the sheet is never added again; if it shows up in another thread, that thread id is added to the existing row. Genres come from the `_us/z_general/.house` style sub-labels. Cards are always `open`.
2. **Orders**: Marco's sent "ordino" mails to mail-order shops in that month go into Releases through `O.planOrders` (same rules as `orders.js`, same `_processed` log, so nothing is handled twice).
3. **Totali**: the month's "nuovo totale" mails are NOT parsed in code. One row is added to the `_jobs` tab (see below) and the AI cloud task handles it later.

The website calls `api_backfillStep` again and again until it answers `finished: true`. Each call does at most about 4.5 minutes of work (it stops starting new pages when the next one might not fit) and returns a human message such as `Promos 30 Oct-30 Nov: 70 threads read, 23 new cards`. Closing the browser in the middle is fine: the next press continues where it stopped.

API (both in the allow-list of `Api.js`):

- `api_backfillState()` -> `{loadedBack, job: null | {from, to, phase, offset}, last: null | {at, added, orders, message}}`
- `api_backfillStep()` -> `{state: <same shape>, finished, message}`

Files: rules in `backfill.js` (pure, fixtures in `tests/fixtures/backfill/`), Google calls in `backfill_gs.js`, columns in `schema.js`.

## Label _us/z_general

On every Inbox button press (Order, Wishlist, Skip, Reopen; NOT in the 30-min sync):

- when every link of a thread is decided (`skipped`, `ordered` or `wishlist`) and the thread still has the label, the label is removed and the thread's Links rows get `zg_removed = yes`;
- when a link of such a thread is reopened, the label is put back, but only if a row of that thread has `zg_removed = yes` (so threads that lost the label some other way are left alone), and the flag is cleared.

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

- The step holds the script lock for the whole call, so Inbox button presses (they wait 10 s) and the 30-min sync (it skips that run) can fail or pass while a month is loading. Press Load only when you are not working in the Inbox.
- New cards are resolved (page title, previews, deejay.de lookup) by the 30-min sync, 30 per run, so a big month fills in over a few hours.
- Gmail's `after:`/`before:` use the account's time zone; a mail right at midnight on the boundary can land in either month.
- Paging uses offsets over a Gmail search. If a thread leaves the label (a button press in another tab) between two steps, one thread can be skipped. Re-reading a page never duplicates anything.
- Links already ordered long ago stay `open` as cards unless an "ordino" mail is within the 30-min sync's look-back (81 days): the order phase fills Releases, it does not close old cards.
- Web-shop confirmations found by the 30-min sync do not touch the label (that sync stays unchanged); the label moves on the next button press in that thread.

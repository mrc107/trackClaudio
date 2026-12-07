---
name: friday-batch
description: Reconcile Claudio's weekly "X MARCO NUOVO TOTALE" email against the Ultrasuoni tracker and propose the Sheet updates for Marco to approve.
disable-model-invocation: true
---

# Friday batch ("nuovo totale")

Procedure and parsing rules: §4 of the `ultrasuoni-records` skill. This skill adds the guard rails.

1. Find this week's totale: `from:ultrasuonirecord@gmail.com subject:totale newer_than:10d`
   (also the fastwebnet.it address). Skip message IDs already in `_processed`.
2. Parse items, `TOT` and `SPECIAL`. It is **that week's batch**, not a running balance; `SPECIAL` is what Marco pays.
   Re-sum the items and report the difference. Never fix Claudio's numbers, never guess a missing price.
3. Match each item to `ordered` rows in `Releases` (short_key, title words, artist, label, catno).
4. Hand the proposed matches to the `reconcile-checker` agent. Anything it marks uncertain stays unmatched.
5. Show Marco one table: item as written | price | matched release | confidence | proposed change,
   then the `Totali` row. Write nothing yet.
6. Only after Marco says OK in chat: write `Totali`, `Arrivals`, `Releases` (status → arrived, never backwards),
   `_processed`. Each write asks for permission (see `.claude/settings.json`); that is expected.

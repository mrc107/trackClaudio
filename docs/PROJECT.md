# Project context: the Ultrasuoni ordering pipeline

Imported from the Claude Desktop project "music collection organization" (export of 2026-12-07), minus personal contact details. This is the *why* behind the code; `README.md` is the *how*.

## Who and what
Marco, a DJ in Milan, buys vinyl from Ultrasuoni Records, a shop/distributor in Turin run by Claudio. The goal is a reliable, low-friction pipeline for the whole lifecycle:

**promo → wishlist → ordered → arrived → paid → in collection**

It should make it easy to preview promo links, order what he likes (or park it on a wishlist), see upcoming releases and when they reach the shop, and add arrived records to the Discogs collection with the right release.

## Conventions in the emails
- **Promos:** genres are in the subject; "coming <date>" is when the record reaches the shop. Gmail labels: `_us`, `ultrasuoni` (+ genre sub-labels).
- **Orders:** reply **"ordino"** in the promo thread, with the release title in the subject. Labels: `_us/_orders`, `ultrasuoni/ordini/sent`.
- **Fridays:** "X MARCO NUOVO TOTALE" is *that week's batch*, not a running balance: item shorthand + price, a "TOT" and a discounted "SPECIAL", which is what is paid.
- **Payment proof:** PayPal receipts to the shop's company name.

## Where things live
- Live tracker: Google Sheet "Ultrasuoni tracker"; the listening inbox and the Arrivi page are the Apps Script web app on it (this repo).
- Old tracker: Sheet "ordini ultrasuoni" (messy, read-only unless Marco says otherwise).
- Discogs collection exports: Drive folder "Discogs Collection".
- Retired: the first Apps Script + Gemini parser.

## Taste (for ranking promos)
Deep/dub techno, minimal, house, psychedelic house. Skip hip hop, noise, rock reissues.

## Rules
- Never send emails or change labels/sheets without Marco's OK in chat. Drafts are fine.
- Flag uncertain matches; never guess a price or force a match.
- Code: deterministic parsing first, idempotent runs, small testable modules.

## Related
- `docs/audit-2026-12-02.md`: accessibility and design audit (labels, Inbox, Crate artifact, Sheet). Its findings are tracked as board issues.

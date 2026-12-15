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
- Live tracker: Google Sheet "Ultrasuoni tracker"; the Apps Script backend is bound to it, and the listening inbox, Arrivals and weekly totals pages are the website in `site/` (this repo).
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

## How the scope grew (djAdmin = three strands)
Imported from the Dec 2026 Claude chats and project memory.

1. **Ultrasuoni ordering pipeline** (this repo today): listening inbox, orders, arrivals. Architecture chosen: Google Sheet is the store, a deterministic no-LLM script handles orders and totali on a schedule, Claude handles promo parsing and decisions on demand.
2. **Record labels** for the whole collection (about 1,477 records, Discogs user `Mrcpr`): DYMO 51×29 mm, one label per record. Standing rules:
   - BPM sources in order: Rekordbox XML, then Beatport, MusicBrainz only as a last resort; 45s tagged "slowit" also get a 33 BPM.
   - The catalogue number printed is the one of the *specific release in the Discogs collection*.
   - QR codes are generated as 300 dpi images, as high on the right as the text allows.
   - Track rows always follow record order (A before B), even without a BPM.
   - Print order should follow shelf order (30 IKEA Kallax cubes, reorganised by style and scene, one cube for recent additions).
3. **Collection download and sync app** (planned): fetch the collection from Discogs (and possibly Spotify, YouTube Music, Tidal), get tracks tagged with metadata and BPM, format priority AIFF/FLAC/MP3 320, a staging folder in Music with consistent naming. Records received from the shop are added to Discogs only after per-record approval (the Arrivi page already does this part).

No ready-made tool does a two-way Discogs ↔ streaming sync, and much of the collection (small-label dub techno, white labels) is not on streaming at all, so matching must flag uncertain results and never force them.

# Ultrasuoni tracker

A personal Google Apps Script web app that turns the promo emails from a record shop (Ultrasuoni Records) into a listening inbox, and then helps log what arrives in the box.

It is bound to a Google Sheet called **"Ultrasuoni tracker"**. There is no LLM involved: the logic is deterministic, and Gmail is only changed when you press a button.

## What it does

**Inbox** (`Code.js`, `Inbox.html`)
- Every 30 minutes `syncInbox()` reads the shop's emails from Gmail (last 21 days), keeps the genre mailings that carry one of your taste labels, plus any personal email, and extracts the preview links.
- Each link becomes one row in the `Links` tab, and its preview is resolved: Bandcamp, deejay.de, Clone, YouTube and so on.
- The web app shows the links as cards with a player and a pitch fader. Each card has three buttons:
  - **Ordina**: creates a draft reply "ordino" + the promo link in the original thread. It sends the reply only if `SEND_ORDERS` is `true`.
  - **Wishlist**: keeps the record for later.
  - **Skip**: dismisses it.
- Once every link in a thread is decided, the thread is archived in Gmail. **Reopen** undoes it, deleting the draft and moving the thread back to the inbox.

**Arrivi** (`arrivals.js`, `Arrivals.html`)
- When a box arrives, the page pre-ticks the records the tracker says are shipped, arrived or paid.
- You pick the exact Discogs release (the right pressing) for each record.
- "Aggiungi a Discogs" adds them to your collection, never above the number of copies. It then moves the `Releases` row to `collected` (status only moves forward) and logs the action in the `Arrivi` tab.

**Parse** (`Parse.js`)
- Pure helper functions (URL cleaning, link kinds, Bandcamp parsing, order text). They use no Google services, so they run in Node and are unit-tested.

## Project layout

| File | Role |
|---|---|
| `Code.js` | Inbox: Gmail sync, preview resolver, `doGet`, button actions |
| `Parse.js` | Pure parsing helpers (the `P` object), tested in Node |
| `Inbox.html` | Inbox UI |
| `arrivals.js` / `Arrivals.html` | Arrivi page and its Discogs logic |
| `appsscript.json` | Apps Script manifest: Europe/Rome, V8, web app runs as you, access `MYSELF` |
| `tests/parse.test.js` | Unit tests for `Parse.js` |
| `.clasp.json` / `.claspignore` | clasp config. Only the Apps Script sources are pushed |
| `.claude/` | Claude Code skills (`deploy-tracker`, `friday-batch`), a `reconcile-checker` agent and a test hook |

## Requirements

- A Google account with the Gmail inbox that receives the shop's emails
- The Google Sheet "Ultrasuoni tracker", with the Apps Script project bound to it
- [Node.js](https://nodejs.org) (to run the tests)
- [clasp](https://github.com/google/clasp) (to push to Apps Script)
- A [Discogs personal access token](https://www.discogs.com/settings/developers) (only for the Arrivi page)

```sh
brew install node
npm install -g @google/clasp
clasp login
```

## Setup

1. **Clone the repo**
   ```sh
   git clone https://github.com/mrc107/ultrasuoni-tracker.git
   cd ultrasuoni-tracker
   ```
2. **Point clasp at your Apps Script project.** `.clasp.json` holds the `scriptId`. For your own copy, create or open a Sheet, go to Extensions → Apps Script, and copy the Script ID from Project Settings into `.clasp.json`.
3. **Push the code**
   ```sh
   clasp push
   ```
4. **Configure the shop.** In `Code.js`, edit `CFG`:
   - `SHOP`: the sender addresses to watch
   - `TASTE_LABELS` / `NON_GENRE`: your Gmail labels for the genres you care about
   - `LOOKBACK_DAYS`: how far back to scan
5. **Run the setup once.** Open the Sheet and reload it. An **Inbox** menu appears, and you choose **Inbox → Setup / reinstall trigger**. This does three things:
   - creates the `Links` tab
   - installs the 30-minute trigger
   - sets `SEND_ORDERS=false`, so "Ordina" creates drafts and sends nothing

   Google will ask you to authorize Gmail, Sheets and external requests the first time.
6. **Deploy as a web app.** In the Apps Script editor choose Deploy → New deployment → Web app. The manifest already sets *Execute as: me* and *Access: only myself*.
7. **Discogs token** (for Arrivi). In the Sheet choose **Arrivi → Imposta token Discogs…** and paste your token. It is stored in Script Properties, never in a cell. Also change `ARR.DISCOGS_USER` in `arrivals.js` to your own Discogs username.

## Daily use

- Open the web app URL: the cards are your inbox. Click a card to play it, and use **Ordina / Wishlist / Skip**.
- Check your Gmail drafts, review them, then send. Once you trust the flow, you can switch to auto-send with the toggle in the UI (`api_setSend`).
- Inbox menu in the Sheet: **Sync now**, **Re-resolve previews (all open)**, **Setup / reinstall trigger**.
- When a box arrives, open the web app with `?view=arrivi`.

## Development

Run the tests (Node's built-in runner, no dependencies):

```sh
node --test
```

Only `Parse.js` is tested locally, because everything else needs Google services. Keep new pure logic in `Parse.js` so it stays testable.

Deploy changes:

```sh
node --test            # must pass
clasp push             # the trigger runs the latest pushed code from this moment
clasp deployments      # find the web-app deployment (not @HEAD)
clasp deploy -i <deploymentId> -d "what changed"
```

Always pass `-i <deploymentId>`. Without it, clasp creates a second deployment with a new URL.

If you use Claude Code, `/deploy-tracker` runs these steps for you.

## Safety notes

- `SEND_ORDERS` defaults to `false`, so nothing is emailed unless you turn it on.
- The Discogs token lives only in Script Properties. Don't commit it, and don't put it in `.clasp.json`.
- `.clasp.json` contains your Script ID. It is not a password, but treat it as private if you fork or publish the repo.
- Back up the Sheet (File → Make a copy) before big changes to the tab structure.
- `.claspignore` keeps `tests/`, `.claude/`, `*.md` and local config out of Google.

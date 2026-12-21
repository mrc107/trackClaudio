/**
 * "Load one more month" (Settings button): the Google adapter of backfill.js. The ONLY place with Gmail/Sheet/Properties
 * calls for this feature; every rule (queries, which mails become cards, the order of phases) lives in the pure module B.
 *
 *   api_backfillState()  -> {loadedBack, job, last}                      what is loaded, a run in progress, the last finished run
 *   api_backfillStep()   -> {state, finished, message}                   does about 1 min of work; the site calls it until finished
 *   api_backfillPreview() -> {from, to, promoThreads, newCards, ...}     what the NEXT month would do; reads only, writes nothing
 *
 * One month per run, three phases (B.start / B.advance keep the position, in Script Property BACKFILL_STATE):
 *   promos  mails of the shops in label _us/z_general -> Links rows (same fields ingest_ fills, never a duplicate link)
 *   orders  Marco's sent "ordino" mails -> Releases (O.planOrders through logOrdersToReleases_(query, offset, max))
 *   jobs    one row in the _jobs tab (kind totali) for the AI cloud task: the month's "nuovo totale" mails are not parsed here
 * Nothing is deleted, no mail is sent, no label is changed here. A press-by-press resume is safe: every write is idempotent
 * (links by id, orders by _processed, the job by its id), so a page seen twice changes nothing.
 * Safety: when a month's run starts, the Links and Releases tabs are copied to hidden tabs <tab>_bak_<month from>.
 * Paging: every page re-reads the last BF.OVERLAP threads of the previous one (Gmail offsets drift when a thread leaves the
 * label between two calls); the re-read is harmless, only the new positions count.
 */

var BF = {
  PAGE: 50,                       // threads per Gmail search page
  BUDGET_MS: 60 * 1000,           // one api_backfillStep call stops starting new pages after this: short lock holds, answers well inside any proxy timeout
  OVERLAP: 10,                    // threads re-read at the start of every page after the first (offset drift)
  PREVIEW_PROMOS: 150,            // api_backfillPreview reads at most this many promo threads ...
  PREVIEW_ORDERS: 100,            // ... and this many order threads
  ORDERED_DAYS: 60,               // sent mails up to this many days after the month count as "already ordered" for its promos
  TZ: 'Europe/Rome',
  STATE: 'BACKFILL_STATE',        // B state: {loadedBack, job}
  RUN: 'BACKFILL_RUN',            // counters of the month in progress (not part of B's state)
  LAST: 'BACKFILL_LAST',          // {at, added, orders, message} of the last finished month
};

function bfProps_() { return PropertiesService.getScriptProperties(); }

function bfJson_(key, fallback) {
  try { var raw = bfProps_().getProperty(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
}

function bfToday_() { return Utilities.formatDate(new Date(), BF.TZ, 'yyyy-MM-dd'); }

/** The saved position; a missing or damaged value starts from today minus 21 days (where the 30-min sync's window ends). */
function bfState_() {
  var s = bfJson_(BF.STATE, null), job = s && s.job;
  var ok = job && /^\d{4}-\d{2}-\d{2}$/.test(String(job.from)) && /^\d{4}-\d{2}-\d{2}$/.test(String(job.to)) &&
    ['promos', 'orders', 'jobs'].indexOf(job.phase) >= 0 && +job.offset >= 0;
  return {
    loadedBack: s && /^\d{4}-\d{2}-\d{2}$/.test(String(s.loadedBack)) ? s.loadedBack : B.initialLoadedBack(bfToday_(), CFG.LOOKBACK_DAYS),
    job: ok ? { from: job.from, to: job.to, phase: job.phase, offset: +job.offset } : null,
  };
}

function bfSave_(state) { bfProps_().setProperty(BF.STATE, JSON.stringify({ loadedBack: state.loadedBack, job: state.job })); }

function bfView_(state) { return { loadedBack: state.loadedBack, job: state.job, last: bfJson_(BF.LAST, null) }; }

function api_backfillState() { return bfView_(bfState_()); }

var BF_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function bfShort_(iso) { var p = String(iso).split('-'); return +p[2] + ' ' + BF_MONTHS[+p[1] - 1]; }
function bfRange_(job) { return bfShort_(job.from) + '-' + bfShort_(job.to); }

/** Overlap of a page that starts at `offset`: {start, extra} (start = where to search from, extra = threads re-read). */
function bfPaging_(offset) {
  var start = Math.max(0, offset - BF.OVERLAP);
  return { start: start, extra: offset - start };
}

/** The sent "ordino" mails that already closed promos of this month (see orderedSets_ in Code.js); empty when no mail-order shop. */
function bfOrdered_(cfg, win) {
  var q = B.ordersQuery(cfg.shops, { from: win.from, to: B.addDays(win.to, BF.ORDERED_DAYS) });
  return q ? orderedSets_(q) : { threads: {}, links: {} };
}

/**
 * Copy the Links and Releases tabs to hidden <tab>_bak_<month from> tabs (e.g. Links_bak_2026-10-30), before the month's first write.
 * Named by MONTH, not by time: a retry after a failed copy reuses the copy already made (taken before any write), so backups never
 * pile up, and every month gets its own pair. Returns the names ('' when none). A failure stops the run.
 */
function bfBackup_(from) {
  var ss = SpreadsheetApp.getActive(), names = [];
  ['Links', 'Releases'].forEach(function (tab) {
    var sh = ss.getSheetByName(tab), name = tab + '_bak_' + from;
    if (!sh) return;
    if (ss.getSheetByName(name)) { names.push(name); return; }   // made by an earlier, interrupted press of this month
    var copy = sh.copyTo(ss);
    copy.setName(name);
    copy.hideSheet();
    names.push(name);
  });
  return names.join(', ');
}

function api_backfillStep() {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error('The tracker is busy (a sync or another load is running). Try again in a minute.'); }
  try {
    var t0 = Date.now(), maxPage = 0, ordered = null, newRun = false;
    var state = B.start(bfState_(), bfToday_());
    var run = bfJson_(BF.RUN, null);
    var cfg = settings_(), message = '';
    if (!run || run.from !== state.job.from || run.to !== state.job.to) {
      run = { from: state.job.from, to: state.job.to, threads: 0, added: 0, orders: 0, skippedThreads: 0, ordersSkipped: false, backup: '' };
      newRun = true;
      run.backup = bfBackup_(run.from);                                  // before the first write of this month
      bfProps_().setProperty(BF.RUN, JSON.stringify(run));
    }
    bfSave_(state);                                              // a run is open from here on, even if the first page fails

    while (state.job) {
      var t1 = Date.now(), job = state.job, win = { from: job.from, to: job.to }, event, text;
      var pg = bfPaging_(job.offset);
      if (job.phase === 'promos') {
        if (!ordered) ordered = bfOrdered_(cfg, win);            // once per call
        var pr = bfPromosPage_(pg, win, cfg, ordered);
        run.threads += pr.threads; run.added += pr.added; run.skippedThreads += pr.skipped;
        event = { type: 'page', count: pr.threads, pageSize: BF.PAGE };
        text = 'Promos ' + bfRange_(win) + ': ' + run.threads + ' threads read, ' + run.added + ' new cards' +
          (run.skippedThreads ? ', ' + run.skippedThreads + ' threads skipped (could not be read)' : '');
      } else if (job.phase === 'orders') {
        var q = B.ordersQuery(cfg.shops, win), ss = SpreadsheetApp.getActive();
        var tabs = !!(ss.getSheetByName('Releases') && ss.getSheetByName('_processed'));
        var or = q && tabs ? logOrdersToReleases_(q, pg.start, BF.PAGE + pg.extra, { extra: pg.extra }) : { threads: 0, logged: 0 };
        if (q && !tabs) run.ordersSkipped = true;
        run.orders += or.logged;
        event = { type: 'page', count: or.threads, pageSize: BF.PAGE };
        text = 'Orders ' + bfRange_(win) + ': ' + (run.ordersSkipped ? 'SKIPPED, the Releases or _processed tab is missing' : run.orders + ' logged into Releases');
      } else {
        bfAddJob_(B.newJob(win, new Date().toISOString()));
        event = { type: 'jobAdded' };
        text = 'Totali ' + bfRange_(win) + ': job queued for the cloud task';
      }
      state = B.advance(state, event);
      bfSave_(state);
      bfProps_().setProperty(BF.RUN, JSON.stringify(run));
      message = text;
      maxPage = Math.max(maxPage, Date.now() - t1);
      if (Date.now() - t0 + maxPage * 1.3 > BF.BUDGET_MS) break;   // the next page might not fit in the time left
    }

    var finished = !state.job;
    if (finished) {
      message = 'Loaded ' + bfRange_(run) + ': ' + run.threads + ' promo threads read, ' + run.added + ' new cards, ' +
        (run.ordersSkipped ? 'orders SKIPPED (the Releases or _processed tab is missing)' : run.orders + ' orders logged') + ', totali job queued' +
        (run.skippedThreads ? '; ' + run.skippedThreads + ' threads skipped (could not be read)' : '') +
        (run.backup ? '; backup tabs (hidden): ' + run.backup : '');
      bfProps_().setProperty(BF.LAST, JSON.stringify({ at: new Date().toISOString(), added: run.added, orders: run.orders,
        ordersSkipped: !!run.ordersSkipped, skippedThreads: run.skippedThreads || 0, backup: run.backup || '', message: message }));
      bfProps_().deleteProperty(BF.RUN);
    } else if (newRun && run.backup) {
      message += ' (backup tabs, hidden: ' + run.backup + ')';
    }
    return { state: bfView_(state), finished: finished, message: message };
  } finally { lock.releaseLock(); }
}

/** Gmail threads -> the plain objects B.planPromos reads. A thread that throws is skipped and counted. -> {threads, skipped}. */
function bfReadThreads_(found) {
  var threads = [], skipped = 0;
  found.forEach(function (t) {
    try {
      threads.push({
        id: t.getId(), subject: t.getFirstMessageSubject(),
        labels: t.getLabels().map(function (l) { return l.getName(); }),
        messages: t.getMessages().map(function (m) {
          return { id: m.getId(), from: m.getFrom(), body: m.getPlainBody(), date: m.getDate().toISOString(), subject: m.getSubject() };
        }),
      });
    } catch (e) { skipped++; console.error('backfill: thread skipped: ' + e); }
  });
  return { threads: threads, skipped: skipped };
}

/**
 * One page of promo threads -> Links rows through B.planPromos (+ B.markOrdered, like ingest_). pg = bfPaging_(offset): the page
 * starts pg.extra threads early. Returns {threads: NEW positions read, added, skipped: threads that could not be read}.
 */
function bfPromosPage_(pg, win, cfg, ordered) {
  var q = B.promoQuery(cfg.shops, win);
  if (!q) return { threads: 0, added: 0, skipped: 0 };
  var found = GmailApp.search(q, pg.start, BF.PAGE + pg.extra);
  var db = new LinkDb_(), existing = {};
  db.rows().forEach(function (r) { existing[r.id] = true; });
  var read = bfReadThreads_(found);
  var plan = B.planPromos(existing, read.threads, cfg.shops, { nonGenre: CFG.NON_GENRE, personalWord: cfg.personalWord });
  B.markOrdered(plan.adds, ordered).forEach(function (row) { row.received = new Date(row.received); db.add(row); });   // a real date, like ingest_
  plan.threadAdds.forEach(function (x) { db.addThread(x.id, x.tid); });
  db.flush();
  return { threads: Math.max(0, found.length - pg.extra), added: plan.adds.length, skipped: read.skipped };
}

/**
 * What the NEXT month would do, without writing anything and without changing the saved position: reads at most
 * BF.PREVIEW_PROMOS promo threads and BF.PREVIEW_ORDERS order threads. If a run is open, it describes that run's month (from its start).
 * -> {from, to, promoThreads, newCards, alreadyOrdered (of the new cards), ordersToLog (new Releases rows), ordersUpdates, capped}.
 */
function api_backfillPreview() {
  var cfg = settings_(), state = B.start(bfState_(), bfToday_());     // B.start does not change the saved state: nothing is saved here
  var win = { from: state.job.from, to: state.job.to };
  var out = { from: win.from, to: win.to, promoThreads: 0, newCards: 0, alreadyOrdered: 0, ordersToLog: 0, ordersUpdates: 0, capped: false };
  var ss = SpreadsheetApp.getActive();
  var q = B.promoQuery(cfg.shops, win);
  if (q) {
    var found = GmailApp.search(q, 0, BF.PREVIEW_PROMOS);
    out.promoThreads = found.length;
    if (found.length >= BF.PREVIEW_PROMOS) out.capped = true;
    var existing = {}, links = ss.getSheetByName('Links');                  // read-only: LinkDb_ could add header cells
    if (links && links.getLastRow() > 1) links.getRange(2, 1, links.getLastRow() - 1, 1).getValues().forEach(function (r) { existing[String(r[0])] = true; });
    var plan = B.planPromos(existing, bfReadThreads_(found).threads, cfg.shops, { nonGenre: CFG.NON_GENRE, personalWord: cfg.personalWord });
    out.newCards = plan.adds.length;
    out.alreadyOrdered = B.markOrdered(plan.adds, bfOrdered_(cfg, win)).filter(function (r) { return r.status === 'ordered'; }).length;
  }
  var oq = B.ordersQuery(cfg.shops, win);
  if (oq && ss.getSheetByName('Releases') && ss.getSheetByName('_processed')) {
    var or = logOrdersToReleases_(oq, 0, BF.PREVIEW_ORDERS, { dryRun: true });
    out.ordersToLog = or.appends; out.ordersUpdates = or.updates;
    if (or.threads >= BF.PREVIEW_ORDERS) out.capped = true;
  }
  return out;
}

/** Append the job to the _jobs tab (created with its header when missing); a job with the same id is not added twice. */
function bfAddJob_(job) {
  var cols = SCHEMA._jobs, sh = sheet_('_jobs');
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  var last = sh.getLastRow();
  if (last > 1) {
    var ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === job.id) return false;
  }
  var range = sh.getRange(last + 1, 1, 1, cols.length);         // exact range below the last row
  range.setNumberFormat('@');                                   // text, so Sheets keeps '2026-10-30' as typed instead of turning it into a date
  range.setValues([cols.map(function (c) { return job[c] === undefined ? '' : job[c]; })]);
  return true;
}

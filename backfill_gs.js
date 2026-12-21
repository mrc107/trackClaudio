/**
 * "Load one more month" (Settings button): the Google adapter of backfill.js. The ONLY place with Gmail/Sheet/Properties
 * calls for this feature; every rule (queries, which mails become cards, the order of phases) lives in the pure module B.
 *
 *   api_backfillState()  -> {loadedBack, job, last}                      what is loaded, a run in progress, the last finished run
 *   api_backfillStep()   -> {state, finished, message}                   does up to ~4.5 min of work; the site calls it until finished
 *
 * One month per run, three phases (B.start / B.advance keep the position, in Script Property BACKFILL_STATE):
 *   promos  mails of the shops in label _us/z_general -> Links rows (same fields ingest_ fills, never a duplicate link)
 *   orders  Marco's sent "ordino" mails -> Releases (O.planOrders through logOrdersToReleases_(query, offset, max))
 *   jobs    one row in the _jobs tab (kind totali) for the AI cloud task: the month's "nuovo totale" mails are not parsed here
 * Nothing is deleted, no mail is sent, no label is changed here. A press-by-press resume is safe: every write is idempotent
 * (links by id, orders by _processed, the job by its id), so a page seen twice changes nothing.
 */

var BF = {
  PAGE: 50,                       // threads per Gmail search page
  BUDGET_MS: 4.5 * 60 * 1000,     // one api_backfillStep call stops starting new pages after this (Apps Script allows 6 min)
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

function api_backfillStep() {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(10000); } catch (e) { throw new Error('The tracker is busy (a sync or another load is running). Try again in a minute.'); }
  try {
    var t0 = Date.now(), maxPage = 0;
    var state = B.start(bfState_(), bfToday_());
    var run = bfJson_(BF.RUN, null);
    if (!run || run.from !== state.job.from || run.to !== state.job.to) run = { from: state.job.from, to: state.job.to, threads: 0, added: 0, orders: 0 };
    var cfg = settings_(), message = '';
    bfSave_(state);                                              // a run is open from here on, even if the first page fails

    while (state.job) {
      var t1 = Date.now(), job = state.job, win = { from: job.from, to: job.to }, event, text;
      if (job.phase === 'promos') {
        var pr = bfPromosPage_(job, win, cfg);
        run.threads += pr.threads; run.added += pr.added;
        event = { type: 'page', count: pr.threads, pageSize: BF.PAGE };
        text = 'Promos ' + bfRange_(win) + ': ' + run.threads + ' threads read, ' + run.added + ' new cards';
      } else if (job.phase === 'orders') {
        var q = B.ordersQuery(cfg.shops, win), ss = SpreadsheetApp.getActive();
        var tabs = !!(ss.getSheetByName('Releases') && ss.getSheetByName('_processed'));
        var or = q && tabs ? logOrdersToReleases_(q, job.offset, BF.PAGE) : { threads: 0, logged: 0 };
        run.orders += or.logged;
        event = { type: 'page', count: or.threads, pageSize: BF.PAGE };
        text = 'Orders ' + bfRange_(win) + ': ' + (q && !tabs ? 'SKIPPED, the Releases or _processed tab is missing' : run.orders + ' logged into Releases');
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
      message = 'Loaded ' + bfRange_(run) + ': ' + run.threads + ' promo threads read, ' + run.added + ' new cards, ' + run.orders +
        ' orders logged, totali job queued';
      bfProps_().setProperty(BF.LAST, JSON.stringify({ at: new Date().toISOString(), added: run.added, orders: run.orders, message: message }));
      bfProps_().deleteProperty(BF.RUN);
    }
    return { state: bfView_(state), finished: finished, message: message };
  } finally { lock.releaseLock(); }
}

/** One page of promo threads -> Links rows through B.planPromos. Returns {threads, added}. */
function bfPromosPage_(job, win, cfg) {
  var q = B.promoQuery(cfg.shops, win);
  if (!q) return { threads: 0, added: 0 };
  var found = GmailApp.search(q, job.offset, BF.PAGE);
  var db = new LinkDb_(), existing = {};
  db.rows().forEach(function (r) { existing[r.id] = true; });
  var threads = found.map(function (t) {
    return {
      id: t.getId(), subject: t.getFirstMessageSubject(),
      labels: t.getLabels().map(function (l) { return l.getName(); }),
      messages: t.getMessages().map(function (m) {
        return { id: m.getId(), from: m.getFrom(), body: m.getPlainBody(), date: m.getDate().toISOString(), subject: m.getSubject() };
      }),
    };
  });
  var plan = B.planPromos(existing, threads, cfg.shops, { nonGenre: CFG.NON_GENRE, personalWord: cfg.personalWord });
  plan.adds.forEach(function (row) { row.received = new Date(row.received); db.add(row); });   // a real date, like ingest_
  plan.threadAdds.forEach(function (x) { db.addThread(x.id, x.tid); });
  db.flush();
  return { threads: found.length, added: plan.adds.length };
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
  sh.getRange(last + 1, 1, 1, cols.length).setValues([cols.map(function (c) { return job[c] === undefined ? '' : job[c]; })]);   // exact range below the last row
  return true;
}

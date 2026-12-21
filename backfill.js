/**
 * backfill.js: the RULES of "Load one more month" (Settings button). Pure: no Google calls, no Sheet, no Gmail.
 * Any language can port it: tests/fixtures/backfill/<function>.json holds input -> expected output cases
 * ({"fn", "cases": [{"name", "args", "expect"}]}) and tests/backfill.test.js replays them against B.
 * Dates are ISO strings ('YYYY-MM-DD' days, full ISO for message times). The Google layer (adapters) only
 * fetches threads/mails, calls these functions and writes the result.
 *
 * Uses the global P (Parse.js) for the same parsing the 30-min sync does.
 */

var B = (function () {
  var LABEL = '_us/z_general';
  var DECIDED = ['skipped', 'ordered', 'wishlist'];
  var PHASES = ['promos', 'orders', 'jobs'];

  /* ---------- dates (UTC calendar arithmetic, no time zones) ---------- */

  function parseDay(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) throw new Error('bad ISO date: ' + iso);
    return { y: +m[1], m: +m[2], d: +m[3] };
  }
  function pad(n, w) { n = String(n); while (n.length < w) n = '0' + n; return n; }
  function fmt(y, m, d, sep) { return pad(y, 4) + sep + pad(m, 2) + sep + pad(d, 2); }
  function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }

  /** todayISO minus lookbackDays (default 21): where the 30-min sync's window ends and the history starts. */
  function initialLoadedBack(todayISO, lookbackDays) {
    var t = parseDay(todayISO);
    var n = lookbackDays === undefined || lookbackDays === null ? 21 : lookbackDays;
    var dt = new Date(Date.UTC(t.y, t.m - 1, t.d - n));
    return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), '-');
  }

  /** {from, to}: to = loadedBack, from = the same day one calendar month earlier (clamped: 03-31 -> 02-28). */
  function monthWindow(loadedBackISO) {
    var t = parseDay(loadedBackISO);
    var y = t.y, m = t.m - 1;
    if (m < 1) { m = 12; y -= 1; }
    var d = Math.min(t.d, daysInMonth(y, m));
    return { from: fmt(y, m, d, '-'), to: fmt(t.y, t.m, t.d, '-') };
  }

  /** iso day + n days (n may be negative), as 'YYYY-MM-DD'. */
  function addDays(iso, n) {
    var t = parseDay(iso);
    var dt = new Date(Date.UTC(t.y, t.m - 1, t.d + n));
    return fmt(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), '-');
  }

  /** 'YYYY-MM-DD' -> 'YYYY/MM/DD' (Gmail's after:/before: format). */
  function gmailDate(iso) {
    var t = parseDay(iso);
    return fmt(t.y, t.m, t.d, '/');
  }

  /* ---------- Gmail search strings (also valid for IMAP X-GM-RAW) ---------- */

  function fromAny(shops, key) {
    return '(' + shops.map(function (s) { return key + ':' + s.email; }).join(' OR ') + ')';
  }

  /** Promos of the month: from the shops, in the _us/z_general label (Gmail search writes '/' as '-'), not "totale" mails. */
  function promoQuery(shops, win) {
    if (!shops || !shops.length) return '';
    return fromAny(shops, 'from') + ' label:' + LABEL.replace(/\//g, '-') + ' -subject:totale after:' + gmailDate(win.from)
      + ' before:' + gmailDate(win.to);
  }

  /** Marco's sent mails to mail-order shops ('' when there are none). */
  function ordersQuery(shops, win) {
    var mail = (shops || []).filter(function (s) { return s.order === 'mail'; });
    if (!mail.length) return '';
    return 'in:sent ' + fromAny(mail, 'to') + ' after:' + gmailDate(win.from) + ' before:' + gmailDate(win.to);
  }

  /* ---------- promos -> Inbox cards (same fields ingest_ in Code.js fills) ---------- */

  /**
   * existingIds: {linkId: true}. threads: [{id, labels, subject, messages:[{id, from, body, date, subject}]}].
   * opts: {nonGenre: [...], personalWord: ''}.
   * -> {adds: [Links row objects, status always 'open'], threadAdds: [{id, tid}]}.
   * threadAdds = "this link is also in that thread": for links that already exist (Sheet or earlier in this batch)
   * and are seen in another thread; one entry per (id, tid), never for the thread that created the card.
   */
  function planPromos(existingIds, threads, shops, opts) {
    opts = opts || {};
    var nonGenre = (opts.nonGenre || []).concat([LABEL]);
    var existing = existingIds || {};
    var out = { adds: [], threadAdds: [] };
    var addedIn = {};           // id -> tid of the thread that created the card in this batch
    var pairSeen = {};          // 'id|tid' already in threadAdds
    (threads || []).forEach(function (t) {
      var labels = t.labels || [];
      if (labels.indexOf(LABEL) < 0) return;
      var personal = P.keepThread([], opts.personalWord || '', labels, t.subject).personal;
      var genres = P.genresFromLabels(labels, nonGenre).join(' / ');
      var priority = labels.indexOf('_us/_priority') >= 0 ? 'yes' : '';
      (t.messages || []).forEach(function (m) {
        var shop = P.shopFor(shops, m.from);
        if (!shop) return;
        var own = P.ownText(m.body);
        P.extractUrls(own).forEach(function (u) {
          var id = P.linkId(u);
          if (existing[id] || addedIn[id] !== undefined) {
            if (addedIn[id] === t.id) return;
            var pk = id + '|' + t.id;
            if (!pairSeen[pk]) { pairSeen[pk] = 1; out.threadAdds.push({ id: id, tid: t.id }); }
            return;
          }
          addedIn[id] = t.id;
          var ctx = P.contextFor(own, u);
          out.adds.push({
            id: id, status: 'open', url: u, host: P.hostOf(u), kind: P.kindOf(u),
            context: ctx, catno: P.guessCatno([ctx, u]), genres: genres,
            personal: personal ? 'yes' : '', priority: priority, thread_ids: t.id, msg_id: m.id,
            received: m.date, subject: m.subject, shop: shop.email, notes: ''
          });
        });
      });
    });
    return out;
  }

  /**
   * rows: Links row objects (planPromos' adds). ordered: {threads: {threadId: 1}, links: {linkId: orderSubject}}
   * (what orderedSets_ in Code.js builds from Marco's sent "ordino" mails). -> NEW rows array: a row whose thread (any of
   * its thread_ids) or link id is in `ordered` gets status 'ordered' and the same note ingest_ writes; others are copied as is.
   */
  function markOrdered(rows, ordered) {
    var th = (ordered && ordered.threads) || {}, ln = (ordered && ordered.links) || {};
    return (rows || []).map(function (r) {
      var row = {};
      Object.keys(r).forEach(function (k) { row[k] = r[k]; });
      var inThread = String(r.thread_ids || '').split(',').some(function (tid) { return tid && th[tid]; });
      var viaLink = Object.prototype.hasOwnProperty.call(ln, r.id) ? ln[r.id] : '';   // orderedSets_ always stores a non-empty subject
      if (viaLink || inThread) {
        row.status = 'ordered';
        row.notes = viaLink ? 'ordered via email: ' + viaLink : 'you already replied "ordino" in this thread';
      }
      return row;
    });
  }

  /* ---------- label z_general: off when every link of a thread is decided, back on if one is reopened ---------- */

  /** siblings: Links rows of ONE thread ({status, zg_removed}). -> 'remove' | 'add' | null. */
  function threadLabelAction(siblings, hasLabel) {
    siblings = siblings || [];
    if (!siblings.length) return null;
    var allDecided = siblings.every(function (s) { return DECIDED.indexOf(s.status) >= 0; });
    if (allDecided) return hasLabel ? 'remove' : null;
    if (!hasLabel && siblings.some(function (s) { return s.zg_removed === 'yes'; })) return 'add';
    return null;
  }

  /* ---------- the _jobs row for the month's "nuovo totale" mails (an AI task parses them later) ---------- */

  function newJob(win, nowISO) {
    return { id: 'totali-' + win.from + '-' + win.to, kind: 'totali', from: win.from, to: win.to, status: 'pending',
      created_at: nowISO, done_at: '', notes: '' };
  }

  /* ---------- the resumable run: promos -> orders -> jobs, one page at a time ---------- */

  function copyState(s) {
    return { loadedBack: s.loadedBack, job: s.job ? { from: s.job.from, to: s.job.to, phase: s.job.phase, offset: s.job.offset } : null };
  }

  /** state = {loadedBack, job: null | {from, to, phase, offset}}. Starts the month before loadedBack unless a run is open. */
  function start(state, todayISO) {
    state = state || {};
    if (state.job) return state;
    var lb = state.loadedBack || initialLoadedBack(todayISO);
    var w = monthWindow(lb);
    return { loadedBack: lb, job: { from: w.from, to: w.to, phase: 'promos', offset: 0 } };
  }

  /**
   * events: {type:'page', count, pageSize} (promos/orders: offset += count; a short page, count < pageSize, ends the phase)
   *         {type:'jobAdded'} (phase jobs -> run finished: job = null, loadedBack = job.from).
   * An event that does not fit the state (no job, wrong phase) changes nothing.
   */
  function advance(state, event) {
    if (!state || !state.job || !event) return state;
    var s = copyState(state), job = s.job;
    if (event.type === 'page' && (job.phase === 'promos' || job.phase === 'orders')) {
      job.offset += event.count;
      if (event.count < event.pageSize) { job.phase = PHASES[PHASES.indexOf(job.phase) + 1]; job.offset = 0; }
      return s;
    }
    if (event.type === 'jobAdded' && job.phase === 'jobs') {
      s.loadedBack = job.from;
      s.job = null;
      return s;
    }
    return state;
  }

  return {
    LABEL: LABEL, DECIDED: DECIDED, initialLoadedBack: initialLoadedBack, monthWindow: monthWindow, addDays: addDays, gmailDate: gmailDate,
    promoQuery: promoQuery, ordersQuery: ordersQuery, planPromos: planPromos, markOrdered: markOrdered, threadLabelAction: threadLabelAction,
    newJob: newJob, start: start, advance: advance
  };
})();

if (typeof module !== 'undefined') module.exports = B;

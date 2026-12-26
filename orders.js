/**
 * Orders → Releases tab (added 2026-12-21 at Marco's request; the one automatic Sheet write besides button presses).
 *
 *   logOrdersToReleases_()   called by syncInbox (every 30 min): Marco's sent "ordino" mails to a mail-order shop,
 *                            last ORD.LOOKBACK_DAYS days, not yet in `_processed` → a Releases row (status ordered),
 *                            or an existing promo/wishlist row moved to ordered. Status never moves back; filled
 *                            cells are never overwritten. Every message looked at is logged in `_processed`, the same
 *                            log the ultrasuoni-records skill uses, so the two never handle a message twice.
 *
 * The planner (O.planOrders) is pure and tested in Node (tests/orders.test.js); only the glue below touches Google.
 */

var O = (function () {
  var COLS = ['key', 'status', 'artist', 'title', 'format', 'label', 'catno', 'genres', 'price', 'release_date', 'expected_arrival',
    'edition', 'highlight', 'priority', 'bandcamp', 'soundcloud', 'youtube', 'clone', 'other_links', 'discogs', 'short_key',
    'promo_date', 'promo_link', 'order_date', 'order_link', 'arrived_date', 'price_charged', 'notes'];
  var ORDER = ['promo', 'wishlist', 'ordered', 'shipped', 'arrived', 'paid', 'collected'];
  var NOT_RELEASE = /\btotale?\b|\bordin[ei]\b|\bspedizione\b/i;
  var ci = function (name) { return COLS.indexOf(name); };

  function norm(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/g, 'o').replace(/å/g, 'a')
      .replace(/\b(12|7|10)\s*("|”|inch)/g, ' ').replace(/[^a-z0-9]+/g, ' ')
      .replace(/\b(lp|ep|vinyl|ltd|2xlp)\b/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function releaseKey(artist, title) { return norm(artist) + '|' + norm(title); }

  /** "Artist - Title", "Label - Artist - Title", "... - CLONE.NL", "Fwd: ANNA[Artist]-[Title]", "Re: SW37". */
  function parseSubject(subject) {
    var s = String(subject || '').replace(/^\s*((re|fwd?|r|i)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim();
    var tail = {}, c = s.match(/^(.*?)\s*\|\|\s*([^|]*)$/);            // our own order subject: "Artist - Title // Label || Cat#"
    if (c) { s = c[1].trim(); if (c[2].trim()) tail.catno = c[2].trim(); }
    var l = s.match(/^(.*?)\s+\/\/\s+(.+)$/);                              // "OUT NOW // Artist - Title" is a shop's, not ours
    if (l && (c || (/ [-–—] /.test(l[1]) && !/ [-–—] /.test(l[2])))) { s = l[1].trim(); tail = { label: l[2].trim(), catno: tail.catno }; if (!tail.catno) delete tail.catno; }
    var out = function (o) { for (var k in tail) o[k] = tail[k]; return o; };
    var who = s.match(/^([A-Za-z]+)\s*\[([^\]]*)\]\s*-\s*\[([^\]]*)\]/);
    if (who) return out({ artist: who[2].trim(), title: who[3].trim(), forWhom: who[1].toUpperCase() });
    var parts = s.split(/\s+[-–—|]\s+/).map(function (p) { return p.trim(); }).filter(Boolean);
    if (parts.length > 1 && /^[\w.-]+\.(nl|com|de|co\.uk|uk|fr|it|net)$|^bandcamp$/i.test(parts[parts.length - 1])) parts.pop();
    if (parts.length >= 2) return out({ artist: parts[parts.length - 2], title: parts[parts.length - 1], forWhom: '' });
    return out({ artist: '', title: parts[0] || '', forWhom: '' });
  }

  function linkColumn(u) {
    var h = P.hostOf(u);
    if (/bandcamp\.com$/.test(h)) return 'bandcamp';
    if (/soundcloud\.com$/.test(h)) return 'soundcloud';
    if (/(youtube\.com|youtu\.be)$/.test(h)) return 'youtube';
    if (/clone\.nl$/.test(h)) return 'clone';
    if (/discogs\.com$/.test(h) && /\/release\//.test(u)) return 'discogs';
    return 'other_links';
  }

  function asText(v) { v = String(v || ''); return /^(\d+|[=+\-@].*)$/.test(v) ? "'" + v : v; }   // "004", "+44": not a number/formula

  function discogsSearch(catno, artist, title) {
    var q = catno || (artist + ' ' + title).trim();
    return 'https://www.discogs.com/search/?type=release&q=' + encodeURIComponent(q).replace(/%20/g, '+');
  }

  function newRow(m, sub, own) {
    var r = COLS.map(function () { return ''; });
    var urls = P.extractUrls(own);
    r[ci('key')] = releaseKey(sub.artist, sub.title);
    r[ci('status')] = 'ordered';
    r[ci('artist')] = asText(sub.artist);
    r[ci('title')] = asText(sub.title);
    r[ci('catno')] = sub.catno ? asText(sub.catno) : P.guessCatno([sub.title, m.subject].concat(urls));
    if (sub.label) r[ci('label')] = asText(sub.label);
    urls.forEach(function (u) {
      var c = ci(linkColumn(u));
      r[c] = r[c] ? r[c] + ' ' + u : u;
    });
    if (!r[ci('discogs')]) r[ci('discogs')] = discogsSearch(r[ci('catno')], sub.artist, sub.title);
    r[ci('short_key')] = String(sub.title || sub.artist).toUpperCase().split(/\s+/).slice(0, 2).join(' ');
    r[ci('order_date')] = m.date;
    r[ci('order_link')] = 'https://mail.google.com/mail/u/0/#all/' + m.id;
    r[ci('notes')] = 'added automatically from your email (subject: "' + String(m.subject).trim() + '"); '
      + (sub.artist ? 'check artist/title' : 'no "Artist - Title" in the subject: fill them in from the promo or link')
      + (sub.forWhom ? '; for ' + sub.forWhom : '');
    return r;
  }

  /**
   * existing: [{row, values}] (Releases rows, sheet row numbers); mails: [{id, subject, body, date}] oldest first;
   * processed: {messageId: 1}. → { appends: [row values], updates: [{row, col, value}], processed: [ids to log], kind: {id: 'order'|'skip'} }.
   */
  function planOrders(existing, mails, processed) {
    var out = { appends: [], updates: [], processed: [], kind: {} };
    var byKey = {}, byTitle = {};
    existing.forEach(function (e) {
      var k = String(e.values[0] || '');
      byKey[k] = e;
      var t = k.split('|')[1] || '';
      if (t.length >= 5) (byTitle[t] = byTitle[t] || []).push(e);
    });
    mails.forEach(function (m) {
      if (processed[m.id]) return;
      var own = P.ownText(m.body);
      if (!P.isOrderText(own)) { out.processed.push(m.id); out.kind[m.id] = 'skip'; return; }
      var sub = parseSubject(m.subject);
      // Not a release subject (a totale/ordini thread, empty): leave it unlogged for the daily cloud run / skill.
      if (!sub.title || NOT_RELEASE.test(sub.label || sub.catno ? sub.artist + ' ' + sub.title : m.subject)) return;
      var key = releaseKey(sub.artist, sub.title), t = key.split('|')[1];
      var hit = byKey[key] || (byTitle[t] && byTitle[t].length === 1 ? byTitle[t][0] : null);
      if (!hit) {
        out.processed.push(m.id); out.kind[m.id] = 'order';
        var r = newRow(m, sub, own);
        out.appends.push(r);
        byKey[key] = { row: null, values: r };            // a second mail for the same release this run: no 2nd row
        return;
      }
      var v = hit.values, now = String(v[1] || '').toLowerCase().trim();
      var idx = ORDER.indexOf(now);
      if (idx < 0 && now) return;                            // "removed" or unknown: unlogged, a human/skill decides
      out.processed.push(m.id); out.kind[m.id] = 'order';
      if (hit.row === null || idx >= ORDER.indexOf('ordered')) return;
      out.updates.push({ row: hit.row, col: 2, value: 'ordered' });
      if (!v[ci('order_date')]) out.updates.push({ row: hit.row, col: ci('order_date') + 1, value: m.date });
      if (!v[ci('order_link')]) out.updates.push({ row: hit.row, col: ci('order_link') + 1, value: 'https://mail.google.com/mail/u/0/#all/' + m.id });
      v[1] = 'ordered';
    });
    return out;
  }

  return { COLS: COLS, releaseKey: releaseKey, parseSubject: parseSubject, planOrders: planOrders };
})();

if (typeof module !== 'undefined') module.exports = O;

/* ============================== Apps Script glue ============================== */

var ORD = { LOOKBACK_DAYS: 14, MAX_THREADS: 100 };

/**
 * query/offset/max/opts are optional: with none, today's window (last ORD.LOOKBACK_DAYS days, first ORD.MAX_THREADS threads), which is
 * what the 30-min sync uses. "Load one more month" (backfill_gs.js) passes B.ordersQuery(...) and pages through it.
 * opts.extra: the first `extra` threads of the page were already read by the previous page (overlap against paging drift):
 *   they are read again (_processed keeps that harmless) but not counted in `threads`, which is the number of NEW positions.
 * opts.dryRun: plan only, NOTHING is written; returns {threads, logged: 0, appends: n, updates: n} (sizes of O.planOrders' plan).
 * Returns {threads: how many threads the search gave, logged: Releases rows added + updated}.
 */
function logOrdersToReleases_(query, offset, max, opts) {
  opts = opts || {};
  var out = { threads: 0, logged: 0 };
  if (opts.dryRun) { out.appends = 0; out.updates = 0; }
  var shops = (typeof shops_ === 'function' ? shops_() : []).filter(function (a) { return a.order === 'mail'; });
  if (!shops.length) return out;
  var ss = SpreadsheetApp.getActive(), rel = ss.getSheetByName('Releases'), log = ss.getSheetByName('_processed');
  if (!rel || !log) return out;
  var processed = {};
  if (log.getLastRow() > 1) log.getRange(2, 1, log.getLastRow() - 1, 1).getValues().forEach(function (r) { processed[String(r[0])] = 1; });

  var q = query || 'in:sent (' + shops.map(function (a) { return 'to:' + a.email; }).join(' OR ') + ') newer_than:' + ORD.LOOKBACK_DAYS + 'd';
  var mails = [];
  var found = GmailApp.search(q, offset || 0, max || ORD.MAX_THREADS);
  out.threads = Math.max(0, found.length - (opts.extra || 0));
  found.forEach(function (t) {
    t.getMessages().forEach(function (m) {
      if (processed[m.getId()] || m.isDraft() || m.isInTrash() || P.shopFor(shops, m.getFrom())) return;
      if (!shops.some(function (a) { return String(m.getTo()).toLowerCase().indexOf(a.email.toLowerCase()) >= 0; })) return;
      mails.push({ id: m.getId(), subject: m.getSubject(), body: m.getPlainBody(), date: Utilities.formatDate(m.getDate(), 'Europe/Rome', 'yyyy-MM-dd'), ts: +m.getDate() });
    });
  });
  if (!mails.length) return out;
  mails.sort(function (a, b) { return a.ts - b.ts; });

  var n = Math.max(rel.getLastRow() - 1, 0);
  var existing = n ? rel.getRange(2, 1, n, O.COLS.length).getValues().map(function (v, i) { return { row: i + 2, values: v }; }) : [];
  var plan = O.planOrders(existing, mails, processed);
  if (opts.dryRun) { out.appends = plan.appends.length; out.updates = plan.updates.length; return out; }

  plan.updates.forEach(function (u) { rel.getRange(u.row, u.col).setValue(u.value); });
  if (plan.appends.length) rel.getRange(rel.getLastRow() + 1, 1, plan.appends.length, O.COLS.length).setValues(plan.appends);
  if (plan.processed.length) {
    var today = Utilities.formatDate(new Date(), 'Europe/Rome', 'yyyy-MM-dd');
    log.getRange(log.getLastRow() + 1, 1, plan.processed.length, 3)
      .setValues(plan.processed.map(function (id) { return [id, plan.kind[id], today]; }));
  }
  out.logged = plan.appends.length + plan.updates.length;
  return out;
}

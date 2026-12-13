/**
 * Tracker view of the web app (Inbox.html → "Tracker"): the Releases tab by status, plus the Totali tab.
 *
 *   api_tracker()                        → { releases: [...], totali: [...] }   read-only
 *   api_setReleaseStatus(row, key, next) → one status cell on Releases, forward only, only on a button press
 *
 * Column names are fixed here (A:K then L:AB) instead of read from row 1, because the header row of the
 * Releases tab is incomplete: L1:AB1 are empty. A cell whose text equals its own column name is a stray header
 * and is shown as empty.
 */

var TR = {
  COLS: ['key', 'status', 'artist', 'title', 'format', 'label', 'catno', 'genres', 'price', 'release_date', 'expected_arrival',
    'edition', 'highlight', 'priority', 'bandcamp', 'soundcloud', 'youtube', 'clone', 'other_links', 'discogs', 'short_key',
    'promo_date', 'promo_link', 'order_date', 'order_link', 'arrived_date', 'price_charged', 'notes', 'best_price', 'best_shop'],
  TOTALI: ['date', 'total_stated', 'special_total', 'diff_vs_tot', 'unmatched', 'link'],
};

function trCell_(v, name) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Europe/Rome', 'yyyy-MM-dd');
  if (v === name) return '';
  return v;
}

/** Every Releases row as an object (fixed column names, see the header note), with its sheet row number. */
function trReleases_() {
  var v = SpreadsheetApp.getActive().getSheetByName('Releases').getDataRange().getValues(), releases = [];
  v.slice(1).forEach(function (row, i) {
    var o = { row: i + 2 };
    TR.COLS.forEach(function (c, j) { o[c] = trCell_(row[j], c); });
    o.status = String(o.status || '').toLowerCase().trim();
    if (o.key || o.title) releases.push(o);
  });
  return releases;
}

function api_tracker() {
  var ss = SpreadsheetApp.getActive(), releases = trReleases_();
  var tot = ss.getSheetByName('Totali'), totali = [];
  if (tot && tot.getLastRow() > 1) {
    var tv = tot.getDataRange().getValues(), head = tv[0], col = {};
    head.forEach(function (h, i) { col[h] = i; });
    tv.slice(1).forEach(function (row) {
      var o = {};
      TR.TOTALI.forEach(function (c) { o[c] = col[c] === undefined ? '' : trCell_(row[col[c]], c); });
      if (o.date) totali.push(o);
    });
    totali.sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
  }
  return { releases: releases, totali: totali };
}

/** Moves one release one step on, e.g. ordered → arrived. Refuses a row that is not the one the page showed, or a step back. */
function api_setReleaseStatus(row, key, next) {
  if (ARR.ORDER.indexOf(next) < 0) throw new Error('unknown status ' + next);
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = SpreadsheetApp.getActive().getSheetByName('Releases');
    row = +row;
    if (!(row >= 2 && row <= sh.getLastRow())) throw new Error('bad row ' + row);
    var cur = sh.getRange(row, 1, 1, 2).getValues()[0];       // key, status
    if (String(cur[0]) !== String(key)) throw new Error('the sheet changed: reload the page');
    var now = String(cur[1]).toLowerCase().trim();
    if (ARR.ORDER.indexOf(next) <= ARR.ORDER.indexOf(now)) throw new Error('status only moves forward (' + now + ' → ' + next + ')');
    sh.getRange(row, 2).setValue(next);
    return true;
  } finally { lock.releaseLock(); }
}

/* ------------------------------ price + release date from the store page ------------------------------ */

var TR_SKIP_HOST = /(^|\.)(discogs\.com|google\.com|samply\.app|youtube\.com|youtu\.be|soundcloud\.com|facebook\.com|instagram\.com)$/i;

/** The record's own store links, in the order the sheet lists them. */
function trLinks_(r) {
  var raw = [r.other_links, r.clone, r.bandcamp].join(' ').split(/\s+/), seen = {}, out = [];
  raw.forEach(function (u) {
    if (!/^https:\/\//.test(u)) return;
    var host = P.hostOf(u); if (!host || TR_SKIP_HOST.test(host) || seen[u]) return;
    seen[u] = 1; out.push({ url: u, host: host.replace(/^www\./, '') });
  });
  return out.slice(0, 4);
}

function trFetch_(u) {
  var res = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true,
    headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 'Accept-Language': 'en' } });
  var code = res.getResponseCode();
  return code === 200 ? { html: res.getContentText() } : { error: code };
}

/**
 * Reads the price and the release date from the record's own store link(s) and saves them on its Releases row:
 *   price, release_date      ← the first store link that says them (fills expected_arrival too, only if it is empty)
 *   best_price, best_shop    ← the lowest price among the OTHER store links of the same row (rough EUR comparison)
 * Shops that refuse the request (Cloudflare 403) are reported and skipped. Nothing is guessed.
 * Falls back to the price the promo email gave (Links tab) when the page cannot be read.
 */
function api_refreshRelease(row, key) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName('Releases');
    row = +row;
    if (!(row >= 2 && row <= sh.getLastRow())) throw new Error('bad row ' + row);
    var vals = sh.getRange(row, 1, 1, TR.COLS.length).getValues()[0], r = {};
    TR.COLS.forEach(function (c, j) { r[c] = trCell_(vals[j], c); });
    if (String(r.key) !== String(key)) throw new Error('the sheet changed: reload the page');
    var links = trLinks_(r), notes = [], found = [];
    links.forEach(function (l) {
      var got = trFetch_(l.url);
      if (got.error) { notes.push(l.host + ' ' + got.error); return; }
      var info = P.pageInfo(got.html);
      if (info.price || info.release) found.push({ host: l.host, url: l.url, info: info });
      else notes.push(l.host + ': no price/date on the page');
    });
    var out = { price: r.price, release_date: r.release_date, expected_arrival: r.expected_arrival, best_price: r.best_price, best_shop: r.best_shop, notes: notes };
    var first = found.filter(function (f) { return f.info.price; })[0];
    if (first) out.price = first.info.price + ' ' + (first.info.currency || 'EUR');
    else {                                                       // page unreadable: use the price the promo email gave
      var lk = sheet_('Links').getDataRange().getValues(), h = lk[0], iu = h.indexOf('url'), ip = h.indexOf('price'), ic = h.indexOf('currency');
      var mine = links.map(function (l) { return P.normUrl(l.url); });
      for (var i = 1; i < lk.length; i++) {
        if (lk[i][ip] && mine.indexOf(P.normUrl(String(lk[i][iu]))) >= 0) { out.price = lk[i][ip] + ' ' + (lk[i][ic] || 'EUR'); notes.push('price from the promo email'); break; }
      }
    }
    var rel = found.filter(function (f) { return f.info.release; })[0];
    if (rel) { out.release_date = rel.info.release; if (!r.expected_arrival) out.expected_arrival = rel.info.release; }
    var others = found.filter(function (f) { return f.info.price && (!first || f.url !== first.url); })
      .map(function (f) { return { f: f, eur: P.toEur(f.info.price, f.info.currency || 'EUR') }; })
      .filter(function (x) { return !isNaN(x.eur); }).sort(function (a, b) { return a.eur - b.eur; });
    var base = first ? P.toEur(first.info.price, first.info.currency || 'EUR') : NaN;
    if (others.length && (isNaN(base) || others[0].eur < base)) {
      out.best_price = others[0].f.info.price + ' ' + (others[0].f.info.currency || 'EUR'); out.best_shop = others[0].f.host;
    } else if (found.length) { out.best_price = ''; out.best_shop = ''; }
    var col = {}; TR.COLS.forEach(function (c, j) { col[c] = j + 1; });
    ['price', 'release_date', 'expected_arrival', 'best_price', 'best_shop'].forEach(function (c) {
      if (String(out[c]) !== String(r[c])) sh.getRange(row, col[c]).setValue(out[c]);
    });
    return out;
  } finally { lock.releaseLock(); }
}

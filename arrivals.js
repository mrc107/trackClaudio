/**
 * Arrivi: the "a box arrived" page of the Ultrasuoni tracker web app.
 *
 *   1. the box starts from the Releases tab: arrived / paid / shipped rows are pre-ticked (the shipment guess),
 *      open orders are listed unticked, anything else can be found on Discogs and added;
 *   2. each ticked record gets its exact Discogs release (preselected only when exactly one vinyl release
 *      has that exact catno; otherwise you pick, or paste an ID / URL);
 *   3. "Aggiungi a Discogs" adds the ticked ones (topping up to the number of copies, never more),
 *      moves their Releases row to "collected" (status only moves forward) and logs everything in "Arrivi";
 *   4. labels: on the Mac, `arrivals.py run` picks up what was just added to the collection.
 *
 * Self-contained: needs only sheet_() from Code.js and a DISCOGS_TOKEN Script Property (menu Arrivi → Imposta token).
 * Entry: doGet(e) routes ?view=arrivi here (see the 2-line change in Inbox.gs).
 */

var ARR = {
  DISCOGS_USER: 'Mrcpr',
  GUESS: ['shipped', 'arrived', 'paid'],
  PENDING: ['ordered'],
  ORDER: ['promo', 'wishlist', 'ordered', 'shipped', 'arrived', 'paid', 'collected'],
  LOG_COLS: ['date', 'key', 'artist', 'title', 'catno', 'release_id', 'release', 'copies', 'result', 'source'],
  BOX_KEY: 'ARRIVI_BOX',
};

/** The web app's own URL, so the two pages can link to each other. */
function arr_url() { return ScriptApp.getService().getUrl(); }

/** Sheet menu (called from onOpen in Code.js). */
function arrMenu_() {
  SpreadsheetApp.getUi().createMenu('Arrivi').addItem('Imposta token Discogs…', 'arrSetToken').addToUi();
}

/** Keeps the Discogs personal access token in Script Properties (never in a cell or a log). */
function arrSetToken() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Token Discogs', 'Discogs → Settings → Developers → Generate new token. Incollalo qui:', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK || !r.getResponseText().trim()) return;
  PropertiesService.getScriptProperties().setProperty('DISCOGS_TOKEN', r.getResponseText().trim());
  ui.alert('Token salvato.');
}

function arrivalsPage_() {
  return HtmlService.createHtmlOutputFromFile('Arrivals').setTitle('Arrivi')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** The box: saved state if you already started, otherwise built from the Releases tab. */
function arr_box() {
  var saved = PropertiesService.getUserProperties().getProperty(ARR.BOX_KEY);
  if (saved) return JSON.parse(saved);
  return arrFromReleases_();
}

/** Throw away the saved box and rebuild it from the Releases tab. */
function arr_reset() {
  PropertiesService.getUserProperties().deleteProperty(ARR.BOX_KEY);
  return arrFromReleases_();
}

function arr_save(rows) {
  PropertiesService.getUserProperties().setProperty(ARR.BOX_KEY, JSON.stringify(rows));
  return true;
}

function arrFromReleases_() {
  var rel = releases_();
  var out = rel.rows.filter(function (r) {
    return ARR.GUESS.indexOf(r.status) >= 0 || ARR.PENDING.indexOf(r.status) >= 0;
  }).map(function (r) {
    var m = String(r.notes || '').match(/(\d+)\s*cop/i);
    var guess = ARR.GUESS.indexOf(r.status) >= 0;
    return { key: r.key, artist: r.artist, title: r.title, label: r.label, catno: String(r.catno || ''),
      status: r.status, source: guess ? 'shipment guess' : 'pending order', include: guess,
      copies: m ? +m[1] : 1, discogs_id: '', discogs_title: '', note: String(r.notes || ''), result: '',
      date: String(r.arrived_date || r.order_date || '') };
  });
  out.sort(function (a, b) { return (b.include - a.include) || (a.date < b.date ? 1 : -1); });
  return out;
}

/* ------------------------------ Discogs ------------------------------ */

function discogs_(path, method) {
  var tok = PropertiesService.getScriptProperties().getProperty('DISCOGS_TOKEN');
  if (!tok) throw new Error('Nessun token Discogs: dal foglio, menu Arrivi → Imposta token Discogs…');
  var res = UrlFetchApp.fetch('https://api.discogs.com' + path, { method: method || 'get', muteHttpExceptions: true,
    headers: { Authorization: 'Discogs token=' + tok, 'User-Agent': 'UltrasuoniInbox/1.0' } });
  var code = res.getResponseCode();
  if (code === 429) { Utilities.sleep(2000); return discogs_(path, method); }
  if (code >= 300) throw new Error('Discogs ' + code + ' on ' + path.split('?')[0]);
  var txt = res.getContentText();
  Utilities.sleep(1100);                                  // 60 requests a minute
  return txt ? JSON.parse(txt) : {};
}

function normCat_(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

/** "Balearic London Balearic London Edits Vol. 4" -> "Balearic London 4": each word once, filler words dropped. */
function simplifyQ_(q) {
  var seen = {}, out = [];
  String(q).split(/\s+/).forEach(function (w) {
    var k = w.toLowerCase();
    if (!w || /^(edits?|ep|lp|vol\.?|volume|12"|7")$/.test(k) || seen[k]) return;
    seen[k] = 1; out.push(w);
  });
  return out.join(' ');
}

/** Candidates for one record: by catno first, by artist + title if that finds nothing. */
function arr_search(catno, q) {
  var base = '/database/search?type=release&per_page=15';
  var d = catno ? discogs_(base + '&catno=' + encodeURIComponent(catno)) : { results: [] };
  if (!(d.results || []).length && q) d = discogs_(base + '&q=' + encodeURIComponent(q));
  if (!(d.results || []).length && q) {                    // still nothing: same words, without repeats and filler (Edits, EP, Vol.)
    var q2 = simplifyQ_(q);
    if (q2 && q2 !== q) d = discogs_(base + '&q=' + encodeURIComponent(q2));
  }
  var list = (d.results || []).map(function (r) {
    var f = r.format || [];
    return { id: String(r.id), title: r.title || '', catno: r.catno || '', year: String(r.year || ''),
      country: r.country || '', format: f.join(', '), vinyl: f.indexOf('Vinyl') >= 0, thumb: r.thumb || '' };
  });
  list.sort(function (a, b) { return b.vinyl - a.vinyl; });
  var sure = list.filter(function (r) { return r.vinyl && catno && normCat_(r.catno) === normCat_(catno); });
  return { results: list, sure: sure.length === 1 ? sure[0].id : '' };
}

/**
 * Adds every ticked row with a release picked. Tops each release up to `copies` instances, so pressing twice
 * adds nothing new. Then: Releases row → collected (only if that's a step forward), one line per record in "Arrivi".
 */
function arr_add(rows) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var user = encodeURIComponent(ARR.DISCOGS_USER), rel = releases_(), log = [], today = new Date();
    rows.forEach(function (r) {
      if (!r.include || !r.discogs_id) return;
      var id = String(r.discogs_id).replace(/\D/g, '');
      var have = (discogs_('/users/' + user + '/collection/releases/' + id).releases || []).length;
      var need = Math.max(0, (+r.copies || 1) - have);
      for (var i = 0; i < need; i++) discogs_('/users/' + user + '/collection/folders/1/releases/' + id, 'post');
      r.result = need ? 'aggiunto ' + need + '×' : 'già in collezione (' + have + '×)';
      if (r.key && rel.byKey[r.key]) rel.advance(r.key, 'collected');
      log.push([today, r.key || '', r.artist, r.title, r.catno, id, r.discogs_title, +r.copies || 1, r.result, r.source]);
    });
    rel.flush();
    if (log.length) {
      var sh = sheet_('Arrivi');
      if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, ARR.LOG_COLS.length).setValues([ARR.LOG_COLS]).setFontWeight('bold');
      sh.getRange(sh.getLastRow() + 1, 1, log.length, ARR.LOG_COLS.length).setValues(log);
    }
    arr_save(rows);
    return { rows: rows, n: log.length };
  } finally { lock.releaseLock(); }
}

/* ------------------------------ Releases tab ------------------------------ */

function releases_() {
  var sh = SpreadsheetApp.getActive().getSheetByName('Releases');
  var v = sh.getDataRange().getValues(), head = v[0], col = {}, rows = [], byKey = {}, dirty = {};
  head.forEach(function (h, i) { col[h] = i; });
  v.slice(1).forEach(function (row, i) {
    if (!row[col.key] && !row[col.title]) return;
    var o = { _row: i + 2 };
    head.forEach(function (h, j) { o[h] = row[j] instanceof Date ? Utilities.formatDate(row[j], 'Europe/Rome', 'yyyy-MM-dd') : row[j]; });
    o.status = String(o.status || '').toLowerCase().trim();
    rows.push(o); if (o.key) byKey[o.key] = o;
  });
  return {
    rows: rows, byKey: byKey,
    advance: function (key, status) {
      var o = byKey[key];
      if (o && ARR.ORDER.indexOf(status) > ARR.ORDER.indexOf(o.status)) { o.status = status; dirty[o._row] = o; }
    },
    flush: function () {
      Object.keys(dirty).forEach(function (r) { sh.getRange(+r, col.status + 1).setValue(dirty[r].status); });
    },
  };
}

/* ------------------------------ digital version ------------------------------ */

/**
 * Where to get the digital version of one record. Bandcamp first: the tracker's own bandcamp link if the row has
 * one, otherwise Bandcamp's search (a hit counts as a match only when title AND artist agree; a title-only hit is
 * shown as "forse" with the Bandcamp artist, never as a match). The other stores get a ready search link.
 */
function arr_digital(row) {
  var artist = String(row.artist || ''), title = String(row.title || '').replace(/\b(ep|lp|vol\.?)\b/ig, ' ');
  var out = { bandcamp: [], stores: [] };
  var rel = row.key ? releases_().byKey[row.key] : null;
  if (rel && /bandcamp\.com/.test(String(rel.bandcamp || ''))) {
    out.bandcamp.push({ url: String(rel.bandcamp).split(/\s+/)[0], name: 'link dal tracker', match: 'tracker' });
  }
  var seen = {};
  [artist + ' ' + title, title].forEach(function (q) {
    if (!q.trim()) return;
    var res = UrlFetchApp.fetch('https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ search_text: q.trim(), search_filter: 'a', full_page: false, fan_id: null }) });
    if (res.getResponseCode() !== 200) return;
    (((JSON.parse(res.getContentText()).auto || {}).results) || []).forEach(function (r) {
      if (seen[r.item_url_path]) return;
      seen[r.item_url_path] = 1;
      var t = overlap_(title, r.name), a = /^various/i.test(artist) ? 1 : overlap_(artist, r.band_name);
      if (t < 0.6) return;
      out.bandcamp.push({ url: r.item_url_path, name: r.band_name + ' – ' + r.name, img: r.img || '',
        match: a >= 0.5 ? 'match' : 'forse' });
    });
  });
  out.bandcamp.sort(function (x, y) { return ['tracker', 'match', 'forse'].indexOf(x.match) - ['tracker', 'match', 'forse'].indexOf(y.match); });
  var q = encodeURIComponent((artist + ' ' + title).replace(/\s+/g, ' ').trim());
  out.stores = [
    { name: 'Beatport', url: 'https://www.beatport.com/search/releases?q=' + q },
    { name: 'Traxsource', url: 'https://www.traxsource.com/search?term=' + q },
    { name: 'Bleep', url: 'https://bleep.com/search?q=' + q },
    { name: 'Juno Download', url: 'https://www.junodownload.com/search/?q%5Ball%5D%5B%5D=' + q },
  ];
  return out;
}

/** Share of the words of `a` that appear in `b` (lowercase, accents and punctuation ignored). */
function overlap_(a, b) {
  var w = function (s) {
    return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (x) { return x && ['the', 'ep', 'lp', 'and', 'a'].indexOf(x) < 0; });
  };
  var A = w(a), B = w(b);
  if (!A.length) return 0;
  return A.filter(function (x) { return B.indexOf(x) >= 0; }).length / A.length;
}

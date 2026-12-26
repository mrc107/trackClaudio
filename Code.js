/**
 * Ultrasuoni listening inbox: Apps Script web app bound to the "Ultrasuoni tracker" Sheet.
 *
 *  syncInbox()  (trigger, every 30 min)  Gmail → Links tab (one row per preview link) → your "ordino" mails → Releases (orders.js) → resolve previews
 *  doGet()      the web app (Inbox.html): cards + player with pitch fader + Order / Wishlist / Skip
 *
 * Deterministic: no LLM. Gmail is only changed by your button presses (draft reply, archive). The one automatic Sheet
 * write besides the Links tab: new orders into Releases + `_processed` (orders.js, since 2026-12-21).
 */

var CFG = {
  // Shops, filters and the Discogs user are set on the website (Settings) and kept in Script Properties. The values below are only
  // the starting point used until Settings has been saved once (the owner's setup); a new install ignores nothing and saves its own.
  SHOP: ['ultrasuonirecord@gmail.com', 'ultrasuonirecord@fastwebnet.it'],
  LOOKBACK_DAYS: 21,
  // Optional Gmail filters (Settings → Gmail labels). With none there is one inbox: every mail from a shop is kept.
  // Otherwise genre mailings are kept only if the thread carries one of these labels, plus emails whose subject
  // contains PERSONAL_WORD (a tip meant for you; '' = none).
  PERSONAL_WORD: 'marco',
  TASTE_LABELS: ['_us/deeptechno', '_us/dubtechno', '_us/minimal', '_us/dubhouse', '_us/psychedelictechno',
    '_us/z_general/.house', '_us/z_general/.deephouse', '_us/z_general/.dub', '_us/z_general/.progressivehouse',
    '_us/progressive', '_us/z_general/.tech-house'],
  NON_GENRE: ['_us', '_us/_orders', '_us/_shipped', '_us/_priority', '_us/logged-orders', '_us/z_general', '_us/various'],
  MAX_THREADS_PER_RUN: 120,
  MAX_RESOLVE_PER_RUN: 30,
  MAX_RUN_MS: 5 * 60 * 1000,
  UA: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
};

/**
 * The Links columns come from schema.js (SCHEMA.Links), defined once for the Sheet now and SQLite later. A function, not a top-level
 * var: Apps Script loads files in its own order, and a var here would read SCHEMA before schema.js has run.
 */
function linkCols_() { return SCHEMA.Links; }
var OPEN = 'open', DONE = ['ordered', 'skipped'];

/* ============================== setup ============================== */

function setupInbox() {
  var sh = sheet_('Links');
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, linkCols_().length).setValues([linkCols_()]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'syncInbox'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('syncInbox').timeBased().everyMinutes(30).create();
  var p = PropertiesService.getScriptProperties();
  if (p.getProperty('SEND_ORDERS') === null) p.setProperty('SEND_ORDERS', 'false');
  if (!settings_().saved) { try { addShopWizard(); } catch (e) {} }     // first install: ask for the first shop (no UI when run from a trigger)
  syncInbox();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Inbox')
    .addItem('Sync now', 'syncInbox')
    .addItem('Re-resolve previews (all open)', 'reresolveOpen')
    .addItem('Add a shop…', 'addShopWizard')
    .addItem('Setup / reinstall trigger', 'setupInbox')
    .addItem('Create API key', 'apiCreateKey')
    .addToUi();
  arrMenu_();
}

/* ============================== sync ============================== */

function syncInbox() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  var t0 = Date.now();
  try {
    var db = new LinkDb_();
    ingest_(db, t0);
    confirmWebOrders_(db);
    try { logOrdersToReleases_(); } catch (e) { console.error('orders -> Releases: ' + e); }   // orders.js
    resolvePending_(db, t0);
  } finally { lock.releaseLock(); }
}

function ingest_(db, t0) {
  var cfg = settings_(), shops = cfg.shops;
  if (!shops.length) return;
  var from = '(' + shops.map(function (a) { return 'from:' + a.email; }).join(' OR ') + ')';
  var q = from + ' -subject:totale newer_than:' + CFG.LOOKBACK_DAYS + 'd';
  var threads = GmailApp.search(q, 0, CFG.MAX_THREADS_PER_RUN);
  var ord = orderedSets_(), orderedThreads = ord.threads, orderedLinks = ord.links;
  threads.forEach(function (t) {
    if (Date.now() - t0 > CFG.MAX_RUN_MS / 2) return;
    var labels = t.getLabels().map(function (l) { return l.getName(); });
    var kt = P.keepThread(cfg.tasteLabels, cfg.personalWord, labels, t.getFirstMessageSubject());
    var personal = kt.personal;
    if (!kt.keep) return;
    var genres = P.genresFromLabels(labels, CFG.NON_GENRE).join(' / ');
    var priority = labels.indexOf('_us/_priority') >= 0 ? 'yes' : '';
    t.getMessages().forEach(function (m) {
      var shop = P.shopFor(shops, m.getFrom());
      if (!shop) return;
      var own = P.ownText(m.getPlainBody());
      P.extractUrls(own).forEach(function (u) {
        var id = P.linkId(u), cur = db.get(id);
        if (cur) { db.addThread(id, t.getId()); return; }
        var done = orderedThreads[t.getId()] || orderedLinks[id];
        db.add({
          id: id, status: done ? 'ordered' : OPEN, url: u, host: P.hostOf(u), kind: P.kindOf(u),
          context: P.contextFor(own, u), catno: P.guessCatno([P.contextFor(own, u), u]), genres: genres,
          personal: personal ? 'yes' : '', priority: priority, thread_ids: t.getId(), msg_id: m.getId(),
          received: m.getDate(), subject: m.getSubject(), shop: shop.email,
          notes: orderedLinks[id] ? 'ordered via email: ' + orderedLinks[id] : orderedThreads[t.getId()] ? 'you already replied "ordino" in this thread' : '',
        });
      });
    });
  });
  db.rows().forEach(function (r) {
    // orders sent from a new thread (changed subject) or by email elsewhere: close cards that are still open
    if ((r.status === OPEN || r.status === 'wishlist') && orderedLinks[r.id]) {
      r.status = 'ordered'; r.decided_at = new Date(); r.notes = 'ordered via email: ' + orderedLinks[r.id]; db.touch(r.id);
    }
    // Clone snippets saved before the Dec 2026 fix were cut at the space (".../85775/1", a 404): resolve again
    if (r.resolved_at && /clone\.nl\/platen\/mp3\/\d+\/\d+\s*(\n|$)/.test(String(r.mp3s || ''))) { r.resolved_at = ''; db.touch(r.id); }
  });
  db.flush();
}

/**
 * Marco's sent orders → { threads: ids of threads with an order, links: linkId → order subject }.
 * Changing the subject of a reply makes Gmail start a NEW thread, so orders are also matched by the
 * promo link quoted (or pasted) in the order email. If the email holds several links, only those whose
 * URL shares a word with the order subject are counted, so a quoted list doesn't close everything.
 * query (optional): another Gmail search for the sent mails ("Load one more month" passes the month's window); default = the
 * last CFG.LOOKBACK_DAYS + 60 days, which is what the 30-min sync uses.
 */
function orderedSets_(query) {
  var out = { threads: {}, links: {} };
  var shops = shops_().filter(function (a) { return a.order === 'mail'; });     // web shops have no "ordino" mails
  if (!shops.length) return out;
  var q = query || 'in:sent (' + shops.map(function (a) { return 'to:' + a.email; }).join(' OR ') + ') newer_than:' + (CFG.LOOKBACK_DAYS + 60) + 'd';
  GmailApp.search(q, 0, 300).forEach(function (t) {
    t.getMessages().forEach(function (m) {
      if (P.shopFor(shops, m.getFrom())) return;
      var body = m.getPlainBody();
      if (!P.isOrderText(P.ownText(body))) return;
      out.threads[t.getId()] = 1;
      P.orderedUrls(m.getSubject(), body).forEach(function (u) { out.links[P.linkId(u)] = m.getSubject() || 'ordino'; });
    });
  });
  return out;
}

function resolvePending_(db, t0) {
  var n = 0;
  db.rows().forEach(function (r) {
    if (r.resolved_at || n >= CFG.MAX_RESOLVE_PER_RUN || Date.now() - t0 > CFG.MAX_RUN_MS) return;
    try { resolveOne_(r); } catch (e) { r.notes = trim_((r.notes ? r.notes + ' | ' : '') + 'resolve: ' + e.message); }
    r.resolved_at = new Date();
    db.touch(r.id);
    n++;
  });
  db.flush();
}

function reresolveOpen() {
  var db = new LinkDb_();
  db.rows().forEach(function (r) {
    if (r.status === OPEN || r.status === 'wishlist') { r.resolved_at = ''; r.catno = P.guessCatno([r.context]); r.title = ''; db.touch(r.id); }
  });
  db.flush();
  resolvePending_(db, Date.now());
}

/** Page metadata + preview sources for one link. */
function resolveOne_(r) {
  if (r.kind === 'drive' || r.kind === 'samply') { r.title = r.title || r.context; return; }
  var html = fetch_(r.url);
  if (html) {
    var og = P.ogMeta(html);
    r.title = P.cleanTitle(og.title) || r.context;
    r.image = og.image && /^https:\/\//.test(og.image) ? og.image : '';
    if (r.kind === 'bandcamp') {
      var bc = P.parseBandcamp(html);
      if (bc) r.title = (bc.artist ? bc.artist + ' - ' : '') + (bc.album || r.title);
    } else if (r.kind === 'store' || r.kind === 'deejay') {
      var snip = P.storeSnippets(r.url, html);
      r.mp3s = (snip.length ? snip : P.findMp3s(html, r.url)).slice(0, 12).join('\n');
    }
    if (!r.catno) r.catno = P.labeledCatno(html) || P.guessCatno([r.context, og.title, r.url, og.description]
      .concat(lines_(r.mp3s).map(function (u) { return u.split('/').pop().replace(/[ab]?\d?\.mp3.*$/i, ''); })));
  }
  if (!r.title) r.title = r.context || P.slugTitle(r.url);
  if (r.kind === 'deejay') { r.deejay_url = r.url; r.deejay_mp3s = r.mp3s; return; }
  var dj = deejayLookup_(r.catno, r.title);
  if (dj) { r.deejay_url = dj.url; r.deejay_mp3s = dj.mp3s.join('\n'); }
}

/** Find the same release on deejay.de (by catalog number, then by title) and collect its snippet mp3s. */
function deejayLookup_(catno, title) {
  var queries = [];
  if (catno) queries.push(catno);
  if (title && title.length > 6) queries.push(title.replace(/[^\w\s-]/g, ' ').replace(/\s+/g, ' ').slice(0, 60));
  for (var i = 0; i < queries.length; i++) {
    var html = fetch_(P.deejaySearchUrl(queries[i]));
    if (!html) continue;
    var hits = P.parseDeejaySearch(html);
    // a catno query must hit a product whose slug contains that catno, a title query must be a single hit
    var pick = i === 0 && catno
      ? hits.filter(function (u) { return u.toUpperCase().indexOf(catno.replace(/[- ]/g, '')) >= 0; })[0]
      : (hits.length === 1 ? hits[0] : null);
    if (!pick) continue;
    var page = fetch_(pick);
    var mp3s = page ? P.findMp3s(page, pick) : [];
    if (mp3s.length) return { url: pick, mp3s: mp3s.slice(0, 12) };
    return { url: pick, mp3s: [] };
  }
  return null;
}

function fetch_(url) {
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true,
    headers: { 'User-Agent': CFG.UA, 'Accept-Language': 'en,it;q=0.8' } });
  var code = res.getResponseCode();
  return code >= 200 && code < 300 ? res.getContentText() : '';
}

/** Run from the editor: shows what each site returns to Google's servers (code, size, mp3s, deejay hits). */
function diagFetch() {
  ['https://www.deejay.de/EYA034', 'https://www.deejay.de/DKMNTL109',
   'https://www.vinylfuture.com/Haris_Sleep_Another_Day_NT04_Vinyl__1273095', 'https://www.juno.co.uk/',
   'https://clone.nl/item85775.html', 'https://www.redeyerecords.co.uk/vinyl/203575-eya034-agostino-casillo-night-mechanics-ep/',
  ].forEach(function (u) {
    var res = UrlFetchApp.fetch(u, { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': CFG.UA } });
    var html = res.getContentText();
    console.log(res.getResponseCode() + ' ' + html.length + 'B ' + u + ' | mp3s=' + P.findMp3s(html, u).length +
      ' | snippets=' + P.storeSnippets(u, html).length +
      ' | deejayHits=' + P.parseDeejaySearch(html).length + ' | title=' + P.ogMeta(html).title.slice(0, 60));
  });
}

/* ============================== web app ============================== */

/** No pages, no data: the website lives elsewhere (site/) and calls doPost in Api.js. */
function doGet() {
  return ContentService.createTextOutput('trackClaudio backend').setMimeType(ContentService.MimeType.TEXT);
}

/** Cards for the UI (open + wishlist + last 50 decided). */
function api_list() {
  var db = new LinkDb_();
  var rows = db.rows().filter(function (r) { return r.status !== 'superseded'; });
  var shops = shops_(), byEmail = {};
  shops.forEach(function (a) { byEmail[a.email] = a; });
  var live = rows.filter(function (r) { return r.status === OPEN || r.status === 'wishlist'; });
  var done = rows.filter(function (r) { return DONE.indexOf(r.status) >= 0; })
    .sort(function (a, b) { return +new Date(b.decided_at || 0) - +new Date(a.decided_at || 0); }).slice(0, 50);
  return {
    setup: !settings_().saved,                                        // true until the Settings page has been saved once
    sendOrders: PropertiesService.getScriptProperties().getProperty('SEND_ORDERS') === 'true',
    cards: live.concat(done).map(function (r) {
      // google.script.run drops the whole reply if any value is a Date, so everything goes out as text
      var s = function (v) { return v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v); };
      return { id: s(r.id), status: s(r.status), url: s(r.url), host: s(r.host), kind: s(r.kind),
        title: s(r.title || r.context || r.url), context: s(r.context), catno: s(r.catno), genres: s(r.genres),
        personal: r.personal === 'yes', priority: r.priority === 'yes', image: s(r.image), deejay_url: s(r.deejay_url),
        received: r.received ? new Date(r.received).toISOString() : '', subject: s(r.subject), msg_id: s(r.msg_id),
        hasDeejay: !!r.deejay_mp3s, notes: s(r.notes),
        webOrder: r.web_order ? new Date(r.web_order).toISOString() : '', shop: byEmail[r.shop] ? byEmail[r.shop].name : '', orderVia: byEmail[r.shop] && byEmail[r.shop].order === 'web' ? 'web' : 'mail' };
    }),
  };
}

/** Playable sources for one card, deejay.de first. Bandcamp mp3 links expire, so they're fetched fresh. */
function api_sources(id) {
  var r = new LinkDb_().get(id);
  if (!r) throw new Error('unknown link ' + id);
  var rec = { kind: r.kind, host: r.host, url: r.url, mp3s: lines_(r.mp3s),
    deejay: lines_(r.deejay_mp3s).map(function (u, i) { return { title: trackName_(u, i), mp3: u }; }) };
  var list = P.rankSources(rec);
  list.forEach(function (s) {
    if (s.live) {
      var c = CacheService.getScriptCache(), k = 'bc_' + id, hit = c.get(k);
      var bc = hit ? JSON.parse(hit) : P.parseBandcamp(fetch_(r.url) || '');
      if (bc && !hit) c.put(k, JSON.stringify(bc), 1800);
      s.tracks = bc ? bc.tracks.filter(function (t) { return t.mp3; }) : [];
    }
  });
  if (SRC_BLOCKED.test(String(r.host).replace(/^www\./, ''))) {       // clips behind a bot check never play here
    list = list.filter(function (s) { return s.src !== r.host; });
    var g = discogsVideos_(r);
    if (g) list.push(g);
  }
  return list.filter(function (s) { return s.embed || (s.tracks && s.tracks.length); });
}

var SRC_BLOCKED = /(^|\.)(juno\.co\.uk|wordandsound\.net)$/;

/**
 * For stores that block clips: the YouTube videos Discogs lists for the same release. The release is a GUESS
 * (see P.guessRelease), so the source is labelled "maybe" and names the Discogs record it matched. Cached 6 h, also when nothing was found.
 */
function discogsVideos_(r) {
  var cache = CacheService.getScriptCache(), k = 'dgv_' + r.id, hit = cache.get(k);
  if (hit) return hit === '-' ? null : JSON.parse(hit);
  var out = null;
  try {
    var q = String(r.title || '').trim(), res = arr_search(r.catno || '', q);
    var m = P.guessRelease(q, r.catno || '', res.results);
    if (m) {
      var rel = discogs_('/releases/' + m.id), embed = P.youtubePlaylist((rel.videos || []).map(function (v) { return v.uri; }));
      if (embed) out = { src: 'YouTube via Discogs (maybe)', embed: embed, guess: true, matched: m.title, discogs: 'https://www.discogs.com/release/' + m.id };
    }
  } catch (e) { return null; }                                 // no token / Discogs down: no guess, not cached
  cache.put(k, out ? JSON.stringify(out) : '-', 21600);
  return out;
}

/** Fallback when a store blocks hot-linking: stream the snippet through Apps Script as a data: URI. */
function api_audio(url) {
  if (!/^https:\/\//.test(url) || !/\.mp3(\?|$)|bcbits\.com\/stream|clone\.nl\/platen\/mp3\//.test(url)) throw new Error('not an audio url');
  var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': CFG.UA, Referer: url } });
  if (res.getResponseCode() !== 200) throw new Error('audio ' + res.getResponseCode());
  var blob = res.getBlob();
  if (blob.getBytes().length > 12 * 1024 * 1024) throw new Error('audio too large');
  return 'data:audio/mpeg;base64,' + Utilities.base64Encode(blob.getBytes());
}

/**
 * Button actions. order → draft (or send) "ordino" reply in the promo thread; wishlist; skip; reopen (undo).
 * The order body is "ordino" + the original promo link on its own line, as a hyperlink.
 * After order/skip, every thread whose links are all ordered/skipped is archived; reopen moves them back.
 */
function api_act(id, action, draftOnly) {
  var label = '';
  if (action === 'order') {                                       // read the shop page BEFORE the lock: a slow shop must not block other buttons
    var peek = new LinkDb_().get(id), ps = peek && shopOf_(peek);
    if (peek && !(ps && ps.order === 'web')) label = orderLabel_(peek, ps);
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var db = new LinkDb_(), r = db.get(id);
    if (!r) throw new Error('unknown link ' + id);
    var out = { id: id, archived: [], unarchived: [] };
    var shop = action === 'order' ? shopOf_(r) : null;
    if (action === 'order' && shop && shop.order === 'web') {
      // web shop: nothing is mailed; the browser goes to the shop to put the release in the cart
      // NOT ordered yet: it becomes ordered when the shop's confirmation mail is found (confirmWebOrders_)
      out.web = P.cartUrl(shop, r, fetch_); out.shop = shop.name;
      r.web_order = new Date(); r.notes = trim_((r.notes ? r.notes + ' | ' : '') + 'opened ' + shop.name + ', waiting for its confirmation mail');
    } else if (action === 'order') {
      var send = PropertiesService.getScriptProperties().getProperty('SEND_ORDERS') === 'true' && !draftOnly;   // draftOnly: the phone page never sends mail
      var msg = GmailApp.getMessageById(r.msg_id);
      var body = P.orderBody(r.url);
      var opts = { subject: P.orderSubject(r, label), htmlBody: body.html };
      if (send) { msg.reply(body.plain, opts); out.sent = true; }
      else { var d = msg.createDraftReply(body.plain, opts); r.draft_id = d.getId(); out.draft = true; }
      r.status = 'ordered';
    } else if (action === 'skip') { r.status = 'skipped'; r.web_order = ''; }
    else if (action === 'wishlist') r.status = 'wishlist';
    else if (action === 'reopen') {
      if (r.draft_id) { try { GmailApp.getDraft(r.draft_id).deleteDraft(); out.draftDeleted = true; } catch (e) {} r.draft_id = ''; }
      r.status = OPEN; r.web_order = '';
    } else throw new Error('unknown action ' + action);
    r.decided_at = action === 'reopen' || out.web ? '' : new Date();
    db.touch(id);
    db.flush();
    syncThreads_(db, r, action === 'reopen', out, true);
    return out;
  } finally { lock.releaseLock(); }
}

/**
 * Archive the promo threads whose links are all decided; after a reopen, move them back to the inbox.
 * withLabel (button presses only, not the 30-min sync): also the _us/z_general rule of backfill.js, see zgLabels_.
 */
function syncThreads_(db, r, reopened, out, withLabel) {
  var items = [];
  lines_(String(r.thread_ids).replace(/,/g, '\n')).forEach(function (tid) {
    var t = GmailApp.getThreadById(tid);
    if (!t) return;
    var siblings = db.rows().filter(function (x) { return String(x.thread_ids).split(',').indexOf(tid) >= 0; });
    var allDone = siblings.every(function (x) { return DONE.indexOf(x.status) >= 0; });
    if (allDone && t.isInInbox()) { t.moveToArchive(); out.archived.push(t.getFirstMessageSubject()); }
    if (!allDone && reopened && !t.isInInbox()) { t.moveToInbox(); out.unarchived.push(t.getFirstMessageSubject()); }
    items.push({ t: t, siblings: siblings });
  });
  if (withLabel) { try { zgLabels_(db, items); } catch (e) { console.error('label ' + B.LABEL + ': ' + e); } }
}

/**
 * Label _us/z_general off a thread when every link of it is decided, back on when one is reopened (rule: B.threadLabelAction).
 * items: [{t, siblings}] for ALL threads of the pressed link. Every action is worked out BEFORE any zg_removed flag changes:
 * a link that sits in two threads carries ONE flag, and clearing it while handling the first thread would hide it from the second.
 * Only threads where WE took it off (Links.zg_removed = 'yes') get it back. No such label in Gmail: nothing to do.
 */
function zgLabels_(db, items) {
  var label = GmailApp.getUserLabelByName(B.LABEL);
  if (!label) return;
  var plan = items.map(function (it) {
    var has = it.t.getLabels().some(function (l) { return l.getName() === B.LABEL; });
    return { it: it, act: B.threadLabelAction(it.siblings, has) };
  });
  var changed = false;
  plan.forEach(function (p) {
    try {
      if (p.act === 'remove') {
        p.it.t.removeLabel(label);
        p.it.siblings.forEach(function (x) { x.zg_removed = 'yes'; db.touch(x.id); });
        changed = true;
      } else if (p.act === 'add') {
        p.it.t.addLabel(label);
        p.it.siblings.forEach(function (x) { if (x.zg_removed) { x.zg_removed = ''; db.touch(x.id); } });
        changed = true;
      }
    } catch (e) { console.error('label ' + B.LABEL + ' on ' + p.it.t.getId() + ': ' + e); }
  });
  if (changed) db.flush();
}

/**
 * Web orders become "ordered" only when proof arrives: a confirmation mail from the shop's own domain, sent after the
 * order page was opened, that mentions the release (link, catalogue number or title). Runs on every sync.
 */
function confirmWebOrders_(db) {
  var waiting = db.rows().filter(function (r) { return r.web_order && (r.status === OPEN || r.status === 'wishlist'); });
  if (!waiting.length) return;
  var shops = shops_(), byDomain = {};
  waiting.forEach(function (r) {
    var shop = P.shopFor(shops, r.shop || '');
    if (!shop) return;
    var d = shop.email.split('@')[1];
    (byDomain[d] = byDomain[d] || []).push({ r: r, shop: shop });
  });
  Object.keys(byDomain).forEach(function (domain) {
    var group = byDomain[domain];
    var since = Math.min.apply(null, group.map(function (g) { return +new Date(g.r.web_order); }));
    var q = 'from:@' + domain + ' after:' + Math.floor(since / 1000 - 3600);
    GmailApp.search(q, 0, 50).forEach(function (t) {
      t.getMessages().forEach(function (m) {
        if (String(m.getFrom()).toLowerCase().indexOf('@' + domain) < 0) return;
        var body = m.getPlainBody(), subject = m.getSubject();
        if (!P.isOrderConfirmation(subject, body)) return;
        group.forEach(function (g) {
          var r = g.r;
          if (r.status === 'ordered' || +m.getDate() < +new Date(r.web_order)) return;
          var basis = P.mentionsRelease(body, r);
          if (!basis) return;
          r.status = 'ordered'; r.decided_at = new Date();
          r.notes = trim_((r.notes ? r.notes + ' | ' : '') + 'confirmed by ' + g.shop.name + ' mail "' + subject + '" (matched ' + basis + ')');
          db.touch(r.id);
        });
      });
    });
  });
  db.flush();
  waiting.forEach(function (r) { if (r.status === 'ordered') syncThreads_(db, r, false, { archived: [], unarchived: [] }); });
}

function api_setSend(on) {
  PropertiesService.getScriptProperties().setProperty('SEND_ORDERS', on ? 'true' : 'false');
  return on;
}

/** The record's label: from a release already tracked with this cat#, else from the shop page. '' when neither says, or when it is only the shop's own name. */
function orderLabel_(r, shop) {
  try {
    var sh = r.catno && SpreadsheetApp.getActive().getSheetByName('Releases');
    if (sh && sh.getLastRow() > 1) {
      var v = sh.getDataRange().getValues(), c = v[0].indexOf('catno'), l = v[0].indexOf('label'), cat = String(r.catno).trim().toUpperCase();
      for (var i = 1; i < v.length; i++) if (l >= 0 && v[i][l] && String(v[i][c]).trim().toUpperCase() === cat) return String(v[i][l]);
    }
    return r.url ? P.notTheShop(P.recordLabel(fetch_(r.url)), shop && shop.name, P.hostOf(r.url)) : '';
  } catch (e) { return ''; }                                                // the order goes out without a label, it is not held up
}

/* ============================== Links table ============================== */

function LinkDb_() {
  var sh = sheet_('Links');
  if (sh.getLastRow() === 0) sh.getRange(1, 1, 1, linkCols_().length).setValues([linkCols_()]);
  var v = sh.getDataRange().getValues(), head = v[0];
  var missing = linkCols_().filter(function (c) { return head.indexOf(c) < 0; });
  if (missing.length) {                                           // a new column since this sheet was made: append it, never reorder
    sh.getRange(1, head.length + 1, 1, missing.length).setValues([missing]).setFontWeight('bold');
    head = head.concat(missing);
  }
  var byId = {}, list = [], dirty = {}, added = [];
  v.slice(1).forEach(function (row, i) {
    if (!row[0]) return;
    var o = {}; head.forEach(function (h, j) { o[h] = row[j]; });
    o._row = i + 2; byId[o.id] = o; list.push(o);
  });
  this.get = function (id) { return byId[id]; };
  this.rows = function () { return list; };
  this.touch = function (id) { dirty[id] = 1; };
  this.add = function (o) { byId[o.id] = o; list.push(o); added.push(o); };
  this.addThread = function (id, tid) {
    var o = byId[id], ids = String(o.thread_ids || '').split(',').filter(String);
    if (ids.indexOf(tid) < 0) { ids.push(tid); o.thread_ids = ids.join(','); dirty[id] = 1; }
  };
  this.flush = function () {
    var toRow = function (o) { return head.map(function (h) { return o[h] === undefined || o[h] === null ? '' : o[h]; }); };
    Object.keys(dirty).forEach(function (id) {
      var o = byId[id];
      if (o._row) sh.getRange(o._row, 1, 1, head.length).setValues([toRow(o)]);
    });
    if (added.length) {
      var start = sh.getLastRow() + 1;
      sh.getRange(start, 1, added.length, head.length).setValues(added.map(toRow));
      added.forEach(function (o, i) { o._row = start + i; });
    }
    dirty = {}; added = [];
  };
}

/* ============================== helpers ============================== */

function sheet_(name) {
  var ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
/**
 * The app's settings, kept in Script Properties (SETTINGS, JSON) and edited on the website's Settings page, never in a sheet.
 * Until they are saved once, the values in CFG apply (the owner's setup), so nothing changes by itself. `saved` says which.
 *   shops        who mails you releases, and how you order: mail (reply "ordino") or web (open the shop's cart page)
 *   tasteLabels  optional Gmail labels; empty = one inbox with every mail from a shop
 *   personalWord optional word in a subject that marks a tip meant for you
 *   discogsUser  whose Discogs collection "Add to Discogs" writes to
 */
function settings_() {
  var raw = PropertiesService.getScriptProperties().getProperty('SETTINGS'), saved = null;
  try { saved = raw ? JSON.parse(raw) : null; } catch (e) { saved = null; }
  if (saved) return { saved: true, shops: P.parseShops((saved.shops || []).map(function (x) { return [x.email, x.name, x.order, x.cart]; })),
    tasteLabels: saved.tasteLabels || [], personalWord: saved.personalWord || '', discogsUser: saved.discogsUser || '' };
  return { saved: false, shops: P.parseShops(CFG.SHOP.map(function (e) { return [e, '', 'mail', '']; })),
    tasteLabels: CFG.TASTE_LABELS, personalWord: CFG.PERSONAL_WORD, discogsUser: ARR.DISCOGS_USER };
}

function shops_() { return settings_().shops; }

/** Website → Settings: what is in force now. */
function api_getSettings() { return settings_(); }

/** Website → Settings → Save. Everything is checked first (P.validateSettings); nothing is stored if anything is wrong. */
function api_saveSettings(input) {
  var v = P.validateSettings(input);
  if (v.errors.length) throw new Error(v.errors.join('\n'));
  PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify(v.settings));
  return settings_();
}

/** The Discogs account the collection is written to (Settings), or an explanatory error. */
function discogsUser_() {
  var u = settings_().discogsUser;
  if (!u) throw new Error('Set your Discogs user first: website → Settings.');
  return u;
}

/** The shop a stored link came from: the saved address, or for older rows the sender of its mail. */
function shopOf_(r) {
  var shops = shops_();
  if (r.shop) return P.shopFor(shops, r.shop);
  try { return P.shopFor(shops, GmailApp.getMessageById(r.msg_id).getFrom()); } catch (e) { return null; }
}

/**
 * Menu Inbox → Add a shop…, and the first step of the install (setupInbox). Asks for one shop with plain dialogs and stores it in the
 * settings; everything else (more shops, labels, Discogs user) is on the website's Settings page.
 */
function addShopWizard() {
  var ui = SpreadsheetApp.getUi();
  var e = ui.prompt('Add a shop (1/3)', 'Email address the shop sends its releases from:', ui.ButtonSet.OK_CANCEL);
  if (e.getSelectedButton() !== ui.Button.OK) return false;
  var how = ui.alert('Add a shop (2/3)', 'How do you order from this shop?\n\nYES = by mail (you reply "ordino" in its email)\nNO = on its website (the Order button opens the shop)', ui.ButtonSet.YES_NO_CANCEL);
  if (how === ui.Button.CANCEL || how === ui.Button.CLOSE) return false;
  var order = how === ui.Button.YES ? 'mail' : 'web';
  var s = settings_(), cur = s.saved ? s : { shops: [], tasteLabels: [], personalWord: '', discogsUser: s.discogsUser };
  var list = cur.shops.concat([{ email: e.getResponseText(), name: '', order: order, cart: '' }]);
  try { api_saveSettings({ shops: list, tasteLabels: cur.tasteLabels, personalWord: cur.personalWord, discogsUser: cur.discogsUser }); }
  catch (err) { ui.alert('Not saved', String(err.message), ui.ButtonSet.OK); return false; }
  ui.alert('Shop added (3/3)', 'Done. More shops, Gmail labels and your Discogs user are in the website → Settings.', ui.ButtonSet.OK);
  return true;
}
function lines_(s) { return String(s || '').split(/\n/).map(function (x) { return x.trim(); }).filter(String); }
function trim_(s) { return String(s).slice(0, 500); }
function trackName_(u, i) {
  var f = decodeURIComponent(String(u).split('/').pop().split('?')[0]).replace(/\.mp3$/i, '');
  var side = f.match(/([a-d]\d?)$/i);
  return side ? side[1].toUpperCase() : 'Track ' + (i + 1);
}
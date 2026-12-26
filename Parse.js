/**
 * Parse.gs: pure, deterministic helpers (no Google services), so they can be unit-tested in Node.
 * Used by Inbox.gs (ingest + preview resolver).
 */

var P = (function () {
  var IGNORE_HOSTS = /(^|\.)(google\.com|googleusercontent\.com|gstatic\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|mailchimp\.com|list-manage\.com|w3\.org)$/i;

  /** Text written in this message, without the quoted thread. */
  function ownText(body) {
    var s = String(body || '');
    var cut = s.search(/(^|\n)\s*(Il\s+\d[\s\S]{0,150}?ha scritto:|On\s+[\s\S]{0,150}?wrote:|-{2,}\s*(Original|Forwarded) (Message|message))/i);
    if (cut >= 0) s = s.slice(0, cut);
    var own = s.split(/\r?\n/).filter(function (l) { return !/^\s*>/.test(l); }).join('\n').trim();
    // Claudio sometimes pastes a whole promo as quoted lines: use it if nothing else is left.
    if (!/https?:\/\//i.test(own) && cut < 0) own = s.replace(/^\s*>\s?/gm, '').trim();
    return own;
  }

  function cleanUrl(u) {
    u = String(u).replace(/&amp;/g, '&').replace(/[.,;:!?*_)\]'">]+$/, '');
    try {
      // drop tracking params, keep the rest
      u = u.replace(/([?&])(utm_[a-z]+|fbclid|mc_cid|mc_eid)=[^&#]*/gi, '$1').replace(/[?&]+(#|$)/, '$1').replace(/\?&/, '?');
    } catch (e) {}
    return u;
  }

  function hostOf(u) {
    var m = String(u).match(/^https?:\/\/([^\/?#:]+)/i);
    return m ? m[1].toLowerCase().replace(/^www\./, '') : '';
  }

  function extractUrls(text) {
    var out = [], seen = {};
    // Claudio sometimes glues links together ("...002.jpghttps://clone.nl/item85789.html"): split them first
    var t = String(text || '').replace(/([^\s("'<])(https?:\/\/)/gi, '$1 $2');
    (t.match(/https?:\/\/[^\s<>"'\]\)]+/gi) || []).forEach(function (raw) {
      var u = cleanUrl(raw);
      var h = hostOf(u);
      if (!h || IGNORE_HOSTS.test(h)) return;
      if (/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(u)) return;
      var k = normUrl(u);
      if (!seen[k]) { seen[k] = 1; out.push(u); }
    });
    return out;
  }

  /** Canonical form used for dedupe across mailings. */
  function normUrl(u) {
    return cleanUrl(u).toLowerCase().replace(/^http:/, 'https:').replace(/\/\/www\./, '//')
      .replace(/\/lang_[a-z]{2}$/, '').replace(/[?&]si=[^&]*/, '').replace(/\/+$/, '');
  }

  /** Short stable id for a URL (djb2, hex). */
  function linkId(u) {
    var s = normUrl(u), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return 'L' + (h >>> 0).toString(16);
  }

  function kindOf(u) {
    var h = hostOf(u);
    if (/bandcamp\.com$/.test(h)) return 'bandcamp';
    if (/soundcloud\.com$/.test(h)) return 'soundcloud';
    if (/(youtube\.com|youtu\.be)$/.test(h)) return 'youtube';
    if (/deejay\.de$/.test(h)) return 'deejay';
    if (/samply\.app$/.test(h)) return 'samply';
    if (/drive\.google\.com$/.test(h)) return 'drive';
    return 'store';
  }

  /** Line of text just above a URL (Claudio puts "*Artist Title Label*" there). */
  function contextFor(text, url) {
    var lines = String(text || '').split(/\r?\n/);
    var idx = -1;
    for (var i = 0; i < lines.length; i++) if (lines[i].indexOf(url) >= 0 || lines[i].indexOf(url.replace(/&/g, '&amp;')) >= 0) { idx = i; break; }
    if (idx < 0) return '';
    // text on the same line after the URL ("... huge tip", "fine febbraio 2027")
    var same = lines[idx].split(url).pop().replace(/https?:\/\/\S+/g, '').trim();
    for (var j = idx - 1; j >= 0 && j >= idx - 4; j--) {
      if (/https?:\/\//.test(lines[j])) break;       // previous link: no own context
      var l = stripMarkup(lines[j]);
      if (!l) continue;
      if (/(\b\w+ image)\1|image$/i.test(l)) continue; // "Short Span imageShort Span image"
      if (l.length > 140) break;                      // a description paragraph, not a title line
      return same ? l + ' · ' + stripMarkup(same) : l;
    }
    return stripMarkup(same);
  }

  function stripMarkup(s) {
    // * and _ are always emphasis; "/" only when it hugs a space or the ends ("/*BIG TIP!! *", but keep "sa pa/picture")
    return String(s || '').replace(/[*_]+/g, ' ').replace(/(^|\s)\/+|\/+(?=\s|$)/g, '$1')
      .replace(/\s+/g, ' ').trim();
  }

  function decodeEntities(s) {
    return String(s || '').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
      .replace(/&amp;/g, '&');
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ogMeta(html) {
    function pick(prop) {
      var re = new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']*)["\']', 'i');
      var re2 = new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i');
      var m = String(html).match(re) || String(html).match(re2);
      return m ? decodeEntities(m[1]).trim() : '';
    }
    var t = pick('og:title');
    if (!t) { var m = String(html).match(/<title[^>]*>([^<]*)<\/title>/i); t = m ? decodeEntities(m[1]).trim() : ''; }
    return { title: t, image: pick('og:image'), description: pick('og:description') };
  }

  /** Bandcamp album/track page → tracks with (expiring) mp3-128 URLs. */
  function parseBandcamp(html) {
    var m = String(html).match(/data-tralbum=["']([^"']+)["']/i);
    if (!m) return null;
    var data;
    try { data = JSON.parse(decodeEntities(m[1])); } catch (e) { return null; }
    var tracks = (data.trackinfo || []).map(function (t) {
      return { title: t.title || '', mp3: (t.file && t.file['mp3-128']) || '', dur: Math.round(t.duration || 0) };
    });
    return {
      artist: data.artist || '', album: (data.current && data.current.title) || '',
      tracks: tracks,
    };
  }

  /** Every mp3 URL in a page (plain or JSON-escaped), absolutized. */
  function findMp3s(html, base) {
    var s = String(html).replace(/\\\//g, '/');
    var re = /(?:https?:)?\/\/[^"'\s<>()]+?\.mp3(?:\?[^"'\s<>()]*)?|["'](\/[^"'\s<>]+?\.mp3)["']/gi, m, out = [], seen = {};
    var origin = (String(base).match(/^https?:\/\/[^\/]+/) || [''])[0];
    while ((m = re.exec(s))) {
      var u = m[1] ? origin + m[1] : m[0];
      if (/^\/\//.test(u)) u = 'https:' + u;
      if (!seen[u]) { seen[u] = 1; out.push(u); }
    }
    return out;
  }

  var BAD_CAT = /^(UNTITLED|HYBRID|TR|FROM|ALBUM|TRACK|SIDE|VOL|PART|YEAR|ON|IN|AT|MK|CDJ|RMX|REMIX|TAKE|NO|EGORY|ITEM|TOP|BEST)[- ]?\d|^\d*180G$|^(19|20)\d\d$/i;

  /** Catalog-number guess: "DKMNTL109", "eya034", "SO007", "7VFA001", "PARYA010", "SUM001". */
  function guessCatno(texts) {
    var stop = /^(LP|EP|MP3|WAV|VINYL|ITEM\d+|LANG|HTTPS?|COM|NL|DE|UK|MK2|SL1200|12|2X12|3X12|2026|2027)$/i;
    var re = /\b([A-Z]{2,8}[- ]?\d{2,4}[A-Z]?|\d[A-Z]{2,6}\d{2,4})\b/gi;
    for (var i = 0; i < texts.length; i++) {
      var s = String(texts[i] || '').replace(/https?:\/\/[^\/]+\//, ' ').replace(/[_\/]/g, ' ');
      var m;
      while ((m = re.exec(s))) {
        var c = m[1].replace(/\s+/, '');
        if (!stop.test(c) && !BAD_CAT.test(c) && /[A-Za-z]/.test(c) && /\d/.test(c) && !/^\d+$/.test(c)) return c.toUpperCase();
      }
    }
    return '';
  }

  /** Marco's own text is an order: "ordino", "ordinami", "prendimene", "ne voglio", "tienimi", "due copie". */
  function isOrderText(own) {
    return /\bordin(o|ami|o anche)\b|\bprendimene\b|\bne voglio\b|\btienimi\b|\b(due|tre|2|3) copie\b/i.test(String(own || ''));
  }

  /** Subject of an order mail: "Artist - Title // Label || Cat#". A part nobody knows is left out, never guessed. */
  function orderSubject(r, label) {
    var one = function (v) { return String(v || '').replace(/\s+/g, ' ').trim(); };
    var cat = one(r.catno), lab = one(label), t = one(r.title || r.context || r.url);
    if (cat) t = one(t.split('[' + cat + ']').join('').split('(' + cat + ')').join(''));
    t = t.replace(/ [–—] /, ' - ');
    var tail = (lab ? ' // ' + lab : '') + (cat ? ' || ' + cat : '');
    return t.slice(0, Math.max(0, 200 - tail.length)).trim() + tail;
  }

  /** Record label a shop page states: schema.org recordLabel, else brand, else a "Label: X" line. '' when it says none. */
  function recordLabel(html) {
    var name = function (v) { v = Array.isArray(v) ? v[0] : v; return String((v && v.name) || (typeof v === 'string' ? v : '') || '').trim(); };
    var nodes = ldNodes_(html), got = '';
    ['recordLabel', 'brand'].forEach(function (k) { nodes.forEach(function (n) { if (!got) got = name(n[k]); }); });
    if (!got) {
      var m = String(html || '').match(/>\s*(?:record\s*)?label\s*:\s*(?:<\/[a-z]+>\s*)*(?:<a\b[^>]*>\s*)?([^<>]{2,60})</i);
      if (m) got = decodeEntities(m[1]).trim();
    }
    return got.slice(0, 60);
  }

  /** Shop pages often give the shop itself as the brand: such a "label" is dropped. */
  function notTheShop(label, shopName, host) {
    var flat = function (v) { return String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ''); };
    var l = flat(label), names = [flat(shopName), flat(host), flat(String(host || '').replace(/^www\./, '').replace(/(\.co)?\.[a-z]+$/, ''))];
    return l && !names.some(function (n) { return n && (l === n || l === n + 'records'); }) ? label : '';
  }

  /** Links an order email refers to (quoted promo included). Several links → keep those matching the subject. */
  function orderedUrls(subject, body) {
    var urls = extractUrls(String(body || '').replace(/^\s*>+\s?/gm, '').replace(/<(https?:[^>]+)>/g, ' $1 '));
    if (urls.length <= 1) return urls;
    var words = String(subject || '').toLowerCase().replace(/^(re|fwd?):\s*/i, '').split(/[^a-z0-9]+/)
      .filter(function (w) { return w.length >= 4 && !/^(vinyl|records?|ltd|edition|bandcamp|album|https?)$/.test(w); });
    return urls.filter(function (u) {
      var slug = u.toLowerCase();
      return words.some(function (w) { return slug.indexOf(w) >= 0; });
    });
  }

  /** Body of an order email: "ordino", then the original promo link on its own line (plain + HTML hyperlink). */
  function orderBody(url) {
    var u = /^https?:\/\//i.test(String(url || '')) ? String(url) : '';
    return {
      plain: u ? 'ordino\n' + u : 'ordino',
      html: u ? 'ordino<br><a href="' + escapeHtml(u) + '">' + escapeHtml(u) + '</a>' : 'ordino',
    };
  }

  /** Store-specific snippet URLs that a plain ".mp3" search misses (checked against live pages, Dec 2026). */
  function storeSnippets(url, html) {
    var h = hostOf(url), s = String(html), out = [];
    if (/clone\.nl$/.test(h)) {
      // <a class="preview" href="https://clone.nl/platen/mp3/85775/1 Void.mp3" rel="85775">: the file name has spaces
      // and must be kept whole (".../85775/1" is a 404). Pages also list related items: keep only this one.
      var id = (String(url).match(/item(\d+)/) || [])[1];
      var re = /href=["'](?:https?:)?\/\/(?:www\.)?clone\.nl\/platen\/mp3\/(\d+)\/([^"']+?\.mp3)["']/gi, m, seen = {};
      while (id && (m = re.exec(s))) {
        if (m[1] !== id) continue;
        var u = 'https://clone.nl/platen/mp3/' + id + '/' + decodeEntities(m[2]).replace(/ /g, '%20');
        if (!seen[u]) { seen[u] = 1; out.push(u); }
      }
    } else if (/redeyerecords\.co\.uk$/.test(h)) {
      // side A = sounds.redeyerecords.co.uk/<id>.mp3, then <id>b.mp3, <id>c.mp3 ... one per data-sample button
      var sid = (s.match(/sounds\.redeyerecords\.co\.uk\/(\d+)\.mp3/) || [])[1];
      var sides = (s.match(/data-sample=["']([a-h])["']/g) || []).map(function (x) { return x.slice(-2, -1); });
      var uniq = sides.filter(function (x, i) { return sides.indexOf(x) === i; });
      if (sid) (uniq.length ? uniq : ['a']).forEach(function (l) {
        out.push('https://sounds.redeyerecords.co.uk/' + sid + (l === 'a' ? '' : l) + '.mp3');
      });
    }
    return out;
  }

  /** Track name from a snippet file name: ".../85775/1%20Void.mp3" → "1 Void"; bare ids ("203575b.mp3") → "Track n". */
  function snippetTitle(u, i) {
    var f = String(u).split(/[?#]/)[0].split('/').pop();
    try { f = decodeURIComponent(f); } catch (e) {}
    f = f.replace(/\.mp3$/i, '').trim();
    return !f || /^\d+[a-h]?$/i.test(f) ? 'Track ' + (i + 1) : f;
  }

  /** Catalog number written as a label in a store page ("Cat.No: NIO02", "Catalog # SO007"). */
  function labeledCatno(html) {
    // needs an explicit "Cat. No" / "Cat#" / "Catalog(ue)" label: never matches CSS like "category-bannerH1"
    var m = String(html).replace(/<[^>]+>/g, ' ').match(/\b(?:cat\.?\s*(?:no|nr|number|#)\.?|catalog(?:ue)?(?:\s*(?:no|nr|number|#))?\.?)\s*[:#]?\s+([A-Z0-9][A-Z0-9.-]{1,12}\d[A-Z]?)\b/i);
    var c = m ? m[1].toUpperCase() : '';
    return c && /[A-Z]/.test(c) && !BAD_CAT.test(c) ? c : '';
  }

  /** Readable fallback title from a URL slug: ".../203471-nio02-beltrac-afterimage/" → "nio02 beltrac afterimage". */
  function slugTitle(u) {
    var parts = String(u).split(/[?#]/)[0].replace(/\/lang_[a-z]{2}\/?$/i, '').replace(/\/+$/, '').split('/');
    var s = decodeURIComponent(parts[parts.length - 1] || '').replace(/\.(html?|php)$/i, '')
      .replace(/^\d+[-_]/, '').replace(/__?\d{5,}$/, '').replace(/[-_]+/g, ' ').trim();
    return /^item\d+$/i.test(s) || s.length < 3 ? '' : s;
  }

  /** deejay.de search page → product URLs ("..._Vinyl__1160044"). */
  function parseDeejaySearch(html) {
    var re = /href=["'](?:https?:\/\/www\.deejay\.de)?\/([^"'?#\s]+?_(?:Vinyl|LP|12inch|10inch|7inch)?_{1,2}\d{5,8})["']/gi, m, out = [], seen = {};
    while ((m = re.exec(String(html)))) {
      var u = 'https://www.deejay.de/' + m[1];
      if (!seen[u]) { seen[u] = 1; out.push(u); }
    }
    return out;
  }

  function deejaySearchUrl(q) {
    return 'https://www.deejay.de/' + encodeURIComponent(String(q).trim().replace(/\s+/g, ' ')).replace(/%20/g, '+');
  }

  function youtubeId(u) {
    var m = String(u).match(/(?:youtu\.be\/|v=|embed\/|shorts\/)([\w-]{11})/);
    return m ? m[1] : '';
  }

  function soundcloudWidget(u) {
    return 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(u) + '&auto_play=false&visual=false&show_comments=false';
  }

  /** "In Motion, by Bas Dobbelaer" → "Bas Dobbelaer - In Motion". */
  function cleanTitle(t) {
    t = String(t || '').replace(/\s*\|\s*(Bandcamp|Clone|Redeye Records|Rush Hour|Hardwax|Boomkat|deejay\.de).*$/i, '').trim();
    var m = t.match(/^(.*),\s+by\s+(.+)$/i);
    return m ? m[2].trim() + ' - ' + m[1].trim() : t;
  }

  function genresFromLabels(names, nonGenre) {
    var seen = {}, out = [];
    names.forEach(function (n) {
      if (n.indexOf('_us/') !== 0 || nonGenre.indexOf(n) >= 0) return;
      var g = n.replace(/^_us\/(z_general\/)?/, '').replace(/^\./, '').trim().toLowerCase();
      if (g && !seen[g]) { seen[g] = 1; out.push(g); }
    });
    return out;
  }

  /* ---------- shops: who sends releases, and how you order from them ---------- */

  /**
   * Rows of the "Shops" sheet [[email, name, order, cart], ...] → shops. `order` is "mail" (reply "ordino" in the
   * thread, the default) or "web" (open the shop's page to add the release to the cart). `cart` only matters for web:
   * empty = open the release page, "shopify" = add straight to the Shopify cart, or a template with {url} {catno} {title}.
   */
  function parseShops(rows) {
    var out = [], seen = {};
    (rows || []).forEach(function (r) {
      var email = String(r[0] || '').trim().toLowerCase();
      if (!email || email.indexOf('@') < 0 || /\s/.test(email) || seen[email]) return;
      seen[email] = 1;
      var order = String(r[2] || '').trim().toLowerCase() === 'web' ? 'web' : 'mail';
      out.push({ email: email, name: String(r[1] || '').trim() || email.split('@')[1], order: order, cart: String(r[3] || '').trim() });
    });
    return out;
  }

  /** The shop a "From:" header belongs to (the address may sit inside "Name <a@b.c>"), or null. */
  function shopFor(shops, from) {
    from = String(from || '').toLowerCase();
    for (var i = 0; i < shops.length; i++) if (from.indexOf(shops[i].email) >= 0) return shops[i];
    return null;
  }

  /**
   * Should a mail thread land in the inbox? With no genre labels configured (a DJ without Gmail filters) every mail from a shop does.
   * With labels configured, only threads carrying one of them, or whose subject contains `personalWord`.
   */
  function keepThread(tasteLabels, personalWord, labels, subject) {
    var personal = !!personalWord && String(subject || '').toLowerCase().indexOf(String(personalWord).toLowerCase()) >= 0;
    if (!tasteLabels || !tasteLabels.length) return { keep: true, personal: personal };
    var taste = (labels || []).some(function (n) { return tasteLabels.indexOf(n) >= 0; });
    return { keep: personal || taste, personal: personal };
  }

  /**
   * Where the "Order" button sends the browser for a web shop. `getText(url)` returns the page text or '' (injected so this
   * stays testable). Falls back to the release page, which always works, whatever the shop software.
   */
  function cartUrl(shop, rec, getText) {
    var url = String(rec.url || ''), cart = String((shop && shop.cart) || '').trim();
    if (!cart) return url;
    if (cart.toLowerCase() === 'shopify') {
      var m = url.match(/^(https?:\/\/[^\/]+)\/(?:[^?#]*\/)?products\/([^\/?#]+)/i);
      if (!m) return url;
      try {
        var j = JSON.parse(getText(m[1] + '/products/' + m[2] + '.js') || 'null');
        var v = j && j.variants && (j.variants.filter(function (x) { return x.available; })[0] || j.variants[0]);
        if (v && v.id) return m[1] + '/cart/' + v.id + ':1';
      } catch (e) {}
      return url;
    }
    var q = encodeURIComponent;
    var out = cart.replace(/\{url\}/g, q(url)).replace(/\{rawurl\}/g, url)
      .replace(/\{catno\}/g, q(rec.catno || '')).replace(/\{title\}/g, q(rec.title || ''));
    return /^https?:\/\/[^\s]+$/i.test(out) ? out : url;           // never anything but a web address (no javascript: or data:)
  }

  /**
   * Checks what the Settings page sends. Returns { settings, errors }: settings holds only clean values; any error means "do not save".
   * shops: [{email, name, order: mail|web, cart}], tasteLabels: [Gmail label names], personalWord, discogsUser.
   */
  function validateSettings(input) {
    var errors = [], inp = input || {}, seen = {}, shops = [];
    var str = function (v, max) { return String(v === undefined || v === null ? '' : v).trim().slice(0, max); };
    (Array.isArray(inp.shops) ? inp.shops : []).slice(0, 50).forEach(function (s, i) {
      var email = str(s && s.email, 120).toLowerCase(), n = 'Shop ' + (i + 1);
      if (!email && !str(s && s.name, 80)) return;                                  // an untouched empty row
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { errors.push(n + ': "' + email + '" is not an email address'); return; }
      if (seen[email]) { errors.push(n + ': ' + email + ' is listed twice'); return; }
      seen[email] = 1;
      var order = str(s.order, 10).toLowerCase();
      if (order !== 'mail' && order !== 'web') { errors.push(n + ': order must be mail or web'); return; }
      var cart = order === 'web' ? str(s.cart, 500) : '';
      if (cart && cart.toLowerCase() !== 'shopify' && !/^https:\/\/[^\s]+$/i.test(cart)) { errors.push(n + ': cart must be empty, "shopify", or a https:// address'); return; }
      shops.push({ email: email, name: str(s.name, 80) || email.split('@')[1], order: order, cart: cart.toLowerCase() === 'shopify' ? 'shopify' : cart });
    });
    var labels = (Array.isArray(inp.tasteLabels) ? inp.tasteLabels : []).map(function (l) { return str(l, 200); }).filter(String).slice(0, 100);
    var user = str(inp.discogsUser, 60);
    if (user && !/^[A-Za-z0-9._-]+$/.test(user)) errors.push('Discogs user may only contain letters, digits, dot, dash and underscore');
    return { errors: errors, settings: { shops: shops, tasteLabels: labels, personalWord: str(inp.personalWord, 40), discogsUser: user } };
  }

  /**
   * Is this mail a shop's order confirmation (not a promo)? Looks at the subject and the start of the body, English / Italian /
   * German / French / Spanish wording. Deliberately needs a confirmation phrase: a bare "your order" is not enough.
   */
  function isOrderConfirmation(subject, body) {
    var t = String(subject || '') + '\n' + String(body || '').slice(0, 600);
    return /order\s+(confirmation|confirmed|received|#\s*\d)|confirmation\s+of\s+your\s+order|thank(s| you)\s+for\s+(your|ordering|shopping)|we(?:'ve| have)\s+received\s+your\s+order|conferma\s+(del(l')?\s*|d')?ordine|ordine\s+(confermato|ricevuto|n[°.º]?\s*\d)|grazie\s+per\s+(il\s+tuo\s+)?(ordine|acquisto)|bestellbest(ä|a)tigung|vielen\s+dank\s+f(ü|u)r\s+(ihre|deine)\s+bestellung|confirmation\s+de\s+(votre\s+)?commande|merci\s+pour\s+votre\s+commande|confirmaci(ó|o)n\s+de\s+(tu\s+)?pedido|gracias\s+por\s+tu\s+pedido/i.test(t);
  }

  /**
   * Does a mail body mention this release? Returns what matched ('link', 'catalogue number', 'title') or '' for no match.
   * The title needs at least two words and nearly all of them; the catalogue number at least 4 letters/digits.
   */
  function mentionsRelease(body, rec) {
    body = String(body || '');
    var id = rec.url ? linkId(rec.url) : '';
    if (id && extractUrls(body).some(function (u) { return linkId(u) === id; })) return 'link';
    var cat = normCat(rec.catno);
    if (cat.length >= 4 && normCat(body).indexOf(cat) >= 0) return 'catalogue number';
    var title = String(rec.title || '');
    if (title.split(/\s+/).filter(function (w) { return w.length > 1; }).length >= 2 && overlap(title, body) >= 0.85) return 'title';
    return '';
  }

  /** Ordered list of playable sources for a card: deejay.de first when found, then the original link. */
  function rankSources(rec) {
    var list = [];
    if (rec.deejay && rec.deejay.length) list.push({ src: 'deejay.de', tracks: rec.deejay });
    if (rec.kind === 'bandcamp') list.push({ src: 'bandcamp', live: true });
    else if (rec.mp3s && rec.mp3s.length) list.push({ src: rec.host, tracks: rec.mp3s.map(function (u, i) { return { title: snippetTitle(u, i), mp3: u }; }) });
    if (rec.kind === 'soundcloud') list.push({ src: 'soundcloud', embed: soundcloudWidget(rec.url) });
    if (rec.kind === 'youtube' && youtubeId(rec.url)) list.push({ src: 'youtube', embed: 'https://www.youtube.com/embed/' + youtubeId(rec.url) });
    return list;
  }

  /* ---- Arrivi matching rules (moved from arrivals.js so Node can test them) ---- */

  /** Catalogue number with everything but letters and digits removed: "ABC-012" == "abc 012". */
  function normCat(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  /** "Balearic London Balearic London Edits Vol. 4" -> "Balearic London 4": each word once, filler words dropped. */
  function simplifyQ(q) {
    var seen = {}, out = [];
    String(q).split(/\s+/).forEach(function (w) {
      var k = w.toLowerCase();
      if (!w || /^(edits?|ep|lp|vol\.?|volume|12"|7")$/.test(k) || seen[k]) return;
      seen[k] = 1; out.push(w);
    });
    return out.join(' ');
  }

  /** Id of the release to preselect: only when EXACTLY ONE vinyl release has this exact catno, else ''. */
  function sureRelease(list, catno) {
    var sure = (list || []).filter(function (r) { return r.vinyl && catno && normCat(r.catno) === normCat(catno); });
    return sure.length === 1 ? sure[0].id : '';
  }

  /** Share of the words of `a` that appear in `b` (lowercase, accents and punctuation ignored). */
  function overlap(a, b) {
    var w = function (s) {
      return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ').split(' ').filter(function (x) { return x && ['the', 'ep', 'lp', 'and', 'a'].indexOf(x) < 0; });
    };
    var A = w(a), B = w(b);
    if (!A.length) return 0;
    return A.filter(function (x) { return B.indexOf(x) >= 0; }).length / A.length;
  }

  /** Bandcamp hit vs the record: null (title too different), 'match' (title AND artist agree) or 'forse' (title only). */
  function bandcampMatch(title, artist, hitName, hitBand) {
    if (overlap(title, hitName) < 0.6) return null;
    var a = /^various/i.test(artist) ? 1 : overlap(artist, hitBand);
    return a >= 0.5 ? 'match' : 'forse';
  }

  var MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  function iso_(y, m, d) {
    y = +y; m = +m; d = +d;
    if (y < 100) y += 2000;
    if (!(y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return '';
    return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
  }
  /** "2027-01-15", "15.01.2027", "28th August 2026", "Jan 15, 2027" → "yyyy-mm-dd"; '' when it is not a full date. */
  function parseDate(str) {
    var t = String(str || '').trim(), m;
    if ((m = t.match(/(\d{4})-(\d{2})-(\d{2})/))) return iso_(m[1], m[2], m[3]);
    if ((m = t.match(/(\d{1,2})[./](\d{1,2})[./](\d{2,4})/))) return iso_(m[3], m[2], m[1]);
    if ((m = t.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/))) { var i = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()); if (i >= 0) return iso_(m[3], i + 1, m[1]); }
    if ((m = t.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/))) { var j = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()); if (j >= 0) return iso_(m[3], j + 1, m[2]); }
    return '';
  }

  function ldNodes_(html) {
    var out = [];
    String(html || '').replace(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/gi, function (_, j) {
      try { (function walk(n) {
        if (Array.isArray(n)) return n.forEach(walk);
        if (n && typeof n === 'object') { out.push(n); Object.keys(n).forEach(function (k) { if (n[k] && typeof n[k] === 'object') walk(n[k]); }); }
      })(JSON.parse(j)); } catch (e) {}
      return '';
    });
    return out;
  }

  /**
   * What a store page says about one record: price + currency (schema.org offer; when the page lists several,
   * the first one, never an average) and release date (schema.org releaseDate, else a "Release date: …" line).
   * Anything the page does not say stays ''. Never guessed.
   */
  function pageInfo(html) {
    var info = { price: '', currency: '', release: '' }, nodes = ldNodes_(html);
    nodes.forEach(function (n) {
      if (!info.price && n.price != null && /^\d+([.,]\d+)?$/.test(String(n.price).trim()) && +String(n.price).replace(',', '.') > 0) {
        info.price = String(n.price).replace(',', '.'); info.currency = String(n.priceCurrency || '').toUpperCase();
      }
      if (!info.release && n.releaseDate) info.release = parseDate(n.releaseDate);
    });
    if (!info.release) {
      var txt = stripMarkup(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' '));
      var m = txt.match(/release[ds]?(?:\s+date)?\s*[:\-]?\s*((?:\d{1,2}(?:st|nd|rd|th)?[ ./][A-Za-z0-9]{1,9}\.?,?[ ./]\d{2,4})|(?:[A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})|(?:\d{4}-\d{2}-\d{2}))/i);
      if (m) info.release = parseDate(m[1]);
    }
    return info;
  }

  /** Rough EUR value for ranking prices from different shops. Only for picking the lowest, shown prices stay in their own currency. */
  function toEur(price, cur) {
    var p = parseFloat(price); if (!(p > 0)) return NaN;
    var rate = { EUR: 1, GBP: 1.15, USD: 0.92, CHF: 1.05 }[String(cur || 'EUR').toUpperCase()];
    return rate ? p * rate : NaN;
  }

  /**
   * Which Discogs result is "this" record, judged from the title alone: a vinyl release whose title contains at least 75%
   * of our words, and ONLY if exactly one result qualifies. Several candidates (or none) → null: never force a match.
   * With a catalogue number the exact-catno rule (sureRelease) applies instead.
   */
  function guessRelease(title, catno, list) {
    var sure = catno ? sureRelease(list, catno) : '';
    if (sure) return (list || []).filter(function (r) { return r.id === sure; })[0] || null;
    if (catno) return null;
    var ok = (list || []).filter(function (r) { return r.vinyl && overlap(title, r.title) >= 0.75; });
    return ok.length === 1 ? ok[0] : null;
  }

  /** One YouTube embed that plays all the given video links in turn (up to 10). */
  function youtubePlaylist(urls) {
    var ids = [], seen = {};
    (urls || []).forEach(function (u) { var id = youtubeId(u); if (id && !seen[id]) { seen[id] = 1; ids.push(id); } });
    if (!ids.length) return '';
    return 'https://www.youtube.com/embed/' + ids[0] + (ids.length > 1 ? '?playlist=' + ids.slice(1, 10).join(',') : '');
  }

  return {
    guessRelease: guessRelease, youtubePlaylist: youtubePlaylist, parseDate: parseDate, pageInfo: pageInfo, toEur: toEur,
    normCat: normCat, simplifyQ: simplifyQ, sureRelease: sureRelease, overlap: overlap, bandcampMatch: bandcampMatch,
    ownText: ownText, extractUrls: extractUrls, normUrl: normUrl, linkId: linkId, hostOf: hostOf, kindOf: kindOf,
    contextFor: contextFor, ogMeta: ogMeta, parseBandcamp: parseBandcamp, findMp3s: findMp3s, guessCatno: guessCatno,
    parseDeejaySearch: parseDeejaySearch, deejaySearchUrl: deejaySearchUrl, youtubeId: youtubeId,
    soundcloudWidget: soundcloudWidget, cleanTitle: cleanTitle, labeledCatno: labeledCatno, storeSnippets: storeSnippets,
    snippetTitle: snippetTitle, isOrderText: isOrderText, orderSubject: orderSubject, recordLabel: recordLabel, notTheShop: notTheShop, orderedUrls: orderedUrls, orderBody: orderBody,
    slugTitle: slugTitle, genresFromLabels: genresFromLabels, rankSources: rankSources, decodeEntities: decodeEntities,
    escapeHtml: escapeHtml, stripMarkup: stripMarkup,
    isOrderConfirmation: isOrderConfirmation, mentionsRelease: mentionsRelease,
    validateSettings: validateSettings, parseShops: parseShops, shopFor: shopFor, keepThread: keepThread, cartUrl: cartUrl,
  };
})();

if (typeof module !== 'undefined') module.exports = P;
/**
 * Price paid vs expected price.
 *   paid      = what Claudio's weekly "nuovo totale" mail charged (Releases.price_charged, or one line of the Arrivals tab)
 *   expected  = the store price of the record (Releases.price, read by the Tracker's ↻ button), in EUR
 *   diff      = paid − expected: + paid more (red), − paid less (green). A price in another currency is converted with the
 *               rough rates in P.toEur and flagged approx. Nothing is compared when either side is missing.
 *
 *   arr_prices()  → { key: {paid, expected, diff, approx, copies} }   for the Arrivals page
 *   tot_data()    → the weekly totals with their line items and differences   for the Totals page (?view=totali)
 */

function round2_(x) { return Math.round(x * 100) / 100; }

/** "30.99 + 30.99" → { sum: 61.98, n: 2 }; '' → null. */
function totPaid_(s) {
  var m = String(s == null ? '' : s).match(/\d+(?:[.,]\d+)?/g);
  if (!m) return null;
  return { sum: round2_(m.reduce(function (a, x) { return a + parseFloat(x.replace(',', '.')); }, 0)), n: m.length };
}

/** Expected price of one copy in EUR, or null when the release has none. */
function totExpected_(rel) {
  var m = String(rel.price || '').match(/^([\d.]+)\s*([A-Z]{3})?/);
  if (!m) return null;
  var cur = m[2] || 'EUR', eur = P.toEur(m[1], cur);
  return isNaN(eur) ? null : { eur: round2_(eur), approx: cur !== 'EUR' };
}

function arr_prices() {
  var out = {};
  trReleases_().forEach(function (r) {
    var paid = totPaid_(r.price_charged), exp = totExpected_(r);
    if (!r.key || !paid) return;
    var o = { paid: paid.sum, copies: paid.n, expected: null, diff: null, approx: false };
    if (exp) { o.expected = round2_(exp.eur * paid.n); o.diff = round2_(paid.sum - o.expected); o.approx = exp.approx; }
    out[r.key] = o;
  });
  return out;
}

function tot_data() {
  var ss = SpreadsheetApp.getActive(), rels = {};
  trReleases_().forEach(function (r) { if (r.key) rels[r.key] = r; });
  var items = {}, av = ss.getSheetByName('Arrivals').getDataRange().getValues(), ah = av[0], ac = {};
  ah.forEach(function (h, i) { ac[h] = i; });
  av.slice(1).forEach(function (row) {
    var link = String(row[ac.totale_link] || ''), key = String(row[ac.matched_key] || '');
    var paid = parseFloat(row[ac.price]); if (!link || isNaN(paid)) return;
    var rel = key ? rels[key] : null, exp = rel ? totExpected_(rel) : null;
    (items[link] = items[link] || []).push({
      as_written: row[ac.as_written], paid: paid, key: key, row: rel ? rel.row : 0, status: rel ? rel.status : '',
      release: rel ? [rel.artist, rel.title].filter(Boolean).join(' – ') : '',
      expected: exp ? exp.eur : null, approx: exp ? exp.approx : false, diff: exp ? round2_(paid - exp.eur) : null, hasStore: !!rel,
    });
  });
  var tv = ss.getSheetByName('Totali').getDataRange().getValues(), th = tv[0], tc = {}, weeks = [];
  th.forEach(function (h, i) { tc[h] = i; });
  tv.slice(1).forEach(function (row) {
    var date = trCell_(row[tc.date], 'date'); if (!date) return;
    var link = String(row[tc.link] || ''), its = items[link] || [];
    var cmp = its.filter(function (x) { return x.diff !== null; });
    weeks.push({ date: String(date).slice(0, 10), total_stated: row[tc.total_stated], special_total: row[tc.special_total],
      sum_items: row[tc.sum_items], link: link, items: its, n: its.length, compared: cmp.length,
      diff: round2_(cmp.reduce(function (a, x) { return a + x.diff; }, 0)) });
  });
  weeks.sort(function (a, b) { return b.date.localeCompare(a.date); });
  var all = weeks.reduce(function (a, w) { return a.concat(w.items); }, []), cmpAll = all.filter(function (x) { return x.diff !== null; });
  return { weeks: weeks, diff: round2_(cmpAll.reduce(function (a, x) { return a + x.diff; }, 0)), compared: cmpAll.length, n: all.length };
}

/**
 * Sheet formats (issue #21): colours, number formats, frozen key column, Totali flag, status dropdown.
 * Hand-made conditional-format rules are kept; only FMT's own rules (status words, FIX word, Totali diff formula) are replaced.
 * Missing tabs/columns are skipped silently; check real headers/status values on the COPY first (status dropdown rejects other values).
 * Every setup function is idempotent: running it twice leaves the sheet exactly as running it once.
 * NOTHING here runs by itself. fmt_applyAll() is run by hand from the Apps Script editor, on a COPY of the sheet first.
 *
 * Words/lists are decided once here:
 *   - the Arrivals "action" word is FMT.FIX_WORD ('FIX MANUALLY'); that is what the 33 existing rows say, so no data changes.
 *   - the status dropdown and colours follow ARR.ORDER (arrivals.js, the lifecycle) plus 'removed'.
 */

var FMT = {
  FIX_WORD: 'FIX MANUALLY',
  FIX_COLOUR: '#fde2e2',
  STATUSES: ARR.ORDER.concat(['removed']),
  COLOURS: { promo: '#e8f0fe', wishlist: '#f3e8fd', ordered: '#fff4cc', shipped: '#ffe7c2', arrived: '#d9f2d9',
    paid: '#c7ebe6', collected: '#e6e6e6', removed: '#f4cccc' },
  PRICE_FORMAT: '#,##0.00',
  DIFF_LIMIT_EUR: 1,
  DIFF_COLOUR: '#f9c6c6',
};

/** price_charged cell → number: 30.99, '30.99', '€30,99', '30.99 + 30.99' (= 61.98); '' or text without digits → null. */
function fmtChargedNumber_(v) {
  if (typeof v === 'number') return isNaN(v) ? null : v;
  var p = totPaid_(v);
  return p ? p.sum : null;
}

/** Status colour rules for a column range: one text-equals rule per status. Pure data: [{text, colour}]. */
function fmtStatusRules_() {
  return FMT.STATUSES.map(function (s) { return { text: s, colour: FMT.COLOURS[s] }; });
}

/** Formula for the Totali flag on one row: |diff| >= 1 EUR. `col` is the diff column letter. */
function fmtDiffFormula_(col) {
  return '=AND(ISNUMBER($' + col + '2),ABS($' + col + '2)>=' + FMT.DIFF_LIMIT_EUR + ')';
}

function fmtColLetter_(n) {
  var s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s;
  return s;
}

function fmtColOf_(sh, name) {
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0], i = head.indexOf(name);
  return i < 0 ? 0 : i + 1;
}

function fmtRule_(range, build) { return build(SpreadsheetApp.newConditionalFormatRule().setRanges([range])).build(); }

/** True for a rule FMT created: text-equals a status word or the FIX word, or the Totali diff formula. */
function fmtOwnsRule_(rule) {
  var cond = rule.getBooleanCondition && rule.getBooleanCondition(); if (!cond) return false;
  var v = cond.getCriteriaValues()[0];
  return FMT.STATUSES.indexOf(v) >= 0 || v === FMT.FIX_WORD || (typeof v === 'string' && v.indexOf('=AND(ISNUMBER($') === 0);
}

/** Sets the sheet's rules to `rules` plus every existing rule FMT does not own, so hand-made rules survive and a second run changes nothing. */
function fmtSetRules_(sh, rules) {
  var keep = sh.getConditionalFormatRules ? sh.getConditionalFormatRules().filter(function (r) { return !fmtOwnsRule_(r); }) : [];
  sh.setConditionalFormatRules(keep.concat(rules));
}

function fmtReleases_(ss) {
  var sh = ss.getSheetByName('Releases'); if (!sh) return;
  var max = Math.max(sh.getMaxRows(), 2), col = {};
  TR.COLS.forEach(function (c, j) { col[c] = j + 1; });
  var status = sh.getRange(2, col.status, max - 1, 1);
  fmtSetRules_(sh, fmtStatusRules_().map(function (r) {
    return fmtRule_(status, function (b) { return b.whenTextEqualTo(r.text).setBackground(r.colour); });
  }));
  status.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(FMT.STATUSES, true).setAllowInvalid(false).build());
  ['price', 'best_price', 'price_charged'].forEach(function (c) { sh.getRange(2, col[c], max - 1, 1).setNumberFormat(FMT.PRICE_FORMAT); });
  sh.setFrozenColumns(col.key);                       // key is column A
}

function fmtArrivals_(ss) {
  var sh = ss.getSheetByName('Arrivals'); if (!sh) return;
  var c = fmtColOf_(sh, 'action'); if (!c) return;
  var range = sh.getRange(2, c, Math.max(sh.getMaxRows(), 2) - 1, 1);
  fmtSetRules_(sh, [fmtRule_(range, function (b) { return b.whenTextEqualTo(FMT.FIX_WORD).setBackground(FMT.FIX_COLOUR); })]);
  var p = fmtColOf_(sh, 'price');
  if (p) sh.getRange(2, p, Math.max(sh.getMaxRows(), 2) - 1, 1).setNumberFormat(FMT.PRICE_FORMAT);
}

function fmtTotali_(ss) {
  var sh = ss.getSheetByName('Totali'); if (!sh) return;
  var c = fmtColOf_(sh, 'diff_vs_tot'); if (!c) return;
  var range = sh.getRange(2, 1, Math.max(sh.getMaxRows(), 2) - 1, sh.getLastColumn());
  fmtSetRules_(sh, [fmtRule_(range, function (b) { return b.whenFormulaSatisfied(fmtDiffFormula_(fmtColLetter_(c))).setBackground(FMT.DIFF_COLOUR); })]);
  ['total_stated', 'special_total', 'diff_vs_tot'].forEach(function (n) {
    var k = fmtColOf_(sh, n); if (k) sh.getRange(2, k, Math.max(sh.getMaxRows(), 2) - 1, 1).setNumberFormat(FMT.PRICE_FORMAT);
  });
}

/** Run by hand, on a copy first. Never called by a trigger, menu or the web API. */
function fmt_applyAll() {
  var ss = SpreadsheetApp.getActive();
  fmtReleases_(ss); fmtArrivals_(ss); fmtTotali_(ss);
}

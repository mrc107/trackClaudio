// sheetformats.js against an in-memory fake Sheet: rules, formats, dropdown, freeze; and a second run changes nothing.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const P = require('../Parse.js');

function fakeSheet(header, rows = 5) {
  const sh = { rules: [], formats: {}, validation: {}, frozenCols: 0, maxRows: rows };
  sh.getMaxRows = () => sh.maxRows;
  sh.getLastColumn = () => header.length;
  sh.getRange = (r, c, nr = 1, nc = 1) => ({
    getValues: () => [header.slice(c - 1, c - 1 + nc)],
    setNumberFormat(f) { sh.formats[`${r},${c},${nr},${nc}`] = f; return this; },
    setDataValidation(v) { sh.validation[`${r},${c}`] = v; return this; },
    _a1: `${r},${c},${nr},${nc}`,
  });
  sh.setConditionalFormatRules = rules => { sh.rules = rules.map(r => r._r || r); };
  sh.getConditionalFormatRules = () => sh.rules.map(r => ({ _r: r, getBooleanCondition: () => r.cond ? { getCriteriaValues: () => r.cond } : null }));
  sh.setFrozenColumns = n => { sh.frozenCols = n; };
  return sh;
}
function chain(obj) { return new Proxy(obj, { get: (t, k) => k === 'build' ? () => ({ ...t, cond: t.whenTextEqualTo || t.whenFormulaSatisfied }) : (...a) => { t[k] = a; return chain(t); } }); }

function load(sheets) {
  const ctx = { P, console, Utilities: {}, HtmlService: {},
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] }),
      newConditionalFormatRule: () => chain({}), newDataValidation: () => chain({}) } };
  vm.createContext(ctx);
  for (const f of ['arrivals.js', 'tracker.js', 'totali.js', 'sheetformats.js'])
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
  return ctx;
}
const COLS = ['key', 'status', 'artist', 'title', 'format', 'label', 'catno', 'genres', 'price', 'release_date', 'expected_arrival',
  'edition', 'highlight', 'priority', 'bandcamp', 'soundcloud', 'youtube', 'clone', 'other_links', 'discogs', 'short_key',
  'promo_date', 'promo_link', 'order_date', 'order_link', 'arrived_date', 'price_charged', 'notes', 'best_price', 'best_shop'];
const mk = () => ({ Releases: fakeSheet(COLS), Arrivals: fakeSheet(['date', 'price', 'action', 'matched_key']),
  Totali: fakeSheet(['date', 'total_stated', 'special_total', 'diff_vs_tot', 'unmatched', 'link']) });
const snap = s => JSON.stringify(Object.values(s).map(x => [x.rules, x.formats, x.validation, x.frozenCols]));

test('one action word everywhere: FIX MANUALLY (what the rows say)', () => {
  const s = mk(), ctx = load(s); ctx.fmt_applyAll();
  assert.equal(s.Arrivals.rules.length, 1);
  assert.deepEqual(s.Arrivals.rules[0].whenTextEqualTo, ['FIX MANUALLY']);
  assert.ok(!JSON.stringify(s).includes('"CHECK"'));
});

test('Releases: a colour per status, dropdown = lifecycle + removed, key frozen, prices formatted', () => {
  const s = mk(), ctx = load(s); ctx.fmt_applyAll();
  const words = Array.from(s.Releases.rules, r => r.whenTextEqualTo[0]);
  assert.deepEqual(words, ['promo', 'wishlist', 'ordered', 'shipped', 'arrived', 'paid', 'collected', 'removed']);
  assert.equal(new Set(s.Releases.rules.map(r => r.setBackground[0])).size, 8);
  assert.deepEqual([...Object.values(s.Releases.validation)[0].requireValueInList[0]], words);
  assert.equal(s.Releases.frozenCols, 1);
  assert.equal(Object.keys(s.Releases.formats).length, 3);          // price, best_price, price_charged
  assert.ok(s.Releases.formats['2,27,4,1'] === '#,##0.00');         // price_charged is column 27
});

test('Totali: flag when |diff| >= 1 EUR, formula on the diff_vs_tot column (D)', () => {
  const s = mk(), ctx = load(s); ctx.fmt_applyAll();
  assert.equal(s.Totali.rules[0].whenFormulaSatisfied[0], '=AND(ISNUMBER($D2),ABS($D2)>=1)');
});

test('price_charged parsing: numbers, comma decimals, two copies, nothing', () => {
  const ctx = load(mk());
  assert.equal(ctx.fmtChargedNumber_(18.9), 18.9);
  assert.equal(ctx.fmtChargedNumber_('30,99'), 30.99);
  assert.equal(ctx.fmtChargedNumber_('30.99 + 30.99'), 61.98);
  assert.equal(ctx.fmtChargedNumber_(''), null);
});

test('idempotent: a second run leaves the sheets identical; missing tabs/columns are skipped', () => {
  const s = mk(), ctx = load(s); ctx.fmt_applyAll();
  const a = snap(s); ctx.fmt_applyAll();
  assert.equal(snap(s), a);
  const bare = { Releases: fakeSheet(COLS), Arrivals: fakeSheet(['date']) };
  load(bare).fmt_applyAll();                                          // no Totali tab, no action column: no crash
  assert.deepEqual(bare.Arrivals.rules, []);
});

test('hand-made conditional rules are kept; only the rules FMT owns are replaced (and not duplicated)', () => {
  const s = mk(), ctx = load(s);
  const hand = { cond: ['my own word'], setBackground: ['#123456'] };
  s.Releases.rules = [hand]; s.Totali.rules = [hand];
  ctx.fmt_applyAll(); ctx.fmt_applyAll();
  assert.equal(s.Releases.rules.length, 1 + 8);
  assert.ok(s.Releases.rules.includes(hand) && s.Totali.rules.includes(hand));
  assert.equal(s.Totali.rules.length, 2);
});

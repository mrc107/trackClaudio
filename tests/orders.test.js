// orders.js: Marco's "ordino" mails → Releases rows. Pure planner only (no Google services).
const test = require('node:test');
const assert = require('node:assert/strict');
global.P = require('../Parse.js');
const O = require('../orders.js');

const COLS = ['key', 'status', 'artist', 'title', 'format', 'label', 'catno', 'genres', 'price', 'release_date', 'expected_arrival',
  'edition', 'highlight', 'priority', 'bandcamp', 'soundcloud', 'youtube', 'clone', 'other_links', 'discogs', 'short_key',
  'promo_date', 'promo_link', 'order_date', 'order_link', 'arrived_date', 'price_charged', 'notes'];
const at = (row, name) => row[COLS.indexOf(name)];
const mail = (id, subject, body, date = '2026-12-19') => ({ id, subject, body, date });

test('key: lowercase, no accents, no format words', () => {
  assert.equal(O.releaseKey('Måuriziö', 'Ploy'), 'maurizio|ploy');
  assert.equal(O.releaseKey('Frenk Dublin', 'Echo Ltd 018 EP'), 'frenk dublin|echo 018');
  assert.equal(O.releaseKey('DJ Foxx & DJ Sensé', 'A Y2K Space Odyssey EP'), 'dj foxx dj sense|a y2k space odyssey');
  assert.equal(O.releaseKey('', 'Thresholds 12"'), '|thresholds');
});

test('subject: Artist - Title, with shop suffix, label prefix, Re/Fwd and ANNA[..]-[..]', () => {
  assert.deepEqual(O.parseSubject('Måuriziö  – Ploy'), { artist: 'Måuriziö', title: 'Ploy', forWhom: '' });
  assert.deepEqual(O.parseSubject('Convextion - Catenary EP(12inch) - CLONE.NL'), { artist: 'Convextion', title: 'Catenary EP(12inch)', forWhom: '' });
  assert.deepEqual(O.parseSubject('Real Deal Records - DJ Foxx & DJ Sensé - A Y2K Space Odyssey EP'),
    { artist: 'DJ Foxx & DJ Sensé', title: 'A Y2K Space Odyssey EP', forWhom: '' });
  assert.deepEqual(O.parseSubject('Fwd: ANNA[Tiago Walter]-[what’s more special]'), { artist: 'Tiago Walter', title: 'what’s more special', forWhom: 'ANNA' });
  assert.deepEqual(O.parseSubject('Re: SW37'), { artist: '', title: 'SW37', forWhom: '' });
  assert.deepEqual(O.parseSubject(''), { artist: '', title: '', forWhom: '' });
});

test('a new order becomes one ordered row with links in the right columns', () => {
  const plan = O.planOrders([], [mail('m1', 'Operator - Island Nights(12inch) - CLONE.NL', 'ordino https://clone.nl/item85898.html')], {});
  assert.equal(plan.appends.length, 1);
  const r = plan.appends[0];
  assert.equal(r.length, COLS.length);
  assert.equal(at(r, 'status'), 'ordered');
  assert.equal(at(r, 'artist'), 'Operator');
  assert.equal(at(r, 'clone'), 'https://clone.nl/item85898.html');
  assert.equal(at(r, 'order_date'), '2026-12-19');
  assert.equal(at(r, 'order_link'), 'https://mail.google.com/mail/u/0/#all/m1');
  assert.match(at(r, 'discogs'), /q=Operator\+Island\+Nights/);
  assert.match(at(r, 'notes'), /added automatically/);
  assert.deepEqual(plan.processed, ['m1']);
});

test('not an order, or already processed: nothing is written', () => {
  const plan = O.planOrders([], [mail('a', 'check ordini vecchi', 'ho trovato questi ordini'), mail('b', 'X - Y', 'ordino')], { b: 1 });
  assert.deepEqual(plan.appends, []);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.processed, ['a']);      // looked at and skipped: logged so it is not read again
});

test('quoted "ordino" from someone else does not count; own text does', () => {
  const quoted = 'confermo\n\nOn Sat, 19 Dec 2026 at 13:54, x wrote:\n> ordino https://a.com/x';
  assert.equal(O.planOrders([], [mail('q', 'A - B', quoted)], {}).appends.length, 0);
});

test('an existing promo row moves to ordered, filling only empty cells', () => {
  const row = COLS.map(() => '');
  row[0] = 'operator|island nights'; row[1] = 'promo'; row[2] = 'Operator'; row[3] = 'Island Nights'; row[COLS.indexOf('notes')] = 'mine';
  const plan = O.planOrders([{ row: 7, values: row }], [mail('m2', 'Re: Operator - Island Nights', 'ordino')], {});
  assert.equal(plan.appends.length, 0);
  assert.deepEqual(plan.updates, [{ row: 7, col: 2, value: 'ordered' },
    { row: 7, col: COLS.indexOf('order_date') + 1, value: '2026-12-19' },
    { row: 7, col: COLS.indexOf('order_link') + 1, value: 'https://mail.google.com/mail/u/0/#all/m2' }]);
});

test('status never moves back; a matched arrived row is left alone', () => {
  const row = COLS.map(() => ''); row[0] = 'operator|island nights'; row[1] = 'arrived';
  const plan = O.planOrders([{ row: 9, values: row }], [mail('m3', 'Operator - Island Nights', 'ordino')], {});
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.appends, []);
  assert.deepEqual(plan.processed, ['m3']);
});

test('title-only match is used when unique and long enough', () => {
  const row = COLS.map(() => ''); row[0] = 'joey beltram|sw37 remixes'; row[1] = 'wishlist';
  const r2 = COLS.map(() => ''); r2[0] = 'convextion|catenary'; r2[1] = 'promo';
  const plan = O.planOrders([{ row: 3, values: row }, { row: 4, values: r2 }], [mail('m4', 'Catenary', 'ordino')], {});
  assert.equal(plan.appends.length, 0);
  assert.equal(plan.updates[0].row, 4);
});

test('two orders for the same new release in one run make one row', () => {
  const plan = O.planOrders([], [mail('x1', 'A - B', 'ordino'), mail('x2', 'Re: A - B', 'ordino anche questo')], {});
  assert.equal(plan.appends.length, 1);
  assert.deepEqual(plan.processed, ['x1', 'x2']);
});

test('number-like titles are kept as text; ANNA orders say so in notes', () => {
  const plan = O.planOrders([], [mail('w', 'ANNA[Wax]-[30003]', 'ordino - https://www.deejay.de/Wax_30003_WAX30003_Vinyl__42324/lang_it')], {});
  const r = plan.appends[0];
  assert.equal(at(r, 'title'), "'30003");
  assert.match(at(r, 'discogs'), /^https:\/\/www\.discogs\.com\/search/);
  assert.match(at(r, 'notes'), /for ANNA/);
  assert.equal(at(r, 'other_links'), 'https://www.deejay.de/Wax_30003_WAX30003_Vinyl__42324/lang_it');
});

test('totale/ordini threads and removed rows are left unlogged for the skill', () => {
  const row = COLS.map(() => ''); row[0] = 'a|b'; row[1] = 'removed';
  const plan = O.planOrders([{ row: 5, values: row }],
    [mail('t', 'Re: x marco nuovo totale', 'ordino anche questo'), mail('r', 'A - B', 'ordino')], {});
  assert.deepEqual(plan.appends, []);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(plan.processed, []);
});

test('formula-looking artist is stored as text', () => {
  const r = O.planOrders([], [mail('f', '+44 - Dub', 'ordino')], {}).appends[0];
  assert.equal(at(r, 'artist'), "'+44");
});

// The subject of an order mail: "Artist - Title // Label || Cat#", and reading it back.
const test = require('node:test'), assert = require('node:assert/strict');
global.P = require('../Parse.js');
const P = global.P, O = require('../orders.js');

test('subject: artist - title // label || cat#; a part nobody knows is left out', () => {
  assert.equal(P.orderSubject({ title: 'Convextion - Catenary EP', catno: 'CLN01' }, 'Clone'), 'Convextion - Catenary EP // Clone || CLN01');
  assert.equal(P.orderSubject({ title: 'Convextion - Catenary EP', catno: '' }, ''), 'Convextion - Catenary EP');
  assert.equal(P.orderSubject({ title: 'Convextion – Catenary EP [CLN01]', catno: 'CLN01' }, ''), 'Convextion - Catenary EP || CLN01');
  assert.equal(P.orderSubject({ title: '', context: 'SW37', url: 'https://x' }, ' SW  Records '), 'SW37 // SW Records');
  const long = P.orderSubject({ title: 'A - ' + 'x'.repeat(300), catno: 'C1' }, 'L');
  assert.equal(long.length, 200); assert.match(long, / \/\/ L \|\| C1$/);
});

test('label of a shop page: schema.org recordLabel or brand, or a "Label:" line; never guessed', () => {
  const ld = o => '<script type="application/ld+json">' + JSON.stringify(o) + '</script>';
  assert.equal(P.recordLabel(ld({ '@type': 'Product', brand: { '@type': 'Brand', name: 'Kino Disk' } })), 'Kino Disk');
  assert.equal(P.recordLabel(ld({ '@type': 'MusicRelease', recordLabel: { name: 'Ilian Tape' }, brand: 'Shop' })), 'Ilian Tape');
  assert.equal(P.recordLabel('<div><span>Label:</span> <a href="/l">Workshop</a></div>'), 'Workshop');
  assert.equal(P.recordLabel('<p>our label is great</p>'), '');
  assert.equal(P.recordLabel(''), '');
});

test('the sent mail is read back into the right columns', () => {
  assert.deepEqual(O.parseSubject('Convextion - Catenary EP // Clone || CLN01'), { artist: 'Convextion', title: 'Catenary EP', forWhom: '', label: 'Clone', catno: 'CLN01' });
  assert.deepEqual(O.parseSubject('Re: SW37 || SW37'), { artist: '', title: 'SW37', forWhom: '', catno: 'SW37' });
  assert.deepEqual(O.parseSubject('A - B // Some Label'), { artist: 'A', title: 'B', forWhom: '', label: 'Some Label' });
  assert.deepEqual(O.parseSubject('Måuriziö  – Ploy'), { artist: 'Måuriziö', title: 'Ploy', forWhom: '' });
  const plan = O.planOrders([], [{ id: 'm1', subject: 'A - B // Lab || XY9', body: 'ordino\nhttps://clone.nl/item1.html', date: '2026-12-26' }], []);
  const row = plan.appends[0], col = n => row[O.COLS.indexOf(n)];
  assert.deepEqual([col('artist'), col('title'), col('label'), col('catno')], ['A', 'B', 'Lab', 'XY9']);
});

test("a shop's own \"OUT NOW // Artist - Title\" subject is not split: two such orders stay two", () => {
  assert.equal(O.parseSubject('Re: OUT NOW // Convextion - Catenary EP').title, 'Catenary EP');
  const m = (id, a) => ({ id, subject: 'Re: OUT NOW // ' + a, body: 'ordino\nhttps://clone.nl/' + id, date: '2026-12-26' });
  assert.equal(O.planOrders([], [m('a', 'Artist One - Record One'), m('b', 'Artist Two - Record Two')], {}).appends.length, 2);
});

test('a label called "Total" or "Ordini" does not hide the order', () => {
  const plan = O.planOrders([], [{ id: 'm', subject: 'Artist - Record // Total Records || TR01', body: 'ordino\nhttps://clone.nl/x', date: '2026-12-26' }], {});
  assert.equal(plan.appends.length, 1);
});

test("the shop's own name is not a record label", () => {
  assert.equal(P.notTheShop('Deejay.de', 'deejay.de', 'www.deejay.de'), ''); assert.equal(P.notTheShop('Clone Records', 'Clone', 'clone.nl'), '');
  assert.equal(P.notTheShop('Ilian Tape', 'Clone', 'clone.nl'), 'Ilian Tape'); assert.equal(P.notTheShop('', 'x', 'y.com'), '');
});

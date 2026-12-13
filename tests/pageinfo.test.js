// Store-page reading: price and release date, only what the page itself says.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../Parse.js');

test('parseDate: the formats the shops use', () => {
  assert.equal(P.parseDate('2027-01-15T00:00:00Z'), '2027-01-15');
  assert.equal(P.parseDate('15.01.2027'), '2027-01-15');
  assert.equal(P.parseDate('28th August 2026'), '2026-08-28');
  assert.equal(P.parseDate('Jan 15, 2027'), '2027-01-15');
  assert.equal(P.parseDate('coming 2027'), '');
  assert.equal(P.parseDate('32.13.2027'), '');
});

test('pageInfo: price from the schema.org offer, release date from a text line', () => {
  const html = '<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":"24.99","priceCurrency":"GBP"}}</script><p>Release date: 28th August 2026</p>';
  assert.deepEqual(P.pageInfo(html), { price: '24.99', currency: 'GBP', release: '2026-08-28' });
});

test('pageInfo: schema.org releaseDate wins; a missing price stays empty, never guessed', () => {
  const html = '<script type="application/ld+json">{"@graph":[{"@type":"MusicAlbum","releaseDate":"2027-01-15"}]}</script>';
  assert.deepEqual(P.pageInfo(html), { price: '', currency: '', release: '2027-01-15' });
  assert.deepEqual(P.pageInfo('<html>Cloudflare: just a moment</html>'), { price: '', currency: '', release: '' });
});

test('toEur: ranks across currencies, NaN when unknown', () => {
  assert.ok(P.toEur('10', 'GBP') > P.toEur('10', 'EUR'));
  assert.ok(Number.isNaN(P.toEur('10', 'XYZ')));
});

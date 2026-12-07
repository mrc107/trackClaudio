// Parse.js is pure (no Apps Script services), so it runs in Node: `node --test`
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../Parse.js');

test('isOrderText spots orders, not questions', () => {
  assert.equal(P.isOrderText('ordino'), true);
  assert.equal(P.isOrderText('ciao, quando arriva?'), false);
});

test('normUrl drops www and tracking query', () => {
  assert.equal(P.normUrl('https://www.clone.nl/item12345.html?utm_source=x'), 'https://clone.nl/item12345.html');
});

test('kindOf / youtubeId', () => {
  assert.equal(P.kindOf('https://soundcloud.com/a/b'), 'soundcloud');
  assert.equal(P.kindOf('https://x.bandcamp.com/album/y'), 'bandcamp');
  assert.equal(P.youtubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(P.youtubeId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

test('extractUrls strips trailing punctuation', () => {
  assert.deepEqual(P.extractUrls('see https://a.com/x and https://b.com/y.'), ['https://a.com/x', 'https://b.com/y']);
});

test('entities and escaping', () => {
  assert.equal(P.decodeEntities('A &amp; B'), 'A & B');
  assert.equal(P.escapeHtml('<a&b>'), '&lt;a&amp;b&gt;');
});

test('genresFromLabels keeps _us genre sub-labels only', () => {
  assert.deepEqual(
    P.genresFromLabels(['_us/dubtechno', '_us/z_general/.house', '_us/_orders', 'ultrasuoni'], ['_us/_orders']),
    ['dubtechno', 'house']);
});

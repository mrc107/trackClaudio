const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../Parse.js');

test('parseShops: defaults to mail, lowercases, drops junk and duplicates', () => {
  const shops = P.parseShops([
    ['Shop@Example.com', 'My Shop', '', ''], ['x@y.it', '', 'WEB', 'shopify'], ['not an email'], ['', 'empty'], ['shop@example.com', 'dup'],
  ]);
  assert.deepEqual(shops, [
    { email: 'shop@example.com', name: 'My Shop', order: 'mail', cart: '' },
    { email: 'x@y.it', name: 'y.it', order: 'web', cart: 'shopify' },
  ]);
  assert.deepEqual(P.parseShops(null), []);
});

test('shopFor finds the shop inside a From header', () => {
  const shops = P.parseShops([['a@x.com', 'A', 'mail'], ['b@y.com', 'B', 'web']]);
  assert.equal(P.shopFor(shops, 'Shop B <B@y.com>').name, 'B');
  assert.equal(P.shopFor(shops, 'someone@else.com'), null);
});

test('keepThread: no genre labels = one inbox, everything from a shop is kept', () => {
  assert.deepEqual(P.keepThread([], '', [], 'New promos'), { keep: true, personal: false });
  assert.deepEqual(P.keepThread(undefined, '', ['whatever'], 'x'), { keep: true, personal: false });
});

test('keepThread: with genre labels only labelled or personal threads are kept (previous behaviour)', () => {
  const taste = ['_us/minimal'];
  assert.equal(P.keepThread(taste, 'marco', ['_us/minimal'], 'promo').keep, true);
  assert.equal(P.keepThread(taste, 'marco', [], 'promo').keep, false);
  assert.deepEqual(P.keepThread(taste, 'marco', [], 'Per Marco: nuove uscite'), { keep: true, personal: true });
  assert.equal(P.keepThread(taste, '', [], 'Per Marco').keep, false);
});

test('cartUrl: no cart setting opens the release page', () => {
  assert.equal(P.cartUrl({ cart: '' }, { url: 'https://shop.com/item1' }), 'https://shop.com/item1');
  assert.equal(P.cartUrl(null, { url: 'https://shop.com/item1' }), 'https://shop.com/item1');
});

test('cartUrl: template fills url, catno and title, escaped', () => {
  const shop = { cart: 'https://shop.com/search?q={catno}+{title}&from={url}' };
  assert.equal(P.cartUrl(shop, { url: 'https://a.com/x?y=1', catno: 'AB 01', title: 'Mix & Match' }),
    'https://shop.com/search?q=AB%2001+Mix%20%26%20Match&from=https%3A%2F%2Fa.com%2Fx%3Fy%3D1');
});

test('cartUrl: shopify adds the first available variant to the cart', () => {
  const seen = [];
  const getText = u => { seen.push(u); return JSON.stringify({ variants: [{ id: 11, available: false }, { id: 22, available: true }] }); };
  assert.equal(P.cartUrl({ cart: 'shopify' }, { url: 'https://shop.com/collections/new/products/some-lp?variant=1' }, getText), 'https://shop.com/cart/22:1');
  assert.deepEqual(seen, ['https://shop.com/products/some-lp.js']);
});

test('cartUrl: shopify falls back to the release page when anything is missing', () => {
  const url = 'https://shop.com/products/some-lp';
  assert.equal(P.cartUrl({ cart: 'shopify' }, { url }, () => ''), url);
  assert.equal(P.cartUrl({ cart: 'shopify' }, { url }, () => 'not json'), url);
  assert.equal(P.cartUrl({ cart: 'shopify' }, { url }, () => '{"variants":[]}'), url);
  assert.equal(P.cartUrl({ cart: 'shopify' }, { url: 'https://shop.com/item1' }, () => { throw new Error('no'); }), 'https://shop.com/item1');
});

test('isOrderConfirmation: confirmations yes, promos and bare "your order" no', () => {
  assert.equal(P.isOrderConfirmation('Order confirmation #1042', ''), true);
  assert.equal(P.isOrderConfirmation('Grazie per il tuo ordine', ''), true);
  assert.equal(P.isOrderConfirmation('Conferma ordine n. 55', ''), true);
  assert.equal(P.isOrderConfirmation('Your payment', 'Thank you for your order of 2 records'), true);
  assert.equal(P.isOrderConfirmation('Bestellbestätigung', ''), true);
  assert.equal(P.isOrderConfirmation('New promos this week', 'Check out these records'), false);
  assert.equal(P.isOrderConfirmation('Re: your order question', 'when does it ship?'), false);
});

test('mentionsRelease: link, catalogue number or title, and not just any word', () => {
  const rec = { url: 'https://vinylshop.com/products/lp1', catno: 'SB-001', title: 'Spirit Blue - Perfect Storm' };
  assert.equal(P.mentionsRelease('see https://www.vinylshop.com/products/lp1?utm_x=1 thanks', rec), 'link');
  assert.equal(P.mentionsRelease('1 x sb001 vinyl', rec), 'catalogue number');
  assert.equal(P.mentionsRelease('1 x Spirit Blue: Perfect Storm (12")', { ...rec, catno: '' }), 'title');
  assert.equal(P.mentionsRelease('1 x Blue Monday', { ...rec, catno: '' }), '');
  assert.equal(P.mentionsRelease('XY-999 Other', { ...rec, catno: 'SB1' }), '', 'catalogue numbers under 4 characters are not trusted');
  assert.equal(P.mentionsRelease('Perfect', { url: '', catno: '', title: 'Perfect' }), '', 'a one-word title is not enough');
});

test('cartUrl never returns anything but a web address', () => {
  assert.equal(P.cartUrl({ cart: 'https://shop.com/s?q={catno}' }, { url: 'https://a.com/x', catno: 'A1' }), 'https://shop.com/s?q=A1');
  assert.equal(P.cartUrl({ cart: 'javascript:alert({title})' }, { url: 'https://a.com/x', title: 't' }), 'https://a.com/x');
  assert.equal(P.cartUrl({ cart: 'data:text/html,{url}' }, { url: 'https://a.com/x' }), 'https://a.com/x');
});

test('validateSettings: clean input passes and is normalised', () => {
  const r = P.validateSettings({ shops: [{ email: ' Shop@X.com ', name: '', order: 'WEB', cart: 'Shopify' }, { email: '', name: '' }],
    tasteLabels: [' a ', '', 'b'], personalWord: ' dj ', discogsUser: 'my.user-1' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.settings, { shops: [{ email: 'shop@x.com', name: 'x.com', order: 'web', cart: 'shopify' }], tasteLabels: ['a', 'b'], personalWord: 'dj', discogsUser: 'my.user-1' });
});

test('validateSettings: bad email, duplicate, bad order, unsafe cart and bad Discogs user are reported', () => {
  const r = P.validateSettings({ shops: [
    { email: 'nope', order: 'mail' }, { email: 'a@b.com', order: 'mail' }, { email: 'A@b.com', order: 'mail' },
    { email: 'c@d.com', order: 'fax' }, { email: 'e@f.com', order: 'web', cart: 'javascript:alert(1)' }], discogsUser: 'bad user!' });
  assert.equal(r.errors.length, 5);
  assert.deepEqual(r.settings.shops.map(s => s.email), ['a@b.com']);
});

test('validateSettings: mail shops drop the cart; empty input is valid and empty', () => {
  assert.equal(P.validateSettings({ shops: [{ email: 'a@b.com', order: 'mail', cart: 'https://x.com' }] }).settings.shops[0].cart, '');
  assert.deepEqual(P.validateSettings(undefined), { errors: [], settings: { shops: [], tasteLabels: [], personalWord: '', discogsUser: '' } });
});

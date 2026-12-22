#!/usr/bin/env node
// Generates the shared JSON fixtures in tests/fixtures/{parse,orders,labels}/ by RUNNING the current JavaScript.
// Inputs are written here; "expect" is whatever Parse.js / orders.js / backfill.js return today. Run: node scripts/gen-fixtures.js [--check|--write]
// Default = --check: regenerates in memory, compares with the files on disk, exits 1 listing differing files, writes nothing.
// --write rewrites the files (then review `git diff`: a changed expectation means a rule changed).
// All names, shops and links are invented.
'use strict';
const fs = require('fs');
const path = require('path');
global.P = require('../Parse.js');
global.O = require('../orders.js');
const B = require('../backfill.js');

const WRITE = process.argv.includes('--write');
if (WRITE && process.argv.includes('--check')) { console.error('use --check or --write, not both'); process.exit(2); }
const differ = [];
const root = path.join(__dirname, '..', 'tests', 'fixtures');
const SHOPS = [
  { email: 'promo@shopone.example', name: 'Shop One', order: 'mail', cart: '' },
  { email: 'orders@webshop.example', name: 'Web Shop', order: 'web', cart: 'shopify' },
];

// ---------- Parse.js: pure functions, [name, args] ----------
const parse = {
  ownText: [
    ['English quote header cuts the thread', ['ordino\n\nOn Sat, 19 Dec 2026 at 13:54, Shop <promo@shopone.example> wrote:\n> https://shop.example/old']],
    ['Italian quote header cuts the thread', ['ok per me\n\nIl 19 dic 2026 alle 13:54 Shop ha scritto:\n> https://shop.example/old']],
    ['> lines dropped when own text remains', ['mine https://a.example/x\n> quoted https://b.example/y']],
    ['whole promo pasted as quote is used when nothing else is left', ['> *Nova Quartet - Slow Light*\n> https://shop.example/item7']],
  ],
  extractUrls: [
    ['one plain link', ['Nova Quartet - Slow Light\nhttps://shop.example/item1.html']],
    ['trailing punctuation is stripped', ['see https://shop.example/a, and https://shop.example/b. Also (https://shop.example/c)!']],
    ['utm and fbclid tracking params are dropped', ['https://shop.example/rel?utm_source=nl&utm_medium=mail&id=5&fbclid=abc']],
    ['&amp; is decoded', ['https://shop.example/rel?a=1&amp;b=2']],
    ['glued links are split', ['https://shop.example/pic002.jpghttps://clone.nl/item85789.html']],
    ['duplicate links (http/www/trailing slash variants) appear once', ['https://shop.example/r/\nhttp://www.shop.example/r\nhttps://SHOP.example/r']],
    ['images and ignored hosts are skipped', ['https://shop.example/cover.JPG\nhttps://www.instagram.com/shop\nhttps://list-manage.com/unsub\nhttps://real.example/x']],
    ['bandcamp, soundcloud, youtube and clone.nl in one mail', ['https://nova.bandcamp.com/album/slow-light\nhttps://soundcloud.com/nova/slow-light\nhttps://youtu.be/dQw4w9WgXcQ\nhttps://clone.nl/item85789.html']],
    ['deejay.de product link', ['https://www.deejay.de/Nova_Quartet_Slow_Light_Vinyl__1160044']],
    ['mostly-bare-URL list mail', ['https://a.example/one\nhttps://a.example/two\nhttps://b.example/three\n\nhttps://a.example/one\n\nciao']],
  ],
  normUrl: [
    ['http, www, case and trailing slash fold together', ['HTTP://WWW.Shop.Example/Rel/']],
    ['soundcloud si= param removed', ['https://soundcloud.com/nova/slow-light?si=abc123']],
  ],
  linkId: [
    ['stable id for a url', ['https://shop.example/item1.html']],
    ['same id for the normalised variant', ['http://www.shop.example/item1.html/']],
  ],
  hostOf: [
    ['www stripped, lowercased', ['https://WWW.Nova.Bandcamp.com/album/x']],
  ],
  kindOf: [
    ['bandcamp subdomain', ['https://nova.bandcamp.com/album/slow-light']],
    ['soundcloud', ['https://soundcloud.com/nova/slow-light']],
    ['youtube.com', ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']],
    ['deejay.de', ['https://www.deejay.de/Nova_Vinyl__1160044']],
    ['clone.nl is a plain store', ['https://clone.nl/item85789.html']],
  ],
  contextFor: [
    ['title line right above the link', ['*Nova Quartet - Slow Light - NQ012*\nhttps://shop.example/item1', 'https://shop.example/item1']],
    ['text after the link on the same line is appended', ['*Nova Quartet - Slow Light*\nhttps://shop.example/item1 huge tip', 'https://shop.example/item1']],
    ['previous link means no own context', ['https://shop.example/a\nhttps://shop.example/b', 'https://shop.example/b']],
    ['"image" lines are skipped', ['Short Span imageShort Span image\n*Short Span - Echoes*\nhttps://shop.example/e', 'https://shop.example/e']],
  ],
  guessCatno: [
    ['catno in title text', [['Nova Quartet - Slow Light NQ012']]],
    ['catno from url slug', [['', 'https://shop.example/203471-nio02-beltrac-afterimage/']]],
    ['digit-first catno', [['Release 7VFA001 out now']]],
  ],
  isOrderText: [
    ['ordino', ['ordino']],
    ['due copie', ['ne prendo due copie']],
    ['not an order', ['check ordini vecchi']],
  ],
  orderedUrls: [
    ['several links: keep those matching the subject', ['Re: Nova - Slowlight', 'ordino\n> https://shop.example/nova-slowlight-12\n> https://shop.example/other-thing']],
    ['angle-bracket link inside quote', ['Re: Nova - Slowlight', 'ordino\n> <https://shop.example/nova-slowlight>']],
  ],
  isOrderConfirmation: [
    ['a bare "your order" is not enough', ['About your order', 'see you soon']],
  ],
  keepThread: [
    ['no taste labels: everything kept', [[], 'alex', [], 'Nova - Slow Light']],
    ['subject mentions the personal word (case-insensitive)', [['_us/house'], 'alex', ['_us/techno'], 'ALEX this one is for you']],
  ],
  shopFor: [
    ['address inside Name <addr>', [SHOPS, 'Shop One <Promo@ShopOne.example>']],
  ],
};

// ---------- orders.js ----------
const COLS = O.COLS;
const row = (o) => COLS.map((c) => (o && o[c] !== undefined ? o[c] : ''));
const mail = (id, subject, body, date) => ({ id, subject, body, date: date || '2026-12-19' });
const ex = (values, r) => ({ row: r, values: row(values) });
const novaRow = { key: 'nova quartet|slow light', status: 'promo', artist: 'Nova Quartet', title: 'Slow Light', notes: 'mine' };

const orders = {
  releaseKey: [
    ['accents and format words', ['Måuriziö', 'Ploy 12" LP']],
    ['empty artist', ['', 'Thresholds EP']],
  ],
  parseSubject: [
    ['Artist - Title', ['Nova Quartet - Slow Light']],
    ['shop suffix removed', ['Nova Quartet - Slow Light(12inch) - CLONE.NL']],
    ['label prefix: last two parts win', ['Real Label - Nova Quartet - Slow Light']],
    ['ANNA[artist]-[title] form', ['Fwd: ANNA[Nova Quartet]-[Slow Light]']],
    ['title only', ['Re: SW37']],
  ],
  planOrders: [
    ['new order becomes one row with links in the right columns', [[], [mail('m1', 'Nova Quartet - Slow Light(12inch) - CLONE.NL', 'ordino https://clone.nl/item85898.html https://nova.bandcamp.com/album/sl https://soundcloud.com/nova/sl https://youtu.be/dQw4w9WgXcQ https://other.example/x')], {}]],
    ['not an order text is logged as skip', [[], [mail('a', 'check ordini vecchi', 'ho trovato questi ordini')], {}]],
    ['already processed mail is ignored', [[], [mail('b', 'Nova Quartet - Slow Light', 'ordino')], { b: 1 }]],
    ['quoted ordino does not count', [[], [mail('q', 'A - B', 'confermo\n\nOn Sat, 19 Dec 2026 at 13:54, x wrote:\n> ordino https://a.example/x')], {}]],
    ['totale thread is left unlogged', [[], [mail('t', 'Nuovo totale - Nova Quartet - Slow Light', 'ordino')], {}]],
    ['empty subject is left unlogged', [[], [mail('e', '', 'ordino')], {}]],
    ['promo row moves to ordered, only empty cells filled', [[ex(novaRow, 7)], [mail('m2', 'Re: Nova Quartet - Slow Light', 'ordino')], {}]],
    ['status never moves back (arrived stays)', [[ex(Object.assign({}, novaRow, { status: 'arrived' }), 5)], [mail('m5', 'Nova Quartet - Slow Light', 'ordino')], {}]],
    ['already ordered row: logged, no update', [[ex(Object.assign({}, novaRow, { status: 'ordered' }), 6)], [mail('m6', 'Nova Quartet - Slow Light', 'ordino')], {}]],
    ['unknown/removed status: left unlogged for a human', [[ex(Object.assign({}, novaRow, { status: 'removed' }), 8)], [mail('m7', 'Nova Quartet - Slow Light', 'ordino')], {}]],
    ['unique title-only match is used', [[ex({ key: 'nova quartet|slow light', status: 'promo' }, 9)], [mail('m8', 'Slow Light', 'ordino')], {}]],
    ['ambiguous title-only match makes a new row', [[ex({ key: 'a|slow light', status: 'promo' }, 2), ex({ key: 'b|slow light', status: 'promo' }, 3)], [mail('m9', 'Slow Light', 'ordino')], {}]],
    ['two mails for the same new release: one row', [[], [mail('x1', 'Nova Quartet - Slow Light', 'ordino', '2026-12-18'), mail('x2', 'Re: Nova Quartet - Slow Light', 'ordino ancora', '2026-12-19')], {}]],
    ['ANNA order says so in notes', [[], [mail('n3', 'Fwd: ANNA[Nova Quartet]-[Slow Light]', 'ordino')], {}]],
    ['catno guessed and used for the discogs search', [[], [mail('n5', 'Nova Quartet - Slow Light NQ012', 'ordino')], {}]],
    ['mixed batch: skip, order, processed and unlogged', [[], [mail('k1', 'Nova - Echo', 'grazie'), mail('k2', 'Nova - Echo', 'ordino'), mail('k3', 'totale', 'ordino'), mail('k4', 'Nova - Echo', 'ordino')], { k4: 1 }]],
  ],
};

// ---------- labels: the pure rule behind zgLabels_ (Code.js) ----------
const st = (status, zg) => ({ status, zg_removed: zg || '' });
const labels = {
  threadLabelAction: [
    ['single decided link (skipped), label there -> remove', [[st('skipped')], true]],
    ['single decided link (ordered), label there -> remove', [[st('ordered')], true]],
    ['single decided link (wishlist), label there -> remove', [[st('wishlist')], true]],
    ['mixed decided statuses, label there -> remove', [[st('skipped'), st('ordered'), st('wishlist')], true]],
    ['one link still open among decided -> keep label', [[st('skipped'), st('ordered'), st('open')], true]],
    ['all decided, label already gone -> nothing', [[st('ordered', 'yes'), st('skipped', 'yes')], false]],
    ['we removed the label, a link is reopened -> add back', [[st('ordered', 'yes'), st('open', 'yes')], false]],
    ['reopened with label still on -> nothing', [[st('open', 'yes')], true]],
    ['open, label absent, we did not remove it -> nothing', [[st('open'), st('skipped')], false]],
    ['reopen: only one sibling carries the flag -> add back', [[st('skipped', 'yes'), st('open', '')], false]],
    ['no siblings -> nothing', [[], true]],
  ],
};

// ---------- write ----------
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
function write(dirName, mod, table, fns) {
  const dir = path.join(root, dirName);
  const want = {};
  if (WRITE) {
    fs.mkdirSync(dir, { recursive: true });
    fs.readdirSync(dir).filter((f) => f.endsWith('.json')).forEach((f) => fs.unlinkSync(path.join(dir, f)));   // drop files of removed cases
  }
  let n = 0;
  Object.keys(table).forEach((fn) => {
    if (typeof mod[fn] !== 'function') throw new Error(dirName + ': no function ' + fn);
    const cases = table[fn].map(([name, args]) => {
      const expect = mod[fn](...clone(args));
      if (expect === undefined || JSON.stringify(expect) === undefined) throw new Error(fn + ': ' + name + ' gives a non-JSON result');
      if (JSON.stringify(clone(expect)) !== JSON.stringify(expect)) throw new Error(fn + ': ' + name + ' result does not survive JSON');
      n++;
      return { name, args: clone(args), expect };
    });
    const text = '{"fn": ' + JSON.stringify(fn) + ', "cases": [\n' + cases.map((c) => '  ' + JSON.stringify(c)).join(',\n') + '\n]}\n';
    want[fn + '.json'] = text;
    if (WRITE) fs.writeFileSync(path.join(dir, fn + '.json'), text);
  });
  if (!WRITE) {
    const have = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
    Object.keys(want).forEach((f) => { if (!have.includes(f) || fs.readFileSync(path.join(dir, f), 'utf8') !== want[f]) differ.push(dirName + '/' + f); });
    have.forEach((f) => { if (!(f in want)) differ.push(dirName + '/' + f + ' (no longer generated)'); });
  }
  console.log(dirName + ': ' + n + ' cases in ' + Object.keys(table).length + ' files');
}
write('parse', P, parse);
write('orders', O, orders);
write('labels', B, labels);
if (!WRITE) {
  if (differ.length) { console.error('Fixtures differ from the current code (run with --write only if the change is intended):\n  ' + differ.join('\n  ')); process.exit(1); }
  console.log('fixtures match the current code');
}

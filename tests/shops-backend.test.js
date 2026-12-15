// Runs Code.js (Apps Script) against in-memory fakes of the Sheet, Gmail and locks: no Google services needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function fakeSheet(rows) {
  const sh = {
    rows,
    getLastRow: () => sh.rows.length,
    getDataRange: () => ({ getValues: () => sh.rows.map(r => r.slice()) }),
    getRange(r, c, nr = 1, nc = 1) {
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (sh.rows[r - 1 + i] || [])[c - 1 + j] ?? '')),
        setValues: vals => { vals.forEach((row, i) => row.forEach((v, j) => { (sh.rows[r - 1 + i] = sh.rows[r - 1 + i] || [])[c - 1 + j] = v; })); return sh.getRange(r, c, nr, nc); },
        setFontWeight: () => {},
      };
    },
    setFrozenRows() {},
  };
  return sh;
}

function backend({ shopRows, linkRows }) {
  const sheets = { Links: fakeSheet(linkRows), Shops: shopRows ? fakeSheet(shopRows) : undefined };
  const sent = { drafts: 0, replies: 0 };
  const msg = { createDraftReply: () => { sent.drafts++; return { getId: () => 'd1' }; }, reply: () => { sent.replies++; }, getFrom: () => 'x' };
  const ctx = {
    console, Date, JSON, Math, String, Object, Array, RegExp, Error, Number, encodeURIComponent, decodeURIComponent,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n], insertSheet: n => (sheets[n] = fakeSheet([])) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'false', setProperty() {} }) },
    GmailApp: { getMessageById: () => msg, getThreadById: () => null },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 404, getContentText: () => '' }) },
    CacheService: {}, ContentService: {}, ScriptApp: {}, Utilities: {},
  };
  vm.createContext(ctx);
  for (const f of ['Parse.js', 'Code.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
  return { ctx, sheets, sent };
}

const HEAD = ['id', 'status', 'url', 'host', 'kind', 'title', 'context', 'catno', 'genres', 'personal', 'priority', 'image',
  'deejay_url', 'mp3s', 'deejay_mp3s', 'thread_ids', 'msg_id', 'received', 'subject', 'resolved_at', 'decided_at', 'draft_id', 'notes'];
const row = (o) => HEAD.map(h => o[h] ?? '');

test('sheet made before the shop column existed gets it appended, old rows keep working', () => {
  const { ctx, sheets } = backend({ linkRows: [HEAD, row({ id: 'a', status: 'open', url: 'https://shop.com/p1', msg_id: 'm1' })] });
  const list = ctx.api_list();
  assert.deepEqual(sheets.Links.rows[0].slice(-2), ['shop', 'web_order']);
  assert.equal(list.cards.length, 1);
  assert.equal(list.cards[0].orderVia, 'mail');
});

test('web shop: the card says web and Order returns the cart address without touching Gmail', () => {
  const shops = [['email', 'name', 'order', 'cart'], ['promo@vinylshop.com', 'Vinyl Shop', 'web', '']];
  const { ctx, sent } = backend({ shopRows: shops, linkRows: [[...HEAD, 'shop'], [...row({ id: 'a', status: 'open', url: 'https://vinylshop.com/products/lp1', msg_id: 'm1' }), 'promo@vinylshop.com']] });
  const card = ctx.api_list().cards[0];
  assert.equal(card.orderVia, 'web');
  assert.equal(card.shop, 'Vinyl Shop');
  const out = ctx.api_act('a', 'order');
  assert.equal(out.web, 'https://vinylshop.com/products/lp1');
  assert.equal(out.shop, 'Vinyl Shop');
  assert.deepEqual(sent, { drafts: 0, replies: 0 });
  const after = ctx.api_list().cards[0];
  assert.equal(after.status, 'open', 'a web order is not "ordered" until the shop confirms');
  assert.ok(after.webOrder);
});

test('mail shop: Order still creates the "ordino" draft (unchanged behaviour)', () => {
  const shops = [['email', 'name', 'order', 'cart'], ['promo@mailshop.com', 'Mail Shop', 'mail', '']];
  const { ctx, sent } = backend({ shopRows: shops, linkRows: [[...HEAD, 'shop'], [...row({ id: 'a', status: 'open', url: 'https://mailshop.com/x', msg_id: 'm1' }), 'promo@mailshop.com']] });
  const out = ctx.api_act('a', 'order');
  assert.equal(out.draft, true);
  assert.equal(out.web, undefined);
  assert.equal(sent.drafts, 1);
});

test('no Shops sheet: the old CFG.SHOP addresses still work, as mail shops', () => {
  const { ctx } = backend({ linkRows: [HEAD] });
  const shops = ctx.shops_();
  assert.ok(shops.length >= 1 && shops.every(s => s.order === 'mail'));
});

test('setupShops creates the sheet filled from the old config only once', () => {
  const { ctx, sheets } = backend({ linkRows: [HEAD] });
  ctx.SpreadsheetApp.getUi = () => ({ alert() {}, ButtonSet: { OK: 1 } });
  ctx.setupShops();
  const n = sheets.Shops.rows.length;
  assert.ok(n >= 2);
  sheets.Shops.rows.push(['own@shop.com', 'Own', 'web', '']);
  ctx.setupShops();
  assert.equal(sheets.Shops.rows.length, n + 1);
});

function ingestWith(tasteLabels, labels, subject) {
  const shops = [['email', 'name', 'order', 'cart'], ['promo@vinylshop.com', 'Vinyl Shop', 'web', ''], ['other@else.com', 'Else', 'mail', '']];
  const { ctx, sheets } = backend({ shopRows: shops, linkRows: [HEAD] });
  const m = (from) => ({ getFrom: () => from, getPlainBody: () => 'New in: https://vinylshop.com/products/lp1\n', getId: () => 'm1', getDate: () => new Date(), getSubject: () => subject });
  const thread = { getId: () => 't1', getLabels: () => labels.map(n => ({ getName: () => n })), getFirstMessageSubject: () => subject, getMessages: () => [m('Vinyl Shop <promo@vinylshop.com>')] };
  ctx.GmailApp.search = q => (q.startsWith('in:sent') ? [] : [thread]);
  ctx.CFG.TASTE_LABELS = tasteLabels;
  ctx.ingest_(new ctx.LinkDb_(), Date.now());
  return sheets.Links.rows;
}

test('one inbox: with no genre labels configured, an unlabelled mail from a configured shop lands in the inbox with its shop', () => {
  const rows = ingestWith([], [], 'Weekly promos');
  assert.equal(rows.length, 2);
  const head = rows[0], r = rows[1];
  assert.equal(r[head.indexOf('url')], 'https://vinylshop.com/products/lp1');
  assert.equal(r[head.indexOf('shop')], 'promo@vinylshop.com');
  assert.equal(r[head.indexOf('status')], 'open');
});

test('with genre labels configured (the owner), an unlabelled mail is still left out', () => {
  assert.equal(ingestWith(['_us/minimal'], [], 'Weekly promos').length, 1);
  assert.equal(ingestWith(['_us/minimal'], ['_us/minimal'], 'Weekly promos').length, 2);
});

// ---- web orders are ordered only when a confirmation mail is found ----
const SHOPS = [['email', 'name', 'order', 'cart'], ['promo@vinylshop.com', 'Vinyl Shop', 'web', '']];
function waitingBackend(mails, extra = {}) {
  const opened = new Date('2026-12-15T10:00:00Z');
  const { ctx, sheets } = backend({ shopRows: SHOPS, linkRows: [[...HEAD, 'shop', 'web_order'],
    [...row({ id: 'a', status: 'open', url: 'https://vinylshop.com/products/lp1', title: 'Spirit Blue - Perfect Storm', catno: 'SB-001', msg_id: 'm1', ...extra }), 'promo@vinylshop.com', opened]] });
  const msgs = mails.map(x => ({ getFrom: () => x.from, getSubject: () => x.subject, getPlainBody: () => x.body, getDate: () => new Date(x.date || '2026-12-15T11:00:00Z') }));
  ctx.GmailApp.search = () => [{ getMessages: () => msgs, getId: () => 't9' }];
  return { ctx, sheets, db: () => new ctx.LinkDb_() };
}
const statusOf = (sheets) => { const h = sheets.Links.rows[0]; return sheets.Links.rows[1][h.indexOf('status')]; };

test('a confirmation mail from the shop that mentions the release marks it ordered', () => {
  const { ctx, sheets, db } = waitingBackend([{ from: 'Vinyl Shop <orders@vinylshop.com>', subject: 'Order confirmation #1042', body: 'Thank you.\n1 x SB-001 Spirit Blue' }]);
  ctx.confirmWebOrders_(db());
  assert.equal(statusOf(sheets), 'ordered');
  const h = sheets.Links.rows[0];
  assert.match(sheets.Links.rows[1][h.indexOf('notes')], /confirmed by Vinyl Shop.*catalogue number/);
});

test('no mark when the mail is a promo, is for another release, comes from another domain, or predates the click', () => {
  const cases = [
    { from: 'promo@vinylshop.com', subject: 'New promos this week', body: 'SB-001 Spirit Blue is back' },
    { from: 'orders@vinylshop.com', subject: 'Order confirmation #7', body: '1 x XY-999 Some Other Record' },
    { from: 'orders@evil.com', subject: 'Order confirmation #7', body: 'SB-001 Spirit Blue' },
    { from: 'orders@vinylshop.com', subject: 'Order confirmation #7', body: 'SB-001 Spirit Blue', date: '2026-12-15T08:00:00Z' },
  ];
  for (const c of cases) {
    const { ctx, sheets, db } = waitingBackend([c]);
    ctx.confirmWebOrders_(db());
    assert.equal(statusOf(sheets), 'open', JSON.stringify(c));
  }
});

test('reopen forgets the waiting web order, so a later confirmation does not close it', () => {
  const { ctx, sheets, db } = waitingBackend([{ from: 'orders@vinylshop.com', subject: 'Order confirmation #1', body: 'SB-001' }]);
  ctx.api_act('a', 'reopen');
  ctx.confirmWebOrders_(db());
  assert.equal(statusOf(sheets), 'open');
});

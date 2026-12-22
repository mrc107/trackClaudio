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

function backend({ shopRows, settings, linkRows }) {
  const sheets = { Links: fakeSheet(linkRows) };
  const props = {};
  if (shopRows) settings = { shops: shopRows.slice(1).map(r => ({ email: r[0], name: r[1], order: r[2], cart: r[3] })), tasteLabels: [], personalWord: '', discogsUser: 'me', ...settings };
  if (settings) props.SETTINGS = JSON.stringify(settings);
  const sent = { drafts: 0, replies: 0 };
  const msg = { createDraftReply: () => { sent.drafts++; return { getId: () => 'd1' }; }, reply: () => { sent.replies++; }, getFrom: () => 'x' };
  const ctx = {
    console, Date, JSON, Math, String, Object, Array, RegExp, Error, Number, encodeURIComponent, decodeURIComponent,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n], insertSheet: n => (sheets[n] = fakeSheet([])) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : k === 'SEND_ORDERS' ? 'false' : null), setProperty: (k, v) => { props[k] = v; } }) },
    GmailApp: { getMessageById: () => msg, getThreadById: () => null },
    UrlFetchApp: { fetch: () => ({ getResponseCode: () => 404, getContentText: () => '' }) },
    CacheService: {}, ContentService: {}, ScriptApp: {}, Utilities: {},
  };
  vm.createContext(ctx);
  for (const f of ['Parse.js', 'arrivals.js', 'schema.js', 'backfill.js', 'Code.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
  return { ctx, sheets, sent, props };
}

const HEAD = ['id', 'status', 'url', 'host', 'kind', 'title', 'context', 'catno', 'genres', 'personal', 'priority', 'image',
  'deejay_url', 'mp3s', 'deejay_mp3s', 'thread_ids', 'msg_id', 'received', 'subject', 'resolved_at', 'decided_at', 'draft_id', 'notes'];
const row = (o) => HEAD.map(h => o[h] ?? '');

test('sheet made before the shop column existed gets it appended, old rows keep working', () => {
  const { ctx, sheets } = backend({ linkRows: [HEAD, row({ id: 'a', status: 'open', url: 'https://shop.com/p1', msg_id: 'm1' })] });
  const list = ctx.api_list();
  assert.deepEqual(sheets.Links.rows[0].slice(-3), ['shop', 'web_order', 'zg_removed']);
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

test('settings never saved: the owner\'s CFG values apply and the site is told to run setup', () => {
  const { ctx } = backend({ linkRows: [HEAD] });
  const st = ctx.api_getSettings();
  assert.equal(st.saved, false);
  assert.ok(st.shops.length >= 1 && st.shops.every(x => x.order === 'mail'));
  assert.equal(ctx.api_list().setup, true);
});

test('saving settings stores them, validates first, and stops the setup prompt', () => {
  const { ctx, props } = backend({ linkRows: [HEAD] });
  const out = ctx.api_saveSettings({ shops: [{ email: 'A@B.com', order: 'web', cart: 'shopify' }], tasteLabels: [], personalWord: '', discogsUser: 'me' });
  assert.equal(out.saved, true);
  assert.deepEqual(JSON.parse(props.SETTINGS).shops, [{ email: 'a@b.com', name: 'b.com', order: 'web', cart: 'shopify' }]);
  assert.equal(ctx.api_list().setup, false);
  assert.throws(() => ctx.api_saveSettings({ shops: [{ email: 'nope', order: 'mail' }] }), /not an email/);
  assert.equal(JSON.parse(props.SETTINGS).shops.length, 1, 'a rejected save changes nothing');
});

test('saved settings replace the CFG fallback completely (an empty shop list means no shops)', () => {
  const { ctx } = backend({ settings: { shops: [], tasteLabels: [], personalWord: '', discogsUser: 'me' }, linkRows: [HEAD] });
  assert.equal(ctx.shops_().length, 0);
});

test('the Discogs user comes from the settings, and an empty one is explained', () => {
  const { ctx } = backend({ settings: { shops: [], discogsUser: '' }, linkRows: [HEAD] });
  assert.throws(() => ctx.discogsUser_(), /Settings/);
  const b = backend({ settings: { shops: [], discogsUser: 'someone' }, linkRows: [HEAD] });
  assert.equal(b.ctx.discogsUser_(), 'someone');
});

test('install wizard adds a shop to the settings, and again without losing the first', () => {
  const { ctx, props } = backend({ linkRows: [HEAD] });
  const answers = [['x@one.com', 'YES'], ['y@two.com', 'NO']];
  let cur;
  ctx.SpreadsheetApp.getUi = () => ({
    ButtonSet: { OK_CANCEL: 1, YES_NO_CANCEL: 2, OK: 3 }, Button: { OK: 'OK', YES: 'YES', NO: 'NO', CANCEL: 'CANCEL', CLOSE: 'CLOSE' },
    prompt: () => { cur = answers.shift(); return { getSelectedButton: () => 'OK', getResponseText: () => cur[0] }; },
    alert: (t) => (t.startsWith('Add a shop (2/3)') ? cur[1] : 'OK'),
  });
  assert.equal(ctx.addShopWizard(), true);
  assert.equal(ctx.addShopWizard(), true);
  assert.deepEqual(JSON.parse(props.SETTINGS).shops.map(x => x.email + ':' + x.order), ['x@one.com:mail', 'y@two.com:web']);
});

function ingestWith(tasteLabels, labels, subject) {
  const shops = [['email', 'name', 'order', 'cart'], ['promo@vinylshop.com', 'Vinyl Shop', 'web', ''], ['other@else.com', 'Else', 'mail', '']];
  const { ctx, sheets } = backend({ shopRows: shops, settings: { tasteLabels }, linkRows: [HEAD] });
  const m = (from) => ({ getFrom: () => from, getPlainBody: () => 'New in: https://vinylshop.com/products/lp1\n', getId: () => 'm1', getDate: () => new Date(), getSubject: () => subject });
  const thread = { getId: () => 't1', getLabels: () => labels.map(n => ({ getName: () => n })), getFirstMessageSubject: () => subject, getMessages: () => [m('Vinyl Shop <promo@vinylshop.com>')] };
  ctx.GmailApp.search = q => (q.startsWith('in:sent') ? [] : [thread]);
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

test('draftOnly: with SEND_ORDERS on, a phone order still only makes a draft; without it, it sends', () => {
  const shops = [['email', 'name', 'order', 'cart'], ['promo@mailshop.com', 'Mail Shop', 'mail', '']];
  const mk = () => backend({ shopRows: shops, linkRows: [[...HEAD, 'shop'], [...row({ id: 'a', status: 'open', url: 'https://mailshop.com/x', msg_id: 'm1' }), 'promo@mailshop.com']] });
  const a = mk(); a.props.SEND_ORDERS = 'true';
  const out = a.ctx.api_act('a', 'order', true);
  assert.equal(out.draft, true); assert.equal(out.sent, undefined);
  assert.deepEqual(a.sent, { drafts: 1, replies: 0 });
  const b = mk(); b.props.SEND_ORDERS = 'true';
  b.ctx.api_act('a', 'order');
  assert.deepEqual(b.sent, { drafts: 0, replies: 1 }, 'desktop behaviour unchanged');
});

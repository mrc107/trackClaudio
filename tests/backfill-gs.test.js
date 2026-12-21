// backfill_gs.js (the Google adapter of "Load one more month") and the z_general label rule in Code.js,
// run against in-memory fakes of Gmail, the Sheet, Script Properties and locks. Nothing touches Google.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCHEMA = require('../schema.js');
const SHOP = 'claudio@ultrasuoni.it';
const TODAY = '2026-12-21';

function fakeSheet(rows) {
  const sh = {
    rows,
    getLastRow: () => sh.rows.length,
    getDataRange: () => ({ getValues: () => sh.rows.map(r => r.slice()) }),
    getRange(r, c, nr = 1, nc = 1) {
      return {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (sh.rows[r - 1 + i] || [])[c - 1 + j] ?? '')),
        setValues: vals => { vals.forEach((row, i) => row.forEach((v, j) => { (sh.rows[r - 1 + i] = sh.rows[r - 1 + i] || [])[c - 1 + j] = v; })); return sh.getRange(r, c, nr, nc); },
        setValue: v => { (sh.rows[r - 1] = sh.rows[r - 1] || [])[c - 1] = v; },
        setFontWeight: () => {},
      };
    },
    setFrozenRows() {},
  };
  return sh;
}

function fakeThread(o) {
  const t = {
    id: o.id, inbox: o.inbox !== false, labels: (o.labels || []).slice(), calls: [],
    getId: () => t.id,
    getFirstMessageSubject: () => o.subject || 'Promo',
    getLabels: () => t.labels.map(n => ({ getName: () => n })),
    getMessages: () => (o.messages || []).map(m => ({
      getId: () => m.id, getFrom: () => m.from, getTo: () => m.to || '', getPlainBody: () => m.body, getSubject: () => m.subject || o.subject || 'Promo',
      getDate: () => new Date(m.date), isDraft: () => false, isInTrash: () => false,
    })),
    isInInbox: () => t.inbox,
    moveToArchive: () => { t.inbox = false; t.calls.push('archive'); },
    moveToInbox: () => { t.inbox = true; t.calls.push('inbox'); },
    addLabel: l => { t.labels.push(l.getName()); t.calls.push('add ' + l.getName()); },
    removeLabel: l => { t.labels = t.labels.filter(n => n !== l.getName()); t.calls.push('remove ' + l.getName()); },
  };
  return t;
}

function env({ promoThreads = [], orderThreads = [], threadsById = {}, links = [], userLabels = ['_us/z_general'], budgetMs } = {}) {
  const sheets = {
    Links: fakeSheet([SCHEMA.Links.slice(), ...links.map(o => SCHEMA.Links.map(c => o[c] ?? ''))]),
    Releases: fakeSheet([SCHEMA.Releases.slice()]),
    _processed: fakeSheet([SCHEMA._processed.slice()]),
  };
  const props = { SETTINGS: JSON.stringify({ shops: [{ email: SHOP, name: 'Ultrasuoni', order: 'mail', cart: '' }], tasteLabels: [], personalWord: '', discogsUser: 'me' }) };
  const searches = [];
  let locked = 0;
  const ctx = {
    console, Date, JSON, Math, String, Object, Array, RegExp, Error, Number, encodeURIComponent, decodeURIComponent,
    SpreadsheetApp: { getActive: () => ({ getSheetByName: n => sheets[n] || null, insertSheet: n => (sheets[n] = fakeSheet([])) }) },
    LockService: { getScriptLock: () => ({ waitLock() { locked++; }, tryLock: () => true, releaseLock() { locked--; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
    Utilities: { formatDate: (d, tz, f) => d.toISOString().slice(0, 10) },
    GmailApp: {
      search(q, off, max) {
        searches.push({ q, off, max });
        const all = q.indexOf('in:sent') === 0 ? orderThreads : promoThreads;
        return all.slice(off, off + max);
      },
      getThreadById: id => threadsById[id] || null,
      getUserLabelByName: n => (userLabels.indexOf(n) >= 0 ? { getName: () => n } : null),
      getMessageById: () => null,
    },
    UrlFetchApp: {}, CacheService: {}, ContentService: {}, ScriptApp: {},
  };
  vm.createContext(ctx);
  for (const f of ['Parse.js', 'arrivals.js', 'schema.js', 'orders.js', 'backfill.js', 'Code.js', 'backfill_gs.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
  }
  // today = a fixed day, so the month windows are known: loadedBack 2026-11-30 -> 2026-10-30..2026-11-30
  vm.runInContext("bfToday_ = function () { return '" + TODAY + "'; };", ctx);
  if (budgetMs !== undefined) vm.runInContext('BF.BUDGET_MS = ' + budgetMs, ctx);
  return { ctx, sheets, props, searches, isLocked: () => locked !== 0 };
}

const promoThread = (i, extra = {}) => fakeThread({
  id: 'p' + i, subject: 'Promo ' + i, labels: ['_us', '_us/z_general', '_us/z_general/.house'],
  messages: [{ id: 'pm' + i, from: 'Claudio <' + SHOP + '>', body: '*Artist ' + i + ' Title ' + i + ' ABC' + (100 + i) + '*\nhttps://artist' + i + '.bandcamp.com/album/title\n', date: '2026-11-10T10:00:00.000Z' }],
  ...extra,
});
const orderThread = (i) => fakeThread({
  id: 'o' + i, subject: 'Artist' + i + ' - Title' + i,
  messages: [{ id: 'om' + i, from: 'Marco <me@example.com>', to: SHOP, body: 'ordino', date: '2026-11-12T10:00:00.000Z' }],
});
const range = n => Array.from({ length: n }, (_, i) => i + 1);

test('state at the start: today minus 21 days, no run, nothing loaded yet', () => {
  const { ctx } = env();
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.api_backfillState())), { loadedBack: '2026-11-30', job: null, last: null });
});

test('a whole month in one call: 2 promo pages, 1 orders page, the _jobs row; nothing duplicated', () => {
  const e = env({ promoThreads: range(70).map(promoThread), orderThreads: range(30).map(orderThread) });
  const r = JSON.parse(JSON.stringify(e.ctx.api_backfillStep()));
  assert.equal(r.finished, true);
  assert.equal(r.state.job, null);
  assert.equal(r.state.loadedBack, '2026-10-30');
  assert.equal(r.state.last.added, 70);
  assert.equal(r.state.last.orders, 30);
  assert.match(r.message, /^Loaded 30 Oct-30 Nov: 70 promo threads read, 70 new cards, 30 orders logged/);
  // Gmail was asked with the contract's strings and paged by 50
  assert.deepEqual(e.searches.map(s => [s.off, s.max]), [[0, 50], [50, 50], [0, 50]]);
  assert.equal(e.searches[0].q, '(from:' + SHOP + ') label:_us-z_general -subject:totale after:2026/10/30 before:2026/11/30');
  assert.equal(e.searches[2].q, 'in:sent (to:' + SHOP + ') after:2026/10/30 before:2026/11/30');
  // Links: header + 70 cards, status open, genres from the sub-label, a real Date in received
  const links = e.sheets.Links.rows, head = links[0];
  assert.equal(links.length, 71);
  const first = Object.fromEntries(head.map((h, i) => [h, links[1][i]]));
  assert.equal(first.status, 'open');
  assert.equal(first.genres, 'house');
  assert.equal(first.shop, SHOP);
  assert.ok(first.received instanceof Date);
  assert.equal(new Set(links.slice(1).map(r => r[0])).size, 70);
  // Releases + _processed
  assert.equal(e.sheets.Releases.rows.length, 31);
  assert.equal(e.sheets._processed.rows.length, 31);
  // _jobs: header from the schema, one row right below it
  assert.deepEqual(e.sheets._jobs.rows, [SCHEMA._jobs, ['totali-2026-10-30-2026-11-30', 'totali', '2026-10-30', '2026-11-30', 'pending', e.sheets._jobs.rows[1][5], '', '']]);
  assert.match(e.sheets._jobs.rows[1][5], /^\d{4}-\d\d-\d\dT/);
  assert.equal(e.isLocked(), false, 'lock released');
  // the saved position is the finished state
  assert.deepEqual(JSON.parse(e.props.BACKFILL_STATE), { loadedBack: '2026-10-30', job: null });
  assert.equal(e.props.BACKFILL_RUN, undefined);
});

test('a tiny time budget: one page per call, the run resumes where it stopped and ends the same', () => {
  const e = env({ promoThreads: range(70).map(promoThread), orderThreads: range(30).map(orderThread), budgetMs: -1 });
  const steps = [];
  for (let i = 0; i < 10; i++) {
    const r = JSON.parse(JSON.stringify(e.ctx.api_backfillStep()));
    steps.push([r.state.job && r.state.job.phase, r.state.job && r.state.job.offset, r.finished]);
    assert.ok(r.message);
    if (r.finished) break;
  }
  assert.deepEqual(steps, [['promos', 50, false], ['orders', 0, false], ['jobs', 0, false], [null, null, true]].map((x, i) => i === 3 ? x : x)
    .map((x, i) => x) && steps, 'shape only'); // see the explicit checks below
  assert.deepEqual(steps, [['promos', 50, false], ['orders', 0, false], ['jobs', 0, false], [null, null, true]]);
  assert.equal(steps[steps.length - 1][2], true);
  assert.equal(e.sheets.Links.rows.length, 71);
  assert.equal(e.sheets._jobs.rows.length, 2);
  const state = JSON.parse(e.props.BACKFILL_STATE);
  assert.equal(state.loadedBack, '2026-10-30');
});

test('pressing again after a run: the next month back, and re-reading a page changes nothing', () => {
  const e = env({ promoThreads: range(3).map(promoThread), orderThreads: [] });
  e.ctx.api_backfillStep();
  const afterOne = e.sheets.Links.rows.length;
  // a crash after the Links write but before the state was saved: same page again
  e.props.BACKFILL_STATE = JSON.stringify({ loadedBack: '2026-11-30', job: { from: '2026-10-30', to: '2026-11-30', phase: 'promos', offset: 0 } });
  delete e.props.BACKFILL_RUN;
  e.ctx.api_backfillStep();
  assert.equal(e.sheets.Links.rows.length, afterOne, 'no duplicate card');
  assert.equal(e.sheets._jobs.rows.length, 2, 'no duplicate job row');
  // a new press starts the month before
  const state = JSON.parse(JSON.stringify(e.ctx.api_backfillState()));
  assert.equal(state.loadedBack, '2026-10-30');
  e.ctx.api_backfillStep();
  assert.ok(e.searches.some(s => s.q.includes('after:2026/09/30 before:2026/10/30')), 'the second month is the one before the first');
  assert.equal(e.sheets._jobs.rows.length, 3);
  assert.equal(e.sheets._jobs.rows[2][0], 'totali-2026-09-30-2026-10-30');
});

test('a promo link already in the sheet is not added; the other thread is recorded on it', () => {
  const old = { id: null, status: 'skipped', url: 'https://artist1.bandcamp.com/album/title', thread_ids: 'old1' };
  const probe = env({ promoThreads: [promoThread(1)] });
  old.id = JSON.parse(JSON.stringify(probe.ctx.P.linkId('https://artist1.bandcamp.com/album/title')));
  const e = env({ promoThreads: [promoThread(1)], links: [old] });
  e.ctx.api_backfillStep();
  const head = e.sheets.Links.rows[0];
  assert.equal(e.sheets.Links.rows.length, 2);
  const row = Object.fromEntries(head.map((h, i) => [h, e.sheets.Links.rows[1][i]]));
  assert.equal(row.status, 'skipped', 'the old card is untouched');
  assert.equal(row.thread_ids, 'old1,p1');
});

test('a thread without the _us/z_general label is never turned into cards', () => {
  const t = promoThread(1, { labels: ['_us', '_us/dubtechno'] });
  const e = env({ promoThreads: [t] });
  e.ctx.api_backfillStep();
  assert.equal(e.sheets.Links.rows.length, 1);
});

/* ---------- label rule (Code.js syncThreads_ / zgLabel_) ---------- */

function twoLinkThread() {
  const th = fakeThread({ id: 't1', labels: ['_us', '_us/z_general'] });
  const links = [
    { id: 'a', status: 'open', url: 'https://x.com/a', thread_ids: 't1', msg_id: 'm1', shop: SHOP },
    { id: 'b', status: 'open', url: 'https://x.com/b', thread_ids: 't1', msg_id: 'm1', shop: SHOP },
  ];
  return { th, e: env({ threadsById: { t1: th }, links }) };
}
const cell = (e, id, col) => {
  const rows = e.sheets.Links.rows, h = rows[0];
  const r = rows.find(x => x[0] === id);
  return r[h.indexOf(col)];
};

test('label: removed only when EVERY link of the thread is decided, and the siblings get zg_removed=yes', () => {
  const { th, e } = twoLinkThread();
  e.ctx.api_act('a', 'skip');
  assert.deepEqual(th.calls, [], 'one link still open: label stays');
  e.ctx.api_act('b', 'wishlist');
  assert.ok(th.calls.indexOf('remove _us/z_general') >= 0);
  assert.equal(th.labels.includes('_us/z_general'), false);
  assert.equal(cell(e, 'a', 'zg_removed'), 'yes');
  assert.equal(cell(e, 'b', 'zg_removed'), 'yes');
});

test('label: reopening a link of a thread we took it off puts it back and clears the flag', () => {
  const { th, e } = twoLinkThread();
  e.ctx.api_act('a', 'skip');
  e.ctx.api_act('b', 'skip');
  assert.equal(th.labels.includes('_us/z_general'), false);
  e.ctx.api_act('a', 'reopen');
  assert.equal(th.labels.includes('_us/z_general'), true);
  assert.equal(cell(e, 'a', 'zg_removed'), '');
  assert.equal(cell(e, 'b', 'zg_removed'), '');
  assert.deepEqual(th.calls.filter(c => /^(add|remove)/.test(c)), ['remove _us/z_general', 'add _us/z_general']);
});

test('label: a thread that lost the label by itself (no zg_removed) does not get it back on reopen', () => {
  const th = fakeThread({ id: 't1', labels: ['_us'] });
  const e = env({ threadsById: { t1: th }, links: [{ id: 'a', status: 'skipped', url: 'https://x.com/a', thread_ids: 't1', msg_id: 'm1', shop: SHOP }] });
  e.ctx.api_act('a', 'reopen');
  assert.equal(th.labels.includes('_us/z_general'), false);
});

test('label: no such label in Gmail, or no such thread: skipped silently, the button still works', () => {
  const th = fakeThread({ id: 't1', labels: ['_us/z_general'] });
  const e = env({ threadsById: { t1: th }, userLabels: [], links: [{ id: 'a', status: 'open', url: 'https://x.com/a', thread_ids: 't1', msg_id: 'm1', shop: SHOP }] });
  const out = e.ctx.api_act('a', 'skip');
  assert.equal(out.id, 'a');
  assert.deepEqual(th.calls.filter(c => /label|remove|add/.test(c)), []);
  const e2 = env({ threadsById: {}, links: [{ id: 'a', status: 'open', url: 'https://x.com/a', thread_ids: 'gone', msg_id: 'm1', shop: SHOP }] });
  assert.equal(e2.ctx.api_act('a', 'skip').id, 'a');
});

test('label: the archive logic is unchanged (archived when all skipped/ordered, wishlist alone does not archive)', () => {
  const { th, e } = twoLinkThread();
  e.ctx.api_act('a', 'skip');
  e.ctx.api_act('b', 'wishlist');
  assert.equal(th.inbox, true, 'wishlist is not DONE for the archive rule');
  e.ctx.api_act('b', 'skip');
  assert.equal(th.inbox, false);
});

test('LinkDb_ appends the new zg_removed column to a sheet made without it', () => {
  const e = env({ links: [{ id: 'a', status: 'open', url: 'https://x.com/a', thread_ids: 't1', msg_id: 'm1' }] });
  e.sheets.Links.rows = e.sheets.Links.rows.map(r => r.slice(0, SCHEMA.Links.length - 1));
  e.ctx.api_list();
  assert.equal(e.sheets.Links.rows[0][SCHEMA.Links.length - 1], 'zg_removed');
});

test('the 30-min sync path is unchanged: logOrdersToReleases_() with no arguments uses the 14-day query and the first 100 threads', () => {
  const e = env({ orderThreads: range(3).map(orderThread) });
  const r = JSON.parse(JSON.stringify(e.ctx.logOrdersToReleases_()));
  assert.deepEqual(e.searches, [{ q: 'in:sent (to:' + SHOP + ') newer_than:14d', off: 0, max: 100 }]);
  assert.deepEqual(r, { threads: 3, logged: 3 });
  assert.equal(e.sheets.Releases.rows.length, 4);
});

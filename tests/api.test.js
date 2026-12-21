// The backend's single door (Api.js): no key / wrong key / unknown function are refused, an allowed call runs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const KEY = 'k'.repeat(48);
function load(props) {
  const ctx = {
    console, JSON,
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => ({ text: t, setMimeType() { return this; } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] }) },
    Utilities: { sleep() {} },
    SpreadsheetApp: {},
  };
  for (const n of ['api_list', 'api_sources', 'api_audio', 'api_act', 'api_setSend', 'api_tracker', 'api_setReleaseStatus', 'api_refreshRelease',
    'arr_box', 'arr_reset', 'arr_save', 'arr_search', 'arr_add', 'arr_digital', 'arr_prices', 'tot_data', 'api_getSettings', 'api_saveSettings', 'api_backfillState', 'api_backfillStep', 'api_backfillPreview']) ctx[n] = (...a) => ({ called: n, a });
  ctx.api_list = () => { throw new Error('boom'); };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Api.js'), 'utf8'), ctx, { filename: 'Api.js' });
  return body => JSON.parse(ctx.doPost({ postData: { contents: typeof body === 'string' ? body : JSON.stringify(body) } }).text);
}

test('no key configured in the script: everything is refused', () => {
  assert.equal(load({})({ fn: 'arr_box', args: [], key: KEY }).error, 'unauthorized');
});

test('wrong or missing key is refused', () => {
  const post = load({ API_KEY: KEY });
  assert.equal(post({ fn: 'arr_box', args: [], key: 'x' }).error, 'unauthorized');
  assert.equal(post({ fn: 'arr_box', args: [] }).error, 'unauthorized');
});

test('a short key in Script Properties is never accepted', () => {
  assert.equal(load({ API_KEY: 'abc' })({ fn: 'arr_box', key: 'abc' }).error, 'unauthorized');
});

test('right key + allowed function: runs with its arguments', () => {
  const r = load({ API_KEY: KEY })({ fn: 'arr_search', args: ['CAT1', 'q'], key: KEY });
  assert.deepEqual(r, { ok: true, result: { called: 'arr_search', a: ['CAT1', 'q'] } });
});

test('the "Load one more month" calls are on the allow-list', () => {
  const post = load({ API_KEY: KEY });
  assert.equal(post({ fn: 'api_backfillState', args: [], key: KEY }).result.called, 'api_backfillState');
  assert.equal(post({ fn: 'api_backfillStep', args: [], key: KEY }).result.called, 'api_backfillStep');
  assert.equal(post({ fn: 'api_backfillPreview', args: [], key: KEY }).result.called, 'api_backfillPreview');
});

test('right key but a function outside the allow-list is refused', () => {
  const post = load({ API_KEY: KEY });
  assert.equal(post({ fn: 'syncInbox', args: [], key: KEY }).error, 'unknown function');
  assert.equal(post({ fn: 'constructor', args: [], key: KEY }).error, 'unknown function');
  assert.equal(post({ fn: '__proto__', args: [], key: KEY }).error, 'unknown function');
});

test('an error inside a function is reported, and garbage input does not crash', () => {
  const post = load({ API_KEY: KEY });
  assert.deepEqual(post({ fn: 'api_list', args: [], key: KEY }), { ok: false, error: 'boom' });
  assert.equal(post('not json').error, 'bad request');
});

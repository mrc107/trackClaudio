// schema.js: the JSON block between the markers is valid and agrees with the code that still defines the columns.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
global.P = require('../Parse.js');
const O = require('../orders.js');
const SCHEMA = require('../schema.js');

const src = fs.readFileSync(path.join(__dirname, '..', 'schema.js'), 'utf8');

test('the JSON between the markers parses and equals SCHEMA', () => {
  const m = src.match(/SCHEMA-JSON-BEGIN \*\/([\s\S]*?)\/\* SCHEMA-JSON-END/);
  assert.ok(m, 'markers not found');
  assert.deepEqual(JSON.parse(m[1]), SCHEMA);
  assert.deepEqual(Object.keys(SCHEMA), ['Links', 'Releases', '_processed', '_jobs']);
  Object.values(SCHEMA).forEach((cols) => {
    assert.ok(cols.every((c) => typeof c === 'string' && c));
    assert.equal(new Set(cols).size, cols.length, 'duplicate column');
  });
});

test('Releases columns = O.COLS', () => assert.deepEqual(SCHEMA.Releases, O.COLS));

// The 25 columns Code.js had as LINK_COLS before schema.js took over: existing Sheets have them in this order.
const OLD_LINK_COLS = ['id', 'status', 'url', 'host', 'kind', 'title', 'context', 'catno', 'genres', 'personal', 'priority',
  'image', 'deejay_url', 'mp3s', 'deejay_mp3s', 'thread_ids', 'msg_id', 'received', 'subject', 'resolved_at',
  'decided_at', 'draft_id', 'notes', 'shop', 'web_order'];

test('Links columns = the old LINK_COLS + zg_removed (appended last)', () => {
  assert.deepEqual(SCHEMA.Links, OLD_LINK_COLS.concat(['zg_removed']));
});

test('Code.js takes its Links columns from SCHEMA, lazily (no top-level var that depends on file load order)', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.js'), 'utf8');
  assert.ok(!/^var LINK_COLS\b/m.test(code), 'LINK_COLS must not be a top-level var any more');
  assert.match(code, /function linkCols_\(\) \{ return SCHEMA\.Links; \}/);
});

test('_jobs columns match B.newJob', () => {
  global.O = O;
  const B = require('../backfill.js');
  const job = B.newJob({ from: '2026-01-01', to: '2026-02-01' }, '2026-12-21T10:00:00Z');
  assert.deepEqual(Object.keys(job), SCHEMA._jobs);
});

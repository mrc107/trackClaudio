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

test('Links columns = Code.js LINK_COLS + zg_removed (appended last)', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'Code.js'), 'utf8');
  const m = code.match(/var LINK_COLS = \[([\s\S]*?)\];/);
  assert.ok(m, 'LINK_COLS not found in Code.js');
  const linkCols = m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
  // Code.js may already have added zg_removed (the Google-layer agent); the schema is the single source either way.
  const base = linkCols.filter((c) => c !== 'zg_removed');
  assert.deepEqual(SCHEMA.Links.slice(0, base.length), base);
  assert.equal(SCHEMA.Links[SCHEMA.Links.length - 1], 'zg_removed');
  assert.equal(SCHEMA.Links.length, base.length + 1);
});

test('_jobs columns match B.newJob', () => {
  global.O = O;
  const B = require('../backfill.js');
  const job = B.newJob({ from: '2026-01-01', to: '2026-02-01' }, '2026-12-21T10:00:00Z');
  assert.deepEqual(Object.keys(job), SCHEMA._jobs);
});

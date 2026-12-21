// backfill.js rules, replayed from language-neutral JSON fixtures (tests/fixtures/backfill/<function>.json).
// A fixture file = {"fn": "<name>", "cases": [{"name", "args": [...], "expect": ...}]}; a Python port reuses the same files.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
global.P = require('../Parse.js');
global.O = require('../orders.js');
const B = require('../backfill.js');

const dir = path.join(__dirname, 'fixtures', 'backfill');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();

test('every public function of B has a fixture file', () => {
  const fns = Object.keys(B).filter((k) => typeof B[k] === 'function').sort();
  const have = files.map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).fn).sort();
  assert.deepEqual(have, fns);
});

test('constants', () => {
  assert.equal(B.LABEL, '_us/z_general');
  assert.deepEqual(B.DECIDED, ['skipped', 'ordered', 'wishlist']);
});

files.forEach((f) => {
  const fx = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.equal(fx.fn + '.json', f, 'file name must match fn');
  fx.cases.forEach((c) => {
    test(fx.fn + ': ' + c.name, () => {
      const args = JSON.parse(JSON.stringify(c.args));      // the rule must not depend on (or change) its inputs
      assert.deepEqual(B[fx.fn](...args), c.expect);
      assert.deepEqual(args, c.args, 'arguments were mutated');
    });
  });
});

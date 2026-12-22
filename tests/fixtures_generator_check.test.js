// The fixtures must equal what the CURRENT code produces: runs scripts/gen-fixtures.js in its default --check mode.
// A behaviour change therefore fails here until someone regenerates with --write and the diff is reviewed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');

test('generated fixtures (parse, orders, labels) match the current code', () => {
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'gen-fixtures.js')], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
});

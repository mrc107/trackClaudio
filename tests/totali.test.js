// Paid vs expected: the pure helpers of totali.js, loaded with Apps Script's services stubbed (no network, no sheet).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const P = require('../Parse.js');

const ctx = { P, HtmlService: {}, SpreadsheetApp: {}, Utilities: {}, console };
vm.createContext(ctx);
for (const f of ['tracker.js', 'totali.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), ctx, { filename: f });
const run = code => JSON.parse(vm.runInContext('JSON.stringify(' + code + ')', ctx));

test('totPaid_: one price, two copies, nothing', () => {
  assert.deepEqual(run("totPaid_('19.99')"), { sum: 19.99, n: 1 });
  assert.deepEqual(run("totPaid_('30.99 + 30.99')"), { sum: 61.98, n: 2 });
  assert.equal(run("totPaid_('')"), null);
});

test('totExpected_: EUR as is, GBP converted and flagged approximate, none when missing', () => {
  assert.deepEqual(run("totExpected_({price: '15.99 EUR'})"), { eur: 15.99, approx: false });
  assert.deepEqual(run("totExpected_({price: '10.00 GBP'})"), { eur: 11.5, approx: true });
  assert.equal(run("totExpected_({price: ''})"), null);
});

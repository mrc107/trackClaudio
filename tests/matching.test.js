// Arrivi matching rules. Pure rules run straight from Parse.js; arr_search is loaded
// into a sandbox with Apps Script's services stubbed, so no network is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const P = require('../Parse.js');

const rel = (id, catno, vinyl = true) => ({ id, catno, vinyl });

/* ---------- sureRelease: preselect only when EXACTLY ONE vinyl has this exact catno ---------- */

test('sureRelease: one vinyl with the exact catno is preselected', () => {
  assert.equal(P.sureRelease([rel('1', 'ABC-012'), rel('2', 'XYZ 9')], 'ABC-012'), '1');
});

test('sureRelease: catno comparison ignores case, spaces and punctuation', () => {
  assert.equal(P.sureRelease([rel('1', 'abc 012')], 'ABC-012'), '1');
});

test('sureRelease: two vinyl releases with the same catno -> you pick (empty)', () => {
  assert.equal(P.sureRelease([rel('1', 'ABC012'), rel('2', 'ABC012')], 'ABC012'), '');
});

test('sureRelease: a non-vinyl match does not count', () => {
  assert.equal(P.sureRelease([rel('1', 'ABC012', false)], 'ABC012'), '');
  // one vinyl + one digital with the same catno: still exactly one vinyl -> sure
  assert.equal(P.sureRelease([rel('1', 'ABC012', false), rel('2', 'ABC012', true)], 'ABC012'), '2');
});

test('sureRelease: no catno, no results, or a near-miss catno -> empty', () => {
  assert.equal(P.sureRelease([rel('1', 'ABC012')], ''), '');
  assert.equal(P.sureRelease([], 'ABC012'), '');
  assert.equal(P.sureRelease([rel('1', 'ABC0123')], 'ABC012'), '');
});

/* ---------- bandcampMatch: title AND artist agree = match; title only = forse; else dropped ---------- */

test('bandcampMatch: title and artist agree -> match', () => {
  assert.equal(P.bandcampMatch('Night Moves', 'Some Artist', 'Night Moves', 'Some Artist'), 'match');
});

test('bandcampMatch: title agrees, artist does not -> forse, never match', () => {
  assert.equal(P.bandcampMatch('Night Moves', 'Some Artist', 'Night Moves', 'Totally Different'), 'forse');
});

test('bandcampMatch: title too different -> null (hit dropped)', () => {
  assert.equal(P.bandcampMatch('Night Moves', 'Some Artist', 'Day Trips', 'Some Artist'), null);
});

test('bandcampMatch: "Various Artists" releases skip the artist check', () => {
  assert.equal(P.bandcampMatch('Compilation One', 'Various Artists', 'Compilation One', 'A Label'), 'match');
});

test('overlap ignores accents, case and filler words (EP, LP, the)', () => {
  assert.equal(P.overlap('Café EP', 'cafe'), 1);
  assert.equal(P.overlap('', 'anything'), 0);
});

/* ---------- simplifyQ ---------- */

test('simplifyQ drops repeats and filler words', () => {
  assert.equal(P.simplifyQ('Balearic London Balearic London Edits Vol. 4'), 'Balearic London 4');
});

/* ---------- arr_search with a faked Discogs ---------- */

function loadArrivals(responses) {
  const calls = [];
  const sandbox = {
    P, console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'test-token' }) },
    Utilities: { sleep() {} },
    UrlFetchApp: {
      fetch(url) {
        calls.push(decodeURIComponent(url.split('/database/search?')[1] || url));
        const body = responses.shift() || { results: [] };
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(body) };
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'arrivals.js'), 'utf8'), sandbox);
  return { arr_search: sandbox.arr_search, calls };
}

const hit = (id, catno, format = ['Vinyl', '12"']) => ({ id, title: 'A - B', catno, format });

test('arr_search: catno hit is returned and preselected, no fallback request', () => {
  const { arr_search, calls } = loadArrivals([{ results: [hit(1, 'ABC-012')] }]);
  const out = arr_search('ABC-012', 'Artist Title');
  assert.equal(out.sure, '1');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /catno=ABC-012/);
});

test('arr_search: falls back to artist+title when the catno finds nothing (nothing preselected)', () => {
  const { arr_search, calls } = loadArrivals([{ results: [] }, { results: [hit(7, 'ZZZ1')] }]);
  const out = arr_search('ABC-012', 'Artist Title');
  assert.equal(out.results.length, 1);
  assert.equal(out.sure, '');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /q=Artist Title/);
});

test('arr_search: last resort retries with simplified words', () => {
  // no catno -> no catno request: 1st fetch is the full q, 2nd is the simplified q
  const { arr_search, calls } = loadArrivals([{ results: [] }, { results: [hit(9, 'Q1')] }]);
  const out = arr_search('', 'Balearic London Balearic London Edits Vol. 4');
  assert.equal(out.results.length, 1);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /q=Balearic London 4/);
});

test('arr_search: vinyl is listed before other formats', () => {
  const { arr_search } = loadArrivals([{ results: [hit(1, 'A1', ['File', 'MP3']), hit(2, 'A2')] }]);
  assert.deepEqual(Array.from(arr_search('A1', '').results, r => r.id), ['2', '1']);
});

/* ---------- guessRelease: a title-only guess is accepted only when exactly one vinyl result fits ---------- */

const gr = (id, title, vinyl = true, catno = '') => ({ id, title, vinyl, catno });

test('guessRelease: exactly one vinyl result contains the words → that one', () => {
  const list = [gr('1', 'Presence - Charles Webster - Unreleased Stuff Vol 1 2'), gr('2', 'Someone - Other Record')];
  assert.equal(P.guessRelease('presence charles webster unreleased stuff vol 1 2', '', list).id, '1');
});

test('guessRelease: two candidates, or none, or only non-vinyl → null (never force a match)', () => {
  const t = 'night mechanics';
  assert.equal(P.guessRelease(t, '', [gr('1', 'A - Night Mechanics'), gr('2', 'B - Night Mechanics')]), null);
  assert.equal(P.guessRelease(t, '', [gr('1', 'A - Something Else')]), null);
  assert.equal(P.guessRelease(t, '', [gr('1', 'A - Night Mechanics', false)]), null);
});

test('guessRelease: with a catno only the exact-catno rule decides', () => {
  const list = [gr('1', 'X - Y', true, 'ABC-1'), gr('2', 'X - Y', true, 'ABC-2')];
  assert.equal(P.guessRelease('x y', 'ABC-1', list).id, '1');
  assert.equal(P.guessRelease('x y', 'ZZZ-9', list), null);
});

test('youtubePlaylist: first video plus the rest as a playlist, duplicates dropped', () => {
  assert.equal(P.youtubePlaylist(['https://www.youtube.com/watch?v=AAAAAAAAAAA', 'https://youtu.be/BBBBBBBBBBB', 'https://www.youtube.com/watch?v=AAAAAAAAAAA']),
    'https://www.youtube.com/embed/AAAAAAAAAAA?playlist=BBBBBBBBBBB');
  assert.equal(P.youtubePlaylist([]), '');
});

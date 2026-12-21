/**
 * The backend the website talks to: ONE entry point, doPost, that runs a function from a fixed allow-list.
 *
 *   request  POST  text/plain  {"fn": "api_list", "args": [...], "key": "<API_KEY>"}
 *   answer   JSON  {"ok": true, "result": ...}   or   {"ok": false, "error": "..."}
 *
 * Why it is safe to be reachable from anywhere:
 *   - nothing happens without the key, a long random value kept in Script Properties (never in code or cells);
 *   - only the functions in API_ALLOW can be called, nothing else in the project is reachable;
 *   - doGet serves no pages and no data.
 * Create or replace the key: sheet menu Inbox → Create API key (shown once). Only the Cloudflare worker (worker/index.mjs) holds it, as a secret.
 * To move the backend off Apps Script one day, keep this request/answer shape and the site does not change.
 */

function apiAllow_() {
  return {
    api_list: api_list, api_sources: api_sources, api_audio: api_audio, api_act: api_act, api_setSend: api_setSend,
    api_tracker: api_tracker, api_setReleaseStatus: api_setReleaseStatus, api_refreshRelease: api_refreshRelease,
    arr_box: arr_box, arr_reset: arr_reset, arr_save: arr_save, arr_search: arr_search, arr_add: arr_add,
    arr_digital: arr_digital, arr_prices: arr_prices, tot_data: tot_data,
    api_getSettings: api_getSettings, api_saveSettings: api_saveSettings,
    api_backfillState: api_backfillState, api_backfillStep: api_backfillStep, api_backfillPreview: api_backfillPreview,
  };
}

function apiJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** Same-length comparison that does not stop at the first different character. */
function apiSame_(a, b) {
  a = String(a || ''); b = String(b || '');
  var diff = a.length ^ b.length;
  for (var i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) { return apiJson_({ ok: false, error: 'bad request' }); }
  var key = PropertiesService.getScriptProperties().getProperty('API_KEY');
  if (!key || key.length < 32 || !apiSame_(req.key, key)) { Utilities.sleep(800); return apiJson_({ ok: false, error: 'unauthorized' }); }
  var allow = apiAllow_(), name = String(req.fn);
  if (!Object.prototype.hasOwnProperty.call(allow, name)) return apiJson_({ ok: false, error: 'unknown function' });   // not "constructor", "__proto__", ...
  var fn = allow[name];
  try { return apiJson_({ ok: true, result: fn.apply(null, Array.isArray(req.args) ? req.args : []) }); }
  catch (err) { return apiJson_({ ok: false, error: String((err && err.message) || err) }); }
}

/** Menu Inbox → Create API key: makes a new random key, replacing the old one (every browser then asks for it again). */
function apiCreateKey() {
  var ui = SpreadsheetApp.getUi();
  if (ui.alert('Create API key', 'This replaces the current key: every browser using the website will ask for the new one. Continue?', ui.ButtonSet.OK_CANCEL) !== ui.Button.OK) return;
  var key = '';
  while (key.length < 48) key += Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('API_KEY', key);
  ui.alert('Your new API key (copy it now, it is not shown again):\n\n' + key);
}

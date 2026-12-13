/**
 * Cloudflare worker: the only door from the website to the Apps Script backend.
 *
 *   browser ── POST /api/rpc {fn, args} ──▶ this worker ──▶ Apps Script (adds the secret API_KEY)
 *
 * The key never reaches a browser. The worker answers ONLY when:
 *   1. Cloudflare Access has signed the visitor in: the Cf-Access-Jwt-Assertion header must be a valid token for THIS
 *      application (signature, audience, issuer, expiry all checked). Without the login gate, nothing works (503/401).
 *   2. the request is a same-origin POST (cross-site pages cannot use your login).
 * Settings (Worker → Settings → Variables and secrets): API_KEY (secret), TEAM_DOMAIN, POLICY_AUD. BACKEND_URL is in wrangler.jsonc.
 * Everything else is static files from site/, served by Cloudflare.
 */

let certCache = { at: 0, keys: [] };

const b64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function accessKeys(issuer, fetchImpl, force) {
  if (!force && Date.now() - certCache.at < 3600e3 && certCache.keys.length) return certCache.keys;
  if (force && Date.now() - certCache.at < 30e3) return certCache.keys;           // at most one refresh per 30 s
  const res = await fetchImpl(issuer + '/cdn-cgi/access/certs');
  if (!res.ok) throw new Error('certs ' + res.status);
  certCache = { at: Date.now(), keys: (await res.json()).keys || [] };
  return certCache.keys;
}

/** Why a visitor is refused, or '' when the Access token is valid. Reasons carry no values, only which check failed. */
export async function accessProblem(request, env, fetchImpl = fetch) {
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) return 'no Access login token reached the worker (is Cloudflare Access switched on for this address?)';
  try {
    const [h, p, s] = token.split('.');
    const head = JSON.parse(new TextDecoder().decode(b64u(h))), pay = JSON.parse(new TextDecoder().decode(b64u(p)));
    let issuer = String(env.TEAM_DOMAIN).trim().replace(/\/+$/, '').replace(/^(?!https:\/\/)/, 'https://');
    if (!issuer.slice(8).includes('.')) issuer += '.cloudflareaccess.com';          // "djadmin" → https://djadmin.cloudflareaccess.com
    if (head.alg !== 'RS256') return 'token algorithm is not RS256';
    if (pay.iss !== issuer) return 'TEAM_DOMAIN does not match the token issuer';
    if (![].concat(pay.aud || []).includes(env.POLICY_AUD)) return 'POLICY_AUD does not match this Access application';
    const now = Date.now() / 1000;
    if (!(pay.exp > now) || (pay.nbf && pay.nbf > now + 60)) return 'token expired: sign in again';
    let jwk = (await accessKeys(issuer, fetchImpl)).find(k => k.kid === head.kid);
    if (!jwk) jwk = (await accessKeys(issuer, fetchImpl, true)).find(k => k.kid === head.kid);   // keys rotate: look again once
    if (!jwk) return 'token signing key not found at Cloudflare';
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s), new TextEncoder().encode(h + '.' + p))) ? '' : 'token signature invalid';
  } catch (e) { return 'token unreadable'; }
}

/** True only for a valid, unexpired Access token issued for this application. */
export async function verifyAccess(request, env, fetchImpl = fetch) {
  return (await accessProblem(request, env, fetchImpl)) === '';
}

export async function handle(request, env, fetchImpl = fetch) {
  const url = new URL(request.url);
  if (url.pathname !== '/api/rpc') return new Response('Not found', { status: 404 });
  if (request.method !== 'POST') return json({ ok: false, error: 'POST only' }, 405);
  const missing = ['API_KEY', 'TEAM_DOMAIN', 'POLICY_AUD', 'BACKEND_URL'].filter(k => !env[k]);       // names only, never values
  if (missing.length) return json({ ok: false, error: 'login gate not configured yet, missing: ' + missing.join(', ') }, 503);
  const problem = await accessProblem(request, env, fetchImpl);
  if (problem) return json({ ok: false, error: 'not signed in: ' + problem }, 401);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return json({ ok: false, error: 'wrong origin' }, 403);
  let req;
  try {
    const text = await request.text();
    if (text.length > 20e6) return json({ ok: false, error: 'too large' }, 413);
    req = JSON.parse(text);
  } catch (e) { return json({ ok: false, error: 'bad request' }, 400); }
  const res = await fetchImpl(env.BACKEND_URL, {
    method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ fn: req.fn, args: Array.isArray(req.args) ? req.args : [], key: env.API_KEY }),
  });
  const out = await res.text();
  let ok; try { ok = JSON.parse(out); } catch (e) { return json({ ok: false, error: 'the backend did not answer' }, 502); }
  if (ok.error === 'unauthorized') return json({ ok: false, error: 'backend refused the worker key' }, 502);
  return json(ok);
}

export default { fetch: (request, env) => handle(request, env) };

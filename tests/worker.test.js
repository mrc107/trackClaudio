// The Cloudflare worker: only a signed-in visitor (valid Access token) gets through, and the key is added server-side.
const test = require('node:test');
const assert = require('node:assert/strict');

const ISS = 'https://team.cloudflareaccess.com', AUD = 'aud-123';
const env = { TEAM_DOMAIN: ISS, POLICY_AUD: AUD, API_KEY: 'secret-key', BACKEND_URL: 'https://backend.example/exec' };
const enc = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

async function setup() {
  const { handle } = await import('../worker/index.mjs?' + Math.random());   // fresh module = empty key cache
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const sign = async (payload, { kid = 'k1', tamper = false } = {}) => {
    const body = enc({ alg: 'RS256', kid }) + '.' + enc(payload);
    const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body))).toString('base64url');
    return body + '.' + (tamper ? sig.slice(0, -4) + 'AAAA' : sig);
  };
  const calls = [];
  const fetchMock = async (url, init) => {
    if (String(url).endsWith('/cdn-cgi/access/certs')) return new Response(JSON.stringify({ keys: [jwk] }));
    calls.push({ url, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true, result: 42 }));
  };
  const call = (token, { method = 'POST', origin = 'https://site.example', e = env, body = { fn: 'arr_box', args: [] } } = {}) =>
    handle(new Request('https://site.example/api/rpc', { method, headers: { ...(token ? { 'Cf-Access-Jwt-Assertion': token } : {}), ...(origin ? { Origin: origin } : {}) }, body: method === 'POST' ? JSON.stringify(body) : undefined }), e, fetchMock);
  const good = { iss: ISS, aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600 };
  return { sign, call, calls, good };
}

test('login gate not configured: 503, nothing forwarded', async () => {
  const { call, calls } = await setup();
  const r = await call('x', { e: { API_KEY: 'k', BACKEND_URL: 'u' } });
  assert.equal(r.status, 503); assert.equal(calls.length, 0);
  assert.match((await r.json()).error, /missing: TEAM_DOMAIN, POLICY_AUD/);
});

test('no token, wrong audience, wrong issuer, expired, bad signature, unknown key: all 401', async () => {
  const { call, sign, good, calls } = await setup();
  assert.equal((await call(null)).status, 401);
  assert.equal((await call(await sign({ ...good, aud: ['other'] }))).status, 401);
  assert.equal((await call(await sign({ ...good, iss: 'https://evil.example' }))).status, 401);
  assert.equal((await call(await sign({ ...good, exp: 1 }))).status, 401);
  assert.equal((await call(await sign(good, { tamper: true }))).status, 401);
  assert.equal((await call(await sign(good, { kid: 'nope' }))).status, 401);
  assert.equal(calls.length, 0);
});

test('valid token: forwarded with the secret key added; the browser never sent it', async () => {
  const { call, sign, good, calls } = await setup();
  const r = await call(await sign(good));
  assert.deepEqual(await r.json(), { ok: true, result: 42 });
  assert.deepEqual(calls[0].body, { fn: 'arr_box', args: [], key: 'secret-key' });
  assert.equal(calls[0].url, env.BACKEND_URL);
});

test('a key sent by the browser is ignored; cross-site origin and GET are refused', async () => {
  const { call, sign, good, calls } = await setup();
  await call(await sign(good), { body: { fn: 'arr_box', args: [], key: 'attacker' } });
  assert.equal(calls[0].body.key, 'secret-key');
  assert.equal((await call(await sign(good), { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call(await sign(good), { method: 'GET' })).status, 405);
});

test('TEAM_DOMAIN may be just the team name or have a trailing slash', async () => {
  const { call, sign, good } = await setup();
  const token = await sign(good);
  for (const v of ['team', 'team.cloudflareaccess.com', 'https://team.cloudflareaccess.com/']) {
    assert.equal((await call(token, { e: { ...env, TEAM_DOMAIN: v } })).status, 200, v);
  }
});

test('a refusal says which check failed, without values', async () => {
  const { call, sign, good } = await setup();
  assert.match((await (await call(null)).json()).error, /no Access login token/);
  assert.match((await (await call(await sign({ ...good, aud: ['other'] }))).json()).error, /POLICY_AUD does not match/);
  assert.match((await (await call(await sign({ ...good, iss: 'https://evil.example' }))).json()).error, /TEAM_DOMAIN does not match/);
  assert.match((await (await call(await sign({ ...good, exp: 1 }))).json()).error, /expired/);
  assert.match((await (await call(await sign(good, { tamper: true }))).json()).error, /signature invalid/);
});

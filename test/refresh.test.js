// Session renewal tests. Supabase is replaced by a fake fetch: no network, no real keys.
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const { createSupabaseApi } = require('../supabase-api');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const ALICE = { id: 'u1', username: 'alice', referral_code: 'REFA' };
const USER = { id: 'u1', email: 'alice@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };

// Fake Supabase: password login issues rt-1; a refresh of rt-1 issues rt-2 (rotation); anything else is rejected.
function fake(opts = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    calls.push({ url, body: o.body });
    if (url.includes('grant_type=password')) {
      const pw = JSON.parse(o.body).password;
      return pw === 'right-pass'
        ? reply(200, { access_token: 'access-1', refresh_token: 'rt-1', user: USER })
        : reply(400, { code: 400, error_code: 'invalid_credentials' });
    }
    if (url.includes('grant_type=refresh_token')) {
      const rt = JSON.parse(o.body).refresh_token;
      if (opts.refreshDown) throw new Error('network down');
      return rt === 'rt-1'
        ? reply(200, { access_token: 'access-2', refresh_token: 'rt-2', user: USER })
        : reply(400, { code: 400, error_code: 'refresh_token_not_found' });
    }
    if (url.includes('/rest/v1/profiles')) return reply(200, url.includes('username=eq.alice') || url.includes('id=eq.u1') ? [ALICE] : []);
    if (url.includes('/rest/v1/')) return reply(200, []);
    if (url.includes('/auth/v1/admin/users/u1')) return reply(200, USER);
    return reply(404, {});
  };
  return calls;
}

const handler = (appUrl = 'https://app.test') =>
  createSupabaseApi({ url: 'https://x.supabase.co', publishableKey: 'pub', secretKey: 'sec', appUrl });

// Minimal request/response doubles
function call(h, method, path, { body = {}, cookie = '', token = '' } = {}) {
  const req = { method, headers: { cookie }, socket: { remoteAddress: '203.0.113.' + Math.floor(Math.random() * 200) } };
  const res = { status: 0, headers: {}, data: null,
    writeHead(s, hdrs) { this.status = s; this.headers = hdrs; },
    end(b) { this.data = JSON.parse(b); } };
  return h(req, res, new URL('https://app.test' + path), body, token).then(() => res);
}

function assertRefreshCookieResponse(res, refreshToken) {
  const cookie = res.headers['Set-Cookie'];
  assert.match(cookie, new RegExp(`^pxs_rt=${refreshToken};`));
  assert.match(cookie, /(?:^|;\s*)HttpOnly(?:;|$)/);
  assert.match(cookie, /(?:^|;\s*)SameSite=Strict(?:;|$)/);
  assert.match(cookie, /(?:^|;\s*)Path=\/api(?:;|$)/);
  assert.strictEqual(res.data.refresh_token, undefined, 'refresh token must not be in the JSON body');
  assert.ok(!JSON.stringify(res.data).includes(refreshToken), 'refresh token must not appear anywhere in the JSON body');
}

test('login returns the access token and puts the refresh token only in an HttpOnly cookie', async () => {
  fake();
  const res = await call(handler(), 'POST', '/api/login', { body: { username: 'alice', password: 'right-pass' } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.token, 'access-1');
  assertRefreshCookieResponse(res, 'rt-1');
  assert.match(res.headers['Set-Cookie'], /; Secure/, 'Secure flag must be set on https');
});

test('the Secure flag is left off on plain http (local development)', async () => {
  fake();
  const res = await call(handler('http://localhost:3000'), 'POST', '/api/login', { body: { username: 'alice', password: 'right-pass' } });
  assert.doesNotMatch(res.headers['Set-Cookie'], /Secure/);
});

test('refresh with a valid cookie issues a new access token and rotates the cookie', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/refresh', { cookie: 'pxs_rt=rt-1' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.token, 'access-2');
  assert.strictEqual(res.data.user.username, 'alice');
  assertRefreshCookieResponse(res, 'rt-2');
  const sent = calls.find(c => c.url.includes('grant_type=refresh_token'));
  assert.ok(sent, 'refresh must call Supabase');
  assert.strictEqual(JSON.parse(sent.body).refresh_token, 'rt-1');
});

test('refresh without a cookie is refused and clears any stale cookie', async () => {
  fake();
  const res = await call(handler(), 'POST', '/api/refresh', { cookie: '' });
  assert.strictEqual(res.status, 401);
  assert.match(res.headers['Set-Cookie'], /Max-Age=0/);
});

test('an invalid or revoked refresh token is refused and the cookie is cleared', async () => {
  fake();
  const res = await call(handler(), 'POST', '/api/refresh', { cookie: 'pxs_rt=revoked' });
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.data.token, undefined);
  assert.match(res.headers['Set-Cookie'], /Max-Age=0/);
});

test('a Supabase outage during refresh is refused cleanly, without leaking the internal error', async () => {
  fake({ refreshDown: true });
  const res = await call(handler(), 'POST', '/api/refresh', { cookie: 'pxs_rt=rt-1' });
  assert.strictEqual(res.status, 401);
  assert.doesNotMatch(JSON.stringify(res.data), /network down/);
});

test('logout clears the refresh cookie', async () => {
  fake();
  const res = await call(handler(), 'POST', '/api/logout', { token: 'access-1', cookie: 'pxs_rt=rt-1' });
  assert.strictEqual(res.status, 200);
  assert.match(res.headers['Set-Cookie'], /Max-Age=0/);
});

test('the cookie name is only read from its own value, not from a look-alike name', async () => {
  fake();
  const res = await call(handler(), 'POST', '/api/refresh', { cookie: 'xpxs_rt=rt-1; other=1' });
  assert.strictEqual(res.status, 401, 'a similarly named cookie must not be used');
});

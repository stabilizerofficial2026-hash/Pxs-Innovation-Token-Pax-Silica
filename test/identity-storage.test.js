// Project A storage tests: account settings, security events, unknown-user timing parity, retired verify link.
// Supabase is replaced by a fake fetch: no network, no real keys.
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const { createSupabaseApi } = require('../supabase-api');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const USER = { id: 'u1', email: 'alice@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };
const ALICE = { id: 'u1', username: 'alice', referral_code: 'REFA' };

// Fake Supabase for one signed-in user (token access-1). Records every call.
function fake({ settingsRow = null } = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    calls.push({ url, method: o.method || 'GET', body: o.body ? JSON.parse(o.body) : null, headers: o.headers || {} });
    if (url.includes('grant_type=password')) {
      const b = JSON.parse(o.body);
      if (b.email === 'alice@x.com' && b.password === 'right-pass') return reply(200, { access_token: 'access-1', refresh_token: 'rt-1', user: USER });
      return reply(400, { code: 400, error_code: 'invalid_credentials' });
    }
    if (url.endsWith('/auth/v1/user')) return o.headers?.Authorization === 'Bearer access-1' ? reply(200, USER) : reply(401, {});
    if (url.includes('/auth/v1/recover') || url.includes('/auth/v1/resend')) return reply(200, {});
    if (url.includes('/auth/v1/admin/users/')) return reply(200, USER);
    if (url.includes('/rest/v1/profiles')) return reply(200, url.includes('username=eq.alice') || url.includes('id=eq.u1') ? [ALICE] : []);
    if (url.includes('/rest/v1/user_settings')) {
      if ((o.method || 'GET') === 'GET') return reply(200, settingsRow ? [settingsRow] : []);
      return reply(201, []);
    }
    if (url.includes('/rest/v1/account_security_events')) return reply(201, []);
    if (url.includes('/rest/v1/')) return reply(200, []);
    return reply(404, {});
  };
  return calls;
}

const handler = () => createSupabaseApi({ url: 'https://x.supabase.co', publishableKey: 'pub', secretKey: 'sec', appUrl: 'https://app.test' });

function call(h, method, path, { body = {}, token = 'access-1' } = {}) {
  const req = { method, headers: { cookie: '' }, socket: { remoteAddress: '203.0.113.' + Math.floor(Math.random() * 200) } };
  const res = { status: 0, headers: {}, data: null,
    writeHead(s, hdrs) { this.status = s; this.headers = hdrs; },
    end(b) { this.data = JSON.parse(b); } };
  return h(req, res, new URL('https://app.test' + path), body, token).then(() => res);
}

test('settings default to initial-only with both notifications on', async () => {
  fake();
  const res = await call(handler(), 'GET', '/api/settings');
  assert.strictEqual(res.status, 200);
  assert.deepStrictEqual(res.data, { flagCode: '', notifyRewards: true, notifySupport: true });
});

test('a saved flag is returned and included in the user view', async () => {
  fake({ settingsRow: { flag_code: 'PH', notify_rewards: false, notify_support: true } });
  const res = await call(handler(), 'GET', '/api/settings');
  assert.strictEqual(res.data.flagCode, 'PH');
  assert.strictEqual(res.data.notifyRewards, false);
});

test('an unknown flag is refused before anything is written', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/settings', { body: { flagCode: 'XX' } });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(calls.filter(c => c.url.includes('/rest/v1/user_settings') && c.method === 'POST').length, 0);
});

test('a valid flag is written to the signed-in user row only', async () => {
  const calls = fake();
  // The browser tries to name another user; the server must ignore it.
  const res = await call(handler(), 'POST', '/api/settings', { body: { flagCode: 'JP', user_id: 'someone-else' } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.flagCode, 'JP');
  const write = calls.find(c => c.url.includes('/rest/v1/user_settings') && c.method === 'POST');
  assert.ok(write, 'settings row written');
  assert.strictEqual(write.body.user_id, 'u1', 'user id comes from the verified token');
  assert.strictEqual(write.body.flag_code, 'JP');
  assert.match(write.url, /on_conflict=user_id/);
  assert.match(write.headers.Prefer, /merge-duplicates/);
});

test('"Initial only" saves an empty flag', async () => {
  fake();
  const res = await call(handler(), 'POST', '/api/settings', { body: { flagCode: '' } });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.flagCode, '');
});

test('settings require a signed-in user', async () => {
  fake();
  const res = await call(handler(), 'GET', '/api/settings', { token: '' });
  assert.strictEqual(res.status, 401);
});

test('an unknown username still makes a password check, so timing does not reveal accounts', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/login', { body: { username: 'nobody', password: 'whatever-pass' } });
  assert.strictEqual(res.status, 401);
  assert.strictEqual(res.data.error, 'Wrong username or password');
  const dummy = calls.find(c => c.url.includes('grant_type=password'));
  assert.ok(dummy, 'a password check was attempted');
  assert.match(dummy.body.email, /^nobody-.*@pxs\.invalid$/);
});

test('a successful login records a security event through the server', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/login', { body: { username: 'alice', password: 'right-pass' } });
  assert.strictEqual(res.status, 200);
  await new Promise(r => setImmediate(r));
  const ev = calls.find(c => c.url.includes('/rest/v1/account_security_events'));
  assert.ok(ev, 'event recorded');
  assert.strictEqual(ev.body.event, 'login');
  assert.strictEqual(ev.body.user_id, 'u1');
});

test('the retired verify link returns a clear 410 without calling Supabase', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/verify', { body: { token: 'old' }, token: '' });
  assert.strictEqual(res.status, 410);
  assert.match(res.data.error, /no longer valid/);
  assert.strictEqual(calls.length, 0);
});

test('repeated reset emails to one address are sent once a minute and the reply does not reveal the account', async () => {
  const calls = fake();
  const h = handler();
  const a = await call(h, 'POST', '/api/forgot', { body: { email: 'throttle-me@x.com' }, token: '' });
  const b = await call(h, 'POST', '/api/forgot', { body: { email: 'throttle-me@x.com' }, token: '' });
  assert.strictEqual(a.status, 200);
  assert.strictEqual(b.status, 200, 'second request gets the same generic reply');
  assert.strictEqual(calls.filter(c => c.url.includes('/auth/v1/recover')).length, 1);
});

test('repeated verification emails return 429 with a clear message', async () => {
  fake();
  const h = handler();
  const notConfirmed = { id: 'u1', email: 'alice@x.com', email_confirmed_at: null, user_metadata: {} };
  // Reuse the fake, but make this user unconfirmed.
  const base = globalThis.fetch;
  globalThis.fetch = async (url, o) => (url.endsWith('/auth/v1/user') ? reply(200, notConfirmed) : base(url, o));
  const first = await call(h, 'POST', '/api/resend-verification', {});
  const second = await call(h, 'POST', '/api/resend-verification', {});
  assert.strictEqual(first.status, 200);
  assert.strictEqual(second.status, 429);
  assert.match(second.data.error, /wait a minute/);
});

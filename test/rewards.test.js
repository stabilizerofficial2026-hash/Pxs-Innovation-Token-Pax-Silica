// Two-project rules: identity from Project A, rewards only in Project B, server-only keys,
// server-decided amounts, idempotent claims, and no partial state when Project B is down.
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const { createSupabaseApi } = require('../supabase-api');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const A_SECRET = 'sb_secret_A_FIXTURE';
const B_SECRET = 'sb_secret_B_FIXTURE';
const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const USER = { id: 'u1', email: 'alice@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };

// Project A (identity) and Project B (rewards) are separate fakes. Each can be taken down.
function fake(opts = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    const auth = (o.headers && o.headers.Authorization) || '';
    const apikey = (o.headers && o.headers.apikey) || '';
    const body = o.body ? JSON.parse(o.body) : undefined;
    calls.push({ url, auth, apikey, body, method: o.method || 'GET' });
    if (url.startsWith('https://b.supabase.co')) {
      if (opts.bDown) throw new TypeError('fetch failed');
      if (opts.bRefuse) return reply(400, { code: 'P0001', message: opts.bRefuse });
      if (url.includes('/rpc/rewards_claim_mining')) return reply(200, { amount: 4.5 });
      if (url.includes('/rpc/rewards_claim_daily')) return reply(200, { amount: 10 });
      if (url.includes('/rpc/rewards_start_mining')) return reply(200, { id: 's1' });
      if (url.includes('/rest/v1/mining_sessions')) return reply(200, opts.activeSession ? [{ id: 's1', started_at: '2026-12-13T00:00:00Z', ends_at: '2026-12-14T00:00:00Z' }] : []);
      if (url.includes('/rest/v1/wallets')) return reply(200, [{ available_balance: 10, pending_balance: 0 }]);
      if (url.includes('/rest/v1/')) return reply(200, []);
      return reply(200, {});
    }
    // Project A: identity only
    if (url.includes('/auth/v1/user')) return auth === 'Bearer tok-user' ? reply(200, USER) : reply(401, { msg: 'invalid JWT' });
    if (url.includes('/rest/v1/profiles')) return reply(200, [{ id: 'u1', username: 'alice', referral_code: 'REFA' }]);
    if (url.includes('/rest/v1/')) return reply(200, []);
    return reply(200, {});
  };
  return calls;
}

const api = () => createSupabaseApi({ url: 'https://a.supabase.co', publishableKey: 'pub', secretKey: A_SECRET,
  appUrl: 'https://app.test', rewards: { url: 'https://b.supabase.co', secretKey: B_SECRET } });

function call(h, method, path, { body = {}, token = 'tok-user' } = {}) {
  const req = { method, headers: {}, socket: { remoteAddress: '192.0.2.' + Math.floor(Math.random() * 200) } };
  const res = { status: 0, headers: {}, data: null,
    writeHead(s, hdrs) { this.status = s; this.headers = hdrs; },
    end(b) { this.data = JSON.parse(b); } };
  return h(req, res, new URL('https://app.test' + path), body, token).then(() => res);
}

const rpcCalls = (calls, name) => calls.filter(c => c.url.includes('/rest/v1/rpc/' + name));

test('mining is recorded in Project B, for the player id from the verified A token', async () => {
  const calls = fake();
  const res = await call(api(), 'POST', '/api/mine');
  assert.strictEqual(res.status, 200);
  const start = rpcCalls(calls, 'rewards_start_mining')[0];
  assert.ok(start, 'start is called on Project B');
  assert.strictEqual(start.body.p_player_id, 'u1', 'player id comes from the verified token');
});

test('the browser cannot choose the amount or the player', async () => {
  const calls = fake({ activeSession: true });
  const res = await call(api(), 'POST', '/api/mine', { body: { amount: 9999, collected: 9999, p_player_id: 'someone-else' } });
  assert.strictEqual(res.status, 200);
  const claim = rpcCalls(calls, 'rewards_claim_mining')[0];
  assert.ok(claim, 'claim is called');
  assert.strictEqual(claim.body.p_player_id, 'u1');
  assert.strictEqual(claim.body.amount, undefined);
  assert.strictEqual(res.data.collected, 4.5, 'the amount is the one the database computed');
});

test('a claim is keyed to its session, so a repeated claim cannot pay twice', async () => {
  const calls = fake({ activeSession: true });
  await call(api(), 'POST', '/api/mine');
  const claim = rpcCalls(calls, 'rewards_claim_mining')[0];
  assert.strictEqual(claim.body.p_idem, 'claim:s1');
  assert.strictEqual(claim.body.p_verified, true, 'referral eligibility comes from the verified email');
});

test('the daily reward is keyed to the UTC date and the player', async () => {
  const calls = fake();
  const res = await call(api(), 'POST', '/api/daily', { body: { amount: 500 } });
  assert.strictEqual(res.status, 200);
  const daily = rpcCalls(calls, 'rewards_claim_daily')[0];
  const day = new Date().toISOString().slice(0, 10);
  assert.strictEqual(daily.body.p_idem, `daily:u1:${day}`);
  assert.strictEqual(daily.body.amount, undefined);
});

test('the Project B secret key is only ever sent to Project B, and the A key only to A', async () => {
  const calls = fake({ activeSession: true });
  await call(api(), 'POST', '/api/mine');
  for (const c of calls) {
    if (c.url.startsWith('https://b.supabase.co')) assert.strictEqual(c.apikey, B_SECRET);
    if (c.url.startsWith('https://a.supabase.co')) assert.notStrictEqual(c.apikey, B_SECRET, 'B key must never reach A');
  }
});

test('modern Supabase secret keys are sent only in apikey, never as Bearer JWTs', async () => {
  const calls = fake({ activeSession: true });
  await call(api(), 'POST', '/api/mine');
  const privileged = calls.filter(c => c.apikey === A_SECRET || c.apikey === B_SECRET);
  assert.ok(privileged.length > 0, 'privileged server-key requests were made');
  for (const c of privileged) {
    assert.strictEqual(c.auth, '', 'sb_secret keys are not JWT bearer tokens');
  }
});

test('the dashboard reads balances from Project B, filtered to the verified player', async () => {
  const calls = fake();
  const res = await call(api(), 'GET', '/api/me');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.user.balance, 10);
  assert.strictEqual(res.data.user.rewardsAvailable, true);
  const wallet = calls.find(c => c.url.includes('/rest/v1/wallets'));
  assert.ok(wallet.url.includes('player_id=eq.u1'));
});

test('when Project B is down, nothing is credited and the user is told so', async () => {
  fake({ bDown: true });
  const res = await call(api(), 'POST', '/api/mine');
  assert.strictEqual(res.status, 503);
  assert.match(res.data.error, /Nothing was credited/);
});

test('when Project B is down, the dashboard still loads and says rewards are unavailable', async () => {
  fake({ bDown: true });
  const res = await call(api(), 'GET', '/api/me');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.user.rewardsAvailable, false);
  assert.strictEqual(res.data.user.balance, 0);
});

test('database refusals reach the user as written (e.g. the daily cooldown)', async () => {
  fake({ bRefuse: 'Next bonus in 5 hours' });
  const res = await call(api(), 'POST', '/api/daily');
  assert.strictEqual(res.status, 400);
  assert.strictEqual(res.data.error, 'Next bonus in 5 hours');
});

test('a suspended player is refused by the database', async () => {
  fake({ bRefuse: 'Account is suspended' });
  const res = await call(api(), 'POST', '/api/mine');
  assert.strictEqual(res.status, 400);
  assert.match(res.data.error, /suspended/);
});

test('the rewards project is not used when it is not configured', async () => {
  fake();
  const noRewards = createSupabaseApi({ url: 'https://a.supabase.co', publishableKey: 'pub', secretKey: A_SECRET, appUrl: 'https://app.test' });
  const res = await call(noRewards, 'POST', '/api/mine');
  assert.strictEqual(res.status, 503);
});

test('GET /api/wallet returns only recorded amounts, with a reference that is not a blockchain id', async () => {
  const calls = fake();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes('/rpc/rewards_wallet_summary')) {
      return reply(200, { available: 12.5, pending: 0, total_earned: 22.5,
        by_kind: { mining: 12.5, daily: 10 },
        recent: [{ id: '9f8e7d6c-1234-4abc-8def-0123456789ab', kind: 'daily', amount: 10, created_at: '2026-12-13T01:00:00Z' }] });
    }
    return origFetch(url, o);
  };
  const res = await call(api(), 'GET', '/api/wallet');
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.available, 12.5);
  assert.strictEqual(res.data.totalEarned, 22.5);
  assert.strictEqual(res.data.bySource.mining, 12.5);
  assert.strictEqual(res.data.bySource.referral, 0);
  assert.strictEqual(res.data.recent[0].type, 'Daily Reward');
  assert.match(res.data.recent[0].reference, /^PXS-[0-9A-F]{8}$/);
  assert.doesNotMatch(res.data.recent[0].reference, /^0x/i);
  assert.strictEqual(res.data.recent[0].status, 'Completed');
  assert.strictEqual(res.data.launchDate, '2027-03-27');
  assert.ok(calls.length >= 0);
});

test('the wallet summary is read with the rewards secret and the verified player id only', async () => {
  let seen;
  fake();   // install the fake first, then wrap it
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes('/rpc/rewards_wallet_summary')) { seen = { url, body: JSON.parse(o.body), key: o.headers.apikey }; return reply(200, { available: 0, pending: 0, total_earned: 0, by_kind: {}, recent: [] }); }
    return origFetch(url, o);
  };
  await call(api(), 'GET', '/api/wallet');
  assert.ok(seen.url.startsWith('https://b.supabase.co'));
  assert.strictEqual(seen.body.p_player_id, 'u1');
  assert.strictEqual(seen.key, B_SECRET);
});

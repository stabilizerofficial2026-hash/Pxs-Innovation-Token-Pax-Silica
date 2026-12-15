// Live-support API tests. Supabase is replaced by a fake fetch: no network, no real keys.
const { test, afterEach } = require('node:test');
const assert = require('node:assert');
const { createSupabaseApi } = require('../supabase-api');
const BOT = require('../support-bot');

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const reply = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const USER = { id: 'u1', email: 'alice@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };
const ADMIN = { id: 's1', email: 'boss@x.com', email_confirmed_at: '2026-01-01', user_metadata: {} };

// opts.messages: stored messages returned for the user's conversation
// opts.status: status returned by support_send_user_message
// opts.role: role returned for the caller's own admin role row (only for the admin token)
function fake(opts = {}) {
  const calls = [];
  globalThis.fetch = async (url, o = {}) => {
    const auth = (o.headers && o.headers.Authorization) || '';
    const method = o.method || 'GET';
    calls.push({ url, method, auth, body: o.body ? JSON.parse(o.body) : undefined });
    if (url.includes('/auth/v1/user')) {
      if (auth === 'Bearer tok-user') return reply(200, USER);
      if (auth === 'Bearer tok-admin') return reply(200, ADMIN);
      return reply(401, { msg: 'invalid JWT' });
    }
    if (url.includes('/rest/v1/rpc/support_send_user_message')) return reply(200, { conversation_id: 'c1', status: opts.status || 'bot' });
    if (url.includes('/rest/v1/rpc/support_request_human')) return reply(200, { conversation_id: 'c1', status: 'waiting' });
    if (url.includes('/rest/v1/rpc/support_admin_grant')) return reply(200, { user_id: 'u9', role: 'SUPPORT_AGENT' });
    if (url.includes('/rest/v1/rpc/')) return reply(200, { conversation_id: 'c1' });
    if (url.includes('/rest/v1/support_admin_roles')) {
      if (auth === 'Bearer tok-admin') return reply(200, [{ role: opts.role || 'SUPER_ADMIN' }]);
      return reply(200, []);   // RLS: an ordinary user sees no admin role
    }
    if (url.includes('/rest/v1/support_messages') && method === 'POST') return reply(201, [{}]);
    if (url.includes('/rest/v1/support_messages')) return reply(200, opts.messages || []);
    if (url.includes('/rest/v1/support_conversations')) {
      if (url.includes('id=eq.')) return reply(200, [{ id: 'c1', status: 'bot', profiles: { username: 'alice' } }]);
      return reply(200, [{ id: 'c1', user_id: 'u1', status: 'bot', priority: 'normal', profiles: { username: 'alice' } }]);
    }
    if (url.includes('/rest/v1/profiles')) return reply(200, [{ id: 'u1', username: 'alice', referral_code: 'REFA' }]);
    if (url.includes('/rest/v1/wallets')) return reply(200, [{ available_balance: 0, pending_balance: 0 }]);
    return reply(200, []);
  };
  return calls;
}

const handler = () => createSupabaseApi({ url: 'https://x.supabase.co', publishableKey: 'pub', secretKey: 'sec', appUrl: 'https://app.test' });

function call(h, method, path, { body = {}, token = '' } = {}) {
  const req = { method, headers: {}, socket: { remoteAddress: '198.51.100.' + Math.floor(Math.random() * 200) } };
  const res = { status: 0, headers: {}, data: null,
    writeHead(s, hdrs) { this.status = s; this.headers = hdrs; },
    end(b) { this.data = JSON.parse(b); } };
  return h(req, res, new URL('https://app.test' + path), body, token).then(() => res);
}

const botInserts = calls => calls.filter(c => c.url.includes('/rest/v1/support_messages') && c.method === 'POST').map(c => c.body);

test('a signed-in user reads their own support state (RLS, user token)', async () => {
  const calls = fake({ messages: [{ id: 'm1', sender: 'user', kind: 'text', body: 'hi', created_at: 'x' }] });
  const res = await call(handler(), 'GET', '/api/support/state', { token: 'tok-user' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.conversation.id, 'c1');
  assert.strictEqual(res.data.messages.length, 1);
  assert.ok(res.data.categories.length >= 4, 'suggested categories are returned');
  const read = calls.find(c => c.url.includes('/rest/v1/support_conversations'));
  assert.strictEqual(read.auth, 'Bearer tok-user', 'reads use the user token so RLS applies');
});

test('a known question gets an automated answer stored as a bot message', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'how does mining work' } });
  assert.strictEqual(res.status, 200);
  const sent = botInserts(calls);
  assert.strictEqual(sent.length, 1);
  assert.strictEqual(sent[0].sender, 'bot');
  assert.strictEqual(sent[0].kind, 'answer');
  assert.match(sent[0].body, /2 PXS per hour/);
  assert.match(sent[0].body, /not blockchain mining/);
});

test('an unknown question gets the exact handover wording with two options', async () => {
  const calls = fake();
  await call(handler(), 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'what is the meaning of life' } });
  const sent = botInserts(calls);
  assert.strictEqual(sent[0].kind, 'unknown');
  assert.strictEqual(sent[0].body, BOT.UNKNOWN_TEXT);
  assert.match(BOT.UNKNOWN_TEXT, /I'm sorry, I cannot confidently answer that question/);
  assert.deepStrictEqual(BOT.UNKNOWN_OPTIONS, ['Try another question', 'Talk to a human administrator']);
});

test('a human request creates a waiting ticket and sends no automated answer', async () => {
  const calls = fake();
  await call(handler(), 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'I want a live agent' } });
  assert.ok(calls.some(c => c.url.includes('/rpc/support_request_human')), 'handover RPC is called');
  assert.strictEqual(botInserts(calls).length, 0, 'the bot stays quiet once a human is requested');
});

test('after a waiting status the automated helper does not answer', async () => {
  const calls = fake({ status: 'waiting' });
  await call(handler(), 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'how does mining work' } });
  assert.strictEqual(botInserts(calls).length, 0);
});

test('after two unanswered questions the helper offers a human instead of repeating itself', async () => {
  const stuck = [
    { id: 'b1', sender: 'bot', kind: 'unknown', body: BOT.UNKNOWN_TEXT, created_at: '1' },
    { id: 'b2', sender: 'bot', kind: 'unknown', body: BOT.UNKNOWN_TEXT, created_at: '2' }
  ];
  const calls = fake({ messages: stuck });
  await call(handler(), 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'qwerty zxcv' } });
  const sent = botInserts(calls);
  assert.strictEqual(sent[0].kind, 'handover');
  assert.strictEqual(sent[0].body, BOT.HANDOVER_OFFER_TEXT);
});

test('messages are limited to 1000 characters and rejected before any database call', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'x'.repeat(1001) } });
  assert.strictEqual(res.status, 400);
  assert.strictEqual(calls.filter(c => c.url.includes('/rpc/support_send_user_message')).length, 0);
});

test('a user is limited to 20 support messages a minute', async () => {
  fake();
  const h = handler();
  let last;
  for (let i = 0; i < 21; i++) last = await call(h, 'POST', '/api/support/message', { token: 'tok-user', body: { text: 'hello' } });
  assert.strictEqual(last.status, 429);
});

test('ordinary users cannot reach the admin dashboard API', async () => {
  const calls = fake();
  const res = await call(handler(), 'GET', '/api/admin/support/conversations', { token: 'tok-user' });
  assert.strictEqual(res.status, 403);
  assert.strictEqual(calls.filter(c => c.url.includes('/rest/v1/support_conversations') && c.auth === 'Bearer tok-user' && !c.url.includes('user_id')).length, 0);
});

test('an administrator can list conversations, using their own token', async () => {
  const calls = fake();
  const res = await call(handler(), 'GET', '/api/admin/support/conversations', { token: 'tok-admin' });
  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.data.role, 'SUPER_ADMIN');
  assert.strictEqual(res.data.conversations.length, 1);
  const q = calls.find(c => c.url.includes('/rest/v1/support_conversations'));
  assert.strictEqual(q.auth, 'Bearer tok-admin');
});

test('an administrator reply goes through the role-checked function with the admin token', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/admin/support/conversations/11111111-2222-3333-4444-555555555555/reply', { token: 'tok-admin', body: { text: 'Hi, checking now.' } });
  assert.strictEqual(res.status, 200);
  const rpc = calls.find(c => c.url.includes('/rpc/support_admin_reply'));
  assert.ok(rpc, 'reply uses the database function');
  assert.strictEqual(rpc.auth, 'Bearer tok-admin');
  assert.strictEqual(rpc.body.p_body, 'Hi, checking now.');
});

test('a non-admin cannot reply even if the route is called directly', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/admin/support/conversations/11111111-2222-3333-4444-555555555555/reply', { token: 'tok-user', body: { text: 'fake admin' } });
  assert.strictEqual(res.status, 403);
  assert.strictEqual(calls.filter(c => c.url.includes('support_admin_reply')).length, 0);
});

test('a forged role in the request body is ignored', async () => {
  const calls = fake();
  const res = await call(handler(), 'POST', '/api/admin/support/grant', { token: 'tok-user', body: { email: 'me@x.com', role: 'SUPER_ADMIN', role_override: 'SUPER_ADMIN' } });
  assert.strictEqual(res.status, 403);
  assert.strictEqual(calls.filter(c => c.url.includes('support_admin_grant')).length, 0);
});

test('an invalid conversation id is rejected', async () => {
  fake();
  const res = await call(handler(), 'GET', '/api/admin/support/conversations/not-a-uuid', { token: 'tok-admin' });
  assert.strictEqual(res.status, 404);
});

test('priority and status values are passed to the database functions for validation', async () => {
  const calls = fake();
  await call(handler(), 'POST', '/api/admin/support/conversations/11111111-2222-3333-4444-555555555555/priority', { token: 'tok-admin', body: { priority: 'urgent' } });
  const rpc = calls.find(c => c.url.includes('support_admin_set_priority'));
  assert.strictEqual(rpc.body.p_priority, 'urgent');
});

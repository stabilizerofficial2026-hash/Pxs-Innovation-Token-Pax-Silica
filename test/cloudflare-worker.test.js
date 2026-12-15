// Runs the Cloudflare Worker against mocked Supabase and mocked Static Assets. No network, no Cloudflare account needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');

let worker;
const load = async () => { worker ||= await import('../cloudflare/src/worker.mjs'); return worker.default; };

// Stands in for Durable Object storage: one state object per key, exactly like the real class.
async function limiterNamespace() {
  const mod = await import('../cloudflare/src/worker.mjs');
  const { RateLimiter } = mod;
  const instances = new Map();
  return {
    idFromName: name => name,
    get: id => {
      if (!instances.has(id)) {
        const m = new Map();
        instances.set(id, new RateLimiter({ storage: { get: async k => m.get(k), put: async (k, v) => { m.set(k, v); }, deleteAll: async () => m.clear() } }));
      }
      const inst = instances.get(id);
      return { fetch: (url, init) => inst.fetch(new Request(url, init)) };
    }
  };
}

const assets = (routes = {}) => ({
  paths: [],
  fetch: async function (req) {
    const p = new URL(req.url).pathname;
    this.paths.push(p);
    if (routes[p]) return new Response(routes[p], { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    return new Response('missing', { status: 404 });
  }
});

const fullEnv = async (extra = {}) => ({
  ASSETS: assets({ '/index.html': '<!doctype html><title>PXS</title>', '/admin/support.html': '<!doctype html><title>Admin</title>' }),
  SUPABASE_A_URL: 'https://a.example.supabase.co',
  SUPABASE_A_PUBLISHABLE_KEY: 'pub',
  SUPABASE_A_SECRET_KEY: 'sec',
  SUPABASE_B_URL: 'https://b.example.supabase.co',
  SUPABASE_B_SECRET_KEY: 'sec-b',
  APP_URL: 'https://pxs.example',
  RATE_LIMITER: await limiterNamespace(),
  ...extra
});

// Every Supabase call fails the way a wrong password does, and no profile exists.
const withMockSupabase = async (fn) => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/rest/v1/profiles')) return new Response('[]', { headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ msg: 'Invalid login credentials', error_code: 'invalid_credentials' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  };
  try { return await fn(); } finally { globalThis.fetch = original; }
};

const loginFrom = (ip, username = 'alice') => new Request('https://pxs.example/api/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
  body: JSON.stringify({ username, password: 'wrong-password' })
});

test('static pages are served through the Worker with the security headers, and / maps to index.html', async () => {
  const w = await load();
  const env = await fullEnv();
  const res = await w.fetch(new Request('https://pxs.example/'), env);
  assert.equal(res.status, 200);
  assert.deepEqual(env.ASSETS.paths, ['/index.html']);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('strict-transport-security'), 'max-age=31536000');
  assert.equal(res.headers.get('cache-control'), 'no-cache');
});

test('/admin/support is mapped to the admin page', async () => {
  const w = await load();
  const env = await fullEnv();
  const res = await w.fetch(new Request('https://pxs.example/admin/support'), env);
  assert.equal(res.status, 200);
  assert.deepEqual(env.ASSETS.paths, ['/admin/support.html']);
});

test('an unknown static path returns the same JSON 404 as server.js', async () => {
  const w = await load();
  const res = await w.fetch(new Request('https://pxs.example/nope.txt'), await fullEnv());
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: 'Not found' });
});

test('the API answers 503 when Supabase is not configured, instead of failing to start', async () => {
  const w = await load();
  const res = await w.fetch(loginFrom('203.0.113.1'), { ASSETS: assets() });
  assert.equal(res.status, 503);
  assert.match((await res.json()).error, /not configured/);
});

test('a login body over the size limit is refused before any Supabase call', async () => {
  const w = await load();
  const big = new Request('https://pxs.example/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': String(20 * 1024), 'CF-Connecting-IP': '203.0.113.9' },
    body: 'x'.repeat(20 * 1024)
  });
  const res = await w.fetch(big, await fullEnv());
  assert.equal(res.status, 413);
});

test('repeated failed logins are throttled across requests: the 11th attempt is refused with 429', async () => {
  const w = await load();
  const env = await fullEnv();
  await withMockSupabase(async () => {
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await w.fetch(loginFrom('203.0.113.20'), env)).status);
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(401));
    assert.equal(statuses[10], 429);
  });
});

test('throttling is per client address: one IP locked out does not lock out another', async () => {
  const w = await load();
  const env = await fullEnv();
  await withMockSupabase(async () => {
    for (let i = 0; i < 10; i++) await w.fetch(loginFrom('198.51.100.5'), env);
    assert.equal((await w.fetch(loginFrom('198.51.100.5'), env)).status, 429);
    assert.equal((await w.fetch(loginFrom('198.51.100.6'), env)).status, 401);
  });
});

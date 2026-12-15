// PXS Coin on Cloudflare Workers. Same API and behaviour as server.js in Supabase mode.
// Static files are served from the ASSETS binding (../public). Everything under /api/ goes to supabase-api.js.
import supabaseApi from '../../supabase-api.js';
import { RateLimiter } from './rate-limiter.mjs';
import { readJsonBody, nodeRequest, collectNodeResponse } from './http.mjs';

const { createSupabaseApi } = supabaseApi;
export { RateLimiter };

// Same policy as server.js. HSTS is always on here because Cloudflare serves HTTPS only.
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data:; font-src 'self' https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  'Strict-Transport-Security': 'max-age=31536000'
};
const REQUIRED = ['SUPABASE_A_URL', 'SUPABASE_A_PUBLISHABLE_KEY', 'SUPABASE_A_SECRET_KEY', 'APP_URL'];

const json = (status, data) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json', ...SECURITY }
});

// Throttles are stored in Durable Objects, one per key. Keys are hashed before they become object names.
const sha256Hex = async text => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
};
const callLimiter = async (env, name, payload) => {
  const stub = env.RATE_LIMITER.get(env.RATE_LIMITER.idFromName(await sha256Hex(name)));
  const r = await stub.fetch('https://rate-limit.internal/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (!r.ok) throw new Error('rate limiter unavailable');
  return r.json();
};
const durableLimits = env => ({
  isLimited: async key => (await callLimiter(env, 'login:' + key, { op: 'isLimited' })).limited,
  recordFail: async key => { await callLimiter(env, 'login:' + key, { op: 'recordFail' }); },
  clearFails: async key => { await callLimiter(env, 'login:' + key, { op: 'clear' }); },
  hit: async (key, max, windowMs) => (await callLimiter(env, key, { op: 'hit', max, windowMs })).limited
});

// One API instance per env object. It holds no request state, so it is safe to reuse.
const apis = new WeakMap();
function apiFor(env) {
  if (apis.has(env)) return apis.get(env);
  const missing = REQUIRED.filter(k => !env[k]);
  let api = null;
  if (missing.length === 0) {
    api = createSupabaseApi({
      url: env.SUPABASE_A_URL,
      publishableKey: env.SUPABASE_A_PUBLISHABLE_KEY,
      secretKey: env.SUPABASE_A_SECRET_KEY,
      appUrl: String(env.APP_URL).replace(/\/$/, ''),
      rewards: env.SUPABASE_B_URL && env.SUPABASE_B_SECRET_KEY
        ? { url: env.SUPABASE_B_URL, secretKey: env.SUPABASE_B_SECRET_KEY } : null,
      limits: durableLimits(env)
    });
  } else {
    console.error('[config] missing: ' + missing.join(', '));
  }
  apis.set(env, api);
  return api;
}

async function handleApi(request, env, url) {
  const api = apiFor(env);
  if (!api) return json(503, { error: 'The service is not configured yet.' });
  let body = {};
  if (request.method === 'POST') {
    const parsed = await readJsonBody(request, url.pathname);
    if (parsed.tooLarge) return json(413, { error: 'Request too large' });
    body = parsed.body;
  }
  const token = (request.headers.get('authorization') || '').replace(/^Bearer /, '');
  // Cloudflare sets CF-Connecting-IP itself, so the client cannot spoof it. Do not use X-Forwarded-For here.
  const ip = request.headers.get('cf-connecting-ip') || '';
  return collectNodeResponse(res => api(nodeRequest(request, url, ip), res, url, body, token));
}

async function serveStatic(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Method not allowed' });
  let rel;
  try { rel = decodeURIComponent(url.pathname); }
  catch { return json(400, { error: 'Bad request' }); }
  if (rel === '/' ) rel = '/index.html';
  if (rel === '/admin/support' || rel === '/admin/support/') rel = '/admin/support.html';

  const assetUrl = new URL(url);
  assetUrl.pathname = rel;
  const asset = await env.ASSETS.fetch(new Request(assetUrl, request));
  if (asset.status === 404) return json(404, { error: 'Not found' });

  const headers = new Headers(asset.headers);
  for (const [k, v] of Object.entries(SECURITY)) headers.set(k, v);
  headers.set('Cache-Control', 'no-cache');
  return new Response(asset.body, { status: asset.status, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, url);
      return await serveStatic(request, env, url);
    } catch (e) {
      console.error('[worker] unexpected:', e && e.message);
      return json(500, { error: 'Server error' });
    }
  },

  // Cron trigger: remove support attachments whose grace period has ended (replaces the setInterval in server.js).
  async scheduled(_event, env, ctx) {
    const api = apiFor(env);
    if (!api) return;
    ctx.waitUntil(api.purgeDueAttachments()
      .then(r => { if (r.due) console.log(`[attachments] removed ${r.removed} of ${r.due} due files`); })
      .catch(e => console.error('[attachments] purge failed:', e.message)));
  }
};

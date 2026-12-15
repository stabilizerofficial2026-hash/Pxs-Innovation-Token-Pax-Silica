// Login throttling and client-IP helpers shared by the SQLite and Supabase API modes.
// Failures are counted per client IP + username, so one attacker cannot lock out an account from everywhere.
const MIN = 6e4;
const LOGIN_WINDOW = 15 * MIN;
const LOGIN_MAX_FAILS = 10;
const fails = new Map();

const isLimited = key => {
  const f = fails.get(key);
  return !!f && Date.now() - f.first < LOGIN_WINDOW && f.n >= LOGIN_MAX_FAILS;
};
const recordFail = key => {
  const f = fails.get(key);
  if (!f || Date.now() - f.first >= LOGIN_WINDOW) fails.set(key, { n: 1, first: Date.now() });
  else f.n++;
};
const clearFails = key => fails.delete(key);

const clientIp = req => {
  // Only when a proxy you control sets X-Forwarded-For (TRUST_PROXY=1).
  // Take the last entry: the one our own proxy appended. Earlier entries can be spoofed by the client.
  if (process.env.TRUST_PROXY === '1') {
    const xf = String(req.headers['x-forwarded-for'] || '');
    if (xf) return xf.split(',').pop().trim();
  }
  return req.socket.remoteAddress || '';
};
const loginKey = (req, name) => clientIp(req) + '|' + name;

// Cloudflare Workers do not keep timers between requests, so the cleanup loop runs only on Node.
const IS_WORKER = typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
if (!IS_WORKER) {
  setInterval(() => {
    const now = Date.now();
    for (const [k, f] of fails) if (now - f.first >= LOGIN_WINDOW) fails.delete(k);
  }, LOGIN_WINDOW).unref();
}

// Async limiter used by the Supabase API. This default is in-memory (per process).
// The Cloudflare build injects a Durable Object-backed limiter with the same shape.
// Each API instance gets its own sliding-window state, as the original in-memory counters did.
const createMemoryLimits = () => {
  const hitLog = new Map();
  return {
  isLimited: async key => isLimited(key),
  recordFail: async key => recordFail(key),
  clearFails: async key => clearFails(key),
  // Sliding window: true when `key` already has `max` hits inside the last `windowMs`.
  hit: async (key, max, windowMs) => {
    const now = Date.now();
    if (hitLog.size > 10000) {
      for (const [k, e] of hitLog) if (!e.ts.some(t => now - t < e.windowMs)) hitLog.delete(k);
    }
    const entry = hitLog.get(key) || { ts: [], windowMs };
    entry.windowMs = windowMs;
    entry.ts = entry.ts.filter(t => now - t < windowMs);
    hitLog.set(key, entry);
    if (entry.ts.length >= max) return true;
    entry.ts.push(now);
    return false;
  }
  };
};

module.exports = { isLimited, recordFail, clearFails, clientIp, loginKey, LOGIN_WINDOW, LOGIN_MAX_FAILS, createMemoryLimits };

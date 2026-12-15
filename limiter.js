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

setInterval(() => {
  const now = Date.now();
  for (const [k, f] of fails) if (now - f.first >= LOGIN_WINDOW) fails.delete(k);
}, LOGIN_WINDOW).unref();

module.exports = { isLimited, recordFail, clearFails, clientIp, loginKey, LOGIN_WINDOW, LOGIN_MAX_FAILS };

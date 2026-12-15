// Live smoke test against a real Supabase project.
// Usage:  node --env-file=.env scripts/smoke-supabase.js
// Needs a CONFIRMED test account (create it once in the app, confirm its email, then set):
//   SMOKE_USERNAME, SMOKE_PASSWORD
// It writes real mining and daily-reward rows to that account. Use a staging project only.
// Never prints keys or tokens.
const { spawn } = require('node:child_process');

// Both projects are required. Without the Project A variables the server would silently fall back to local SQLite and the test would check the wrong backend.
const need = ['SUPABASE_A_URL', 'SUPABASE_A_PUBLISHABLE_KEY', 'SUPABASE_A_SECRET_KEY', 'SUPABASE_B_URL', 'SUPABASE_B_SECRET_KEY', 'SMOKE_USERNAME', 'SMOKE_PASSWORD'];
const missing = need.filter(k => !process.env[k]);
if (missing.length) { console.error('Missing: ' + missing.join(', ')); process.exit(2); }

const PORT = process.env.SMOKE_PORT || '3999';
const BASE = `http://localhost:${PORT}`;
const results = [];
const step = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(BASE + '/')).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('server did not start');
}

(async () => {
  const server = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT, APP_URL: BASE, NODE_ENV: 'development' }, stdio: ['ignore', 'ignore', 'inherit']
  });
  const stop = () => server.kill();
  try {
    await waitForServer();
    const api = async (path, { method = 'GET', body, token, cookie } = {}) => {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (cookie) headers.Cookie = cookie;
      const r = await fetch(BASE + '/api' + path, { method, headers, body: body ? JSON.stringify(body) : (method === 'POST' ? '{}' : undefined) });
      const data = await r.json().catch(() => ({}));
      return { status: r.status, data, setCookie: r.headers.get('set-cookie') || '' };
    };

    // 1. Login
    const login = await api('/login', { method: 'POST', body: { username: process.env.SMOKE_USERNAME, password: process.env.SMOKE_PASSWORD } });
    step('login returns a session', login.status === 200 && !!login.data.token, `status ${login.status}`);
    step('refresh token is kept out of the response body', login.data.refresh_token === undefined);
    step('refresh token is set as HttpOnly cookie', /pxs_rt=.*HttpOnly/.test(login.setCookie) && /SameSite=Strict/.test(login.setCookie));
    // Without a real session, the checks below would pass for the wrong reason. Stop here.
    if (!login.data.token) throw new Error('login failed, so the remaining checks were skipped');
    const token = login.data.token;
    const cookie = (login.setCookie || '').split(';')[0];

    // 2. Profile and dashboard data (read through RLS as the user)
    const me = await api('/me', { token });
    step('dashboard reads the account', me.status === 200 && me.data.user?.username === process.env.SMOKE_USERNAME, `status ${me.status}`);
    step('account exposes a referral code and wallet fields', !!me.data.user?.referralCode && typeof me.data.user?.balance === 'number');

    // 3. Mining: start, then claim
    const start = await api('/mine', { method: 'POST', token });
    step('mining starts', start.status === 200 && !!start.data.user?.miningSince, `status ${start.status}${start.data.error ? ' — ' + start.data.error : ''}`);
    const claim = await api('/mine', { method: 'POST', token });
    step('mining claim stops the session', claim.status === 200 && claim.data.user?.miningSince === null && typeof claim.data.collected === 'number', `status ${claim.status}`);

    // 4. Daily reward (already claimed today is an expected, correct refusal)
    const daily = await api('/daily', { method: 'POST', token });
    const dailyOk = daily.status === 200 || (daily.status === 400 && /Next bonus in/.test(daily.data.error || ''));
    step('daily reward works or refuses correctly', dailyOk, daily.status === 200 ? 'claimed' : (daily.data.error || `status ${daily.status}`));

    // 5. Session renewal from the cookie
    const refreshed = await api('/refresh', { method: 'POST', cookie });
    step('session renews from the refresh cookie', refreshed.status === 200 && !!refreshed.data.token, `status ${refreshed.status}`);
    const renewedMe = refreshed.data.token ? await api('/me', { token: refreshed.data.token }) : { status: 0 };
    step('renewed token works', renewedMe.status === 200);

    // 6. Logout clears the cookie; a further refresh is refused
    const out = await api('/logout', { method: 'POST', token: refreshed.data.token || token, cookie });
    step('logout clears the cookie', out.status === 200 && /Max-Age=0/.test(out.setCookie));
    const after = await api('/refresh', { method: 'POST', cookie });
    step('refresh is refused after logout', after.status === 401);

    // 7. Unauthenticated access is refused
    const anon = await api('/mine', { method: 'POST' });
    step('mining refused without a session', anon.status === 401, `status ${anon.status}`);
  } catch (e) {
    step('smoke run completed', false, e.message);
  } finally {
    stop();
  }
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  process.exit(passed === results.length && results.length > 0 ? 0 : 1);
})();

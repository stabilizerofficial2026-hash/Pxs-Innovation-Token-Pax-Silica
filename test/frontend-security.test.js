'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('browser access token is held in memory, not localStorage', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /const S = \{ token: ''/);
  // The legacy 'pxs' token may be removed (see legacy-storage-fixes.test.js) but never read or written.
  assert.doesNotMatch(html, /localStorage\.(?:getItem|setItem)\(['"]pxs['"]\)/);
  assert.match(html, /await refreshSession\(\)/);
});

test('production HSTS is enabled from the deployed HTTPS APP_URL', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /APP_URL\.startsWith\(['"]https:\/\//);
  assert.match(server, /Strict-Transport-Security/);
});


test('wallet summary migration is server-only and uses a constrained search path', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'sql', 'rewards', '04_wallet_summary.sql'), 'utf8');
  assert.match(sql, /security definer/i);
  assert.match(sql, /set search_path = pg_catalog, public/i);
  assert.match(sql, /revoke all on function public\.rewards_wallet_summary\(uuid\) from public, anon, authenticated/i);
  assert.match(sql, /grant execute on function public\.rewards_wallet_summary\(uuid\) to service_role/i);
});

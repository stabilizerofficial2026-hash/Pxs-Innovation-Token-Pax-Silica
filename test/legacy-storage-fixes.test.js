// Focused checks for three PR #2 review findings:
// 1. legacy 'pxs' token removed on load and logout, other localStorage keys untouched
// 2. user_settings grants start from zero privileges (revoke before grant), and the migration is rerunnable
// 3. the SQL README documents 08_identity_storage.sql after 06_support.sql with its dependency
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf-8');
const html = read('public/index.html');
const sql = read('sql/identity/08_identity_storage.sql');
const readme = read('sql/00_README.md');

test('clearLegacyToken removes only the legacy pxs key', () => {
  const m = html.match(/function clearLegacyToken\(\) \{[\s\S]*?\n\}/);
  assert.ok(m, 'clearLegacyToken is defined in index.html');
  const removed = [];
  const store = { pxs: 'old-token', pxs_intro_v1: '1', other_setting: 'keep' };
  const ctx = { localStorage: {
    removeItem: k => { removed.push(k); delete store[k]; },
    getItem: k => store[k] ?? null } };
  vm.createContext(ctx);
  vm.runInContext(m[0] + '\nclearLegacyToken();', ctx);
  assert.deepStrictEqual(removed, ['pxs'], 'only the legacy key is removed');
  assert.strictEqual(store.pxs_intro_v1, '1', 'onboarding flag kept');
  assert.strictEqual(store.other_setting, 'keep', 'unrelated setting kept');
});

test('clearLegacyToken does not throw when storage is unavailable', () => {
  const m = html.match(/function clearLegacyToken\(\) \{[\s\S]*?\n\}/)[0];
  const ctx = { localStorage: { removeItem() { throw new Error('blocked'); } } };
  vm.createContext(ctx);
  assert.doesNotThrow(() => vm.runInContext(m + '\nclearLegacyToken();', ctx));
});

test('the cleanup runs on page load and on logout', () => {
  // A bare call at top level runs when the script loads.
  assert.match(html, /\nclearLegacyToken\(\);\n/, 'called on load');
  const logout = html.match(/async function logout\(\) \{[\s\S]*?\n\}/)[0];
  assert.match(logout, /clearLegacyToken\(\);/, 'called on logout');
  assert.match(logout, /S\.token = ''; S\.user = null;/, 'in-memory session cleared on logout');
});

test('no other localStorage key is removed by the app', () => {
  const removes = [...html.matchAll(/localStorage\.removeItem\(\s*'([^']+)'\s*\)/g)].map(m => m[1]);
  assert.deepStrictEqual(removes, ['pxs'], 'only the legacy pxs key is ever removed');
});

test('user_settings revokes everything from authenticated before granting only the needed rights', () => {
  const revoke = sql.indexOf('revoke all on public.user_settings from authenticated;');
  const grant = sql.indexOf('grant select, insert, update on public.user_settings to authenticated;');
  assert.ok(revoke > -1, 'explicit revoke from authenticated');
  assert.ok(grant > revoke, 'grant comes after the revoke');
  assert.ok(!/grant\s+(all|delete)[^;]*user_settings/i.test(sql), 'no broader grant or delete');
});

test('the migration is rerunnable: guarded DDL and every policy is dropped before it is created', () => {
  assert.match(sql, /create table if not exists public\.user_settings/);
  assert.match(sql, /create table if not exists public\.account_security_events/);
  assert.match(sql, /create index if not exists/);
  const names = [...sql.matchAll(/create policy "([^"]+)"/g)].map(m => m[1]);
  assert.ok(names.length >= 6, 'expected the policies to be present');
  for (const name of names) {
    const drop = sql.indexOf(`drop policy if exists "${name}"`);
    const create = sql.indexOf(`create policy "${name}"`);
    assert.ok(drop > -1 && drop < create, `policy "${name}" dropped before it is created`);
  }
});

test('the SQL README places 08_identity_storage.sql after 06_support.sql and states its dependency', () => {
  const i06 = readme.indexOf('`06_support.sql`');
  const i08 = readme.indexOf('`08_identity_storage.sql`');
  assert.ok(i06 > -1 && i08 > -1, 'both files documented');
  assert.ok(i08 > i06, '08_identity_storage listed after 06_support');
  const entry = readme.slice(i08, readme.indexOf('\n', i08));
  assert.match(entry, /Run after `06_support\.sql`/);
  assert.match(entry, /is_support_admin\(\)/);
  assert.match(entry, /support_role\(\)/);
});

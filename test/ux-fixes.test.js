// Regression tests for the UX fixes: transactions match Home, claim countdown, clearer mining label,
// floating button hidden on help, and the helper badge not clipping.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('the Transactions screen has a table that loadTransactions() fills from the server', () => {
  assert.match(html, /transactions: \(\) => `[\s\S]*?id="txBody"[\s\S]*?id="txEmpty"/);
  assert.match(html, /async function loadTransactions\(\) \{/);
  assert.match(html, /const w = await api\('\/wallet'\);/);
  assert.match(html, /if \(tab === 'transactions'\) loadTransactions\(\);/);
  assert.doesNotMatch(html, /No transactions yet/, 'no hard-coded empty message');
});

test('the transactions loader only calls helpers that exist at page level', () => {
  const loader = html.match(/async function loadTransactions\(\) \{[\s\S]*?\n\}\n/)[0];
  assert.doesNotMatch(loader, /\bf\(/, 'loader must not call the local f helper from loadHome');
  assert.match(loader, /fmt3\(t\.amount\)/);
  assert.match(html, /const fmt3 = |function fmt3\(/);
});

test('the daily button shows the countdown until the claim is ready', () => {
  assert.match(html, /btn\.textContent = ready \? 'Claim Now' : 'Claim in ' \+ hms\(\(nextDailyMs - now\) \/ 1000\);/);
});

test('the mining label no longer reads like the wallet total', () => {
  assert.match(html, /Mining total <b id="mTotal">/);
  assert.doesNotMatch(html, /Total mined <b id="mTotal">/);
});

test('the floating button is hidden on the help screen and is smaller on phones', () => {
  assert.match(html, /document\.body\.classList\.toggle\('help-tab', tab === 'help'\);/);
  assert.match(html, /body\.help-tab \.fab-human\{display:none\}/);
  assert.match(html, /@media \(max-width:1099px\)\{\.fab-human\{padding:8px 14px;font-size:11px\}\}/);
});

test('the helper badge does not wrap or clip its text', () => {
  assert.match(html, /#page \.head \.sim\{white-space:nowrap\}/);
});

test('the mining screens show only the uncredited session amount, never the balance plus the estimate', () => {
  assert.match(html, /const pending = \(\) => hours\(S\.user\) \* S\.config\.rate;/);
  assert.match(html, /set\('live', el => \{ el\.textContent = fmt3\(pending\(\)\); \}\);/);
  assert.doesNotMatch(html, /id="live">\$\{fmt3\(total\(\)\)\}/, 'session box must not show balance plus estimate');
  assert.doesNotMatch(html, /\$\{on \? fmt3\(total\(\)\) : '0\.000'\}/, 'stats card must not show balance plus estimate');
  assert.match(html, /Pending this session/);
  assert.match(html, /Not credited yet\. Stop & collect to add it to your balance\./);
  assert.doesNotMatch(html, /Collected this session/);
});

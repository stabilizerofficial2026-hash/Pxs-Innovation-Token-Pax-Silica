// Regression checks for the Help & Support layout: the chat card fills its column and keeps its badge and buttons inside.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('the chat card fills its column and keeps its badge, buttons and chat inside', () => {
  assert.match(html, /\.page-narrow>\*\{min-width:0;width:100%;max-width:100%;justify-self:stretch\}/);
  assert.match(html, /\.support-card\{width:100%;box-sizing:border-box;justify-self:stretch;overflow:hidden;background:var\(--surface-1\)\}/);
  assert.match(html, /\.support-card \.row\{flex-wrap:wrap;row-gap:10px;width:100%\}/);
  assert.match(html, /\.support-card \.human-btn\{width:100%;max-width:100%;box-sizing:border-box\}/);
});

// Regression tests for the layout and video fixes seen in the phone and desktop recordings.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

test('the looping hero video has been removed from Home', () => {
  assert.doesNotMatch(html, /id="vslot"/);
  assert.doesNotMatch(html, /assets\/hero-loop\.mp4/);
});

test('the hero video is layered behind the balance, with an overlay for legibility', () => {
  assert.match(html, /\.w-hero\{position:relative;overflow:hidden;isolation:isolate\}/);
  assert.match(html, /\.w-hero>\.w-hero-main,\.w-hero>\.w-hero-side,\.w-hero>\.w-disclaimer\{position:relative;z-index:1\}/);
  assert.match(html, /\.w-hero \.vslot::after\{/);
});

test('reduced-motion users do not get the autoplaying video', () => {
  assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{\.w-hero \.vslot video\{display:none\}\}/);
  assert.match(html, /if \(!matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\) video\.play\(\)/);
});

test('the disclaimer stays above the hero video', () => {
  assert.match(html, /\.w-hero>\.w-hero-main,\.w-hero>\.w-hero-side,\.w-hero>\.w-disclaimer\{position:relative;z-index:1\}/);
});

test('phones wrap long table text instead of scrolling the spec table sideways', () => {
  assert.match(html, /@media \(max-width:640px\)\{\.wp-table\{min-width:0\}/);
  assert.match(html, /word-break:break-word/);
});

test('the hero video file is no longer shipped', () => {
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'hero-loop.mp4')));
});

test('the design layer keeps keyboard focus visible and turns off motion for reduced-motion users', () => {
  assert.match(html, /#page button:focus-visible,#page a:focus-visible,#page input:focus-visible\{/);
  assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{\s*#page \.card,#page \.btn-green,#page \.btn-blue,#page button\{transition:none!important\}/);
});

test('the primary action is gold, and the wallet and profile changes are in place', () => {
  assert.match(html, /\.btn-green,#page \.btn-green\{background:linear-gradient\(180deg,#f3d27a,#c9a23a\)/);
  assert.match(html, /<span class="soon-badge">Available Soon<\/span>/);
  assert.match(html, /profile: \(\) => VIEWS\.home\(\)/);
  assert.match(html, /<title>PXS Innovation Token<\/title>/);
});

test('the floating help button is hidden on wide screens, where the sidebar has Help & Support', () => {
  assert.match(html, /@media \(min-width:1100px\)\{\.fab-human\{display:none\}\}/);
});

test('the logos are placed in the header, sign-in, intro and Mining Node, and the cube blinks only while mining', () => {
  assert.match(html, /<img class="brand-logo" src="assets\/pxs-wordmark\.webp"/);
  assert.match(html, /<img class="auth-logo" src="assets\/pxs-wordmark\.webp"/);
  assert.match(html, /<img class="node-cube" src="assets\/pxs-node-cube\.webp"/);
  assert.match(html, /<div class="node-ring\$\{on \? ' live' : ''\}">/);
  assert.match(html, /\.node-ring\.live \.node-cube\{animation:cubeBlink/);
  assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{\.node-ring\.live \.node-cube\{animation:none\}\}/);
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'pxs-wordmark.webp')));
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', 'assets', 'pxs-node-cube.webp')));
});

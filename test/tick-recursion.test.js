// Regression test: tick() and show() used to call each other forever ("Maximum call stack size exceeded").
// The test extracts the real tick() from public/index.html and runs it with stubs.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const fn = html.match(/function tick\(\) \{[\s\S]*?\n\}\n/);

test('tick() re-renders at most once per change in the daily-bonus state', () => {
  assert.ok(fn, 'tick() found');
  let showCalls = 0;
  const ctx = {
    S: { user: { miningSince: null }, tab: 'home', lastReady: undefined, config: { maxHours: 24 } },
    $: () => null,
    fmt3: x => String(x), total: () => 0, hours: () => 0, pctMined: () => 0,
    timeLeftSec: () => 0, hms: () => '', countdownText: () => '',
    dailyState: () => ({ ready: false }),
    show: function () { showCalls++; ctx.tick(); },   // mirrors the real show(), which calls tick()
    Math, document: {}
  };
  vm.createContext(ctx);
  vm.runInContext(fn[0] + '\nthis.tick = tick;', ctx);
  assert.doesNotThrow(() => ctx.tick());
  assert.strictEqual(showCalls, 1, 'show() runs once for the first state change');
  ctx.tick(); ctx.tick();
  assert.strictEqual(showCalls, 1, 'no further re-renders while the state is unchanged');
});

test('tick() re-renders again when the daily bonus becomes ready', () => {
  let showCalls = 0;
  let ready = false;
  const ctx = {
    S: { user: { miningSince: null }, tab: 'rewards', lastReady: undefined, config: { maxHours: 24 } },
    $: () => null, fmt3: x => String(x), total: () => 0, hours: () => 0, pctMined: () => 0,
    timeLeftSec: () => 0, hms: () => '', countdownText: () => '',
    dailyState: () => ({ ready }),
    show: function () { showCalls++; ctx.tick(); },
    Math, document: {}
  };
  vm.createContext(ctx);
  vm.runInContext(fn[0] + '\nthis.tick = tick;', ctx);
  ctx.tick();
  ready = true;
  ctx.tick();
  assert.strictEqual(showCalls, 2, 'one re-render for each change');
});

test('tick() does nothing on tabs that do not show the daily bonus', () => {
  let showCalls = 0;
  const ctx = {
    S: { user: { miningSince: null }, tab: 'wallet', lastReady: undefined, config: { maxHours: 24 } },
    $: () => null, fmt3: x => String(x), total: () => 0, hours: () => 0, pctMined: () => 0,
    timeLeftSec: () => 0, hms: () => '', countdownText: () => '',
    dailyState: () => ({ ready: true }),
    show: () => { showCalls++; },
    Math, document: {}
  };
  vm.createContext(ctx);
  vm.runInContext(fn[0] + '\nthis.tick = tick;', ctx);
  ctx.tick();
  assert.strictEqual(showCalls, 0);
});

// The same check as on main: a changed daily-ready state is recorded before the re-render.
test('tick records a changed daily-ready state before re-rendering', () => {
  const assertStrict = require('node:assert/strict');
  const vmStrict = require('node:vm');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const tickSource = html.match(/function tick\(\) \{[\s\S]*?\n\}/)?.[0];
  assertStrict.ok(tickSource, 'tick function is present');
  const state = { user: {}, tab: 'home', lastReady: null };
  let dailyReady = true;
  let renders = 0;
  const context = {
    S: state,
    document: { getElementById: () => null },
    $: () => null,
    fmt3: x => String(x), total: () => 0, hours: () => 0, pctMined: () => 0,
    timeLeftSec: () => 0, hms: () => '', countdownText: () => '',
    dailyState: () => ({ ready: dailyReady }),
    show: () => { renders += 1; context.tick(); },
  };
  context.tick = vmStrict.runInNewContext(`(${tickSource})`, context);
  context.tick();
  assertStrict.equal(state.lastReady, true);
  assertStrict.equal(renders, 1);
  context.tick();
  assertStrict.equal(renders, 1, 'unchanged state does not re-render');
  dailyReady = false;
  context.tick();
  assertStrict.equal(state.lastReady, false);
  assertStrict.equal(renders, 2, 'a state change re-renders once');
  state.tab = 'wallet';
  dailyReady = true;
  context.tick();
  assertStrict.equal(renders, 2, 'tabs without daily rewards do not re-render');
});

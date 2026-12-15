// Free rule-based helper: matching, human triggers, and the exact handover wording.
const { test } = require('node:test');
const assert = require('node:assert');
const BOT = require('../support-bot');

const INTENT_CASES = [
  ['How do I register?', 'register'], ['cant log in', 'login'], ['I forgot my password', 'password_reset'],
  ['verify my email please', 'email_verification'], ['how does mining work', 'mining'],
  ['what does the countdown mean', 'mining_countdown'], ['how do i claim my daily reward', 'claim_rewards'],
  ['my reward is missing', 'missing_rewards'], ['wallet balance', 'wallet'], ['what are PXS points', 'pxs_points'],
  ['what is the ERC-20 token', 'erc20'], ['what is sepolia', 'sepolia'], ['how do referrals work', 'referrals'],
  ['change my settings', 'settings'], ['the app is not working', 'technical'], ['how do i reopen my ticket', 'tickets'],
];

test('each covered topic is recognised', () => {
  for (const [q, id] of INTENT_CASES) assert.strictEqual(BOT.answer(q).intent, id, q);
});

test('human requests always win, in any wording', () => {
  for (const q of ['talk to a human', 'I want a live agent', 'real person please', 'support agent', 'ADMIN?', 'talk to support', 'human']) {
    assert.strictEqual(BOT.answer(q).kind, 'human', q);
  }
});

test('an unrecognised question gets the exact handover wording and both options', () => {
  const r = BOT.answer('what is the meaning of life');
  assert.strictEqual(r.kind, 'unknown');
  assert.strictEqual(r.text, "I'm sorry, I cannot confidently answer that question. Would you like to speak with a human PXS support administrator?");
  assert.deepStrictEqual(r.options, ['Try another question', 'Talk to a human administrator']);
});

test('empty input, greetings and thanks are handled without a knowledge-base answer', () => {
  assert.strictEqual(BOT.answer('   ').kind, 'empty');
  assert.strictEqual(BOT.answer('Hi').kind, 'greeting');
  assert.strictEqual(BOT.answer('thank you').kind, 'thanks');
});

test('matching ignores case, accents and punctuation', () => {
  assert.strictEqual(BOT.answer('HOW  DOES mining work??!!').intent, 'mining');
  assert.strictEqual(BOT.answer('Réfêrral codé!').intent, 'referrals');
});

test('the helper never claims to be generative AI', () => {
  assert.match(BOT.GREETING_TEXT, /not a generative AI/);
  for (const i of BOT.INTENTS) assert.doesNotMatch(i.answer, /\bAI\b|artificial intelligence|language model/i, i.id);
});

test('suggested questions are grouped into clickable categories', () => {
  assert.ok(BOT.CATEGORIES.length >= 4);
  for (const c of BOT.CATEGORIES) assert.ok(c.questions.length > 0, c.name);
});

test('answers stay within the known facts (no promises of payouts or withdrawals)', () => {
  const all = BOT.INTENTS.map(i => i.answer).join(' ');
  assert.match(all, /2 PXS per hour/);
  assert.match(all, /10 PXS/);
  assert.match(all, /25 PXS/);
  assert.match(all, /not available|cannot be withdrawn|no cash value/);
});

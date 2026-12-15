// PXS automated helper: a free, rule-based matcher over a fixed knowledge base.
// It is NOT a generative AI model and calls no paid service. It answers only the topics below.
// Anything it cannot match is handed to a human administrator.

const CONTACT_LINE = 'TALK TO A HUMAN';
const UNKNOWN_TEXT = "I'm sorry, I cannot confidently answer that question. Would you like to speak with a human PXS support administrator?";
const UNKNOWN_OPTIONS = ['Try another question', 'Talk to a human administrator'];
const HANDOVER_OFFER_TEXT = "I still can't match that to an answer. The fastest way forward is a human PXS support administrator. Tap TALK TO A HUMAN below.";
const GREETING_TEXT = "Hi! I'm the PXS automated helper. I'm a rule-based assistant, not a generative AI, and I answer the common questions listed below. You can tap TALK TO A HUMAN at any time.";

// Normalise text so matching ignores case, accents, punctuation and extra spaces.
const normalise = s => String(s || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

// Phrases that always mean "I want a person", whatever else the message says.
const HUMAN_PHRASES = [
  'human', 'live agent', 'real person', 'real human', 'admin', 'administrator', 'support agent',
  'talk to support', 'talk to a human', 'speak to a human', 'speak to someone', 'talk to someone',
  'real support', 'agent', 'person', 'operator'
];

const INTENTS = [
  { id: 'register', category: 'Account', label: 'How do I register?',
    keywords: ['register', 'registration', 'sign up', 'signup', 'create account', 'new account', 'join'],
    answer: 'Tap Register on the first screen. Choose a username (3 to 20 letters, numbers or _), enter your email and a password of at least 8 characters, then tap Create Account. Confirm your email from the message we send, then log in.' },
  { id: 'login', category: 'Account', label: 'I cannot log in',
    keywords: ['login', 'log in', 'sign in', 'signin', 'cannot login', 'cant login', 'cannot log in', 'cant log in', 'wrong password', 'access my account'],
    answer: 'Tap Log In and enter your username and password, exactly as you registered them. After several wrong attempts the username is locked for about 15 minutes. If it still fails after that, tap TALK TO A HUMAN.' },
  { id: 'password_reset', category: 'Account', label: 'Reset my password',
    keywords: ['forgot password', 'reset password', 'password reset', 'lost password', 'forgot my password', 'change password', 'new password'],
    answer: 'On the Log In screen tap Forgot password and enter your email. Open the reset link in that email and choose a new password. If no email arrives within a few minutes, check your spam folder, then tap TALK TO A HUMAN.' },
  { id: 'email_verification', category: 'Account', label: 'Verify my email',
    keywords: ['verify', 'verification', 'verify email', 'confirm email', 'confirmation', 'not verified', 'unverified', 'resend email', 'email not confirmed'],
    answer: 'Open the confirmation email and tap its link. If you cannot find it, check spam, then tap Resend email on the banner at the top of the app. Referral rewards need a verified email.' },
  { id: 'mining', category: 'Rewards', label: 'How does mining work?',
    keywords: ['mine', 'mining', 'start mining', 'how mining works', 'how does mining work', 'mining rate', 'mining reward'],
    answer: 'Mining is a simulation inside the PXS app, not blockchain mining. It earns 2 PXS per hour. Start it on the Mining screen. A session collects at most 24 hours, which is 48 PXS, and you collect the reward by tapping Stop & Collect.' },
  { id: 'mining_countdown', category: 'Rewards', label: 'What does the mining countdown mean?',
    keywords: ['countdown', 'time remaining', 'timer', 'how long', 'time left', 'remaining', 'session time'],
    answer: 'The Time remaining card shows how long is left before a mining session reaches its 24-hour cap. After the cap the session stops earning, so tap Stop & Collect to take the reward.' },
  { id: 'claim_rewards', category: 'Rewards', label: 'How do I claim rewards?',
    keywords: ['claim', 'collect', 'claim reward', 'claim rewards', 'daily reward', 'daily bonus', 'claim daily', 'collect reward'],
    answer: 'Mining: open the Mining screen and tap Stop & Collect. Daily reward: open the Rewards screen and tap Claim Reward. The daily reward is 10 PXS and can be claimed once every 24 hours.' },
  { id: 'missing_rewards', category: 'Rewards', label: 'My reward is missing',
    keywords: ['missing', 'not received', 'did not get', 'didnt get', 'not credited', 'where is my reward', 'reward missing', 'no reward', 'lost reward', 'wrong balance'],
    answer: 'Rewards are credited by the server when you claim them. Check the Wallet screen first. If a claim went through and the balance is still wrong, tap TALK TO A HUMAN and tell us the time you claimed.' },
  { id: 'wallet', category: 'Wallet & token', label: 'What is my wallet?',
    keywords: ['wallet', 'balance', 'withdraw', 'withdrawal', 'cash out', 'send pxs', 'transfer'],
    answer: 'The Wallet screen shows your PXS reward balance inside the app. It is not a blockchain token and cannot be withdrawn yet. Withdrawals are not available.' },
  { id: 'pxs_points', category: 'Wallet & token', label: 'What are PXS points?',
    keywords: ['points', 'pxs points', 'reward points', 'what is pxs', 'pxs balance', 'what are pxs'],
    answer: 'PXS in the app are pre-launch reward points. They are not automatically ERC-20 tokens, and they have no cash value.' },
  { id: 'erc20', category: 'Wallet & token', label: 'What is the ERC-20 token?',
    keywords: ['erc20', 'erc 20', 'token', 'smart contract', 'contract', 'pxs token', 'ethereum token', 'token address'],
    answer: 'The PXS Token has not been issued to app users. A PXS test token exists on the Sepolia test network for development only. Test tokens have no value and cannot be bought or sold.' },
  { id: 'sepolia', category: 'Wallet & token', label: 'What is Sepolia?',
    keywords: ['sepolia', 'testnet', 'test network', 'metamask', 'connect wallet', 'wallet connect'],
    answer: 'Sepolia is an Ethereum test network. Coins and tokens on it are for testing only and have no real value. The app does not connect an external wallet yet.' },
  { id: 'referrals', category: 'Rewards', label: 'How do referrals work?',
    keywords: ['referral', 'referrals', 'refer', 'invite', 'friend', 'friends', 'referral link', 'referral code', 'referral reward', 'referral program', 'invite friends'],
    answer: 'Share your referral link from the Referrals screen. You earn 25 PXS when a friend verifies their email and mines at least 2 PXS. Until then the referral shows as pending.' },
  { id: 'settings', category: 'Help', label: 'Account settings',
    keywords: ['settings', 'profile', 'username', 'change email', 'delete account', 'flag', 'avatar', 'two factor', '2fa'],
    answer: 'Settings and Profile are in the side menu. You can choose a profile flag on the Profile screen. Changing your password and two-factor sign-in are not available yet. To change your email or delete your account, tap TALK TO A HUMAN.' },
  { id: 'technical', category: 'Help', label: 'The app is not working',
    keywords: ['not working', 'bug', 'error', 'crash', 'blank', 'slow', 'loading', 'broken', 'problem', 'issue', 'install', 'stuck'],
    answer: 'Try refreshing the page, check your internet connection, and make sure your browser is up to date. If the problem continues, tap TALK TO A HUMAN and tell us your phone model and browser.' },
  { id: 'tickets', category: 'Help', label: 'Support tickets',
    keywords: ['ticket', 'complaint', 'complain', 'status of my ticket', 'reopen', 'resolve', 'my request'],
    answer: 'Your conversation is your support ticket. Once you ask for a human, it appears in the support queue as Waiting, Assigned or Resolved. Your history is kept, and you can reply in the same conversation.' },
];

const GREETINGS = ['hi', 'hello', 'hey', 'good morning', 'good afternoon', 'good evening'];
const THANKS = ['thanks', 'thank you', 'thx', 'ty'];

// Suggested questions, grouped for the clickable category buttons.
const CATEGORIES = [...new Set(INTENTS.map(i => i.category))].map(name => ({
  name,
  questions: INTENTS.filter(i => i.category === name).map(i => i.label)
}));

const containsPhrase = (text, phrase) => {
  const p = normalise(phrase);
  return !!p && (` ${text} `).includes(` ${p} `);
};

// Returns { kind, text, intent?, options? }
//   kind: 'empty' | 'greeting' | 'thanks' | 'human' | 'answer' | 'unknown'
function answer(input) {
  const text = normalise(input);
  if (!text) return { kind: 'empty', text: 'Please type a question first.' };
  if (GREETINGS.includes(text)) return { kind: 'greeting', text: GREETING_TEXT };
  if (THANKS.includes(text)) return { kind: 'thanks', text: "You're welcome. Is there anything else I can help with?" };
  if (HUMAN_PHRASES.some(p => containsPhrase(text, p))) {
    return { kind: 'human', text: 'Connecting you to a human PXS support administrator now.' };
  }
  let best = null, bestScore = 0;
  for (const intent of INTENTS) {
    const score = intent.keywords.reduce((n, k) => n + (containsPhrase(text, k) ? 1 : 0), 0);
    if (score > bestScore) { best = intent; bestScore = score; }
  }
  if (best) return { kind: 'answer', text: best.answer, intent: best.id };
  return { kind: 'unknown', text: UNKNOWN_TEXT, options: UNKNOWN_OPTIONS };
}

module.exports = {
  answer, normalise, CATEGORIES, CONTACT_LINE, UNKNOWN_TEXT, UNKNOWN_OPTIONS,
  HANDOVER_OFFER_TEXT, GREETING_TEXT, INTENTS
};

// Single source of reward settings. Both backend modes read from here.
// Keep these in sync with the reward_config row in sql/rewards/01_rewards_schema.sql.
module.exports = Object.freeze({
  rate: 2,              // PXS per hour of mining
  maxHours: 24,         // a mining session collects at most this many hours
  dailyBonus: 10,       // PXS per daily reward claim
  referralBonus: 25,    // PXS per verified referral
  referralMinPxs: 2,    // referee must mine at least this much before the referrer is paid
  launchDate: '2027-03-27'
});

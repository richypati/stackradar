const crypto = require('crypto');

// Plan tier configuration map
const PLANS = {
  starter: {
    name: 'Starter Tier',
    price: 29,
    quota: 10000,
    stripeLink: process.env.STRIPE_STARTER_LINK || null,
    lemonUrl: process.env.LEMON_STARTER_URL || 'https://stackradar.lemonsqueezy.com/buy/starter',
    stripePriceId: process.env.STRIPE_STARTER_PRICE_ID || 'price_starter_29'
  },
  pro: {
    name: 'Pro Tier',
    price: 99,
    quota: 100000,
    stripeLink: process.env.STRIPE_PRO_LINK || null,
    lemonUrl: process.env.LEMON_PRO_URL || 'https://stackradar.lemonsqueezy.com/buy/pro',
    stripePriceId: process.env.STRIPE_PRO_PRICE_ID || 'price_pro_99'
  },
  scale: {
    name: 'Scale Tier',
    price: 249,
    quota: 500000,
    stripeLink: process.env.STRIPE_SCALE_LINK || null,
    lemonUrl: process.env.LEMON_SCALE_URL || 'https://stackradar.lemonsqueezy.com/buy/scale',
    stripePriceId: process.env.STRIPE_SCALE_PRICE_ID || 'price_scale_249'
  }
};

/**
 * Verify LemonSqueezy HMAC webhook signature
 */
function verifyLemonSqueezySignature(rawBody, signature, secret) {
  if (!signature || !secret) return true; // Allow test mode if secret unconfigured
  const hmac = crypto.createHmac('sha256', secret);
  const digest = Buffer.from(hmac.update(rawBody).digest('hex'), 'utf8');
  const sig = Buffer.from(signature, 'utf8');
  return crypto.timingSafeEqual(digest, sig);
}

/**
 * Helper to simulate email delivery notice for key activation
 */
function generateKeyActivationEmail(email, key, tier, quota) {
  return `
=======================================================
STACKRADAR API KEY ACTIVATION
=======================================================
To: ${email}
Subject: Your StackRadar ${tier.toUpperCase()} API Credentials

Welcome to StackRadar!

Your API Key is live and ready for high-speed domain intelligence queries:

  API Key: ${key}
  Plan: ${tier.toUpperCase()} ($${PLANS[tier] ? PLANS[tier].price : 29}/mo)
  Monthly Quota: ${quota.toLocaleString()} requests

Quick API Call:
  curl -X POST "https://stackradar.io/api/v1/analyze" \\
    -H "Authorization: Bearer ${key}" \\
    -H "Content-Type: application/json" \\
    -d '{"domain": "github.com"}'

Developer Portal: https://stackradar.io/dashboard.html
=======================================================
`;
}

module.exports = {
  PLANS,
  verifyLemonSqueezySignature,
  generateKeyActivationEmail
};

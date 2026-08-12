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
  return constantTimeHexEqual(hmacSha256Hex(secret, rawBody), signature);
}

/**
 * HMAC-SHA256 over the given data, hex-encoded.
 */
function hmacSha256Hex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

/**
 * Constant-time hex string comparison (timingSafeEqual throws on length mismatch).
 */
function constantTimeHexEqual(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verify a Stripe or LemonSqueezy webhook signature against the raw body.
 * Stripe: `t=<ts>,v1=<hex>` where the HMAC-SHA256 is computed over
 * `${timestamp}.${rawBody}`. LemonSqueezy: raw hex HMAC-SHA256 of the body.
 * Fail closed: test mode (returns true) applies only when NO webhook secrets
 * are configured at all. If any secret is configured (explicitly or via the
 * process env), a missing header, a mismatching HMAC, or a request for a
 * provider whose secret is not configured is rejected.
 */
function verifyWebhookSignature(rawBody, provider, sigHeader, secret) {
  if (secret === undefined) {
    const stripeSecret = process.env.STRIPE_WEBHOOK_SECRET;
    const lsSecret = process.env.LS_WEBHOOK_SECRET;
    if (!stripeSecret && !lsSecret) return true; // test mode: no secrets configured
    const resolved = provider === 'stripe' ? stripeSecret : lsSecret;
    return verifySignatureForProvider(rawBody, provider, sigHeader, resolved);
  }
  return verifySignatureForProvider(rawBody, provider, sigHeader, secret);
}

/**
 * Fail-closed signature check against a resolved secret: a missing secret or
 * signature header (or a mismatching HMAC) is rejected.
 */
function verifySignatureForProvider(rawBody, provider, sigHeader, secret) {
  if (!secret || !sigHeader) return false;
  if (provider === 'stripe') {
    const match = /t=(\d+),v1=([a-f0-9]+)/.exec(sigHeader);
    if (!match) return false;
    return constantTimeHexEqual(hmacSha256Hex(secret, `${match[1]}.${rawBody}`), match[2]);
  }
  return verifyLemonSqueezySignature(rawBody, sigHeader, secret);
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

/**
 * Create dynamic Stripe Checkout Session via Stripe API
 */
function createStripeCheckoutSession(email, tier = 'starter', origin = 'https://hopeful-chandrasekhar.vercel.app') {
  return new Promise((resolve, reject) => {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    const plan = PLANS[tier] || PLANS.starter;

    if (!secretKey) {
      return reject(new Error('Stripe Secret Key is not configured in environment variables.'));
    }

    const https = require('https');
    const querystring = require('querystring');

    const postData = querystring.stringify({
      'mode': 'subscription',
      'customer_email': email,
      'success_url': `${origin}/dashboard.html?session_id={CHECKOUT_SESSION_ID}&email=${encodeURIComponent(email)}&tier=${tier}`,
      'cancel_url': `${origin}/#pricing`,
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': plan.price * 100,
      'line_items[0][price_data][recurring][interval]': 'month',
      'line_items[0][price_data][product_data][name]': `StackRadar ${plan.name}`,
      'line_items[0][price_data][product_data][description]': `${plan.quota.toLocaleString()} API calls / month with sub-50ms latency`,
      'line_items[0][quantity]': 1,
      'metadata[plan_tier]': tier,
      'metadata[customer_email]': email
    });

    const req = https.request('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(postData)
      }
    }, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(body);
          if (json.error) {
            return reject(new Error(json.error.message || 'Stripe Session Error'));
          }
          resolve(json);
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

module.exports = {
  PLANS,
  verifyLemonSqueezySignature,
  verifyWebhookSignature,
  generateKeyActivationEmail,
  createStripeCheckoutSession
};

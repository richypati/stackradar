/**
 * StackRadar Stripe Checkout Session Test Suite
 *
 * Exercises createStripeCheckoutSession (lib/payments.js) without a live
 * Stripe account by intercepting https.request and asserting the exact
 * payload Stripe would receive: subscription mode, per-tier amounts,
 * auth header, success/cancel URLs, and plan metadata — plus the error
 * and missing-secret paths.
 *
 * Usage:
 *   node test/stripe.test.js
 */
const assert = require('assert');
const crypto = require('crypto');
const https = require('https');
const { createStripeCheckoutSession, PLANS, verifyWebhookSignature } = require('../lib/payments');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    })
    .catch((err) => {
      failed++;
      failures.push({ name, err });
      console.log(`  ❌ ${name}: ${err.message}`);
    });
}

// Stub https.request to capture the outgoing request and respond with a
// configurable JSON body.
function stubHttpsRequest(responseBody) {
  const calls = [];
  const original = https.request;
  https.request = (url, options, cb) => {
    if (typeof options === 'function') { cb = options; options = url; url = undefined; }
    const captured = { options, url: typeof url === 'string' ? url : undefined, body: null };
    calls.push(captured);
    const fakeRes = new (require('stream').Readable)();
    fakeRes._read = () => {};
    cb(fakeRes);
    const json = JSON.stringify(responseBody);
    process.nextTick(() => {
      fakeRes.emit('data', Buffer.from(json));
      fakeRes.emit('end');
    });
    return {
      on: () => {},
      write: (chunk) => { captured.body = String(chunk); },
      end: () => {}
    };
  };
  return {
    calls,
    restore: () => { https.request = original; }
  };
}

// Parse the querystring body sent to Stripe into an object
function parseBody(body) {
  const out = {};
  for (const pair of body.split('&')) {
    const [k, ...rest] = pair.split('=');
    out[decodeURIComponent(k)] = decodeURIComponent(rest.join('='));
  }
  return out;
}

async function testStripe() {
  console.log('\n▶ Stripe Checkout Session (mocked https.request)');

  await test('sends a subscription POST to api.stripe.com with Bearer auth', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_secret';
    const stub = stubHttpsRequest({ id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
    try {
      const session = await createStripeCheckoutSession('dev@example.com', 'starter', 'https://stackradar.io');
      assert.strictEqual(session.id, 'cs_test_123');
      assert.strictEqual(session.url, 'https://checkout.stripe.com/c/pay/cs_test_123');

      const call = stub.calls[0];
      assert.strictEqual(call.url, 'https://api.stripe.com/v1/checkout/sessions');
      assert.strictEqual(call.options.method, 'POST');
      assert.strictEqual(call.options.headers['Authorization'], 'Bearer sk_test_mock_secret');
      assert.ok((call.options.headers['Content-Type'] || '').includes('application/x-www-form-urlencoded'));
    } finally {
      stub.restore();
      delete process.env.STRIPE_SECRET_KEY;
    }
  });

  await test('encodes per-tier prices as monthly subscriptions', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_secret';
    const stub = stubHttpsRequest({ id: 'cs_test_1' });
    try {
      for (const tier of ['starter', 'pro', 'scale']) {
        await createStripeCheckoutSession(`dev-${tier}@example.com`, tier, 'https://stackradar.io');
      }
      const bodies = stub.calls.map(c => parseBody(c.body));
      assert.strictEqual(bodies[0]['line_items[0][price_data][unit_amount]'], String(PLANS.starter.price * 100));
      assert.strictEqual(bodies[1]['line_items[0][price_data][unit_amount]'], String(PLANS.pro.price * 100));
      assert.strictEqual(bodies[2]['line_items[0][price_data][unit_amount]'], String(PLANS.scale.price * 100));
      for (const b of bodies) {
        assert.strictEqual(b.mode, 'subscription');
        assert.strictEqual(b['line_items[0][quantity]'], '1');
        assert.strictEqual(b['line_items[0][price_data][recurring][interval]'], 'month');
        assert.strictEqual(b['line_items[0][price_data][currency]'], 'usd');
        assert.ok(b.customer_email.includes('@example.com'));
      }
    } finally {
      stub.restore();
      delete process.env.STRIPE_SECRET_KEY;
    }
  });

  await test('sets tier & email metadata and correct redirect URLs', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_secret';
    const stub = stubHttpsRequest({ id: 'cs_test_2' });
    try {
      await createStripeCheckoutSession('acme@example.com', 'pro', 'https://stackradar.io');
      const body = parseBody(stub.calls[0].body);
      assert.strictEqual(body['metadata[plan_tier]'], 'pro');
      assert.strictEqual(body['metadata[customer_email]'], 'acme@example.com');
      assert.strictEqual(body.success_url, 'https://stackradar.io/dashboard.html?session_id={CHECKOUT_SESSION_ID}&email=acme%40example.com&tier=pro');
      assert.strictEqual(body.cancel_url, 'https://stackradar.io/#pricing');
    } finally {
      stub.restore();
      delete process.env.STRIPE_SECRET_KEY;
    }
  });

  await test('rejects when Stripe returns an API error', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_secret';
    const stub = stubHttpsRequest({ error: { message: 'No such plan: price_starter_29' } });
    try {
      await assert.rejects(
        createStripeCheckoutSession('dev@example.com', 'starter', 'https://stackradar.io'),
        /No such plan/
      );
    } finally {
      stub.restore();
      delete process.env.STRIPE_SECRET_KEY;
    }
  });

  await test('rejects with a clear error when the secret key is missing', async () => {
    delete process.env.STRIPE_SECRET_KEY;
    await assert.rejects(
      createStripeCheckoutSession('dev@example.com', 'starter', 'https://stackradar.io'),
      /Stripe Secret Key is not configured/
    );
  });

  await test('rejects when the underlying connection errors', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_mock_secret';
    const original = https.request;
    https.request = (url, options, cb) => ({
      on: (evt, handler) => { if (evt === 'error') handler(new Error('ECONNREFUSED stripe')); },
      write: () => {},
      end: () => {}
    });
    try {
      await assert.rejects(
        createStripeCheckoutSession('dev@example.com', 'starter', 'https://stackradar.io'),
        /ECONNREFUSED/
      );
    } finally {
      https.request = original;
      delete process.env.STRIPE_SECRET_KEY;
    }
  });
}

function hmacSha256Hex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

async function testWebhookSignature() {
  console.log('\n▶ Webhook signature verification (verifyWebhookSignature)');
  const body = JSON.stringify({ customer_email: 'x@y.io', plan_tier: 'pro' });

  await test('rejects a Stripe webhook with a bad signature', () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    try {
      assert.strictEqual(verifyWebhookSignature(body, 'stripe', 't=1,v1=deadbeef'), false);
      assert.strictEqual(verifyWebhookSignature(body, 'stripe', null), false);
    } finally {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    }
  });

  await test('accepts a Stripe webhook with a valid signature', () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    try {
      const t = '1723400000';
      const sig = hmacSha256Hex('whsec_test', `${t}.${body}`);
      assert.strictEqual(verifyWebhookSignature(body, 'stripe', `t=${t},v1=${sig}`), true);
    } finally {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    }
  });

  await test('rejects a LemonSqueezy webhook with a bad signature', () => {
    process.env.LS_WEBHOOK_SECRET = 'ls_secret';
    try {
      assert.strictEqual(verifyWebhookSignature(body, 'lemonsqueezy', 'deadbeef'), false);
    } finally {
      delete process.env.LS_WEBHOOK_SECRET;
    }
  });

  await test('accepts a LemonSqueezy webhook with a valid signature', () => {
    process.env.LS_WEBHOOK_SECRET = 'ls_secret';
    try {
      const sig = hmacSha256Hex('ls_secret', body);
      assert.strictEqual(verifyWebhookSignature(body, 'lemonsqueezy', sig), true);
    } finally {
      delete process.env.LS_WEBHOOK_SECRET;
    }
  });

  await test('allows test mode when the webhook secret is unconfigured', () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.LS_WEBHOOK_SECRET;
    assert.strictEqual(verifyWebhookSignature(body, 'stripe', 't=1,v1=deadbeef'), true);
    assert.strictEqual(verifyWebhookSignature(body, 'lemonsqueezy', null), true);
  });

  await test('fails closed when only the Stripe secret is configured', () => {
    delete process.env.LS_WEBHOOK_SECRET;
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_only';
    try {
      // Header-less request must not fall into test mode.
      assert.strictEqual(verifyWebhookSignature(body, 'lemonsqueezy', null), false);
      // A LemonSqueezy-style request (provider whose secret is unset) is rejected.
      assert.strictEqual(verifyWebhookSignature(body, 'lemonsqueezy', 'deadbeef'), false);
      // A valid Stripe signature is still accepted.
      const t = '1723400000';
      const sig = hmacSha256Hex('whsec_only', `${t}.${body}`);
      assert.strictEqual(verifyWebhookSignature(body, 'stripe', `t=${t},v1=${sig}`), true);
    } finally {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    }
  });
}

async function main() {
  console.log('=======================================================');
  console.log('💳 StackRadar Stripe Checkout Test Suite');
  console.log('=======================================================');
  await testStripe();
  await testWebhookSignature();
  console.log('\n=======================================================');
  console.log(`Tests Passed: ${passed}  |  Failed: ${failed}`);
  console.log('=======================================================');
  if (failed > 0) {
    console.log('\n--- Failures ---');
    failures.forEach(f => console.log(`  ❌ ${f.name}: ${f.err.message}`));
  }
  console.log(failed === 0 ? '\n🎉 ALL STRIPE TESTS PASSED!' : `\n❌ ${failed} STRIPE TEST(S) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main();

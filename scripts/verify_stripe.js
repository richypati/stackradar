#!/usr/bin/env node
/**
 * Stripe self-check: verify STRIPE_SECRET_KEY is set and that it actually
 * reaches the Stripe API, then report which account/billing mode it is in
 * (test vs live) so an operator knows the key is ready for production billing.
 *
 * Behavior matrix:
 *   - STRIPE_SECRET_KEY missing/empty  -> prints setup instructions (incl. the
 *     exact `wrangler secret put STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET`
 *     commands for the Worker and the render.yaml secret names) and exits 1.
 *   - key present, Stripe reachable     -> GET /v1/balance (200): reports
 *     live_mode, plus livemode/type from /v1/account (best-effort), prints
 *     PASS and exits 0.
 *   - key present but rejected (401)    -> prints an auth-failure message and
 *     exits 1.
 *   - key present, network error        -> prints the failure and exits 1.
 *
 * Every Stripe call aborts after 10s (AbortSignal.timeout) so a stalled
 * connection cannot hang the script.
 *
 * The key itself is NEVER printed. Stripe's own error messages can echo the
 * key, so raw error bodies are never written to stdout either.
 *
 * Usage:
 *   STRIPE_SECRET_KEY=sk_live_... node scripts/verify_stripe.js
 *   node scripts/verify_stripe.js   # also reads .env if present
 */
const path = require('path');

const ROOT = path.join(__dirname, '..');
const STRIPE_API_TIMEOUT_MS = 10000;

// dotenv is an existing dependency; load .env if present (or skip silently if
// dotenv is missing or there is no .env file).
try {
  require('dotenv').config({ path: path.join(ROOT, '.env'), quiet: true });
} catch (e) {
  /* env vars only */
}

const log = (line) => console.log(`[verify-stripe] ${line}`);

function printInstructions() {
  log('STRIPE_SECRET_KEY is not set.');
  log('');
  log('Stripe billing is not active. To turn it on, set STRIPE_SECRET_KEY (and');
  log('STRIPE_WEBHOOK_SECRET) in each runtime you deploy:');
  log('');
  log('  Cloudflare Worker (production runtime):');
  log('    npx wrangler secret put STRIPE_SECRET_KEY       # from https://dashboard.stripe.com/apikeys');
  log('    npx wrangler secret put STRIPE_WEBHOOK_SECRET    # from https://dashboard.stripe.com/webhooks');
  log('');
  log('  Render / Express self-host (render.yaml secret env vars):');
  log('    STRIPE_SECRET_KEY');
  log('    STRIPE_WEBHOOK_SECRET');
  log('    (set them in the Render dashboard as secret env vars, or render.yaml');
  log('     entries with `sync: false` — never commit real key values.)');
  log('');
  log('  Stripe test vs live:');
  log('    sk_test_*  -> test mode (fake payments, safe for dev)');
  log('    sk_live_*  -> live billing (real charges — only use when ready)');
  log('');
  log('After setting the key, re-run this check to confirm it is reachable.');
  log('See README.md -> "Activating live billing" for the full guide.');
}

async function main() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    printInstructions();
    return 1;
  }

  log('Contacting the Stripe API (GET /v1/balance) ...');

  const authHeaders = { Authorization: `Bearer ${key}` };
  let balanceRes;
  let balanceBody = null;
  try {
    balanceRes = await fetch('https://api.stripe.com/v1/balance', {
      headers: authHeaders,
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    });
    balanceBody = await balanceRes.json().catch(() => null);
  } catch (e) {
    log(`FAIL - could not reach the Stripe API: ${e.message}`);
    log('Check the network connection (and any proxy) and re-run.');
    return 1;
  }

  if (balanceRes.status === 401) {
    log(`FAIL - Stripe rejected the key (HTTP 401 Unauthorized).`);
    log('The STRIPE_SECRET_KEY is invalid, revoked, or was created in a different');
    log('environment (e.g. a live key where a test key is expected).');
    log('Get a fresh key at https://dashboard.stripe.com/apikeys, set it, and re-run.');
    return 1;
  }

  if (!balanceRes.ok) {
    const code = balanceBody && balanceBody.error && balanceBody.error.code ? ` (${balanceBody.error.code})` : '';
    log(`FAIL - Stripe returned HTTP ${balanceRes.status}${code}.`);
    log('The key is set, but Stripe rejected the request. Verify the key and re-run.');
    return 1;
  }

  const liveMode = balanceBody && typeof balanceBody.live_mode === 'boolean' ? balanceBody.live_mode : null;
  log('OK - Stripe API reachable and the key is valid.');
  if (liveMode === true) log('Account mode: LIVE mode (live_mode=true) - real billing is active.');
  else if (liveMode === false) log('Account mode: TEST mode (live_mode=false) - fake payments only.');
  else log('Account mode: unknown (balance response had no live_mode).');

  // Best-effort account detail (never fails the check): livemode + type.
  try {
    const acctRes = await fetch('https://api.stripe.com/v1/account', {
      headers: authHeaders,
      signal: AbortSignal.timeout(STRIPE_API_TIMEOUT_MS),
    });
    if (acctRes.ok) {
      const acct = await acctRes.json();
      if (acct) {
        const mode = typeof acct.livemode === 'boolean' ? (acct.livemode ? 'live' : 'test') : 'unknown';
        log(`Account type: ${acct.type || 'unknown'} (livemode=${mode})`);
      }
    }
  } catch (e) {
    log(`(skipped /v1/account detail: ${e.message})`);
  }

  log('PASS - STRIPE_SECRET_KEY is set, valid, and reachable.');
  if (liveMode === false) {
    log('NOTE: this key is TEST mode. To activate live billing, replace it with an');
    log('sk_live_* key and update STRIPE_WEBHOOK_SECRET with the live endpoint secret.');
  }
  return 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    log(`unexpected error: ${e && e.message}`);
    process.exit(1);
  }
);

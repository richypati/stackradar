import type { Env } from "./db";

export interface Plan {
  name: string;
  price: number;
  quota: number;
  stripeLink: string | null;
  lemonUrl: string;
  stripePriceId: string;
}

// Plan tier configuration map
export const PLANS: Record<string, Plan> = {
  starter: {
    name: "Starter Tier",
    price: 29,
    quota: 10000,
    stripeLink: null,
    lemonUrl: "https://stackradar.lemonsqueezy.com/buy/starter",
    stripePriceId: "price_starter_29"
  },
  pro: {
    name: "Pro Tier",
    price: 99,
    quota: 100000,
    stripeLink: null,
    lemonUrl: "https://stackradar.lemonsqueezy.com/buy/pro",
    stripePriceId: "price_pro_99"
  },
  scale: {
    name: "Scale Tier",
    price: 249,
    quota: 500000,
    stripeLink: null,
    lemonUrl: "https://stackradar.lemonsqueezy.com/buy/scale",
    stripePriceId: "price_scale_249"
  }
};

export interface PaymentEnv extends Env {
  STRIPE_SECRET_KEY: string;
  STRIPE_WEBHOOK_SECRET?: string;
  LS_WEBHOOK_SECRET?: string;
  // OIDC SSO. When all three are set, /api/v1/auth/oidc/* is enabled; when
  // unset those routes return 501 (no behavior change).
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
}

/**
 * Constant-time string comparison (WebCrypto has no timingSafeEqual).
 * Mirrors Node's crypto.timingSafeEqual: returns false when lengths differ.
 */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Verify LemonSqueezy HMAC webhook signature.
 * Ported from Node crypto.createHmac/timingSafeEqual to Workers WebCrypto (async).
 */
export async function verifyLemonSqueezySignature(
  rawBody: string,
  signature: string,
  secret: string
): Promise<boolean> {
  if (!signature || !secret) return true; // Allow test mode if secret unconfigured
  return constantTimeEqual(await hmacSha256Hex(secret, rawBody), signature);
}

/**
 * HMAC-SHA256 over the given data, hex-encoded (WebCrypto is async).
 */
async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Read a webhook secret from the process environment (used by unit tests).
 * `process` is not a global in the deployed Worker runtime, so access is
 * guarded — routes.ts passes the secret from the env binding explicitly.
 */
declare const process: { env?: Record<string, string | undefined> } | undefined;

function readWebhookSecret(provider: "stripe" | "lemonsqueezy"): string | undefined {
  if (typeof process === "undefined") return undefined;
  return provider === "stripe" ? process.env?.STRIPE_WEBHOOK_SECRET : process.env?.LS_WEBHOOK_SECRET;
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
export async function verifyWebhookSignature(
  rawBody: string,
  provider: "stripe" | "lemonsqueezy",
  sigHeader: string | null,
  secret?: string
): Promise<boolean> {
  if (secret === undefined) {
    const stripeSecret = readWebhookSecret("stripe");
    const lsSecret = readWebhookSecret("lemonsqueezy");
    if (!stripeSecret && !lsSecret) return true; // test mode: no secrets configured
    const resolved = provider === "stripe" ? stripeSecret : lsSecret;
    return verifySignatureForProvider(rawBody, provider, sigHeader, resolved);
  }
  return verifySignatureForProvider(rawBody, provider, sigHeader, secret);
}

/**
 * Fail-closed signature check against a resolved secret: a missing secret or
 * signature header (or a mismatching HMAC) is rejected.
 */
async function verifySignatureForProvider(
  rawBody: string,
  provider: "stripe" | "lemonsqueezy",
  sigHeader: string | null,
  secret: string | undefined
): Promise<boolean> {
  if (!secret || !sigHeader) return false;
  if (provider === "stripe") {
    const match = /t=(\d+),v1=([a-f0-9]+)/.exec(sigHeader);
    if (!match) return false;
    return constantTimeEqual(await hmacSha256Hex(secret, `${match[1]}.${rawBody}`), match[2]);
  }
  return verifyLemonSqueezySignature(rawBody, sigHeader, secret);
}

/**
 * Helper to simulate email delivery notice for key activation
 */
export function generateKeyActivationEmail(email: string, key: string, tier: string, quota: number): string {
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
export async function createStripeCheckoutSession(
  env: PaymentEnv,
  email: string,
  tier: string = "starter",
  origin: string = "https://stackradar.workers.dev"
): Promise<{ url: string; id: string }> {
  const secretKey = env.STRIPE_SECRET_KEY;
  const plan = PLANS[tier] || PLANS.starter;
  if (!secretKey) {
    throw new Error("Stripe Secret Key is not configured in environment variables.");
  }
  const params = new URLSearchParams({
    "mode": "subscription",
    "customer_email": email,
    "success_url": `${origin}/dashboard.html?session_id={CHECKOUT_SESSION_ID}&email=${encodeURIComponent(email)}&tier=${tier}`,
    "cancel_url": `${origin}/#pricing`,
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(plan.price * 100),
    "line_items[0][price_data][recurring][interval]": "month",
    "line_items[0][price_data][product_data][name]": `StackRadar ${plan.name}`,
    "line_items[0][price_data][product_data][description]": `${plan.quota.toLocaleString()} API calls / month with sub-50ms latency`,
    "line_items[0][quantity]": "1",
    "metadata[plan_tier]": tier,
    "metadata[customer_email]": email,
  });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });
  const json = await res.json() as { url?: string; id?: string; error?: { message: string } };
  if (json.error) throw new Error(json.error.message);
  if (!json.url || !json.id) throw new Error("Stripe Session Error");
  return { url: json.url, id: json.id };
}

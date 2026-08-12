import { describe, it, expect } from "vitest";
import {
  PLANS,
  generateKeyActivationEmail,
  verifyLemonSqueezySignature,
  verifyWebhookSignature,
} from "../src/lib/payments";

async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const buf = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

describe("payments", () => {
  it("defines the three plan tiers", () => {
    expect(PLANS.starter.price).toBe(29);
    expect(PLANS.pro.price).toBe(99);
    expect(PLANS.scale.price).toBe(249);
    expect(PLANS.starter.quota).toBe(10000);
    expect(PLANS.scale.quota).toBe(500000);
  });

  it("generates a key activation email", () => {
    const email = generateKeyActivationEmail("dev@acme.io", "sr_live_abc", "pro", 100000);
    expect(email).toContain("dev@acme.io");
    expect(email).toContain("sr_live_abc");
    expect(email).toContain("PRO ($99/mo)");
    expect(email).toContain("100,000 requests");
  });

  it("verifies a valid LemonSqueezy HMAC signature", async () => {
    const secret = "test_secret";
    const body = "event_name=order_created&data={\"id\":1}";
    const sig = await hmacSha256Hex(secret, body);
    await expect(verifyLemonSqueezySignature(body, sig, secret)).resolves.toBe(true);
    await expect(verifyLemonSqueezySignature(body, "deadbeef", secret)).resolves.toBe(false);
  });

  it("bad-length webhook signature returns false, not throw", async () => {
    await expect(verifyLemonSqueezySignature("{}", "deadbeef", "whsec_1")).resolves.toBe(false);
  });

  it("allows test mode when the secret is unconfigured", async () => {
    await expect(verifyLemonSqueezySignature("body", "sig", "")).resolves.toBe(true);
    await expect(verifyLemonSqueezySignature("body", "", "secret")).resolves.toBe(true);
  });

  it("webhook with bad signature is rejected", async () => {
    const body = JSON.stringify({ customer_email: "x@y.io", plan_tier: "pro" });
    await expect(verifyWebhookSignature(body, "stripe", "t=1,v1=deadbeef", "whsec_test")).resolves.toBe(false);
  });

  it("accepts a valid Stripe webhook signature", async () => {
    const body = JSON.stringify({ customer_email: "x@y.io", plan_tier: "pro" });
    const t = "1723400000";
    const sig = await hmacSha256Hex("whsec_test", `${t}.${body}`);
    await expect(verifyWebhookSignature(body, "stripe", `t=${t},v1=${sig}`, "whsec_test")).resolves.toBe(true);
  });

  it("rejects a LemonSqueezy webhook with a bad signature", async () => {
    const body = JSON.stringify({ event_name: "order_created", data: { id: 1 } });
    await expect(verifyWebhookSignature(body, "lemonsqueezy", "deadbeef", "ls_secret")).resolves.toBe(false);
  });

  it("rejects a missing signature header when a secret is configured", async () => {
    const body = JSON.stringify({ customer_email: "x@y.io" });
    await expect(verifyWebhookSignature(body, "stripe", null, "whsec_test")).resolves.toBe(false);
    await expect(verifyWebhookSignature(body, "lemonsqueezy", null, "ls_secret")).resolves.toBe(false);
  });

  it("accepts a valid LemonSqueezy webhook signature", async () => {
    const body = JSON.stringify({ event_name: "order_created", data: { id: 1 } });
    const sig = await hmacSha256Hex("ls_secret", body);
    await expect(verifyWebhookSignature(body, "lemonsqueezy", sig, "ls_secret")).resolves.toBe(true);
  });

  it("allows test mode when the webhook secret is unconfigured", async () => {
    const body = JSON.stringify({ customer_email: "x@y.io" });
    await expect(verifyWebhookSignature(body, "stripe", "t=1,v1=deadbeef")).resolves.toBe(true);
    await expect(verifyWebhookSignature(body, "lemonsqueezy", null)).resolves.toBe(true);
  });
});

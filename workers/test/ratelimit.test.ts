import { env } from "cloudflare:test";
import { describe, test, expect } from "vitest";
import { checkRateLimit, cacheDomain } from "../src/lib/db";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";

function apiEnv(): PaymentEnv {
  return { ...env, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;
}

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

function generateReq(body: Record<string, unknown> = { email: "rl@test.io" }, headers: Record<string, string> = {}) {
  return new Request("https://example.com/api/v1/keys/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function webhookReq() {
  return new Request("https://example.com/api/webhooks/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ customer_email: "rl@test.io" }),
  });
}

function forgotReq(email: string, ip = "127.0.0.1") {
  return new Request("https://example.com/api/v1/auth/forgot", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ email }),
  });
}

function identifyReq(domain = "rl-visitor.example.com", ip = "127.0.0.1") {
  return new Request("https://example.com/api/v1/visitor/identify", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ domain, path: "/" }),
  });
}

async function seedCachedDomain(domain: string) {
  await cacheDomain(
    env,
    domain,
    {
      domain,
      status: "online",
      tech_count: 1,
      estimated_monthly_spend: "$0 / mo",
      scanned_at: new Date().toISOString(),
    },
    3600,
  );
}

async function seedRateLimit(scope: string, count: number, windowStart: number) {
  await env.DB.prepare("INSERT INTO rate_limits (scope, count, window_start) VALUES (?, ?, ?)")
    .bind(scope, count, windowStart)
    .run();
}

async function getRateLimitCount(scope: string): Promise<number> {
  const row = (await env.DB.prepare("SELECT count FROM rate_limits WHERE scope = ?")
    .bind(scope)
    .first()) as { count: number } | null;
  return row ? row.count : -1;
}

describe("rate limiting", () => {
  test("checkRateLimit blocks when the window is exhausted", async () => {
    const scope = "test:exhausted";
    await seedRateLimit(scope, 5, Date.now());
    const allowed = await checkRateLimit(env, scope, 5, 60 * 60 * 1000);
    expect(allowed).toBe(false);
  });

  test("checkRateLimit allows within budget and counts up", async () => {
    const scope = "test:within";
    await seedRateLimit(scope, 2, Date.now());
    expect(await checkRateLimit(env, scope, 5, 60 * 60 * 1000)).toBe(true);
    expect(await getRateLimitCount(scope)).toBe(3);
  });

  test("checkRateLimit resets a stale window and allows", async () => {
    const scope = "test:stale";
    await seedRateLimit(scope, 5, Date.now() - 2 * 60 * 60 * 1000);
    const allowed = await checkRateLimit(env, scope, 5, 60 * 60 * 1000);
    expect(allowed).toBe(true);
    expect(await getRateLimitCount(scope)).toBe(1);
  });

  test("checkRateLimit allows the max-th request then blocks the next", async () => {
    const scope = "test:boundary";
    for (let i = 0; i < 5; i++) {
      expect(await checkRateLimit(env, scope, 5, 60 * 60 * 1000)).toBe(true);
    }
    expect(await checkRateLimit(env, scope, 5, 60 * 60 * 1000)).toBe(false);
  });

  test("key generation returns 429 when the IP is rate limited", async () => {
    await seedRateLimit("keys:generate:127.0.0.1", 20, Date.now());
    const res = await handleApi(generateReq(), apiEnv(), fakeCtx());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("key generation scopes on CF-Connecting-IP (not the spoofable x-forwarded-for)", async () => {
    await seedRateLimit("keys:generate:203.0.113.7", 20, Date.now());
    const res = await handleApi(
      generateReq(
        { email: "cf@test.io" },
        { "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.66" },
      ),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("key generation falls back to x-forwarded-for when CF-Connecting-IP is absent", async () => {
    await seedRateLimit("keys:generate:198.51.100.10", 20, Date.now());
    const res = await handleApi(
      generateReq({ email: "fallback@test.io" }, { "x-forwarded-for": "198.51.100.10" }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("key generation still works when under the limit", async () => {
    const res = await handleApi(
      generateReq({ email: "fresh@test.io" }, { "cf-connecting-ip": "198.51.100.20" }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(200);
  });

  test("checkout webhook returns 429 when the IP is rate limited", async () => {
    await seedRateLimit("webhooks:checkout:127.0.0.1", 50, Date.now());
    const res = await handleApi(webhookReq(), apiEnv(), fakeCtx());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("integration routes return 429 when the key-generation budget is exhausted (I1)", async () => {
    await seedRateLimit("keys:generate:127.0.0.1", 20, Date.now());
    const res = await handleApi(
      new Request("https://example.com/api/v1/integrations/hubspot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ objectType: "company", domain: "vercel.com" }),
      }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("checkout free tier returns 429 when the key-generation budget is exhausted (I3)", async () => {
    await seedRateLimit("keys:generate:127.0.0.1", 20, Date.now());
    const res = await handleApi(
      new Request("https://example.com/api/v1/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "rl-checkout@test.io", tier: "free" }),
      }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("checkout free tier still provisions a key when under the budget", async () => {
    const res = await handleApi(
      new Request("https://example.com/api/v1/checkout/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "free-ok@test.io", tier: "free" }),
      }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { free_tier: boolean; key_provisioned: string };
    expect(body.free_tier).toBe(true);
    expect(body.key_provisioned.startsWith("sr_live_")).toBe(true);
  });

  test("forgot: low volume succeeds (5/min per IP, 200s preserved)", async () => {
    const ip = "203.0.113.50";
    for (let i = 0; i < 5; i++) {
      const res = await handleApi(forgotReq(`rl-forgot-${i}@test.io`, ip), apiEnv(), fakeCtx());
      expect(res.status).toBe(200);
      expect((await res.json()) as { success: boolean }).toEqual({ success: true });
    }
  });

  test("forgot: 6 rapid calls -> at least one 429 (email-spam throttle)", async () => {
    const ip = "198.51.100.61";
    let saw429 = false;
    for (let i = 0; i < 6; i++) {
      const res = await handleApi(forgotReq(`rl-forgot-spam-${i}@test.io`, ip), apiEnv(), fakeCtx());
      if (res.status === 429) {
        saw429 = true;
        expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
        break;
      }
      expect(res.status).toBe(200);
    }
    expect(saw429).toBe(true);
  });

  test("forgot returns 429 when the IP is pre-seeded over the limit", async () => {
    await seedRateLimit("auth:forgot:203.0.113.90", 5, Date.now());
    const res = await handleApi(forgotReq("blocked@test.io", "203.0.113.90"), apiEnv(), fakeCtx());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("visitor identify returns 429 when the IP is pre-seeded over the limit", async () => {
    await seedRateLimit("visitor:identify:203.0.113.30", 30, Date.now());
    const res = await handleApi(identifyReq("rl-visitor.example.com", "203.0.113.30"), apiEnv(), fakeCtx());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  test("visitor identify: 31 rapid calls -> at least one 429 (crawl + enrichment throttle)", async () => {
    // Serve the analysis from the deterministic cache so the loop only proves
    // the 30/min visitor:identify limit (no live crawls / no network).
    await seedCachedDomain("rl-visitor-ratelimit.example.com");
    const ip = "198.51.100.31";
    let saw429 = false;
    for (let i = 0; i < 31; i++) {
      const res = await handleApi(identifyReq("rl-visitor-ratelimit.example.com", ip), apiEnv(), fakeCtx());
      if (res.status === 429) {
        saw429 = true;
        expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
        break;
      }
      expect(res.status).toBe(200);
    }
    expect(saw429).toBe(true);
  });
});

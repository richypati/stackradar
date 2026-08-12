import { env } from "cloudflare:test";
import { describe, it, test, expect } from "vitest";
import { createApiKey, getApiKey, cacheDomain, getCachedDomain, getRecentVisitors, logVisitor, purgeOldVisitors } from "../src/lib/db";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function privacyEnv(overrideDays: string): PaymentEnv {
  return { ...env, PRIVACY_RETENTION_DAYS: overrideDays, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;
}

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

async function privacyDelete(overrideDays: string) {
  const req = new Request("https://example.com/api/v1/privacy/visitors", { method: "DELETE" });
  return handleApi(req, privacyEnv(overrideDays), fakeCtx());
}

describe("db", () => {
  it("creates and retrieves an API key", async () => {
    const key = await createApiKey(env, "test@stackradar.io", "free");
    expect(key.key.startsWith("sr_live_")).toBe(true);
    const got = await getApiKey(env, key.key);
    expect(got?.tier).toBe("free");
  });

  it("caches and retrieves a domain", async () => {
    await cacheDomain(env, "example.com", { domain: "example.com" }, 3600);
    const cached = await getCachedDomain(env, "example.com");
    expect(cached?.domain).toBe("example.com");
  });

  it("does not return expired cache entries", async () => {
    await cacheDomain(env, "expired-example.com", { domain: "expired-example.com" }, -60);
    const cached = await getCachedDomain(env, "expired-example.com");
    expect(cached).toBeNull();
  });

  it("logs and lists visitors", async () => {
    await logVisitor(env, "198.51.100.42", "stripe.com", "/pricing", "$4,800 / mo");
    const visitors = await getRecentVisitors(env, 5);
    expect(visitors.length).toBeGreaterThan(0);
    expect(visitors[0].domain).toBe("stripe.com");
  });

  it("logVisitor stores an ISO-8601 created_at timestamp", async () => {
    await logVisitor(env, "198.51.100.77", "iso.example.com", "/iso", "$1 / mo");
    const visitors = await getRecentVisitors(env, 5);
    const row = visitors.find((v) => v.domain === "iso.example.com");
    expect(row).toBeTruthy();
    expect(row!.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(new Date(row!.created_at).toISOString()).toBe(row!.created_at);
  });

  test("purge removes visitors older than retention window", async () => {
    await logVisitor(env, "203.0.113.9", "a.com", "/", "$0 / mo");
    await sleep(2); // ensure created_at strictly precedes the cutoff (ms granularity)
    const purged = await purgeOldVisitors(env, 0); // 0 days -> everything expired
    expect(purged).toBeGreaterThanOrEqual(1);
  });

  test("DELETE privacy caps PRIVACY_RETENTION_DAYS at 90 days", async () => {
    const old = new Date(Date.now() - 120 * 86400_000).toISOString();
    await env.DB.prepare(
      "INSERT INTO visitor_logs (visitor_ip, domain, page_path, estimated_spend, created_at) VALUES (?, ?, ?, ?, ?)"
    ).bind("203.0.113.120", "old-120d.example.com", "/", "$0 / mo", old).run();

    const res = await privacyDelete("365");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; deleted: number };
    expect(body.success).toBe(true);
    expect(body.deleted).toBeGreaterThanOrEqual(1);

    const visitors = await getRecentVisitors(env, 50);
    expect(visitors.some((v) => v.domain === "old-120d.example.com")).toBe(false);
  });

  test("DELETE privacy with PRIVACY_RETENTION_DAYS=0 purges recent rows", async () => {
    await logVisitor(env, "203.0.113.121", "recent.example.com", "/", "$0 / mo");
    await sleep(2); // ensure created_at strictly precedes the cutoff (ms granularity)
    const res = await privacyDelete("0");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; deleted: number };
    expect(body.success).toBe(true);
    expect(body.deleted).toBeGreaterThanOrEqual(1);

    const visitors = await getRecentVisitors(env, 50);
    expect(visitors.some((v) => v.domain === "recent.example.com")).toBe(false);
  });

  test("DELETE privacy clamps negative PRIVACY_RETENTION_DAYS to 0", async () => {
    await logVisitor(env, "203.0.113.122", "negative.example.com", "/", "$0 / mo");
    await sleep(2); // ensure created_at strictly precedes the cutoff (ms granularity)
    const res = await privacyDelete("-30");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; deleted: number };
    expect(body.success).toBe(true);
    expect(body.deleted).toBeGreaterThanOrEqual(1);

    const visitors = await getRecentVisitors(env, 50);
    expect(visitors.some((v) => v.domain === "negative.example.com")).toBe(false);
  });

  test("visitor rows are scoped to the owning account", async () => {
    await logVisitor(env, "198.51.100.66", "owner-a.com", "/", "$1 / mo", "owner-a@test.io");
    await logVisitor(env, "198.51.100.67", "demo-only.com", "/", "$2 / mo");

    const ownerFeed = await getRecentVisitors(env, 50, "owner-a@test.io");
    expect(ownerFeed.length).toBeGreaterThan(0);
    expect(ownerFeed.every((v) => v.owner_email === "owner-a@test.io")).toBe(true);
    expect(ownerFeed.some((v) => v.domain === "demo-only.com")).toBe(false);

    const demoFeed = await getRecentVisitors(env, 50, "demo@stackradar.io");
    expect(demoFeed.some((v) => v.domain === "demo-only.com")).toBe(true);
    expect(demoFeed.some((v) => v.domain === "owner-a.com")).toBe(false);
  });

  test("visitor/feed is scoped to the authenticated key owner", async () => {
    const key = await createApiKey(env, "owner@test.io", "free");
    await logVisitor(env, "198.51.100.80", "sandbox-visitor.com", "/", "$0 / mo");
    await logVisitor(env, "198.51.100.81", "owner-visitor.com", "/", "$0 / mo", "owner@test.io");

    const res = await handleApi(
      new Request("https://example.com/api/v1/visitor/feed", { headers: { "x-api-key": key.key } }),
      env as unknown as PaymentEnv,
      fakeCtx(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ owner_email: string; domain: string }> };
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.every((v) => v.owner_email === "owner@test.io")).toBe(true);
    expect(body.data.some((v) => v.domain === "sandbox-visitor.com")).toBe(false);
  });
});

import { env } from "cloudflare:test";
import { describe, it, test, expect } from "vitest";
import { createApiKey, getApiKey, cacheDomain, getCachedDomain, getRecentVisitors, logVisitor, purgeOldVisitors } from "../src/lib/db";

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
    const purged = await purgeOldVisitors(env, 0); // 0 days -> everything expired
    expect(purged).toBeGreaterThanOrEqual(1);
  });
});

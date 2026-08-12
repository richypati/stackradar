import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { createApiKey, getApiKey, cacheDomain, getCachedDomain, getRecentVisitors, logVisitor } from "../src/lib/db";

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
});

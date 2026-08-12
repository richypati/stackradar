import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { getKeyUsage, getRecentRequests, getLatencyTrend, logWebhook, getWebhookLogs, createApiKey } from "../src/lib/db";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";

function apiEnv(): PaymentEnv {
  return { ...env, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;
}

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

function statsReq(headers: Record<string, string> = {}) {
  return new Request("https://example.com/api/v1/system/stats", { headers });
}

describe("dashboard", () => {
  it("returns key usage rows", async () => {
    const usage = await getKeyUsage(env);
    expect(Array.isArray(usage)).toBe(true);
    expect(usage.length).toBeGreaterThan(0);
    expect(usage[0]).toHaveProperty("current_usage");
  });

  it("logs and lists webhook deliveries", async () => {
    await logWebhook(env, "example.com", "https://hook.test/abc", 200);
    const logs = await getWebhookLogs(env, 5);
    expect(logs.length).toBeGreaterThan(0);
    expect(logs[0].domain).toBe("example.com");
  });

  it("returns a latency trend", async () => {
    const trend = await getLatencyTrend(env);
    expect(Array.isArray(trend)).toBe(true);
  });
});

describe("system stats auth", () => {
  it("rejects a presented invalid key with 401", async () => {
    const res = await handleApi(statsReq({ "x-api-key": "sr_live_bogus_0000" }), apiEnv(), fakeCtx());
    expect(res.status).toBe(401);
  });

  it("allows keyless access via the sandbox fallback (200)", async () => {
    const res = await handleApi(statsReq(), apiEnv(), fakeCtx());
    expect(res.status).toBe(200);
  });

  it("accepts a valid key with 200", async () => {
    const key = await createApiKey(env, "auth@test.io", "free");
    const res = await handleApi(statsReq({ "x-api-key": key.key }), apiEnv(), fakeCtx());
    expect(res.status).toBe(200);
  });
});

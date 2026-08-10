import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { getKeyUsage, getRecentRequests, getLatencyTrend, logWebhook, getWebhookLogs } from "../src/lib/db";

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

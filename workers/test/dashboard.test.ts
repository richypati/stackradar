import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { getKeyUsage, getRecentRequests, getLatencyTrend, logWebhook, getWebhookLogs, createApiKey, getAuditLogs, getUserByEmail, hashApiKey } from "../src/lib/db";
import { createVerificationToken } from "../src/lib/auth";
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

describe("audit log (accounts)", () => {
  function jpost(path: string, body: unknown, headers: Record<string, string> = {}) {
    return handleApi(
      new Request(`https://example.com${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
      apiEnv(),
      fakeCtx(),
    );
  }

  async function signupCookie(email: string): Promise<string> {
    const res = await jpost("/api/v1/auth/signup", { email, password: "pw-12345678", name: "Audit" });
    expect(res.status).toBe(201);
    const token = res.headers.get("set-cookie")!.split(";")[0].split("=")[1];
    return `sr_session=${token}`;
  }

  async function verifyAccount(email: string): Promise<void> {
    const user = await getUserByEmail(env, email);
    expect(user).not.toBeNull();
    const { token } = await createVerificationToken(env, user!.id);
    const res = await handleApi(
      new Request(`https://example.com/api/v1/auth/verify?token=${token}`),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(200);
  }

  it("records auth.signup and auth.login for a user", async () => {
    const email = `audit-${Date.now()}@test.io`;
    await jpost("/api/v1/auth/signup", { email, password: "pw-12345678" });
    await verifyAccount(email);
    const login = await jpost("/api/v1/auth/login", { email, password: "pw-12345678" });
    expect(login.status).toBe(200);

    const rows = await getAuditLogs(env, email);
    const actions = rows.map((r) => r.action);
    expect(actions).toContain("auth.signup");
    expect(actions).toContain("auth.login");
  });

  it("records keys.generate (with a session) and keys.revoke", async () => {
    const email = `audit-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    await verifyAccount(email);

    const gen = await jpost("/api/v1/keys/generate", { email, tier: "free" }, { cookie });
    expect(gen.status).toBe(200);
    const genJson = (await gen.json()) as { data: { key: string } };
    const keyRow = (await env.DB.prepare("SELECT id FROM api_keys WHERE key = ?")
      .bind(await hashApiKey(genJson.data.key))
      .first()) as { id: number };

    const del = await handleApi(
      new Request(`https://example.com/api/v1/keys/${keyRow.id}`, { method: "DELETE", headers: { cookie } }),
      apiEnv(),
      fakeCtx(),
    );
    expect(del.status).toBe(200);

    const rows = await getAuditLogs(env, email);
    const actions = rows.map((r) => r.action);
    expect(actions).toContain("keys.generate");
    expect(actions).toContain("keys.revoke");
  });

  it("does not audit keys.generate without a session (legacy)", async () => {
    const email = `legacy-audit-${Date.now()}@test.io`;
    const gen = await jpost("/api/v1/keys/generate", { email, tier: "free" });
    expect(gen.status).toBe(200);
    const rows = await getAuditLogs(env, email);
    expect(rows.some((r) => r.action === "keys.generate")).toBe(false);
  });

  it("GET /api/v1/auth/audit returns 401 without a session", async () => {
    const res = await handleApi(new Request("https://example.com/api/v1/auth/audit"), apiEnv(), fakeCtx());
    expect(res.status).toBe(401);
  });

  it("GET /api/v1/auth/audit returns the caller's rows with a session", async () => {
    const email = `audit-me-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    await verifyAccount(email);
    await jpost("/api/v1/auth/login", { email, password: "pw-12345678" });

    const res = await handleApi(
      new Request("https://example.com/api/v1/auth/audit", { headers: { cookie } }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { success: boolean; count: number; data: Array<{ action: string }> };
    expect(body.success).toBe(true);
    expect(body.count).toBeGreaterThan(0);
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.some((r) => r.action === "auth.signup")).toBe(true);
    expect(body.data.some((r) => r.action === "auth.login")).toBe(true);
  });
});

describe("api auth severity-0: sandbox is free-tier only, never pro", () => {
  function analyzeReq(body: unknown, headers: Record<string, string> = {}) {
    return new Request("https://example.com/api/v1/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  it("no key returns free-tier data (key_tier=free), never pro", async () => {
    const res = await handleApi(analyzeReq({ domain: "example.com" }), apiEnv(), fakeCtx());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { meta: { key_tier: string; remaining_quota: number } };
    expect(body.meta.key_tier).toBe("free");
    expect(body.meta.remaining_quota).toBeLessThanOrEqual(250);
  });

  it("invalid key is rejected with 401", async () => {
    const res = await handleApi(
      analyzeReq({ domain: "example.com" }, { "x-api-key": "sr_live_bogus_0000" }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Unauthorized");
  });

  it("valid pro key returns pro-tier data", async () => {
    const key = await createApiKey(env, "auth@test.io", "pro");
    const res = await handleApi(
      analyzeReq({ domain: "example.com" }, { "x-api-key": key.key }),
      apiEnv(),
      fakeCtx(),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { meta: { key_tier: string } };
    expect(body.meta.key_tier).toBe("pro");
  });
});

import { env, SELF } from "cloudflare:test";
import { describe, it, test, expect, vi, afterEach } from "vitest";
import {
  createApiKey,
  getApiKey,
  cacheDomain,
  getCachedDomain,
  getCachedAnalyses,
  getRecentVisitors,
  logVisitor,
  purgeOldVisitors,
  createUser,
  getUserByEmail,
  createSession,
  getUserBySessionTokenHash,
  deleteSession,
  hashApiKey,
  keyPrefix,
  createOrg,
  addMember,
  getOrgMembers,
  getUserOrgs,
  getOrgRole,
  setSessionOrg,
  getSessionOrgId,
  getOrgKeys,
  type Env,
} from "../src/lib/db";
import { runScheduledExport, dispatchStackChangedWebhook } from "../src/lib/maintenance";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";
import { sha256Hex, createVerificationToken } from "../src/lib/auth";
import {
  mapAnalysisToCrmPayload,
  providerRequest,
  pushToCrm,
  credentialsError,
  type CrmConfig,
  type CrmPayload,
} from "../src/lib/integrations";
import { enrichCompany } from "../src/lib/enrichment";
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

const BASE_URL = "https://stackradar.stackradarapp.workers.dev";

/**
 * Mint a fresh verification token for the account and consume it through the
 * real `GET /api/v1/auth/verify` endpoint, leaving the account verified.
 */
async function verifyAccount(email: string): Promise<void> {
  const user = await getUserByEmail(env, email);
  expect(user).not.toBeNull();
  const { token } = await createVerificationToken(env, user!.id);
  const res = await SELF.fetch(`${BASE_URL}/api/v1/auth/verify?token=${token}`);
  expect(res.status).toBe(200);
}

/**
 * Run `fn` while capturing console.log output. The Worker and the test share an
 * isolate, so stubbing the global console also captures logs from `SELF.fetch`
 * (e.g. the console mailer). This is how tests prove the verification email was
 * "sent" and recover the raw token, which is never exposed in an API response.
 */
async function withCapturedConsole<T>(fn: (logged: string[]) => Promise<T>): Promise<T> {
  const logged: string[] = [];
  const original = console;
  vi.stubGlobal("console", {
    ...original,
    log: (...args: unknown[]) => { logged.push(args.map(String).join(" ")); },
  });
  try {
    return await fn(logged);
  } finally {
    vi.unstubAllGlobals();
  }
}

function extractVerifyToken(logged: string[]): string {
  const token = logged.map((l) => l.match(/\/verify\?token=([0-9a-f]{64})/)?.[1]).find(Boolean);
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  return token!;
}

function extractResetToken(logged: string[]): string {
  const token = logged.map((l) => l.match(/\/reset\?token=([0-9a-f]{64})/)?.[1]).find(Boolean);
  expect(token).toMatch(/^[0-9a-f]{64}$/);
  return token!;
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

describe("users & sessions (db)", () => {
  it("creates and retrieves a user", async () => {
    const user = await createUser(env, "dbuser@test.io", "pbkdf2:100000$salt$hash", "DB User");
    expect(user.id).toBeGreaterThan(0);
    const got = await getUserByEmail(env, "dbuser@test.io");
    expect(got?.email).toBe("dbuser@test.io");
    expect(got?.name).toBe("DB User");
  });

  it("creates, finds, and deletes a session", async () => {
    const user = await createUser(env, "dbsess@test.io", "pbkdf2:100000$salt$hash", "S");
    const tokenHash = "deadbeef".repeat(8);
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    await createSession(env, tokenHash, user.id, expiresAt);
    const row = await getUserBySessionTokenHash(env, tokenHash);
    expect(row?.email).toBe("dbsess@test.io");
    await deleteSession(env, tokenHash);
    const gone = await getUserBySessionTokenHash(env, tokenHash);
    expect(gone).toBeNull();
  });
});

describe("auth routes", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  function post(path: string, body: unknown) {
    return SELF.fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("signup, login, and me round-trip", async () => {
    const email = `auth-${Date.now()}@test.io`;
    const signup = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "A" });
    expect(signup.status).toBe(201);
    const signupCookie = signup.headers.get("set-cookie");
    expect(signupCookie).toContain("sr_session=");

    await verifyAccount(email);

    const login = await post("/api/v1/auth/login", { email, password: "pw-12345678" });
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie");
    expect(cookie).toContain("sr_session=");
    const token = cookie!.split(";")[0].split("=")[1];

    const me = await SELF.fetch(`${BASE}/api/v1/auth/me`, { headers: { cookie: `sr_session=${token}` } });
    expect(me.status).toBe(200);
    const user = (await me.json()) as { id: number; email: string; name: string | null };
    expect(user.email).toBe(email);
    expect(user.name).toBe("A");
    expect(Number.isInteger(user.id)).toBe(true);
  });

  it("rejects a wrong password with 401", async () => {
    const email = `wrongpw-${Date.now()}@test.io`;
    await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "W" });
    const res = await post("/api/v1/auth/login", { email, password: "wrong-password" });
    expect(res.status).toBe(401);
  });

  it("rejects duplicate email signup with 409", async () => {
    const email = `dup-${Date.now()}@test.io`;
    const first = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "D" });
    expect(first.status).toBe(201);
    const res = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "D2" });
    expect(res.status).toBe(409);
  });

  it("me without a cookie returns 401", async () => {
    const res = await SELF.fetch(`${BASE}/api/v1/auth/me`);
    expect(res.status).toBe(401);
  });
});

describe("email verification (B2)", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  function post(path: string, body: unknown) {
    return SELF.fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("signup mints a hashed verification token, emails the link, and leaves the account unverified", async () => {
    const email = `verify-${Date.now()}@test.io`;
    await withCapturedConsole(async (logged) => {
      const signup = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "V" });
      expect(signup.status).toBe(201);
      expect(signup.headers.get("set-cookie")).toContain("sr_session=");

      // No raw token is ever exposed in an API response.
      const signupJson = (await signup.json()) as Record<string, unknown>;
      expect(JSON.stringify(signupJson)).not.toContain("verify?token=");

      // The verification email is "sent" through the console mailer with the link.
      expect(logged.some((l) => l.includes("Verify your email") && l.includes(email))).toBe(true);
      const token = extractVerifyToken(logged);

      // Only the SHA-256 hash is stored at rest — never the raw token.
      const row = (await env.DB.prepare(
        "SELECT token_hash FROM email_verifications ev JOIN users u ON u.id = ev.user_id WHERE u.email = ?"
      ).bind(email).first()) as { token_hash: string } | null;
      expect(row).not.toBeNull();
      expect(row!.token_hash).toBe(await sha256Hex(token));
      expect(row!.token_hash).not.toBe(token);

      const user = await getUserByEmail(env, email);
      expect(user?.email_verified).toBe(0);
    });
  });

  it("unverified login is rejected with EMAIL_NOT_VERIFIED; verify?token= unblocks it", async () => {
    const email = `verify-flow-${Date.now()}@test.io`;
    await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "VF" });

    const blocked = await post("/api/v1/auth/login", { email, password: "pw-12345678" });
    expect(blocked.status).toBe(401);
    expect(((await blocked.json()) as { error: string }).error).toBe("EMAIL_NOT_VERIFIED");

    await verifyAccount(email);

    const login = await post("/api/v1/auth/login", { email, password: "pw-12345678" });
    expect(login.status).toBe(200);
  });

  it("a consumed token is rejected on replay (400)", async () => {
    const email = `verify-replay-${Date.now()}@test.io`;
    let token = "";
    await withCapturedConsole(async (logged) => {
      await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "VR" });
      token = extractVerifyToken(logged);

      const first = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${token}`);
      expect(first.status).toBe(200);
    });

    const again = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${token}`);
    expect(again.status).toBe(400);
  });

  it("verify with an unknown token returns 400", async () => {
    const res = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${"ab".repeat(32)}`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Invalid Token");
  });

  it("verify with an expired token returns 400", async () => {
    const user = await createUser(env, `expired-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "E");
    const token = "ee".repeat(32);
    await env.DB.prepare("INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .bind(user.id, await sha256Hex(token), new Date(Date.now() - 60_000).toISOString())
      .run();
    const res = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${token}`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Expired Token");
  });

  it("new signups default to unverified; backfilling existing rows verifies them (migration 0007)", async () => {
    const legacy = await createUser(env, `legacy-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "Legacy");
    await env.DB.prepare("UPDATE users SET email_verified = 0 WHERE id = ?").bind(legacy.id).run();
    expect((await getUserByEmail(env, legacy.email))?.email_verified).toBe(0);

    // migration 0007 backfill: pre-existing accounts predate verification.
    await env.DB.prepare("UPDATE users SET email_verified = 1").run();
    expect((await getUserByEmail(env, legacy.email))?.email_verified).toBe(1);

    const fresh = await createUser(env, `fresh-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "F");
    expect(fresh.email_verified).toBe(0);
  });
});

describe("password reset (B3)", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  function post(path: string, body: unknown) {
    return SELF.fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("forgot mints a hashed reset token, emails the link, and never returns it", async () => {
    const email = `forgot-${Date.now()}@test.io`;
    const signup = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "FR" });
    expect(signup.status).toBe(201);
    await verifyAccount(email);

    await withCapturedConsole(async (logged) => {
      const res = await post("/api/v1/auth/forgot", { email });
      expect(res.status).toBe(200);
      const json = (await res.json()) as Record<string, unknown>;
      expect(json.success).toBe(true);
      expect(JSON.stringify(json)).not.toContain("reset?token=");

      expect(logged.some((l) => l.includes("Reset your password") && l.includes(email))).toBe(true);
      const token = extractResetToken(logged);

      const row = (await env.DB.prepare(
        "SELECT token_hash FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE u.email = ?"
      ).bind(email).first()) as { token_hash: string } | null;
      expect(row).not.toBeNull();
      expect(row!.token_hash).toBe(await sha256Hex(token));
      expect(row!.token_hash).not.toBe(token);
    });
  });

  it("forgot returns 200 for an unknown email (no account enumeration)", async () => {
    const res = await post("/api/v1/auth/forgot", { email: "nobody@unknown.io" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { success: boolean }).success).toBe(true);
  });

  it("forgot does not email or mint a token for an unverified account", async () => {
    const email = `unverified-${Date.now()}@test.io`;
    await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "UV" });

    await withCapturedConsole(async (logged) => {
      const res = await post("/api/v1/auth/forgot", { email });
      expect(res.status).toBe(200);
      expect(logged.some((l) => l.includes("Reset your password") && l.includes(email))).toBe(false);

      const count = (await env.DB.prepare(
        "SELECT COUNT(*) as count FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE u.email = ?"
      ).bind(email).first()) as { count: number };
      expect(count.count).toBe(0);
    });
  });

  it("reset with a valid token changes the password and revokes all sessions", async () => {
    const email = `reset-flow-${Date.now()}@test.io`;
    const signup = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "RF" });
    expect(signup.status).toBe(201);
    const cookie = signup.headers.get("set-cookie")!.split(";")[0];
    await verifyAccount(email);

    let token = "";
    await withCapturedConsole(async (logged) => {
      const res = await post("/api/v1/auth/forgot", { email });
      expect(res.status).toBe(200);
      token = extractResetToken(logged);
    });

    // The pre-reset session works before the reset.
    const before = await SELF.fetch(`${BASE}/api/v1/auth/me`, { headers: { cookie } });
    expect(before.status).toBe(200);

    const res = await post("/api/v1/auth/reset", { token, password: "brand-new-pass-42" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { success: boolean }).success).toBe(true);

    // Old password no longer works; new password does.
    const oldLogin = await post("/api/v1/auth/login", { email, password: "pw-12345678" });
    expect(oldLogin.status).toBe(401);
    const newLogin = await post("/api/v1/auth/login", { email, password: "brand-new-pass-42" });
    expect(newLogin.status).toBe(200);

    // All sessions were revoked: the pre-reset cookie is dead.
    const after = await SELF.fetch(`${BASE}/api/v1/auth/me`, { headers: { cookie } });
    expect(after.status).toBe(401);
  });

  it("reset with an invalid token returns 400", async () => {
    const res = await post("/api/v1/auth/reset", { token: "ab".repeat(32), password: "pw-12345678" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Invalid Token");
  });

  it("reset with an expired token returns 400", async () => {
    const user = await createUser(env, `reset-expired-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "RE");
    const token = "ee".repeat(32);
    await env.DB.prepare("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .bind(user.id, await sha256Hex(token), new Date(Date.now() - 60_000).toISOString())
      .run();
    const res = await post("/api/v1/auth/reset", { token, password: "pw-12345678" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Expired Token");
  });

  it("reset with a short password returns 400", async () => {
    const user = await createUser(env, `reset-short-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "RS");
    const token = "dd".repeat(32);
    await env.DB.prepare("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .bind(user.id, await sha256Hex(token), new Date(Date.now() + 60_000).toISOString())
      .run();
    const res = await post("/api/v1/auth/reset", { token, password: "short" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Bad Request");
  });
});

describe("key ownership (accounts)", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  async function signupCookie(email: string): Promise<string> {
    const res = await SELF.fetch(`${BASE}/api/v1/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "pw-12345678", name: "Owner" }),
    });
    expect(res.status).toBe(201);
    const token = res.headers.get("set-cookie")!.split(";")[0].split("=")[1];
    // Session-gated key minting requires a verified email.
    await verifyAccount(email);
    return `sr_session=${token}`;
  }

  async function generateKey(email: string, cookie?: string) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (cookie) headers.cookie = cookie;
    const res = await SELF.fetch(`${BASE}/api/v1/keys/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({ email }),
    });
    return res;
  }

  async function keyIdFor(rawKey: string): Promise<number> {
    const row = (await env.DB.prepare("SELECT id FROM api_keys WHERE key = ?").bind(await hashApiKey(rawKey)).first()) as { id: number };
    expect(row).toBeTruthy();
    return row.id;
  }

  it("generate with a session links the key to that user and it appears in /me", async () => {
    const email = `own-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    const gen = await generateKey("attacker@evil.io", cookie);
    expect(gen.status).toBe(200);
    const genJson = (await gen.json()) as { data: { key: string; user_email: string } };
    expect(genJson.data.user_email).toBe(email);

    const me = await SELF.fetch(`${BASE}/api/v1/auth/me`, { headers: { cookie } });
    expect(me.status).toBe(200);
    const json = (await me.json()) as {
      id: number;
      keys: Array<{ id: number; key: string; tier: string; quota: number; current_usage: number; created_at: string }>;
    };
    expect(json.keys.length).toBeGreaterThanOrEqual(1);
    const expectedId = await keyIdFor(genJson.data.key);
    const linked = json.keys.find((k) => k.id === expectedId);
    expect(linked).toBeTruthy();
    expect(linked!.key.startsWith("sr_live_")).toBe(true);
    expect(linked!.key).not.toBe(genJson.data.key);
  });

  it("revoking an owned key works (DELETE /api/v1/keys/:id)", async () => {
    const email = `rev-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    const gen = await generateKey(email, cookie);
    const genJson = (await gen.json()) as { data: { key: string } };
    const id = await keyIdFor(genJson.data.key);

    const del = await SELF.fetch(`${BASE}/api/v1/keys/${id}`, { method: "DELETE", headers: { cookie } });
    expect(del.status).toBe(200);
    const delJson = (await del.json()) as { success: boolean };
    expect(delJson.success).toBe(true);

    const gone = await env.DB.prepare("SELECT id FROM api_keys WHERE id = ?").bind(id).first();
    expect(gone).toBeNull();
  });

  it("revoking another user's key returns 403", async () => {
    const emailA = `roa-${Date.now()}@test.io`;
    const emailB = `rob-${Date.now()}@test.io`;
    const cookieA = await signupCookie(emailA);
    const cookieB = await signupCookie(emailB);

    const gen = await generateKey(emailA, cookieA);
    const genJson = (await gen.json()) as { data: { key: string } };
    const id = await keyIdFor(genJson.data.key);

    const del = await SELF.fetch(`${BASE}/api/v1/keys/${id}`, { method: "DELETE", headers: { cookie: cookieB } });
    expect(del.status).toBe(403);
  });

  it("revoking without a session returns 401", async () => {
    const del = await SELF.fetch(`${BASE}/api/v1/keys/999`, { method: "DELETE" });
    expect(del.status).toBe(401);
  });

  it("revoking an unknown key id returns 404", async () => {
    const cookie = await signupCookie(`nf-${Date.now()}@test.io`);
    const del = await SELF.fetch(`${BASE}/api/v1/keys/999999`, { method: "DELETE", headers: { cookie } });
    expect(del.status).toBe(404);
  });

  it("generate without a session still works as legacy (body email)", async () => {
    const email = `legacy-${Date.now()}@test.io`;
    const gen = await generateKey(email);
    expect(gen.status).toBe(200);
    const genJson = (await gen.json()) as { data: { key: string; user_email: string } };
    expect(genJson.data.user_email).toBe(email);
    const row = (await env.DB.prepare("SELECT user_id FROM api_keys WHERE key = ?").bind(await hashApiKey(genJson.data.key)).first()) as {
      user_id: number | null;
    };
    expect(row.user_id).toBeNull();
  });

  it("alerts/track attributes owner to the session user when logged in", async () => {
    const email = `track-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    const track = await SELF.fetch(`${BASE}/api/v1/alerts/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie },
      body: JSON.stringify({ domain: "session-owned.example.com", email: "spoofed@evil.io" }),
    });
    expect(track.status).toBe(200);
    const row = (await env.DB.prepare(
      "SELECT user_email, owner_email FROM tracked_domains WHERE domain = ?"
    ).bind("session-owned.example.com").first()) as { user_email: string; owner_email: string };
    expect(row.owner_email).toBe(email);
    expect(row.user_email).toBe(email);
  });

  it("anonymous alerts/track never attributes ownership to a body email (I2)", async () => {
    const victim = "victim-alert@test.io";
    const track = await SELF.fetch(`${BASE}/api/v1/alerts/track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        domain: "attacker-owned.example.com",
        email: victim,
        webhook_url: "https://evil.example.com/hook",
      }),
    });
    expect(track.status).toBe(200);

    const row = (await env.DB.prepare(
      "SELECT user_email, owner_email FROM tracked_domains WHERE domain = ?"
    ).bind("attacker-owned.example.com").first()) as { user_email: string; owner_email: string };
    expect(row.owner_email).toBe("demo@stackradar.io");
    expect(row.user_email).toBe(victim);

    const victimKey = await createApiKey(env, victim, "free");
    const victimList = await SELF.fetch(`${BASE}/api/v1/alerts/list`, { headers: { "x-api-key": victimKey.key } });
    expect(victimList.status).toBe(200);
    const victimBody = (await victimList.json()) as { data: Array<{ domain: string }> };
    expect(victimBody.data.some((d) => d.domain === "attacker-owned.example.com")).toBe(false);

    const sandboxList = await SELF.fetch(`${BASE}/api/v1/alerts/list`);
    const sandboxBody = (await sandboxList.json()) as { data: Array<{ domain: string }> };
    expect(sandboxBody.data.some((d) => d.domain === "attacker-owned.example.com")).toBe(true);
  });

  it("dedupes repeated tracking of the same (owner, domain) — race-free (D1)", async () => {
    const email = `dedupe-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    const track = (d: string) =>
      SELF.fetch(`${BASE}/api/v1/alerts/track`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie },
        body: JSON.stringify({ domain: d }),
      });
    // Sequential duplicate tracks: second must be a no-op.
    expect((await track("dedupe.example.com")).status).toBe(200);
    expect((await track("dedupe.example.com")).status).toBe(200);
    // Normalized (case/trim) variants resolve to the same row.
    expect((await track("  Dedupe.Example.COM  ")).status).toBe(200);

    const rows = (await env.DB.prepare(
      "SELECT domain, owner_email FROM tracked_domains WHERE domain = ?"
    ).bind("dedupe.example.com").all()).results as Array<{ domain: string; owner_email: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0].owner_email).toBe(email);
  });
});

describe("system endpoints are scoped to the key owner (C1)", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  it("sandbox/no-key usage and webhooks never leak another customer's data", async () => {
    const victim = "victim-system@test.io";
    await createApiKey(env, victim, "free");
    await env.DB.prepare(
      "INSERT INTO webhook_logs (domain, webhook_url, status, owner_email, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind("victim.example.com", "https://victim.example.com/secret-hook", 200, victim, new Date().toISOString())
      .run();
    await env.DB.prepare(
      "INSERT INTO webhook_logs (domain, webhook_url, status, owner_email, created_at) VALUES (?, ?, ?, ?, ?)"
    )
      .bind("demo.example.com", "https://demo.example.com/ok-hook", 200, "demo@stackradar.io", new Date().toISOString())
      .run();

    const usage = await SELF.fetch(`${BASE}/api/v1/system/usage`);
    expect(usage.status).toBe(200);
    const usageBody = (await usage.json()) as { data: Array<{ user_email: string }> };
    expect(usageBody.data.every((r) => r.user_email === "demo@stackradar.io")).toBe(true);
    expect(usageBody.data.some((r) => r.user_email === victim)).toBe(false);

    const webhooks = await SELF.fetch(`${BASE}/api/v1/system/webhooks`);
    expect(webhooks.status).toBe(200);
    const whBody = (await webhooks.json()) as { data: Array<{ webhook_url: string }> };
    expect(whBody.data.some((r) => r.webhook_url.includes("victim.example.com"))).toBe(false);
    expect(whBody.data.some((r) => r.webhook_url.includes("demo.example.com"))).toBe(true);
  });

  it("a customer key sees only its own usage rows", async () => {
    const owner = `own-usage-${Date.now()}@test.io`;
    const key = await createApiKey(env, owner, "free");
    const res = await SELF.fetch(`${BASE}/api/v1/system/usage`, { headers: { "x-api-key": key.key } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ user_email: string }> };
    expect(body.data.length).toBeGreaterThan(0);
    expect(body.data.every((r) => r.user_email === owner)).toBe(true);
  });
});

describe("crm integrations", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  function integrationPost(pathname: string, body: unknown) {
    return handleApi(
      new Request(`${BASE}${pathname}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      env as unknown as PaymentEnv,
      fakeCtx(),
    );
  }

  test("integration adapter rejects missing credentials with 502", async () => {
    const res = await integrationPost("/api/v1/integrations/hubspot", {
      objectType: "company",
      domain: "vercel.com",
    });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { message: string };
    expect(body.message).toMatch(/HUBSPOT_API_KEY/);
  });

  test("salesforce adapter rejects missing credentials with 502", async () => {
    const res = await integrationPost("/api/v1/integrations/salesforce", {
      objectType: "Contact",
      domain: "vercel.com",
    });
    expect(res.status).toBe(502);
    const body = (await res.json()) as { message: string };
    expect(body.message).toMatch(/SALESFORCE_TOKEN/);
  });

  test("integration endpoints reject a payload missing objectType/domain with 400", async () => {
    for (const p of ["/api/v1/integrations/hubspot", "/api/v1/integrations/salesforce"]) {
      const res = await integrationPost(p, {});
      expect(res.status, `${p} should be 400`).toBe(400);
      const body = (await res.json()) as { message: string };
      expect(body.message).toMatch(/objectType/i);
    }
  });

  test("integration endpoints reject an invalid API key with 401", async () => {
    const res = await handleApi(
      new Request(`${BASE}/api/v1/integrations/hubspot`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-api-key": "sr_live_bogus_0000" },
        body: JSON.stringify({ objectType: "company", domain: "vercel.com" }),
      }),
      env as unknown as PaymentEnv,
      fakeCtx(),
    );
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("Unauthorized");
  });

  test("integration endpoints reject an unsupported objectType with 400", async () => {
    for (const p of ["/api/v1/integrations/hubspot", "/api/v1/integrations/salesforce"]) {
      const res = await handleApi(
        new Request(`${BASE}${p}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ objectType: "deal", domain: "vercel.com" }),
        }),
        env as unknown as PaymentEnv,
        fakeCtx(),
      );
      expect(res.status, `${p} should be 400`).toBe(400);
      const body = (await res.json()) as { message: string };
      expect(body.message).toMatch(/objectType/i);
    }
  });

  test("mapAnalysisToCrmPayload flattens an analysis to the canonical payload", () => {
    const payload = mapAnalysisToCrmPayload({
      domain: "vercel.com",
      status: "online",
      tech_count: 12,
      total_cost_usd: 4800,
      budget_tier: "Enterprise ($3,000+/mo)",
      security_audit: { grade: "A+" },
      scanned_at: "2026-08-11T00:00:00.000Z",
      ignored_field: true,
    });
    expect(payload).toEqual({
      domain: "vercel.com",
      status: "online",
      tech_count: 12,
      total_cost_usd: 4800,
      budget_tier: "Enterprise ($3,000+/mo)",
      security_grade: "A+",
      scanned_at: "2026-08-11T00:00:00.000Z",
    });
  });

  test("hubspot providerRequest maps to /crm/v3/objects with a properties body", () => {
    const req = providerRequest("hubspot", {
      objectType: "company",
      token: "pat-test",
      baseUrl: "http://fake.local/",
      payload: { domain: "x.com", status: "online" } as CrmPayload,
    });
    expect(req.url).toBe("http://fake.local/crm/v3/objects/company");
    expect(req.headers.Authorization).toBe("Bearer pat-test");
    expect(req.body).toEqual({ properties: { domain: "x.com", status: "online" } });
  });

  test("salesforce providerRequest maps to /services/data with a flat record", () => {
    const req = providerRequest("salesforce", {
      objectType: "Contact",
      token: "sf-token",
      instance: "http://127.0.0.1:9999/",
      payload: { domain: "x.com", status: "online" } as CrmPayload,
    });
    expect(req.url).toBe("http://127.0.0.1:9999/services/data/v60.0/sobjects/Contact");
    expect(req.headers.Authorization).toBe("Bearer sf-token");
    expect(req.body).toEqual({ domain: "x.com", status: "online" });
  });

  test("salesforce instance without a scheme defaults to an https URL", () => {
    const req = providerRequest("salesforce", {
      objectType: "Contact",
      token: "sf-token",
      instance: "mycompany.my.salesforce.com",
      payload: { domain: "x.com" } as CrmPayload,
    });
    expect(req.url).toBe("https://mycompany.my.salesforce.com/services/data/v60.0/sobjects/Contact");
  });

  test("credentialsError names the missing env var per provider", () => {
    expect(credentialsError("hubspot", {})).toMatch(/HUBSPOT_API_KEY/);
    expect(credentialsError("salesforce", {})).toMatch(/SALESFORCE_TOKEN/);
    expect(credentialsError("salesforce", { token: "t" })).toMatch(/SALESFORCE_INSTANCE/);
    expect(credentialsError("hubspot", { token: "t" })).toBeNull();
    expect(credentialsError("salesforce", { token: "t", instance: "x" })).toBeNull();
  });

  test("pushToCrm throws a provider message when credentials are missing (no network)", async () => {
    await expect(
      pushToCrm("hubspot", {} as CrmPayload, { objectType: "company" } as CrmConfig),
    ).rejects.toThrow(/HUBSPOT_API_KEY/);
    await expect(
      pushToCrm("salesforce", {} as CrmPayload, { objectType: "Contact", token: "t" } as CrmConfig),
    ).rejects.toThrow(/SALESFORCE_INSTANCE/);
  });
});

describe("scheduled export (warehouse dump)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("scheduled export batches analyses to the destination", async () => {
    const sent = await runScheduledExport(env, "http://127.0.0.1:9/none");
    expect(sent).toBe(0); // unreachable dest -> 0 sent, no crash
  });

  test("scheduled export returns 0 without crashing when the destination hangs (timeout)", async () => {
    await cacheDomain(env, "warehouse-hang.example.com", { domain: "warehouse-hang.example.com", tech_count: 1, scanned_at: "2026-08-11T00:00:00.000Z" }, 3600);

    const captured: Array<{ init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      captured.push({ init });
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });

    const exportEnv = { ...env, EXPORT_TOKEN: "test-export-token" } as Env;
    const sent = await runScheduledExport(exportEnv, "http://127.0.0.1:12345/dump");

    expect(sent).toBe(0);
    expect(captured.length).toBe(1);
    expect(captured[0].init?.signal).toBeInstanceOf(AbortSignal);
    const log = (await exportEnv.DB.prepare(
      "SELECT status FROM webhook_logs WHERE domain = 'export' ORDER BY id DESC LIMIT 1",
    ).first()) as { status: number } | null;
    expect(log?.status).toBe(500);
  });

  test("scheduled export is a no-op when EXPORT_DEST_URL is unset", async () => {
    const sent = await runScheduledExport(env);
    expect(sent).toBe(0);
  });

  test("stack-changed webhook dispatch aborts with a 30s timeout and logs a failure (I4)", async () => {
    const captured: Array<{ init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      captured.push({ init });
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    });

    await expect(
      dispatchStackChangedWebhook(
        env,
        "http://127.0.0.1:9/hook",
        "dispatch-timeout.example.com",
        ["React"],
        ["Vue"],
        "demo@stackradar.io",
      ),
    ).resolves.toBeUndefined();
    expect(captured.length).toBe(1);
    expect(captured[0].init?.signal).toBeInstanceOf(AbortSignal);

    const log = (await env.DB.prepare(
      "SELECT status FROM webhook_logs WHERE domain = 'dispatch-timeout.example.com' ORDER BY id DESC LIMIT 1",
    ).first()) as { status: number } | null;
    expect(log?.status).toBe(500);
  });

  test("scheduled export POSTs JSONL of seeded rows with the Bearer header", async () => {
    await cacheDomain(env, "warehouse-a.example.com", { domain: "warehouse-a.example.com", tech_count: 2, scanned_at: "2026-08-11T00:00:00.000Z" }, 3600);
    await cacheDomain(env, "warehouse-b.example.com", { domain: "warehouse-b.example.com", tech_count: 4, scanned_at: "2026-08-11T01:00:00.000Z" }, 3600);

    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response("ok", { status: 200 });
    });

    const exportEnv = { ...env, EXPORT_TOKEN: "test-export-token" } as Env;
    const expected = (await getCachedAnalyses(exportEnv)).length;
    expect(expected).toBeGreaterThanOrEqual(2);
    const sent = await runScheduledExport(exportEnv, "http://127.0.0.1:12345/dump");

    expect(sent).toBe(expected);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("http://127.0.0.1:12345/dump");
    const body = calls[0].init?.body as string;
    const lines = body.trim().split("\n");
    expect(lines.length).toBe(expected);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
    expect(body).toContain("warehouse-a.example.com");
    expect(body).toContain("warehouse-b.example.com");

    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-export-token");
    expect(headers["Content-Type"]).toBe("application/x-ndjson");
  });
});

describe("API keys stored hashed at rest", () => {
  it("createApiKey persists only a SHA-256 hash + display prefix", async () => {
    const created = await createApiKey(env, "hash@test.io", "free");
    const row = (await env.DB.prepare(
      "SELECT key, key_prefix FROM api_keys WHERE key = ?"
    ).bind(await hashApiKey(created.key)).first()) as { key: string; key_prefix: string } | null;

    expect(row).not.toBeNull();
    expect(row!.key).toBe(await hashApiKey(created.key));
    expect(row!.key).not.toBe(created.key);
    expect(row!.key.length).toBe(64);
    expect(row!.key_prefix).toBe(keyPrefix(created.key));
  });

  it("getApiKey resolves a hashed key by its raw value", async () => {
    const created = await createApiKey(env, "hash-lookup@test.io", "free");
    const record = await getApiKey(env, created.key);
    expect(record).not.toBeNull();
    expect(record!.key).toBe(await hashApiKey(created.key));
    expect(record!.key_prefix).toBe(keyPrefix(created.key));
  });

  it("getApiKey still resolves a legacy plaintext row", async () => {
    const legacyRaw = "sr_live_legacy_plaintext_key";
    await env.DB.prepare(
      "INSERT INTO api_keys (user_email, key, tier, monthly_quota, current_usage, reset_at) VALUES (?, ?, 'free', 250, 0, ?)"
    ).bind("legacy@test.io", legacyRaw, new Date(Date.now() + 86400000).toISOString()).run();
    const record = await getApiKey(env, legacyRaw);
    expect(record).not.toBeNull();
    expect(record!.user_email).toBe("legacy@test.io");
  });
});

describe("auth route hardening", () => {
  const authFetch = (path: string, init: RequestInit = {}) =>
    SELF.fetch(`https://stackradar.stackradarapp.workers.dev${path}`, init);

  it("keys/verify never echoes the stored hash or raw key", async () => {
    const created = await createApiKey(env, "verify-mask@test.io", "free");
    const res = await authFetch(`/api/v1/keys/verify?key=${created.key}`);
    const json = await res.json<{ data: { key: string; key_prefix?: string } }>();
    expect(res.status).toBe(200);
    expect(json.data.key).not.toContain(created.key);
    expect(json.data.key.length).toBeLessThanOrEqual(9);
  });

  it("session cookie carries the Secure flag on HTTPS", async () => {
    const signup = await authFetch("/api/v1/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "secure-cookie@test.io", password: "pw-12345678", name: "S" }),
    });
    const setCookie = signup.headers.get("set-cookie") || "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
  });

  it("login is rate limited (429 after ~10 attempts)", async () => {
    const email = "ratelimit-login@test.io";
    const body = JSON.stringify({ email, password: "pw-12345678" });
    await authFetch("/api/v1/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "pw-12345678", name: "RL" }),
    });
    await verifyAccount(email);
    let saw429 = false;
    for (let i = 0; i < 14; i++) {
      const res = await authFetch("/api/v1/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (res.status === 429) {
        saw429 = true;
        break;
      }
    }
    expect(saw429).toBe(true);
  });
});

describe("organizations & memberships (C1)", () => {
  it("createOrg makes the owner an 'owner' member", async () => {
    const owner = await createUser(env, `org-owner-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "Org Owner");
    const org = await createOrg(env, owner.id, "Acme Corp");
    expect(org.id).toBeGreaterThan(0);
    expect(org.name).toBe("Acme Corp");
    expect(org.owner_user_id).toBe(owner.id);
    expect(org.role).toBe("owner");

    const members = await getOrgMembers(env, org.id);
    expect(members.length).toBe(1);
    expect(members[0].user_id).toBe(owner.id);
    expect(members[0].email).toBe(owner.email);
    expect(members[0].role).toBe("owner");
  });

  it("addMember/getOrgMembers round-trip and getOrgRole returns the role", async () => {
    const owner = await createUser(env, `org-rt-owner-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "RT Owner");
    const member = await createUser(env, `org-rt-member-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "RT Member");
    const org = await createOrg(env, owner.id, "Round Trip Inc");
    await addMember(env, org.id, member.id, "member");

    const members = await getOrgMembers(env, org.id);
    expect(members.length).toBe(2);
    const m = members.find((r) => r.user_id === member.id);
    expect(m?.email).toBe(member.email);
    expect(m?.name).toBe("RT Member");
    expect(m?.role).toBe("member");

    expect(await getOrgRole(env, org.id, member.id)).toBe("member");
    expect(await getOrgRole(env, org.id, owner.id)).toBe("owner");
    expect(await getOrgRole(env, org.id, 999_999)).toBeNull();
  });

  it("addMember rejects an invalid role", async () => {
    const owner = await createUser(env, `org-bad-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "Bad");
    const org = await createOrg(env, owner.id, "Bad Org");
    await expect(addMember(env, org.id, owner.id, "superadmin")).rejects.toThrow(/role/i);
  });

  it("getUserOrgs lists a user's orgs with roles", async () => {
    const owner = await createUser(env, `org-uo-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "UO");
    const alpha = await createOrg(env, owner.id, "Alpha");
    const beta = await createOrg(env, owner.id, "Beta");

    const orgs = await getUserOrgs(env, owner.id);
    expect(orgs.length).toBeGreaterThanOrEqual(2);
    const a = orgs.find((o) => o.org_id === alpha.id);
    expect(a?.name).toBe("Alpha");
    expect(a?.role).toBe("owner");
    const b = orgs.find((o) => o.org_id === beta.id);
    expect(b?.name).toBe("Beta");
    expect(b?.role).toBe("owner");
  });

  it("api_keys.org_id and sessions.org_id columns exist", async () => {
    const keyCols = (await env.DB.prepare("PRAGMA table_info(api_keys)").all()).results as Array<{ name: string }>;
    expect(keyCols.map((c) => c.name)).toContain("org_id");
    const sessionCols = (await env.DB.prepare("PRAGMA table_info(sessions)").all()).results as Array<{ name: string }>;
    expect(sessionCols.map((c) => c.name)).toContain("org_id");
  });

  it("createApiKey with an orgId stores api_keys.org_id", async () => {
    const owner = await createUser(env, `org-key-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "Key Owner");
    const org = await createOrg(env, owner.id, "Keys R Us");
    const key = await createApiKey(env, owner.email, "free", owner.id, org.id);
    const row = (await env.DB.prepare("SELECT org_id FROM api_keys WHERE key = ?")
      .bind(await hashApiKey(key.key))
      .first()) as { org_id: number | null };
    expect(row?.org_id).toBe(org.id);
  });

  it("createApiKey without an orgId stores NULL", async () => {
    const owner = await createUser(env, `org-null-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "Null");
    const key = await createApiKey(env, owner.email, "free", owner.id);
    const row = (await env.DB.prepare("SELECT org_id FROM api_keys WHERE key = ?")
      .bind(await hashApiKey(key.key))
      .first()) as { org_id: number | null };
    expect(row?.org_id).toBeNull();
  });

  it("getOrgKeys returns only the org's keys, masked via key_prefix", async () => {
    const owner = await createUser(env, `org-gk-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "GK");
    const org = await createOrg(env, owner.id, "Masked Keys");
    const key = await createApiKey(env, owner.email, "free", owner.id, org.id);
    await createApiKey(env, "other@test.io", "free");

    const keys = await getOrgKeys(env, org.id);
    expect(keys.length).toBe(1);
    expect(keys[0].key).toBe(keyPrefix(key.key));
    expect(keys[0].key).not.toBe(key.key);
    expect(keys[0].id).toBeGreaterThan(0);
  });

  it("setSessionOrg/getSessionOrgId round-trip", async () => {
    const owner = await createUser(env, `org-sess-${Date.now()}@test.io`, "pbkdf2:100000$salt$hash", "SS");
    const org = await createOrg(env, owner.id, "Session Org");
    const tokenHash = await sha256Hex("c1-session-token");
    const expiresAt = new Date(Date.now() + 86_400_000).toISOString();
    await createSession(env, tokenHash, owner.id, expiresAt);

    expect(await getSessionOrgId(env, tokenHash)).toBeNull();
    await setSessionOrg(env, tokenHash, org.id);
    expect(await getSessionOrgId(env, tokenHash)).toBe(org.id);
  });
});

describe("org API (C2)", () => {
  const BASE = "https://stackradar.stackradarapp.workers.dev";

  function api(path: string, init: RequestInit = {}) {
    return SELF.fetch(`${BASE}${path}`, init);
  }

  function post(path: string, body: unknown, headers: Record<string, string> = {}) {
    return api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  /** Sign up through the real API and return the `sr_session=...` cookie part. */
  async function signupCookie(email: string, name = "Org Member"): Promise<string> {
    const res = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name });
    expect(res.status).toBe(201);
    const setCookie = res.headers.get("set-cookie") || "";
    expect(setCookie).toContain("sr_session=");
    return setCookie.split(";")[0];
  }

  async function createOrgAs(cookie: string, name: string): Promise<{ id: number; name: string; role: string }> {
    const res = await post("/api/v1/orgs", { name }, { cookie });
    expect(res.status).toBe(201);
    return (await res.json()) as { id: number; name: string; role: string };
  }

  it("POST /api/v1/orgs creates an org owned by the session user", async () => {
    const owner = await signupCookie(`org-api-owner-${Date.now()}@test.io`);
    const res = await post("/api/v1/orgs", { name: "Acme Corp" }, { cookie: owner });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: number; name: string; role: string };
    expect(body.id).toBeGreaterThan(0);
    expect(body.name).toBe("Acme Corp");
    expect(body.role).toBe("owner");
  });

  it("POST /api/v1/orgs rejects an invalid name (400) and no session (401)", async () => {
    const owner = await signupCookie(`org-api-bad-${Date.now()}@test.io`);
    for (const name of ["", "   "]) {
      const res = await post("/api/v1/orgs", { name }, { cookie: owner });
      expect(res.status).toBe(400);
    }
    const anon = await post("/api/v1/orgs", { name: "No Session" });
    expect(anon.status).toBe(401);
  });

  it("GET /api/v1/orgs lists the user's orgs with roles; 401 without a session", async () => {
    const owner = await signupCookie(`org-api-list-${Date.now()}@test.io`);
    const org = await createOrgAs(owner, "Listed Org");
    const res = await api("/api/v1/orgs", { headers: { cookie: owner } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Array<{ org_id: number; name: string; role: string }>;
    const mine = body.find((o) => o.org_id === org.id);
    expect(mine?.name).toBe("Listed Org");
    expect(mine?.role).toBe("owner");
    const anon = await api("/api/v1/orgs");
    expect(anon.status).toBe(401);
  });

  it("invite by email, second user activates, lists members and keys", async () => {
    const ownerEmail = `org-api-invite-${Date.now()}@test.io`;
    const memberEmail = `org-api-invitee-${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, "Owner");
    const member = await signupCookie(memberEmail, "Invitee");
    const org = await createOrgAs(owner, "Invite Inc");

    const invite = await post(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: "member" }, { cookie: owner });
    expect(invite.status).toBe(201);

    const activate = await post(`/api/v1/orgs/${org.id}/activate`, {}, { cookie: member });
    expect(activate.status).toBe(200);
    expect((await activate.json()) as { org_id: number }).toEqual({ org_id: org.id });

    const membersRes = await api(`/api/v1/orgs/${org.id}/members`, { headers: { cookie: member } });
    expect(membersRes.status).toBe(200);
    const members = (await membersRes.json()) as Array<{ user_id: number; email: string; name: string; role: string }>;
    expect(members.some((m) => m.email === ownerEmail && m.role === "owner")).toBe(true);
    expect(members.some((m) => m.email === memberEmail && m.role === "member")).toBe(true);

    const keysRes = await api(`/api/v1/orgs/${org.id}/keys`, { headers: { cookie: member } });
    expect(keysRes.status).toBe(200);

    const me = await api("/api/v1/auth/me", { headers: { cookie: member } });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as { org_id: number | null };
    expect(meBody.org_id).toBe(org.id);
  });

  it("non-members get 403 on members, keys, and activate", async () => {
    const owner = await signupCookie(`org-api-nm-owner-${Date.now()}@test.io`);
    const outsider = await signupCookie(`org-api-nm-out-${Date.now()}@test.io`);
    const org = await createOrgAs(owner, "Closed Org");

    expect((await api(`/api/v1/orgs/${org.id}/members`, { headers: { cookie: outsider } })).status).toBe(403);
    expect((await api(`/api/v1/orgs/${org.id}/keys`, { headers: { cookie: outsider } })).status).toBe(403);
    expect((await post(`/api/v1/orgs/${org.id}/activate`, {}, { cookie: outsider })).status).toBe(403);
  });

  it("a plain member cannot invite (403), the owner can", async () => {
    const ownerEmail = `org-api-mem-owner-${Date.now()}@test.io`;
    const memberEmail = `org-api-mem-member-${Date.now()}@test.io`;
    const targetEmail = `org-api-mem-target-${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, "Owner");
    const member = await signupCookie(memberEmail, "Member");
    const target = await signupCookie(targetEmail, "Target");
    const org = await createOrgAs(owner, "Member Test");

    await post(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: "member" }, { cookie: owner });

    const forbidden = await post(`/api/v1/orgs/${org.id}/members`, { email: targetEmail, role: "member" }, { cookie: member });
    expect(forbidden.status).toBe(403);

    const allowed = await post(`/api/v1/orgs/${org.id}/members`, { email: targetEmail, role: "member" }, { cookie: owner });
    expect(allowed.status).toBe(201);
  });

  it("a key generated with an active org carries org_id and appears in org keys", async () => {
    const ownerEmail = `org-api-key-owner-${Date.now()}@test.io`;
    const memberEmail = `org-api-key-member-${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, "Owner");
    const member = await signupCookie(memberEmail, "Member");
    // Session-gated key minting requires a verified email.
    await verifyAccount(ownerEmail);
    await verifyAccount(memberEmail);
    const org = await createOrgAs(owner, "Key Scoping");
    await post(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: "member" }, { cookie: owner });
    await post(`/api/v1/orgs/${org.id}/activate`, {}, { cookie: member });

    const gen = await post("/api/v1/keys/generate", { tier: "free" }, { cookie: member });
    expect(gen.status).toBe(200);
    const genBody = (await gen.json()) as { data: { key: string; org_id: number | null } };
    expect(genBody.data.org_id).toBe(org.id);

    const keysRes = await api(`/api/v1/orgs/${org.id}/keys`, { headers: { cookie: member } });
    const keys = (await keysRes.json()) as Array<{ key: string }>;
    expect(keys.some((k) => k.key === genBody.data.key.slice(0, 8) + "…")).toBe(true);

    const legacy = await post("/api/v1/keys/generate", { tier: "free" }, { cookie: owner });
    expect(legacy.status).toBe(200);
    const legacyBody = (await legacy.json()) as { data: { org_id: number | null } };
    expect(legacyBody.data.org_id).toBeNull();
  });

  it("invite rejects an unknown email (404) and an invalid role (400)", async () => {
    const owner = await signupCookie(`org-api-404-${Date.now()}@test.io`);
    const org = await createOrgAs(owner, "404 Org");

    const missing = await post(`/api/v1/orgs/${org.id}/members`, { email: "nobody-unknown@nowhere.io", role: "member" }, { cookie: owner });
    expect(missing.status).toBe(404);

    const badRole = await post(`/api/v1/orgs/${org.id}/members`, { email: "nobody-unknown@nowhere.io", role: "superadmin" }, { cookie: owner });
    expect(badRole.status).toBe(400);
  });

  it("all org endpoints require a session (401)", async () => {
    expect((await post("/api/v1/orgs", { name: "X" })).status).toBe(401);
    expect((await api("/api/v1/orgs")).status).toBe(401);
    expect((await api("/api/v1/orgs/1/members")).status).toBe(401);
    expect((await api("/api/v1/orgs/1/keys")).status).toBe(401);
    expect((await post("/api/v1/orgs/1/activate", {})).status).toBe(401);
    expect((await post("/api/v1/orgs/1/members", { email: "a@b.io", role: "member" })).status).toBe(401);
  });
});

describe("visitor enrichment (D1)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ENRICHMENT_MODE=none returns source none with no company", async () => {
    const noneEnv = { ...env, ENRICHMENT_MODE: "none" } as Env;
    const result = await enrichCompany(noneEnv, "198.51.100.42");
    expect(result.source).toBe("none");
    expect(result.company).toBeUndefined();
  });

  it("defaults to none when ENRICHMENT_MODE is unset", async () => {
    const result = await enrichCompany({ ...env, ENRICHMENT_MODE: undefined } as Env, "198.51.100.42");
    expect(result).toEqual({ source: "none" });
  });

  it("rdns resolves a corporate PTR to a company", async () => {
    vi.stubGlobal("fetch", async (url: RequestInfo | URL) => {
      expect(String(url)).toContain("dns.google/resolve");
      expect(String(url)).toContain("type=PTR");
      return new Response(JSON.stringify({ Status: 0, Answer: [{ data: "host.corp.example.com." }] }), { status: 200 });
    });
    const rdnsEnv = { ...env, ENRICHMENT_MODE: "rdns" } as Env;
    const result = await enrichCompany(rdnsEnv, "198.51.100.42");
    expect(result.source).toBe("rdns");
    expect(result.company).toBe("example.com");
  });

  it("rdns returns none for an ISP-style PTR (no fabrication)", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ Status: 0, Answer: [{ data: "c-73-1-2-3.hsd1.ca.comcast.net." }] }), { status: 200 }),
    );
    const result = await enrichCompany({ ...env, ENRICHMENT_MODE: "rdns" } as Env, "198.51.100.42");
    expect(result).toEqual({ source: "none" });
  });

  it("rdns returns none when the PTR lookup fails (never throws)", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    const result = await enrichCompany({ ...env, ENRICHMENT_MODE: "rdns" } as Env, "198.51.100.42");
    expect(result).toEqual({ source: "none" });
  });

  it("rdns returns none for an empty PTR answer", async () => {
    vi.stubGlobal("fetch", async () =>
      new Response(JSON.stringify({ Status: 3 }), { status: 200 }),
    );
    const result = await enrichCompany({ ...env, ENRICHMENT_MODE: "rdns" } as Env, "198.51.100.42");
    expect(result).toEqual({ source: "none" });
  });

  it("provider mode without a URL returns none (no throw)", async () => {
    const result = await enrichCompany(
      { ...env, ENRICHMENT_MODE: "provider", ENRICHMENT_PROVIDER_TOKEN: "test-token" } as Env,
      "198.51.100.42",
    );
    expect(result).toEqual({ source: "none" });
  });

  it("provider mode posts the IP and reads company/domain", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ company: "Acme Corp", domain: "acme.com" }), { status: 200 });
    });
    const providerEnv = {
      ...env,
      ENRICHMENT_MODE: "provider",
      ENRICHMENT_PROVIDER_URL: "http://127.0.0.1:9/enrich",
      ENRICHMENT_PROVIDER_TOKEN: "test-token",
    } as Env;
    const result = await enrichCompany(providerEnv, "198.51.100.42");
    expect(result).toEqual({ company: "Acme Corp", domain: "acme.com", source: "provider" });
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("http://127.0.0.1:9/enrich");
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer test-token");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({ ip: "198.51.100.42" });
  });

  it("provider mode returns none on provider failure", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("boom");
    });
    const providerEnv = {
      ...env,
      ENRICHMENT_MODE: "provider",
      ENRICHMENT_PROVIDER_URL: "http://127.0.0.1:9/enrich",
      ENRICHMENT_PROVIDER_TOKEN: "test-token",
    } as Env;
    const result = await enrichCompany(providerEnv, "198.51.100.42");
    expect(result).toEqual({ source: "none" });
  });

  it("provider mode never calls the provider for a spoofed / sentinel IP", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response("{}", { status: 200 });
    });
    const providerEnv = {
      ...env,
      ENRICHMENT_MODE: "provider",
      ENRICHMENT_PROVIDER_URL: "http://127.0.0.1:9/enrich",
      ENRICHMENT_PROVIDER_TOKEN: "test-token",
    } as Env;
    for (const badIp of ["not-an-ip", "1.2.3", "0.0.0.0", "999.1.1.1"]) {
      const result = await enrichCompany(providerEnv, badIp);
      expect(result).toEqual({ source: "none" });
    }
    expect(calls).toBe(0);
  });

  it("provider mode still enriches a valid private IP", async () => {
    const calls: Array<{ ip: string }> = [];
    vi.stubGlobal("fetch", async (_url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(JSON.parse(init?.body as string) as { ip: string });
      return new Response(JSON.stringify({ company: "Private Co" }), { status: 200 });
    });
    const providerEnv = {
      ...env,
      ENRICHMENT_MODE: "provider",
      ENRICHMENT_PROVIDER_URL: "http://127.0.0.1:9/enrich",
      ENRICHMENT_PROVIDER_TOKEN: "test-token",
    } as Env;
    const result = await enrichCompany(providerEnv, "10.20.30.40");
    expect(result).toEqual({ company: "Private Co", source: "provider" });
    expect(calls).toEqual([{ ip: "10.20.30.40" }]);
  });

  it("identify with a spoofed IP never calls the enrichment provider", async () => {
    await cacheDomain(
      env,
      "spoofed-ip.example.com",
      {
        domain: "spoofed-ip.example.com",
        status: "online",
        tech_count: 1,
        estimated_monthly_spend: "$0 / mo",
        scanned_at: new Date().toISOString(),
      },
      3600,
    );
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response("not found", { status: 404 });
    });
    const providerEnv = {
      ...env,
      ENRICHMENT_MODE: "provider",
      ENRICHMENT_PROVIDER_URL: "http://127.0.0.1:9/enrich",
      ENRICHMENT_PROVIDER_TOKEN: "test-token",
    } as Env;
    for (const badIp of ["not-an-ip", "1.2.3"]) {
      const identify = await handleApi(
        new Request("https://example.com/api/v1/visitor/identify", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": badIp },
          body: JSON.stringify({ domain: "spoofed-ip.example.com", path: "/x" }),
        }),
        providerEnv as unknown as PaymentEnv,
        fakeCtx(),
      );
      expect(identify.status).toBe(200);
      const body = (await identify.json()) as { company: string | null; company_source: string | null };
      expect(body.company_source).toBe("none");
      expect(body.company).toBeNull();
    }
    expect(calls).toBe(0);
  });

  it("identify with a valid private IP still enriches per mode", async () => {
    await cacheDomain(
      env,
      "private-ip.example.com",
      {
        domain: "private-ip.example.com",
        status: "online",
        tech_count: 1,
        estimated_monthly_spend: "$0 / mo",
        scanned_at: new Date().toISOString(),
      },
      3600,
    );
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("http://127.0.0.1:9/enrich")) {
        calls.push((JSON.parse(init?.body as string) as { ip: string }).ip);
        return new Response(JSON.stringify({ company: "Private Co" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });
    const providerEnv = {
      ...env,
      ENRICHMENT_MODE: "provider",
      ENRICHMENT_PROVIDER_URL: "http://127.0.0.1:9/enrich",
      ENRICHMENT_PROVIDER_TOKEN: "test-token",
    } as Env;
    const identify = await handleApi(
      new Request("https://example.com/api/v1/visitor/identify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.20.30.40" },
        body: JSON.stringify({ domain: "private-ip.example.com", path: "/x" }),
      }),
      providerEnv as unknown as PaymentEnv,
      fakeCtx(),
    );
    expect(identify.status).toBe(200);
    const body = (await identify.json()) as { company: string | null; company_source: string | null };
    expect(body.company_source).toBe("provider");
    expect(body.company).toBe("Private Co");
    expect(calls).toEqual(["10.20.30.40"]);
  });

  it("identify stores and returns the company; the feed includes it", async () => {
    await cacheDomain(
      env,
      "enrich-visitor.example.com",
      {
        domain: "enrich-visitor.example.com",
        status: "online",
        tech_count: 1,
        estimated_monthly_spend: "$1,000 / mo",
        scanned_at: new Date().toISOString(),
      },
      3600,
    );
    vi.stubGlobal("fetch", async (url: RequestInfo | URL) => {
      if (String(url).includes("dns.google")) {
        return new Response(JSON.stringify({ Status: 0, Answer: [{ data: "web.corp.example.com." }] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const rdnsEnv = { ...env, ENRICHMENT_MODE: "rdns" } as Env;
    const identify = await handleApi(
      new Request("https://example.com/api/v1/visitor/identify", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.42" },
        body: JSON.stringify({ domain: "enrich-visitor.example.com", path: "/x" }),
      }),
      rdnsEnv as unknown as PaymentEnv,
      fakeCtx(),
    );
    expect(identify.status).toBe(200);
    const idBody = (await identify.json()) as { company: string | null; company_source: string | null };
    expect(idBody.company).toBe("example.com");
    expect(idBody.company_source).toBe("rdns");

    const row = (await env.DB.prepare(
      "SELECT company, company_source FROM visitor_logs WHERE visitor_ip = ? ORDER BY id DESC LIMIT 1",
    ).bind("198.51.100.42").first()) as { company: string | null; company_source: string | null };
    expect(row?.company).toBe("example.com");
    expect(row?.company_source).toBe("rdns");

    const feed = await handleApi(new Request("https://example.com/api/v1/visitor/feed"), rdnsEnv as unknown as PaymentEnv, fakeCtx());
    expect(feed.status).toBe(200);
    const feedBody = (await feed.json()) as { data: Array<{ company: string | null; company_source: string | null }> };
    expect(feedBody.data.some((v) => v.company === "example.com" && v.company_source === "rdns")).toBe(true);
  });
});

import { env, SELF } from "cloudflare:test";
import { describe, it, expect, vi, afterEach } from "vitest";
import { createUser, getUserByEmail } from "../src/lib/db";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";
import { createVerificationToken, sha256Hex } from "../src/lib/auth";

const BASE = "https://stackradar.stackradarapp.workers.dev";

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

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

/**
 * The vitest harness opts into MAILER_SHOW_LINKS=1 (see wrangler.toml
 * `[env.test]`), so the console mailer prints raw verification links and tests
 * can drive the real /api/v1/auth/verify flow. Production deploys use the
 * top-level [vars] where the flag is unset and raw tokens stay redacted.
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

async function emailVerificationCount(email: string): Promise<number> {
  const row = (await env.DB.prepare(
    "SELECT COUNT(*) as c FROM email_verifications ev JOIN users u ON u.id = ev.user_id WHERE u.email = ?",
  )
    .bind(email)
    .first()) as { c: number };
  return row.c;
}

async function signupCookie(email: string, name = "Member"): Promise<string> {
  const res = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name });
  expect(res.status).toBe(201);
  const setCookie = res.headers.get("set-cookie") || "";
  expect(setCookie).toContain("sr_session=");
  return setCookie.split(";")[0];
}

describe("verify resend (accounts)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resend always returns 200 + success for any email (no enumeration)", async () => {
    const unknown = await post("/api/v1/auth/verify/resend", { email: "nobody-resend@nowhere.io" });
    expect(unknown.status).toBe(200);
    expect((await unknown.json()) as { success: boolean }).toEqual({ success: true });

    const email = `resend-known-${Date.now()}@test.io`;
    const signup = await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "K" });
    expect(signup.status).toBe(201);
    const known = await post("/api/v1/auth/verify/resend", { email });
    expect(known.status).toBe(200);
    expect((await known.json()) as { success: boolean }).toEqual({ success: true });
  });

  it("resend mints a fresh 24h token only for an existing unverified account", async () => {
    const email = `resend-uv-${Date.now()}@test.io`;
    await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "UV" });
    const before = await emailVerificationCount(email);

    const token = await withCapturedConsole(async (logged) => {
      const res = await post("/api/v1/auth/verify/resend", { email });
      expect(res.status).toBe(200);
      expect(logged.some((l) => l.includes(`To: ${email}`))).toBe(true);
      return extractVerifyToken(logged);
    });
    expect(token).toMatch(/^[0-9a-f]{64}$/);

    expect(await emailVerificationCount(email)).toBe(before + 1);

    const verify = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${token}`);
    expect(verify.status).toBe(200);
  });

  it("resend is a no-op (still 200) for a verified account and an unknown email", async () => {
    const email = `resend-ver-${Date.now()}@test.io`;
    await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "V" });
    const user = await getUserByEmail(env, email);
    const { token } = await createVerificationToken(env, user!.id);
    await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${token}`);
    expect((await getUserByEmail(env, email))!.email_verified).toBe(1);

    const before = await emailVerificationCount(email);
    await withCapturedConsole(async (logged) => {
      const res = await post("/api/v1/auth/verify/resend", { email });
      expect(res.status).toBe(200);
      expect(logged.some((l) => l.includes(`To: ${email}`))).toBe(false);
    });
    expect(await emailVerificationCount(email)).toBe(before);

    const unknownBefore = await emailVerificationCount("nobody-x@nowhere.io");
    await withCapturedConsole(async (logged) => {
      const res = await post("/api/v1/auth/verify/resend", { email: "nobody-x@nowhere.io" });
      expect(res.status).toBe(200);
      expect(logged.some((l) => l.includes("To: nobody-x@nowhere.io"))).toBe(false);
    });
    expect(await emailVerificationCount("nobody-x@nowhere.io")).toBe(unknownBefore);
  });

  it("resend: 6 rapid calls -> at least one 429 (email-spam throttle)", async () => {
    const ip = "198.51.100.71";
    let saw429 = false;
    for (let i = 0; i < 6; i++) {
      const res = await post("/api/v1/auth/verify/resend", { email: `rl-resend-${i}@test.io` }, { "x-forwarded-for": ip });
      if (res.status === 429) {
        saw429 = true;
        expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
        break;
      }
      expect(res.status).toBe(200);
    }
    expect(saw429).toBe(true);
  });

  it("resend returns 429 when the IP is pre-seeded over the limit", async () => {
    await env.DB.prepare("INSERT INTO rate_limits (scope, count, window_start) VALUES (?, ?, ?)")
      .bind("auth:resend:203.0.113.72", 5, Date.now())
      .run();
    const res = await post("/api/v1/auth/verify/resend", { email: "blocked-resend@test.io" }, { "x-forwarded-for": "203.0.113.72" });
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ error: "Too Many Requests" });
  });

  it("signup via a default-config env never logs the raw token (route-level)", async () => {
    const logged: string[] = [];
    const original = console;
    vi.stubGlobal("console", {
      ...original,
      log: (...args: unknown[]) => { logged.push(args.map(String).join(" ")); },
    });
    try {
      const email = `redact-route-${Date.now()}@test.io`;
      // Simulate the production config: no MAILER_SHOW_LINKS.
      const defaultEnv = { ...env, MAILER_SHOW_LINKS: undefined, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;
      const res = await handleApi(
        new Request(`${BASE}/api/v1/auth/signup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password: "pw-12345678", name: "R" }),
        }),
        defaultEnv,
        fakeCtx(),
      );
      expect(res.status).toBe(201);
      expect(logged.some((l) => l.includes("token=<redacted>"))).toBe(true);
      expect(logged.some((l) => /\/verify\?token=[0-9a-f]{64}/.test(l))).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("email-verified gate on key minting (accounts)", () => {
  it("unverified session: keys/generate and checkout free tier return 403 EMAIL_NOT_VERIFIED", async () => {
    const email = `gate-uv-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);

    const gen = await post("/api/v1/keys/generate", { email: "attacker@evil.io", tier: "free" }, { cookie });
    expect(gen.status).toBe(403);
    expect(await gen.json()).toMatchObject({
      error: "EMAIL_NOT_VERIFIED",
      message: "Verify your email before generating API keys.",
    });

    const checkout = await post("/api/v1/checkout/session", { tier: "free" }, { cookie });
    expect(checkout.status).toBe(403);
    expect(await checkout.json()).toMatchObject({ error: "EMAIL_NOT_VERIFIED" });

    const row = (await env.DB.prepare("SELECT COUNT(*) as c FROM api_keys WHERE user_email = ?")
      .bind(email)
      .first()) as { c: number };
    expect(row.c).toBe(0);
  });

  it("verified session: keys/generate and checkout free tier return 200", async () => {
    const email = `gate-ver-${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    const user = await getUserByEmail(env, email);
    const { token } = await createVerificationToken(env, user!.id);
    const verifyRes = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${token}`);
    expect(verifyRes.status).toBe(200);

    const gen = await post("/api/v1/keys/generate", { tier: "free" }, { cookie });
    expect(gen.status).toBe(200);
    const genBody = (await gen.json()) as { data: { user_email: string } };
    expect(genBody.data.user_email).toBe(email);

    const checkout = await post("/api/v1/checkout/session", { tier: "free" }, { cookie });
    expect(checkout.status).toBe(200);
    const chkBody = (await checkout.json()) as { free_tier: boolean };
    expect(chkBody.free_tier).toBe(true);
  });

  it("no-session legacy body-email key minting is unchanged (200)", async () => {
    const email = `gate-legacy-${Date.now()}@test.io`;
    const gen = await post("/api/v1/keys/generate", { email, tier: "free" });
    expect(gen.status).toBe(200);
    const genBody = (await gen.json()) as { data: { user_email: string } };
    expect(genBody.data.user_email).toBe(email);

    const checkout = await post("/api/v1/checkout/session", { email, tier: "free" });
    expect(checkout.status).toBe(200);
    const chkBody = (await checkout.json()) as { free_tier: boolean };
    expect(chkBody.free_tier).toBe(true);
  });
});

describe("org API duplicate invite + path-id parity (C2)", () => {
  async function createOrgAs(cookie: string, name: string): Promise<{ id: number }> {
    const res = await post("/api/v1/orgs", { name }, { cookie });
    expect(res.status).toBe(201);
    return (await res.json()) as { id: number };
  }

  it("duplicate org invite returns 409 Conflict", async () => {
    const ownerEmail = `org-dup-owner-${Date.now()}@test.io`;
    const memberEmail = `org-dup-member-${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, "Owner");
    await signupCookie(memberEmail, "Member");
    const org = await createOrgAs(owner, "Dup Org");

    const first = await post(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: "member" }, { cookie: owner });
    expect(first.status).toBe(201);

    const dup = await post(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: "member" }, { cookie: owner });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toMatchObject({ error: "Conflict", message: "User is already a member." });
  });

  it("non-numeric org ids return 404 (path-id parity)", async () => {
    const cookie = await signupCookie(`org-parity-${Date.now()}@test.io`, "Owner");
    expect((await api("/api/v1/orgs/abc/members", { headers: { cookie } })).status).toBe(404);
    expect((await api("/api/v1/orgs/abc/keys", { headers: { cookie } })).status).toBe(404);
    expect((await post("/api/v1/orgs/abc/activate", {}, { cookie })).status).toBe(404);
    expect((await post("/api/v1/orgs/abc/members", { email: "x@y.io", role: "member" }, { cookie })).status).toBe(404);
    // Number() would coerce these to integers, but the `^\d+$` route regex must
    // 404 them exactly like the Worker — the Express build uses the same match.
    for (const bad of ["1e3", "0x10", "+5", "1.0"]) {
      expect((await api(`/api/v1/orgs/${bad}/members`, { headers: { cookie } })).status, `${bad} must 404`).toBe(404);
      expect((await api(`/api/v1/orgs/${bad}/keys`, { headers: { cookie } })).status).toBe(404);
      expect((await post(`/api/v1/orgs/${bad}/activate`, {}, { cookie })).status).toBe(404);
      expect((await post(`/api/v1/orgs/${bad}/members`, { email: "x@y.io", role: "member" }, { cookie })).status).toBe(404);
    }
  });
});

describe("verify parity (expired copy + fire-and-forget resend)", () => {
  it("verify with an expired token returns the resend-copy message", async () => {
    const email = `expired-${Date.now()}@test.io`;
    await signupCookie(email, "Expired");
    const user = await getUserByEmail(env, email);
    const expiredToken = "f".repeat(64);
    await env.DB.prepare("INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)")
      .bind(user!.id, await sha256Hex(expiredToken), new Date(Date.now() - 60000).toISOString())
      .run();
    const res = await SELF.fetch(`${BASE}/api/v1/auth/verify?token=${expiredToken}`);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string; message: string };
    expect(json.error).toBe("Expired Token");
    expect(json.message).toBe("Your verification link has expired. Request a new one below.");
  });

  it("resend returns 200 immediately and defers the mailer via waitUntil (parity)", async () => {
    const email = `resend-ff-${Date.now()}@test.io`;
    await post("/api/v1/auth/signup", { email, password: "pw-12345678", name: "FF" });

    // A slow (never-resolving) mailer must not delay the resend response: the
    // Worker must fire-and-forget via waitUntil, matching the Express build.
    const slowMail = new Promise<never>(() => {});
    const mailer = await import("../src/lib/mailer");
    const spy = vi.spyOn(mailer, "sendVerificationEmail").mockReturnValue(slowMail);

    const waited: Array<Promise<unknown>> = [];
    const ctx: ExecutionContext = { waitUntil: (p: Promise<unknown>) => { waited.push(p); } } as unknown as ExecutionContext;
    const envApi = { ...env, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;

    try {
      const res = await Promise.race([
        handleApi(
          new Request(`${BASE}/api/v1/auth/verify/resend`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email }),
          }),
          envApi,
          ctx,
        ),
        new Promise<Response>((_resolve, reject) =>
          setTimeout(() => reject(new Error("resend response was blocked on the slow mailer")), 2000),
        ),
      ]);
      expect(res.status).toBe(200);
      expect(waited.length).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });
});

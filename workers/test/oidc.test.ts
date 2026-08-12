import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { getUserByEmail, createUser } from "../src/lib/db";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";

function oidcEnv(): PaymentEnv {
  return {
    ...env,
    STRIPE_SECRET_KEY: "test",
    OIDC_ISSUER: "https://idp.example.test",
    OIDC_CLIENT_ID: "test-client",
    OIDC_CLIENT_SECRET: "test-secret",
  } as unknown as PaymentEnv;
}

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

function oidcReq(path: string) {
  return new Request(`https://example.com${path}`);
}

/**
 * Stub the global fetch so the code-exchange and userinfo round-trips hit a
 * fake IdP instead of the network. Restores the real fetch when the test ends.
 */
function stubIdp(claims: Record<string, unknown>) {
  const original = globalThis.fetch;
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    seen.push(url);
    if (url.endsWith("/token")) {
      return new Response(JSON.stringify({ access_token: "test_access_token" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.endsWith("/userinfo")) {
      return new Response(JSON.stringify(claims), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected fetch to ${url}`);
  }) as unknown as typeof fetch;
  return {
    restore: () => {
      globalThis.fetch = original;
    },
    seen,
  };
}

async function startSso(): Promise<string> {
  const loginRes = await handleApi(oidcReq("/api/v1/auth/oidc/login"), oidcEnv(), fakeCtx());
  expect(loginRes.status).toBe(302);
  const state = new URL(loginRes.headers.get("location") as string).searchParams.get("state");
  expect(state).toBeTruthy();
  return state as string;
}

describe("OIDC SSO", () => {
  it("returns 501 (or 404) when OIDC is not configured", async () => {
    const unconfigured = { ...env, STRIPE_SECRET_KEY: "test" } as unknown as PaymentEnv;
    const callback = await handleApi(oidcReq("/api/v1/auth/oidc/callback?code=c&state=s"), unconfigured, fakeCtx());
    expect([404, 501]).toContain(callback.status);
    const login = await handleApi(oidcReq("/api/v1/auth/oidc/login"), unconfigured, fakeCtx());
    expect([404, 501]).toContain(login.status);
  });

  it("returns 400 when code or state is missing or mismatched", async () => {
    const missing = await handleApi(oidcReq("/api/v1/auth/oidc/callback"), oidcEnv(), fakeCtx());
    expect(missing.status).toBe(400);

    const noState = await handleApi(oidcReq("/api/v1/auth/oidc/callback?code=abc"), oidcEnv(), fakeCtx());
    expect(noState.status).toBe(400);

    const bogus = await handleApi(oidcReq("/api/v1/auth/oidc/callback?code=abc&state=nope"), oidcEnv(), fakeCtx());
    expect(bogus.status).toBe(400);
  });

  it("creates a user from IdP claims and 302s to /dashboard.html with a session", async () => {
    const idp = stubIdp({ email: "sso@corp.io", name: "SSO User", sub: "sub_1" });
    try {
      const state = await startSso();
      const cbRes = await handleApi(oidcReq(`/api/v1/auth/oidc/callback?code=test_code&state=${state}`), oidcEnv(), fakeCtx());
      expect(cbRes.status).toBe(302);
      expect(cbRes.headers.get("location")).toBe("https://example.com/dashboard.html");
      expect(cbRes.headers.get("set-cookie") || "").toContain("sr_session=");

      const user = await getUserByEmail(env, "sso@corp.io");
      expect(user).not.toBeNull();
      expect(user!.name).toBe("SSO User");
      expect(idp.seen.some((u) => u.endsWith("/token"))).toBe(true);
      expect(idp.seen.some((u) => u.endsWith("/userinfo"))).toBe(true);
    } finally {
      idp.restore();
    }
  });

  it("links an existing account by email without creating a duplicate", async () => {
    await createUser(env, "existing@corp.io", "scrypt:0$0$0", "Existing");
    const count = (await env.DB.prepare("SELECT COUNT(*) as c FROM users WHERE email = ?")
      .bind("existing@corp.io")
      .first()) as { c: number };
    expect(count.c).toBe(1);

    const idp = stubIdp({ email: "existing@corp.io", name: "SSO Name", sub: "sub_2" });
    try {
      const state = await startSso();
      const cbRes = await handleApi(oidcReq(`/api/v1/auth/oidc/callback?code=test_code&state=${state}`), oidcEnv(), fakeCtx());
      expect(cbRes.status).toBe(302);
      expect(cbRes.headers.get("set-cookie") || "").toContain("sr_session=");

      const after = (await env.DB.prepare("SELECT COUNT(*) as c FROM users WHERE email = ?")
        .bind("existing@corp.io")
        .first()) as { c: number };
      expect(after.c).toBe(1);

      const user = await getUserByEmail(env, "existing@corp.io");
      expect(user).not.toBeNull();
      expect(user!.name).toBe("Existing");
    } finally {
      idp.restore();
    }
  });

  it("rejects an IdP that omits a valid email claim (502)", async () => {
    const idp = stubIdp({ name: "No Email", sub: "sub_3" });
    try {
      const state = await startSso();
      const cbRes = await handleApi(oidcReq(`/api/v1/auth/oidc/callback?code=test_code&state=${state}`), oidcEnv(), fakeCtx());
      expect(cbRes.status).toBe(502);
    } finally {
      idp.restore();
    }
  });
});

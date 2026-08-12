import { env } from "cloudflare:test";
import { describe, it, expect, vi, afterEach } from "vitest";
import { handleApi } from "../src/routes";
import type { PaymentEnv } from "../src/lib/payments";
import { createUser } from "../src/lib/db";

/**
 * forgot hardening (Stream B follow-up):
 *  - Email delivery must never diverge the response for a valid account from
 *    the unknown-email 200, otherwise the endpoint becomes an
 *    account-enumeration oracle (valid user -> 500, unknown -> 200).
 *
 * The console mailer's delivery path is `console.log`; stubbing the global log
 * to throw simulates a failing provider (the test and the worker share an
 * isolate, so this reaches the mailer). The route must swallow it and still
 * answer 200. (`vi.mock` is not supported by the pool-workers runtime.)
 */
function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

function forgotReq(email: string, ip: string): Request {
  return new Request("https://stackradar.stackradarapp.workers.dev/api/v1/auth/forgot", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ email }),
  });
}

describe("forgot enumeration parity (mailer failure)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("a throwing mailer is swallowed: forgot still returns 200 for a valid verified user", async () => {
    const email = `forgot-mailer-${Date.now()}@test.io`;
    const user = await createUser(env, email, "pbkdf2:100000$salt$hash", "M");
    await env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(user.id).run();

    const original = console;
    vi.stubGlobal("console", {
      log: () => {
        throw new Error("smtp provider unavailable (test stub)");
      },
      error: (...args: unknown[]) => original.error(...args),
      warn: (...args: unknown[]) => original.warn(...args),
      info: (...args: unknown[]) => original.info(...args),
      debug: (...args: unknown[]) => original.debug(...args),
    });
    try {
      const res = await handleApi(forgotReq(email, "198.51.100.91"), env as unknown as PaymentEnv, fakeCtx());
      expect(res.status).toBe(200);
      expect((await res.json()) as { success: boolean }).toEqual({ success: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("forgot still returns 200 for an unknown email while the mailer is throwing", async () => {
    const original = console;
    vi.stubGlobal("console", {
      log: () => {
        throw new Error("smtp provider unavailable (test stub)");
      },
      error: (...args: unknown[]) => original.error(...args),
      warn: (...args: unknown[]) => original.warn(...args),
      info: (...args: unknown[]) => original.info(...args),
      debug: (...args: unknown[]) => original.debug(...args),
    });
    try {
      const res = await handleApi(forgotReq("nobody@unknown.io", "198.51.100.92"), env as unknown as PaymentEnv, fakeCtx());
      expect(res.status).toBe(200);
      expect((await res.json()) as { success: boolean }).toEqual({ success: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

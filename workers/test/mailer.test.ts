import { describe, it, expect, vi, afterEach } from "vitest";
import {
  sendMail,
  sendVerificationEmail,
  sendPasswordResetEmail,
  type MailerEnv,
} from "../src/lib/mailer";

function cfg(overrides: Partial<MailerEnv> = {}): MailerEnv {
  return overrides as MailerEnv;
}

describe("mailer", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("logs the message and returns sent for the console provider", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await sendMail(cfg({ MAILER: "console" }), {
        to: "dev@stackradar.io",
        subject: "Hello",
        text: "Body text",
      });
      expect(result).toEqual({ sent: true, provider: "console" });
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("dev@stackradar.io"));
      expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("Body text"));
    } finally {
      logSpy.mockRestore();
    }
  });

  it("defaults to the console provider when MAILER is unset", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await sendMail(cfg(), { to: "dev@stackradar.io", subject: "Hello", text: "Body" });
      expect(result).toEqual({ sent: true, provider: "console" });
    } finally {
      logSpy.mockRestore();
    }
  });

  it("returns unconfigured for resend without a key without throwing", async () => {
    const result = await sendMail(cfg({ MAILER: "resend" }), {
      to: "dev@stackradar.io",
      subject: "Hello",
      text: "Body",
    });
    expect(result).toEqual({ sent: false, provider: "unconfigured" });
  });

  it("POSTs to resend and returns sent on 2xx", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response("ok", { status: 200 });
    });

    const result = await sendMail(
      cfg({ MAILER: "resend", RESEND_API_KEY: "re_test", MAILER_FROM: "StackRadar <no-reply@stackradar.io>" }),
      { to: "dev@stackradar.io", subject: "Hello", text: "Body", html: "<p>Body</p>" },
    );

    expect(result).toEqual({ sent: true, provider: "resend" });
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe("https://api.resend.com/emails");
    expect(calls[0].init?.method).toBe("POST");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer re_test");
    expect(JSON.parse(calls[0].init?.body as string)).toEqual({
      from: "StackRadar <no-reply@stackradar.io>",
      to: "dev@stackradar.io",
      subject: "Hello",
      text: "Body",
      html: "<p>Body</p>",
    });
  });

  it("returns sent:false on resend failure without throwing", async () => {
    vi.stubGlobal("fetch", async () => new Response("nope", { status: 429 }));
    const result = await sendMail(cfg({ MAILER: "resend", RESEND_API_KEY: "re_test" }), {
      to: "dev@stackradar.io",
      subject: "Hello",
      text: "Body",
    });
    expect(result).toEqual({ sent: false, provider: "resend" });
  });

  it("sendVerificationEmail builds the /verify?token= link with the origin", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await sendVerificationEmail(cfg({ MAILER: "console", MAILER_SHOW_LINKS: "1" }), {
        to: "dev@stackradar.io",
        token: "verify-token-123",
        origin: "https://stackradar.io",
      });
      expect(result).toEqual({ sent: true, provider: "console" });
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("https://stackradar.io/verify?token=verify-token-123"),
      );
    } finally {
      logSpy.mockRestore();
    }
  });

  it("sendPasswordResetEmail builds the /reset?token= link with the origin", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const result = await sendPasswordResetEmail(cfg({ MAILER: "console", MAILER_SHOW_LINKS: "1" }), {
        to: "dev@stackradar.io",
        token: "reset-token-456",
        origin: "https://stackradar.io",
      });
      expect(result).toEqual({ sent: true, provider: "console" });
      expect(logSpy).toHaveBeenCalledWith(
        expect.stringContaining("https://stackradar.io/reset?token=reset-token-456"),
      );
    } finally {
      logSpy.mockRestore();
    }
  });

  it("console provider redacts raw 64-hex tokens by default (production-safe)", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const token = "a".repeat(64);
      const result = await sendVerificationEmail(cfg({ MAILER: "console" }), {
        to: "dev@stackradar.io",
        token,
        origin: "https://stackradar.io",
      });
      expect(result).toEqual({ sent: true, provider: "console" });
      const logged = logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(logged).toContain("token=<redacted>");
      expect(logged).not.toContain(token);
      expect(logged).not.toContain(`verify?token=${token}`);
    } finally {
      logSpy.mockRestore();
    }
  });

  it("MAILER_SHOW_LINKS=1 prints the full body including the raw token link", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const token = "b".repeat(64);
      const result = await sendPasswordResetEmail(cfg({ MAILER: "console", MAILER_SHOW_LINKS: "1" }), {
        to: "dev@stackradar.io",
        token,
        origin: "https://stackradar.io",
      });
      expect(result).toEqual({ sent: true, provider: "console" });
      const logged = logSpy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(logged).toContain(`reset?token=${token}`);
      expect(logged).not.toContain("token=<redacted>");
    } finally {
      logSpy.mockRestore();
    }
  });
});

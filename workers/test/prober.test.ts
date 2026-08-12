import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { isSafeDomain, normalizeDomain, analyzeDomain, evaluateSecurity } from "../src/lib/prober";

describe("prober", () => {
  it("validates SSRF safety", () => {
    expect(isSafeDomain("stripe.com")).toBe(true);
    expect(isSafeDomain("127.0.0.1")).toBe(false);
    expect(isSafeDomain("localhost")).toBe(false);
  });

  it("normalizes domains", () => {
    expect(normalizeDomain("HTTPS://WWW.VERCEL.COM/pricing")).toBe("vercel.com");
  });

  it("analyzes a domain with a fallback result on network failure", async () => {
    const result = await analyzeDomain(env, "example.com");
    expect(result.domain).toBe("example.com");
    expect(result.security_audit).toBeDefined();
    expect(typeof result.response_time_ms).toBe("number");
  });

  it("does not fabricate decision-maker contact emails", async () => {
    const result = await analyzeDomain(env, "example.com");
    expect(result).not.toHaveProperty("contact_emails");
  });

  it("security audit is labeled as header inspection", () => {
    const audit = evaluateSecurity({}, null);
    expect(audit.assessment_type).toBe("header_inspection");
    expect(audit.label).toContain("header inspection");
  });
});

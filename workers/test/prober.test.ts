import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { isSafeDomain, normalizeDomain, analyzeDomain, evaluateSecurity, computeBudgetModel } from "../src/lib/prober";

describe("prober", () => {
  it("validates SSRF safety", () => {
    expect(isSafeDomain("stripe.com")).toBe(true);
    expect(isSafeDomain("127.0.0.1")).toBe(false);
    expect(isSafeDomain("localhost")).toBe(false);
  });

  it("normalizes domains", () => {
    expect(normalizeDomain("HTTPS://WWW.VERCEL.COM/pricing")).toBe("vercel.com");
  });

  it("normalizeDomain strips ports", () => {
    expect(normalizeDomain("example.com:8443")).toBe("example.com");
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

  it("cached result exposes data age and next refresh time", async () => {
    await analyzeDomain(env, "example.com"); // fresh scan, cache miss
    const second = await analyzeDomain(env, "example.com"); // cache hit
    expect(second.cached).toBe(true);
    expect(typeof second.data_age_ms).toBe("number");
    expect(new Date(second.next_refresh_at) > new Date(second.scanned_at)).toBe(true);
  });

  it("security audit is labeled as header inspection", () => {
    const audit = evaluateSecurity({}, null);
    expect(audit.assessment_type).toBe("header_inspection");
    expect(audit.label).toContain("header inspection");
  });

  it("budget estimate carries a transparent model + disclaimer", () => {
    const low = computeBudgetModel([{ name: "Next.js", estimated_cost: 200 }]);
    expect(low.estimated_total_usd).toBe(200);
    expect(low.tier).toBe("Bootstrap (<$800/mo)");
    expect(low.method).toBe("catalog_estimate");
    expect(low.confidence).toBe("low");
    expect(low.disclaimer).toContain("estimate");

    const high = computeBudgetModel(
      Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, estimated_cost: 1000 })),
    );
    expect(high.confidence).toBe("high");
  });
});

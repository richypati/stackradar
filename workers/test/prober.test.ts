import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { isSafeDomain, normalizeDomain, analyzeDomain, evaluateSecurity, computeBudgetModel, isStaleCachedResult } from "../src/lib/prober";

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
    expect(low.tier).toBe("Fingerprint estimate — not verified spend");
    expect(low.method).toBe("catalog_estimate");
    expect(low.confidence).toBe("low");
    expect(low.disclaimer).toContain("NOT a verified spend figure");

    const high = computeBudgetModel(
      Array.from({ length: 15 }, (_, i) => ({ name: `T${i}`, estimated_cost: 1000 })),
    );
    expect(high.confidence).toBe("high");
  });

  it("never prints a lead-rank band like the old Growth/Enterprise tiers", () => {
    // The old "Growth ($800-3k)" bucket misranked every domain into the same
    // mid tier and read as verified spend. It must be gone from the tier label.
    for (const total of [200, 800, 1200, 4800, 12000]) {
      const sigs = Array.from({ length: 4 }, (_, i) => ({ name: `T${i}`, estimated_cost: total / 4 }));
      const model = computeBudgetModel(sigs);
      expect(model.tier).not.toMatch(/Growth|Enterprise|Bootstrap/);
      expect(model.tier).toContain("not verified spend");
    }
  });

  it("does not claim high confidence on a thin (2-5 signature) result", () => {
    for (const n of [2, 3, 4, 5]) {
      const sigs = Array.from({ length: n }, (_, i) => ({ name: `T${i}`, estimated_cost: 500 }));
      const model = computeBudgetModel(sigs);
      expect(model.confidence).not.toBe("high");
      expect(["low", "medium"]).toContain(model.confidence);
    }
  });

  it("high confidence requires a substantial signature set", () => {
    const medium = computeBudgetModel(Array.from({ length: 6 }, (_, i) => ({ name: `T${i}`, estimated_cost: 500 })));
    expect(medium.confidence).toBe("medium");
    const high = computeBudgetModel(Array.from({ length: 15 }, (_, i) => ({ name: `T${i}`, estimated_cost: 500 })));
    expect(high.confidence).toBe("high");
  });

  it("a shallow single-category stack stays low even with several hits (evidence-weighted)", () => {
    // Five framework hits in ONE category, each low-confidence evidence. Raw
    // count says medium; evidence-weighted component depth says low.
    const shallow = computeBudgetModel([
      { name: "React", category: "Frontend Framework", confidence: "low", estimated_cost: 0 },
      { name: "Vue.js", category: "Frontend Framework", confidence: "low", estimated_cost: 0 },
      { name: "Angular", category: "Frontend Framework", confidence: "low", estimated_cost: 0 },
      { name: "Svelte", category: "Frontend Framework", confidence: "low", estimated_cost: 0 },
      { name: "Preact", category: "Frontend Framework", confidence: "low", estimated_cost: 0 },
    ]);
    expect(shallow.confidence).toBe("low");
  });

  it("multi-category component depth with strong evidence reaches high", () => {
    const deep = computeBudgetModel([
      { name: "Next.js", category: "Web Framework", confidence: "high", estimated_cost: 200 },
      { name: "Cloudflare", category: "CDN & Security", confidence: "high", estimated_cost: 600 },
      { name: "Stripe", category: "Payment Processor", confidence: "high", estimated_cost: 1500 },
      { name: "Contentful", category: "CMS / Headless", confidence: "high", estimated_cost: 450 },
      { name: "PostgreSQL", category: "Database", confidence: "medium", estimated_cost: 0 },
    ]);
    // evidence = 3+3+3+3+2 = 14 >= 12, coverage = 5 >= 4 → high.
    expect(deep.confidence).toBe("high");
  });

  it("detects pre-honesty cached results as stale so the fix is not masked by cache", () => {
    expect(isStaleCachedResult({ budget_tier: "Growth ($800–$3,000/mo)" })).toBe(true);
    expect(isStaleCachedResult({ budget_tier: "Enterprise ($3,000+/mo)" })).toBe(true);
    expect(isStaleCachedResult({ budget_tier: "Bootstrap (<$800/mo)" })).toBe(true);
    expect(isStaleCachedResult({ budget_tier: "Fingerprint estimate — not verified spend" })).toBe(false);
    expect(isStaleCachedResult({})).toBe(false);
    expect(isStaleCachedResult(null)).toBe(false);
  });
});

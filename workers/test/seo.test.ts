import { describe, it, expect } from "vitest";
import { escapeHTML, generateBadgeSVG, generateReportHTML } from "../src/lib/seo";

describe("seo", () => {
  it("escapes HTML entities", () => {
    const safe = escapeHTML('<script>alert("xss")</script>');
    expect(safe.includes("<script>")).toBe(false);
    expect(safe.includes("&lt;script&gt;")).toBe(true);
  });

  it("generates a valid SVG badge", () => {
    const svg = generateBadgeSVG("stripe.com", "A+", 92, 40);
    expect(svg.trim().startsWith("<svg")).toBe(true);
  });

  it("generates a report page for a domain", () => {
    const analysis = {
      domain: "stripe.com", server_header: "nginx", tech_stack: [],
      security_audit: { grade: "A+", score: 92, checks: [] },
      response_time_ms: 40, status: "online", analyzed_at: new Date().toISOString(),
      tech_count: 0, estimated_monthly_spend: "$200 / mo", budget_tier: "Growth",
    };
    const html = generateReportHTML(analysis, "https://x.workers.dev");
    expect(html.includes("stripe.com")).toBe(true);
    expect(html.includes("StackRadar")).toBe(true);
  });
});

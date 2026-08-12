import { describe, it, expect } from "vitest";
import { generateReportHTML, generateSitemapXML, generateRSSXML } from "../src/lib/seo";

const analysis = {
  domain: "stripe.com", server_header: "nginx", tech_stack: [{ name: "React", category: "Frontend Framework" }],
  security_audit: { grade: "A+", score: 92, checks: [] },
  response_time_ms: 40, status: "online", analyzed_at: new Date().toISOString(),
  tech_count: 1, estimated_monthly_spend: "$200 / mo", budget_tier: "Growth",
};

describe("seo report", () => {
  it("includes structured data fields in the report JSON-LD", () => {
    const html = generateReportHTML(analysis, "https://stackradar.stackradarapp.workers.dev");
    expect(html).toContain('"@type": "TechArticle"');
    expect(html).toContain('"datePublished"');
    expect(html).toContain('"publisher"');
    expect(html).toContain('twitter:card');
    expect(html).toContain('og:image');
  });

  it("uses the provided origin in the sitemap", () => {
    const xml = generateSitemapXML("https://stackradar.stackradarapp.workers.dev");
    expect(xml).toContain("https://stackradar.stackradarapp.workers.dev");
  });

  it("uses the provided origin in the feed", () => {
    const xml = generateRSSXML("https://stackradar.stackradarapp.workers.dev");
    expect(xml).toContain("https://stackradar.stackradarapp.workers.dev");
  });

  it("report metadata is honest header-inspection copy (I6)", () => {
    const html = generateReportHTML(analysis, "https://stackradar.stackradarapp.workers.dev");
    expect(html).not.toContain("SSL security grade");
    expect(html).not.toContain("Security Grade:");
    expect(html).not.toContain("security inspection");
    expect(html).toContain("HTTP security header inspection");
    expect(html).toContain("HTTP Header Check:");
    expect(html).toContain("Technology Stack & HTTP Header Check");
  });

  it("RSS feed title is honest header-check wording (I6)", () => {
    const xml = generateRSSXML("https://stackradar.stackradarapp.workers.dev");
    expect(xml).toContain("Tech Stack &amp; HTTP Header Check:");
    expect(xml).not.toContain("SSL Security Audit");
  });
});

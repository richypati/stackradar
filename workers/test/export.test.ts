import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { handleApi } from "../src/routes";
import { createApiKey, type ApiKeyRecord } from "../src/lib/db";
import { toCsv, type ExportAnalysisRow } from "../src/lib/seo";
import type { PaymentEnv } from "../src/lib/payments";

const BASE = "https://stackradar.stackradarapp.workers.dev";
const EXPORT_HEADER = "domain,status,http_status,response_time_ms,tech_count,total_cost_usd,security_grade,server_header,scanned_at";

function fakeCtx(): ExecutionContext {
  return { waitUntil: () => {} } as unknown as ExecutionContext;
}

async function seedCached(domain: string, scannedAt: string, overrides: Record<string, unknown> = {}) {
  const analysis = {
    domain,
    status: "ok",
    http_status: 200,
    response_time_ms: 88,
    tech_stack: [],
    tech_count: 3,
    estimated_monthly_spend: "$1,200 / mo",
    budget_tier: "Growth",
    total_cost_usd: 12.5,
    budget_model: {},
    security_audit: { grade: "A+", score: 90, checks: [] },
    server_header: "nginx, Inc.",
    analyzed_at: scannedAt,
    cached: true,
    data_age_ms: 0,
    scanned_at: scannedAt,
    next_refresh_at: new Date(new Date(scannedAt).getTime() + 86_400_000).toISOString(),
    ...overrides,
  };
  await env.DB.prepare(
    "INSERT OR REPLACE INTO domain_cache (domain, data, updated_at, expires_at) VALUES (?, ?, ?, ?)"
  )
    .bind(domain, JSON.stringify(analysis), new Date().toISOString(), new Date(Date.now() + 86_400_000).toISOString())
    .run();
}

function getExport(path: string, headers?: Record<string, string>) {
  return handleApi(new Request(`${BASE}${path}`, { headers }), env as unknown as PaymentEnv, fakeCtx());
}

describe("toCsv (seo)", () => {
  it("emits the column header and one RFC-style row per analysis", () => {
    const rows: ExportAnalysisRow[] = [
      {
        domain: "vercel.com",
        status: "ok",
        http_status: 200,
        response_time_ms: 88,
        tech_count: 3,
        total_cost_usd: 12.5,
        security_grade: "A+",
        server_header: "nginx, \"v1.0\"",
        scanned_at: "2026-08-11T00:00:00.000Z",
      },
    ];
    const csv = toCsv(rows);
    expect(csv.split("\r\n")[0]).toBe(EXPORT_HEADER);
    expect(csv).toContain('"nginx, ""v1.0"""');
    expect(csv).toContain("vercel.com");
  });

  it("returns just the header for an empty result set", () => {
    expect(toCsv([])).toBe(EXPORT_HEADER);
  });

  it("neutralizes formula-injection values starting with =, +, -, or @ (I5)", () => {
    const rows: ExportAnalysisRow[] = [
      {
        domain: "=SUM(A1)",
        status: "ok",
        http_status: 200,
        response_time_ms: 1,
        tech_count: 0,
        total_cost_usd: 0,
        security_grade: "",
        server_header: "+cmd|calc!A0",
        scanned_at: "2026-08-11T00:00:00.000Z",
      },
      {
        domain: "-minus.example.com",
        status: "ok",
        http_status: 200,
        response_time_ms: 1,
        tech_count: 0,
        total_cost_usd: 0,
        security_grade: "",
        server_header: "@import url()",
        scanned_at: "2026-08-11T00:00:00.000Z",
      },
    ];
    const csv = toCsv(rows);
    expect(csv).toContain("'=SUM(A1)");
    expect(csv).toContain("'+cmd|calc!A0");
    expect(csv).toContain("'@import url()");
    expect(csv).toContain("'-minus.example.com");
  });
});

describe("export/analyses", () => {
  it("returns CSV of cached analyses for a valid key", async () => {
    const key: ApiKeyRecord = await createApiKey(env, "exporter@test.io", "free");
    await seedCached("vercel.com", new Date().toISOString());
    const res = await getExport(`/api/v1/export/analyses?key=${key.key}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain('attachment; filename="stackradar-analyses.csv"');
    const csv = await res.text();
    expect(csv.startsWith(EXPORT_HEADER)).toBe(true);
    expect(csv).toContain("vercel.com");
  });

  it("sandbox fallback (no key) returns the cached analyses", async () => {
    await seedCached("sandbox-export.example.com", new Date().toISOString());
    const res = await getExport("/api/v1/export/analyses");
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toContain("sandbox-export.example.com");
  });

  it("rejects an invalid key with 401", async () => {
    const res = await getExport("/api/v1/export/analyses?key=sr_live_bogus_0000");
    expect(res.status).toBe(401);
  });

  it("quotes fields containing commas and embedded quotes", async () => {
    await seedCached("quoted-export.example.com", new Date().toISOString(), { server_header: 'nginx, "v1.0"' });
    const res = await getExport("/api/v1/export/analyses");
    const csv = await res.text();
    expect(csv).toContain('"nginx, ""v1.0"""');
  });

  it("prefixes formula-injection values in the exported CSV (I5)", async () => {
    await seedCached("=evil.example.com", new Date().toISOString(), { server_header: "=cmd|calc!A0" });
    const res = await getExport("/api/v1/export/analyses");
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toContain("'=cmd|calc!A0");
    expect(csv).toContain("'=evil.example.com");
  });

  it("since filters out rows scanned before the cutoff", async () => {
    await seedCached("export-recent.example.com", new Date().toISOString());
    await seedCached("export-old.example.com", "2025-01-01T00:00:00.000Z");
    const res = await getExport("/api/v1/export/analyses?since=2026-01-01T00:00:00.000Z");
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).toContain("export-recent.example.com");
    expect(csv).not.toContain("export-old.example.com");
  });
});

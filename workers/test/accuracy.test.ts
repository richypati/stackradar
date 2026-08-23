import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { analyzeDomain } from "../src/lib/prober";
import { scoreDomain, aggregate } from "../../lib/scoring";
import fixturesRaw from "./fixtures/known-sites.json?raw";

// Injected at bundle time from vitest.config.ts (process.env is empty inside the
// Workers sandbox, so the flag is resolved in the Node-side config loader).
declare const __CI_SKIP_NETWORK__: boolean;

// Fixture note: github.com is intentionally absent from the live known-sites
// fixture — its real stack is client-rendered and not reliably present in the
// server HTML slice the prober captures, so an expected set would be flaky. The
// GitHub Pages signature is hostname-gated to *.github.io, so github.com no
// longer mis-detects as its own Pages product (see signatures.test.ts).

interface Fixtures {
  [domain: string]: string[];
}

interface DomainReport {
  domain: string;
  expected: string[];
  detected: string[];
  missed: string[];
  falsePositives: string[];
  precision: number;
  recall: number;
}

interface HarnessSummary {
  reports: DomainReport[];
  matched: number;
  detectedCount: number;
  expectedCount: number;
  passedDomains: number;
  precision: number;
  recall: number;
}

const fixtures = JSON.parse(fixturesRaw) as Fixtures;

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

let runPromise: Promise<HarnessSummary> | null = null;

async function runFixtures(): Promise<HarnessSummary> {
  if (runPromise) return runPromise;
  runPromise = runFixturesUncached();
  return runPromise;
}

async function runFixturesUncached(): Promise<HarnessSummary> {
  const reports: DomainReport[] = [];

  for (const [domain, expected] of Object.entries(fixtures)) {
    const r = await analyzeDomain(env, domain, true);
    const detected = r.tech_stack.map((t) => t.name);
    // Shared scoring math (lib/scoring.js) — identical to the 200-domain
    // benchmark runner and the CI regression gate. No divergent precision/recall.
    const s = scoreDomain(expected, detected);
    reports.push({
      domain,
      expected,
      detected,
      missed: expected.filter((t) => !new Set(detected).has(t)),
      falsePositives: detected.filter((t) => !new Set(expected).has(t)),
      precision: s.precision,
      recall: s.recall,
    });
  }

  const agg = aggregate(
    reports.map((r) => ({
      matched: r.expected.length - r.missed.length,
      expected: r.expected.length,
      detected: r.detected.length,
      falsePositives: r.falsePositives.length,
    })),
  );

  return {
    reports,
    matched: agg.totalMatched,
    detectedCount: agg.totalDetected,
    expectedCount: agg.totalExpected,
    passedDomains: reports.filter((r) => r.missed.length === 0).length,
    precision: agg.precision,
    recall: agg.recall,
  };
}

function printSummary(summary: HarnessSummary): void {
  for (const r of summary.reports) {
    const flags: string[] = [];
    if (r.missed.length) flags.push(`MISSED: ${r.missed.join(", ")}`);
    if (r.falsePositives.length) flags.push(`FP: ${r.falsePositives.join(", ")}`);
    console.log(
      `  [${r.domain}] ${pct(r.recall)} recall / ${pct(r.precision)} precision (${r.detected.length} detected)${flags.length ? ` | ${flags.join(" | ")}` : ""}`,
    );
  }

  console.log(
    `  ---- aggregate: ${summary.passedDomains}/${summary.reports.length} domains passed | precision ${pct(summary.precision)} (${summary.matched}/${summary.detectedCount}) | recall ${pct(summary.recall)} (${summary.matched}/${summary.expectedCount})`,
  );
}

function printFPLeaderboard(reports: DomainReport[]): void {
  const fpCounts = new Map<string, number>();
  for (const r of reports) {
    for (const tech of r.falsePositives) {
      fpCounts.set(tech, (fpCounts.get(tech) ?? 0) + 1);
    }
  }
  const sorted = [...fpCounts.entries()].sort((a, b) => b[1] - a[1]);
  console.log("  ---- false-positive leaderboard (signature name: fp count across fixtures)");
  for (const [name, count] of sorted) {
    console.log(`    ${name}: ${count}`);
  }
}

describe.skipIf(__CI_SKIP_NETWORK__)("accuracy harness against known sites", () => {
  it(
    "detects expected tech on known fixtures",
    async () => {
      const summary = await runFixtures();

      console.log("accuracy harness: per-domain precision/recall");
      printSummary(summary);
      printFPLeaderboard(summary.reports);

      for (const r of summary.reports) {
        for (const tech of r.expected) {
          expect(r.detected, `${r.domain}: expected "${tech}" but not detected`).toContain(tech);
        }
      }
    },
    300_000,
  );

  it(
    "catalog precision meets the bar",
    async () => {
      const summary = await runFixtures();
      expect(summary.precision).toBeGreaterThanOrEqual(0.5);
      expect(summary.recall).toBeGreaterThanOrEqual(0.9);
    },
    300_000,
  );
});

import { describe, it, expect } from "vitest";
import { env } from "cloudflare:test";
import { analyzeDomain } from "../src/lib/prober";
import fixturesRaw from "./fixtures/known-sites.json?raw";

// Injected at bundle time from vitest.config.ts (process.env is empty inside the
// Workers sandbox, so the flag is resolved in the Node-side config loader).
declare const __CI_SKIP_NETWORK__: boolean;

// Fixture note (known quirk, kept deliberately): github.com expects "GitHub Pages"
// because the catalog's GitHub Pages signature matches the `server: GitHub.com`
// header that GitHub's own site sends. Semantically odd, but a stable, real
// detection the harness is meant to exercise.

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

const fixtures = JSON.parse(fixturesRaw) as Fixtures;

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function printSummary(reports: DomainReport[]): void {
  let matched = 0;
  let detectedCount = 0;
  let expectedCount = 0;
  let passedDomains = 0;

  for (const r of reports) {
    matched += r.expected.length - r.missed.length;
    detectedCount += r.detected.length;
    expectedCount += r.expected.length;
    if (r.missed.length === 0) passedDomains += 1;

    const flags: string[] = [];
    if (r.missed.length) flags.push(`MISSED: ${r.missed.join(", ")}`);
    if (r.falsePositives.length) flags.push(`FP: ${r.falsePositives.join(", ")}`);
    console.log(
      `  [${r.domain}] ${pct(r.recall)} recall / ${pct(r.precision)} precision (${r.detected.length} detected)${flags.length ? ` | ${flags.join(" | ")}` : ""}`,
    );
  }

  const precision = detectedCount ? matched / detectedCount : 0;
  const recall = expectedCount ? matched / expectedCount : 0;
  console.log(
    `  ---- aggregate: ${passedDomains}/${reports.length} domains passed | precision ${pct(precision)} (${matched}/${detectedCount}) | recall ${pct(recall)} (${matched}/${expectedCount})`,
  );
}

describe.skipIf(__CI_SKIP_NETWORK__)("accuracy harness against known sites", () => {
  it(
    "detects expected tech on known fixtures",
    async () => {
      const reports: DomainReport[] = [];

      for (const [domain, expected] of Object.entries(fixtures)) {
        const r = await analyzeDomain(env, domain, true);
        const detected = r.tech_stack.map((t) => t.name);
        const expectedSet = new Set(expected);
        const detectedSet = new Set(detected);
        const matchedCount = expected.filter((t) => detectedSet.has(t)).length;
        reports.push({
          domain,
          expected,
          detected,
          missed: expected.filter((t) => !detectedSet.has(t)),
          falsePositives: detected.filter((t) => !expectedSet.has(t)),
          precision: detected.length ? matchedCount / detected.length : 0,
          recall: matchedCount / expected.length,
        });
      }

      console.log("accuracy harness: per-domain precision/recall");
      printSummary(reports);

      for (const r of reports) {
        for (const tech of r.expected) {
          expect(r.detected, `${r.domain}: expected "${tech}" but not detected`).toContain(tech);
        }
      }
    },
    300_000,
  );
});

#!/usr/bin/env node
/**
 * Public accuracy/coverage benchmark (the go/no-go decider).
 *
 * Runs the live prober against a FIXED, auditable 200-domain sample and scores
 * it against a curated ground-truth expectations file. Reports coverage,
 * precision, recall, and a false-positive rate — not just recall. Re-running on
 * the same sample reproduces the same numbers (results are cached to
 * .scratch/benchmark-results.json; pass --force to re-probe).
 *
 * Methodology (public, see docs/BENCHMARK.md):
 *  - Sample: a fixed 200-domain list in scripts/benchmark-sample.json (public,
 *    reproducible; not hand-picked for the demo).
 *  - Ground truth: per-domain expected technologies curated from public vendor
 *    documentation and observed response headers/HTML (scripts/benchmark-ground-truth.json).
 *    Where the expected set is uncertain a domain is marked "skipped" so it
 *    never penalizes the numbers.
 *  - Metrics (per domain + aggregate):
 *      coverage    = fraction of sample domains that produced a detection
 *      recall      = detected∩expected / expected  (what we found that was real)
 *      precision   = detected∩expected / detected  (of what we emitted, how much was real)
 *      false-pos   = aggregate false positives / aggregate detections
 *      F1          = harmonic mean of precision + recall
 *
 * Usage:
 *   node scripts/benchmark_200.js              # run (uses cache), print report
 *   node scripts/benchmark_200.js --force      # re-probe every domain
 *   node scripts/benchmark_200.js --out OUTBOX # write report to a path
 *   node scripts/benchmark_200.js --gate       # enforce the release gate (exit != 0 on breach)
 *   node scripts/benchmark_200.js --gate-fp 15 --gate-recall-prospecting 70
 *     # override the gate bars: max FP rate % (default 15) and min prospecting
 *     # recall % (default 70, the customer's bar). --gate implies these.
 *
 * The gate (QA): the published page stays the scoreboard, but the same command
 * now also returns a verdict. Exit code 0 = bars met; non-zero = a customer bar
 * is missed (blocks shipping). Shared scoring math lives in lib/scoring.js so
 * the scoreboard, the live vitest harness, and CI cannot drift apart.
 */
const fs = require("fs");
const path = require("path");
const { analyzeDomain } = require("../lib/prober");
const { scoreDomain, aggregate, gateVerdict } = require("../lib/scoring");

const ROOT = path.join(__dirname, "..");
const SAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "benchmark-sample.json"), "utf8"));
const RAW_GROUND_TRUTH = JSON.parse(
  fs.readFileSync(path.join(ROOT, "scripts", "benchmark-ground-truth.json"), "utf8"),
);
const GROUND_TRUTH = RAW_GROUND_TRUTH.ground_truth || RAW_GROUND_TRUTH;
const CACHE_DIR = path.join(ROOT, ".scratch");
const CACHE_FILE = path.join(CACHE_DIR, "benchmark-results.json");

const force = process.argv.includes("--force");
const gateEnabled = process.argv.includes("--gate");
const outIdx = process.argv.indexOf("--out");
const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : null;
const jsonIdx = process.argv.indexOf("--json");
const jsonPath = jsonIdx >= 0 ? process.argv[jsonIdx + 1] : null;

function argValue(flag, def) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
}
const gateFp = argValue("--gate-fp", 15);
const gateRecallProspecting = argValue("--gate-recall-prospecting", 70);

async function loadResults() {
  if (force) return {};
  if (fs.existsSync(CACHE_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    } catch {
      /* fall through and re-probe */
    }
  }
  return {};
}

function saveResults(results) {
  if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(CACHE_FILE, JSON.stringify(results, null, 2));
}

function score(domain, expected, detectedNames) {
  return scoreDomain(expected, detectedNames);
}

async function main() {
  const results = await loadResults();
  const reports = [];
  const skipped = [];

  for (const domain of SAMPLE.domains) {
    const truth = GROUND_TRUTH[domain];
    if (!truth || truth.skip) {
      skipped.push(domain);
      continue;
    }
    if (!results[domain]) {
      let r;
      try {
        r = await analyzeDomain(domain, true);
      } catch (err) {
        results[domain] = { error: String(err && err.message || err) };
        continue;
      }
      results[domain] = {
        detected: r.tech_stack.map((t) => t.name),
        http_status: r.http_status,
        status: r.status,
      };
    }
    const entry = results[domain];
    if (entry.error || entry.status === "unreachable") {
      reports.push({ domain, ...score(domain, truth.expected, []), status: entry.status || "error" });
      continue;
    }
    const s = score(domain, truth.expected, entry.detected || []);
    reports.push({ domain, status: "online", ...s });
  }

  saveResults(results);

  const agg = aggregate(reports);

  // Prospecting dimension: recall + FP on the customer's exact target accounts,
  // reported as its own number so "recall ~70% on real prospecting categories"
  // is a single auditable metric, not buried in the 152-domain aggregate.
  const prospectingReports = reports.filter((r) => GROUND_TRUTH[r.domain] && GROUND_TRUTH[r.domain].prospecting);
  const prospectingAgg = prospectingReports.length ? aggregate(prospectingReports) : null;

  const lines = [];
  lines.push(`StackRadar Accuracy / Coverage Benchmark`);
  lines.push(`========================================`);
  lines.push(`Sample: ${reports.length} scored domains (${skipped.length} skipped/uncertain) | run ${new Date().toISOString()} | force=${force}`);
  lines.push("");
  lines.push(`AGGREGATE`);
  lines.push(`  coverage    = ${(agg.coverage * 100).toFixed(1)}%  (${agg.covered}/${agg.scored} domains with a detection)`);
  lines.push(`  precision   = ${(agg.precision * 100).toFixed(1)}%  (${agg.totalMatched}/${agg.totalDetected} emitted were real)`);
  lines.push(`  recall      = ${(agg.recall * 100).toFixed(1)}%  (${agg.totalMatched}/${agg.totalExpected} expected found)`);
  lines.push(`  F1          = ${(agg.f1 * 100).toFixed(1)}%`);
  lines.push(`  FP rate     = ${(agg.fpRate * 100).toFixed(1)}%  (${agg.totalFP} false positives / ${agg.totalDetected} detections)`);
  if (prospectingAgg) {
    lines.push("");
    lines.push(`PROSPECTING (customer target accounts: ${prospectingReports.length} domains)`);
    lines.push(`  recall      = ${(prospectingAgg.recall * 100).toFixed(1)}%  (${prospectingAgg.totalMatched}/${prospectingAgg.totalExpected} expected found)`);
    lines.push(`  precision   = ${(prospectingAgg.precision * 100).toFixed(1)}%  (${prospectingAgg.totalMatched}/${prospectingAgg.totalDetected} emitted were real)`);
    lines.push(`  FP rate     = ${(prospectingAgg.fpRate * 100).toFixed(1)}%  (${prospectingAgg.totalFP} false positives / ${prospectingAgg.totalDetected} detections)`);
    lines.push(`  domains     : ${prospectingReports.map((r) => r.domain).join(", ")}`);
  }
  lines.push("");
  lines.push(`PER-DOMAIN (missed / false-positive flagged)`);
  for (const r of reports) {
    const flags = [];
    if (r.expected - r.matched > 0) flags.push(`missed ${r.expected - r.matched}/${r.expected}`);
    if (r.falsePositives > 0) flags.push(`FP ${r.falsePositives}`);
    lines.push(
      `  ${r.domain.padEnd(28)} recall ${(r.recall * 100).toFixed(0).padStart(3)}%  precision ${(r.precision * 100).toFixed(0).padStart(3)}%  det ${String(r.detected).padStart(2)}${flags.length ? "  | " + flags.join(" ") : ""}`,
    );
  }
  if (skipped.length) {
    lines.push("");
    lines.push(`SKIPPED (no confident ground truth, not scored): ${skipped.join(", ")}`);
  }

  const report = lines.join("\n");
  console.log(report);

  if (outPath) {
    const full = path.resolve(ROOT, outPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, report + "\n");
    console.log(`\nWrote report to ${full}`);
  }

  if (jsonPath) {
    const summary = {
      generated_at: new Date().toISOString(),
      scored: agg.scored,
      skipped: skipped.length,
      aggregate: {
        coverage: agg.coverage,
        precision: agg.precision,
        recall: agg.recall,
        fpRate: agg.fpRate,
        f1: agg.f1,
      },
      prospecting: prospectingAgg
        ? {
            scored: prospectingAgg.scored,
            recall: prospectingAgg.recall,
            precision: prospectingAgg.precision,
            fpRate: prospectingAgg.fpRate,
          }
        : null,
    };
    if (gateEnabled) {
      summary.gate = gateVerdict(agg, prospectingAgg, {
        gateFpPercent: gateFp,
        gateRecallProspectingPercent: gateRecallProspecting,
      });
    }
    const full = path.resolve(ROOT, jsonPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, JSON.stringify(summary, null, 2) + "\n");
  }

  if (gateEnabled) {
    const verdict = gateVerdict(agg, prospectingAgg, {
      gateFpPercent: gateFp,
      gateRecallProspectingPercent: gateRecallProspecting,
    });
    console.log("");
    console.log(`GATE (FP cap ${gateFp}% / prospecting recall bar ${gateRecallProspecting}%)`);
    if (verdict.pass) {
      console.log(`  PASS — customer bars met.`);
    } else {
      console.log(`  FAIL — blocks shipping:`);
      for (const r of verdict.reasons) console.log(`    - ${r}`);
    }
    if (!verdict.pass) {
      process.exitCode = 1;
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

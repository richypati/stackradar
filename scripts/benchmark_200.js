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
 */
const fs = require("fs");
const path = require("path");
const { analyzeDomain } = require("../lib/prober");

const ROOT = path.join(__dirname, "..");
const SAMPLE = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", "benchmark-sample.json"), "utf8"));
const RAW_GROUND_TRUTH = JSON.parse(
  fs.readFileSync(path.join(ROOT, "scripts", "benchmark-ground-truth.json"), "utf8"),
);
const GROUND_TRUTH = RAW_GROUND_TRUTH.ground_truth || RAW_GROUND_TRUTH;
const CACHE_DIR = path.join(ROOT, ".scratch");
const CACHE_FILE = path.join(CACHE_DIR, "benchmark-results.json");

const force = process.argv.includes("--force");
const outIdx = process.argv.indexOf("--out");
const outPath = outIdx >= 0 ? process.argv[outIdx + 1] : null;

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
  const expectedSet = new Set(expected);
  const detectedSet = new Set(detectedNames);
  const matched = expected.filter((t) => detectedSet.has(t)).length;
  const falsePositives = detectedNames.filter((t) => !expectedSet.has(t)).length;
  return {
    matched,
    expected: expected.length,
    detected: detectedNames.length,
    falsePositives,
    recall: expected.length ? matched / expected.length : 1,
    precision: detectedNames.length ? matched / detectedNames.length : 0,
  };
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

  // Aggregate
  let totalDetected = 0;
  let totalExpected = 0;
  let totalMatched = 0;
  let totalFP = 0;
  let covered = 0;
  for (const r of reports) {
    totalDetected += r.detected;
    totalExpected += r.expected;
    totalMatched += r.matched;
    totalFP += r.falsePositives;
    if (r.detected > 0) covered += 1;
  }
  const precision = totalDetected ? totalMatched / totalDetected : 0;
  const recall = totalExpected ? totalMatched / totalExpected : 0;
  const fpRate = totalDetected ? totalFP / totalDetected : 0;
  const f1 = precision + recall > 0 ? 2 * ((precision * recall) / (precision + recall)) : 0;
  const coverage = reports.length ? covered / reports.length : 0;

  const lines = [];
  lines.push(`StackRadar Accuracy / Coverage Benchmark`);
  lines.push(`========================================`);
  lines.push(`Sample: ${reports.length} scored domains (${skipped.length} skipped/uncertain) | run ${new Date().toISOString()} | force=${force}`);
  lines.push("");
  lines.push(`AGGREGATE`);
  lines.push(`  coverage    = ${(coverage * 100).toFixed(1)}%  (${covered}/${reports.length} domains with a detection)`);
  lines.push(`  precision   = ${(precision * 100).toFixed(1)}%  (${totalMatched}/${totalDetected} emitted were real)`);
  lines.push(`  recall      = ${(recall * 100).toFixed(1)}%  (${totalMatched}/${totalExpected} expected found)`);
  lines.push(`  F1          = ${(f1 * 100).toFixed(1)}%`);
  lines.push(`  FP rate     = ${(fpRate * 100).toFixed(1)}%  (${totalFP} false positives / ${totalDetected} detections)`);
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
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * PR regression gate for the accuracy benchmark.
 *
 * Compares a freshly-run benchmark result (--current) against the committed
 * baseline (--baseline) and fails the PR on any regression beyond tolerance,
 * and on any customer-bar breach already encoded in the result's gate verdict.
 *
 * Usage:
 *   node scripts/regression_gate.js \
 *     --current /tmp/current.json \
 *     --baseline scripts/benchmark-baseline.json \
 *     [--tol 0.02]
 *
 * Exit code 0 = no regression and gate met; non-zero = blocks shipping.
 * Shared scoring/aggregate math comes from lib/scoring.js via the benchmark
 * runner, so the scoreboard, the live harness, and this gate cannot drift.
 */
const fs = require("fs");
const path = require("path");

function argValue(flag, def) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : def;
}
const currentPath = argValue("--current", null);
const baselinePath = argValue("--baseline", "scripts/benchmark-baseline.json");
const tol = Number(argValue("--tol", "0.02"));

if (!currentPath) {
  console.error("missing --current <result.json>");
  process.exit(2);
}

const current = JSON.parse(fs.readFileSync(currentPath, "utf8"));
const baseline = JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", baselinePath), "utf8"));

const reasons = [];

function compareMetric(label, cur, base) {
  if (typeof cur !== "number" || typeof base !== "number") return;
  const diff = cur - base;
  if (diff < -tol) {
    reasons.push(
      `${label} regression: ${(cur * 100).toFixed(1)}% vs baseline ${(base * 100).toFixed(1)}% (Δ ${(diff * 100).toFixed(1)}pt, tol ${(tol * 100).toFixed(0)}pt)`,
    );
  }
}

// Precision and recall must not drop; FP rate must not rise.
compareMetric("precision", current.aggregate.precision, baseline.aggregate.precision);
compareMetric("recall", current.aggregate.recall, baseline.aggregate.recall);
compareMetric("FP rate", -current.aggregate.fpRate, -baseline.aggregate.fpRate);

// The customer bars are enforced by the gate verdict captured at run time.
if (current.gate && !current.gate.pass) {
  for (const r of current.gate.reasons) reasons.push(`gate: ${r}`);
}

if (reasons.length === 0) {
  console.log(
    `REGRESSION GATE PASS — precision ${(current.aggregate.precision * 100).toFixed(1)}%, recall ${(current.aggregate.recall * 100).toFixed(1)}%, FP ${(current.aggregate.fpRate * 100).toFixed(1)}% — no regression vs baseline, gate met.`,
  );
  process.exit(0);
}

console.log("REGRESSION GATE FAIL — blocks shipping:");
for (const r of reasons) console.log(`  - ${r}`);
process.exit(1);

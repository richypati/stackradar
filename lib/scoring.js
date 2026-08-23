/**
 * Shared scoring math for the accuracy/coverage benchmark and the release gate.
 *
 * Single source of truth for how false positives, precision, recall, F1, and
 * coverage are computed. Consumed by:
 *   - scripts/benchmark_200.js  (the 200-domain public benchmark runner)
 *   - workers/test/accuracy.test.ts  (the live vitest accuracy harness)
 *   - the CI regression gate (see .github/workflows/ci.yml)
 *
 * Keeping the math here (and nowhere else) guarantees the published scoreboard,
 * the live harness, and the gate cannot drift apart.
 *
 * Pure functions only — no fs, no node built-ins, no network. Safe to import
 * from the Node runner and from the vitest-pool-workers (workerd) sandbox.
 *
 * @param {string[]} expected        ground-truth technology names
 * @param {string[]} detectedNames   technology names the prober emitted
 * @returns {{matched:number, expected:number, detected:number,
 *            falsePositives:number, recall:number, precision:number}}
 */
function scoreDomain(expected, detectedNames) {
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

/**
 * Aggregate per-domain scores into the published benchmark metrics.
 *
 * Metrics (identical to the published report):
 *   coverage  = fraction of scored domains that produced a detection
 *   recall    = total matched / total expected
 *   precision = total matched / total detected
 *   fpRate    = total false positives / total detections
 *   f1        = harmonic mean of precision + recall
 *
 * @param {Array<{matched:number, expected:number, detected:number, falsePositives:number}>} reports
 * @returns {{precision:number, recall:number, fpRate:number, f1:number, coverage:number,
 *            totalDetected:number, totalExpected:number, totalMatched:number,
 *            totalFP:number, covered:number, scored:number}}
 */
function aggregate(reports) {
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
  return {
    precision,
    recall,
    fpRate,
    f1,
    coverage,
    totalDetected,
    totalExpected,
    totalMatched,
    totalFP,
    covered,
    scored: reports.length,
  };
}

/**
 * Evaluate the release-gate verdict against the customer bars.
 *
 * The gate's job is to make the bars *block shipping*: it returns a non-zero
 * exit code when the numbers are below the customer's standard. It does not fix
 * the numbers — it reports them honestly and fails when they miss.
 *
 * @param {object} agg             aggregate from `aggregate()`
 * @param {object} prospectingAgg  aggregate of the prospecting subset (may be null if not scored)
 * @param {object} opts
 * @param {number} opts.gateFpPercent        max allowed false-positive rate (%), default 15
 * @param {number} opts.gateRecallProspectingPercent  min allowed prospecting recall (%), default 70
 * @returns {{pass:boolean, reasons:string[]}}
 */
function gateVerdict(agg, prospectingAgg, opts) {
  const gateFp = opts.gateFpPercent / 100;
  const gateRecall = opts.gateRecallProspectingPercent / 100;
  const reasons = [];

  const prospectingRecall = prospectingAgg ? prospectingAgg.recall : null;
  const fpRate = agg.fpRate;

  if (fpRate > gateFp) {
    reasons.push(`FP rate ${(fpRate * 100).toFixed(1)}% exceeds gate cap ${opts.gateFpPercent}%`);
  }
  if (prospectingRecall === null) {
    reasons.push(`prospecting subset not scored (no domains tagged) — gate cannot verify customer bar`);
  } else if (prospectingRecall < gateRecall) {
    reasons.push(
      `prospecting recall ${(prospectingRecall * 100).toFixed(1)}% below customer bar ${opts.gateRecallProspectingPercent}%`,
    );
  }

  return { pass: reasons.length === 0, reasons };
}

module.exports = { scoreDomain, aggregate, gateVerdict };

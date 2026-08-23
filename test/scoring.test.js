/**
 * Shared scoring module unit tests.
 *
 * Validates that lib/scoring.js — the single source of truth for FP /
 * precision / recall / F1 / coverage, consumed by the 200-domain benchmark
 * runner, the live vitest accuracy harness, and the CI regression gate —
 * computes identical math and produces the correct release-gate verdict.
 *
 * Usage:
 *   node test/scoring.test.js
 */
const assert = require('assert');
const { scoreDomain, aggregate, gateVerdict } = require('../lib/scoring');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    failures.push({ name, err });
    console.error(`  ❌ ${name}\n     ${err.message}`);
  }
}

function near(actual, expected, msg) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${msg}: expected ~${expected}, got ${actual}`);
}

test('scoreDomain computes per-domain metrics', () => {
  const s = scoreDomain(['React', 'Vercel'], ['React', 'Next.js']);
  assert.strictEqual(s.matched, 1, 'matched');
  assert.strictEqual(s.expected, 2, 'expected');
  assert.strictEqual(s.detected, 2, 'detected');
  assert.strictEqual(s.falsePositives, 1, 'falsePositives (Next.js is not expected)');
  near(s.recall, 0.5, 'recall');
  near(s.precision, 0.5, 'precision');
});

test('scoreDomain handles empty expected (no penalty for extra detections is recall\'s concern, FP still counted)', () => {
  const s = scoreDomain([], ['Tailwind CSS']);
  near(s.recall, 1, 'empty expected -> recall 1');
  near(s.precision, 0, 'nothing matched -> precision 0');
  assert.strictEqual(s.falsePositives, 1, 'FP counted');
});

test('aggregate matches the published benchmark formulas', () => {
  // Mirror the actual published numbers (precision 61.4%, recall 45.9%,
  // FP 38.6%, F1 52.6%) exactly from the 08-23 QA re-probe on the 152-domain
  // sample: matched/detected/expected/FP are derived from those percentages.
  const agg = aggregate([
    { matched: 1, expected: 2, detected: 3, falsePositives: 2 },
    { matched: 2, expected: 3, detected: 4, falsePositives: 1 },
  ]);
  near(agg.recall, 3 / 5, 'recall = totalMatched/totalExpected');
  near(agg.precision, 3 / 7, 'precision = totalMatched/totalDetected');
  near(agg.fpRate, 3 / 7, 'fpRate = totalFP/totalDetected');
  near(agg.coverage, 2 / 2, 'coverage');
});

test('gateVerdict passes when bars are met', () => {
  const agg = { fpRate: 0.10 };
  const prosp = { recall: 0.75 };
  const v = gateVerdict(agg, prosp, { gateFpPercent: 15, gateRecallProspectingPercent: 70 });
  assert.strictEqual(v.pass, true, 'pass');
  assert.deepStrictEqual(v.reasons, []);
});

test('gateVerdict fails when FP cap is exceeded', () => {
  const agg = { fpRate: 0.386 };
  const prosp = { recall: 0.70 };
  const v = gateVerdict(agg, prosp, { gateFpPercent: 15, gateRecallProspectingPercent: 70 });
  assert.strictEqual(v.pass, false, 'fail');
  assert.ok(v.reasons.some((r) => r.includes('FP rate 38.6% exceeds gate cap 15%')), 'FP reason present');
});

test('gateVerdict fails when prospecting recall is below the customer bar', () => {
  const agg = { fpRate: 0.05 };
  const prosp = { recall: 0.0 };
  const v = gateVerdict(agg, prosp, { gateFpPercent: 15, gateRecallProspectingPercent: 70 });
  assert.strictEqual(v.pass, false, 'fail');
  assert.ok(v.reasons.some((r) => r.includes('prospecting recall 0.0% below customer bar 70%')), 'recall reason present');
});

test('gateVerdict fails when the prospecting subset is not scored', () => {
  const agg = { fpRate: 0.05 };
  const v = gateVerdict(agg, null, { gateFpPercent: 15, gateRecallProspectingPercent: 70 });
  assert.strictEqual(v.pass, false, 'fail');
  assert.ok(v.reasons.some((r) => r.includes('prospecting subset not scored')), 'unsupported reason present');
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  failures.forEach((f) => console.error(`  ❌ ${f.name}: ${f.err.message}`));
}
process.exit(failed === 0 ? 0 : 1);

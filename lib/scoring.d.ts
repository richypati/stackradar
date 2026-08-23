/**
 * Type declarations for the shared scoring module (lib/scoring.js).
 *
 * Consumed by the TS workers accuracy harness and the regression gate. Kept in
 * sync with the JSDoc-annotated CommonJS implementation in lib/scoring.js.
 */
export interface DomainScore {
  matched: number;
  expected: number;
  detected: number;
  falsePositives: number;
  recall: number;
  precision: number;
}

export interface AggregateResult {
  precision: number;
  recall: number;
  fpRate: number;
  f1: number;
  coverage: number;
  totalDetected: number;
  totalExpected: number;
  totalMatched: number;
  totalFP: number;
  covered: number;
  scored: number;
}

export interface GateVerdict {
  pass: boolean;
  reasons: string[];
}

export interface GateOptions {
  gateFpPercent: number;
  gateRecallProspectingPercent: number;
}

export function scoreDomain(expected: string[], detectedNames: string[]): DomainScore;
export function aggregate(
  reports: Pick<DomainScore, "matched" | "expected" | "detected" | "falsePositives">[],
): AggregateResult;
export function gateVerdict(
  agg: Pick<AggregateResult, "fpRate">,
  prospectingAgg: Pick<AggregateResult, "recall"> | null,
  opts: GateOptions,
): GateVerdict;

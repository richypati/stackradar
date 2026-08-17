import { env } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { buildPreindexPool, preindexBatch, runCacheMaintenance, SEED_DOMAINS, POPULAR_DOMAINS, type Prober } from "../src/lib/maintenance";
import type { Env } from "../src/lib/db";
import seedDomains from "../../shared/seed-domains.json";

// Canonical pre-index pool from the single shared source (Express pre-index parity).
const CANONICAL_POOL = Array.from(
  new Set([...seedDomains.SEED_DOMAINS, ...seedDomains.POPULAR_DOMAINS]),
);

function testEnv(): Env {
  return env as unknown as Env;
}

/** Stub analyzer that records every domain it is asked to probe (no network). */
function recordingProber(touched: string[]): Prober {
  return async (_env: Env, domain: string) => {
    touched.push(domain);
    return { domain, status: "ok" };
  };
}

describe("pre-index domain pool parity (reconciled to batch_scan_top1000.js)", () => {
  it("worker SEED + POPULAR match the canonical shared set that Express pre-indexes", () => {
    // The worker's warm-start rotation pool must cover every domain the Express
    // batch_scan_top1000.js pre-indexes — exactly the shared seed-domains.json.
    const workerPool = buildPreindexPool();
    expect(workerPool.length).toBe(CANONICAL_POOL.length);
    expect(new Set(workerPool)).toEqual(new Set(CANONICAL_POOL));
  });

  it("SEED and POPULAR are disjoint after dedup, and SEED itself is clean", () => {
    expect(new Set(SEED_DOMAINS).size).toBe(SEED_DOMAINS.length);
    expect(new Set(POPULAR_DOMAINS).size).toBe(POPULAR_DOMAINS.length);
    // POPULAR adds exactly one domain not already in SEED.
    expect(POPULAR_DOMAINS.filter((d) => !SEED_DOMAINS.includes(d))).toEqual(["resend.com"]);
  });
});

describe("cursor-based pre-index rotation", () => {
  const CAP = 10;

  it("advances the cursor across sequential runs (never pins to head)", async () => {
    const scope = "test/advance";
    const touched: string[] = [];
    const prober = recordingProber(touched);

    const first = await preindexBatch(testEnv(), scope, CAP, prober);
    expect(first).toBe(CAP);
    const firstBatch = touched.slice(0, CAP);

    const second = await preindexBatch(testEnv(), scope, CAP, prober);
    expect(second).toBe(CAP);
    const secondBatch = touched.slice(CAP, CAP * 2);

    // Second run starts where the first stopped — the batches are disjoint.
    const firstSet = new Set(firstBatch);
    const overlap = secondBatch.filter((d) => firstSet.has(d));
    expect(overlap.length).toBe(0);
  });

  it("covers the full pool within ceil(pool.length / cap) runs", async () => {
    const scope = "test/coverage";
    const touched: string[] = [];
    const prober = recordingProber(touched);
    const pool = buildPreindexPool();

    const runs = Math.ceil(pool.length / CAP);
    let scanned = 0;
    for (let i = 0; i < runs; i++) {
      scanned += await preindexBatch(testEnv(), scope, CAP, prober);
    }
    expect(scanned).toBe(runs * CAP);
    expect(new Set(touched).size).toBe(pool.length);
    expect(new Set(touched)).toEqual(new Set(pool));
  });

  it("wraps (mod pool length) with no starvation", async () => {
    const scope = "test/wrap";
    const touched: string[] = [];
    const prober = recordingProber(touched);
    const pool = buildPreindexPool();
    const L = pool.length;

    // Walk the pool one domain at a time through one full cycle.
    let scanned = 0;
    for (let i = 0; i < L; i++) {
      scanned += await preindexBatch(testEnv(), scope, 1, prober);
    }
    expect(scanned).toBe(L);
    // Exactly one full rotation: every domain visited exactly once, no repeats.
    expect(touched.length).toBe(L);
    expect(new Set(touched).size).toBe(L);

    // The next run resumes the cycle (wrap back toward the head) — it is not
    // pinned to index 0 forever; the rotation continues.
    const cursorProbe: string[] = [];
    await preindexBatch(testEnv(), scope, 1, recordingProber(cursorProbe));
    expect(cursorProbe[0]).toBe(pool[0]);
  });

  it("persists the cursor across calls (rotation is not lost between runs)", async () => {
    const scope = "test/persist";
    const touched: string[] = [];
    const prober = recordingProber(touched);
    const pool = buildPreindexPool();

    await preindexBatch(testEnv(), scope, CAP, prober);
    // A "fresh" invocation in the same DB continues from the persisted cursor.
    await preindexBatch(testEnv(), scope, CAP, prober);
    await preindexBatch(testEnv(), scope, CAP, prober);

    const expected = Array.from({ length: CAP * 3 }, (_, i) => pool[(i) % pool.length]);
    expect(touched).toEqual(expected);
  });
});

describe("runCacheMaintenance idempotency", () => {
  it("does not double-warm the same domain across repeated runs in one cycle", async () => {
    const warmed: string[] = [];
    const prober = recordingProber(warmed);

    const first = await runCacheMaintenance(testEnv(), prober);
    const second = await runCacheMaintenance(testEnv(), prober);

    expect(first.warmed).toBe(5);
    expect(second.warmed).toBe(5);
    // Each run warms a fresh slice — no overlap within a full rotation cycle.
    expect(warmed.length).toBe(10);
    expect(new Set(warmed).size).toBe(10);
  });
});

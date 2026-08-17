import { cleanExpiredCache, getAllTrackedDomains, getCachedAnalyses, getPreindexCursor, logWebhook, setPreindexCursor, type Env } from "./db";
import { analyzeDomain } from "./prober";
import { checkTrackedDomainForChanges } from "./alerts";
import seedDomains from "../../../shared/seed-domains.json";

// Canonical pre-index domain pool (single source shared with the Express
// batch_scan_top1000.js pre-index; parity asserted in test/preindex.test.ts).
export const SEED_DOMAINS: readonly string[] = seedDomains.SEED_DOMAINS;
export const POPULAR_DOMAINS: readonly string[] = seedDomains.POPULAR_DOMAINS;

const WARM_TOP = 5;
const SCAN_CAP_PER_RUN = 10;
const EXPORT_CHUNK_SIZE = 500;

// Scope keys for the persistent pre-index cursor (`preindex_state` table).
const WARM_SCOPE = "warm";
const SEED_SCOPE = "seed";

export type Prober = (env: Env, domain: string) => Promise<unknown>;

/** Deduped union of the SEED and POPULAR pools — the full warm-start rotation set. */
export function buildPreindexPool(): string[] {
  return Array.from(new Set([...SEED_DOMAINS, ...POPULAR_DOMAINS]));
}

/**
 * Pre-index up to `cap` domains from the rotation pool, advancing a persistent
 * cursor per scope. The cursor never pins to the head: each run starts where the
 * previous run stopped and wraps (mod pool length), so every domain in the pool is
 * covered within ceil(pool.length / cap) runs with no starvation. `prober` is
 * injectable so tests can stub the (network-bound) analyzer. Returns the number of
 * domains successfully scanned.
 */
export async function preindexBatch(env: Env, scope: string, cap: number, prober: Prober = analyzeDomain): Promise<number> {
  const pool = buildPreindexPool();
  const len = pool.length;
  if (len === 0 || cap <= 0) return 0;

  let cursor = await getPreindexCursor(env, scope);
  let scanned = 0;
  for (let i = 0; i < cap; i++) {
    const domain = pool[(cursor + i) % len];
    try { await prober(env, domain); scanned++; } catch { /* transient */ }
  }
  await setPreindexCursor(env, scope, (cursor + cap) % len);
  return scanned;
}

export async function runCacheMaintenance(env: Env, prober: Prober = analyzeDomain) {
  const purged = await cleanExpiredCache(env);
  const warmed = await preindexBatch(env, WARM_SCOPE, WARM_TOP, prober);
  return { purged, warmed };
}

export async function runProdCron(env: Env, prober: Prober = analyzeDomain) {
  const { purged, warmed } = await runCacheMaintenance(env, prober);
  const scanned = await preindexBatch(env, SEED_SCOPE, SCAN_CAP_PER_RUN, prober);

  let checked = 0;
  let dispatched = 0;
  const tracked = await getAllTrackedDomains(env);
  for (const row of tracked) {
    try {
      const res = await checkTrackedDomainForChanges(env, row.user_email, row.domain);
      checked++;
      if (res.changed && row.webhook_url) {
        await dispatchStackChangedWebhook(env, row.webhook_url, row.domain, res.added, res.removed, row.owner_email);
        dispatched++;
      }
    } catch { /* one failure must not abort the run */ }
  }

  const exported = await runScheduledExport(env);
  return { purged, warmed, scanned, checked, dispatched, exported };
}

/**
 * Hourly warehouse dump: select every non-expired cached analysis, serialize
 * it as JSONL, and POST it to the configured destination. When
 * `EXPORT_DEST_URL` is unset the job is a no-op that returns 0. Failures are
 * logged to `webhook_logs` and never crash the caller; the return value is the
 * number of rows successfully delivered.
 */
export async function runScheduledExport(env: Env, destOverride?: string): Promise<number> {
  const destUrl = destOverride || env.EXPORT_DEST_URL;
  if (!destUrl) return 0;

  const analyses = await getCachedAnalyses(env);
  if (analyses.length === 0) return 0;
  const lines = analyses.map((a) => JSON.stringify(a));

  const headers = {
    "Authorization": `Bearer ${env.EXPORT_TOKEN ?? ""}`,
    "Content-Type": "application/x-ndjson",
  };

  let sent = 0;
  for (let i = 0; i < lines.length; i += EXPORT_CHUNK_SIZE) {
    const chunk = lines.slice(i, i + EXPORT_CHUNK_SIZE);
    const body = chunk.join("\n") + "\n";
    try {
      const res = await fetch(destUrl, { method: "POST", headers, body, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) {
        await logWebhook(env, "export", destUrl, res.status);
        break;
      }
      sent += chunk.length;
    } catch {
      await logWebhook(env, "export", destUrl, 500);
      break;
    }
  }
  return sent;
}

export async function dispatchStackChangedWebhook(
  env: Env,
  webhookUrl: string,
  domain: string,
  added: string[],
  removed: string[],
  owner?: string,
): Promise<void> {
  const payload = {
    event: "stackradar.stack_changed",
    data: { domain, added, removed, timestamp: new Date().toISOString() },
  };
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30_000),
    });
    await logWebhook(env, domain, webhookUrl, res.status, owner);
  } catch {
    await logWebhook(env, domain, webhookUrl, 500, owner);
  }
}

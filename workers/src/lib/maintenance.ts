import { cleanExpiredCache, getAllTrackedDomains, getCachedAnalyses, logWebhook, type Env } from "./db";
import { analyzeDomain } from "./prober";
import { checkTrackedDomainForChanges } from "./alerts";
import { POPULAR_DOMAINS } from "./seo";

const SEED_DOMAINS = [
  "vercel.com", "netlify.com", "cloudflare.com", "aws.amazon.com", "digitalocean.com",
  "fly.io", "render.com", "railway.app", "supabase.com", "planetscale.com",
  "neon.tech", "mongodb.com", "github.com", "gitlab.com", "openai.com",
  "stripe.com", "notion.so", "slack.com", "discord.com", "zoom.us",
  "shopify.com", "substack.com", "medium.com", "wordpress.org", "google.com",
  "apple.com", "microsoft.com", "netflix.com", "spotify.com", "airbnb.com",
];

const WARM_TOP = 5;
const SCAN_CAP_PER_RUN = 10;
const EXPORT_CHUNK_SIZE = 500;

export async function runCacheMaintenance(env: Env) {
  const purged = await cleanExpiredCache(env);
  let warmed = 0;
  for (const domain of POPULAR_DOMAINS.slice(0, WARM_TOP)) {
    try { await analyzeDomain(env, domain); warmed++; } catch { /* transient */ }
  }
  return { purged, warmed };
}

export async function runProdCron(env: Env) {
  const { purged, warmed } = await runCacheMaintenance(env);
  let scanned = 0;
  for (const domain of SEED_DOMAINS.slice(0, SCAN_CAP_PER_RUN)) {
    try { await analyzeDomain(env, domain); scanned++; } catch { /* transient */ }
  }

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

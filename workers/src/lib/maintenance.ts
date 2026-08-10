import { cleanExpiredCache, getAllTrackedDomains, logWebhook, type Env } from "./db";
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
        await dispatchStackChangedWebhook(env, row.webhook_url, row.domain, res.added, res.removed);
        dispatched++;
      }
    } catch { /* one failure must not abort the run */ }
  }
  return { purged, warmed, scanned, checked, dispatched };
}

async function dispatchStackChangedWebhook(
  env: Env,
  webhookUrl: string,
  domain: string,
  added: string[],
  removed: string[],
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
    });
    await logWebhook(env, domain, webhookUrl, res.status);
  } catch {
    await logWebhook(env, domain, webhookUrl, 500);
  }
}

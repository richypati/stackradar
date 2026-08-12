/**
 * StackRadar Autonomous Maintenance & Health Daemon
 * Handles automated cache purging, database optimization, seed domain warming, and uptime monitoring.
 */

const { cleanExpiredCache, getSystemStats, getCachedAnalyses, logWebhook } = require('./db');
const { analyzeDomain } = require('./prober');
const { POPULAR_DOMAINS } = require('./seo');

const EXPORT_CHUNK_SIZE = 500;

/**
 * Hourly warehouse dump (mirror of the Worker's runScheduledExport): select
 * every non-expired cached analysis, serialize it as JSONL, and POST it to the
 * configured destination. When EXPORT_DEST_URL is unset the job is a no-op
 * that returns 0. Failures are logged to `webhook_logs` and never crash the
 * caller; the return value is the number of rows successfully delivered.
 *
 * `config` lets tests override the destination and token in-process; the
 * production callers read `process.env.EXPORT_DEST_URL` / `process.env.EXPORT_TOKEN`.
 */
async function runScheduledExport(config = {}) {
  const destUrl = config.destUrl || process.env.EXPORT_DEST_URL;
  const token = config.token || process.env.EXPORT_TOKEN;
  if (!destUrl) return 0;

  const analyses = getCachedAnalyses();
  if (analyses.length === 0) return 0;
  const lines = analyses.map((a) => JSON.stringify(a));

  const headers = {
    'Authorization': `Bearer ${token || ''}`,
    'Content-Type': 'application/x-ndjson',
  };

  let sent = 0;
  for (let i = 0; i < lines.length; i += EXPORT_CHUNK_SIZE) {
    const chunk = lines.slice(i, i + EXPORT_CHUNK_SIZE);
    const body = chunk.join('\n') + '\n';
    try {
      const res = await fetch(destUrl, { method: 'POST', headers, body, signal: AbortSignal.timeout(30000) });
      if (!res.ok) {
        logWebhook('export', destUrl, res.status);
        break;
      }
      sent += chunk.length;
    } catch (e) {
      logWebhook('export', destUrl, 500);
      break;
    }
  }
  return sent;
}

async function runMaintenanceCycle() {
  const startTime = Date.now();
  console.log(`[Daemon] 🔄 Starting autonomous maintenance cycle at ${new Date().toISOString()}`);

  try {
    // 1. Purge expired cache records
    const purgeResult = cleanExpiredCache();
    console.log(`[Daemon] 🧹 Cleaned ${purgeResult.changes} expired domain cache entries.`);

    // 2. Fetch current system health
    const stats = getSystemStats();
    console.log(`[Daemon] 📊 Stats - Total Cached: ${stats.totalCached}, Total Keys: ${stats.totalKeys}, Avg Latency: ${stats.avgLatencyMs}ms`);

    // 3. Pre-warm top popular domains to guarantee sub-10ms response times for organic SEO visitors
    console.log(`[Daemon] 🔥 Warming top seed domains for programmatic SEO pages...`);
    const seedBatch = POPULAR_DOMAINS.slice(0, 5);
    for (const domain of seedBatch) {
      try {
        await analyzeDomain(domain);
      } catch (e) {
        // Ignore transient timeouts
      }
    }

    const duration = Date.now() - startTime;
    console.log(`[Daemon] ✅ Autonomous cycle finished cleanly in ${duration}ms.\n`);
  } catch (err) {
    console.error(`[Daemon] ⚠️ Maintenance cycle encountered error:`, err.message);
  }
}

// If invoked directly via `npm run monitor` or background process
if (require.main === module) {
  runMaintenanceCycle();

  // Run recurring cycle every 30 minutes
  const INTERVAL_MS = 30 * 60 * 1000;
  setInterval(runMaintenanceCycle, INTERVAL_MS);
  console.log(`[Daemon] ⚡ StackRadar Self-Healing Monitor active. Recurring every 30 mins.`);
}

module.exports = { runMaintenanceCycle, runScheduledExport };

/**
 * StackRadar Mass Programmatic SEO Data Generator
 * Pre-inspects and populates SQLite cache for 100+ high-traffic developer & tech domains.
 */

const { analyzeDomain } = require('../lib/prober');
const { getSystemStats } = require('../lib/db');
// Single canonical source (shared with the Worker cron pre-index in workers/src/lib).
const { SEED_DOMAINS } = require('../shared/seed-domains.json');

async function runBatchScanner() {
  console.log(`[Batch Scanner] 🚀 Starting mass pre-indexing of ${SEED_DOMAINS.length} seed tech domains...`);
  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < SEED_DOMAINS.length; i++) {
    const domain = SEED_DOMAINS[i];
    process.stdout.write(`[${i + 1}/${SEED_DOMAINS.length}] Probing ${domain}... `);
    try {
      const res = await analyzeDomain(domain);
      console.log(`✅ OK (${res.tech_count} techs, ${res.response_time_ms}ms)`);
      successCount++;
    } catch (err) {
      console.log(`⚠️ Skipped (${err.message})`);
      errorCount++;
    }
  }

  const stats = getSystemStats();
  console.log(`\n=======================================================`);
  console.log(`🎉 Batch Scan Complete!`);
  console.log(`📈 Successfully Indexed: ${successCount} domains`);
  console.log(`📦 Total Cached Domains in Production DB: ${stats.totalCached}`);
  console.log(`=======================================================\n`);
}

if (require.main === module) {
  runBatchScanner();
}

module.exports = { SEED_DOMAINS, runBatchScanner };

/**
 * StackRadar Render Background Maintenance Worker
 * Long-lived process for Render `type: worker` service. Runs the 30-min
 * cache/maintenance cycle and the 60-min prod-cron (maintenance + batch
 * pre-indexing) loops on the same persistent disk as the web service.
 */

const { runMaintenanceCycle } = require('../lib/monitor');
const { prodCronLoop } = require('./prod_cron');

const MONITOR_INTERVAL_MS = 30 * 60 * 1000;
const PROD_CRON_INTERVAL_MS = 60 * 60 * 1000;

console.log('[Maintenance Worker] ⚡ Starting background maintenance loops (30m + 60m).');

runMaintenanceCycle().catch(err => {
  console.error('[Maintenance Worker] ⚠️ Initial maintenance cycle error:', err.message);
});

prodCronLoop().catch(err => {
  console.error('[Maintenance Worker] ⚠️ Initial prod-cron error:', err.message);
});

setInterval(() => {
  runMaintenanceCycle().catch(err => {
    console.error('[Maintenance Worker] ⚠️ Maintenance cycle error:', err.message);
  });
}, MONITOR_INTERVAL_MS);

setInterval(() => {
  prodCronLoop().catch(err => {
    console.error('[Maintenance Worker] ⚠️ Prod-cron loop error:', err.message);
  });
}, PROD_CRON_INTERVAL_MS);

/**
 * StackRadar Production Cron Runner
 * Executes periodic cache warming, index updates, and API health telemetry.
 */

const { runMaintenanceCycle, runScheduledExport } = require('../lib/monitor');
const { runBatchScanner } = require('./batch_scan_top1000');

async function prodCronLoop() {
  console.log(`[Production Cron] ⏰ Triggered maintenance loop at ${new Date().toISOString()}`);
  try {
    await runMaintenanceCycle();
    await runBatchScanner();
    const exported = await runScheduledExport();
    console.log(`[Production Cron] 📤 Scheduled export sent ${exported} analyses.`);
    console.log(`[Production Cron] ✅ All tasks completed successfully.`);
  } catch (err) {
    console.error(`[Production Cron] ❌ Execution error:`, err.message);
  }
}

if (require.main === module) {
  prodCronLoop();
  // Run every 60 minutes
  setInterval(prodCronLoop, 60 * 60 * 1000);
}

module.exports = { prodCronLoop };

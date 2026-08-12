/**
 * StackRadar Cross-Runtime Contract Test Suite
 *
 * Boots BOTH runtimes and asserts they agree on route behavior:
 *
 *   1. Express (`node server.js` on a temp port with a temp DB_PATH)
 *   2. Worker (`wrangler dev` on a temp port with an isolated local D1 state)
 *
 * The Worker is production-canonical; the Express build is the fast local test
 * harness. This suite is the parity gate between them.
 *
 * Sampled surface is intentionally network-free and deterministic: static SEO
 * routes, asset fallbacks, the sandbox-key API surface (empty temp DBs), and
 * method-mismatch / unknown-path 404s. A full `analyze` requires D1 + network
 * and is slow, so the AnalysisResult field-set parity is exercised through the
 * deterministic cache-first path (identical seeded `domain_cache` row in both
 * DBs), not a live crawl.
 *
 * ALLOWED DRIFT (documented, intentionally NOT sampled for status parity):
 *  1. /api/v1/alerts/changes      Worker-only endpoint (docs/ARCHITECTURE.md marks
 *                                 it "(Worker only)"). Sandboxed GET -> 200 on the
 *                                 Worker, 404 on Express. No Express twin exists.
 *  2. DELETE /api/v1/keys/verify  Express's loose `/api/v1/keys/:id` route matches
 *                                 the non-numeric segment "verify" and returns 401;
 *                                 the Worker's `^\d+$` id regex returns 404. Known
 *                                 validation nit (ledger Task 2.2 minor).
 *  3. *.html explicit paths       Cloudflare Workers static assets 307-redirect
 *                                 `/x.html` -> `/x` (platform default); Express
 *                                 serves the file directly with 200. This suite
 *                                 samples `/` and non-HTML assets instead.
 *
 * Usage:
 *   node test/contract.test.js
 */
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WORKERS_DIR = path.join(ROOT, 'workers');
const WRANGLER_BIN = path.join(WORKERS_DIR, 'node_modules', '.bin', 'wrangler');
const EXPRESS_PORT = Number(process.env.CONTRACT_EXPRESS_PORT) || 3193;
const WORKER_PORT = Number(process.env.CONTRACT_WORKER_PORT) || 3194;
const EXPRESS_URL = `http://127.0.0.1:${EXPRESS_PORT}`;
const WORKER_URL = `http://127.0.0.1:${WORKER_PORT}`;
const TEST_DB = path.join(os.tmpdir(), `stackradar-contract-${process.pid}.db`);
const STATE_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stackradar-contract-wrangler-'));

let passed = 0;
let failed = 0;

function log(msg) { console.log(msg); }

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      log(`  ✓ ${name}`);
    })
    .catch((err) => {
      failed++;
      log(`  ❌ ${name}: ${err.message}`);
    });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------
// Shared assertions: both runtimes must agree on these
// ------------------------------------------------------------------
// Each tuple is [method, path]. All are network-free and deterministic.
const SAMPLE_PATHS = [
  ['GET', '/'],
  ['GET', '/style.css'],
  ['GET', '/app.js'],
  ['GET', '/manifest.json'],
  ['GET', '/favicon.svg'],
  ['GET', '/favicon.ico'],
  ['GET', '/sitemap.xml'],
  ['GET', '/robots.txt'],
  ['GET', '/feed.xml'],
  ['GET', '/api/v1/keys/verify'],
  ['GET', '/api/v1/badge/127.0.0.1.svg'],
  ['GET', '/api/v1/system/stats'],
  ['GET', '/api/v1/system/usage'],
  ['GET', '/api/v1/system/requests'],
  ['GET', '/api/v1/system/latency'],
  ['GET', '/api/v1/system/webhooks'],
  ['GET', '/api/v1/alerts/list'],
  ['GET', '/api/v1/export/analyses'],
  ['GET', '/api/v1/visitor/feed'],
  ['POST', '/api/v1/keys/verify'],
  ['POST', '/api/v1/badge/127.0.0.1.svg'],
  ['GET', '/api/v1/analyze'],
  ['GET', '/api/v1/nonexistent'],
  ['GET', '/definitely-not-a-page-xyz'],
];

// Error-shape samples: assert both runtimes return the same error key set.
// Tuples are [method, path, extraHeaders?].
const ERROR_SHAPE_PATHS = [
  ['GET', '/api/v1/keys/verify'], // 400 {error} — missing key param
  ['GET', '/api/v1/keys/verify?key=sr_live_bogus_0000'], // 404 {error} — unknown key
  ['GET', '/api/v1/system/stats', { 'x-api-key': 'sr_live_bogus_0000' }], // 401 {error, message}
];

// Canonical AnalysisResult field set (workers/src/lib/prober.ts AnalysisResult).
const CANONICAL_ANALYSIS_FIELDS = [
  'domain', 'status', 'http_status', 'response_time_ms', 'tech_stack', 'tech_count',
  'estimated_monthly_spend', 'budget_tier', 'total_cost_usd', 'budget_model',
  'security_audit', 'server_header', 'analyzed_at', 'cached', 'data_age_ms',
  'scanned_at', 'next_refresh_at',
];

const SEED_DOMAIN = 'contract-parity.example.com';

// The exact cache blob seeded into BOTH runtimes so the analyze path is
// exercised network-free through the deterministic cache-first branch.
function buildSeedAnalysis() {
  const scannedAt = '2026-08-12T00:00:00.000Z';
  return {
    domain: SEED_DOMAIN,
    status: 'ok',
    http_status: 200,
    response_time_ms: 88,
    tech_stack: [],
    tech_count: 3,
    estimated_monthly_spend: '$1,200 / mo',
    budget_tier: 'Growth',
    total_cost_usd: 12.5,
    budget_model: {
      estimated_total_usd: 12.5,
      tier: 'Growth',
      confidence: 'medium',
      method: 'catalog_estimate',
      disclaimer: 'estimated from a public signature catalog'
    },
    security_audit: { grade: 'A+', score: 90, checks: [] },
    server_header: 'nginx, Inc.',
    analyzed_at: scannedAt,
    cached: true,
    data_age_ms: 0,
    scanned_at: scannedAt,
    next_refresh_at: '2026-08-13T00:00:00.000Z'
  };
}

// ------------------------------------------------------------------
// Server lifecycle
// ------------------------------------------------------------------
let expressProc = null;
let wranglerProc = null;
let wranglerExited = null;

function runCommand(label, cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    cwd: opts.cwd || WORKERS_DIR,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
    encoding: 'utf8',
    timeout: opts.timeout || 120000,
  });
  if (res.error) throw new Error(`[${label}] failed to spawn: ${res.error.message}`);
  if (res.status !== 0) {
    const detail = (res.stderr || res.stdout || '').trim().split('\n').slice(-8).join('\n');
    throw new Error(`[${label}] exited with status ${res.status}\n${detail}`);
  }
  return res;
}

async function bootExpress() {
  log(`🚀 Booting Express on :${EXPRESS_PORT} (temp DB ${TEST_DB})...`);
  expressProc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(EXPRESS_PORT), DB_PATH: TEST_DB },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  expressProc.stderr.on('data', d => process.stderr.write(`[expr] ${d}`));
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${EXPRESS_URL}/api/v1/system/stats`);
      if (res.ok) return EXPRESS_URL;
    } catch (e) { /* not up yet */ }
    await sleep(250);
  }
  throw new Error(`Express did not become ready on ${EXPRESS_URL}`);
}

async function bootWrangler() {
  // Isolate wrangler's persisted state so the suite never touches a developer's
  // real local D1 (`wrangler d1 apply --local` / `wrangler dev` share the same
  // --persist-to dir, which is how the seeded cache row is visible to the worker).
  log(`🚀 Preparing Worker local D1 state (${STATE_DIR})...`);
  runCommand('wrangler d1 migrations apply',
    WRANGLER_BIN, ['d1', 'migrations', 'apply', 'stackradar-db', '--local', '--persist-to', STATE_DIR],
    { cwd: WORKERS_DIR, timeout: 120000 });

  const seedPath = path.join(STATE_DIR, 'seed.sql');
  const blob = JSON.stringify(buildSeedAnalysis()).replace(/'/g, "''");
  fs.writeFileSync(seedPath,
    `INSERT OR REPLACE INTO domain_cache (domain, data, updated_at, expires_at) VALUES ('${SEED_DOMAIN}', '${blob}', '2026-08-12T00:00:00.000Z', '2027-08-12T00:00:00.000Z');\n`);
  runCommand('wrangler d1 execute seed',
    WRANGLER_BIN, ['d1', 'execute', 'stackradar-db', '--local', '--persist-to', STATE_DIR, '--file', seedPath],
    { cwd: WORKERS_DIR, timeout: 120000 });

  log(`🚀 Booting Worker via wrangler dev on :${WORKER_PORT}...`);
  wranglerProc = spawn(WRANGLER_BIN,
    ['dev', '--port', String(WORKER_PORT), '--ip', '127.0.0.1', '--local', '--persist-to', STATE_DIR],
    {
      cwd: WORKERS_DIR,
      env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
      stdio: ['ignore', 'pipe', 'pipe']
    });
  wranglerProc.stdout.on('data', d => {
    const s = String(d);
    if (s.includes('Ready on')) log(`[worker] ${s.trim()}`);
  });
  wranglerProc.stderr.on('data', d => process.stderr.write(`[worker] ${d}`));
  wranglerProc.on('exit', (code, signal) => { wranglerExited = { code, signal }; });

  const deadline = Date.now() + 150000;
  while (Date.now() < deadline) {
    if (wranglerExited) {
      throw new Error(`wrangler dev exited early (code=${wranglerExited.code} signal=${wranglerExited.signal})`);
    }
    try {
      const res = await fetch(`${WORKER_URL}/api/v1/system/stats`);
      if (res.ok) return WORKER_URL;
    } catch (e) { /* not up yet */ }
    await sleep(500);
  }
  throw new Error(`Worker did not become ready on ${WORKER_URL}`);
}

// Seed the same cache blob into the running Express temp DB (same pattern as
// test/api.test.js seedCachedAnalysis). The Worker is seeded pre-boot via SQL.
function seedExpressCache() {
  const Database = require('better-sqlite3');
  const conn = new Database(TEST_DB);
  try {
    conn.prepare('INSERT OR REPLACE INTO domain_cache (domain, data, updated_at, expires_at) VALUES (?, ?, ?, ?)')
      .run(SEED_DOMAIN, JSON.stringify(buildSeedAnalysis()), '2026-08-12T00:00:00.000Z', '2027-08-12T00:00:00.000Z');
  } finally {
    conn.close();
  }
}

async function cleanup() {
  for (const [label, proc] of [['wrangler', wranglerProc], ['express', expressProc]]) {
    if (proc) {
      try { proc.kill('SIGTERM'); } catch (e) {}
    }
  }
  await sleep(800);
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TEST_DB + suffix); } catch (e) {}
  }
  fs.rmSync(STATE_DIR, { recursive: true, force: true });
  log('🧹 Cleaned up test servers and temp state.');
}

// ------------------------------------------------------------------
// Tests
// ------------------------------------------------------------------
async function main() {
  try {
    await test('both runtimes agree on route behavior', async () => {
      const [expr, worker] = await Promise.all([bootExpress(), bootWrangler()]);
      seedExpressCache();
      for (const [method, p] of SAMPLE_PATHS) {
        const a = await fetch(`${expr}${p}`, { method });
        const b = await fetch(`${worker}${p}`, { method });
        assert.strictEqual(a.status, b.status, `status mismatch on ${method} ${p}: Express=${a.status} Worker=${b.status}`);
      }
    });

    await test('both runtimes agree on error shapes', async () => {
      for (const [method, p, extraHeaders] of ERROR_SHAPE_PATHS) {
        const headers = extraHeaders || {};
        const a = await fetch(`${EXPRESS_URL}${p}`, { method, headers });
        const b = await fetch(`${WORKER_URL}${p}`, { method, headers });
        assert.strictEqual(a.status, b.status, `status mismatch on ${method} ${p}: Express=${a.status} Worker=${b.status}`);
        const ja = await a.json();
        const jb = await b.json();
        assert.ok(typeof ja.error === 'string', `Express ${method} ${p} should carry an error string`);
        assert.ok(typeof jb.error === 'string', `Worker ${method} ${p} should carry an error string`);
        assert.deepStrictEqual(
          Object.keys(ja).sort(),
          Object.keys(jb).sort(),
          `error key set mismatch on ${method} ${p}: Express=[${Object.keys(ja)}] Worker=[${Object.keys(jb)}]`
        );
      }
    });

    await test('both runtimes expose the same AnalysisResult field set', async () => {
      const body = JSON.stringify({ domain: SEED_DOMAIN });
      const [a, b] = await Promise.all([
        fetch(`${EXPRESS_URL}/api/v1/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }),
        fetch(`${WORKER_URL}/api/v1/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body }),
      ]);
      assert.strictEqual(a.status, 200, `Express analyze returned ${a.status}`);
      assert.strictEqual(b.status, 200, `Worker analyze returned ${b.status}`);
      const ja = await a.json();
      const jb = await b.json();
      const keys = (o) => Object.keys(o).sort();
      const fa = keys(ja.data);
      const fb = keys(jb.data);
      assert.deepStrictEqual(fa, fb, `AnalysisResult field set mismatch\n  Express: ${fa.join(',')}\n  Worker:  ${fb.join(',')}`);
      for (const k of CANONICAL_ANALYSIS_FIELDS) {
        assert.ok(fa.includes(k), `Express AnalysisResult missing canonical field: ${k}`);
        assert.ok(fb.includes(k), `Worker AnalysisResult missing canonical field: ${k}`);
      }
      assert.deepStrictEqual(keys(ja.data.budget_model), keys(jb.data.budget_model), 'budget_model field set mismatch');
      assert.deepStrictEqual(keys(ja.data.security_audit), keys(jb.data.security_audit), 'security_audit field set mismatch');
    });
  } finally {
    await cleanup();
  }

  log(`Tests Passed: ${passed}  |  Failed: ${failed}`);
  log(failed === 0 ? '\n🎉 ALL CONTRACT TESTS PASSED (cross-runtime parity OK)' : `\n❌ ${failed} CONTRACT TEST(S) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async (err) => {
  failed++;
  await cleanup();
  log(`\n❌ CONTRACT TEST CRASHED: ${err && err.stack ? err.stack : err}`);
  log(`Tests Passed: ${passed}  |  Failed: ${failed}`);
  process.exit(1);
});

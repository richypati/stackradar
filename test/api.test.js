/**
 * StackRadar Full API Integration Test Suite
 *
 * Boots the real Express server against an isolated temp DB and exercises
 * every HTTP surface, including auth & quota edge cases:
 *
 *   1.  System stats & static pages
 *   2.  API key provisioning (/api/v1/keys/generate)
 *   3.  Key verification (/api/v1/keys/verify)
 *   4.  Core analysis incl. auth paths   (/api/v1/analyze)
 *   5.  Quota enforcement -> 429
 *   6.  Batch analysis with 50-domain cap
 *   7.  Reverse IP visitor identify + feed
 *   8.  Competitor alerts track + list
 *   9.  Dynamic SVG badge (+ fallback)
 *   10. Webhook trigger endpoint
 *   11. Stripe / free checkout session
 *   12. Payment webhooks (LemonSqueezy + Stripe payloads)
 *   13. SEO SSR: report, sitemap, robots, RSS
 *   14. Rate limiting -> 429
 *
 * Usage:
 *   node test/api.test.js
 */
const assert = require('assert');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TEST_PORT = Number(process.env.API_TEST_PORT) || 3189;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const TEST_DB = path.join(os.tmpdir(), `stackradar-api-${process.pid}.db`);
const Database = require('better-sqlite3');

let serverProc = null;
let serverStdout = '';
let passed = 0;
let failed = 0;
const failures = [];

function log(msg) { console.log(msg); }

function fail(name, message) {
  throw new Error(`[${name}] ${message}`);
}

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      log(`  ✓ ${name}`);
    })
    .catch((err) => {
      failed++;
      failures.push({ name, err });
      log(`  ❌ ${name}: ${err.message}`);
    });
}

// ------------------------------------------------------------------
// Server lifecycle
// ------------------------------------------------------------------
async function startServer(extraEnv = {}) {
  log(`🚀 Booting API test server on port ${TEST_PORT}...`);
  serverStdout = '';
  serverProc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    // MAILER_SHOW_LINKS=1 is a test-harness opt-in: the suite extracts raw
    // verification/reset tokens from the console mailer to drive the real
    // flows. The default (production) config redacts them (tested separately).
    env: { ...process.env, PORT: String(TEST_PORT), DB_PATH: TEST_DB, MAILER_SHOW_LINKS: '1', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProc.stdout.on('data', d => { serverStdout += String(d); });
  serverProc.stderr.on('data', d => process.stderr.write(`[server] ${d}`));
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/system/stats`);
      if (res.ok) return;
    } catch (e) { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error('API test server did not become ready');
}

async function stopServer() {
  if (serverProc) {
    serverProc.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 500));
    serverProc = null;
  }
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TEST_DB + suffix); } catch (e) {}
  }
}

const jpost = (url, body, headers = {}) =>
  fetch(`${BASE_URL}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });

// Email verification (Task B2): the raw token is never returned by the API — it
// is delivered through the console mailer log. These helpers extract it from the
// captured server stdout and drive the real /api/v1/auth/verify endpoint.
function verificationTokenFor(recipient) {
  const idx = serverStdout.lastIndexOf(`To: ${recipient}`);
  assert.ok(idx !== -1, `a verification email for ${recipient} should be logged by the console mailer`);
  const after = serverStdout.slice(idx);
  const m = after.match(/\/verify\?token=([0-9a-f]{64})/);
  assert.ok(m, `the verification email for ${recipient} should carry a 64-hex token link`);
  return m[1];
}

async function verifyAccount(recipient) {
  const token = verificationTokenFor(recipient);
  const res = await fetch(`${BASE_URL}/api/v1/auth/verify?token=${token}`);
  assert.strictEqual(res.status, 200, 'verifying a fresh token should return 200');
  const json = await res.json();
  assert.strictEqual(json.success, true);
}

// Password reset (Task B3): the raw reset token is delivered through the console
// mailer log, never through the API. Extract it from the captured server stdout.
function resetTokenFor(recipient) {
  const idx = serverStdout.lastIndexOf(`To: ${recipient}`);
  assert.ok(idx !== -1, `a reset email for ${recipient} should be logged by the console mailer`);
  const after = serverStdout.slice(idx);
  const m = after.match(/\/reset\?token=([0-9a-f]{64})/);
  assert.ok(m, `the reset email for ${recipient} should carry a 64-hex token link`);
  return m[1];
}

async function provisionKey(tier = 'free') {
  const res = await jpost('/api/v1/keys/generate', { email: `api_${Date.now()}@test.io`, tier });
  const json = await res.json();
  if (res.status !== 200 || !json.data?.key) throw new Error(`provisionKey failed: ${JSON.stringify(json)}`);
  return json.data.key;
}

const EXPORT_CSV_HEADER = 'domain,status,http_status,response_time_ms,tech_count,total_cost_usd,security_grade,server_header,scanned_at';

// Seed a deterministic domain_cache row directly in the shared temp DB so the
// export endpoint is exercised network-free.
function seedCachedAnalysis(domain, scannedAt, overrides = {}) {
  const conn = new Database(TEST_DB);
  const now = new Date().toISOString();
  const analysis = {
    domain,
    status: 'ok',
    http_status: 200,
    response_time_ms: 88,
    tech_stack: [],
    tech_count: 3,
    estimated_monthly_spend: '$1,200 / mo',
    budget_tier: 'Fingerprint estimate — not verified spend',
    total_cost_usd: 12.5,
    budget_model: {},
    security_audit: { grade: 'A+', score: 90, checks: [] },
    server_header: 'nginx, Inc.',
    analyzed_at: scannedAt,
    cached: true,
    data_age_ms: 0,
    scanned_at: scannedAt,
    next_refresh_at: new Date(new Date(scannedAt).getTime() + 86400000).toISOString(),
    ...overrides
  };
  conn.prepare('INSERT OR REPLACE INTO domain_cache (domain, data, updated_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(domain, JSON.stringify(analysis), now, new Date(Date.now() + 86400000).toISOString());
  conn.close();
}

// ------------------------------------------------------------------
// 1. System stats & static pages
// ------------------------------------------------------------------
async function testSystem() {
  console.log('\n▶ 1. System stats & static pages');
  await test('GET /api/v1/system/stats returns aggregates', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/system/stats`);
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.ok(Number.isInteger(json.data.totalKeys) && json.data.totalKeys >= 1);
    for (const k of ['totalCached', 'totalRequests', 'avgLatencyMs']) {
      assert.ok(Number.isFinite(json.data[k]), `stats should include ${k}`);
    }
  });

  await test('system stats reject a presented invalid key with 401', async () => {
    const bad = await fetch(`${BASE_URL}/api/v1/system/stats`, { headers: { 'x-api-key': 'sr_live_bogus_0000' } });
    assert.strictEqual(bad.status, 401);
    const json = await bad.json();
    assert.ok(json.error, '401 body should describe the error');
  });

  await test('system stats accept a valid key with 200', async () => {
    const key = await provisionKey();
    const res = await fetch(`${BASE_URL}/api/v1/system/stats`, { headers: { 'x-api-key': key } });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
  });

  await test('system stats with no key fall back to 200 (sandbox)', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/system/stats`);
    assert.strictEqual(res.status, 200);
  });

  await test('system dashboard endpoints are served (usage / requests / latency / webhooks)', async () => {
    for (const p of ['/api/v1/system/usage', '/api/v1/system/requests', '/api/v1/system/latency', '/api/v1/system/webhooks']) {
      const res = await fetch(`${BASE_URL}${p}`);
      assert.strictEqual(res.status, 200, `${p} should be 200`);
      const json = await res.json();
      assert.strictEqual(json.success, true, `${p} should return success`);
      assert.ok(Array.isArray(json.data), `${p} should return a data array`);
    }
  });

  await test('sandbox system usage/webhooks never leak another customer data (C1)', async () => {
    const victimEmail = `victim_${Date.now()}@test.io`;
    const conn = new Database(TEST_DB);
    conn.prepare("INSERT INTO api_keys (user_email, key, tier, monthly_quota, current_usage, reset_at) VALUES (?, ?, 'pro', 100000, 0, ?)")
      .run(victimEmail, `sr_live_victim_${Date.now()}`, new Date(Date.now() + 86400000).toISOString());
    conn.prepare("INSERT INTO webhook_logs (domain, webhook_url, status, owner_email, created_at) VALUES (?, ?, ?, ?, ?)")
      .run('victim.example.com', 'https://victim.example.com/secret-hook', 200, victimEmail, new Date().toISOString());
    conn.prepare("INSERT INTO webhook_logs (domain, webhook_url, status, owner_email, created_at) VALUES (?, ?, ?, ?, ?)")
      .run('demo.example.com', 'https://demo.example.com/ok-hook', 200, 'demo@stackradar.io', new Date().toISOString());
    conn.close();

    const usage = await (await fetch(`${BASE_URL}/api/v1/system/usage`)).json();
    assert.ok(usage.data.length > 0, 'sandbox usage should still list demo rows');
    assert.ok(usage.data.every(r => r.user_email === 'demo@stackradar.io'), 'sandbox usage must only contain demo rows');
    assert.ok(!usage.data.some(r => r.user_email === victimEmail), 'sandbox usage must not leak the victim key');

    const webhooks = await (await fetch(`${BASE_URL}/api/v1/system/webhooks`)).json();
    assert.ok(!webhooks.data.some(r => (r.webhook_url || '').includes('victim.example.com')), 'sandbox webhooks must not leak the victim webhook_url');
    assert.ok(webhooks.data.some(r => (r.webhook_url || '').includes('demo.example.com')), 'sandbox webhooks should still include demo rows');
  });

  await test('static pages serve 200 HTML', async () => {
    for (const p of ['/', '/dashboard.html', '/docs.html', '/batch.html', '/radar.html', '/alerts.html', '/verify.html', '/reset.html']) {
      const res = await fetch(`${BASE_URL}${p}`);
      assert.strictEqual(res.status, 200, `${p} should be 200`);
      const ct = res.headers.get('content-type') || '';
      assert.ok(ct.includes('text/html'), `${p} should be HTML (got ${ct})`);
    }
  });

  await test('verify.html and reset.html carry the expected form/container ids', async () => {
    const verifyHtml = await (await fetch(`${BASE_URL}/verify.html`)).text();
    assert.ok(verifyHtml.includes('id="verify-result"'), 'verify.html should include the verify-result container');
    assert.ok(verifyHtml.includes('/api/v1/auth/verify'), 'verify.html should call the verify endpoint');
    assert.ok(verifyHtml.includes('/dashboard.html'), 'verify.html should link to the dashboard');
    assert.ok(verifyHtml.includes('/api/v1/auth/verify/resend'), 'verify.html should POST to the resend endpoint');
    assert.ok(verifyHtml.includes('Request a new verification link'), 'verify.html should offer to request a fresh verification link');
    assert.ok(verifyHtml.includes('resend-email'), 'verify.html should include a resend email input');
    assert.ok(verifyHtml.includes('r.ok'), 'verify.html resend must only show success on a 2xx response');
    assert.ok(verifyHtml.includes('var(--danger)'), 'verify.html should surface rate-limit / error copy in red');
    assert.ok(!verifyHtml.includes('innerHTML ='), 'verify.html must not use innerHTML (XSS hygiene)');
    assert.ok(!verifyHtml.includes('Create a new account with the same email'), 'verify.html must drop the lockout copy that misleads users into a 409 signup');

    const resetHtml = await (await fetch(`${BASE_URL}/reset.html`)).text();
    assert.ok(resetHtml.includes('id="reset-form"'), 'reset.html should include the reset-form container');
    assert.ok(resetHtml.includes('id="reset-password-input"'), 'reset.html should include the password input');
    assert.ok(resetHtml.includes('minlength="8"'), 'reset.html password input should enforce min 8');
    assert.ok(resetHtml.includes('/api/v1/auth/reset'), 'reset.html should POST to the reset endpoint');
    assert.ok(resetHtml.includes('/?auth=1'), 'reset.html should link back to sign-in');
  });

  await test('favicon.ico redirects to SVG favicon', async () => {
    const res = await fetch(`${BASE_URL}/favicon.ico`, { redirect: 'manual' });
    assert.ok([302, 301, 308].includes(res.status), 'favicon should redirect');
  });
}

// ------------------------------------------------------------------
// 2. API key provisioning
// ------------------------------------------------------------------
async function testKeyGeneration() {
  console.log('\n▶ 2. API key provisioning (/api/v1/keys/generate)');
  await test('provisions sr_live key for free tier', async () => {
    const res = await jpost('/api/v1/keys/generate', { email: 'gen@test.io', tier: 'free' });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.ok(json.data.key.startsWith('sr_live_'));
    assert.strictEqual(json.data.tier, 'free');
    assert.strictEqual(json.data.quota, 250);
  });

  await test('applies tier quota map', async () => {
    const res = await jpost('/api/v1/keys/generate', { email: 'genpro@test.io', tier: 'pro' });
    const json = await res.json();
    assert.strictEqual(json.data.quota, 100000);
    assert.strictEqual(json.data.tier, 'pro');
  });

  await test('rejects missing / invalid email', async () => {
    const noEmail = await jpost('/api/v1/keys/generate', {});
    assert.strictEqual(noEmail.status, 400);
    const badEmail = await jpost('/api/v1/keys/generate', { email: 'not-an-email' });
    assert.strictEqual(badEmail.status, 400);
  });
}

// ------------------------------------------------------------------
// 3. Key verification
// ------------------------------------------------------------------
async function testKeyVerify() {
  console.log('\n▶ 3. Key verification (/api/v1/keys/verify)');
  await test('verifies a valid key', async () => {
    const key = await provisionKey();
    const res = await fetch(`${BASE_URL}/api/v1/keys/verify?key=${key}`);
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    // Keys are stored hashed; verify returns only the masked display prefix.
    assert.ok(json.data.key.length <= 9, `verify should return a masked key (got ${json.data.key})`);
  });

  await test('verify masks the stored key and never exposes the raw key or hash', async () => {
    const key = await provisionKey('free');
    const res = await fetch(`${BASE_URL}/api/v1/keys/verify?key=${key}`);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    // Display prefix only (<= 9 chars with ellipsis), never the full raw key.
    assert.ok(json.data.key.length <= 9, `verify key should be masked (got ${json.data.key})`);
    assert.ok(!String(json.data.key).includes(key), 'verify must not echo the raw key');

    // The DB stores only the SHA-256 hash.
    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT key FROM api_keys WHERE key = ?').get(require('crypto').createHash('sha256').update(key).digest('hex'));
    conn.close();
    assert.ok(row, 'key should be stored as its SHA-256 hash');
    assert.strictEqual(row.key.length, 64);
    assert.notStrictEqual(row.key, key);
  });

  await test('returns 400 when key param missing', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/keys/verify`);
    assert.strictEqual(res.status, 400);
  });

  await test('returns 404 for unknown key', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/keys/verify?key=sr_live_bogus_0000`);
    assert.strictEqual(res.status, 404);
  });
}

// ------------------------------------------------------------------
// 4. Core analysis + auth paths
// ------------------------------------------------------------------
async function testAnalyze() {
  console.log('\n▶ 4. Core analysis & auth paths (/api/v1/analyze)');
  await test('sandbox fallback: no key still returns analysis', async () => {
    const res = await jpost('/api/v1/analyze', { domain: 'vercel.com' });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.data.domain, 'vercel.com');
    assert.ok(json.data.tech_stack !== undefined, 'analysis should include tech_stack');
    assert.ok(json.data.security_audit?.grade, 'analysis should include a security grade');
    assert.ok(json.data.estimated_monthly_spend.includes('/ mo'), 'analysis should include spend estimate');
    // Spend-honesty: the budget tier must never read as a verified lead-rank
    // band (e.g. the old "Growth ($800-3k)"). A catalog estimate must be
    // labeled as an unverified fingerprint, not a spend figure.
    assert.ok(
      /not verified spend|fingerprint/i.test(json.data.budget_tier),
      `budget_tier must not present a catalog estimate as verified spend, got: ${json.data.budget_tier}`
    );
    assert.ok(
      /not verified spend|fingerprint/i.test(json.data.budget_model.tier),
      'budget_model.tier must be labeled as unverified fingerprint'
    );
    // Auth invariant: the no-key sandbox fallback must NEVER surface pro tier or a
    // pro quota. A regression to key_tier:'pro' would hand paid data to anonymous
    // callers — this is the severity-0 leak the sandbox fix exists to block.
    assert.strictEqual(json.meta.key_tier, 'free', 'no-key sandbox fallback must be free tier, never pro');
    assert.ok(json.meta.remaining_quota !== undefined, 'no-key response should expose remaining_quota');
    assert.ok(
      Number(json.meta.remaining_quota) <= 250,
      `no-key sandbox fallback quota must stay within free tier (250), got ${json.meta.remaining_quota}`
    );
    assert.notStrictEqual(json.meta.key_tier, 'pro', 'no-key fallback must never report pro tier');
  });

  await test('rejects missing domain field', async () => {
    const res = await jpost('/api/v1/analyze', {});
    assert.strictEqual(res.status, 400);
  });

  await test('returns 500 for structurally invalid domain', async () => {
    const res = await jpost('/api/v1/analyze', { domain: 'not a real domain!!' });
    assert.strictEqual(res.status, 500);
  });

  await test('rejects invalid API key with 401', async () => {
    const res = await jpost('/api/v1/analyze', { domain: 'vercel.com' }, { 'x-api-key': 'sr_live_invalid_9999' });
    assert.strictEqual(res.status, 401);
    const json = await res.json();
    assert.ok(json.error, '401 body should describe the error');
  });

  await test('authenticates via x-api-key header', async () => {
    const key = await provisionKey('free');
    const res = await jpost('/api/v1/analyze', { domain: 'github.com' }, { 'x-api-key': key });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.meta.key_tier, 'free');
  });

  await test('authenticates via Authorization Bearer header', async () => {
    const key = await provisionKey('starter');
    const res = await jpost('/api/v1/analyze', { domain: 'stripe.com' }, { Authorization: `Bearer ${key}` });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.meta.key_tier, 'starter');
  });

  await test('authenticates via query key param', async () => {
    const key = await provisionKey('free');
    const res = await jpost(`/api/v1/analyze?key=${key}`, { domain: 'shopify.com' });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.ok(json.success === true);
  });

  await test('sets RFC rate-limit headers on authenticated calls', async () => {
    const key = await provisionKey('free');
    const res = await jpost('/api/v1/analyze', { domain: 'notion.so' }, { 'x-api-key': key });
    assert.ok(res.headers.get('x-ratelimit-limit') === '250', 'should expose monthly quota limit');
    assert.ok(res.headers.get('x-ratelimit-remaining') !== null, 'should expose remaining quota');
  });
}

// ------------------------------------------------------------------
// 5. Quota enforcement
// ------------------------------------------------------------------
async function testQuota() {
  console.log('\n▶ 5. Quota enforcement -> 429');
  await test('exhausted quota returns 429 with usage details', async () => {
    const key = await provisionKey('free');
    // Drive usage to the quota directly in the shared DB (server runs WAL mode)
    const conn = new Database(TEST_DB);
    conn.prepare('UPDATE api_keys SET current_usage = monthly_quota WHERE key = ?').run(require('crypto').createHash('sha256').update(key).digest('hex'));
    conn.close();

    const res = await jpost('/api/v1/analyze', { domain: 'vercel.com' }, { 'x-api-key': key });
    assert.strictEqual(res.status, 429);
    const json = await res.json();
    assert.strictEqual(json.error, 'Quota Exceeded');
    assert.strictEqual(json.usage, 250);
    assert.strictEqual(json.quota, 250);
  });
}

// ------------------------------------------------------------------
// 6. Batch analysis
// ------------------------------------------------------------------
async function testBatch() {
  console.log('\n▶ 6. Batch analysis (/api/v1/batch/analyze)');
  await test('analyzes an array of domains', async () => {
    const res = await jpost('/api/v1/batch/analyze', { domains: ['github.com', 'stripe.com'] });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.count, 2);
    assert.ok(json.data.every(d => d.domain), 'every result should carry a domain');
  });

  await test('caps payload at 50 domains', async () => {
    const domains = Array(60).fill('github.com');
    const res = await jpost('/api/v1/batch/analyze', { domains });
    const json = await res.json();
    assert.strictEqual(json.count, 50, 'batch should be capped at 50');
  });

  await test('rejects empty / missing domain array', async () => {
    const empty = await jpost('/api/v1/batch/analyze', { domains: [] });
    assert.strictEqual(empty.status, 400);
    const missing = await jpost('/api/v1/batch/analyze', {});
    assert.strictEqual(missing.status, 400);
  });
}

// ------------------------------------------------------------------
// 7. Visitor identify + feed
// ------------------------------------------------------------------
async function testVisitors() {
  console.log('\n▶ 7. Reverse IP visitor identify + feed');
  await test('identifies a visitor and feeds it back', async () => {
    const identify = await jpost('/api/v1/visitor/identify', { domain: 'stripe.com', path: '/pricing' });
    assert.strictEqual(identify.status, 200);
    const idJson = await identify.json();
    assert.strictEqual(idJson.success, true);
    assert.strictEqual(idJson.identified_domain, 'stripe.com');

    const feed = await fetch(`${BASE_URL}/api/v1/visitor/feed`);
    assert.strictEqual(feed.status, 200);
    const feedJson = await feed.json();
    assert.strictEqual(feedJson.success, true);
    assert.ok(feedJson.count >= 1, 'feed should be non-empty after identify');
    assert.ok(feedJson.data.some(v => v.domain === 'stripe.com'), 'feed should contain the identified visitor');
  });

  await test('identify falls back to $0 / mo on failure', async () => {
    const res = await jpost('/api/v1/visitor/identify', { domain: '127.0.0.1' });
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.estimated_spend, '$0 / mo');
  });

  await test('DELETE /api/v1/privacy/visitors removes rows for a specific IP', async () => {
    const ip = '203.0.113.55';
    const identify = await jpost('/api/v1/visitor/identify', { domain: 'delete-me.example.com', path: '/x' }, { 'x-forwarded-for': ip });
    assert.strictEqual(identify.status, 200);

    let feed = await (await fetch(`${BASE_URL}/api/v1/visitor/feed`)).json();
    assert.ok(feed.data.some(v => v.visitor_ip === ip), 'identify should record the IP before delete');

    const del = await fetch(`${BASE_URL}/api/v1/privacy/visitors`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip })
    });
    assert.strictEqual(del.status, 200);
    const delJson = await del.json();
    assert.strictEqual(delJson.success, true);
    assert.ok(delJson.deleted >= 1, `should have deleted at least 1 row (got ${delJson.deleted})`);

    feed = await (await fetch(`${BASE_URL}/api/v1/visitor/feed`)).json();
    assert.ok(!feed.data.some(v => v.visitor_ip === ip), 'feed should no longer contain the deleted IP');
  });

  await test('DELETE /api/v1/privacy/visitors with no body succeeds', async () => {
    const del = await fetch(`${BASE_URL}/api/v1/privacy/visitors`, { method: 'DELETE' });
    assert.strictEqual(del.status, 200);
    const delJson = await del.json();
    assert.strictEqual(delJson.success, true);
    assert.ok(Number.isInteger(delJson.deleted), 'response should report the number of purged rows');
  });

  await test('visitor rows are scoped to the owning account', async () => {
    await jpost('/api/v1/visitor/identify', { domain: 'stripe.com' }); // demo owner
    const feed = await fetch(`${BASE_URL}/api/v1/visitor/feed`);
    const json = await feed.json();
    assert.ok(json.data.every(v => v.owner_email === 'demo@stackradar.io'));
  });

  await test('visitor feed is scoped to the key owner, never leaking other owners', async () => {
    const ownerEmail = 'owner@test.io';
    // Seed a row belonging to a distinct owner (simulating their visitor data).
    const conn = new Database(TEST_DB);
    conn.prepare("INSERT INTO visitor_logs (visitor_ip, domain, page_path, estimated_spend, owner_email, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run('203.0.113.77', 'owner-only.example.com', '/', '$0 / mo', ownerEmail, new Date().toISOString());
    conn.close();

    const gen = await jpost('/api/v1/keys/generate', { email: ownerEmail, tier: 'free' });
    assert.strictEqual(gen.status, 200);
    const ownerKey = (await gen.json()).data.key;

    const ownerFeed = await (await fetch(`${BASE_URL}/api/v1/visitor/feed`, { headers: { 'x-api-key': ownerKey } })).json();
    assert.ok(ownerFeed.data.some(v => v.domain === 'owner-only.example.com'), 'owner key should see its own rows');
    assert.ok(ownerFeed.data.every(v => v.owner_email === ownerEmail), 'owner feed must only contain owner rows');

    const sandboxFeed = await (await fetch(`${BASE_URL}/api/v1/visitor/feed`)).json();
    assert.ok(sandboxFeed.data.every(v => v.owner_email === 'demo@stackradar.io'), 'sandbox feed must only contain demo rows');
    assert.ok(!sandboxFeed.data.some(v => v.domain === 'owner-only.example.com'), 'sandbox feed must not leak owner rows');
  });

  await test('PRIVACY_RETENTION_DAYS > 90 is clamped to a 90-day window', async () => {
    // Seed a row exactly 120 days old (older than the 90-day cap) directly in the shared DB.
    const conn = new Database(TEST_DB);
    const old = new Date(Date.now() - 120 * 86400000).toISOString();
    conn.prepare('INSERT INTO visitor_logs (visitor_ip, domain, page_path, estimated_spend, created_at) VALUES (?, ?, ?, ?, ?)')
      .run('203.0.113.200', 'old-120d.test', '/', '$0 / mo', old);
    conn.close();

    // And record a fresh visitor that must survive the purge.
    const identify = await jpost('/api/v1/visitor/identify', { domain: 'fresh-365.test', path: '/pricing' }, { 'x-forwarded-for': '203.0.113.201' });
    assert.strictEqual(identify.status, 200);

    const del = await fetch(`${BASE_URL}/api/v1/privacy/visitors`, { method: 'DELETE' });
    assert.strictEqual(del.status, 200);
    const delJson = await del.json();
    assert.strictEqual(delJson.success, true);
    assert.ok(delJson.deleted >= 1, `should have purged the 120-day-old row (got ${delJson.deleted})`);

    const feed = await (await fetch(`${BASE_URL}/api/v1/visitor/feed`)).json();
    assert.ok(!feed.data.some(v => v.domain === 'old-120d.test'), 'row older than the 90-day cap should be purged');
    assert.ok(feed.data.some(v => v.domain === 'fresh-365.test'), 'row within the 90-day window should be kept');
  });

  await test('identify: 31 rapid calls return at least one 429 (crawl + enrichment throttle)', async () => {
    // Serve the analysis from the deterministic cache so the loop only proves
    // the 30/min visitorLimiter (no live crawls / no network).
    seedCachedAnalysis('rl-visitor-ratelimit.example.com', new Date().toISOString());
    let saw429 = false;
    for (let i = 0; i < 31; i++) {
      const res = await jpost('/api/v1/visitor/identify', { domain: 'rl-visitor-ratelimit.example.com' });
      if (res.status === 429) {
        saw429 = true;
        const json = await res.json();
        assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
        break;
      }
      assert.strictEqual(res.status, 200, `identify #${i} should be allowed within the 30/min limit`);
    }
    assert.ok(saw429, 'expected at least one 429 after exceeding the visitor identify limit');
  });
}

// ------------------------------------------------------------------
// 7b. Enrichment module (lib/enrichment) — in-process, fetch stubbed
// ------------------------------------------------------------------
async function testEnrichmentModule() {
  console.log('\n▶ 7b. Enrichment module (lib/enrichment)');
  const enrichment = require('../lib/enrichment');
  const origFetch = global.fetch;

  async function withStubbedFetch(stub, fn) {
    global.fetch = stub;
    try {
      return await fn();
    } finally {
      global.fetch = origFetch;
    }
  }

  await test('ENRICHMENT_MODE=none returns source none with no company', async () => {
    const result = await enrichment.enrichCompany({ ENRICHMENT_MODE: 'none' }, '198.51.100.42');
    assert.deepStrictEqual(result, { source: 'none' });
  });

  await test('unset mode defaults to none', async () => {
    const result = await enrichment.enrichCompany({}, '198.51.100.42');
    assert.deepStrictEqual(result, { source: 'none' });
  });

  await test('rdns with a stubbed corporate PTR sets company + source rdns', async () => {
    const result = await withStubbedFetch(async (url) => {
      assert.ok(String(url).includes('dns.google/resolve'), 'rdns should query dns.google');
      assert.ok(String(url).includes('type=PTR'), 'rdns should ask for a PTR record');
      return new Response(JSON.stringify({ Status: 0, Answer: [{ data: 'host.corp.example.com.' }] }), { status: 200 });
    }, () => enrichment.enrichCompany({ ENRICHMENT_MODE: 'rdns' }, '198.51.100.42'));
    assert.strictEqual(result.source, 'rdns');
    assert.strictEqual(result.company, 'example.com');
  });

  await test('rdns with an ISP-style PTR returns none (no fabrication)', async () => {
    const result = await withStubbedFetch(async () =>
      new Response(JSON.stringify({ Status: 0, Answer: [{ data: 'c-73-1-2-3.hsd1.ca.comcast.net.' }] }), { status: 200 }),
      () => enrichment.enrichCompany({ ENRICHMENT_MODE: 'rdns' }, '198.51.100.42'));
    assert.deepStrictEqual(result, { source: 'none' });
  });

  await test('rdns returns none when the lookup fails (never throws)', async () => {
    const result = await withStubbedFetch(async () => { throw new Error('network down'); },
      () => enrichment.enrichCompany({ ENRICHMENT_MODE: 'rdns' }, '198.51.100.42'));
    assert.deepStrictEqual(result, { source: 'none' });
  });

  await test('provider mode without a URL returns none (no throw)', async () => {
    const result = await enrichment.enrichCompany(
      { ENRICHMENT_MODE: 'provider', ENRICHMENT_PROVIDER_TOKEN: 'test-token' }, '198.51.100.42');
    assert.deepStrictEqual(result, { source: 'none' });
  });

  await test('provider mode posts the IP with Bearer auth and reads company/domain', async () => {
    const calls = [];
    const result = await withStubbedFetch(async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ company: 'Acme Corp', domain: 'acme.com' }), { status: 200 });
    }, () => enrichment.enrichCompany(
      { ENRICHMENT_MODE: 'provider', ENRICHMENT_PROVIDER_URL: 'http://127.0.0.1:9/enrich', ENRICHMENT_PROVIDER_TOKEN: 'test-token' },
      '198.51.100.42'));
    assert.deepStrictEqual(result, { company: 'Acme Corp', domain: 'acme.com', source: 'provider' });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].url, 'http://127.0.0.1:9/enrich');
    assert.strictEqual(calls[0].init.headers.Authorization, 'Bearer test-token');
    assert.deepStrictEqual(JSON.parse(calls[0].init.body), { ip: '198.51.100.42' });
  });

  await test('provider mode returns none on provider failure', async () => {
    const result = await withStubbedFetch(async () => { throw new Error('boom'); },
      () => enrichment.enrichCompany(
        { ENRICHMENT_MODE: 'provider', ENRICHMENT_PROVIDER_URL: 'http://127.0.0.1:9/enrich', ENRICHMENT_PROVIDER_TOKEN: 'test-token' },
        '198.51.100.42'));
    assert.deepStrictEqual(result, { source: 'none' });
  });

  await test('provider mode never calls the provider for a spoofed / sentinel IP', async () => {
    const providerCfg = {
      ENRICHMENT_MODE: 'provider',
      ENRICHMENT_PROVIDER_URL: 'http://127.0.0.1:9/enrich',
      ENRICHMENT_PROVIDER_TOKEN: 'test-token'
    };
    let calls = 0;
    const result = await withStubbedFetch(async () => { calls++; return new Response('{}', { status: 200 }); },
      async () => {
        for (const badIp of ['not-an-ip', '1.2.3', '0.0.0.0', '999.1.1.1']) {
          const r = await enrichment.enrichCompany(providerCfg, badIp);
          assert.deepStrictEqual(r, { source: 'none' }, `${badIp} must degrade to source none`);
        }
      });
    assert.strictEqual(calls, 0, 'no provider call may be attempted for a spoofed/invalid IP');
  });

  await test('provider mode still enriches a valid private IP', async () => {
    const calls = [];
    const result = await withStubbedFetch(async (url, init) => {
      calls.push(JSON.parse(init.body));
      return new Response(JSON.stringify({ company: 'Private Co' }), { status: 200 });
    }, () => enrichment.enrichCompany(
      { ENRICHMENT_MODE: 'provider', ENRICHMENT_PROVIDER_URL: 'http://127.0.0.1:9/enrich', ENRICHMENT_PROVIDER_TOKEN: 'test-token' },
      '10.20.30.40'));
    assert.strictEqual(result.source, 'provider');
    assert.strictEqual(result.company, 'Private Co');
    assert.deepStrictEqual(calls, [{ ip: '10.20.30.40' }]);
  });
}

// ------------------------------------------------------------------
// 7c. Visitor identify stores provider enrichment; the feed includes it
// ------------------------------------------------------------------
async function testVisitorEnrichment() {
  console.log('\n▶ 7c. Visitor identify + provider enrichment end-to-end');
  const captured = [];
  const fakeProvider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      captured.push({ method: req.method, headers: req.headers, body: raw ? JSON.parse(raw) : null });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ company: 'Enriched Corp', domain: 'enriched.com' }));
    });
  });
  await new Promise((r) => fakeProvider.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fakeProvider.address().port}`;

  try {
    await stopServer();
    await startServer({
      ENRICHMENT_MODE: 'provider',
      ENRICHMENT_PROVIDER_URL: base,
      ENRICHMENT_PROVIDER_TOKEN: 'test-token'
    });

    await test('identify with a spoofed / malformed IP never calls the enrichment provider', async () => {
      // Serve the analysis from the deterministic cache so the only possible
      // outbound call would be the enrichment provider — which must never fire
      // for a spoofed x-forwarded-for value.
      seedCachedAnalysis('spoofed-ip.example.com', new Date().toISOString());
      for (const badIp of ['not-an-ip', '1.2.3']) {
        const before = captured.length;
        const identify = await jpost('/api/v1/visitor/identify', { domain: 'spoofed-ip.example.com', path: '/x' }, { 'x-forwarded-for': badIp });
        assert.strictEqual(identify.status, 200);
        const idJson = await identify.json();
        assert.strictEqual(idJson.success, true);
        assert.strictEqual(idJson.company_source, 'none', `${badIp} must degrade to source none`);
        assert.strictEqual(idJson.company, null, `${badIp} must not yield a fabricated company`);
        assert.strictEqual(captured.length, before, `no provider call may be attempted for spoofed IP ${badIp}`);
      }
    });

    await test('identify stores + returns company; the feed includes it', async () => {
      // Seed the cache so the identify analysis is served network-free.
      seedCachedAnalysis('enrich-e2e.example.com', new Date().toISOString());
      const ip = '203.0.113.99';
      const identify = await jpost('/api/v1/visitor/identify', { domain: 'enrich-e2e.example.com', path: '/pricing' }, { 'x-forwarded-for': ip });
      assert.strictEqual(identify.status, 200);
      const idJson = await identify.json();
      assert.strictEqual(idJson.success, true);
      assert.strictEqual(idJson.company, 'Enriched Corp');
      assert.strictEqual(idJson.company_source, 'provider');

      const conn = new Database(TEST_DB);
      const row = conn.prepare('SELECT company, company_source FROM visitor_logs WHERE visitor_ip = ? ORDER BY id DESC LIMIT 1').get(ip);
      conn.close();
      assert.ok(row, 'visitor row should exist');
      assert.strictEqual(row.company, 'Enriched Corp');
      assert.strictEqual(row.company_source, 'provider');

      const feed = await (await fetch(`${BASE_URL}/api/v1/visitor/feed`)).json();
      assert.ok(
        feed.data.some(v => v.company === 'Enriched Corp' && v.company_source === 'provider'),
        'feed should include the enriched company'
      );

      const call = captured[captured.length - 1];
      assert.strictEqual(call.method, 'POST');
      assert.strictEqual(call.headers.authorization, 'Bearer test-token');
      assert.deepStrictEqual(call.body, { ip });
    });

    await test('identify with a valid private IP still enriches per mode', async () => {
      seedCachedAnalysis('private-ip.example.com', new Date().toISOString());
      const privateIp = '10.20.30.40';
      const identify = await jpost('/api/v1/visitor/identify', { domain: 'private-ip.example.com', path: '/x' }, { 'x-forwarded-for': privateIp });
      assert.strictEqual(identify.status, 200);
      const idJson = await identify.json();
      assert.strictEqual(idJson.company, 'Enriched Corp');
      assert.strictEqual(idJson.company_source, 'provider');

      const call = captured[captured.length - 1];
      assert.deepStrictEqual(call.body, { ip: privateIp });
    });
  } finally {
    fakeProvider.close();
    await stopServer();
    await startServer();
  }
}

// ------------------------------------------------------------------
// 8. Competitor alerts
// ------------------------------------------------------------------
async function testAlerts() {
  console.log('\n▶ 8. Competitor alerts track + list');
  await test('tracks and lists a competitor domain', async () => {
    const track = await jpost('/api/v1/alerts/track', { domain: 'linear.app' });
    assert.strictEqual(track.status, 200);
    const tJson = await track.json();
    assert.strictEqual(tJson.success, true);

    const list = await fetch(`${BASE_URL}/api/v1/alerts/list`);
    assert.strictEqual(list.status, 200);
    const lJson = await list.json();
    assert.ok(lJson.data.some(d => d.domain === 'linear.app'), 'tracked domain should appear in the list');
  });

  await test('rejects track request without domain', async () => {
    const res = await jpost('/api/v1/alerts/track', {});
    assert.strictEqual(res.status, 400);
  });

  await test('anonymous alerts/track never attributes ownership to a body email (I2)', async () => {
    const victimEmail = `victim_alerts_${Date.now()}@test.io`;
    const track = await jpost('/api/v1/alerts/track', {
      domain: 'attacker-owned.example.com',
      email: victimEmail,
      webhook_url: 'https://evil.example.com/hook'
    });
    assert.strictEqual(track.status, 200);

    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT user_email, owner_email FROM tracked_domains WHERE domain = ?').get('attacker-owned.example.com');
    conn.close();
    assert.ok(row, 'tracked domain should exist');
    assert.strictEqual(row.owner_email, 'demo@stackradar.io', 'owner must be the demo sandbox owner on the anonymous path');
    assert.strictEqual(row.user_email, victimEmail, 'body email may remain the row user_email');

    const gen = await jpost('/api/v1/keys/generate', { email: victimEmail, tier: 'free' });
    const victimKey = (await gen.json()).data.key;
    const victimList = await (await fetch(`${BASE_URL}/api/v1/alerts/list`, { headers: { 'x-api-key': victimKey } })).json();
    assert.ok(!victimList.data.some(d => d.domain === 'attacker-owned.example.com'), 'victim list must not show the attacker-owned row');

    const sandboxList = await (await fetch(`${BASE_URL}/api/v1/alerts/list`)).json();
    assert.ok(sandboxList.data.some(d => d.domain === 'attacker-owned.example.com'), 'demo sandbox owner should see the row');
  });

  await test('dedupes repeated tracking of the same (owner, domain) — race-free (Express)', async () => {
    const domain = `dedupe-express-${Date.now()}.example.com`;
    const track = () => jpost('/api/v1/alerts/track', { domain });
    assert.strictEqual((await track()).status, 200);
    assert.strictEqual((await track()).status, 200);
    // Normalized case/trim variant resolves to the same row.
    assert.strictEqual((await jpost('/api/v1/alerts/track', { domain: `  ${domain.toUpperCase()}  ` })).status, 200);

    const conn = new Database(TEST_DB);
    const count = conn.prepare('SELECT COUNT(*) AS c FROM tracked_domains WHERE domain = ?').get(domain).c;
    conn.close();
    assert.strictEqual(count, 1, 'tracking the same domain twice must produce exactly one row');
  });
}

// ------------------------------------------------------------------
// 8b. Accounts: signup / login / me
// ------------------------------------------------------------------
async function testAuth() {
  console.log('\n▶ 8b. Accounts: signup / login / me (/api/v1/auth)');
  const email = `auth_${Date.now()}@test.io`;
  const password = 'pw-12345678';

  await test('signup creates an account: 201 + session cookie + verification email', async () => {
    const res = await jpost('/api/v1/auth/signup', { email, password, name: 'Auth Tester' });
    assert.strictEqual(res.status, 201);
    const cookie = res.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'signup should set the sr_session cookie');
    const json = await res.json();
    assert.strictEqual(json.user.email, email);
    assert.strictEqual(json.user.name, 'Auth Tester');
    assert.ok(verificationTokenFor(email), 'signup should email a verification link');

    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT email_verified FROM users WHERE email = ?').get(email);
    conn.close();
    assert.strictEqual(row.email_verified, 0, 'a new signup starts unverified');
  });

  await test('login for an unverified account returns 401 EMAIL_NOT_VERIFIED', async () => {
    const res = await jpost('/api/v1/auth/login', { email, password });
    assert.strictEqual(res.status, 401);
    const json = await res.json();
    assert.strictEqual(json.error, 'EMAIL_NOT_VERIFIED', 'unverified login must carry the specific error');
  });

  await test('verify?token= marks the account verified (200) and login works', async () => {
    await verifyAccount(email);
    const res = await jpost('/api/v1/auth/login', { email, password });
    assert.strictEqual(res.status, 200);
    const cookie = res.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'login should set the sr_session cookie');
  });

  await test('verify?token= with a consumed token returns 400', async () => {
    const token = verificationTokenFor(email);
    const res = await fetch(`${BASE_URL}/api/v1/auth/verify?token=${token}`);
    assert.strictEqual(res.status, 400);
    const json = await res.json();
    assert.ok(json.error, '400 should carry an error key');
  });

  await test('verify?token= with an unknown token returns 400', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/auth/verify?token=${'a'.repeat(64)}`);
    assert.strictEqual(res.status, 400);
  });

  await test('verify?token= with an expired token returns 400', async () => {
    const expiredEmail = `expired_${Date.now()}@test.io`;
    const signup = await jpost('/api/v1/auth/signup', { email: expiredEmail, password, name: 'Expired' });
    assert.strictEqual(signup.status, 201);
    const conn = new Database(TEST_DB);
    const userRow = conn.prepare('SELECT id FROM users WHERE email = ?').get(expiredEmail);
    const expiredToken = 'f'.repeat(64);
    conn.prepare('INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
      .run(userRow.id, crypto.createHash('sha256').update(expiredToken).digest('hex'), new Date(Date.now() - 60000).toISOString());
    conn.close();
    const res = await fetch(`${BASE_URL}/api/v1/auth/verify?token=${expiredToken}`);
    assert.strictEqual(res.status, 400);
    const json = await res.json();
    assert.strictEqual(json.error, 'Expired Token');
    assert.strictEqual(json.message, 'Your verification link has expired. Request a new one below.', 'expired-token copy should point at the resend form');
  });

  await test('GET /api/v1/auth/me returns the user with a valid session cookie', async () => {
    const login = await jpost('/api/v1/auth/login', { email, password });
    const cookie = login.headers.get('set-cookie');
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie } });
    assert.strictEqual(me.status, 200);
    const json = await me.json();
    assert.strictEqual(json.email, email);
    assert.strictEqual(json.name, 'Auth Tester');
    assert.ok(Number.isInteger(json.id), 'me should include the numeric user id');
  });

  await test('rejects a wrong password with 401', async () => {
    const res = await jpost('/api/v1/auth/login', { email, password: 'wrong-password' });
    assert.strictEqual(res.status, 401);
  });

  await test('rejects duplicate email signup with 409', async () => {
    const res = await jpost('/api/v1/auth/signup', { email, password, name: 'Duplicate' });
    assert.strictEqual(res.status, 409);
  });

  await test('GET /api/v1/auth/me without a cookie returns 401', async () => {
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`);
    assert.strictEqual(me.status, 401);
  });

  await test('logout clears the session cookie', async () => {
    const login = await jpost('/api/v1/auth/login', { email, password });
    const cookie = login.headers.get('set-cookie');
    const logout = await fetch(`${BASE_URL}/api/v1/auth/logout`, { method: 'POST', headers: { cookie } });
    assert.strictEqual(logout.status, 200);
    const cleared = logout.headers.get('set-cookie');
    assert.ok(cleared && cleared.includes('sr_session=;'), 'logout should clear the cookie');
    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie } });
    assert.strictEqual(me.status, 401);
  });

  await test('rejects signup with a short password (400)', async () => {
    const res = await jpost('/api/v1/auth/signup', { email: `short_${Date.now()}@test.io`, password: 'short' });
    assert.strictEqual(res.status, 400);
  });
}

// ------------------------------------------------------------------
// 8d. Password reset (/api/v1/auth/forgot + /reset)
// ------------------------------------------------------------------
async function testPasswordReset() {
  console.log('\n▶ 8d. Password reset (/api/v1/auth/forgot + /reset)');
  const password = 'pw-12345678';

  async function signupVerified(email) {
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Reset Tester' });
    assert.strictEqual(signup.status, 201);
    const cookie = signup.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'signup should set a session cookie');
    await verifyAccount(email);
    return cookie;
  }

  await test('forgot emails a reset link for a verified account and stores only the hash', async () => {
    const email = `forgot_${Date.now()}@test.io`;
    await signupVerified(email);
    const res = await jpost('/api/v1/auth/forgot', { email });
    assert.strictEqual(res.status, 200, 'forgot should always return 200');
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.ok(!JSON.stringify(json).includes('reset?token='), 'the raw token must never appear in a response');

    const token = resetTokenFor(email);
    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT token_hash FROM password_resets pr JOIN users u ON u.id = pr.user_id WHERE u.email = ?').get(email);
    conn.close();
    assert.ok(row, 'a password reset row should be persisted');
    assert.strictEqual(row.token_hash, crypto.createHash('sha256').update(token).digest('hex'), 'only the SHA-256 hash is stored at rest');
    assert.notStrictEqual(row.token_hash, token, 'the raw token must never be stored');
  });

  await test('forgot returns 200 for an unknown email (no account enumeration)', async () => {
    const res = await jpost('/api/v1/auth/forgot', { email: 'nobody_unknown@nowhere.io' });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
  });

  await test('forgot returns 200 but sends nothing for an unverified account', async () => {
    const email = `unverified_${Date.now()}@test.io`;
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Unverified' });
    assert.strictEqual(signup.status, 201);
    const before = serverStdout.length;
    const res = await jpost('/api/v1/auth/forgot', { email });
    assert.strictEqual(res.status, 200);
    assert.ok(!serverStdout.slice(before).includes(`To: ${email}`), 'no reset email should be sent for an unverified account');
  });

  await test('reset with the emailed token changes the password and revokes sessions', async () => {
    const email = `reset_${Date.now()}@test.io`;
    const oldCookie = await signupVerified(email);
    await jpost('/api/v1/auth/forgot', { email });
    const token = resetTokenFor(email);

    // Pre-reset session is live.
    const before = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: oldCookie } });
    assert.strictEqual(before.status, 200);

    const res = await jpost('/api/v1/auth/reset', { token, password: 'brand-new-pass-42' });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);

    // Old password fails, new one works.
    const oldLogin = await jpost('/api/v1/auth/login', { email, password });
    assert.strictEqual(oldLogin.status, 401, 'the old password must no longer work');
    const newLogin = await jpost('/api/v1/auth/login', { email, password: 'brand-new-pass-42' });
    assert.strictEqual(newLogin.status, 200, 'the new password should work');

    // Every session for the user was revoked, including the signup session.
    const after = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: oldCookie } });
    assert.strictEqual(after.status, 401, 'sessions must be revoked after a password reset');

    // The reset token is single-use: replaying it fails.
    const replay = await jpost('/api/v1/auth/reset', { token, password: 'another-pass-123' });
    assert.strictEqual(replay.status, 400, 'a consumed reset token must not be reusable');
  });

  await test('reset with an invalid token returns 400', async () => {
    const res = await jpost('/api/v1/auth/reset', { token: 'f'.repeat(64), password: 'pw-12345678' });
    assert.strictEqual(res.status, 400);
    const json = await res.json();
    assert.strictEqual(json.error, 'Invalid Token');
  });

  await test('reset with an expired token returns 400', async () => {
    const email = `expired_reset_${Date.now()}@test.io`;
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Expired' });
    assert.strictEqual(signup.status, 201);
    const conn = new Database(TEST_DB);
    const userRow = conn.prepare('SELECT id FROM users WHERE email = ?').get(email);
    const expiredToken = 'f'.repeat(64);
    conn.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
      .run(userRow.id, crypto.createHash('sha256').update(expiredToken).digest('hex'), new Date(Date.now() - 60000).toISOString());
    conn.close();
    const res = await jpost('/api/v1/auth/reset', { token: expiredToken, password: 'pw-12345678' });
    assert.strictEqual(res.status, 400);
    const json = await res.json();
    assert.strictEqual(json.error, 'Expired Token');
  });

  await test('reset with a short password returns 400', async () => {
    const email = `short_reset_${Date.now()}@test.io`;
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Short' });
    assert.strictEqual(signup.status, 201);
    const conn = new Database(TEST_DB);
    const userRow = conn.prepare('SELECT id FROM users WHERE email = ?').get(email);
    const token = 'd'.repeat(64);
    conn.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
      .run(userRow.id, crypto.createHash('sha256').update(token).digest('hex'), new Date(Date.now() + 60000).toISOString());
    conn.close();
    const res = await jpost('/api/v1/auth/reset', { token, password: 'short' });
    assert.strictEqual(res.status, 400);
    const json = await res.json();
    assert.strictEqual(json.error, 'Bad Request');
  });
}

// ------------------------------------------------------------------
// 8e. Resend verification link (/api/v1/auth/verify/resend)
// ------------------------------------------------------------------
async function testVerifyResend() {
  console.log('\n▶ 8e. Resend verification link (/api/v1/auth/verify/resend)');
  const password = 'pw-12345678';

  await test('resend always returns 200 + success for any email (no enumeration)', async () => {
    for (const email of [`resend_unknown_${Date.now()}@nowhere.io`, `resend_known_${Date.now()}@test.io`]) {
      const res = await jpost('/api/v1/auth/verify/resend', { email });
      assert.strictEqual(res.status, 200, 'resend should always return 200');
      const json = await res.json();
      assert.strictEqual(json.success, true);
      assert.ok(!JSON.stringify(json).includes('verify?token='), 'the raw token must never appear in a response');
    }
  });

  await test('resend mints a fresh 24h token only for an existing unverified account', async () => {
    const email = `resend_uv_${Date.now()}@test.io`;
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'UV' });
    assert.strictEqual(signup.status, 201);

    const before = serverStdout.length;
    const res = await jpost('/api/v1/auth/verify/resend', { email });
    assert.strictEqual(res.status, 200);
    assert.ok(serverStdout.slice(before).includes(`To: ${email}`), 'an unverified account should get a fresh verification email');
    const newToken = verificationTokenFor(email);
    assert.match(newToken, /^[0-9a-f]{64}$/, 'the fresh token should be 64 hex chars');

    const conn = new Database(TEST_DB);
    const rows = conn.prepare('SELECT COUNT(*) as c FROM email_verifications ev JOIN users u ON u.id = ev.user_id WHERE u.email = ?').get(email);
    conn.close();
    assert.strictEqual(rows.c, 2, 'signup + resend should leave two verification rows');

    const verify = await fetch(`${BASE_URL}/api/v1/auth/verify?token=${newToken}`);
    assert.strictEqual(verify.status, 200, 'the fresh token should verify');
  });

  await test('resend is a no-op (still 200) for a verified account and an unknown email', async () => {
    const email = `resend_ver_${Date.now()}@test.io`;
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Verified' });
    assert.strictEqual(signup.status, 201);
    await verifyAccount(email);

    const before = serverStdout.length;
    const res = await jpost('/api/v1/auth/verify/resend', { email });
    assert.strictEqual(res.status, 200);
    assert.ok(!serverStdout.slice(before).includes(`To: ${email}`), 'no email should be sent for a verified account');

    const before2 = serverStdout.length;
    const unknown = await jpost('/api/v1/auth/verify/resend', { email: `nobody_${Date.now()}@nowhere.io` });
    assert.strictEqual(unknown.status, 200);
    assert.strictEqual(serverStdout.length, before2, 'no email should be sent for an unknown account');
  });

  await test('resend: 6 rapid calls return at least one 429 (spam throttle)', async () => {
    await stopServer();
    await startServer();
    try {
      let saw429 = false;
      for (let i = 0; i < 6; i++) {
        const res = await jpost('/api/v1/auth/verify/resend', { email: `rl-resend-${i}_${Date.now()}@test.io` });
        if (res.status === 429) {
          saw429 = true;
          const json = await res.json();
          assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
          break;
        }
        assert.strictEqual(res.status, 200, `resend #${i} should be allowed within the 5/min limit`);
      }
      assert.ok(saw429, 'expected at least one 429 after exceeding the resend limit');
    } finally {
      await stopServer();
      await startServer();
    }
  });
}

// ------------------------------------------------------------------
// 8f. Email-verified gate on key minting for session users
// ------------------------------------------------------------------
async function testKeyVerificationGate() {
  console.log('\n▶ 8f. Email-verified gate on key minting (session users)');
  const password = 'pw-12345678';

  async function signupCookie(email) {
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Gate' });
    assert.strictEqual(signup.status, 201);
    const cookie = signup.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'signup should set the sr_session cookie');
    return cookie;
  }

  await test('unverified session: keys/generate and checkout free tier return 403 EMAIL_NOT_VERIFIED', async () => {
    const email = `gate_uv_${Date.now()}@test.io`;
    const cookie = await signupCookie(email);

    const gen = await jpost('/api/v1/keys/generate', { email: 'attacker@evil.io', tier: 'free' }, { cookie });
    assert.strictEqual(gen.status, 403);
    const genJson = await gen.json();
    assert.strictEqual(genJson.error, 'EMAIL_NOT_VERIFIED');
    assert.strictEqual(genJson.message, 'Verify your email before generating API keys.');

    const checkout = await jpost('/api/v1/checkout/session', { tier: 'free' }, { cookie });
    assert.strictEqual(checkout.status, 403);
    const chkJson = await checkout.json();
    assert.strictEqual(chkJson.error, 'EMAIL_NOT_VERIFIED');

    const conn = new Database(TEST_DB);
    const count = conn.prepare('SELECT COUNT(*) as c FROM api_keys WHERE user_email = ?').get(email).c;
    conn.close();
    assert.strictEqual(count, 0, 'no key should be minted for an unverified session');
  });

  await test('verified session: keys/generate and checkout free tier return 200', async () => {
    const email = `gate_ver_${Date.now()}@test.io`;
    const cookie = await signupCookie(email);
    await verifyAccount(email);

    const gen = await jpost('/api/v1/keys/generate', { tier: 'free' }, { cookie });
    assert.strictEqual(gen.status, 200);
    const genJson = await gen.json();
    assert.strictEqual(genJson.data.user_email, email);

    const checkout = await jpost('/api/v1/checkout/session', { tier: 'free' }, { cookie });
    assert.strictEqual(checkout.status, 200);
    const chkJson = await checkout.json();
    assert.strictEqual(chkJson.free_tier, true);
  });

  await test('no-session legacy body-email key minting is unchanged (200)', async () => {
    const email = `gate_legacy_${Date.now()}@test.io`;
    const gen = await jpost('/api/v1/keys/generate', { email, tier: 'free' });
    assert.strictEqual(gen.status, 200);
    const genJson = await gen.json();
    assert.strictEqual(genJson.data.user_email, email);

    const checkout = await jpost('/api/v1/checkout/session', { email, tier: 'free' });
    assert.strictEqual(checkout.status, 200);
    const chkJson = await checkout.json();
    assert.strictEqual(chkJson.free_tier, true);
  });
}

// ------------------------------------------------------------------
// 8g. Console mailer redacts raw tokens in the default (production) config
// ------------------------------------------------------------------
async function testMailerRedaction() {
  console.log('\n▶ 8g. Console mailer redacts raw tokens by default');

  await test('default config logs token=<redacted> and never the raw 64-hex token', async () => {
    await stopServer();
    await startServer({ MAILER_SHOW_LINKS: '0' });
    try {
      const email = `redact_${Date.now()}@test.io`;
      const signup = await jpost('/api/v1/auth/signup', { email, password: 'pw-12345678', name: 'Redact' });
      assert.strictEqual(signup.status, 201);
      assert.ok(serverStdout.includes('token=<redacted>'), 'the console mailer should log the redacted placeholder');
      assert.ok(!/\/verify\?token=[0-9a-f]{64}/.test(serverStdout), 'the raw verify link must not be logged by default');
    } finally {
      await stopServer();
      await startServer();
    }
  });
}

// ------------------------------------------------------------------
// 8c. Per-account API key ownership
// ------------------------------------------------------------------
async function testKeyOwnership() {
  console.log('\n▶ 8c. Per-account API key ownership (/api/v1/keys)');
  const password = 'pw-12345678';

  async function signupLogin(email) {
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Owner' });
    assert.strictEqual(signup.status, 201);
    const cookie = signup.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'signup should set the sr_session cookie');
    // Session-gated key minting requires a verified email.
    await verifyAccount(email);
    return cookie;
  }

  async function keyIdFor(rawKey) {
    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT id FROM api_keys WHERE key = ?').get(require('crypto').createHash('sha256').update(rawKey).digest('hex'));
    conn.close();
    assert.ok(row, 'generated key should exist in the DB');
    return row.id;
  }

  await test('generate with a session links the key to the signed-in user and it appears in /me', async () => {
    const email = `own_${Date.now()}@test.io`;
    const cookie = await signupLogin(email);
    const gen = await jpost('/api/v1/keys/generate', { email: 'attacker@evil.io', tier: 'free' }, { cookie });
    assert.strictEqual(gen.status, 200);
    const genJson = await gen.json();
    assert.strictEqual(genJson.data.user_email, email, 'session email should win over the body email');

    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie } });
    assert.strictEqual(me.status, 200);
    const json = await me.json();
    assert.ok(Array.isArray(json.keys), '/me should include a keys array');
    assert.ok(json.keys.length >= 1, '/me keys should be non-empty after generate-with-session');
    const id = await keyIdFor(genJson.data.key);
    const linked = json.keys.find(k => k.id === id);
    assert.ok(linked, 'the generated key should be listed in /me keys');
    assert.ok(linked.key.startsWith('sr_live_'), 'keys should be masked, not the raw key');
    assert.notStrictEqual(linked.key, genJson.data.key, 'the raw key must never be returned');
    assert.ok(Number.isFinite(linked.quota), 'keys should include quota');
    assert.ok(Number.isFinite(linked.current_usage), 'keys should include current_usage');
    assert.ok(linked.created_at, 'keys should include created_at');
  });

  await test('owner can revoke their own key', async () => {
    const email = `rev_${Date.now()}@test.io`;
    const cookie = await signupLogin(email);
    const gen = await jpost('/api/v1/keys/generate', { email, tier: 'free' }, { cookie });
    const genJson = await gen.json();
    const id = await keyIdFor(genJson.data.key);

    const del = await fetch(`${BASE_URL}/api/v1/keys/${id}`, { method: 'DELETE', headers: { cookie } });
    assert.strictEqual(del.status, 200);
    const delJson = await del.json();
    assert.strictEqual(delJson.success, true);

    const conn = new Database(TEST_DB);
    const gone = conn.prepare('SELECT id FROM api_keys WHERE id = ?').get(id);
    conn.close();
    assert.strictEqual(gone, undefined, 'the key row should be deleted');
  });

  await test('revoking another user key returns 403', async () => {
    const emailA = `roa_${Date.now()}@test.io`;
    const emailB = `rob_${Date.now()}@test.io`;
    const cookieA = await signupLogin(emailA);
    const cookieB = await signupLogin(emailB);

    const gen = await jpost('/api/v1/keys/generate', { email: emailA, tier: 'free' }, { cookie: cookieA });
    const genJson = await gen.json();
    const id = await keyIdFor(genJson.data.key);

    const del = await fetch(`${BASE_URL}/api/v1/keys/${id}`, { method: 'DELETE', headers: { cookie: cookieB } });
    assert.strictEqual(del.status, 403);
    const conn = new Database(TEST_DB);
    const still = conn.prepare('SELECT id FROM api_keys WHERE id = ?').get(id);
    conn.close();
    assert.ok(still, 'the other user cannot delete the key');
  });

  await test('revoking without a session returns 401', async () => {
    const del = await fetch(`${BASE_URL}/api/v1/keys/999`, { method: 'DELETE' });
    assert.strictEqual(del.status, 401);
  });

  await test('revoking an unknown key id returns 404', async () => {
    const cookie = await signupLogin(`nf_${Date.now()}@test.io`);
    const del = await fetch(`${BASE_URL}/api/v1/keys/999999`, { method: 'DELETE', headers: { cookie } });
    assert.strictEqual(del.status, 404);
  });

  await test('generate without a session still works as legacy (body email)', async () => {
    const email = `legacy_${Date.now()}@test.io`;
    const gen = await jpost('/api/v1/keys/generate', { email, tier: 'free' });
    assert.strictEqual(gen.status, 200);
    const genJson = await gen.json();
    assert.strictEqual(genJson.data.user_email, email);
    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT user_id FROM api_keys WHERE key = ?').get(require('crypto').createHash('sha256').update(genJson.data.key).digest('hex'));
    conn.close();
    assert.strictEqual(row.user_id, null, 'legacy (no-session) keys have no user_id');
  });

  await test('alerts/track attributes owner to the session user when logged in', async () => {
    const email = `track_${Date.now()}@test.io`;
    const cookie = await signupLogin(email);
    const track = await jpost('/api/v1/alerts/track', { domain: 'session-owned.example.com', email: 'spoofed@evil.io' }, { cookie });
    assert.strictEqual(track.status, 200);
    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT user_email, owner_email FROM tracked_domains WHERE domain = ?').get('session-owned.example.com');
    conn.close();
    assert.ok(row, 'tracked domain should exist');
    assert.strictEqual(row.owner_email, email, 'owner should come from the session');
    assert.strictEqual(row.user_email, email, 'user_email should come from the session');
  });
}

// ------------------------------------------------------------------
// 8d. Audit log
// ------------------------------------------------------------------
async function testAuditLog() {
  console.log('\n▶ 8d. Audit log (/api/v1/auth/audit)');
  const password = 'pw-12345678';

  async function signupLogin(email) {
    const signup = await jpost('/api/v1/auth/signup', { email, password, name: 'Audit' });
    assert.strictEqual(signup.status, 201);
    const cookie = signup.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'signup should set the sr_session cookie');
    await verifyAccount(email);
    return cookie;
  }

  await test('login / generate / revoke write audit rows visible via /auth/audit', async () => {
    const email = `audit_${Date.now()}@test.io`;
    const cookie = await signupLogin(email);

    const login = await jpost('/api/v1/auth/login', { email, password });
    assert.strictEqual(login.status, 200);

    const gen = await jpost('/api/v1/keys/generate', { email, tier: 'free' }, { cookie });
    assert.strictEqual(gen.status, 200);
    const genJson = await gen.json();
    const conn = new Database(TEST_DB);
    const row = conn.prepare('SELECT id FROM api_keys WHERE key = ?').get(require('crypto').createHash('sha256').update(genJson.data.key).digest('hex'));
    conn.close();
    assert.ok(row, 'generated key should exist in the DB');

    const del = await fetch(`${BASE_URL}/api/v1/keys/${row.id}`, { method: 'DELETE', headers: { cookie } });
    assert.strictEqual(del.status, 200);

    const audit = await fetch(`${BASE_URL}/api/v1/auth/audit`, { headers: { cookie } });
    assert.strictEqual(audit.status, 200);
    const json = await audit.json();
    assert.strictEqual(json.success, true);
    assert.ok(Array.isArray(json.data) && json.data.length >= 1, 'audit endpoint should return rows');
    const actions = json.data.map(r => r.action);
    for (const expected of ['auth.signup', 'auth.login', 'keys.generate', 'keys.revoke']) {
      assert.ok(actions.includes(expected), `audit should contain ${expected} (got ${actions.join(', ')})`);
    }
  });

  await test('GET /api/v1/auth/audit without a session returns 401', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/auth/audit`);
    assert.strictEqual(res.status, 401);
  });
}

// ------------------------------------------------------------------
// 8e. OIDC SSO (unconfigured server)
// ------------------------------------------------------------------
async function testOidcUnconfigured() {
  console.log('\n▶ 8e. OIDC SSO unconfigured (/api/v1/auth/oidc)');
  await test('callback returns 501 when OIDC envs are unset', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/auth/oidc/callback?code=c&state=s`);
    assert.ok([404, 501].includes(res.status), `unconfigured callback should be 404/501 (got ${res.status})`);
  });
  await test('login returns 501 when OIDC envs are unset', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/auth/oidc/login`);
    assert.ok([404, 501].includes(res.status), `unconfigured login should be 404/501 (got ${res.status})`);
  });
}

// ------------------------------------------------------------------
// 8f. OIDC SSO end-to-end through a local fake IdP
// ------------------------------------------------------------------
function startFakeIdp(claims) {
  const http = require('http');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, `http://127.0.0.1`);
    if (url.pathname === '/token') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'fake_access_token' }));
      });
      return;
    }
    if (url.pathname === '/userinfo') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(claims));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

async function testOidc() {
  console.log('\n▶ 8f. OIDC SSO end-to-end (/api/v1/auth/oidc)');
  const idp = await startFakeIdp({ email: 'sso-e2e@corp.io', name: 'SSO E2E', sub: 'sub_e2e' });
  const issuer = `http://127.0.0.1:${idp.port}`;

  await stopServer();
  await startServer({
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: 'test-client',
    OIDC_CLIENT_SECRET: 'test-secret'
  });
  try {
    await test('login initiates SSO by redirecting to the IdP with a state param', async () => {
      const res = await fetch(`${BASE_URL}/api/v1/auth/oidc/login`, { redirect: 'manual' });
      assert.strictEqual(res.status, 302);
      const location = res.headers.get('location');
      assert.ok(location && location.startsWith(`${issuer}/authorize`), `login should redirect to the IdP authorize URL (got ${location})`);
      const state = new URL(location).searchParams.get('state');
      assert.ok(state && state.length >= 20, 'authorize URL should carry a random state');
    });

    await test('callback with missing code/state returns 400', async () => {
      const missing = await fetch(`${BASE_URL}/api/v1/auth/oidc/callback`, { redirect: 'manual' });
      assert.strictEqual(missing.status, 400);
      const noState = await fetch(`${BASE_URL}/api/v1/auth/oidc/callback?code=abc`, { redirect: 'manual' });
      assert.strictEqual(noState.status, 400);
      const wrong = await fetch(`${BASE_URL}/api/v1/auth/oidc/callback?code=abc&state=nope`, { redirect: 'manual' });
      assert.strictEqual(wrong.status, 400);
    });

    await test('full flow creates a user, sets a session, and redirects to /dashboard.html', async () => {
      const login = await fetch(`${BASE_URL}/api/v1/auth/oidc/login`, { redirect: 'manual' });
      const state = new URL(login.headers.get('location')).searchParams.get('state');
      const cb = await fetch(`${BASE_URL}/api/v1/auth/oidc/callback?code=fake_code&state=${state}`, { redirect: 'manual' });
      assert.strictEqual(cb.status, 302);
      assert.ok(cb.headers.get('location').endsWith('/dashboard.html'), `should redirect to /dashboard.html (got ${cb.headers.get('location')})`);
      const cookie = cb.headers.get('set-cookie');
      assert.ok(cookie && cookie.includes('sr_session='), 'callback should set the sr_session cookie');

      const conn = new Database(TEST_DB);
      const user = conn.prepare('SELECT * FROM users WHERE email = ?').get('sso-e2e@corp.io');
      conn.close();
      assert.ok(user, 'the SSO user should exist in the DB');
      assert.strictEqual(user.name, 'SSO E2E');
    });

    await test('existing email links to the existing account (no duplicate user)', async () => {
      // Restart the fake IdP scoped to the linking email, then pre-create an
      // account with the same email the IdP will claim. (stopServer() wipes the
      // test DB, so the existing user must be seeded after the restart.)
      const idp2 = await startFakeIdp({ email: 'sso-link@corp.io', name: 'SSO Linked', sub: 'sub_link' });
      const issuer2 = `http://127.0.0.1:${idp2.port}`;
      await stopServer();
      await startServer({ OIDC_ISSUER: issuer2, OIDC_CLIENT_ID: 'test-client', OIDC_CLIENT_SECRET: 'test-secret' });
      try {
        const conn = new Database(TEST_DB);
        conn.prepare("INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)")
          .run('sso-link@corp.io', 'scrypt:0$0$0', 'Pre Existing');
        conn.close();

        const login = await fetch(`${BASE_URL}/api/v1/auth/oidc/login`, { redirect: 'manual' });
        const state = new URL(login.headers.get('location')).searchParams.get('state');
        const cb = await fetch(`${BASE_URL}/api/v1/auth/oidc/callback?code=fake_code&state=${state}`, { redirect: 'manual' });
        assert.strictEqual(cb.status, 302);
        assert.ok(cb.headers.get('set-cookie').includes('sr_session='), 'linked login should still set a session');

        const conn2 = new Database(TEST_DB);
        const count = conn2.prepare('SELECT COUNT(*) as c FROM users WHERE email = ?').get('sso-link@corp.io').c;
        const user = conn2.prepare('SELECT * FROM users WHERE email = ?').get('sso-link@corp.io');
        conn2.close();
        assert.strictEqual(count, 1, 'SSO should not create a duplicate user row');
        assert.strictEqual(user.name, 'Pre Existing', 'existing account should be linked as-is');
      } finally {
        await idp2.close();
      }
    });
  } finally {
    await idp.close();
    await stopServer();
    await startServer();
  }
}

// ------------------------------------------------------------------
// 9. SVG badge
// ------------------------------------------------------------------
async function testBadge() {
  console.log('\n▶ 9. Dynamic SVG trust badge');
  await test('serves SVG for a valid domain', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/badge/vercel.com.svg`);
    assert.strictEqual(res.status, 200);
    assert.ok((res.headers.get('content-type') || '').includes('image/svg+xml'));
    const body = await res.text();
    assert.ok(body.trim().startsWith('<svg'), 'badge should be SVG markup');
    assert.ok(body.includes('Grade'), 'badge should render a grade');
  });

  await test('falls back to a default SVG for invalid domains', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/badge/127.0.0.1.svg`);
    assert.strictEqual(res.status, 200);
    const body = await res.text();
    assert.ok(body.trim().startsWith('<svg'), 'fallback should still be valid SVG');
  });
}

// ------------------------------------------------------------------
// 10. Webhook trigger
// ------------------------------------------------------------------
async function testWebhookTrigger() {
  console.log('\n▶ 10. Webhook trigger endpoint (/api/v1/webhooks/trigger)');
  await test('dispatches payload for a domain', async () => {
    const res = await jpost('/api/v1/webhooks/trigger', {
      webhook_url: 'http://127.0.0.1:9/unreachable-hook',
      domain: 'stripe.com'
    });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.data.domain, 'stripe.com');
  });

  await test('rejects request missing webhook_url or domain', async () => {
    const res = await jpost('/api/v1/webhooks/trigger', {});
    assert.strictEqual(res.status, 400);
  });
}

// ------------------------------------------------------------------
// 10b. CRM adapter mapping (in-process, no server needed)
// ------------------------------------------------------------------
async function testIntegrationMapping() {
  console.log('\n▶ 10b. CRM adapter mapping (lib/integrations)');
  // Lazy require so this block does not break the suite before the module exists.
  const integrations = require('../lib/integrations');

  await test('mapAnalysisToCrmPayload flattens an analysis to the canonical payload', () => {
    const payload = integrations.mapAnalysisToCrmPayload({
      domain: 'vercel.com',
      status: 'online',
      tech_count: 12,
      total_cost_usd: 4800,
      budget_tier: 'Enterprise ($3,000+/mo)',
      security_audit: { grade: 'A+' },
      scanned_at: '2026-08-11T00:00:00.000Z',
      ignored_field: true
    });
    assert.deepStrictEqual(payload, {
      domain: 'vercel.com',
      status: 'online',
      tech_count: 12,
      total_cost_usd: 4800,
      budget_tier: 'Enterprise ($3,000+/mo)',
      security_grade: 'A+',
      scanned_at: '2026-08-11T00:00:00.000Z'
    });
  });

  await test('hubspot request mapping posts properties to /crm/v3/objects', () => {
    const req = integrations.providerRequest('hubspot', {
      objectType: 'company',
      token: 'pat-test',
      baseUrl: 'http://fake.local/',
      payload: { domain: 'x.com', status: 'online' }
    });
    assert.strictEqual(req.url, 'http://fake.local/crm/v3/objects/company');
    assert.strictEqual(req.headers.Authorization, 'Bearer pat-test');
    assert.deepStrictEqual(req.body, { properties: { domain: 'x.com', status: 'online' } });
  });

  await test('salesforce request mapping posts a flat record to /services/data', () => {
    const req = integrations.providerRequest('salesforce', {
      objectType: 'Contact',
      token: 'sf-token',
      instance: 'http://127.0.0.1:9999/',
      payload: { domain: 'x.com', status: 'online' }
    });
    assert.strictEqual(req.url, 'http://127.0.0.1:9999/services/data/v60.0/sobjects/Contact');
    assert.strictEqual(req.headers.Authorization, 'Bearer sf-token');
    assert.deepStrictEqual(req.body, { domain: 'x.com', status: 'online' });
  });

  await test('salesforce instance without a scheme defaults to an https URL', () => {
    const req = integrations.providerRequest('salesforce', {
      objectType: 'Contact',
      token: 'sf-token',
      instance: 'mycompany.my.salesforce.com',
      payload: { domain: 'x.com' }
    });
    assert.strictEqual(req.url, 'https://mycompany.my.salesforce.com/services/data/v60.0/sobjects/Contact');
  });

  await test('pushToCrm throws a provider message when credentials are missing (no network)', async () => {
    await assert.rejects(
      () => integrations.pushToCrm('hubspot', { domain: 'x.com' }, { objectType: 'company' }),
      /HUBSPOT_API_KEY/
    );
    await assert.rejects(
      () => integrations.pushToCrm('salesforce', { domain: 'x.com' }, { objectType: 'Contact', token: 't' }),
      /SALESFORCE_INSTANCE/
    );
  });
}

// ------------------------------------------------------------------
// 10c. CRM integration adapters (/api/v1/integrations/hubspot | salesforce)
// The no-credentials 502 path is the brief's failing test. The happy path
// points the providers at a local fake HTTP server and seeds the domain cache
// so the analysis is served network-free.
// ------------------------------------------------------------------
async function testIntegrations() {
  console.log('\n▶ 10c. CRM integrations (/api/v1/integrations/hubspot | salesforce)');

  const prevEnv = {
    HUBSPOT_API_KEY: process.env.HUBSPOT_API_KEY,
    HUBSPOT_API_URL: process.env.HUBSPOT_API_URL,
    SALESFORCE_TOKEN: process.env.SALESFORCE_TOKEN,
    SALESFORCE_INSTANCE: process.env.SALESFORCE_INSTANCE
  };

  // No-credentials paths must be deterministic regardless of the operator's
  // environment, so explicitly delete the credentials for this server run.
  await stopServer();
  for (const k of Object.keys(prevEnv)) delete process.env[k];
  await startServer();
  try {
    await test('integration adapter rejects missing credentials with 502', async () => {
      const res = await jpost('/api/v1/integrations/hubspot', { objectType: 'company', domain: 'vercel.com' });
      assert.strictEqual(res.status, 502);
      const json = await res.json();
      assert.match(json.message, /HUBSPOT_API_KEY/);
    });

    await test('salesforce adapter rejects missing credentials with 502', async () => {
      const res = await jpost('/api/v1/integrations/salesforce', { objectType: 'Contact', domain: 'vercel.com' });
      assert.strictEqual(res.status, 502);
      const json = await res.json();
      assert.match(json.message, /SALESFORCE_TOKEN/);
    });

    await test('integration endpoints reject a payload missing objectType/domain with 400', async () => {
      for (const p of ['/api/v1/integrations/hubspot', '/api/v1/integrations/salesforce']) {
        const res = await jpost(p, {});
        assert.strictEqual(res.status, 400, `${p} should be 400`);
        const json = await res.json();
        assert.match(json.message, /objectType/i);
      }
    });

    await test('integration endpoints reject an invalid API key with 401', async () => {
      for (const p of ['/api/v1/integrations/hubspot', '/api/v1/integrations/salesforce']) {
        const res = await jpost(p, { objectType: 'company', domain: 'vercel.com' }, { 'x-api-key': 'sr_live_bogus_0000' });
        assert.strictEqual(res.status, 401, `${p} should be 401 for a bogus key`);
        const json = await res.json();
        assert.strictEqual(json.error, 'Unauthorized');
      }
    });

    await test('integration endpoints reject an unsupported objectType with 400', async () => {
      for (const p of ['/api/v1/integrations/hubspot', '/api/v1/integrations/salesforce']) {
        const res = await jpost(p, { objectType: 'deal', domain: 'vercel.com' });
        assert.strictEqual(res.status, 400, `${p} should be 400 for objectType=deal`);
        const json = await res.json();
        assert.match(json.message, /objectType/i);
      }
    });
  } finally {
    await stopServer();
    for (const k of Object.keys(prevEnv)) {
      if (prevEnv[k] === undefined) delete process.env[k];
      else process.env[k] = prevEnv[k];
    }
    await startServer();
  }

  // Happy path: a local fake provider captures the outbound POST. Both
  // providers are pointed at it via env, and the analysis is served from the
  // seeded domain cache so nothing touches the network.
  const captured = [];
  const fakeProvider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      captured.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((r) => fakeProvider.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${fakeProvider.address().port}`;

  try {
    await stopServer();
    await startServer({
      HUBSPOT_API_URL: base,
      HUBSPOT_API_KEY: 'pat_test',
      SALESFORCE_INSTANCE: base,
      SALESFORCE_TOKEN: 'sf_test'
    });

    await test('hubspot pushes the mapped analysis and returns { success, status }', async () => {
      seedCachedAnalysis('crm-hub.example.com', new Date().toISOString());
      const res = await jpost('/api/v1/integrations/hubspot', { objectType: 'company', domain: 'crm-hub.example.com' });
      assert.strictEqual(res.status, 200);
      const json = await res.json();
      assert.deepStrictEqual(json, { success: true, status: 201 });
      const req = captured[captured.length - 1];
      assert.strictEqual(req.method, 'POST');
      assert.strictEqual(req.url, '/crm/v3/objects/company');
      assert.strictEqual(req.headers.authorization, 'Bearer pat_test');
      assert.strictEqual(req.body.properties.domain, 'crm-hub.example.com');
      assert.strictEqual(req.body.properties.tech_count, 3);
      assert.strictEqual(req.body.properties.security_grade, 'A+');
      const conn = new Database(TEST_DB);
      const row = conn.prepare('SELECT * FROM webhook_logs WHERE domain = ? ORDER BY id DESC LIMIT 1').get('crm-hub.example.com');
      conn.close();
      assert.ok(row, 'hubspot push should be logged to webhook_logs');
      assert.strictEqual(row.status, 201);
    });

    await test('salesforce pushes the mapped analysis and returns { success, status }', async () => {
      seedCachedAnalysis('crm-sf.example.com', new Date().toISOString());
      const res = await jpost('/api/v1/integrations/salesforce', { objectType: 'Contact', domain: 'crm-sf.example.com' });
      assert.strictEqual(res.status, 200);
      const json = await res.json();
      assert.deepStrictEqual(json, { success: true, status: 201 });
      const req = captured[captured.length - 1];
      assert.strictEqual(req.url, '/services/data/v60.0/sobjects/Contact');
      assert.strictEqual(req.headers.authorization, 'Bearer sf_test');
      assert.strictEqual(req.body.domain, 'crm-sf.example.com');
      assert.strictEqual(req.body.budget_tier, 'Fingerprint estimate — not verified spend');
      const conn = new Database(TEST_DB);
      const row = conn.prepare('SELECT * FROM webhook_logs WHERE domain = ? ORDER BY id DESC LIMIT 1').get('crm-sf.example.com');
      conn.close();
      assert.ok(row, 'salesforce push should be logged to webhook_logs');
      assert.strictEqual(row.status, 201);
    });
  } finally {
    fakeProvider.close();
    await stopServer();
    await startServer();
  }
}

// ------------------------------------------------------------------
// 11. Checkout session
// ------------------------------------------------------------------
async function testCheckout() {
  console.log('\n▶ 11. Checkout session (/api/v1/checkout/session)');
  await test('free tier provisions a key without Stripe', async () => {
    const res = await jpost('/api/v1/checkout/session', { email: 'free@checkout.io', tier: 'free' });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.free_tier, true);
    assert.ok(json.key_provisioned.startsWith('sr_live_'));
    assert.strictEqual(json.tier, 'free');
  });

  await test('rejects invalid email', async () => {
    const res = await jpost('/api/v1/checkout/session', { email: 'bad-email', tier: 'starter' });
    assert.strictEqual(res.status, 400);
  });

  await test('paid tier returns session url when configured, else 500', async () => {
    const res = await jpost('/api/v1/checkout/session', { email: 'paid@checkout.io', tier: 'starter' });
    if (process.env.STRIPE_SECRET_KEY) {
      const json = await res.json();
      assert.strictEqual(json.success, true);
      assert.ok(json.stripe_url.includes('stripe.com'), 'should return a stripe checkout url');
    } else {
      assert.strictEqual(res.status, 500, 'paid tier should fail when no STRIPE_SECRET_KEY is configured');
    }
  });
}

// ------------------------------------------------------------------
// 12. Payment webhooks
// ------------------------------------------------------------------
async function testPaymentWebhooks() {
  console.log('\n▶ 12. Payment webhooks (/api/webhooks/checkout)');
  await test('LemonSqueezy payload provisions a starter key', async () => {
    const res = await jpost('/api/webhooks/checkout', {
      event_name: 'order_created',
      data: { attributes: { user_email: 'ls@webhook.io' } },
      meta: {}
    });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.email, 'ls@webhook.io');
    assert.strictEqual(json.tier, 'starter');
    assert.ok(json.key_provisioned.startsWith('sr_live_'));
  });

  await test('Stripe payload provisions a pro key via plan_tier', async () => {
    const res = await jpost('/api/webhooks/checkout', {
      customer_email: 'stripe@webhook.io',
      plan_tier: 'pro'
    });
    assert.strictEqual(res.status, 200);
    const json = await res.json();
    assert.strictEqual(json.email, 'stripe@webhook.io');
    assert.strictEqual(json.tier, 'pro');
  });

  await test('unknown customer falls back to placeholder email', async () => {
    const res = await jpost('/api/webhooks/checkout', {});
    const json = await res.json();
    assert.strictEqual(json.success, true);
    assert.strictEqual(json.email, 'customer@example.com');
  });

  await test('checkout webhook never logs the raw provisioned key (bonus)', async () => {
    const res = await jpost('/api/webhooks/checkout', { customer_email: 'log-redact@webhook.io', plan_tier: 'pro' });
    const json = await res.json();
    assert.ok(json.key_provisioned.startsWith('sr_live_'), 'response must still carry the key for the caller');
    assert.ok(serverStdout.includes('Key provisioned for'), 'redacted log line should be present');
    assert.ok(!serverStdout.includes(json.key_provisioned), 'the raw API key must never be logged');
  });
}

function hmacSha256Hex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

// ------------------------------------------------------------------
// 12b. Webhook signature verification
// Restarts the server with webhook secrets configured so the endpoint
// enforces signatures, then restores the unconfigured server.
// ------------------------------------------------------------------
async function testWebhookSignatures() {
  console.log('\n▶ 12b. Webhook signature verification (/api/webhooks/checkout)');
  const STRIPE_SECRET = 'whsec_test_secret';
  const LS_SECRET = 'ls_test_secret';

  await stopServer();
  await startServer({ STRIPE_WEBHOOK_SECRET: STRIPE_SECRET, LS_WEBHOOK_SECRET: LS_SECRET });
  try {
    await test('rejects a Stripe webhook with a bad signature (401)', async () => {
      const body = { customer_email: 'sig@webhook.io', plan_tier: 'pro' };
      const res = await jpost('/api/webhooks/checkout', body, { 'stripe-signature': 't=1,v1=deadbeef' });
      assert.strictEqual(res.status, 401);
      const json = await res.json();
      assert.strictEqual(json.error, 'Invalid signature');
    });

    await test('rejects a Stripe webhook with no signature (401)', async () => {
      const res = await jpost('/api/webhooks/checkout', { customer_email: 'sig@webhook.io', plan_tier: 'pro' });
      assert.strictEqual(res.status, 401);
    });

    await test('accepts a Stripe webhook with a valid signature (200 + key)', async () => {
      const body = JSON.stringify({ customer_email: 'stripe-sig@webhook.io', plan_tier: 'pro' });
      const t = String(Date.now());
      const sig = hmacSha256Hex(STRIPE_SECRET, `${t}.${body}`);
      const res = await fetch(`${BASE_URL}/api/webhooks/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` },
        body
      });
      assert.strictEqual(res.status, 200);
      const json = await res.json();
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.email, 'stripe-sig@webhook.io');
      assert.strictEqual(json.tier, 'pro');
      assert.ok(json.key_provisioned.startsWith('sr_live_'));
    });

    await test('rejects a LemonSqueezy webhook with a bad signature (401)', async () => {
      const body = JSON.stringify({ event_name: 'order_created', data: { attributes: { user_email: 'ls-sig@webhook.io' } }, meta: {} });
      const res = await fetch(`${BASE_URL}/api/webhooks/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-signature': 'deadbeef' },
        body
      });
      assert.strictEqual(res.status, 401);
    });

    await test('accepts a LemonSqueezy webhook with a valid signature (200 + key)', async () => {
      const body = JSON.stringify({ event_name: 'order_created', data: { attributes: { user_email: 'ls-sig@webhook.io' } }, meta: {} });
      const sig = hmacSha256Hex(LS_SECRET, body);
      const res = await fetch(`${BASE_URL}/api/webhooks/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-signature': sig },
        body
      });
      assert.strictEqual(res.status, 200);
      const json = await res.json();
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.email, 'ls-sig@webhook.io');
      assert.ok(json.key_provisioned.startsWith('sr_live_'));
    });
  } finally {
    await stopServer();
    await startServer();
  }
}

// ------------------------------------------------------------------
// 12c. Webhook fail-closed under single-secret config
// Only STRIPE_WEBHOOK_SECRET is set on the spawned server: any request
// that isn't a valid Stripe-signed webhook must be rejected with 401.
// ------------------------------------------------------------------
async function testWebhookSingleSecret() {
  console.log('\n▶ 12c. Webhook fail-closed under single-secret config (/api/webhooks/checkout)');
  const STRIPE_SECRET = 'whsec_only_stripe';
  const prevStripe = process.env.STRIPE_WEBHOOK_SECRET;
  const prevLs = process.env.LS_WEBHOOK_SECRET;

  await stopServer();
  delete process.env.LS_WEBHOOK_SECRET;
  process.env.STRIPE_WEBHOOK_SECRET = STRIPE_SECRET;
  await startServer();
  try {
    await test('rejects a header-less webhook POST (401, no key minted)', async () => {
      const before = await (await fetch(`${BASE_URL}/api/v1/system/stats`)).json();
      const totalBefore = before.data.totalKeys;
      const res = await jpost('/api/webhooks/checkout', { customer_email: 'spoof@webhook.io', plan_tier: 'pro' });
      assert.strictEqual(res.status, 401);
      const json = await res.json();
      assert.strictEqual(json.error, 'Invalid signature');
      const after = await (await fetch(`${BASE_URL}/api/v1/system/stats`)).json();
      assert.strictEqual(after.data.totalKeys, totalBefore, 'no key should be minted');
    });

    await test('rejects a LemonSqueezy-style request when only Stripe is configured (401)', async () => {
      const res = await jpost('/api/webhooks/checkout', {
        event_name: 'order_created',
        data: { attributes: { user_email: 'ls@webhook.io' } },
        meta: {}
      }, { 'x-signature': 'deadbeef' });
      assert.strictEqual(res.status, 401);
    });

    await test('accepts a valid Stripe webhook under single-secret config (200 + key)', async () => {
      const body = JSON.stringify({ customer_email: 'stripe-only@webhook.io', plan_tier: 'pro' });
      const t = String(Date.now());
      const sig = hmacSha256Hex(STRIPE_SECRET, `${t}.${body}`);
      const res = await fetch(`${BASE_URL}/api/webhooks/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` },
        body
      });
      assert.strictEqual(res.status, 200);
      const json = await res.json();
      assert.strictEqual(json.success, true);
      assert.strictEqual(json.tier, 'pro');
      assert.ok(json.key_provisioned.startsWith('sr_live_'));
    });
  } finally {
    await stopServer();
    if (prevStripe === undefined) delete process.env.STRIPE_WEBHOOK_SECRET; else process.env.STRIPE_WEBHOOK_SECRET = prevStripe;
    if (prevLs === undefined) delete process.env.LS_WEBHOOK_SECRET; else process.env.LS_WEBHOOK_SECRET = prevLs;
    await startServer();
  }
}

// ------------------------------------------------------------------
// 13. SEO SSR endpoints
// ------------------------------------------------------------------
async function testSeoEndpoints() {
  console.log('\n▶ 13. SEO SSR: report, sitemap, robots, RSS');
  await test('GET /report/:domain renders a full report', async () => {
    const res = await fetch(`${BASE_URL}/report/vercel.com`);
    assert.strictEqual(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('StackRadar'), 'report should be branded');
    assert.ok(html.includes('vercel.com'), 'report should mention the domain');
    assert.ok(!html.includes('Report Generation Error'), 'report should not render an error');
  });

  await test('GET /report/:domain renders error page for invalid domain', async () => {
    const res = await fetch(`${BASE_URL}/report/127.0.0.1`);
    assert.strictEqual(res.status, 500);
    const html = await res.text();
    assert.ok(html.includes('Report Generation Error'), 'error report should render the error state');
  });

  await test('GET /sitemap.xml returns a valid urlset', async () => {
    const res = await fetch(`${BASE_URL}/sitemap.xml`);
    assert.strictEqual(res.status, 200);
    assert.ok((res.headers.get('content-type') || '').includes('application/xml'));
    const xml = await res.text();
    assert.ok(xml.includes('<?xml'), 'sitemap should be XML');
    assert.ok(xml.includes('<urlset'), 'sitemap should declare a urlset');
    assert.ok(xml.includes('/report/stripe.com'), 'sitemap should list report pages');
  });

  await test('GET /robots.txt references the sitemap', async () => {
    const res = await fetch(`${BASE_URL}/robots.txt`);
    assert.strictEqual(res.status, 200);
    const txt = await res.text();
    assert.ok(txt.includes('Sitemap: '), 'robots.txt should list the sitemap');
  });

  await test('GET /feed.xml returns an RSS feed', async () => {
    const res = await fetch(`${BASE_URL}/feed.xml`);
    assert.strictEqual(res.status, 200);
    const rss = await res.text();
    assert.ok(rss.includes('<rss version="2.0">'), 'feed should be RSS 2.0');
    assert.ok(rss.includes('/report/'), 'feed should include report links');
  });

  await test('report and feed use honest header-check wording (I6)', async () => {
    const report = await (await fetch(`${BASE_URL}/report/vercel.com`)).text();
    assert.ok(!report.includes('SSL security grade'), 'report must not sell an SSL security grade');
    assert.ok(!report.includes('Security Grade:'), 'report must not claim a security grade');
    assert.ok(!report.includes('security inspection'), 'report JSON-LD must not claim a security inspection');
    assert.ok(report.includes('HTTP security header inspection'), 'report should describe the header inspection');
    assert.ok(report.includes('HTTP Header Check'), 'report should use header-check wording');

    const rss = await (await fetch(`${BASE_URL}/feed.xml`)).text();
    assert.ok(rss.includes('HTTP Header Check:'), 'RSS title should be header-check wording');
    assert.ok(!rss.includes('SSL Security Audit'), 'RSS must not claim an SSL security audit');
  });
}

// ------------------------------------------------------------------
// 13b. CSV export endpoint
// ------------------------------------------------------------------
async function testExport() {
  console.log('\n▶ 13b. CSV export (/api/v1/export/analyses)');
  await test('export returns CSV of cached analyses', async () => {
    seedCachedAnalysis('vercel.com', new Date().toISOString());
    const res = await fetch(`${BASE_URL}/api/v1/export/analyses`);
    assert.strictEqual(res.status, 200);
    const csv = await res.text();
    assert.ok(csv.startsWith(EXPORT_CSV_HEADER), `header row should match the column list (got ${csv.split('\n')[0]})`);
    assert.ok(csv.includes('vercel.com'), 'seeded cached domain should appear in the CSV');
  });

  await test('export sets text/csv + Content-Disposition attachment', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/export/analyses`);
    assert.strictEqual(res.status, 200);
    assert.ok((res.headers.get('content-type') || '').includes('text/csv'), 'Content-Type should be text/csv');
    assert.ok((res.headers.get('content-disposition') || '').includes('attachment; filename="stackradar-analyses.csv"'), 'Content-Disposition should force an attachment download');
  });

  await test('export quotes fields containing commas and embedded quotes', async () => {
    seedCachedAnalysis('quoted-export.example.com', new Date().toISOString(), { server_header: 'nginx, "v1.0"' });
    const res = await fetch(`${BASE_URL}/api/v1/export/analyses`);
    const csv = await res.text();
    assert.ok(csv.includes('"nginx, ""v1.0"""'), 'comma + quote field should be RFC-quoted with doubled quotes');
  });

  await test('export neutralizes formula-injection values (=, +, -, @) (I5)', async () => {
    seedCachedAnalysis('=evil.example.com', new Date().toISOString(), { server_header: '=cmd|calc!A0' });
    seedCachedAnalysis('-minus.example.com', new Date().toISOString(), { server_header: '@import url()' });
    const res = await fetch(`${BASE_URL}/api/v1/export/analyses`);
    assert.strictEqual(res.status, 200);
    const csv = await res.text();
    assert.ok(csv.includes("'=cmd|calc!A0"), 'server_header starting with = should be neutralized');
    assert.ok(csv.includes("'=evil.example.com"), 'domain starting with = should be neutralized');
    assert.ok(csv.includes("'@import url()"), 'value starting with @ should be neutralized');
    assert.ok(csv.includes("'-minus.example.com"), 'domain starting with - should be neutralized');
  });

  await test('export since filter excludes rows scanned before the cutoff', async () => {
    seedCachedAnalysis('export-recent.example.com', new Date().toISOString());
    seedCachedAnalysis('export-old.example.com', '2025-01-01T00:00:00.000Z');
    const res = await fetch(`${BASE_URL}/api/v1/export/analyses?since=2026-01-01T00:00:00.000Z`);
    assert.strictEqual(res.status, 200);
    const csv = await res.text();
    assert.ok(csv.includes('export-recent.example.com'), 'recent row should be included');
    assert.ok(!csv.includes('export-old.example.com'), 'row scanned before since should be excluded');
  });

  await test('export rejects an invalid key with 401', async () => {
    const res = await fetch(`${BASE_URL}/api/v1/export/analyses?key=sr_live_bogus_0000`);
    assert.strictEqual(res.status, 401);
  });
}

// ------------------------------------------------------------------
// 13b. Organizations & memberships (Task C2)
// ------------------------------------------------------------------
async function testOrgs() {
  console.log('\n▶ 13b. Organizations (/api/v1/orgs)');

  async function signupCookie(email, name) {
    const signup = await jpost('/api/v1/auth/signup', { email, password: 'pw-12345678', name });
    assert.strictEqual(signup.status, 201, 'signup should succeed');
    const cookie = signup.headers.get('set-cookie');
    assert.ok(cookie && cookie.includes('sr_session='), 'signup should set the sr_session cookie');
    return cookie.split(';')[0];
  }

  async function createOrgAs(cookie, name) {
    const res = await jpost('/api/v1/orgs', { name }, { cookie });
    assert.strictEqual(res.status, 201, 'org create should be 201');
    const body = await res.json();
    assert.strictEqual(body.role, 'owner');
    return body;
  }

  await test('POST /api/v1/orgs creates an org owned by the session user', async () => {
    const cookie = await signupCookie(`org_owner_${Date.now()}@test.io`, 'Owner');
    const res = await jpost('/api/v1/orgs', { name: 'Acme Corp' }, { cookie });
    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.ok(body.id > 0, 'org id should be positive');
    assert.strictEqual(body.name, 'Acme Corp');
    assert.strictEqual(body.role, 'owner');
  });

  await test('POST /api/v1/orgs rejects an invalid name (400) and no session (401)', async () => {
    const cookie = await signupCookie(`org_bad_${Date.now()}@test.io`, 'Bad');
    for (const name of ['', '   ']) {
      const res = await jpost('/api/v1/orgs', { name }, { cookie });
      assert.strictEqual(res.status, 400, `name "${name}" should be rejected`);
    }
    const anon = await jpost('/api/v1/orgs', { name: 'No Session' });
    assert.strictEqual(anon.status, 401);
  });

  await test('GET /api/v1/orgs lists the user orgs with roles; 401 without a session', async () => {
    const cookie = await signupCookie(`org_list_${Date.now()}@test.io`, 'List');
    const org = await createOrgAs(cookie, 'Listed Org');
    const res = await fetch(`${BASE_URL}/api/v1/orgs`, { headers: { cookie } });
    assert.strictEqual(res.status, 200);
    const list = await res.json();
    const mine = list.find((o) => o.org_id === org.id);
    assert.ok(mine, 'the created org should appear in the list');
    assert.strictEqual(mine.name, 'Listed Org');
    assert.strictEqual(mine.role, 'owner');
    const anon = await fetch(`${BASE_URL}/api/v1/orgs`);
    assert.strictEqual(anon.status, 401);
  });

  await test('invite by email; second user activates, lists members and keys', async () => {
    const ownerEmail = `org_inv_owner_${Date.now()}@test.io`;
    const memberEmail = `org_inv_member_${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, 'Owner');
    const member = await signupCookie(memberEmail, 'Invitee');
    const org = await createOrgAs(owner, 'Invite Inc');

    const invite = await jpost(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: 'member' }, { cookie: owner });
    assert.strictEqual(invite.status, 201, 'invite should be 201');

    const activate = await jpost(`/api/v1/orgs/${org.id}/activate`, {}, { cookie: member });
    assert.strictEqual(activate.status, 200, 'activate should be 200');
    const activateBody = await activate.json();
    assert.deepStrictEqual(activateBody, { org_id: org.id });

    const membersRes = await fetch(`${BASE_URL}/api/v1/orgs/${org.id}/members`, { headers: { cookie: member } });
    assert.strictEqual(membersRes.status, 200);
    const members = await membersRes.json();
    assert.ok(members.some((m) => m.email === ownerEmail && m.role === 'owner'), 'owner should be listed');
    assert.ok(members.some((m) => m.email === memberEmail && m.role === 'member'), 'invitee should be listed');

    const keysRes = await fetch(`${BASE_URL}/api/v1/orgs/${org.id}/keys`, { headers: { cookie: member } });
    assert.strictEqual(keysRes.status, 200);

    const me = await fetch(`${BASE_URL}/api/v1/auth/me`, { headers: { cookie: member } });
    assert.strictEqual(me.status, 200);
    const meBody = await me.json();
    assert.strictEqual(meBody.org_id, org.id, '/auth/me should expose the active org id');
  });

  await test('non-members get 403 on members, keys, and activate', async () => {
    const owner = await signupCookie(`org_nm_owner_${Date.now()}@test.io`, 'Owner');
    const outsider = await signupCookie(`org_nm_out_${Date.now()}@test.io`, 'Outsider');
    const org = await createOrgAs(owner, 'Closed Org');

    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/${org.id}/members`, { headers: { cookie: outsider } })).status, 403);
    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/${org.id}/keys`, { headers: { cookie: outsider } })).status, 403);
    assert.strictEqual((await jpost(`/api/v1/orgs/${org.id}/activate`, {}, { cookie: outsider })).status, 403);
  });

  await test('a plain member cannot invite (403), the owner can', async () => {
    const ownerEmail = `org_mem_owner_${Date.now()}@test.io`;
    const memberEmail = `org_mem_member_${Date.now()}@test.io`;
    const targetEmail = `org_mem_target_${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, 'Owner');
    const member = await signupCookie(memberEmail, 'Member');
    await signupCookie(targetEmail, 'Target');
    const org = await createOrgAs(owner, 'Member Test');

    const invited = await jpost(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: 'member' }, { cookie: owner });
    assert.strictEqual(invited.status, 201);

    const forbidden = await jpost(`/api/v1/orgs/${org.id}/members`, { email: targetEmail, role: 'member' }, { cookie: member });
    assert.strictEqual(forbidden.status, 403, 'a plain member must not invite');

    const allowed = await jpost(`/api/v1/orgs/${org.id}/members`, { email: targetEmail, role: 'member' }, { cookie: owner });
    assert.strictEqual(allowed.status, 201);
  });

  await test('a key generated with an active org carries org_id and appears in org keys', async () => {
    const ownerEmail = `org_key_owner_${Date.now()}@test.io`;
    const memberEmail = `org_key_member_${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, 'Owner');
    const member = await signupCookie(memberEmail, 'Member');
    // Session-gated key minting requires a verified email.
    await verifyAccount(ownerEmail);
    await verifyAccount(memberEmail);
    const org = await createOrgAs(owner, 'Key Scoping');
    await jpost(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: 'member' }, { cookie: owner });
    await jpost(`/api/v1/orgs/${org.id}/activate`, {}, { cookie: member });

    const gen = await jpost('/api/v1/keys/generate', { tier: 'free' }, { cookie: member });
    assert.strictEqual(gen.status, 200);
    const genBody = await gen.json();
    assert.strictEqual(genBody.data.org_id, org.id, 'the generated key should carry the active org_id');

    const keysRes = await fetch(`${BASE_URL}/api/v1/orgs/${org.id}/keys`, { headers: { cookie: member } });
    const keys = await keysRes.json();
    assert.ok(keys.some((k) => k.key === `${genBody.data.key.slice(0, 8)}…`), 'the org key list should include the masked generated key');

    const legacy = await jpost('/api/v1/keys/generate', { tier: 'free' }, { cookie: owner });
    assert.strictEqual(legacy.status, 200);
    const legacyBody = await legacy.json();
    assert.strictEqual(legacyBody.data.org_id, null, 'a key generated without an active org stays unowned');
  });

  await test('invite rejects an unknown email (404) and an invalid role (400)', async () => {
    const cookie = await signupCookie(`org_404_${Date.now()}@test.io`, 'Owner');
    const org = await createOrgAs(cookie, '404 Org');

    const missing = await jpost(`/api/v1/orgs/${org.id}/members`, { email: 'nobody-unknown@nowhere.io', role: 'member' }, { cookie });
    assert.strictEqual(missing.status, 404, 'unknown invitee should 404');

    const badRole = await jpost(`/api/v1/orgs/${org.id}/members`, { email: 'nobody-unknown@nowhere.io', role: 'superadmin' }, { cookie });
    assert.strictEqual(badRole.status, 400, 'invalid role should 400');
  });

  await test('duplicate org invite returns 409 Conflict', async () => {
    const ownerEmail = `org_dup_owner_${Date.now()}@test.io`;
    const memberEmail = `org_dup_member_${Date.now()}@test.io`;
    const owner = await signupCookie(ownerEmail, 'Owner');
    const member = await signupCookie(memberEmail, 'Member');
    const org = await createOrgAs(owner, 'Dup Org');

    const first = await jpost(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: 'member' }, { cookie: owner });
    assert.strictEqual(first.status, 201, 'the first invite should succeed');

    const dup = await jpost(`/api/v1/orgs/${org.id}/members`, { email: memberEmail, role: 'member' }, { cookie: owner });
    assert.strictEqual(dup.status, 409, 'a duplicate invite should 409');
    const json = await dup.json();
    assert.strictEqual(json.error, 'Conflict');
    assert.strictEqual(json.message, 'User is already a member.');
  });

  await test('non-numeric org ids return 404 (path-id parity with the Worker)', async () => {
    const cookie = await signupCookie(`org_parity_${Date.now()}@test.io`, 'Owner');
    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/abc/members`, { headers: { cookie } })).status, 404);
    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/abc/keys`, { headers: { cookie } })).status, 404);
    assert.strictEqual((await jpost(`/api/v1/orgs/abc/activate`, {}, { cookie })).status, 404);
    assert.strictEqual((await jpost(`/api/v1/orgs/abc/members`, { email: 'x@y.io', role: 'member' }, { cookie })).status, 404);
    // Number() would coerce these to integers, but the Worker's `^\d+$` match
    // 404s them — Express must match exactly.
    for (const bad of ['1e3', '0x10', '+5', '1.0']) {
      assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/${bad}/members`, { headers: { cookie } })).status, 404, `${bad} must 404 like the Worker`);
      assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/${bad}/keys`, { headers: { cookie } })).status, 404);
      assert.strictEqual((await jpost(`/api/v1/orgs/${bad}/activate`, {}, { cookie })).status, 404);
      assert.strictEqual((await jpost(`/api/v1/orgs/${bad}/members`, { email: 'x@y.io', role: 'member' }, { cookie })).status, 404);
    }
  });

  await test('all org endpoints require a session (401)', async () => {
    assert.strictEqual((await jpost('/api/v1/orgs', { name: 'X' })).status, 401);
    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs`)).status, 401);
    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/1/members`)).status, 401);
    assert.strictEqual((await fetch(`${BASE_URL}/api/v1/orgs/1/keys`)).status, 401);
    assert.strictEqual((await jpost('/api/v1/orgs/1/activate', {})).status, 401);
    assert.strictEqual((await jpost('/api/v1/orgs/1/members', { email: 'a@b.io', role: 'member' })).status, 401);
  });
}

// ------------------------------------------------------------------
// 14. Rate limiting
// ------------------------------------------------------------------
async function testRateLimit() {
  console.log('\n▶ 14. Rate limiting -> 429');

  await test('key generation: 20 calls succeed, the 21st is rate limited (429)', async () => {
    // Restart with an explicit 20/hour limit on a fresh server so the counter
    // starts at zero. This is deterministic: no earlier test has consumed this
    // server's key-generation budget.
    await stopServer();
    await startServer({ KEY_GENERATION_RATE_MAX: '20' });
    try {
      for (let i = 0; i < 20; i++) {
        const res = await jpost('/api/v1/keys/generate', { email: `rl_${i}_${Date.now()}@test.io` });
        assert.strictEqual(res.status, 200, `generate #${i} should be allowed within the 20/hour limit`);
      }
      const blocked = await jpost('/api/v1/keys/generate', { email: `rl_21_${Date.now()}@test.io` });
      assert.strictEqual(blocked.status, 429);
      const json = await blocked.json();
      assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
    } finally {
      await stopServer();
      await startServer();
    }
  });

  await test('checkout webhook: low volume succeeds, excess returns 429', async () => {
    // A fresh server with a tiny webhook max proves both paths (test mode =
    // secrets unset, so no signature is required) deterministically.
    await stopServer();
    await startServer({ WEBHOOK_RATE_MAX: '2' });
    try {
      for (let i = 0; i < 2; i++) {
        const res = await jpost('/api/webhooks/checkout', { customer_email: `rl_wh_${i}_${Date.now()}@test.io` });
        assert.strictEqual(res.status, 200, `webhook #${i} should be allowed within the max`);
      }
      const blocked = await jpost('/api/webhooks/checkout', { customer_email: `rl_wh_over_${Date.now()}@test.io` });
      assert.strictEqual(blocked.status, 429);
      const json = await blocked.json();
      assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
    } finally {
      await stopServer();
      await startServer();
    }
  });

  await test('integration routes are rate limited with the key-generation limiter (429)', async () => {
    // KEY_GENERATION_RATE_MAX=1 proves the integration routes share the
    // key-minting budget (fresh server, no credentials -> 502 then 429).
    await stopServer();
    await startServer({ KEY_GENERATION_RATE_MAX: '1' });
    try {
      const first = await jpost('/api/v1/integrations/hubspot', { objectType: 'company', domain: 'vercel.com' });
      assert.notStrictEqual(first.status, 429, 'first integration call should be allowed within the limit');
      const blocked = await jpost('/api/v1/integrations/hubspot', { objectType: 'company', domain: 'vercel.com' });
      assert.strictEqual(blocked.status, 429, 'second integration call should be rate limited');
      const json = await blocked.json();
      assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
    } finally {
      await stopServer();
      await startServer();
    }
  });

  await test('checkout free-tier key minting is rate limited (429)', async () => {
    await stopServer();
    await startServer({ KEY_GENERATION_RATE_MAX: '1' });
    try {
      const first = await jpost('/api/v1/checkout/session', { email: 'free-rl@checkout.io', tier: 'free' });
      assert.strictEqual(first.status, 200, 'first free checkout should be allowed within the limit');
      const blocked = await jpost('/api/v1/checkout/session', { email: 'free-rl2@checkout.io', tier: 'free' });
      assert.strictEqual(blocked.status, 429, 'second free checkout should be rate limited');
      const json = await blocked.json();
      assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
    } finally {
      await stopServer();
      await startServer();
    }
  });

  await test('login: excess attempts return 429 (password-guessing throttle)', async () => {
    // Fresh server -> the login limiter (10/min per IP) starts at zero.
    await stopServer();
    await startServer();
    try {
      const email = `login-rl-${Date.now()}@test.io`;
      await jpost('/api/v1/auth/signup', { email, password: 'pw-12345678', name: 'RL' });
      await verifyAccount(email);
      let saw429 = false;
      for (let i = 0; i < 14; i++) {
        const res = await jpost('/api/v1/auth/login', { email, password: 'pw-12345678' });
        if (res.status === 429) {
          saw429 = true;
          const json = await res.json();
          assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
          break;
        }
      }
      assert.ok(saw429, 'expected at least one 429 after exceeding the login limit');
    } finally {
      await stopServer();
      await startServer();
    }
  });

  await test('forgot: 6 rapid calls return at least one 429, low volume stays 200', async () => {
    // Fresh server -> the forgot limiter (5/min per IP) starts at zero. The
    // throttle must cover valid AND invalid emails so it cannot be used to
    // probe for accounts or spam a known inbox.
    await stopServer();
    await startServer();
    try {
      for (let i = 0; i < 5; i++) {
        const res = await jpost('/api/v1/auth/forgot', { email: `rl-forgot-${i}_${Date.now()}@test.io` });
        assert.strictEqual(res.status, 200, `forgot #${i} should be allowed within the 5/min limit`);
        const json = await res.json();
        assert.strictEqual(json.success, true, 'allowed forgot calls should still return 200 + success');
      }
      const blocked = await jpost('/api/v1/auth/forgot', { email: 'rl-forgot-over@test.io' });
      assert.strictEqual(blocked.status, 429);
      const json = await blocked.json();
      assert.strictEqual(json.error, 'Too Many Requests', '429 body should name the error');
    } finally {
      await stopServer();
      await startServer();
    }
  });
}

// ------------------------------------------------------------------
async function main() {
  log('=======================================================');
  log('🕵️  StackRadar Full API Integration Test Suite');
  log('=======================================================');
  const start = Date.now();

  // Run the whole suite with a retention override > 90 to prove the purge
  // window is clamped to 90 days (never longer, per the privacy policy).
  process.env.PRIVACY_RETENTION_DAYS = '365';
  await startServer();
  try {
    await testSystem();
    await testKeyGeneration();
    await testKeyVerify();
    await testAnalyze();
    await testQuota();
    await testBatch();
    await testVisitors();
    await testEnrichmentModule();
    await testVisitorEnrichment();
    await testAuth();
    await testVerifyResend();
    await testKeyVerificationGate();
    await testMailerRedaction();
    await testKeyOwnership();
    await testPasswordReset();
    await testAuditLog();
    await testOidcUnconfigured();
    await testOidc();
    await testAlerts();
    await testBadge();
    await testWebhookTrigger();
    await testIntegrationMapping();
    await testIntegrations();
    await testCheckout();
    await testPaymentWebhooks();
    await testWebhookSignatures();
    await testWebhookSingleSecret();
    await testSeoEndpoints();
    await testExport();
    await testOrgs();
    await testRateLimit();
  } finally {
    await stopServer();
  }

  log('\n=======================================================');
  log('📊 FINAL SUMMARY');
  log('=======================================================');
  log(`Tests Passed: ${passed}  |  Failed: ${failed}`);
  log(`Total Suite Time: ${((Date.now() - start) / 1000).toFixed(1)}s`);
  if (failed > 0) {
    log('\n--- Failures ---');
    failures.forEach(f => log(`  ❌ ${f.name}: ${f.err.message}`));
  }
  log(failed === 0 ? '\n🎉 ALL API TESTS PASSED!' : `\n❌ ${failed} API TEST(S) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch(async err => {
  console.error('❌ API Suite crashed:', err);
  await stopServer();
  process.exit(1);
});

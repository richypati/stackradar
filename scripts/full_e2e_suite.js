#!/usr/bin/env node
/**
 * StackRadar Comprehensive Pre-Deployment E2E Test Suite
 *
 * Launches a headless Chrome browser, boots the local server on a test port,
 * and walks through every primary user flow across 10 stages:
 *
 *   1.  Home Page Load & Single Domain Scan        (vercel.com)
 *   2.  Quick Search Pills Interaction             (stripe.com)
 *   3.  Mass Batch CSV Exporter                    (/batch.html)
 *   4.  Reverse IP Visitor Radar Feed              (/radar.html)
 *   5.  Competitor Tracking Alerts Dashboard       (/alerts.html)
 *   6.  API Documentation & Code Tabs              (/docs.html)
 *   7.  Developer Portal & Interactive Sandbox     (/dashboard.html)
 *   8.  Checkout Modal & Stripe Session Creation
 *   9.  Dynamic SVG Trust Badge Engine             (/api/v1/badge/stripe.com.svg)
 *   10. Pre-rendered SEO Report Page               (/report/stripe.com)
 *
 * Usage:
 *   node scripts/full_e2e_suite.js
 *   E2E_BASE_URL=https://your-deployment.com node scripts/full_e2e_suite.js
 */
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TEST_PORT = Number(process.env.E2E_PORT) || 3187;
const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL || null;
const BASE_URL = EXTERNAL_BASE_URL || `http://127.0.0.1:${TEST_PORT}`;
const TEST_DB = path.join(os.tmpdir(), `stackradar-e2e-${process.pid}.db`);

let serverProc = null;
let browser = null;

const consoleErrors = [];
const pageErrors = [];

function log(msg) {
  console.log(msg);
}

function fail(stage, message) {
  throw new Error(`[Stage ${stage}] ${message}`);
}

async function assert(cond, stage, message) {
  if (!cond) fail(stage, message);
}

async function startServer() {
  if (EXTERNAL_BASE_URL) {
    log(`🌐 Running against external base URL: ${EXTERNAL_BASE_URL}`);
    await waitForServerReady(120000);
    return;
  }

  log(`🚀 Booting local test server on port ${TEST_PORT}...`);
  serverProc = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      DB_PATH: TEST_DB
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProc.stderr.on('data', d => process.stderr.write(`[server] ${d}`));
  await waitForServerReady(30000);
}

async function waitForServerReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/v1/system/stats`);
      if (res.ok) return;
    } catch (e) { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  fail(0, `Server did not become ready at ${BASE_URL}`);
}

async function stopServer() {
  if (serverProc) {
    serverProc.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 500));
    serverProc = null;
  }
  // Cleanup the temp test DB (incl. WAL/SHM sidecars)
  for (const suffix of ['', '-wal', '-shm']) {
    try { require('fs').unlinkSync(TEST_DB + suffix); } catch (e) {}
  }
}

function hookPageErrors(page, stageName) {
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(`[${stageName}] ${msg.text()}`);
  });
  page.on('pageerror', err => pageErrors.push(`[${stageName}] ${err.message}`));
}

async function scanAndVerify(page, domain, stageName) {
  await page.type('#domain-input', domain);
  await page.click('#scan-btn');
  await page.waitForSelector('#live-result .status-badge', { visible: true, timeout: 60000 });
  const text = await page.$eval('#live-result', el => el.textContent || '');
  await assert(text.includes(domain), stageName, `Scan results should mention ${domain}`);
  await assert(text.toUpperCase().includes('HEADER'), stageName, 'Scan results should render a header-check result');
  log(`   ✓ Live scan rendered for ${domain}`);
}

// ------------------------------------------------------------------
// STAGE 1: Home Page Load & Single Scan
// ------------------------------------------------------------------
async function stage1HomeScan(page) {
  const res = await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 1, `Home page returned HTTP ${res.status()}`);
  await page.waitForSelector('#hero-scanner-form', { timeout: 15000 });
  const title = await page.title();
  await assert(title.includes('StackRadar'), 1, `Unexpected page title: ${title}`);
  await scanAndVerify(page, 'vercel.com', 1);
  log('   ✓ Home page loaded with hero scanner');
}

// ------------------------------------------------------------------
// STAGE 2: Quick Search Pills Interaction
// ------------------------------------------------------------------
async function stage2QuickPills(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('button.chip', { timeout: 15000 });
  await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll('button.chip'));
    const stripeChip = chips.find(c => c.textContent.includes('stripe.com'));
    if (stripeChip) stripeChip.click();
  });
  await page.waitForSelector('#live-result .status-badge', { timeout: 60000 });
  const text = await page.$eval('#live-result', el => el.textContent || '');
  await assert(text.includes('stripe.com'), 2, 'Quick-pill scan should analyze stripe.com');
  log('   ✓ Quick search pill triggered stripe.com scan');
}

// ------------------------------------------------------------------
// STAGE 3: Mass Batch CSV Exporter
// ------------------------------------------------------------------
async function stage3BatchExporter(page) {
  const res = await page.goto(`${BASE_URL}/batch.html`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 3, `Batch page returned HTTP ${res.status()}`);
  await page.waitForSelector('#batch-form', { timeout: 15000 });

  const seeded = await page.$eval('#batch-domains-input', el => el.value || '');
  await assert(seeded.includes('stripe.com') && seeded.includes('github.com'), 3, 'Batch textarea should be pre-seeded with domains');

  await page.click('#batch-submit-btn');
  await page.waitForSelector('#batch-results-container', { timeout: 60000 });
  await page.waitForFunction(() => {
    const rows = document.querySelectorAll('#batch-table-body tr').length;
    const done = parseInt(document.querySelector('#batch-done-count')?.textContent || '0', 10);
    return rows > 0 && done > 0;
  }, { timeout: 60000 });

  const rowCount = await page.$$eval('#batch-table-body tr', rows => rows.length);
  await assert(rowCount > 0, 3, `Batch table should contain result rows (found ${rowCount})`);
  const downloadVisible = await page.$eval('#download-csv-btn', el => getComputedStyle(el).display !== 'none');
  await assert(downloadVisible, 3, 'Download CSV button should be revealed after batch completes');
  // Any angle-bracket markup in API/attacker-derived fields (server_header,
  // tech names, status, spend) must be escaped, so the table must never
  // contain an injected element — this is the escaping guarantee.
  const batchHtml = await page.$eval('#batch-table-body', el => el.innerHTML || '');
  await assert(!/<\s*img\b/i.test(batchHtml), 3, 'Batch rows must not contain an injected <img> element');
  await assert(!/<\s*script\b/i.test(batchHtml), 3, 'Batch rows must not contain an injected <script> element');
  log(`   ✓ Batch analysis produced ${rowCount} enriched rows with CSV export ready (no injected markup)`);
}

// ------------------------------------------------------------------
// STAGE 4: Reverse IP Visitor Radar Feed
// ------------------------------------------------------------------
async function stage4VisitorRadar(page) {
  // Seed a synthetic corporate visitor via the live API so the feed is non-empty
  await page.evaluate(async () => {
    await fetch('/api/v1/visitor/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'stripe.com', path: '/pricing' })
    });
  });

  const res = await page.goto(`${BASE_URL}/radar.html`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 4, `Radar page returned HTTP ${res.status()}`);
  await page.waitForSelector('#visitor-table-body tr', { timeout: 15000 });

  const rowCount = await page.$$eval('#visitor-table-body tr', rows => rows.length);
  await assert(rowCount > 0, 4, `Visitor feed should render at least one row (found ${rowCount})`);

  const snippet = await page.$eval('#radar-embed-code', el => el.textContent || '');
  assert(snippet.includes('consent'), 4, 'embed snippet should include a consent flag');
  assert(!snippet.includes('hopeful-chandrasekhar.vercel.app'), 4, 'embed snippet must use the relative production host');

  // Refresh the feed via the live reload path (loadVisitorFeed is the handler
  // the refresh button calls; puppeteer cannot target :has-text selectors).
  await page.evaluate(() => { window.loadVisitorFeed && window.loadVisitorFeed(); });
  await new Promise(r => setTimeout(r, 1500));
  log('   ✓ Visitor radar feed rendered with identified corporate traffic');

  // Stored-XSS regression: an attacker-supplied page_path containing markup
  // must be rendered as escaped text, never parsed into live elements.
  const xssPayload = '<img src=x onerror="window.__xss=1">';
  const seededXss = await page.evaluate(async (payload) => {
    const r = await fetch('/api/v1/visitor/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'example.com', path: payload })
    });
    return r.ok;
  }, xssPayload);
  await assert(seededXss, 4, 'Malicious visitor identify should be accepted for XSS testing');

  await page.evaluate(() => {
    window.__xss = undefined;
  });
  await page.evaluate(() => { window.loadVisitorFeed && window.loadVisitorFeed(); });
  await page.waitForFunction(() => {
    const body = document.querySelector('#visitor-table-body');
    return body && (body.textContent || '').includes('<img src=x');
  }, { timeout: 15000 });

  const xssCheck = await page.$eval('#visitor-table-body', (el) => ({
    textContent: el.textContent || '',
    innerHTML: el.innerHTML || '',
    imgCount: el.querySelectorAll('img').length,
    xss: typeof window.__xss === 'undefined' ? 'undefined' : window.__xss
  }));
  await assert(xssCheck.textContent.includes(xssPayload), 4, 'Feed should render the payload as literal escaped text');
  await assert(xssCheck.innerHTML.includes('&lt;img src=x'), 4, 'Feed row HTML should contain the escaped &lt;img form');
  await assert(xssCheck.imgCount === 0, 4, `No <img> element should be created from the payload (found ${xssCheck.imgCount})`);
  await assert(xssCheck.xss === 'undefined', 4, `Payload onerror must not execute (window.__xss=${xssCheck.xss})`);
  log('   ✓ Radar feed escapes attacker-controlled page_path (no element injection, no execution)');
}

// ------------------------------------------------------------------
// STAGE 5: Competitor Tracking Alerts Dashboard
// ------------------------------------------------------------------
async function stage5Alerts(page) {
  // Seed a tracked competitor domain via the API
  await page.evaluate(async () => {
    await fetch('/api/v1/alerts/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain: 'linear.app' })
    });
  });

  const res = await page.goto(`${BASE_URL}/alerts.html`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 5, `Alerts page returned HTTP ${res.status()}`);
  await page.waitForSelector('#track-form', { timeout: 15000 });

  // Track a second domain through the actual form UI
  await page.type('#track-domain-input', 'openai.com');
  await page.click('#track-form button[type="submit"]');
  await page.waitForFunction(() => {
    const text = document.querySelector('#tracked-table-body')?.textContent || '';
    return text.includes('openai.com');
  }, { timeout: 15000 });

  const tableText = await page.$eval('#tracked-table-body', el => el.textContent || '');
  await assert(tableText.includes('linear.app'), 5, 'Tracked table should include seeded linear.app domain');
  log('   ✓ Competitor alert tracking verified through form submission');
}

// ------------------------------------------------------------------
// STAGE 6: API Documentation & Code Tabs
// ------------------------------------------------------------------
async function stage6Docs(page) {
  const res = await page.goto(`${BASE_URL}/docs.html`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 6, `Docs page returned HTTP ${res.status()}`);
  await page.waitForSelector('#tab-curl', { timeout: 15000 });

  await assert(await isVisible(page, '#code-curl'), 6, 'cURL tab should be visible by default');
  for (const tab of ['js', 'py', 'go', 'php']) {
    await page.click(`#tab-${tab}`);
    await assert(await isVisible(page, `#code-${tab}`), 6, `Code block #code-${tab} should be visible after tab switch`);
  }
  log('   ✓ All code SDK tabs (cURL / JS / Python / Go / PHP) verified');
}

async function isVisible(page, selector) {
  return page.$eval(selector, el => {
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden';
  }).catch(() => false);
}

// ------------------------------------------------------------------
// STAGE 7: Developer Portal & Interactive Sandbox
// ------------------------------------------------------------------
async function stage7Dashboard(page) {
  // An anonymous buyer returning from Stripe lands on /dashboard.html?session_id=...
  // The auth gate must NOT redirect them, so app.js can provision their paid key.
  const returnUrl = `${BASE_URL}/dashboard.html?session_id=cs_test_e2e&email=stripe-return@e2e.test&tier=starter`;
  const returnRes = await page.goto(returnUrl, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(returnRes.status() < 400, 7, `Dashboard payment-return page returned HTTP ${returnRes.status()}`);
  await page.waitForSelector('#sandbox-form', { timeout: 15000 });
  await assert(!page.url().includes('/?auth=1'), 7, 'Dashboard payment return must not redirect to /?auth=1');
  log('   ✓ Anonymous Stripe return (session_id) bypasses the auth gate');

  // The dashboard is auth-gated: establish a session first via the new auth
  // endpoint so the client-side gate sees /auth/me return 200 and lets us in.
  const sessionEmail = `e2e_${Date.now()}@stackradar.io`;
  const signup = await page.evaluate(async (email) => {
    const r = await fetch('/api/v1/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ email, password: 'pw-12345678', name: 'E2E User' })
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  }, sessionEmail);
  await assert(signup.status === 201, 7, `Dashboard signup failed (HTTP ${signup.status}): ${JSON.stringify(signup.body)}`);

  const res = await page.goto(`${BASE_URL}/dashboard.html`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 7, `Dashboard page returned HTTP ${res.status()}`);
  await page.waitForSelector('#sandbox-form', { timeout: 15000 });

  const key = await page.$eval('#dash-key-display', el => el.value);
  await assert(key.length > 0, 7, 'Dashboard should expose an active API key');

  await page.click('#sandbox-submit');
  await page.waitForFunction(() => {
    const out = document.querySelector('#sandbox-response')?.textContent || '';
    return out.includes('"success": true') || out.includes('"success":true');
  }, { timeout: 60000 });
  log('   ✓ Interactive sandbox returned a live 200 OK JSON payload');

  // Auth UI: the dashboard shows a Sign out action for the session user.
  const signOut = await page.evaluate(() => {
    return [...document.querySelectorAll('a,button')].some(el => /sign out/i.test(el.textContent || ''));
  });
  await assert(signOut, 7, 'Dashboard should expose a Sign out action for the logged-in user');

  // Organizations & Team UI: the org management controls render on the dashboard.
  await assert(await isVisible(page, '#org-name-input'), 7, 'Org name input should be visible on the dashboard');
  await assert(await isVisible(page, '#org-create-btn'), 7, 'Org create button should be visible on the dashboard');
  await assert(await isVisible(page, '#org-list'), 7, 'Org list container should be visible on the dashboard');

  // Creating an org through the UI refreshes the list and surfaces the new org.
  const orgName = `E2E Org ${Date.now()}`;
  await page.type('#org-name-input', orgName);
  await page.click('#org-create-btn');
  await page.waitForFunction((name) => {
    const list = document.querySelector('#org-list');
    return list && (list.textContent || '').includes(name);
  }, { timeout: 15000 }, orgName);
  const orgRowText = await page.$eval('#org-list', el => el.textContent || '');
  await assert(orgRowText.includes('owner'), 7, 'Newly created org row should show the owner role badge');
  log('   ✓ Org created through the dashboard UI and listed with owner role');

  // Members/Keys toggle: a single click must open the panel and keep it open
  // (regression for duplicate click handlers that immediately re-closed it),
  // and a second click must close it.
  const orgId = await page.$eval('[data-toggle-org]', el => el.dataset.toggleOrg);
  await page.click(`[data-toggle-org="${orgId}"]`);
  await page.waitForFunction((id) => {
    const panel = document.getElementById(`org-details-${id}`);
    return panel && getComputedStyle(panel).display !== 'none';
  }, { timeout: 15000 }, orgId);
  await page.waitForFunction((id) => {
    const panel = document.getElementById(`org-details-${id}`);
    return panel && (panel.textContent || '').includes('Members');
  }, { timeout: 15000 }, orgId);
  const openDisplay = await page.$eval(`#org-details-${orgId}`, el => getComputedStyle(el).display);
  await assert(openDisplay !== 'none', 7, 'Org details panel should stay open after a single toggle click');
  await page.click(`[data-toggle-org="${orgId}"]`);
  const closedDisplay = await page.$eval(`#org-details-${orgId}`, el => getComputedStyle(el).display);
  await assert(closedDisplay === 'none', 7, 'A second toggle click should close the org details panel');
  log('   ✓ Members/Keys toggle opens on one click and toggles cleanly (no double-bound handlers)');

  // Toast messages must render as plain text: an <img onerror> payload in a
  // message must not be parsed as HTML, must not create elements, and must not
  // execute (stored-XSS regression for org names/emails flowing into toasts).
  const toastCheck = await page.evaluate(() => {
    const flag = '__stackradar_toast_xss';
    window[flag] = 0;
    const payload = `<img src=x onerror="window['${flag}']=1">`;
    showToast(payload, 'success');
    const container = document.getElementById('toast-container');
    return {
      triggered: window[flag],
      textContent: container ? container.textContent : '',
      imgCount: container ? container.querySelectorAll('img').length : -1
    };
  });
  await assert(toastCheck.triggered === 0, 7, 'Toast XSS payload must not execute (onerror must not fire)');
  await assert(toastCheck.imgCount === 0, 7, 'Toast must not create an <img> element from the message');
  await assert(toastCheck.textContent.includes('<img src=x'), 7, 'Toast textContent should contain the literal payload string');
  log('   ✓ Toast messages render as textContent, not HTML (no injected elements)');

  // A logged-out visitor is bounced to /?auth=1, which must open the login/signup modal.
  // The sr_session cookie is HttpOnly, so JS cannot delete it — sign out through
  // the real logout endpoint (revokes the session and clears the cookie) so the
  // following stages run without a stale session.
  const loggedOut = await page.evaluate(async () => {
    const r = await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
    return r.ok;
  });
  await assert(loggedOut, 7, 'logout should revoke the session and clear the cookie');
  await page.evaluate(() => { document.cookie = 'sr_session=; Max-Age=0; Path=/'; });
  await page.goto(`${BASE_URL}/?auth=1`, { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('#auth-modal', { timeout: 15000 });
  await assert(await isVisible(page, '#auth-modal'), 7, 'Auth modal should open on /?auth=1');
  log('   ✓ Auth modal opens for a logged-out visitor (?auth=1)');

  // Password-reset email links land on reset.html / verify.html, which must
  // load and carry the elements the email flows depend on.
  const resetRes = await page.goto(`${BASE_URL}/reset.html?token=${'ab'.repeat(32)}`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(resetRes.status() < 400, 7, `reset.html returned HTTP ${resetRes.status()}`);
  await page.waitForSelector('#reset-form', { timeout: 15000 });
  await page.waitForSelector('#reset-password-input', { timeout: 15000 });
  const pwMin = await page.$eval('#reset-password-input', el => el.getAttribute('minlength'));
  await assert(pwMin === '8', 7, `reset password input should enforce minlength=8 (got ${pwMin})`);
  log('   ✓ reset.html loads with the reset form and password field');

  const verifyRes = await page.goto(`${BASE_URL}/verify.html`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(verifyRes.status() < 400, 7, `verify.html returned HTTP ${verifyRes.status()}`);
  await page.waitForSelector('#verify-result', { timeout: 15000 });
  log('   ✓ verify.html loads with its result container');
}

// ------------------------------------------------------------------
// STAGE 8: Checkout Modal & Stripe Session Creation
// ------------------------------------------------------------------
async function stage8Checkout(page) {
  await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('button[onclick="requestKey(\'free\')"]', { timeout: 15000 });

  // Open the checkout modal through the Free plan button (no Stripe card needed)
  await page.click('button[onclick="requestKey(\'free\')"]');
  await page.waitForSelector('#checkout-modal', { timeout: 10000 });
  await assert(await isVisible(page, '#checkout-modal'), 8, 'Checkout modal should open');

  const testEmail = `e2e_${Date.now()}@stackradar.io`;
  await page.type('#modal-email-input', testEmail);
  await page.click('#modal-submit-btn');

  await page.waitForSelector('#modal-success-state', { visible: true, timeout: 30000 });
  const provisionedKey = await page.$eval('#modal-key-output', el => el.value);
  await assert(/^sr_live_/.test(provisionedKey), 8, `Free checkout should provision an sr_live key (got: ${provisionedKey})`);
  log(`   ✓ Checkout modal provisioned API key for ${testEmail}`);

  // Verify paid-tier Stripe session creation endpoint (only when a key is configured)
  if (process.env.STRIPE_SECRET_KEY) {
    const stripeRes = await page.evaluate(async () => {
      try {
        const r = await fetch('/api/v1/checkout/session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'stripe@e2e.test', tier: 'starter' })
        });
        return { status: r.status, json: await r.json().catch(() => null) };
      } catch (e) {
        return { error: e.message };
      }
    });
    if (stripeRes.json && stripeRes.json.success && stripeRes.json.stripe_url) {
      log(`   ✓ Stripe Checkout Session created: ${stripeRes.json.stripe_url}`);
    } else {
      fail(8, `Stripe session creation failed: ${JSON.stringify(stripeRes)}`);
    }
  } else {
    log('   ℹ Stripe paid-tier session skipped (STRIPE_SECRET_KEY not configured)');
  }
}

// ------------------------------------------------------------------
// STAGE 9: Dynamic SVG Trust Badge Engine
// ------------------------------------------------------------------
async function stage9Badge(page) {
  const res = await page.goto(`${BASE_URL}/api/v1/badge/stripe.com.svg`, { waitUntil: 'networkidle2', timeout: 45000 });
  await assert(res.status() < 400, 9, `Badge endpoint returned HTTP ${res.status()}`);
  const contentType = res.headers()['content-type'] || '';
  await assert(contentType.includes('image/svg+xml'), 9, `Badge content-type should be image/svg+xml (got: ${contentType})`);
  const body = await res.text();
  await assert(body.trim().startsWith('<svg'), 9, 'Badge body should be an SVG document');
  log('   ✓ Dynamic SVG trust badge generated with correct content-type');
}

// ------------------------------------------------------------------
// STAGE 10: Pre-rendered SEO Report Page
// ------------------------------------------------------------------
async function stage10Report(page) {
  const res = await page.goto(`${BASE_URL}/report/stripe.com`, { waitUntil: 'networkidle2', timeout: 60000 });
  await assert(res.status() < 400, 10, `Report page returned HTTP ${res.status()}`);
  const title = await page.title();
  await assert(title.includes('stripe.com') && title.includes('StackRadar'), 10, `Unexpected report title: ${title}`);
  const text = await page.$eval('body', el => el.textContent || '');
  await assert(text.includes('stripe.com'), 10, 'Report body should reference the analyzed domain');
  await assert(!text.includes('Report Generation Error'), 10, 'Report page should not render an error');
  log('   ✓ Pre-rendered SEO report page served for stripe.com');
}

const STAGES = [
  { name: 'Stage 1: Home Page Load & Single Scan', fn: stage1HomeScan },
  { name: 'Stage 2: Quick Search Pills Interaction', fn: stage2QuickPills },
  { name: 'Stage 3: Mass Batch CSV Exporter', fn: stage3BatchExporter },
  { name: 'Stage 4: Reverse IP Visitor Radar Feed', fn: stage4VisitorRadar },
  { name: 'Stage 5: Competitor Tracking Alerts', fn: stage5Alerts },
  { name: 'Stage 6: API Docs & Code SDK Tabs', fn: stage6Docs },
  { name: 'Stage 7: Dev Portal & Interactive Sandbox', fn: stage7Dashboard },
  { name: 'Stage 8: Checkout Modal & Stripe Session', fn: stage8Checkout },
  { name: 'Stage 9: Dynamic SVG Trust Badge Engine', fn: stage9Badge },
  { name: 'Stage 10: Pre-rendered SEO Report Page', fn: stage10Report }
];

async function main() {
  log('=======================================================');
  log('🕵️  StackRadar Full E2E Test Suite (10 Stages)');
  log('=======================================================');
  const overallStart = Date.now();
  let passed = 0;

  const { default: puppeteer } = await import('puppeteer');
  await startServer();

  browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  page.setDefaultNavigationTimeout(60000);
  hookPageErrors(page, 'suite');

  for (const stage of STAGES) {
    const stageStart = Date.now();
    try {
      log(`\n▶ ${stage.name}`);
      await stage.fn(page);
      log(`   ✅ PASSED (${Date.now() - stageStart}ms)`);
      passed++;
    } catch (err) {
      log(`   ❌ FAILED: ${err.message}`);
      consoleErrors.push(`[${stage.name}] ${err.message}`);
    }
  }

  // Final assertions: zero JS errors / console errors
  const jsErrors = pageErrors.length;
  const consoleErrCount = consoleErrors.length;

  log('\n=======================================================');
  log('📊 FINAL SUMMARY');
  log('=======================================================');
  log(`Stages Passed: ${passed} / ${STAGES.length}`);
  log(`JS Runtime Errors: ${jsErrors}`);
  log(`Console Errors: ${consoleErrCount}`);
  if (consoleErrCount > 0) {
    log('\n--- Console / Runtime Errors Captured ---');
    consoleErrors.forEach(e => log(`  • ${e}`));
  }
  log(`Total Suite Time: ${((Date.now() - overallStart) / 1000).toFixed(1)}s`);

  const ok = passed === STAGES.length && jsErrors === 0 && consoleErrCount === 0;
  log(ok ? '\n🎉 ALL 10 E2E STAGES PASSED WITH ZERO ERRORS!' : '\n❌ E2E SUITE FAILED');

  return ok ? 0 : 1;
}

main()
  .then(async code => {
    if (browser) await browser.close();
    await stopServer();
    process.exit(code);
  })
  .catch(async err => {
    console.error('❌ E2E Suite crashed:', err);
    if (browser) await browser.close();
    await stopServer();
    process.exit(1);
  });

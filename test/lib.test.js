/**
 * StackRadar Library Unit Test Suite
 *
 * Exercises the untested functional surface of the lib modules:
 *   - lib/db.js        (API key lifecycle, quotas, cache, visitors, alerts, stats)
 *   - lib/seo.js       (report HTML, sitemap, robots, RSS, badge SVG)
 *   - lib/payments.js  (plan map, activation email, HMAC verify, Stripe error path)
 *   - lib/signatures.js(tech fingerprint matcher across the full signature DB)
 *   - lib/prober.js    (SSRF safety, normalization, invalid-input guards)
 *   - lib/monitor.js   (export surface only - no live network)
 *
 * Usage:
 *   node test/lib.test.js
 */
const assert = require('assert');
const os = require('os');
const fs = require('fs');
const http = require('http');
const path = require('path');

// Isolate the DB from any real environment / repo data
const TEST_DB = path.join(os.tmpdir(), `stackradar-lib-${process.pid}.db`);
process.env.DB_PATH = TEST_DB;

const { TIER_QUOTAS } = require('../lib/db');
const db = require('../lib/db');
const seo = require('../lib/seo');
const payments = require('../lib/payments');
const { SIGNATURES, matchSignatures } = require('../lib/signatures');
const { isSafeDomain, normalizeDomain, analyzeDomain, evaluateSecurity, computeBudgetModel } = require('../lib/prober');
const prober = require('../lib/prober');
const { runMaintenanceCycle, runScheduledExport } = require('../lib/monitor');
const mailer = require('../lib/mailer');
const auth = require('../lib/auth');

let passed = 0;
let failed = 0;
const failures = [];

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed++;
      console.log(`  ✓ ${name}`);
    })
    .catch((err) => {
      failed++;
      failures.push({ name, err });
      console.log(`  ❌ ${name}: ${err.message}`);
    });
}

// ------------------------------------------------------------------
// lib/db.js — API Key Lifecycle & Quotas
// ------------------------------------------------------------------
async function testDb() {
  console.log('\n▶ lib/db.js: API key lifecycle & quotas');

  await test('createApiKey provisions sr_live keys per tier with correct quota', () => {
    const freeKey = db.createApiKey('free@test.io', 'free');
    assert.ok(freeKey.key.startsWith('sr_live_'), 'free key should start with sr_live_');
    assert.strictEqual(freeKey.tier, 'free');
    assert.strictEqual(freeKey.quota, TIER_QUOTAS.free);
    assert.ok(freeKey.resetAt && freeKey.resetAt.includes('T'), 'resetAt should be ISO datetime');

    assert.strictEqual(db.createApiKey('pro@test.io', 'pro').quota, TIER_QUOTAS.pro);
    assert.strictEqual(db.createApiKey('scale@test.io', 'scale').quota, TIER_QUOTAS.scale);
    assert.strictEqual(db.createApiKey('starter@test.io', 'starter').quota, TIER_QUOTAS.starter);
    assert.strictEqual(db.createApiKey('bogus@test.io', 'not-a-tier').quota, TIER_QUOTAS.free, 'unknown tier should fall back to free');
  });

  await test('getApiKey returns the stored record and null for unknown keys', () => {
    const created = db.createApiKey('lookup@test.io');
    const record = db.getApiKey(created.key);
    assert.ok(record, 'created key should be retrievable');
    assert.strictEqual(record.user_email, 'lookup@test.io');
    assert.strictEqual(record.tier, 'free');
    assert.strictEqual(db.getApiKey('sr_live_does_not_exist'), null);
    assert.strictEqual(db.getApiKey(undefined), null);
    assert.strictEqual(db.getApiKey(null), null);
  });

  await test('sandbox key is pinned to free tier (severity-0) and is idempotent', () => {
    const sandbox = db.getOrCreateSandboxKey();
    assert.strictEqual(sandbox.key.length, 64, 'sandbox key is stored as a SHA-256 hash');
    // Severity-0: the no-key sandbox fallback must be free tier, never pro.
    assert.strictEqual(sandbox.tier, 'free');
    assert.strictEqual(db.getOrCreateSandboxKey().key, sandbox.key, 'sandbox key should be stable across calls');
    const viaGet = db.getApiKey('sr_live_demo_sandbox_8888');
    assert.ok(viaGet && viaGet.key === sandbox.key, 'getApiKey should resolve the demo sandbox key');
  });

  await test('createApiKey persists only a SHA-256 hash + display prefix', () => {
    const created = db.createApiKey('hash@test.io', 'free');
    const row = db.db.prepare('SELECT key, key_prefix FROM api_keys WHERE key = ?').get(db.hashApiKey(created.key));
    assert.ok(row, 'row should be findable by the hash');
    assert.strictEqual(row.key, db.hashApiKey(created.key), 'stored key must be the hash');
    assert.notStrictEqual(row.key, created.key, 'raw key must not be stored');
    assert.strictEqual(row.key.length, 64);
    assert.strictEqual(row.key_prefix, db.keyPrefix(created.key));
  });

  await test('getApiKey resolves a hashed key by its raw value and a legacy plaintext row', () => {
    const created = db.createApiKey('hash-lookup@test.io');
    const record = db.getApiKey(created.key);
    assert.ok(record, 'created key should be retrievable');
    assert.strictEqual(record.key, db.hashApiKey(created.key));
    assert.strictEqual(record.key_prefix, db.keyPrefix(created.key));

    // Legacy plaintext row (pre-rotation) must still authenticate.
    const legacyRaw = 'sr_live_legacy_plaintext_key';
    db.db.prepare(
      "INSERT INTO api_keys (user_email, key, tier, monthly_quota, current_usage, reset_at) VALUES (?, ?, 'free', 250, 0, ?)"
    ).run('legacy@test.io', legacyRaw, new Date(Date.now() + 86400000).toISOString());
    const legacy = db.getApiKey(legacyRaw);
    assert.ok(legacy, 'legacy plaintext key should still resolve');
    assert.strictEqual(legacy.user_email, 'legacy@test.io');
  });

  await test('incrementKeyUsage bumps current_usage by 1 (on the stored key value)', () => {
    const created = db.createApiKey('usage@test.io');
    const stored = db.getApiKey(created.key).key; // the persisted hash
    const before = db.getApiKey(created.key).current_usage;
    db.incrementKeyUsage(stored);
    assert.strictEqual(db.getApiKey(created.key).current_usage, before + 1);
  });

  await test('domain cache stores, reads, and upserts parsed JSON', () => {
    db.cacheDomain('cached.example.com', { domain: 'cached.example.com', tech_count: 3 }, 3600);
    const hit = db.getCachedDomain('CACHED.EXAMPLE.COM ');
    assert.ok(hit, 'cache should be case-insensitive');
    assert.strictEqual(hit.tech_count, 3);

    db.cacheDomain('cached.example.com', { domain: 'cached.example.com', tech_count: 9 }, 3600);
    assert.strictEqual(db.getCachedDomain('cached.example.com').tech_count, 9, 'upsert should overwrite');
  });

  await test('getCachedDomain exposes updated_at on cached rows', () => {
    db.cacheDomain('provenance.example.com', { domain: 'provenance.example.com', tech_count: 4 }, 3600);
    const hit = db.getCachedDomain('provenance.example.com');
    assert.ok(hit, 'cache should return the row');
    assert.strictEqual(typeof hit.updated_at, 'string', 'updated_at should be a string');
    assert.ok(!Number.isNaN(new Date(hit.updated_at).getTime()), 'updated_at should parse to a valid Date');
  });

  await test('expired cache entries are ignored and purged by cleanExpiredCache', () => {
    db.cacheDomain('expired.example.com', { domain: 'expired.example.com' }, -60);
    assert.strictEqual(db.getCachedDomain('expired.example.com'), null, 'expired entry should not be returned');
    const res = db.cleanExpiredCache();
    assert.ok(Number.isInteger(res.changes), 'cleanExpiredCache should return a run result');
  });

  await test('visitor logging round-trips through getRecentVisitors', () => {
    db.logVisitor('203.0.113.7', 'corp.example.com', '/pricing', '$10k / mo');
    const recent = db.getRecentVisitors(5);
    assert.ok(recent.length >= 1, 'visitor feed should be non-empty');
    assert.ok(recent.some(v => v.domain === 'corp.example.com' && v.visitor_ip === '203.0.113.7'));
  });

  await test('tracked domains round-trip through getTrackedDomains', () => {
    db.addTrackedDomain('tracker@test.io', 'linear.app');
    const list = db.getTrackedDomains('tracker@test.io');
    assert.ok(list.some(d => d.domain === 'linear.app'));
    assert.strictEqual(db.getTrackedDomains('nobody@test.io').length, 0);
  });

  await test('getSystemStats reports numeric aggregates', () => {
    const stats = db.getSystemStats();
    for (const k of ['totalCached', 'totalKeys', 'totalRequests', 'avgLatencyMs']) {
      assert.ok(Number.isFinite(stats[k]), `${k} should be numeric`);
    }
    assert.ok(stats.totalKeys >= 1, 'at least the sandbox key should be counted');
  });
}

// ------------------------------------------------------------------
// lib/db.js — organizations & memberships (C1)
// ------------------------------------------------------------------
async function testOrgs() {
  console.log('\n▶ lib/db.js: organizations & memberships (C1)');

  await test('createOrg makes the owner an owner member', () => {
    const owner = db.createUser(`org_owner_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'Owner');
    const org = db.createOrg(owner.id, 'Acme Corp');
    assert.ok(org.id > 0, 'org id should be positive');
    assert.strictEqual(org.name, 'Acme Corp');
    assert.strictEqual(org.owner_user_id, owner.id);
    assert.strictEqual(org.role, 'owner');

    const members = db.getOrgMembers(org.id);
    assert.strictEqual(members.length, 1);
    assert.strictEqual(members[0].user_id, owner.id);
    assert.strictEqual(members[0].email, owner.email);
    assert.strictEqual(members[0].role, 'owner');
  });

  await test('addMember/getOrgMembers round-trip and getOrgRole returns the role', () => {
    const owner = db.createUser(`org_rt_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'RT Owner');
    const member = db.createUser(`org_rt_m_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'RT Member');
    const org = db.createOrg(owner.id, 'Round Trip Inc');
    db.addMember(org.id, member.id, 'member');

    const members = db.getOrgMembers(org.id);
    assert.strictEqual(members.length, 2);
    const m = members.find((r) => r.user_id === member.id);
    assert.strictEqual(m.email, member.email);
    assert.strictEqual(m.name, 'RT Member');
    assert.strictEqual(m.role, 'member');

    assert.strictEqual(db.getOrgRole(org.id, member.id), 'member');
    assert.strictEqual(db.getOrgRole(org.id, owner.id), 'owner');
    assert.strictEqual(db.getOrgRole(org.id, 999999), null);
  });

  await test('addMember rejects an invalid role', () => {
    const owner = db.createUser(`org_bad_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'Bad');
    const org = db.createOrg(owner.id, 'Bad Org');
    assert.throws(() => db.addMember(org.id, owner.id, 'superadmin'), /role/i);
  });

  await test('addMember throws on a duplicate membership (primary-key violation)', () => {
    const owner = db.createUser(`dup_owner_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'Dup');
    const org = db.createOrg(owner.id, 'Dup Constraint');
    assert.throws(
      () => db.addMember(org.id, owner.id, 'member'),
      /unique/i,
      'adding an existing (user_id, org_id) pair should violate the memberships primary key'
    );
  });

  await test('getSessionUser exposes emailVerified from the users row', () => {
    const user = db.createUser(`se_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'SE');
    const tokenHash = auth.sha256Hex('session-email-verified-token');
    db.createSession(tokenHash, user.id, auth.sessionExpiryDate());
    const req = { headers: { cookie: `sr_session=session-email-verified-token` } };
    assert.strictEqual(auth.getSessionUser(req).emailVerified, false, 'a fresh signup session should be unverified');
    db.setUserEmailVerified(user.id);
    assert.strictEqual(auth.getSessionUser(req).emailVerified, true, 'after verification the session reflects it');
  });

  await test('getUserOrgs lists a user orgs with roles', () => {
    const owner = db.createUser(`org_uo_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'UO');
    const alpha = db.createOrg(owner.id, 'Alpha');
    const beta = db.createOrg(owner.id, 'Beta');
    const orgs = db.getUserOrgs(owner.id);
    assert.ok(orgs.length >= 2, 'owner should be in both orgs');
    const a = orgs.find((o) => o.org_id === alpha.id);
    assert.strictEqual(a.name, 'Alpha');
    assert.strictEqual(a.role, 'owner');
    const b = orgs.find((o) => o.org_id === beta.id);
    assert.strictEqual(b.name, 'Beta');
    assert.strictEqual(b.role, 'owner');
  });

  await test('api_keys.org_id and sessions.org_id columns exist', () => {
    const keyCols = db.db.prepare('PRAGMA table_info(api_keys)').all().map((c) => c.name);
    assert.ok(keyCols.includes('org_id'), 'api_keys should have org_id');
    const sessionCols = db.db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
    assert.ok(sessionCols.includes('org_id'), 'sessions should have org_id');
  });

  await test('createApiKey with an orgId stores api_keys.org_id', () => {
    const owner = db.createUser(`org_key_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'Key');
    const org = db.createOrg(owner.id, 'Keys R Us');
    const key = db.createApiKey(owner.email, 'free', owner.id, org.id);
    const row = db.db.prepare('SELECT org_id FROM api_keys WHERE key = ?').get(db.hashApiKey(key.key));
    assert.strictEqual(row.org_id, org.id);
  });

  await test('createApiKey without an orgId stores NULL', () => {
    const owner = db.createUser(`org_nk_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'NK');
    const key = db.createApiKey(owner.email, 'free', owner.id);
    const row = db.db.prepare('SELECT org_id FROM api_keys WHERE key = ?').get(db.hashApiKey(key.key));
    assert.strictEqual(row.org_id, null);
  });

  await test('getOrgKeys returns only the org keys masked via key_prefix', () => {
    const owner = db.createUser(`org_gk_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'GK');
    const org = db.createOrg(owner.id, 'Masked Keys');
    const key = db.createApiKey(owner.email, 'free', owner.id, org.id);
    db.createApiKey('other@test.io', 'free');
    const keys = db.getOrgKeys(org.id);
    assert.strictEqual(keys.length, 1, 'only the org key should be listed');
    assert.strictEqual(keys[0].key, db.keyPrefix(key.key), 'key should be masked via key_prefix');
    assert.notStrictEqual(keys[0].key, key.key, 'raw key must not be returned');
  });

  await test('setSessionOrg/getSessionOrgId round-trip', () => {
    const owner = db.createUser(`org_ss_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'SS');
    const org = db.createOrg(owner.id, 'Session Org');
    const tokenHash = auth.sha256Hex('c1-session-token');
    const expiresAt = new Date(Date.now() + 86400000).toISOString();
    db.createSession(tokenHash, owner.id, expiresAt);
    assert.strictEqual(db.getSessionOrgId(tokenHash), null);
    db.setSessionOrg(tokenHash, org.id);
    assert.strictEqual(db.getSessionOrgId(tokenHash), org.id);
  });
}

// ------------------------------------------------------------------
// lib/seo.js — SEO / SSR generators
// ------------------------------------------------------------------
async function testSeo() {
  console.log('\n▶ lib/seo.js: report, sitemap, robots, RSS & badge generators');

  const analysis = {
    domain: 'example.com',
    status: 'online',
    server_header: 'Vercel',
    response_time_ms: 120,
    analyzed_at: '2026-08-10T00:00:00.000Z',
    tech_count: 2,
    tech_stack: [
      { name: 'Next.js', category: 'Web Framework' },
      { name: 'Vercel', category: 'Cloud Infrastructure' }
    ],
    security_audit: {
      grade: 'A+',
      score: 92,
      assessment_type: 'header_inspection',
      label: 'HTTP header inspection (not a penetration test)',
      checks: [
        { name: 'HSTS Header', status: 'pass', detail: 'enabled' },
        { name: 'X-Frame-Options', status: 'fail', detail: 'missing' }
      ]
    },
    estimated_monthly_spend: '$1,200 / mo',
    budget_tier: 'Growth'
  };

  await test('generateReportHTML renders domain, tech, grade & escaping', () => {
    const html = seo.generateReportHTML(analysis, 'https://stackradar.io');
    assert.ok(html.includes('example.com'), 'report should contain the domain');
    assert.ok(html.includes('StackRadar'), 'report should be branded');
    assert.ok(html.includes('Next.js') && html.includes('Web Framework'), 'report should render tech badges');
    assert.ok(html.includes('Header Check') && html.includes('(92/100)'), 'report should render the header-check grade + score');
    assert.ok(html.includes('HTTP header inspection (not a penetration test)'), 'report should render the honest header-inspection label');
    assert.ok(html.includes('https://stackradar.io/report/example.com'), 'report should include canonical url');
    assert.ok(!html.includes('Report Generation Error'), 'report should not contain error text');
  });

  await test('generateReportHTML escapes unsanitized input (XSS)', () => {
    const evil = {
      ...analysis,
      domain: '<script>alert(1)</script>',
      server_header: '"><img src=x onerror=alert(1)>'
    };
    const html = seo.generateReportHTML(evil, 'https://stackradar.io');
    assert.ok(!html.includes('<script>alert(1)</script>'), 'domain should be HTML-escaped');
    assert.ok(html.includes('&lt;script&gt;'), 'escaped domain should appear as entities');
  });

  await test('generateSitemapXML produces valid urlset with base + popular domains', () => {
    const xml = seo.generateSitemapXML('https://stackradar.io');
    assert.ok(xml.startsWith('<?xml'), 'sitemap should be XML');
    assert.ok(xml.includes('<urlset'), 'sitemap should declare a urlset');
    assert.ok(xml.includes('<loc>https://stackradar.io/</loc>'), 'sitemap should include home');
    assert.ok(xml.includes('<loc>https://stackradar.io/report/stripe.com</loc>'), 'sitemap should include report pages');
    for (const d of seo.POPULAR_DOMAINS) {
      assert.ok(xml.includes(`/report/${d}`), `sitemap should include ${d}`);
    }
  });

  await test('generateSitemapXML dedupes custom domains', () => {
    const xml = seo.generateSitemapXML('https://x.io', ['stripe.com', 'custom.io']);
    assert.ok(xml.includes('/report/custom.io'), 'custom domain should be added');
    const count = xml.split('/report/stripe.com').length - 1;
    assert.strictEqual(count, 1, 'stripe.com should appear exactly once');
  });

  await test('generateRobotsTXT references the sitemap', () => {
    const txt = seo.generateRobotsTXT('https://stackradar.io');
    assert.ok(txt.includes('User-agent: *'), 'robots should allow all agents');
    assert.ok(txt.includes('Sitemap: https://stackradar.io/sitemap.xml'), 'robots should point at the sitemap');
  });

  await test('generateRSSXML produces valid RSS channel with feed items', () => {
    const rss = seo.generateRSSXML('https://stackradar.io');
    assert.ok(rss.startsWith('<?xml'), 'feed should be XML');
    assert.ok(rss.includes('<rss version="2.0">'), 'feed should declare RSS 2.0');
    assert.ok(rss.includes('<channel>'), 'feed should declare a channel');
    assert.ok(rss.includes('StackRadar Developer Tech Intelligence Feed'), 'feed should be titled');
    for (const d of seo.POPULAR_DOMAINS) {
      assert.ok(rss.includes(`/report/${d}`), `feed should include ${d}`);
    }
  });

  await test('generateBadgeSVG colors by grade and embeds metrics', () => {
    const good = seo.generateBadgeSVG('stripe.com', 'A+', 100, 50);
    assert.ok(good.startsWith('<svg'), 'badge should be SVG');
    assert.ok(good.includes('#10b981'), 'A+ should use green');
    assert.ok(good.includes('Grade A+'), 'badge should show the grade');
    assert.ok(good.includes('50ms'), 'badge should show latency');

    const bad = seo.generateBadgeSVG('bad.example.com', 'C', 40, 900);
    assert.ok(bad.includes('#ef4444'), 'C should use red');
  });

  await test('escapeHTML covers all dangerous entities and null input', () => {
    assert.strictEqual(seo.escapeHTML('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#039;&lt;/a&gt;');
    assert.strictEqual(seo.escapeHTML(''), '');
    assert.strictEqual(seo.escapeHTML(null), '');
    assert.strictEqual(seo.escapeHTML(undefined), '');
    assert.strictEqual(seo.escapeHTML('plain text'), 'plain text');
  });
}

// ------------------------------------------------------------------
// lib/payments.js — plans, emails, webhook HMAC, Stripe error path
// ------------------------------------------------------------------
async function testPayments() {
  console.log('\n▶ lib/payments.js: plans, activation email, HMAC & Stripe');

  await test('PLANS map defines all tiers with price/quota', () => {
    assert.strictEqual(payments.PLANS.starter.price, 29);
    assert.strictEqual(payments.PLANS.starter.quota, 10000);
    assert.strictEqual(payments.PLANS.pro.price, 99);
    assert.strictEqual(payments.PLANS.pro.quota, 100000);
    assert.strictEqual(payments.PLANS.scale.price, 249);
    assert.strictEqual(payments.PLANS.scale.quota, 500000);
  });

  await test('generateKeyActivationEmail embeds recipient, key, tier & quota', () => {
    const email = payments.generateKeyActivationEmail('dev@example.com', 'sr_live_abc123', 'starter', 10000);
    assert.ok(email.includes('dev@example.com'), 'email should address the recipient');
    assert.ok(email.includes('sr_live_abc123'), 'email should include the API key');
    assert.ok(email.includes('STARTER'), 'email should show the tier');
    assert.ok(email.includes('10,000 requests'), 'email should format the quota');
  });

  await test('verifyLemonSqueezySignature accepts valid HMAC and rejects tampered', async () => {
    const crypto = require('crypto');
    const body = JSON.stringify({ event_name: 'order_created' });
    const secret = 'webhook_secret';
    const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');
    assert.strictEqual(payments.verifyLemonSqueezySignature(body, digest, secret), true);
    assert.strictEqual(payments.verifyLemonSqueezySignature(body, 'deadbeef', secret), false);
    assert.strictEqual(payments.verifyLemonSqueezySignature(body, '', secret), true, 'empty sig should pass in test mode');
    assert.strictEqual(payments.verifyLemonSqueezySignature(body, digest, ''), true, 'empty secret should pass in test mode');
  });

  await test('createStripeCheckoutSession rejects when secret key is missing', async () => {
    const prev = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      await assert.rejects(
        payments.createStripeCheckoutSession('dev@example.com', 'starter', 'https://stackradar.io'),
        /Stripe Secret Key is not configured/
      );
    } finally {
      if (prev !== undefined) process.env.STRIPE_SECRET_KEY = prev;
    }
  });
}

// ------------------------------------------------------------------
// lib/signatures.js — full tech fingerprint matcher
// ------------------------------------------------------------------
async function testSignatures() {
  console.log('\n▶ lib/signatures.js: technology fingerprint matcher');

  await test('matches frameworks via HTML patterns', () => {
    const html = '<div id="root" data-reactroot=""><script src="/_next/static/x.js"></script><script>ga(\'create\')</script><script src="https://js.stripe.com/v3/"></script></div>';
    const names = matchSignatures({}, html).map(m => m.name);
    for (const expected of ['React', 'Next.js', 'Google Analytics', 'Stripe']) {
      assert.ok(names.includes(expected), `should detect ${expected}`);
    }
  });

  await test('matches infrastructure via response headers', () => {
    const headers = {
      'server': 'cloudflare',
      'x-vercel-id': 'iad1::::',
      'x-powered-by': 'Next.js',
      'x-shopify-stage': 'production'
    };
    const names = matchSignatures(headers, '').map(m => m.name);
    for (const expected of ['Cloudflare', 'Vercel', 'Next.js', 'Shopify']) {
      assert.ok(names.includes(expected), `should detect ${expected} from headers`);
    }
  });

  await test('matches CMS & builders', () => {
    const html = '<meta name="generator" content="WordPress 6.0"><link rel="stylesheet" href="/wp-content/themes/x/style.css"><script src="https://assets.website-files.com/foo.js"></script>';
    const names = matchSignatures({}, html).map(m => m.name);
    assert.ok(names.includes('WordPress'), 'should detect WordPress');
    assert.ok(names.includes('Webflow'), 'should detect Webflow');
  });

  await test('returns empty for unknown fingerprints', () => {
    assert.strictEqual(matchSignatures({ 'x-unknown-fingerprint': 'zzz' }, '<html>nothing here</html>').length, 0);
    assert.strictEqual(matchSignatures({}, '').length, 0);
    assert.strictEqual(matchSignatures(null, null).length, 0);
  });

  // Regression tests for the customer's highest-FP rows (FP reduction target #1).
  // A host-shaped pattern must fire only when the vendor is actually LOADED, not
  // when it appears in a footer credit, sponsor link, or prefetch/preconnect hint.
  await test('FP regression: bare anchor links and prefetch hints are NOT tech usage', () => {
    // mouseflow.com FP class: <link rel="dns-prefetch" href="https://fast.wistia.com">
    const prefetchHtml = '<html><head><link data-rocket-prefetch href="https://fast.wistia.com" rel="dns-prefetch"><link rel="preconnect" href="//mux.com"></head><body>powered by</body></html>';
    const prefetchNames = matchSignatures({}, prefetchHtml).map((m) => m.name);
    assert.ok(!prefetchNames.includes('Wistia'), 'dns-prefetch hint must not detect Wistia');
    assert.ok(!prefetchNames.includes('Mux'), 'preconnect hint must not detect Mux');

    // tailwindcss.com FP class: sponsor <a href> links in a footer grid.
    const anchorHtml = '<div><a href="https://mux.com/?utm_source=tailwindcss">Mux</a><a href="https://imagekit.io/">ImageKit</a><a href="https://sanity.io/?utm_source=tailwind">Sanity</a></div>';
    const anchorNames = matchSignatures({}, anchorHtml).map((m) => m.name);
    assert.ok(!anchorNames.includes('Mux'), 'anchor link must not detect Mux');
    assert.ok(!anchorNames.includes('ImageKit'), 'anchor link must not detect ImageKit');
    assert.ok(!anchorNames.includes('Sanity'), 'anchor link must not detect Sanity');
  });

  await test('FP regression: bare "hugo" prose does not detect Hugo; generator meta does', () => {
    const prose = matchSignatures({}, '<body>the hugo the author wrote in his hugo years</body>').map((m) => m.name);
    assert.ok(!prose.includes('Hugo'), 'bare "hugo" prose must not detect Hugo');
    const generated = matchSignatures({}, '<meta name="generator" content="Hugo 0.120">').map((m) => m.name);
    assert.ok(generated.includes('Hugo'), 'generator meta must detect Hugo');
  });

  await test('FP regression: host-shaped pattern STILL fires on a real resource load', () => {
    // A genuine script/src load of the same vendor must still be detected.
    const loadHtml = '<html><script src="https://mux.com/latest/js/player.js"></script><script src="https://cdn.sanity.io/images/x/logo.png"></script><script src="https://js.stripe.com/v3/"></script></html>';
    const names = matchSignatures({}, loadHtml).map((m) => m.name);
    assert.ok(names.includes('Mux'), 'src load of mux.com should detect Mux');
    assert.ok(names.includes('Sanity'), 'src load of cdn.sanity.io should detect Sanity');
    assert.ok(names.includes('Stripe'), 'src load of js.stripe.com/v3 should detect Stripe');
  });

  await test('header matching is case-insensitive on keys', () => {
    const names = matchSignatures({ 'X-Powered-By': 'Nuxt', 'Server': 'Vercel' }, '').map(m => m.name);
    assert.ok(names.includes('Nuxt.js'), 'should match Nuxt via uppercase header key');
    assert.ok(names.includes('Vercel'), 'should match Vercel via uppercase header key');
  });

  await test('signature DB has 300+ entries with required fields, source and evidence', () => {
    assert.ok(SIGNATURES.length >= 300, `signature DB should have 300+ entries (has ${SIGNATURES.length})`);
    for (const sig of SIGNATURES) {
      assert.ok(sig.name, 'signature requires a name');
      assert.ok(sig.category, 'signature requires a category');
      assert.ok(typeof sig.confidence === 'string', 'signature requires confidence');
      assert.ok(Number.isFinite(sig.estimated_cost ?? 0), 'signature cost must be numeric');
      assert.ok(
        Array.isArray(sig.htmlPatterns) && (typeof sig.headers === 'object' || Array.isArray(sig.cspHosts)),
        'signature requires htmlPatterns + headers (or cspHosts)',
      );
      assert.strictEqual(typeof sig.source, 'string', 'signature requires a source');
      assert.ok(Array.isArray(sig.evidence) && sig.evidence.length > 0, 'signature requires non-empty evidence');
    }
  });

  await test('estimated costs feed the budget calculation in prober', async () => {
    // Stripe (1500) + Fastly (2000) + HubSpot (2200) should exceed the Enterprise threshold
    const html = '<script src="https://js.stripe.com/v3/"></script>';
    const headers = { 'via': 'fastly', 'x-fastly-request-id': 'x' };
    const matches = matchSignatures(headers, html);
    const total = matches.reduce((sum, t) => sum + (t.estimated_cost || 0), 0);
    assert.ok(total >= 3000, `expected Enterprise-level spend, got $${total}`);
  });

  await test('Tailwind/Bootstrap class-name prose does not match; asset refs do', () => {
    const classOnly = matchSignatures({}, '<body class="flex items-center px-4"><div class="container row col-md-6 btn btn-primary"></body>');
    assert.ok(!classOnly.some(m => m.name === 'Tailwind CSS'), 'class prose must not match Tailwind');
    assert.ok(!classOnly.some(m => m.name === 'Bootstrap'), 'class prose must not match Bootstrap');
    const assets = matchSignatures({}, '<link rel="stylesheet" href="https://cdn.tailwindcss.com/3.4.0"><link href="/dist/css/bootstrap.min.css">');
    assert.ok(assets.some(m => m.name === 'Tailwind CSS'), 'tailwind asset URL should match');
    assert.ok(assets.some(m => m.name === 'Bootstrap'), 'bootstrap asset should match');
  });

  await test('Nginx requires the version slash; Varnish requires x-varnish', () => {
    assert.ok(!matchSignatures({ server: 'nginx' }, '').some(m => m.name === 'Nginx'), 'bare nginx server should not match');
    assert.ok(matchSignatures({ server: 'nginx/1.24.0' }, '').some(m => m.name === 'Nginx'), 'nginx/version should match');
    assert.ok(!matchSignatures({ via: '1.1 varnish (Fastly)' }, '').some(m => m.name === 'Varnish'), 'Fastly via should not match Varnish');
    assert.ok(matchSignatures({ 'x-varnish': '1234' }, '').some(m => m.name === 'Varnish'), 'x-varnish header should match');
  });

  await test('bare-substring prose patterns are anchored to asset/domain markers', () => {
    const prose = '<html><p>swr redux axios lodash dayjs preact claude anthropic onetrust keycloak gsap slick swiper gatsby</p></html>';
    const names = matchSignatures({}, prose).map(m => m.name);
    for (const banned of ['SWR', 'Redux', 'Axios', 'Lodash', 'dayjs', 'Preact', 'Anthropic', 'OneTrust', 'Keycloak', 'GSAP', 'Slick', 'Swiper', 'Gatsby']) {
      assert.ok(!names.includes(banned), `${banned} must not match on bare prose`);
    }
    const anchored = matchSignatures({}, '<script src="/js/jquery-3.7.1.min.js"></script><script src="https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.5/gsap.min.js"></script><a href="/user/login/keycloak">log in</a>');
    const anchoredNames = anchored.map(m => m.name);
    assert.ok(anchoredNames.includes('jQuery'), 'jquery asset should match');
    assert.ok(anchoredNames.includes('GSAP'), 'gsap cdn asset should match');
    assert.ok(anchoredNames.includes('Keycloak'), 'keycloak login path should match');
  });
}

// ------------------------------------------------------------------
// lib/prober.js — SSRF safety, normalization & guards
// ------------------------------------------------------------------
async function testProber() {
  console.log('\n▶ lib/prober.js: SSRF safety, normalization & input guards');

  await test('isSafeDomain blocks localhost, metadata, private IPs & IPv6', () => {
    assert.strictEqual(isSafeDomain('example.com'), true);
    assert.strictEqual(isSafeDomain('sub.example.com'), true);
    assert.strictEqual(isSafeDomain('10.0.0.1'), false, 'private IPv4 should be blocked');
    assert.strictEqual(isSafeDomain('192.168.1.1'), false, 'private IPv4 should be blocked');
    assert.strictEqual(isSafeDomain('172.16.0.1'), false, 'private IPv4 should be blocked');
    assert.strictEqual(isSafeDomain('::1'), false, 'IPv6 loopback should be blocked');
    assert.strictEqual(isSafeDomain('fe80::1'), false, 'link-local IPv6 should be blocked');
    assert.strictEqual(isSafeDomain('169.254.169.254'), false, 'AWS IMDS should be blocked');
    assert.strictEqual(isSafeDomain('metadata.google.internal'), false, 'GCP metadata should be blocked');
    assert.strictEqual(isSafeDomain('instance-data'), false, 'EC2 metadata alias should be blocked');
    assert.strictEqual(isSafeDomain('localhost'), false, 'localhost should be blocked');
    assert.strictEqual(isSafeDomain('app.internal'), false, '.internal TLD should be blocked');
    assert.strictEqual(isSafeDomain('app.local'), false, '.local TLD should be blocked');
    assert.strictEqual(isSafeDomain('dev.test'), false, '.test TLD should be blocked');
    assert.strictEqual(isSafeDomain('example.com/path'), false, 'paths should be rejected');
    assert.strictEqual(isSafeDomain('notadomain'), false, 'missing TLD should be rejected');
    assert.strictEqual(isSafeDomain(null), false);
  });

  await test('normalizeDomain strips scheme, www, port and path', () => {
    assert.strictEqual(normalizeDomain('https://www.example.com:8443/pricing'), 'example.com');
    assert.strictEqual(normalizeDomain('http://example.com'), 'example.com');
    assert.strictEqual(normalizeDomain('EXAMPLE.COM/'), 'example.com');
    assert.strictEqual(normalizeDomain('  github.com  '), 'github.com');
    assert.strictEqual(normalizeDomain('127.0.0.1'), null, 'IP should normalize to null');
    assert.strictEqual(normalizeDomain(null), null);
    assert.strictEqual(normalizeDomain(undefined), null);
  });

  await test('evaluateSecurity labels the audit as header inspection', () => {
    const audit = evaluateSecurity({}, null);
    assert.strictEqual(audit.assessment_type, 'header_inspection');
    assert.ok(audit.label.includes('header inspection'));
  });

  await test('computeBudgetModel returns transparent tiers, confidence & disclaimer', () => {
    const low = computeBudgetModel([{ name: 'Next.js', estimated_cost: 200 }]);
    assert.strictEqual(low.estimated_total_usd, 200);
    assert.strictEqual(low.tier, 'Fingerprint estimate — not verified spend');
    assert.strictEqual(low.method, 'catalog_estimate');
    assert.strictEqual(low.confidence, 'low');
    assert.ok(low.disclaimer.includes('estimate'), 'disclaimer should mention estimate');

    // Honest-labeling: the tier is a catalog fingerprint sum, never a verified
    // lead-rank band. A shallow (single-category, low-coverage) stack stays low.
    const shallow = computeBudgetModel(
      Array.from({ length: 10 }, (_, i) => ({ name: `T${i}`, estimated_cost: 1000 }))
    );
    assert.strictEqual(shallow.confidence, 'medium', '10 hits with no category coverage is medium, not high');
    assert.strictEqual(shallow.tier, 'Fingerprint estimate — not verified spend');

    // Real depth (>=4 categories with >=12 weighted evidence) registers high.
    const deep = computeBudgetModel(
      [
        { name: 'A1', category: 'framework', confidence: 'high', estimated_cost: 500 },
        { name: 'A2', category: 'framework', confidence: 'high', estimated_cost: 500 },
        { name: 'B1', category: 'database', confidence: 'high', estimated_cost: 500 },
        { name: 'B2', category: 'database', confidence: 'high', estimated_cost: 500 },
        { name: 'C1', category: 'auth', confidence: 'high', estimated_cost: 500 },
        { name: 'C2', category: 'auth', confidence: 'high', estimated_cost: 500 },
        { name: 'D1', category: 'payments', confidence: 'high', estimated_cost: 500 },
        { name: 'D2', category: 'payments', confidence: 'high', estimated_cost: 500 },
        { name: 'E1', category: 'infra', confidence: 'high', estimated_cost: 500 },
        { name: 'E2', category: 'infra', confidence: 'high', estimated_cost: 500 },
        { name: 'E3', category: 'infra', confidence: 'high', estimated_cost: 500 },
        { name: 'E4', category: 'infra', confidence: 'high', estimated_cost: 500 },
      ]
    );
    assert.strictEqual(deep.confidence, 'high', 'deep multi-category stack with 12+ evidence is high');
  });

  await test('analyzeDomain rejects invalid input before any network', async () => {
    await assert.rejects(analyzeDomain(''), /Invalid domain input/);
    await assert.rejects(analyzeDomain('not a real domain'), /Invalid domain input/);
    await assert.rejects(analyzeDomain('127.0.0.1'), /Invalid domain input/);
  });

  await test('cached analyzeDomain result exposes data_age_ms, scanned_at and next_refresh_at', async () => {
    db.cacheDomain('provenance.example.com', { domain: 'provenance.example.com', status: 'online', http_status: 200, response_time_ms: 50, tech_stack: [], tech_count: 0 }, 3600);
    const result = await prober.analyzeDomain('provenance.example.com');
    assert.strictEqual(result.cached, true, 'should be served from cache');
    assert.ok(Number.isFinite(result.data_age_ms), 'data_age_ms should be numeric');
    assert.ok(result.data_age_ms >= 0, 'data_age_ms should be non-negative');
    assert.ok(typeof result.scanned_at === 'string' && !Number.isNaN(new Date(result.scanned_at).getTime()), 'scanned_at should be ISO');
    assert.ok(typeof result.next_refresh_at === 'string' && !Number.isNaN(new Date(result.next_refresh_at).getTime()), 'next_refresh_at should be ISO');
    assert.ok(new Date(result.next_refresh_at) > new Date(result.scanned_at), 'next_refresh_at should be after scanned_at');
  });
}

// ------------------------------------------------------------------
// lib/monitor.js — export surface (no live network in unit tests)
// ------------------------------------------------------------------
async function testMonitor() {
  console.log('\n▶ lib/monitor.js: maintenance daemon');
  await test('exports runMaintenanceCycle as a function', () => {
    assert.strictEqual(typeof runMaintenanceCycle, 'function');
  });
  await test('exports runScheduledExport as a function', () => {
    assert.strictEqual(typeof runScheduledExport, 'function');
  });
  await test('scheduled export returns 0 on an unreachable destination without crashing', async () => {
    const sent = await runScheduledExport({ destUrl: 'http://127.0.0.1:9/none' });
    assert.strictEqual(sent, 0);
  });
  await test('scheduled export returns 0 without crashing when the destination hangs (timeout)', async () => {
    db.cacheDomain('wh-hang.example.com', { domain: 'wh-hang.example.com', tech_count: 1, scanned_at: '2026-08-11T00:00:00.000Z' }, 3600);
    const originalFetch = globalThis.fetch;
    let capturedSignal = null;
    globalThis.fetch = async (_url, init) => {
      capturedSignal = init ? init.signal : null;
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    };
    try {
      const sent = await runScheduledExport({ destUrl: 'http://127.0.0.1:12345/dump', token: 'test-token' });
      assert.strictEqual(sent, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
    assert.ok(capturedSignal instanceof AbortSignal, 'export POST should carry an AbortSignal');
  });
  await test('scheduled export is a no-op when EXPORT_DEST_URL is unset', async () => {
    const prev = process.env.EXPORT_DEST_URL;
    delete process.env.EXPORT_DEST_URL;
    try {
      const sent = await runScheduledExport();
      assert.strictEqual(sent, 0);
    } finally {
      if (prev !== undefined) process.env.EXPORT_DEST_URL = prev;
    }
  });
  await test('scheduled export POSTs JSONL with the Bearer header to a live receiver', async () => {
    db.cacheDomain('wh-a.example.com', { domain: 'wh-a.example.com', tech_count: 2, scanned_at: '2026-08-11T00:00:00.000Z' }, 3600);
    db.cacheDomain('wh-b.example.com', { domain: 'wh-b.example.com', tech_count: 4, scanned_at: '2026-08-11T01:00:00.000Z' }, 3600);

    let receivedBody = '';
    let receivedAuth = '';
    const server = http.createServer((req, res) => {
      receivedAuth = req.headers.authorization || '';
      let data = '';
      req.on('data', (chunk) => { data += chunk; });
      req.on('end', () => {
        receivedBody = data;
        res.writeHead(200);
        res.end('ok');
      });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const expected = db.getCachedAnalyses().length;
      assert.ok(expected >= 2, 'at least the seeded domains should be cached');
      const sent = await runScheduledExport({ destUrl: `http://127.0.0.1:${port}/dump`, token: 'test-token' });
      assert.strictEqual(sent, expected, 'rows sent should match the cached row count');
      assert.strictEqual(receivedAuth, 'Bearer test-token');
      const lines = receivedBody.trim().split('\n');
      assert.strictEqual(lines.length, expected, 'body should have one JSONL line per cached row');
      for (const line of lines) assert.doesNotThrow(() => JSON.parse(line));
      assert.ok(receivedBody.includes('wh-a.example.com'), 'body should include the first seeded domain');
      assert.ok(receivedBody.includes('wh-b.example.com'), 'body should include the second seeded domain');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

// ------------------------------------------------------------------
// lib/mailer.js — pluggable mailer (console default, provider-ready)
// ------------------------------------------------------------------
async function testMailer() {
  console.log('\n▶ lib/mailer.js: pluggable mailer (console default, provider-ready)');

  await test('console provider logs the message and returns sent:true', async () => {
    const logged = [];
    const originalLog = console.log;
    console.log = (...args) => { logged.push(args.join(' ')); };
    try {
      const result = await mailer.sendMail({ MAILER: 'console' }, { to: 'dev@stackradar.io', subject: 'Hello', text: 'Body text' });
      assert.deepStrictEqual(result, { sent: true, provider: 'console' });
      assert.ok(logged.some(l => l.includes('dev@stackradar.io')), 'console output should include the recipient');
      assert.ok(logged.some(l => l.includes('Body text')), 'console output should include the body text');
    } finally {
      console.log = originalLog;
    }
  });

  await test('defaults to console provider when MAILER is unset', async () => {
    const originalLog = console.log;
    console.log = () => {};
    try {
      const result = await mailer.sendMail({}, { to: 'dev@stackradar.io', subject: 'Hello', text: 'Body' });
      assert.deepStrictEqual(result, { sent: true, provider: 'console' });
    } finally {
      console.log = originalLog;
    }
  });

  await test('resend without a key returns unconfigured without throwing', async () => {
    const result = await mailer.sendMail({ MAILER: 'resend' }, { to: 'dev@stackradar.io', subject: 'Hello', text: 'Body' });
    assert.deepStrictEqual(result, { sent: false, provider: 'unconfigured' });
  });

  await test('resend with a key POSTs to the API and returns sent:true on 2xx', async () => {
    const captured = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      captured.push({ url, init });
      return { ok: true, status: 200 };
    };
    try {
      const result = await mailer.sendMail(
        { MAILER: 'resend', RESEND_API_KEY: 're_test', MAILER_FROM: 'StackRadar <no-reply@stackradar.io>' },
        { to: 'dev@stackradar.io', subject: 'Hello', text: 'Body', html: '<p>Body</p>' },
      );
      assert.deepStrictEqual(result, { sent: true, provider: 'resend' });
      assert.strictEqual(captured.length, 1);
      assert.strictEqual(captured[0].url, 'https://api.resend.com/emails');
      assert.strictEqual(captured[0].init.method, 'POST');
      assert.strictEqual(captured[0].init.headers.Authorization, 'Bearer re_test');
      assert.deepStrictEqual(JSON.parse(captured[0].init.body), {
        from: 'StackRadar <no-reply@stackradar.io>',
        to: 'dev@stackradar.io',
        subject: 'Hello',
        text: 'Body',
        html: '<p>Body</p>',
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('resend failure returns sent:false without throwing', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => ({ ok: false, status: 500 });
    try {
      const result = await mailer.sendMail({ MAILER: 'resend', RESEND_API_KEY: 're_test' }, { to: 'dev@stackradar.io', subject: 'Hello', text: 'Body' });
      assert.deepStrictEqual(result, { sent: false, provider: 'resend' });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  await test('console provider redacts raw token links by default (never logs raw tokens)', async () => {
    const logged = [];
    const originalLog = console.log;
    console.log = (...args) => { logged.push(args.join(' ')); };
    try {
      const token = 'a'.repeat(64);
      const result = await mailer.sendVerificationEmail({ MAILER: 'console' }, { to: 'dev@stackradar.io', token, origin: 'https://stackradar.io' });
      assert.deepStrictEqual(result, { sent: true, provider: 'console' });
      assert.ok(logged.some(l => l.includes('token=<redacted>')), 'console output should redact the raw token value');
      assert.ok(logged.every(l => !l.includes(token)), 'the raw 64-hex token must never appear in console output by default');
      assert.ok(logged.every(l => !l.includes('verify?token=a'.repeat(64))), 'the full verify link must not be logged by default');
    } finally {
      console.log = originalLog;
    }
  });

  await test('MAILER_SHOW_LINKS=1 prints the full body including the raw token link', async () => {
    const logged = [];
    const originalLog = console.log;
    console.log = (...args) => { logged.push(args.join(' ')); };
    try {
      const token = 'b'.repeat(64);
      const result = await mailer.sendPasswordResetEmail(
        { MAILER: 'console', MAILER_SHOW_LINKS: '1' },
        { to: 'dev@stackradar.io', token, origin: 'https://stackradar.io' },
      );
      assert.deepStrictEqual(result, { sent: true, provider: 'console' });
      assert.ok(logged.some(l => l.includes(`https://stackradar.io/reset?token=${token}`)), 'with MAILER_SHOW_LINKS=1 the reset link should be printed');
    } finally {
      console.log = originalLog;
    }
  });

  await test('sendVerificationEmail builds the /verify?token= link with the origin', async () => {
    const logged = [];
    const originalLog = console.log;
    console.log = (...args) => { logged.push(args.join(' ')); };
    try {
      const result = await mailer.sendVerificationEmail({ MAILER: 'console', MAILER_SHOW_LINKS: '1' }, { to: 'dev@stackradar.io', token: 'verify-token-123', origin: 'https://stackradar.io' });
      assert.deepStrictEqual(result, { sent: true, provider: 'console' });
      assert.ok(logged.some(l => l.includes('https://stackradar.io/verify?token=verify-token-123')), 'verification email should include the verify link');
    } finally {
      console.log = originalLog;
    }
  });

  await test('sendPasswordResetEmail builds the /reset?token= link with the origin', async () => {
    const logged = [];
    const originalLog = console.log;
    console.log = (...args) => { logged.push(args.join(' ')); };
    try {
      const result = await mailer.sendPasswordResetEmail({ MAILER: 'console', MAILER_SHOW_LINKS: '1' }, { to: 'dev@stackradar.io', token: 'reset-token-456', origin: 'https://stackradar.io' });
      assert.deepStrictEqual(result, { sent: true, provider: 'console' });
      assert.ok(logged.some(l => l.includes('https://stackradar.io/reset?token=reset-token-456')), 'reset email should include the reset link');
    } finally {
      console.log = originalLog;
    }
  });
}

// ------------------------------------------------------------------
// Email verification (Task B2): createVerificationToken / verifyEmailToken
// ------------------------------------------------------------------
async function testEmailVerification() {
  console.log('\n▶ lib/db.js + lib/auth.js: email verification helpers');

  await test('createVerificationToken mints a 64-hex token and stores only the SHA-256 hash', () => {
    const user = db.createUser(`ev_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'EV');
    const result = auth.createVerificationToken(user.id);
    assert.match(result.token, /^[0-9a-f]{64}$/, 'token should be 32 bytes of hex');
    assert.strictEqual(result.tokenHash, auth.sha256Hex(result.token), 'tokenHash should be the SHA-256 of the token');
    assert.ok(new Date(result.expiresAt) > new Date(), 'expiry should be in the future');

    const row = db.db.prepare('SELECT token_hash, expires_at FROM email_verifications WHERE user_id = ?').get(user.id);
    assert.ok(row, 'a verification row should be persisted');
    assert.strictEqual(row.token_hash, result.tokenHash, 'only the hash is stored at rest');
    assert.notStrictEqual(row.token_hash, result.token, 'the raw token must never be stored');
    assert.strictEqual(row.expires_at, result.expiresAt, 'the stored expiry should match');
  });

  await test('verifyEmailToken returns ok, marks verified, and deletes the token row', () => {
    const user = db.createUser(`ev_ok_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'EV');
    const { token } = auth.createVerificationToken(user.id);
    assert.strictEqual(db.verifyEmailToken(token), 'ok');
    assert.strictEqual(db.getUserByEmail(user.email).email_verified, 1, 'the account should now be verified');
    const row = db.db.prepare('SELECT id FROM email_verifications WHERE user_id = ?').get(user.id);
    assert.strictEqual(row, undefined, 'the token row should be deleted after use');
  });

  await test('verifyEmailToken rejects an unknown token and an expired token', () => {
    const user = db.createUser(`ev_bad_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'EV');
    assert.strictEqual(db.verifyEmailToken('deadbeef'.repeat(8)), 'invalid', 'an unknown token is invalid');
    assert.strictEqual(db.getUserByEmail(user.email).email_verified, 0, 'an invalid token must not verify the account');

    const { token, tokenHash } = auth.createVerificationToken(user.id);
    db.db.prepare('UPDATE email_verifications SET expires_at = ? WHERE token_hash = ?').run(new Date(Date.now() - 60000).toISOString(), tokenHash);
    assert.strictEqual(db.verifyEmailToken(token), 'expired', 'an expired token is reported as expired');
    assert.strictEqual(db.getUserByEmail(user.email).email_verified, 0, 'an expired token must not verify the account');
  });

  await test('setUserEmailVerified marks an account verified (OIDC/trusted IdP path)', () => {
    const user = db.createUser(`ev_oidc_${Date.now()}@test.io`, 'sso:no-password', 'EV');
    assert.strictEqual(db.getUserByEmail(user.email).email_verified, 0);
    db.setUserEmailVerified(user.id);
    assert.strictEqual(db.getUserByEmail(user.email).email_verified, 1);
  });
}

// ------------------------------------------------------------------
// Guarded bootstrap: pre-existing (legacy) accounts are backfilled verified
// ------------------------------------------------------------------
async function testBootstrapBackfill() {
  console.log('\n▶ lib/db.js: guarded email_verified bootstrap for legacy DBs');
  const legacyDb = path.join(os.tmpdir(), `stackradar-legacy-${process.pid}.db`);
  const sqlite = require('better-sqlite3');
  const legacy = new sqlite(legacyDb);
  legacy.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO users (email, password_hash, name) VALUES ('legacy@stackradar.io', 'scrypt:16384$salt$hash', 'Legacy');
  `);
  legacy.close();

  const probe = path.join(os.tmpdir(), `stackradar-probe-${process.pid}.js`);
  fs.writeFileSync(probe, `
    process.env.DB_PATH = ${JSON.stringify(legacyDb)};
    const db = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'db.js'))});
    const row = db.getUserByEmail('legacy@stackradar.io');
    if (!row || row.email_verified !== 1) {
      console.error('NOT_VERIFIED', JSON.stringify(row));
      process.exit(1);
    }
    console.log('VERIFIED');
  `);
  const { spawnSync } = require('child_process');
  const out = spawnSync(process.execPath, [probe], { encoding: 'utf8' });
  assert.strictEqual(out.status, 0, `guarded bootstrap should backfill legacy users to verified: ${out.stderr || out.stdout}`);
  assert.ok(out.stdout.includes('VERIFIED'));
  fs.unlinkSync(probe);
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(legacyDb + suffix); } catch (e) {}
  }
}

// ------------------------------------------------------------------
// Password reset (Task B3): createPasswordResetToken / resetPassword
// ------------------------------------------------------------------
async function testPasswordResetHelpers() {
  console.log('\n▶ lib/db.js + lib/auth.js: password reset helpers');

  await test('createPasswordResetToken mints a 64-hex token, stores only the hash, 1h expiry', () => {
    const user = db.createUser(`pr_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'PR');
    const result = auth.createPasswordResetToken(user.id);
    assert.match(result.token, /^[0-9a-f]{64}$/, 'token should be 32 bytes of hex');
    assert.strictEqual(result.tokenHash, auth.sha256Hex(result.token), 'tokenHash should be the SHA-256 of the token');
    assert.ok(new Date(result.expiresAt) > new Date(), 'expiry should be in the future');
    assert.ok(new Date(result.expiresAt) <= new Date(Date.now() + 61 * 60 * 1000), 'expiry should be ~1 hour (not 24h)');

    const row = db.db.prepare('SELECT token_hash, expires_at FROM password_resets WHERE user_id = ?').get(user.id);
    assert.ok(row, 'a password reset row should be persisted');
    assert.strictEqual(row.token_hash, result.tokenHash, 'only the hash is stored at rest');
    assert.notStrictEqual(row.token_hash, result.token, 'the raw token must never be stored');
    assert.strictEqual(row.expires_at, result.expiresAt, 'the stored expiry should match');
  });

  await test('resetPassword returns ok, changes the password, revokes sessions, deletes the token', () => {
    const user = db.createUser(`pr_ok_${Date.now()}@test.io`, auth.hashPassword('old-pass-123'), 'PR');
    db.setUserEmailVerified(user.id);
    const firstSession = db.createSession(auth.sha256Hex('session-one'), user.id, auth.sessionExpiryDate());
    const secondSession = db.createSession(auth.sha256Hex('session-two'), user.id, auth.sessionExpiryDate());
    const { token } = auth.createPasswordResetToken(user.id);

    assert.strictEqual(db.db.prepare('SELECT COUNT(*) as c FROM sessions WHERE user_id = ?').get(user.id).c, 2, 'two sessions should exist before the reset');

    assert.strictEqual(auth.resetPassword(token, 'new-pass-456'), 'ok');
    assert.strictEqual(auth.verifyPassword('old-pass-123', db.getUserByEmail(user.email).password_hash), false, 'the old password must no longer verify');
    assert.strictEqual(auth.verifyPassword('new-pass-456', db.getUserByEmail(user.email).password_hash), true, 'the new password must verify');

    assert.strictEqual(db.db.prepare('SELECT COUNT(*) as c FROM sessions WHERE user_id = ?').get(user.id).c, 0, 'all sessions should be revoked');
    assert.strictEqual(db.db.prepare('SELECT COUNT(*) as c FROM password_resets WHERE user_id = ?').get(user.id).c, 0, 'the token row should be deleted');
    assert.ok(firstSession && secondSession, 'sessions were created');
  });

  await test('resetPassword rejects an unknown token and an expired token', () => {
    const user = db.createUser(`pr_bad_${Date.now()}@test.io`, 'scrypt:16384$salt$hash', 'PR');
    assert.strictEqual(auth.resetPassword('deadbeef'.repeat(8), 'new-pass-456'), 'invalid', 'an unknown token is invalid');
    assert.ok(!db.getUserByEmail(user.email).password_hash.startsWith('new-pass-456'));

    const { token, tokenHash } = auth.createPasswordResetToken(user.id);
    db.db.prepare('UPDATE password_resets SET expires_at = ? WHERE token_hash = ?').run(new Date(Date.now() - 60000).toISOString(), tokenHash);
    assert.strictEqual(auth.resetPassword(token, 'new-pass-456'), 'expired', 'an expired token is reported as expired');
  });
}

// ------------------------------------------------------------------
// lib/db.js — Feedback inbox (CS PRD slice 1)
// ------------------------------------------------------------------
async function testFeedback() {
  console.log('\n▶ lib/db.js: feedback inbox & triage');

  await test('createFeedback persists and auto-triages a submission', () => {
    const rec = db.createFeedback({ type: 'bug', severity: 'P2', message: 'Export 500s.' });
    assert.ok(rec.id > 0, 'feedback row should have an id');
    assert.strictEqual(rec.status, 'new');
    assert.strictEqual(rec.owner, 'dev');
    assert.strictEqual(rec.priority, 2);
    const got = db.getFeedback(rec.id);
    assert.strictEqual(got.message, 'Export 500s.');
  });

  await test('P0 escalates to security+dev with priority 0', () => {
    const rec = db.createFeedback({ type: 'billing', severity: 'P0', message: 'Cannot pay.' });
    assert.strictEqual(rec.owner, 'security+dev');
    assert.strictEqual(rec.priority, 0);
  });

  await test('listFeedback orders lowest priority first and filters by owner', () => {
    const a = db.createFeedback({ type: 'bug', severity: 'P1', message: '__node_list_p1__' });
    const b = db.createFeedback({ type: 'bug', severity: 'P3', message: '__node_list_p3__' });
    const dev = db.listFeedback({ owner: 'dev' });
    assert.ok(dev.length > 0);
    const posA = dev.findIndex((r) => r.id === a.id);
    const posB = dev.findIndex((r) => r.id === b.id);
    assert.ok(posA >= 0 && posB >= 0, 'both records should be listed');
    assert.ok(posA < posB, 'P1 should sort ahead of P3');
  });

  await test('setFeedbackStatus stamps responded_at on response/close', () => {
    const rec = db.createFeedback({ type: 'question', message: 'Where is my key?' });
    assert.strictEqual(db.setFeedbackStatus(rec.id, 'responded'), 'ok');
    const updated = db.getFeedback(rec.id);
    assert.strictEqual(updated.status, 'responded');
    assert.ok(updated.responded_at, 'responded_at should be set');
    assert.strictEqual(db.setFeedbackStatus(999999, 'closed'), 'not_found');
  });
}

// ------------------------------------------------------------------
async function main() {
  console.log('=======================================================');
  console.log('🧪 StackRadar Library Unit Test Suite');
  console.log('=======================================================');
  const start = Date.now();

  await testDb();
  await testOrgs();
  await testSeo();
  await testPayments();
  await testSignatures();
  await testProber();
  await testMonitor();
  await testMailer();
  await testEmailVerification();
  await testBootstrapBackfill();
  await testPasswordResetHelpers();
  await testFeedback();

  console.log('\n=======================================================');
  console.log('📊 FINAL SUMMARY');
  console.log('=======================================================');
  console.log(`Tests Passed: ${passed}  |  Failed: ${failed}`);
  console.log(`Total Suite Time: ${((Date.now() - start) / 1000).toFixed(1)}s`);
  if (failed > 0) {
    console.log('\n--- Failures ---');
    failures.forEach(f => console.log(`  ❌ ${f.name}: ${f.err.message}`));
  }

  // Cleanup temp DB sidecars
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TEST_DB + suffix); } catch (e) {}
  }

  console.log(failed === 0 ? '\n🎉 ALL LIB TESTS PASSED!' : `\n❌ ${failed} LIB TEST(S) FAILED`);
  process.exit(failed === 0 ? 0 : 1);
}

main();

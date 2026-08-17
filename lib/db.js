const Database = require('better-sqlite3');
const path = require('path');
const crypto = require('crypto');

function resolveDbPath(env = process.env) {
  if (env.DB_PATH) return env.DB_PATH;
  const isVercel = Boolean(env.VERCEL || env.AWS_LAMBDA_FUNCTION_NAME);
  const isRender = Boolean(env.RENDER);
  if (isVercel) return '/tmp/stackradar.db';
  if (isRender) return '/var/data/stackradar.db';
  return path.join(__dirname, '..', 'stackradar.db');
}

const isVercel = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const dbPath = resolveDbPath();
const db = new Database(dbPath);

// Enable WAL mode for local high performance concurrent reads/writes
if (!isVercel) {
  try { db.pragma('journal_mode = WAL'); } catch (e) {}
}

// Initialize schema
db.exec(`
  CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT NOT NULL,
    key TEXT UNIQUE NOT NULL,
    key_prefix TEXT,
    tier TEXT NOT NULL DEFAULT 'free',
    monthly_quota INTEGER NOT NULL DEFAULT 250,
    current_usage INTEGER NOT NULL DEFAULT 0,
    reset_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    user_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS domain_cache (
    domain TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    expires_at DATETIME NOT NULL
  );

  CREATE TABLE IF NOT EXISTS request_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain TEXT NOT NULL,
    api_key TEXT,
    response_time_ms INTEGER NOT NULL,
    status_code INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS visitor_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visitor_ip TEXT NOT NULL,
    domain TEXT NOT NULL,
    page_path TEXT NOT NULL,
    estimated_spend TEXT,
    owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS tracked_domains (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT NOT NULL,
    domain TEXT NOT NULL,
    last_tech_count INTEGER DEFAULT 0,
    owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Close the dedupe race on tracked competitor domains (mirror of Worker migration 0012).
  CREATE UNIQUE INDEX IF NOT EXISTS idx_tracked_domains_owner_domain
    ON tracked_domains(owner_email, domain);

  CREATE TABLE IF NOT EXISTS stack_changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT NOT NULL,
    domain TEXT NOT NULL,
    added TEXT,
    removed TEXT,
    owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS webhook_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    domain TEXT NOT NULL,
    webhook_url TEXT NOT NULL,
    status INTEGER DEFAULT 0,
    owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    name TEXT,
    email_verified INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at DATETIME NOT NULL,
    org_id INTEGER
  );

  CREATE TABLE IF NOT EXISTS organizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    owner_user_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS memberships (
    user_id INTEGER NOT NULL,
    org_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('owner', 'admin', 'member')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, org_id)
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    email TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS email_verifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS password_resets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token_hash TEXT UNIQUE NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  -- Customer feedback inbox (CS PRD slice 1): webhook/portal-first intake.
  CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    org_id INTEGER,
    user_email TEXT,
    source TEXT NOT NULL DEFAULT 'webhook',
    type TEXT NOT NULL DEFAULT 'question' CHECK(type IN ('bug','request','question','billing','praise')),
    severity TEXT NOT NULL DEFAULT 'P2' CHECK(severity IN ('P0','P1','P2','P3')),
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','triaged','assigned','responded','closed')),
    priority INTEGER NOT NULL DEFAULT 0,
    owner TEXT,
    message TEXT NOT NULL,
    linked_ref TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    responded_at DATETIME
  );
  CREATE INDEX IF NOT EXISTS idx_feedback_owner ON feedback(owner, status);
  CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at);
`);

// Data ownership: add `owner_email` to pre-existing DBs (fresh DBs already have
// the column via CREATE TABLE above, so these fail harmlessly when present).
try { db.exec("ALTER TABLE visitor_logs ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io'"); } catch (e) {}
try { db.exec("ALTER TABLE tracked_domains ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io'"); } catch (e) {}
try { db.exec("ALTER TABLE stack_changes ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io'"); } catch (e) {}
try { db.exec("ALTER TABLE webhook_logs ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io'"); } catch (e) {}

// Per-account key ownership: add `user_id` to pre-existing DBs (fresh DBs get
// it via the CREATE TABLE above, so this fails harmlessly when present).
try { db.exec("ALTER TABLE api_keys ADD COLUMN user_id INTEGER"); } catch (e) {}
try { db.exec("ALTER TABLE api_keys ADD COLUMN key_prefix TEXT"); } catch (e) {}

// Organizations & memberships (Task C1): add org_id to pre-existing DBs and
// create the org tables (fresh DBs already have them via CREATE TABLE above,
// so these fail harmlessly when present).
try { db.exec("ALTER TABLE api_keys ADD COLUMN org_id INTEGER"); } catch (e) {}
try { db.exec("ALTER TABLE sessions ADD COLUMN org_id INTEGER"); } catch (e) {}

// Visitor enrichment (Task D1): add best-effort company attribution columns to
// pre-existing DBs (fresh DBs already have them via CREATE TABLE above, so
// these fail harmlessly when present). company/company_source are nullable;
// company_source records "rdns" | "provider" | "none" and is never fabricated.
try { db.exec("ALTER TABLE visitor_logs ADD COLUMN company TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE visitor_logs ADD COLUMN company_source TEXT"); } catch (e) {}

// Email verification (Task B2): add `email_verified` to pre-existing DBs and
// backfill every account that predates verification (they were created before
// verification existed, so they are trusted). Only backfills ONCE — when the
// column was just added — so a server restart never re-verifies new signups.
let addedEmailVerified = false;
try {
  db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
  addedEmailVerified = true;
} catch (e) {}
if (addedEmailVerified) {
  db.exec('UPDATE users SET email_verified = 1');
}

// Tier Quota Map
const TIER_QUOTAS = {
  free: 250,
  starter: 10000,
  pro: 100000,
  scale: 500000
};

// Helper: Calculate next month reset date
function getNextResetDate() {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d.toISOString();
}

// Generate API key string: `sr_live_...`
function generateKeyString() {
  return `sr_live_${crypto.randomBytes(18).toString('hex')}`;
}

// SHA-256 hash of an API key — the ONLY form persisted at rest.
function hashApiKey(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

// Short display prefix (first 8 chars + ellipsis) for masked key lists.
function keyPrefix(raw) {
  return `${raw.slice(0, 8)}…`;
}

// Helper: Get API Key info
function getApiKey(key) {
  if (!key) return null;
  // New rows store the SHA-256 hash; legacy rows (pre-rotation) store the raw key.
  let record = db.prepare('SELECT * FROM api_keys WHERE key = ?').get(hashApiKey(key));
  if (!record) record = db.prepare('SELECT * FROM api_keys WHERE key = ?').get(key);

  if (!record && (key === 'sr_live_demo_sandbox_8888' || (key && key.startsWith('sr_live_demo_sandbox_')))) {
    return getOrCreateSandboxKey();
  }
  if (!record) return null;

  // Auto-reset usage if month reset passed
  if (new Date(record.reset_at) < new Date()) {
    const nextReset = getNextResetDate();
    db.prepare('UPDATE api_keys SET current_usage = 0, reset_at = ? WHERE id = ?').run(nextReset, record.id);
    record.current_usage = 0;
    record.reset_at = nextReset;
  }

  return record;
}

// Helper: Increment Usage
function incrementKeyUsage(key) {
  const stmt = db.prepare('UPDATE api_keys SET current_usage = current_usage + 1 WHERE key = ?');
  return stmt.run(key);
}

// Helper: Provision New API Key. The raw key is returned to the caller ONCE;
// only its SHA-256 hash (+ a short display prefix) is persisted. `orgId`
// (nullable) attributes the key to an organization when one is active on the
// session.
function createApiKey(email, tier = 'free', userId, orgId) {
  const quota = TIER_QUOTAS[tier] || TIER_QUOTAS.free;
  const rawKey = generateKeyString();
  const resetAt = getNextResetDate();

  const stmt = db.prepare(`
    INSERT INTO api_keys (user_email, key, key_prefix, tier, monthly_quota, current_usage, reset_at, user_id, org_id)
    VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)
  `);

  stmt.run(email, hashApiKey(rawKey), keyPrefix(rawKey), tier, quota, resetAt, userId ?? null, orgId ?? null);
  return { user_email: email, email, key: rawKey, tier, quota, resetAt, user_id: userId ?? null, org_id: orgId ?? null };
}

// Helper: List a user's own keys, masked (prefix + ellipsis)
function getUserKeys(userId) {
  return db.prepare(`
    SELECT id, COALESCE(key_prefix, substr(key, 1, 8) || '…') as key, tier, monthly_quota as quota, current_usage, created_at
    FROM api_keys WHERE user_id = ? ORDER BY created_at DESC
  `).all(userId);
}

// Helper: Owner-only revoke. Returns 'ok' | 'not_found' | 'forbidden'.
function deleteApiKey(id, userId) {
  const row = db.prepare('SELECT user_id FROM api_keys WHERE id = ?').get(id);
  if (!row) return 'not_found';
  if (row.user_id !== userId) return 'forbidden';
  db.prepare('DELETE FROM api_keys WHERE id = ?').run(id);
  return 'ok';
}

// Helper: Get or Create Default Sandbox Key (the raw demo key is public/client-side).
// The sandbox backs the no-key "quick eval" fallback and is always pinned to the
// FREE tier so a keyless request can never reach paid (starter/pro/scale) data.
function getOrCreateSandboxKey() {
  const sandboxKey = 'sr_live_demo_sandbox_8888';
  const hash = hashApiKey(sandboxKey);
  const existing = db.prepare('SELECT * FROM api_keys WHERE key = ?').get(hash);
  if (existing) {
    // One-time migration of the legacy `pro`/100000 sandbox row: downgrade to
    // free and reset its (pro-era) usage. A free row that genuinely exhausts
    // quota stays exhausted until the next reset — this is not a quota bypass.
    if (existing.tier !== 'free') {
      db.prepare("UPDATE api_keys SET tier = 'free', monthly_quota = ?, current_usage = 0 WHERE key = ? AND tier <> 'free'").run(TIER_QUOTAS.free, hash);
    }
    return db.prepare('SELECT * FROM api_keys WHERE key = ?').get(hash);
  }

  const resetAt = getNextResetDate();
  db.prepare(`
    INSERT OR IGNORE INTO api_keys (user_email, key, key_prefix, tier, monthly_quota, current_usage, reset_at)
    VALUES ('demo@stackradar.io', ?, ?, 'free', ?, 0, ?)
  `).run(hash, keyPrefix(sandboxKey), TIER_QUOTAS.free, resetAt);

  return db.prepare('SELECT * FROM api_keys WHERE key = ?').get(hash);
}

// Cache Helpers
// Return the non-expired cached analyses. `domain_cache` is a global cache with
// no per-owner column, so `owner` is accepted for parity with the other
// owner-scoped helpers but currently does not narrow the result set.
function getCachedAnalyses({ owner, since } = {}) {
  const rows = db.prepare('SELECT domain, data, updated_at FROM domain_cache WHERE expires_at > ?').all(new Date().toISOString());
  const results = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.data);
      // `since` filters by the provenance `scanned_at` field inside the blob.
      if (since && new Date(parsed.scanned_at) < new Date(since)) continue;
      results.push(parsed);
    } catch (e) {
      // skip unparsable cache blobs
    }
  }
  results.sort((a, b) => String(a.scanned_at).localeCompare(String(b.scanned_at)));
  return results;
}

function getCachedDomain(domain) {
  // Compare against a JS ISO timestamp so `expires_at` (also stored as ISO via
  // toISOString()) compares in the same format; SQLite CURRENT_TIMESTAMP uses
  // "YYYY-MM-DD HH:MM:SS" whose space sorts before "T", which silently broke expiry.
  const stmt = db.prepare('SELECT * FROM domain_cache WHERE domain = ? AND expires_at > ?');
  const row = stmt.get(domain.toLowerCase().trim(), new Date().toISOString());
  if (!row) return null;
  try {
    return { ...JSON.parse(row.data), updated_at: row.updated_at };
  } catch (err) {
    return null;
  }
}

function cacheDomain(domain, data, ttlSeconds = 86400) {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const domainClean = domain.toLowerCase().trim();
  const jsonStr = JSON.stringify(data);

  const stmt = db.prepare(`
    INSERT INTO domain_cache (domain, data, updated_at, expires_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(domain) DO UPDATE SET
      data = excluded.data,
      updated_at = excluded.updated_at,
      expires_at = excluded.expires_at
  `);

  stmt.run(domainClean, jsonStr, now, expiresAt);
}

function logRequest(domain, apiKey, responseTimeMs, statusCode = 200) {
  const stmt = db.prepare(`
    INSERT INTO request_logs (domain, api_key, response_time_ms, status_code)
    VALUES (?, ?, ?, ?)
  `);
  stmt.run(domain, apiKey || 'public', responseTimeMs, statusCode);
}

function cleanExpiredCache() {
  const stmt = db.prepare('DELETE FROM domain_cache WHERE expires_at < ?');
  return stmt.run(new Date().toISOString());
}

function getSystemStats() {
  const totalCached = db.prepare('SELECT COUNT(*) as count FROM domain_cache').get().count;
  const totalKeys = db.prepare('SELECT COUNT(*) as count FROM api_keys').get().count;
  const totalRequests = db.prepare('SELECT COUNT(*) as count FROM request_logs').get().count;
  const avgLatency = db.prepare('SELECT AVG(response_time_ms) as avg FROM request_logs').get().avg || 42;

  return {
    totalCached,
    totalKeys,
    totalRequests,
    avgLatencyMs: Math.round(avgLatency)
  };
}

// System dashboards (parity with the Workers runtime). When `owner` is given
// the result is scoped to that customer's rows so anonymous/sandbox callers
// cannot see every account's key usage.
function getKeyUsage(owner) {
  const stmt = owner
    ? db.prepare(`
      SELECT COALESCE(key_prefix, substr(key, 1, 12) || '…') as key, user_email, tier, current_usage, monthly_quota
      FROM api_keys WHERE user_email = ? ORDER BY current_usage DESC LIMIT 50
    `)
    : db.prepare(`
      SELECT COALESCE(key_prefix, substr(key, 1, 12) || '…') as key, user_email, tier, current_usage, monthly_quota
      FROM api_keys ORDER BY current_usage DESC LIMIT 50
    `);
  return owner ? stmt.all(owner) : stmt.all();
}

function getRecentRequests(limit = 50) {
  return db.prepare('SELECT id, domain, response_time_ms, status_code, created_at FROM request_logs ORDER BY created_at DESC LIMIT ?').all(limit);
}

function getLatencyTrend() {
  return db.prepare(`
    SELECT substr(created_at, 1, 13) as hour, AVG(response_time_ms) as avg_latency_ms, COUNT(*) as request_count
    FROM request_logs
    GROUP BY substr(created_at, 1, 13)
    ORDER BY hour DESC
    LIMIT 24
  `).all();
}

// When `owner` is given the result is scoped to that customer's rows so
// anonymous/sandbox callers cannot see every account's raw webhook URLs.
function getWebhookLogs(limit = 20, owner) {
  const stmt = owner
    ? db.prepare('SELECT * FROM webhook_logs WHERE owner_email = ? ORDER BY created_at DESC LIMIT ?')
    : db.prepare('SELECT * FROM webhook_logs ORDER BY created_at DESC LIMIT ?');
  return owner ? stmt.all(owner, limit) : stmt.all(limit);
}

function logWebhook(domain, webhookUrl, status, owner) {
  return db.prepare('INSERT INTO webhook_logs (domain, webhook_url, status, owner_email) VALUES (?, ?, ?, ?)')
    .run(domain, webhookUrl, status || 0, owner || 'demo@stackradar.io');
}

function logVisitor(ip, domain, path, spend, owner = 'demo@stackradar.io', company = null, companySource = null) {
  // Explicit ISO created_at (toISOString) so retention comparisons via
  // `created_at < ?` work; SQLite CURRENT_TIMESTAMP's space format sorts
  // before "T" and silently broke expiry (same bug family as the cache).
  const stmt = db.prepare('INSERT INTO visitor_logs (visitor_ip, domain, page_path, estimated_spend, owner_email, company, company_source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  return stmt.run(ip, domain, path, spend, owner, company, companySource, new Date().toISOString());
}

function purgeOldVisitors(retentionDays) {
  const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
  return db.prepare('DELETE FROM visitor_logs WHERE created_at < ?').run(cutoff);
}

function deleteVisitorRows(ip) {
  const stmt = ip
    ? db.prepare('DELETE FROM visitor_logs WHERE visitor_ip = ?')
    : db.prepare('DELETE FROM visitor_logs');
  return ip ? stmt.run(ip) : stmt.run();
}

function getRecentVisitors(limit = 20, owner) {
  const stmt = owner
    ? db.prepare('SELECT * FROM visitor_logs WHERE owner_email = ? ORDER BY created_at DESC LIMIT ?')
    : db.prepare('SELECT * FROM visitor_logs ORDER BY created_at DESC LIMIT ?');
  return owner ? stmt.all(owner, limit) : stmt.all(limit);
}

function addTrackedDomain(email, domain, owner) {
  const stmt = db.prepare('INSERT OR IGNORE INTO tracked_domains (user_email, domain, owner_email) VALUES (?, ?, ?)');
  return stmt.run(email, domain, owner || email);
}

function getTrackedDomains(email, owner) {
  if (owner) {
    // The owner always wins; the legacy email param narrows within their rows.
    if (email) {
      const stmt = db.prepare('SELECT * FROM tracked_domains WHERE owner_email = ? AND user_email = ? ORDER BY created_at DESC');
      return stmt.all(owner, email);
    }
    const stmt = db.prepare('SELECT * FROM tracked_domains WHERE owner_email = ? ORDER BY created_at DESC');
    return stmt.all(owner);
  }
  const ownerFilter = email || 'demo@stackradar.io';
  const stmt = db.prepare('SELECT * FROM tracked_domains WHERE owner_email = ? ORDER BY created_at DESC');
  return stmt.all(ownerFilter);
}

// Ensure Sandbox key exists on startup
getOrCreateSandboxKey();

// ---- Accounts: users & sessions ----
function createUser(email, passwordHash, name) {
  const info = db.prepare('INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)').run(email, passwordHash, name || null);
  return db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
}

function getUserByEmail(email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(email) || null;
}

// Password hash used for SSO-created users who have no password. It is not in
// any format `verifyPassword` accepts, so password login always fails for them.
const SSO_NO_PASSWORD_HASH = 'sso:no-password';

// Link-or-create a user by email (OIDC SSO). When the email already exists the
// existing account is returned unchanged (linked); otherwise a new account is
// created with an inert password hash so it can only be signed in via SSO.
function upsertUserByEmail(email, name) {
  const existing = getUserByEmail(email);
  if (existing) return existing;
  return createUser(email, SSO_NO_PASSWORD_HASH, name || null);
}

function createSession(tokenHash, userId, expiresAt) {
  return db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(tokenHash, userId, expiresAt);
}

function deleteSession(tokenHash) {
  return db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

// ---- Email verification (Task B2) ----

// Persist a verification token. Only the SHA-256 hash is ever stored.
function storeVerificationToken(userId, tokenHash, expiresAt) {
  return db.prepare('INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
    .run(userId, tokenHash, expiresAt);
}

// Consume a verification token. Returns 'ok' after marking the account verified
// and deleting the token row; 'invalid' for an unknown token; 'expired' when the
// token exists but its deadline has passed (the row is cleaned up).
function verifyEmailToken(token) {
  if (!token) return 'invalid';
  const tokenHash = hashApiKey(token);
  const row = db.prepare(`
    SELECT ev.id, ev.user_id, ev.expires_at, u.email
    FROM email_verifications ev JOIN users u ON u.id = ev.user_id
    WHERE ev.token_hash = ?
  `).get(tokenHash);
  if (!row) return 'invalid';
  if (new Date(row.expires_at) < new Date()) {
    db.prepare('DELETE FROM email_verifications WHERE id = ?').run(row.id);
    return 'expired';
  }
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(row.user_id);
  db.prepare('DELETE FROM email_verifications WHERE id = ?').run(row.id);
  return 'ok';
}

// Mark an account verified. Used by OIDC/SSO, where the IdP vouches for the email.
function setUserEmailVerified(userId) {
  return db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userId);
}

// ---- Password reset (Task B3) ----

// Persist a password-reset token. Only the SHA-256 hash is ever stored.
function storePasswordResetToken(userId, tokenHash, expiresAt) {
  return db.prepare('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)')
    .run(userId, tokenHash, expiresAt);
}

function getPasswordResetRow(tokenHash) {
  return db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(tokenHash) || null;
}

function deletePasswordResetRow(id) {
  return db.prepare('DELETE FROM password_resets WHERE id = ?').run(id);
}

// Revoke every session for a user (all devices must re-authenticate).
function deleteUserSessions(userId) {
  return db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

function setUserPassword(userId, passwordHash) {
  return db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId);
}

function getUserBySessionTokenHash(tokenHash) {
  return db.prepare(`
    SELECT s.token_hash, s.user_id, s.expires_at, s.org_id, u.email, u.name, u.email_verified
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `).get(tokenHash) || null;
}

// ---- Organizations & memberships (Task C1) ----
const ORG_ROLES = ['owner', 'admin', 'member'];

function assertOrgRole(role) {
  if (!ORG_ROLES.includes(role)) {
    throw new Error(`Invalid role: ${role}. Must be one of ${ORG_ROLES.join(', ')}.`);
  }
}

// Create an org owned by `ownerUserId` and seed the owner membership row in the
// same call. The returned record carries `role: 'owner'` for the creator. Both
// inserts run inside a single better-sqlite3 transaction, so a failure between
// them rolls back — an org can never be left without its owner.
function createOrg(ownerUserId, name) {
  const tx = db.transaction((ownerUserId, name) => {
    const info = db.prepare('INSERT INTO organizations (name, owner_user_id) VALUES (?, ?)').run(name, ownerUserId);
    const id = Number(info.lastInsertRowid);
    db.prepare("INSERT INTO memberships (user_id, org_id, role) VALUES (?, ?, 'owner')").run(ownerUserId, id);
    return { id, name, owner_user_id: ownerUserId, role: 'owner' };
  });
  return tx(ownerUserId, name);
}

function addMember(orgId, userId, role) {
  assertOrgRole(role);
  return db.prepare('INSERT INTO memberships (user_id, org_id, role) VALUES (?, ?, ?)').run(userId, orgId, role);
}

function getOrgMembers(orgId) {
  return db.prepare(`
    SELECT m.user_id, u.email, u.name, m.role
    FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ? ORDER BY m.created_at ASC, m.user_id ASC
  `).all(orgId);
}

function getUserOrgs(userId) {
  return db.prepare(`
    SELECT m.org_id, o.name, m.role
    FROM memberships m JOIN organizations o ON o.id = m.org_id
    WHERE m.user_id = ? ORDER BY m.created_at ASC, m.org_id ASC
  `).all(userId);
}

function getOrgRole(orgId, userId) {
  const row = db.prepare('SELECT role FROM memberships WHERE org_id = ? AND user_id = ?').get(orgId, userId);
  return row ? row.role : null;
}

// Set the active org for a session (used by org activate).
function setSessionOrg(sessionTokenHash, orgId) {
  return db.prepare('UPDATE sessions SET org_id = ? WHERE token_hash = ?').run(orgId, sessionTokenHash);
}

// The session's active org id, or null when none is selected.
function getSessionOrgId(tokenHash) {
  const row = db.prepare('SELECT org_id FROM sessions WHERE token_hash = ?').get(tokenHash);
  return row ? row.org_id : null;
}

// ---- Feedback inbox (CS PRD slice 1) ----
// Automated triage: route by type, escalate by severity. Severity P0 (blocked to
// pay / security / data-loss) routes to security+dev and gets priority 0.
const FEEDBACK_TYPE_OWNER = { bug: 'dev', request: 'pm', billing: 'sales', question: 'cs', praise: 'cs' };

function triageFeedback(type, severity) {
  const owner = severity === 'P0' ? 'security+dev' : FEEDBACK_TYPE_OWNER[type] || 'cs';
  const priority = { P0: 0, P1: 1, P2: 2, P3: 3 }[severity] ?? 2;
  return { owner, priority };
}

function createFeedback({ org_id = null, user_email = null, source = 'webhook', type = 'question', severity = 'P2', message }) {
  const { owner, priority } = triageFeedback(type, severity);
  const info = db.prepare(
    `INSERT INTO feedback (org_id, user_email, source, type, severity, status, priority, owner, message)
     VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?)`
  ).run(org_id, user_email, source, type, severity, priority, owner, message);
  return getFeedback(info.lastInsertRowid);
}

function getFeedback(id) {
  return db.prepare('SELECT * FROM feedback WHERE id = ?').get(id) || null;
}

function listFeedback({ owner = null, status = null, limit = 50 } = {}) {
  const conds = [];
  const params = [];
  if (owner) { conds.push('owner = ?'); params.push(owner); }
  if (status) { conds.push('status = ?'); params.push(status); }
  const where = conds.length ? ' WHERE ' + conds.join(' AND ') : '';
  params.push(limit);
  return db.prepare(
    `SELECT * FROM feedback${where} ORDER BY priority ASC, created_at ASC LIMIT ?`
  ).all(...params);
}

function setFeedbackStatus(id, status) {
  const respondedAt = (status === 'responded' || status === 'closed') ? new Date().toISOString() : null;
  const info = db.prepare(
    `UPDATE feedback SET status = ?, responded_at = COALESCE(?, responded_at) WHERE id = ?`
  ).run(status, respondedAt, id);
  return info.changes > 0 ? 'ok' : 'not_found';
}

// The org's API keys, masked via key_prefix (raw keys are never returned).
function getOrgKeys(orgId) {
  return db.prepare(`
    SELECT id, COALESCE(key_prefix, substr(key, 1, 8) || '…') as key, tier, monthly_quota as quota, current_usage, created_at
    FROM api_keys WHERE org_id = ? ORDER BY created_at DESC
  `).all(orgId);
}

// ---- Audit log ----
function appendAuditLog({ userId, email, action, detail } = {}) {
  return db.prepare('INSERT INTO audit_logs (user_id, email, action, detail) VALUES (?, ?, ?, ?)')
    .run(userId ?? null, email ?? null, action, detail ?? null);
}

function getAuditLogs(emailOrUserId, limit = 50) {
  if (typeof emailOrUserId === 'number') {
    return db.prepare('SELECT * FROM audit_logs WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(emailOrUserId, limit);
  }
  return db.prepare('SELECT * FROM audit_logs WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(emailOrUserId, limit);
}

module.exports = {
  db,
  resolveDbPath,
  hashApiKey,
  keyPrefix,
  getApiKey,
  incrementKeyUsage,
  createApiKey,
  getUserKeys,
  deleteApiKey,
  getOrCreateSandboxKey,
  getCachedDomain,
  getCachedAnalyses,
  cacheDomain,
  logRequest,
  cleanExpiredCache,
  getSystemStats,
  getKeyUsage,
  getRecentRequests,
  getLatencyTrend,
  getWebhookLogs,
  logWebhook,
  logVisitor,
  getRecentVisitors,
  purgeOldVisitors,
  deleteVisitorRows,
  addTrackedDomain,
  getTrackedDomains,
  createUser,
  getUserByEmail,
  upsertUserByEmail,
  createSession,
  deleteSession,
  getUserBySessionTokenHash,
  storeVerificationToken,
  verifyEmailToken,
  setUserEmailVerified,
  storePasswordResetToken,
  getPasswordResetRow,
  deletePasswordResetRow,
  deleteUserSessions,
  setUserPassword,
  appendAuditLog,
  getAuditLogs,
  createOrg,
  addMember,
  getOrgMembers,
  getUserOrgs,
  getOrgRole,
  setSessionOrg,
  getSessionOrgId,
  getOrgKeys,
  createFeedback,
  getFeedback,
  listFeedback,
  setFeedbackStatus,
  ORG_ROLES,
  TIER_QUOTAS
};

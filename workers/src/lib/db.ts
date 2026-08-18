export interface Env {
  DB: D1Database;
  PRIVACY_RETENTION_DAYS?: string;
  EXPORT_DEST_URL?: string;
  EXPORT_TOKEN?: string;
  ENRICHMENT_MODE?: string;
  ENRICHMENT_PROVIDER_URL?: string;
  ENRICHMENT_PROVIDER_TOKEN?: string;
  BUZZ_RELAY_URL?: string;
  BUZZ_PRIVATE_KEY?: string;
  BUZZ_AUTH_TAG?: string;
}

declare module "cloudflare:test" {
  interface ProvidedEnv extends Env {}
}

export interface ApiKeyRecord {
  id?: number;
  user_email: string;
  key: string;
  key_prefix?: string | null;
  tier: string;
  monthly_quota: number;
  current_usage: number;
  reset_at: string;
  created_at?: string;
  email?: string;
  quota?: number;
  resetAt?: string;
  user_id?: number | null;
  org_id?: number | null;
}

export interface CachedDomain {
  [key: string]: unknown;
}

export interface VisitorRow {
  id: number;
  visitor_ip: string;
  domain: string;
  page_path: string;
  estimated_spend: string | null;
  owner_email: string;
  company: string | null;
  company_source: string | null;
  created_at: string;
}

export interface TrackedDomainRow {
  id: number;
  user_email: string;
  domain: string;
  last_tech_count: number;
  stack_snapshot: string | null;
  webhook_url: string | null;
  owner_email: string;
  created_at: string;
}

export interface StackChangeRow {
  id: number;
  user_email: string;
  domain: string;
  added: string | null;
  removed: string | null;
  owner_email: string;
  created_at: string;
}

export const TIER_QUOTAS: Record<string, number> = {
  free: 250,
  starter: 10000,
  pro: 100000,
  scale: 500000,
};

export interface UserRecord {
  id: number;
  email: string;
  password_hash: string;
  name: string | null;
  created_at?: string;
  email_verified?: number;
}

export interface AuditLogRow {
  id: number;
  user_id: number | null;
  email: string | null;
  action: string;
  detail: string | null;
  created_at: string;
}

export interface SessionUserRow {
  token_hash: string;
  user_id: number;
  expires_at: string;
  org_id: number | null;
  email: string;
  name: string | null;
  email_verified: number;
}

export type FeedbackType = "bug" | "request" | "question" | "billing" | "praise";
export type FeedbackSeverity = "P0" | "P1" | "P2" | "P3";
export type FeedbackStatus = "new" | "triaged" | "assigned" | "responded" | "closed";

export interface FeedbackInput {
  org_id?: number | null;
  user_email?: string | null;
  source?: string;
  type?: FeedbackType;
  severity?: FeedbackSeverity;
  message: string;
}

export interface FeedbackRecord extends FeedbackInput {
  id: number;
  status: FeedbackStatus;
  priority: number;
  owner: string | null;
  linked_ref: string | null;
  created_at: string;
  responded_at: string | null;
  notified_at: string | null;
}

// Automated triage (CS PRD §2): route by type, escalate by severity. Severity P0
// (blocked to pay / security / data-loss) routes to security+dev and gets the
// lowest priority number (0). Owner assignment follows the PRD's routing table.
export const FEEDBACK_TYPE_OWNER: Record<FeedbackType, string> = {
  bug: "dev",
  request: "pm",
  billing: "sales",
  question: "cs",
  praise: "cs",
};

export function triageFeedback(type: FeedbackType, severity: FeedbackSeverity): { owner: string; priority: number } {
  const owner = severity === "P0" ? "security+dev" : FEEDBACK_TYPE_OWNER[type];
  // Priority: P0=0, P1=1, P2=2, P3=3 — lower is more urgent.
  const priority = { P0: 0, P1: 1, P2: 2, P3: 3 }[severity];
  return { owner, priority };
}

export async function createFeedback(env: Env, input: FeedbackInput): Promise<FeedbackRecord> {
  const type = input.type ?? "question";
  const severity = input.severity ?? "P2";
  const { owner, priority } = triageFeedback(type, severity);
  const res = await env.DB.prepare(
    `INSERT INTO feedback (org_id, user_email, source, type, severity, status, priority, owner, message)
     VALUES (?, ?, ?, ?, ?, 'new', ?, ?, ?)`
  )
    .bind(
      input.org_id ?? null,
      input.user_email ?? null,
      input.source ?? "webhook",
      type,
      severity,
      priority,
      owner,
      input.message
    )
    .run();
  const id = Number(res.meta.last_row_id);
  return getFeedback(env, id) as unknown as FeedbackRecord;
}

export async function getFeedback(env: Env, id: number): Promise<FeedbackRecord | null> {
  const res = await env.DB.prepare("SELECT * FROM feedback WHERE id = ?").bind(id).first();
  return (res as unknown as FeedbackRecord) ?? null;
}

export async function listFeedback(env: Env, opts: { owner?: string; status?: FeedbackStatus; limit?: number } = {}): Promise<FeedbackRecord[]> {
  const { owner, status, limit = 50 } = opts;
  let sql = "SELECT * FROM feedback";
  const conds: string[] = [];
  const params: (string | number)[] = [];
  if (owner) {
    conds.push("owner = ?");
    params.push(owner);
  }
  if (status) {
    conds.push("status = ?");
    params.push(status);
  }
  if (conds.length > 0) sql += " WHERE " + conds.join(" AND ");
  sql += " ORDER BY priority ASC, created_at ASC LIMIT ?";
  params.push(limit);
  const res = await env.DB.prepare(sql).bind(...params).all();
  return res.results as unknown as FeedbackRecord[];
}

export async function setFeedbackStatus(env: Env, id: number, status: FeedbackStatus): Promise<"ok" | "not_found"> {
  const respondedAt = status === "responded" || status === "closed" ? new Date().toISOString() : null;
  const res = await env.DB.prepare(
    `UPDATE feedback SET status = ?, responded_at = COALESCE(?, responded_at) WHERE id = ?`
  )
    .bind(status, respondedAt, id)
    .run();
  return Number(res.meta.changes) > 0 ? "ok" : "not_found";
}

/**
 * P0 rows that still need a `[P0]` alert posted to #stack-radar-app. The
 * `notified_at IS NULL` predicate is the dedupe key: a row that already fired
 * is invisible to the next poll. Ordered oldest-first so the longest-waiting
 * P0 surfaces first.
 */
export async function listPendingP0Feedback(env: Env, limit = 20): Promise<FeedbackRecord[]> {
  const res = await env.DB.prepare(
    `SELECT * FROM feedback
     WHERE severity = 'P0' AND status = 'new' AND notified_at IS NULL
     ORDER BY created_at ASC LIMIT ?`
  )
    .bind(limit)
    .all();
  return res.results as unknown as FeedbackRecord[];
}

/**
 * Mark a P0 row as notified. Called ONLY after a confirmed channel send; the
 * status move to 'triaged' mirrors what manual triage would do (owner is
 * already security+dev from severity escalation).
 */
export async function markFeedbackNotified(env: Env, id: number): Promise<"ok" | "not_found"> {
  const res = await env.DB.prepare(
    `UPDATE feedback SET notified_at = ?, status = 'triaged' WHERE id = ?`
  )
    .bind(new Date().toISOString(), id)
    .run();
  return Number(res.meta.changes) > 0 ? "ok" : "not_found";
}

export async function createUser(env: Env, email: string, passwordHash: string, name?: string): Promise<UserRecord> {
  await env.DB.prepare("INSERT INTO users (email, password_hash, name) VALUES (?, ?, ?)")
    .bind(email, passwordHash, name || null)
    .run();
  const row = (await env.DB.prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first()) as UserRecord;
  return row;
}

export async function getUserByEmail(env: Env, email: string): Promise<UserRecord | null> {
  const row = (await env.DB.prepare("SELECT * FROM users WHERE email = ?")
    .bind(email)
    .first()) as UserRecord | null;
  return row;
}

// Password hash used for SSO-created users who have no password. It is not in
// any format `verifyPassword` accepts, so password login always fails for them.
export const SSO_NO_PASSWORD_HASH = "sso:no-password";

/**
 * Link-or-create a user by email (OIDC SSO). When the email already exists the
 * existing account is returned unchanged (linked); otherwise a new account is
 * created with an inert password hash so it can only be signed in via SSO.
 */
export async function upsertUserByEmail(env: Env, email: string, name?: string): Promise<UserRecord> {
  const existing = await getUserByEmail(env, email);
  if (existing) return existing;
  return createUser(env, email, SSO_NO_PASSWORD_HASH, name);
}

export async function createSession(env: Env, tokenHash: string, userId: number, expiresAt: string): Promise<void> {
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(tokenHash, userId, expiresAt)
    .run();
}

export async function deleteSession(env: Env, tokenHash: string): Promise<void> {
  await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(tokenHash).run();
}

// ---- Email verification (Task B2) ----

export interface VerificationTokenRow {
  id: number;
  user_id: number;
  token_hash: string;
  expires_at: string;
  email: string;
}

/** Persist a verification token. Only the SHA-256 hash is ever stored. */
export async function storeVerificationToken(env: Env, userId: number, tokenHash: string, expiresAt: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO email_verifications (user_id, token_hash, expires_at) VALUES (?, ?, ?)"
  ).bind(userId, tokenHash, expiresAt).run();
}

/**
 * Consume a verification token. Returns "ok" after marking the account verified
 * and deleting the token row; "invalid" for an unknown token; "expired" when the
 * token exists but its deadline has passed (the row is cleaned up).
 */
export async function verifyEmailToken(env: Env, token: string): Promise<"ok" | "invalid" | "expired"> {
  if (!token) return "invalid";
  const tokenHash = await hashApiKey(token);
  const row = (await env.DB.prepare(
    "SELECT ev.id, ev.user_id, ev.expires_at, u.email FROM email_verifications ev JOIN users u ON u.id = ev.user_id WHERE ev.token_hash = ?"
  ).bind(tokenHash).first()) as VerificationTokenRow | null;
  if (!row) return "invalid";
  if (new Date(row.expires_at) < new Date()) {
    await env.DB.prepare("DELETE FROM email_verifications WHERE id = ?").bind(row.id).run();
    return "expired";
  }
  await env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(row.user_id).run();
  await env.DB.prepare("DELETE FROM email_verifications WHERE id = ?").bind(row.id).run();
  return "ok";
}

/** Mark an account verified. Used by OIDC/SSO, where the IdP vouches for the email. */
export async function setUserEmailVerified(env: Env, userId: number): Promise<void> {
  await env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(userId).run();
}

// ---- Password reset (Task B3) ----

export interface PasswordResetRow {
  id: number;
  user_id: number;
  token_hash: string;
  expires_at: string;
}

/** Persist a password-reset token. Only the SHA-256 hash is ever stored. */
export async function storePasswordResetToken(env: Env, userId: number, tokenHash: string, expiresAt: string): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, ?)"
  ).bind(userId, tokenHash, expiresAt).run();
}

export async function getPasswordResetRow(env: Env, tokenHash: string): Promise<PasswordResetRow | null> {
  const row = (await env.DB.prepare("SELECT * FROM password_resets WHERE token_hash = ?")
    .bind(tokenHash)
    .first()) as PasswordResetRow | null;
  return row;
}

export async function deletePasswordResetRow(env: Env, id: number): Promise<void> {
  await env.DB.prepare("DELETE FROM password_resets WHERE id = ?").bind(id).run();
}

/** Revoke every session for a user (all devices must re-authenticate). */
export async function deleteUserSessions(env: Env, userId: number): Promise<void> {
  await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
}

export async function setUserPassword(env: Env, userId: number, passwordHash: string): Promise<void> {
  await env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(passwordHash, userId).run();
}

export interface AuditLogEntry {
  userId?: number | null;
  email?: string | null;
  action: string;
  detail?: string;
}

export async function appendAuditLog(env: Env, entry: AuditLogEntry): Promise<void> {
  await env.DB.prepare("INSERT INTO audit_logs (user_id, email, action, detail) VALUES (?, ?, ?, ?)")
    .bind(entry.userId ?? null, entry.email ?? null, entry.action, entry.detail ?? null)
    .run();
}

export async function getAuditLogs(env: Env, emailOrUserId: string | number, limit = 50): Promise<AuditLogRow[]> {
  const res =
    typeof emailOrUserId === "number"
      ? await env.DB.prepare("SELECT * FROM audit_logs WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
          .bind(emailOrUserId, limit)
          .all()
      : await env.DB.prepare("SELECT * FROM audit_logs WHERE email = ? ORDER BY created_at DESC, id DESC LIMIT ?")
          .bind(emailOrUserId, limit)
          .all();
  return res.results as unknown as AuditLogRow[];
}

export async function getUserBySessionTokenHash(env: Env, tokenHash: string): Promise<SessionUserRow | null> {
  const row = (await env.DB.prepare(
    `SELECT s.token_hash, s.user_id, s.expires_at, s.org_id, u.email, u.name, u.email_verified
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first()) as SessionUserRow | null;
  return row;
}

// ---- Organizations & memberships (Task C1) ----

export interface OrgRecord {
  id: number;
  name: string;
  owner_user_id: number;
  role?: string;
  created_at?: string;
}

export interface OrgMemberRow {
  user_id: number;
  email: string;
  name: string | null;
  role: string;
}

export interface UserOrgRow {
  org_id: number;
  name: string;
  role: string;
}

export interface OrgKeyRow {
  id: number;
  key: string;
  tier: string;
  quota: number;
  current_usage: number;
  created_at: string;
}

export const ORG_ROLES = ["owner", "admin", "member"] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

function assertOrgRole(role: string): asserts role is OrgRole {
  if (!(ORG_ROLES as readonly string[]).includes(role)) {
    throw new Error(`Invalid role: ${role}. Must be one of ${ORG_ROLES.join(", ")}.`);
  }
}

/**
 * Create an org owned by `ownerUserId` and seed the owner membership row in the
 * same call. The returned record carries `role: "owner"` for the creator.
 *
 * Both inserts run inside a single D1 batch (one transaction), so a failure
 * between them rolls back — an org can never be left without its owner.
 */
export async function createOrg(env: Env, ownerUserId: number, name: string): Promise<OrgRecord> {
  const results = await env.DB.batch([
    env.DB.prepare("INSERT INTO organizations (name, owner_user_id) VALUES (?, ?)").bind(name, ownerUserId),
    env.DB.prepare("INSERT INTO memberships (user_id, org_id, role) VALUES (?, last_insert_rowid(), 'owner')").bind(ownerUserId),
  ]);
  const id = Number((results[0] as { meta: { last_row_id: number } }).meta.last_row_id);
  return { id, name, owner_user_id: ownerUserId, role: "owner" };
}

export async function addMember(env: Env, orgId: number, userId: number, role: string): Promise<void> {
  assertOrgRole(role);
  await env.DB.prepare("INSERT INTO memberships (user_id, org_id, role) VALUES (?, ?, ?)")
    .bind(userId, orgId, role)
    .run();
}

export async function getOrgMembers(env: Env, orgId: number): Promise<OrgMemberRow[]> {
  const res = await env.DB.prepare(
    `SELECT m.user_id, u.email, u.name, m.role
     FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.org_id = ? ORDER BY m.created_at ASC, m.user_id ASC`
  )
    .bind(orgId)
    .all();
  return res.results as unknown as OrgMemberRow[];
}

export async function getUserOrgs(env: Env, userId: number): Promise<UserOrgRow[]> {
  const res = await env.DB.prepare(
    `SELECT m.org_id, o.name, m.role
     FROM memberships m JOIN organizations o ON o.id = m.org_id
     WHERE m.user_id = ? ORDER BY m.created_at ASC, m.org_id ASC`
  )
    .bind(userId)
    .all();
  return res.results as unknown as UserOrgRow[];
}

export async function getOrgRole(env: Env, orgId: number, userId: number): Promise<string | null> {
  const row = (await env.DB.prepare("SELECT role FROM memberships WHERE org_id = ? AND user_id = ?")
    .bind(orgId, userId)
    .first()) as { role: string } | null;
  return row ? row.role : null;
}

/** Set the active org for a session (used by org activate). */
export async function setSessionOrg(env: Env, sessionTokenHash: string, orgId: number): Promise<void> {
  await env.DB.prepare("UPDATE sessions SET org_id = ? WHERE token_hash = ?").bind(orgId, sessionTokenHash).run();
}

/** The session's active org id, or null when none is selected. */
export async function getSessionOrgId(env: Env, tokenHash: string): Promise<number | null> {
  const row = (await env.DB.prepare("SELECT org_id FROM sessions WHERE token_hash = ?")
    .bind(tokenHash)
    .first()) as { org_id: number | null } | null;
  return row ? row.org_id : null;
}

/** The org's API keys, masked via `key_prefix` (raw keys are never returned). */
export async function getOrgKeys(env: Env, orgId: number): Promise<OrgKeyRow[]> {
  const res = await env.DB.prepare(
    `SELECT id, COALESCE(key_prefix, substr(key, 1, 8) || '…') as key, tier, monthly_quota as quota, current_usage, created_at
     FROM api_keys WHERE org_id = ? ORDER BY created_at DESC`
  )
    .bind(orgId)
    .all();
  return res.results as unknown as OrgKeyRow[];
}

export function getNextResetDate(): string {
  const d = new Date();
  d.setMonth(d.getMonth() + 1);
  return d.toISOString();
}

export function generateKeyString(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return `sr_live_${Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}`;
}

// SHA-256 hash of an API key — the ONLY form persisted at rest.
export async function hashApiKey(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// Short display prefix (first 8 chars + ellipsis) for masked key lists.
export function keyPrefix(raw: string): string {
  return `${raw.slice(0, 8)}…`;
}

export async function getApiKey(env: Env, key: string): Promise<ApiKeyRecord | null> {
  if (!key) return null;
  // New rows store the SHA-256 hash; legacy rows (pre-rotation) store the raw key.
  let record = (await env.DB.prepare("SELECT * FROM api_keys WHERE key = ?")
    .bind(await hashApiKey(key))
    .first()) as ApiKeyRecord | null;
  if (!record) {
    record = (await env.DB.prepare("SELECT * FROM api_keys WHERE key = ?").bind(key).first()) as ApiKeyRecord | null;
  }

  if (!record && (key === "sr_live_demo_sandbox_8888" || (key && key.startsWith("sr_live_demo_sandbox_")))) {
    return getOrCreateSandboxKey(env);
  }
  if (!record) return null;

  if (new Date(record.reset_at) < new Date()) {
    const nextReset = getNextResetDate();
    await env.DB.prepare("UPDATE api_keys SET current_usage = 0, reset_at = ? WHERE id = ?")
      .bind(nextReset, record.id)
      .run();
    record.current_usage = 0;
    record.reset_at = nextReset;
  }

  return record;
}

export async function incrementKeyUsage(env: Env, key: string): Promise<void> {
  await env.DB.prepare("UPDATE api_keys SET current_usage = current_usage + 1 WHERE key = ?")
    .bind(key)
    .run();
}

// Provision a new API key. The raw key is returned to the caller ONCE; only its
// SHA-256 hash (+ a short display prefix) is persisted. `orgId` (nullable)
// attributes the key to an organization when one is active on the session.
export async function createApiKey(env: Env, email: string, tier: string = "free", userId?: number | null, orgId?: number | null): Promise<ApiKeyRecord> {
  const quota = TIER_QUOTAS[tier] || TIER_QUOTAS.free;
  const key = generateKeyString();
  const resetAt = getNextResetDate();
  await env.DB.prepare(
    `INSERT INTO api_keys (user_email, key, key_prefix, tier, monthly_quota, current_usage, reset_at, user_id, org_id)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
  ).bind(email, await hashApiKey(key), keyPrefix(key), tier, quota, resetAt, userId ?? null, orgId ?? null).run();
  return {
    user_email: email,
    email,
    key,
    tier,
    monthly_quota: quota,
    quota,
    current_usage: 0,
    reset_at: resetAt,
    resetAt,
    user_id: userId ?? null,
    org_id: orgId ?? null,
  };
}

export interface UserKeyRow {
  id: number;
  key: string;
  tier: string;
  quota: number;
  current_usage: number;
  created_at: string;
}

export async function getUserKeys(env: Env, userId: number): Promise<UserKeyRow[]> {
  const res = await env.DB.prepare(
    `SELECT id, COALESCE(key_prefix, substr(key, 1, 8) || '…') as key, tier, monthly_quota as quota, current_usage, created_at
     FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`
  )
    .bind(userId)
    .all();
  return res.results as unknown as UserKeyRow[];
}

export async function deleteApiKey(env: Env, id: number, userId: number): Promise<"ok" | "not_found" | "forbidden"> {
  const row = (await env.DB.prepare("SELECT user_id FROM api_keys WHERE id = ?").bind(id).first()) as {
    user_id: number | null;
  } | null;
  if (!row) return "not_found";
  if (row.user_id !== userId) return "forbidden";
  await env.DB.prepare("DELETE FROM api_keys WHERE id = ?").bind(id).run();
  return "ok";
}

/**
 * Return the shared demo sandbox key, always pinned to the FREE tier.
 *
 * The sandbox backs the no-key "quick eval" fallback on the public API, so it
 * must never grant paid (starter/pro/scale) access: a keyless request must only
 * ever see free-tier data and volume. Any legacy row previously minted as
 * `pro`/100000 is downgraded to free and its usage reset (that reset is a
 * one-time migration of the broken row, not an ongoing quota bypass — a
 * free-tier row that legitimately exhausts its quota stays exhausted until the
 * next reset period).
 */
export async function getOrCreateSandboxKey(env: Env): Promise<ApiKeyRecord> {
  const sandboxKey = "sr_live_demo_sandbox_8888";
  const hash = await hashApiKey(sandboxKey);
  const existing = (await env.DB.prepare("SELECT * FROM api_keys WHERE key = ?").bind(hash).first()) as ApiKeyRecord | null;
  if (existing) {
    if (existing.tier !== "free") {
      await env.DB.prepare(
        "UPDATE api_keys SET tier = 'free', monthly_quota = ?, current_usage = 0 WHERE key = ? AND tier <> 'free'"
      )
        .bind(TIER_QUOTAS.free, hash)
        .run();
    }
    return (await env.DB.prepare("SELECT * FROM api_keys WHERE key = ?").bind(hash).first()) as ApiKeyRecord;
  }

  const resetAt = getNextResetDate();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO api_keys (user_email, key, key_prefix, tier, monthly_quota, current_usage, reset_at)
     VALUES ('demo@stackradar.io', ?, ?, 'free', ?, 0, ?)`
  ).bind(hash, keyPrefix(sandboxKey), TIER_QUOTAS.free, resetAt).run();

  return (await env.DB.prepare("SELECT * FROM api_keys WHERE key = ?").bind(hash).first()) as ApiKeyRecord;
}

export interface CachedAnalysisQuery {
  owner?: string;
  since?: string;
}

/**
 * Return the non-expired cached analyses. `domain_cache` is a global cache with
 * no per-owner column, so `owner` is accepted for parity with the other
 * owner-scoped helpers but currently does not narrow the result set.
 */
export async function getCachedAnalyses(env: Env, opts: CachedAnalysisQuery = {}): Promise<CachedDomain[]> {
  const res = await env.DB.prepare("SELECT domain, data, updated_at FROM domain_cache WHERE expires_at > ?")
    .bind(new Date().toISOString())
    .all();
  const results: CachedDomain[] = [];
  for (const row of res.results as Array<{ data: string }>) {
    try {
      const parsed = JSON.parse(row.data) as CachedDomain;
      // `since` filters by the provenance `scanned_at` field inside the blob.
      if (opts.since && new Date(String(parsed.scanned_at)) < new Date(opts.since)) continue;
      results.push(parsed);
    } catch {
      // skip unparsable cache blobs
    }
  }
  results.sort((a, b) => String(a.scanned_at).localeCompare(String(b.scanned_at)));
  return results;
}

export async function getCachedDomain(env: Env, domain: string): Promise<CachedDomain | null> {
  const row = (await env.DB.prepare(
    "SELECT * FROM domain_cache WHERE domain = ? AND expires_at > ?"
  )
    .bind(domain.toLowerCase().trim(), new Date().toISOString())
    .first()) as { data: string; updated_at: string } | null;
  if (!row) return null;
  try {
    return { ...(JSON.parse(row.data) as CachedDomain), updated_at: row.updated_at };
  } catch {
    return null;
  }
}

export async function cacheDomain(env: Env, domain: string, data: unknown, ttlSeconds = 86400): Promise<void> {
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  const domainClean = domain.toLowerCase().trim();
  const jsonStr = JSON.stringify(data);

  await env.DB.prepare(
    `INSERT INTO domain_cache (domain, data, updated_at, expires_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(domain) DO UPDATE SET
       data = excluded.data, updated_at = excluded.updated_at, expires_at = excluded.expires_at`
  ).bind(domainClean, jsonStr, now, expiresAt).run();
}

/**
 * Sliding-window rate limit check backed by the `rate_limits` table.
 *
 * Each `scope` (e.g. `keys:generate:<ip>`) tracks a counter plus the start of
 * its current window. A single upsert atomically resets the counter when the
 * window has elapsed, otherwise increments it; the read-back count decides
 * whether the request is allowed. Returns true when allowed, false when the
 * limit has been exceeded.
 */
export async function checkRateLimit(env: Env, scope: string, max: number, windowMs: number): Promise<boolean> {
  const now = Date.now();
  const staleCutoff = now - windowMs;

  const [, selectRes] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO rate_limits (scope, count, window_start)
       VALUES (?, 1, ?)
       ON CONFLICT(scope) DO UPDATE SET
         count = CASE WHEN rate_limits.window_start < ? THEN 1 ELSE rate_limits.count + 1 END,
         window_start = CASE WHEN rate_limits.window_start < ? THEN ? ELSE rate_limits.window_start END`
    ).bind(scope, now, staleCutoff, staleCutoff, now),
    env.DB.prepare("SELECT count FROM rate_limits WHERE scope = ?").bind(scope),
  ]);

  const row = selectRes.results?.[0] as { count: number } | undefined;
  const count = row ? Number(row.count) : 1;
  return count <= max;
}

/**
 * Persistent pre-index rotation cursor, keyed by `scope` (e.g. "warm", "seed").
 * Stored in the `preindex_state` table so cache-warming crons advance through the
 * SEED ∪ POPULAR domain pool across runs instead of pinning to the head. Defaults
 * to 0 (start of the pool) when no row exists yet.
 */
export async function getPreindexCursor(env: Env, scope: string): Promise<number> {
  const row = (await env.DB.prepare("SELECT cursor FROM preindex_state WHERE scope = ?")
    .bind(scope)
    .first()) as { cursor: number } | null;
  return row ? Number(row.cursor) : 0;
}

/** Persist the next pre-index rotation cursor for a scope (idempotent upsert). */
export async function setPreindexCursor(env: Env, scope: string, cursor: number): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO preindex_state (scope, cursor, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(scope) DO UPDATE SET
       cursor = excluded.cursor, updated_at = excluded.updated_at`
  ).bind(scope, cursor, new Date().toISOString()).run();
}

export async function logRequest(env: Env, domain: string, apiKey: string, responseTimeMs: number, statusCode = 200): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO request_logs (domain, api_key, response_time_ms, status_code)
     VALUES (?, ?, ?, ?)`
  ).bind(domain, apiKey || "public", responseTimeMs, statusCode).run();
}

export async function cleanExpiredCache(env: Env): Promise<number> {
  const res = await env.DB.prepare("DELETE FROM domain_cache WHERE expires_at < ?")
    .bind(new Date().toISOString())
    .run();
  return (res.meta.changes as number) ?? 0;
}

export async function getSystemStats(env: Env): Promise<{ totalCached: number; totalKeys: number; totalRequests: number; avgLatencyMs: number }> {
  const cachedRow = (await env.DB.prepare("SELECT COUNT(*) as count FROM domain_cache").first()) as { count: number };
  const keysRow = (await env.DB.prepare("SELECT COUNT(*) as count FROM api_keys").first()) as { count: number };
  const requestsRow = (await env.DB.prepare("SELECT COUNT(*) as count FROM request_logs").first()) as { count: number };
  const avgRow = (await env.DB.prepare("SELECT AVG(response_time_ms) as avg FROM request_logs").first()) as { avg: number | null };
  const avgLatency = avgRow.avg || 42;

  return {
    totalCached: cachedRow.count,
    totalKeys: keysRow.count,
    totalRequests: requestsRow.count,
    avgLatencyMs: Math.round(avgLatency),
  };
}

export async function logVisitor(
  env: Env,
  ip: string,
  domain: string,
  path: string,
  spend?: string,
  owner = "demo@stackradar.io",
  company?: string | null,
  companySource?: string | null,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO visitor_logs (visitor_ip, domain, page_path, estimated_spend, owner_email, company, company_source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
  ).bind(ip, domain, path, spend ?? null, owner, company ?? null, companySource ?? null, new Date().toISOString()).run();
}

export async function purgeOldVisitors(env: Env, retentionDays: number) {
  const cutoff = new Date(Date.now() - retentionDays * 86400_000).toISOString();
  const res = await env.DB.prepare("DELETE FROM visitor_logs WHERE created_at < ?").bind(cutoff).run();
  return res.meta.changes;
}

export async function deleteVisitorRows(env: Env, ip?: string) {
  const sql = ip
    ? env.DB.prepare("DELETE FROM visitor_logs WHERE visitor_ip = ?").bind(ip)
    : env.DB.prepare("DELETE FROM visitor_logs");
  const res = await sql.run();
  return res.meta.changes;
}

export async function getRecentVisitors(env: Env, limit = 20, owner?: string): Promise<VisitorRow[]> {
  const res = owner
    ? await env.DB.prepare("SELECT * FROM visitor_logs WHERE owner_email = ? ORDER BY created_at DESC LIMIT ?")
        .bind(owner, limit)
        .all()
    : await env.DB.prepare("SELECT * FROM visitor_logs ORDER BY created_at DESC LIMIT ?")
        .bind(limit)
        .all();
  return res.results as unknown as VisitorRow[];
}

export async function addTrackedDomain(env: Env, email: string, domain: string, webhookUrl?: string, owner?: string): Promise<void> {
  // INSERT OR IGNORE + the unique index on (owner_email, domain) close the
  // dedupe race: a concurrent duplicate track is a no-op instead of a second row.
  await env.DB.prepare("INSERT OR IGNORE INTO tracked_domains (user_email, domain, webhook_url, owner_email) VALUES (?, ?, ?, ?)")
    .bind(email, domain, webhookUrl ?? null, owner ?? email)
    .run();
}

export async function getTrackedDomains(env: Env, email?: string, owner?: string): Promise<TrackedDomainRow[]> {
  if (owner) {
    // The owner always wins; the legacy email param narrows within their rows.
    const res = email
      ? await env.DB.prepare("SELECT * FROM tracked_domains WHERE owner_email = ? AND user_email = ? ORDER BY created_at DESC")
          .bind(owner, email)
          .all()
      : await env.DB.prepare("SELECT * FROM tracked_domains WHERE owner_email = ? ORDER BY created_at DESC")
          .bind(owner)
          .all();
    return res.results as unknown as TrackedDomainRow[];
  }
  const ownerFilter = email ?? "demo@stackradar.io";
  const res = await env.DB.prepare("SELECT * FROM tracked_domains WHERE owner_email = ? ORDER BY created_at DESC")
    .bind(ownerFilter)
    .all();
  return res.results as unknown as TrackedDomainRow[];
}

export async function getAllTrackedDomains(env: Env): Promise<TrackedDomainRow[]> {
  const res = await env.DB.prepare("SELECT * FROM tracked_domains").all();
  return res.results as unknown as TrackedDomainRow[];
}

export async function setTrackedSnapshot(env: Env, email: string, domain: string, snapshotJson: string): Promise<void> {
  await env.DB.prepare("UPDATE tracked_domains SET stack_snapshot = ? WHERE user_email = ? AND domain = ?")
    .bind(snapshotJson, email, domain)
    .run();
}

export async function getTrackedSnapshot(env: Env, email: string, domain: string): Promise<string | null> {
  const row = (await env.DB.prepare("SELECT stack_snapshot FROM tracked_domains WHERE user_email = ? AND domain = ?")
    .bind(email, domain)
    .first()) as { stack_snapshot: string | null } | null;
  return row ? row.stack_snapshot : null;
}

export async function logStackChange(env: Env, email: string, domain: string, added: string[], removed: string[], owner?: string): Promise<void> {
  await env.DB.prepare("INSERT INTO stack_changes (user_email, domain, added, removed, owner_email) VALUES (?, ?, ?, ?, ?)")
    .bind(email, domain, JSON.stringify(added), JSON.stringify(removed), owner ?? email)
    .run();
}

export async function getStackChanges(env: Env, owner?: string): Promise<StackChangeRow[]> {
  const res = owner
    ? await env.DB.prepare("SELECT * FROM stack_changes WHERE owner_email = ? ORDER BY created_at DESC LIMIT 50")
        .bind(owner)
        .all()
    : await env.DB.prepare("SELECT * FROM stack_changes ORDER BY created_at DESC LIMIT 50").all();
  return res.results as unknown as StackChangeRow[];
}

export interface KeyUsageRow {
  key: string;
  user_email: string;
  tier: string;
  current_usage: number;
  monthly_quota: number;
}

export interface RequestLogRow {
  id: number;
  domain: string;
  response_time_ms: number;
  status_code: number;
  created_at: string;
}

export interface LatencyTrendRow {
  hour: string;
  avg_latency_ms: number;
  request_count: number;
}

export interface WebhookLogRow {
  id: number;
  domain: string;
  webhook_url: string;
  status: number;
  owner_email: string;
  created_at: string;
}

export async function getKeyUsage(env: Env, owner?: string): Promise<KeyUsageRow[]> {
  const res = owner
    ? await env.DB.prepare(
        "SELECT COALESCE(key_prefix, substr(key, 1, 12) || '…') as key, user_email, tier, current_usage, monthly_quota FROM api_keys WHERE user_email = ? ORDER BY current_usage DESC LIMIT 50"
      )
        .bind(owner)
        .all()
    : await env.DB.prepare(
        "SELECT COALESCE(key_prefix, substr(key, 1, 12) || '…') as key, user_email, tier, current_usage, monthly_quota FROM api_keys ORDER BY current_usage DESC LIMIT 50"
      ).all();
  return res.results as unknown as KeyUsageRow[];
}

export async function getRecentRequests(env: Env, limit = 50): Promise<RequestLogRow[]> {
  const res = await env.DB.prepare(
    "SELECT id, domain, response_time_ms, status_code, created_at FROM request_logs ORDER BY created_at DESC LIMIT ?"
  )
    .bind(limit)
    .all();
  return res.results as unknown as RequestLogRow[];
}

export async function getLatencyTrend(env: Env): Promise<LatencyTrendRow[]> {
  const res = await env.DB.prepare(
    `SELECT substr(created_at, 1, 13) as hour, AVG(response_time_ms) as avg_latency_ms, COUNT(*) as request_count
     FROM request_logs
     GROUP BY substr(created_at, 1, 13)
     ORDER BY hour DESC
     LIMIT 24`
  ).all();
  return res.results as unknown as LatencyTrendRow[];
}

export async function logWebhook(env: Env, domain: string, webhookUrl: string, status: number, owner?: string): Promise<void> {
  await env.DB.prepare("INSERT INTO webhook_logs (domain, webhook_url, status, owner_email) VALUES (?, ?, ?, ?)")
    .bind(domain, webhookUrl, status, owner ?? "demo@stackradar.io")
    .run();
}

export async function getWebhookLogs(env: Env, limit = 20, owner?: string): Promise<WebhookLogRow[]> {
  const res = owner
    ? await env.DB.prepare("SELECT * FROM webhook_logs WHERE owner_email = ? ORDER BY created_at DESC LIMIT ?")
        .bind(owner, limit)
        .all()
    : await env.DB.prepare("SELECT * FROM webhook_logs ORDER BY created_at DESC LIMIT ?")
        .bind(limit)
        .all();
  return res.results as unknown as WebhookLogRow[];
}

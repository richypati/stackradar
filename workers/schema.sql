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
  user_id INTEGER,
  org_id INTEGER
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
  company TEXT,
  company_source TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tracked_domains (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_email TEXT NOT NULL,
  domain TEXT NOT NULL,
  last_tech_count INTEGER DEFAULT 0,
  stack_snapshot TEXT,
  webhook_url TEXT,
  owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Close the dedupe race on tracked competitor domains (see migration 0012).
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

CREATE TABLE IF NOT EXISTS rate_limits (
  scope TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL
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

-- Persistent pre-index cursor state (domain cache warming rotation).
CREATE TABLE IF NOT EXISTS preindex_state (
  scope TEXT PRIMARY KEY,
  cursor INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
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
  responded_at DATETIME,
  notified_at DATETIME
);
CREATE INDEX IF NOT EXISTS idx_feedback_owner ON feedback(owner, status);
CREATE INDEX IF NOT EXISTS idx_feedback_created ON feedback(created_at);
CREATE INDEX IF NOT EXISTS idx_feedback_p0_pending ON feedback(severity, status, notified_at);

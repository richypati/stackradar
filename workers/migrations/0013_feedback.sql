-- Additive migration: customer feedback inbox (CS PRD slice 1).
-- Webhook/portal-first intake; every submission is auto-severitized, routed to
-- an owner, and tracked new -> triaged -> assigned -> responded -> closed.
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

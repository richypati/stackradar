-- Close the dedupe race on tracked competitor domains: an owner may track a
-- given (normalized) domain only once. Prevents two concurrent /alerts/track
-- requests from inserting duplicate rows (which would double cron scans and
-- webhook dispatches). Additive; existing duplicate rows must be resolved
-- (live-DB-dedupe ticket) before this applies cleanly to a dirty database.
CREATE UNIQUE INDEX IF NOT EXISTS idx_tracked_domains_owner_domain
  ON tracked_domains(owner_email, domain);

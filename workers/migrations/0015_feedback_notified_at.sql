-- Additive migration: P0 in-channel alert dedupe marker (CS PRD slice 1 follow-up).
-- `notified_at` records the moment a severity=P0 feedback row was successfully
-- posted to #stack-radar-app. The polling cron uses `notified_at IS NULL` as the
-- dedupe key: a row is only marked AFTER a confirmed send, so a failed post is
-- re-picked on the next tick (at-least-once, never mark-before-send).
ALTER TABLE feedback ADD COLUMN notified_at DATETIME;
CREATE INDEX IF NOT EXISTS idx_feedback_p0_pending
  ON feedback(severity, status, notified_at);

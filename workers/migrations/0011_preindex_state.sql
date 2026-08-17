-- Additive migration: persistent pre-index cursor state.
-- The domain-cache warming rotation (workers/src/lib/maintenance.ts) persists its
-- cursor per scope here so successive cron runs advance through SEED ∪ POPULAR
-- instead of pinning to the head of the list.
CREATE TABLE IF NOT EXISTS preindex_state (
  scope TEXT PRIMARY KEY,
  cursor INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

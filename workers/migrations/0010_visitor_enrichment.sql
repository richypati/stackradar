-- Task D1: honest visitor enrichment.
-- Adds nullable best-effort company attribution columns to visitor_logs.
-- company        TEXT    -- registrable domain (rdns) or provider-reported name
-- company_source TEXT    -- "rdns" | "provider" | "none" (never fabricated)
ALTER TABLE visitor_logs ADD COLUMN company TEXT;
ALTER TABLE visitor_logs ADD COLUMN company_source TEXT;

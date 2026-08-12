ALTER TABLE visitor_logs ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io';
ALTER TABLE tracked_domains ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io';
ALTER TABLE stack_changes ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'demo@stackradar.io';

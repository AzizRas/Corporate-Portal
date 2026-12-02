-- Keep chat attachments available across ephemeral app-server deployments when S3 is not configured.
ALTER TABLE chat_files ADD COLUMN IF NOT EXISTS data bytea;

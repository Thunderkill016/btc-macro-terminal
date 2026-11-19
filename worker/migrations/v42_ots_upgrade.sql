-- Idempotent-safe incremental migration for v4.2 OpenTimestamps Auto-Upgrade columns
ALTER TABLE ots_anchors ADD COLUMN bitcoin_txid TEXT;
ALTER TABLE ots_anchors ADD COLUMN bitcoin_block_height INTEGER;
ALTER TABLE ots_anchors ADD COLUMN bitcoin_block_hash TEXT;
ALTER TABLE ots_anchors ADD COLUMN bitcoin_block_time_utc TEXT;
ALTER TABLE ots_anchors ADD COLUMN upgraded_at INTEGER;

CREATE TABLE IF NOT EXISTS news_archive_v1 (
 id TEXT PRIMARY KEY, event_ms INTEGER NOT NULL, score INTEGER NOT NULL, payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS news_archive_time ON news_archive_v1(event_ms);

CREATE TABLE IF NOT EXISTS news_delivery_v1 (
 event_id TEXT NOT NULL, destination TEXT NOT NULL, status TEXT NOT NULL,
 attempts INTEGER NOT NULL, updated_ms INTEGER NOT NULL,
 PRIMARY KEY(event_id,destination)
);
CREATE INDEX IF NOT EXISTS news_delivery_age ON news_delivery_v1(updated_ms);

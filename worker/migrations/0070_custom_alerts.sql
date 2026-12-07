-- ==============================================================================
-- Migration 0070: Custom Alerts for @AtorynBot v9.0 (Sprint 4)
-- ==============================================================================
-- Stores up to 5 user-defined threshold rules per numeric Telegram chat_id with
-- configurable cooldown_hours to avoid repeat spam when price/metrics oscillate.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS custom_alerts (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  metric_key TEXT NOT NULL, -- 'confluence_score' | 'mvrv_zscore' | 'funding_8h_pct' | 'etf_net_flow_m' | 'mempool_fee_sat' | 'btc_price_usd'
  operator TEXT NOT NULL,   -- 'lt' | 'lte' | 'gt' | 'gte'
  threshold REAL NOT NULL,
  cooldown_hours INTEGER NOT NULL DEFAULT 12,
  last_triggered_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_custom_alerts_active ON custom_alerts(enabled, chat_id);

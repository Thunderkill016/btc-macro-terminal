-- Atoryn v12: Multi-Condition Combo Alerts (AND logic, max 3 per chat)
CREATE TABLE IF NOT EXISTS combo_alerts (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  name TEXT NOT NULL,
  conditions_json TEXT NOT NULL,
  logic TEXT NOT NULL DEFAULT 'AND',
  cooldown_hours INTEGER NOT NULL DEFAULT 12,
  last_triggered_at TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_combo_alerts_active
  ON combo_alerts(enabled, chat_id);

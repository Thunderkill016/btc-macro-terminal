-- Mũi 3: Cloud Paper Journal with Market Context Snapshots & Anti-Tilt Guardrails
CREATE TABLE IF NOT EXISTS paper_journal_trades (
  id TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  side TEXT NOT NULL,
  lev INTEGER NOT NULL,
  margin_usd REAL NOT NULL,
  entry_price REAL NOT NULL,
  exit_price REAL NOT NULL,
  sl_price REAL,
  tp_price REAL,
  pnl_usd REAL NOT NULL,
  roe_pct REAL NOT NULL,
  close_reason TEXT NOT NULL DEFAULT 'MANUAL',
  emotion_tag TEXT,
  note TEXT,
  ctx_cycle_score REAL,
  ctx_funding_8h_pct REAL,
  ctx_gate_mult REAL,
  ctx_fear_greed INTEGER,
  ctx_magnet_dist_pct REAL,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_paper_journal_chat_closed
  ON paper_journal_trades(chat_id, closed_at DESC);

CREATE TABLE IF NOT EXISTS paper_guardrail_rules (
  chat_id TEXT PRIMARY KEY,
  daily_loss_limit_usd REAL NOT NULL DEFAULT 250,
  weekly_loss_limit_usd REAL NOT NULL DEFAULT 750,
  max_trades_per_day INTEGER NOT NULL DEFAULT 5,
  updated_at INTEGER NOT NULL
);

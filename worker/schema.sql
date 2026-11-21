-- ==============================================================================
-- Cloudflare D1 (SQLite) Schema for BTC Spot Accumulation & Macro Intelligence Terminal
-- Optimized for minimal row reads and instant indexing
-- ==============================================================================

-- 1. Daily On-Chain, Technical & Macro Confluence Metrics
CREATE TABLE IF NOT EXISTS daily_metrics (
  date TEXT PRIMARY KEY,                       -- Format: YYYY-MM-DD
  close_price REAL NOT NULL,                   -- USD Spot closing price
  sma200d REAL NOT NULL,                       -- 200-day Simple Moving Average
  sma200w REAL NOT NULL,                       -- 200-week Simple Moving Average (Cycle Floor)
  geom200d REAL NOT NULL,                      -- 200-day Geometric Mean for AHR999
  rsi14 REAL NOT NULL,                         -- 14-day Relative Strength Index
  ahr999 REAL NOT NULL,                        -- AHR999 Hoarding Index (< 0.45 bottom, < 1.2 DCA)
  mayer_multiple REAL NOT NULL,                -- Current Price / sma200d
  fear_greed INTEGER NOT NULL,                 -- Alternative.me index (0 - 100)
  etf_netflow_usd REAL NOT NULL,               -- US Spot ETF net inflow in USD
  dxy REAL NOT NULL,                           -- US Dollar Index
  us10y REAL NOT NULL,                         -- US 10-Year Treasury Yield (%)
  vnd_p2p_rate REAL NOT NULL,                  -- Binance P2P USDT/VND rate
  confluence_score INTEGER NOT NULL            -- 0-100 Multi-Pillar Score
);

CREATE INDEX IF NOT EXISTS idx_daily_metrics_date ON daily_metrics(date DESC);

-- 2. Macro & Geopolitical Shock Events (Bear-Trap Detector Log)
CREATE TABLE IF NOT EXISTS macro_shock_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp INTEGER NOT NULL,                  -- Epoch ms
  category TEXT CHECK(category IN ('FED', 'WAR', 'ONCHAIN', 'ETF')),
  headline TEXT NOT NULL,
  btc_price_at_event REAL NOT NULL,
  pct_change_1h REAL NOT NULL,
  is_bear_trap INTEGER NOT NULL DEFAULT 0      -- 1 = True (leverage flushed while fundamentals solid)
);

CREATE INDEX IF NOT EXISTS idx_shock_events_timestamp ON macro_shock_events(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_shock_events_bear_trap ON macro_shock_events(is_bear_trap, timestamp DESC);

-- 3. Telegram Alert Subscribers & Whitelist Registry (v9.0 Per-Channel Controls)
CREATE TABLE IF NOT EXISTS alert_subscribers (
  telegram_chat_id TEXT PRIMARY KEY,
  min_confluence_score INTEGER NOT NULL DEFAULT 75, -- Triggers when score >= 75
  max_mempool_fee INTEGER NOT NULL DEFAULT 10,       -- Triggers when mempool <= 10 sat/vB
  exchange_uid TEXT,                                -- Optional affiliate UID
  alert_limit_tier INTEGER NOT NULL DEFAULT 1,      -- ON by default: Limit Tier 2 / Tier 3 touch
  alert_bear_trap INTEGER NOT NULL DEFAULT 1,       -- ON by default: Bear-Trap negative funding flush
  alert_daily_briefing INTEGER NOT NULL DEFAULT 0,  -- OFF by default: Daily morning briefing
  alert_fee_sniper INTEGER NOT NULL DEFAULT 0,      -- OFF by default: Low mempool fee sniper
  alert_cycle_exit INTEGER NOT NULL DEFAULT 0,      -- OFF by default: Overheat / Capitulation gate exit
  last_fee_above_threshold INTEGER NOT NULL DEFAULT 1, -- Hysteresis edge-trigger state
  created_at INTEGER NOT NULL                       -- Epoch ms
);

CREATE INDEX IF NOT EXISTS idx_subscribers_fee ON alert_subscribers(max_mempool_fee);
CREATE INDEX IF NOT EXISTS idx_subscribers_score ON alert_subscribers(min_confluence_score);

-- 4. Telegram User Profiles & Mode Settings
CREATE TABLE IF NOT EXISTS user_profiles (
  telegram_chat_id TEXT PRIMARY KEY,
  lang TEXT NOT NULL DEFAULT 'vi',                  -- 'vi' or 'en'
  mode TEXT NOT NULL DEFAULT 'simple',              -- 'simple' or 'pro' (1:1 with Web)
  dca_frequency TEXT NOT NULL DEFAULT 'monthly',    -- 'daily' | 'weekly' | 'monthly'
  monthly_budget REAL NOT NULL DEFAULT 500,         -- Monthly DCA budget in USD
  min_confluence_score INTEGER NOT NULL DEFAULT 75, -- Alert threshold
  max_mempool_fee INTEGER NOT NULL DEFAULT 10,       -- Fee alert threshold in sat/vB
  binance_api_key TEXT DEFAULT '',                  -- Deprecated/scrubbed (zero-knowledge web only)
  binance_api_secret TEXT DEFAULT '',               -- Deprecated/scrubbed
  updated_at INTEGER NOT NULL                       -- Epoch ms
);

-- 5. Spot Portfolio Ledger Transactions (BUY / SELL WAC Ledger)
CREATE TABLE IF NOT EXISTS spot_portfolio_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_chat_id TEXT NOT NULL,
  side TEXT NOT NULL DEFAULT 'BUY',                 -- 'BUY' or 'SELL'
  usd_amount REAL NOT NULL,
  btc_price REAL NOT NULL,
  btc_amount REAL NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_portfolio_chat_id ON spot_portfolio_transactions(telegram_chat_id, created_at DESC);

-- 6. Immutable Cryptographic Forecast Ledger (SHA-256 Hash-Chained)
CREATE TABLE IF NOT EXISTS forecast_ledger (
  idx INTEGER PRIMARY KEY AUTOINCREMENT,
  date_utc TEXT UNIQUE NOT NULL,
  timestamp_utc TEXT NOT NULL,
  model_ver_hash TEXT NOT NULL,
  prev_entry_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  spot_price REAL NOT NULL,
  dvol REAL NOT NULL,
  confluence_score REAL NOT NULL,
  calibrated_prob_90d REAL NOT NULL,
  brier_skill_score REAL NOT NULL,
  quantiles_30d_json TEXT NOT NULL,
  quantiles_90d_json TEXT NOT NULL,
  events_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_forecast_ledger_date ON forecast_ledger(date_utc DESC);

-- 7. Institutional Statistical Research Lab Experiments (Auditable Runs)
CREATE TABLE IF NOT EXISTS research_experiments (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  experiment_type TEXT NOT NULL,
  asset TEXT NOT NULL DEFAULT 'BTC/USDT',
  parameters_json TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_research_experiments_created ON research_experiments(created_at DESC);

-- 8. Institutional Research Reports Archive (CSV / Print-PDF Exportable)
CREATE TABLE IF NOT EXISTS research_reports (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'QUANT_RESEARCH',
  author TEXT NOT NULL DEFAULT 'Quant Research Desk',
  summary TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_research_reports_created ON research_reports(created_at DESC);

-- 9. Data Quality & Provider Provenance Audit Events
CREATE TABLE IF NOT EXISTS data_quality_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_name TEXT NOT NULL,
  check_name TEXT NOT NULL,
  severity TEXT NOT NULL CHECK(severity IN ('ok', 'warn', 'error')),
  message TEXT NOT NULL,
  observed_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dq_events_observed ON data_quality_events(observed_at DESC);

-- 10. Pre-Warmed Edge JSON Cache (D1 Stale-While-Revalidate for <150ms API delivery)
CREATE TABLE IF NOT EXISTS edge_json_cache (
  cache_key TEXT PRIMARY KEY,
  payload_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 11. Persistent Alert Cooldowns & Deduplication (prevents Cron isolate-recycle spam)
CREATE TABLE IF NOT EXISTS alert_cooldowns (
  alert_key TEXT PRIMARY KEY,
  last_sent_at INTEGER NOT NULL,
  last_trigger_value REAL,
  cooldown_ms INTEGER NOT NULL
);

-- 12. Daily Telemetry Snapshots (persisted by Cron; formally defined in schema.sql)
CREATE TABLE IF NOT EXISTS telemetry_snapshots (
  snapshot_date TEXT PRIMARY KEY,
  spot_price_usd REAL,
  exchange_netflow_btc REAL,
  sopr REAL,
  off_exchange_supply_pct REAL,
  miner_reserve_btc REAL,
  long_liq_24h_usd REAL,
  short_liq_24h_usd REAL,
  total_liq_24h_usd REAL,
  aggregated_oi_usd REAL,
  funding_8h_pct REAL,
  updated_at TEXT
);

-- 13. Server-Authoritative Point-in-Time Exogenous Feature Store (v3.1+)
CREATE TABLE IF NOT EXISTS pit_feature_snapshots (
  feature_date TEXT NOT NULL,
  available_at_utc TEXT NOT NULL,
  domain TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  provenance TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (feature_date, domain)
);

CREATE INDEX IF NOT EXISTS idx_pit_avail ON pit_feature_snapshots(domain, available_at_utc DESC);

-- 14. Lightweight Fixed-Window Edge Rate Limits
CREATE TABLE IF NOT EXISTS edge_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start_ms INTEGER NOT NULL,
  hit_count INTEGER NOT NULL
);

-- 15. OpenTimestamps (.ots) Bitcoin Mainnet Merkle Root Anchors (with Auto-Upgrade to Confirmed Block Header)
CREATE TABLE IF NOT EXISTS ots_anchors (
  merkle_root TEXT PRIMARY KEY,
  anchored_date_utc TEXT NOT NULL,
  leaf_count INTEGER NOT NULL,
  calendar_url TEXT NOT NULL,
  ots_proof_b64 TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  bitcoin_txid TEXT,
  bitcoin_block_height INTEGER,
  bitcoin_block_hash TEXT,
  bitcoin_block_time_utc TEXT,
  upgraded_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ots_anchors_created ON ots_anchors(created_at DESC);

-- 16. Zero-Knowledge Watch-Only Cold Wallets for Telegram /vilanh (Public Mainnet Addresses Only)
CREATE TABLE IF NOT EXISTS user_watch_wallets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_chat_id TEXT NOT NULL,
  address TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT 'Cold Vault',
  last_confirmed_sats INTEGER NOT NULL DEFAULT 0,
  last_utxo_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(telegram_chat_id, address)
);

CREATE INDEX IF NOT EXISTS idx_watch_wallets_chat ON user_watch_wallets(telegram_chat_id, created_at DESC);

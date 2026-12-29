-- Atoryn v4 Market Snapshot & Calibrated Markov Parameters

CREATE TABLE IF NOT EXISTS market_snapshots_1h (
  ts_hour INTEGER PRIMARY KEY,
  updated_at_utc TEXT NOT NULL,
  price_usd REAL,
  oi_btc REAL,
  oi_btc_chg_24h_pct REAL,
  spot_delta_1h_btc REAL,
  perp_delta_1h_btc REAL,
  spot_cvd_24h_btc REAL,
  perp_cvd_24h_btc REAL,
  ob_imbalance_2pct REAL,
  absorption_warning INTEGER NOT NULL DEFAULT 0,
  dvol_30d REAL,
  expected_daily_move_pct REAL,
  iv_rank_365d REAL,
  dvol_change_4h REAL,
  dvol_pre_shock INTEGER NOT NULL DEFAULT 0,
  ewma_sigma_1h REAL,
  sigma_ann REAL,
  vol_shock_ratio REAL,
  bar_zscore REAL,
  markov_state TEXT,
  pi_down REAL,
  pi_range REAL,
  pi_up REAL,
  gates_pass_count INTEGER,
  payload_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS markov_params_v4 (
  id INTEGER PRIMARY KEY CHECK(id=1),
  params_json TEXT NOT NULL,
  updated_at_utc TEXT NOT NULL
);

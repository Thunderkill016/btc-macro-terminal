-- v5.0.0: Zero-Knowledge Watch-Only Cold Wallet Tracking for @AtorynBot (/vilanh)
-- Stores public Bitcoin mainnet addresses only (bc1q/bc1p/1.../3...); xpub/private keys are strictly rejected.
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

CREATE INDEX IF NOT EXISTS idx_watch_wallets_chat
  ON user_watch_wallets(telegram_chat_id, created_at DESC);

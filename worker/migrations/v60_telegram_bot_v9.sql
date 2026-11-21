-- ==============================================================================
-- Migration v60: Telegram Bot @AtorynBot v9.0 Clean Rebuild & Privacy Scrub
-- ==============================================================================
-- 1. Mirror Web Simple vs Pro experience mode + DCA frequency in D1 user_profiles
-- 2. Split alert_subscribers into real opt-in/opt-out push channels:
--      ON  by default: Limit T2/T3 Touch (alert_limit_tier=1), Bear-Trap Flush (alert_bear_trap=1)
--      OFF by default: Daily Morning Briefing (0), Mempool Fee Sniper (0), Cycle Overheat/Exit (0)
--    plus edge-triggered fee hysteresis state (last_fee_above_threshold)
-- 3. Add BUY/SELL side support to spot_portfolio_transactions (WAC ledger)
-- 4. Scrub any legacy stored Binance API keys from D1 (Zero-Knowledge security)
-- ==============================================================================

ALTER TABLE user_profiles ADD COLUMN mode TEXT DEFAULT 'simple';
ALTER TABLE user_profiles ADD COLUMN dca_frequency TEXT DEFAULT 'monthly';

ALTER TABLE alert_subscribers ADD COLUMN alert_limit_tier INTEGER DEFAULT 1;
ALTER TABLE alert_subscribers ADD COLUMN alert_bear_trap INTEGER DEFAULT 1;
ALTER TABLE alert_subscribers ADD COLUMN alert_daily_briefing INTEGER DEFAULT 0;
ALTER TABLE alert_subscribers ADD COLUMN alert_fee_sniper INTEGER DEFAULT 0;
ALTER TABLE alert_subscribers ADD COLUMN alert_cycle_exit INTEGER DEFAULT 0;
ALTER TABLE alert_subscribers ADD COLUMN last_fee_above_threshold INTEGER DEFAULT 1;

ALTER TABLE spot_portfolio_transactions ADD COLUMN side TEXT DEFAULT 'BUY';

UPDATE user_profiles
SET binance_api_key = '',
    binance_api_secret = ''
WHERE COALESCE(binance_api_key, '') != ''
   OR COALESCE(binance_api_secret, '') != '';

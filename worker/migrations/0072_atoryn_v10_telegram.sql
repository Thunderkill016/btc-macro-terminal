-- ==============================================================================
-- Migration 0072: Atoryn Telegram Bot v10.0 (Persona, Quiet Hours, Referral & News/Cal Alerts)
-- ==============================================================================
-- Strictly additive schema migration; safe alongside existing v60/v70/v71 tables.

ALTER TABLE user_profiles ADD COLUMN persona TEXT DEFAULT 'spot';
ALTER TABLE user_profiles ADD COLUMN quiet_start_utc INTEGER DEFAULT NULL;
ALTER TABLE user_profiles ADD COLUMN quiet_end_utc INTEGER DEFAULT NULL;
ALTER TABLE user_profiles ADD COLUMN referred_by TEXT DEFAULT NULL;

ALTER TABLE alert_subscribers ADD COLUMN alert_breaking_news INTEGER DEFAULT 0;
ALTER TABLE alert_subscribers ADD COLUMN alert_macro_calendar INTEGER DEFAULT 0;

-- BigQuery Standard SQL excerpt. Append to the production WITH clause.
-- @cut TIMESTAMP and @spot FLOAT64 are bound outside the query. One coin amount in BTC.
-- sth_open = unspent at @cut, age <155d, one row per outpoint, priced at creation.
-- spent_priced = spent outpoints with creation and spend timestamps/prices.
-- Keep the existing partition filters. Do not run this as a second scan.
, price_bins AS (
  SELECT
    GREATEST(0, LEAST(64, CAST(FLOOR(LN(buy_usd / @spot) / LN(1.01) + 32.5) AS INT64))) AS i,
    SUM(btc) AS btc
  FROM sth_open
  WHERE buy_usd > 0
  GROUP BY i
), spent_filtered AS (
  SELECT btc, buy_usd, sell_usd FROM spent_priced
  WHERE spent_at >= TIMESTAMP_SUB(@cut, INTERVAL 24 HOUR) AND spent_at < @cut
    AND spent_at >= TIMESTAMP_ADD(born_at, INTERVAL 1 HOUR)
    AND spent_at < TIMESTAMP_ADD(born_at, INTERVAL 155 DAY)
), adjusted AS (
  SELECT IF(COUNTIF(buy_usd IS NULL OR sell_usd IS NULL OR buy_usd <= 0 OR sell_usd <= 0) > 0,
    NULL, SAFE_DIVIDE(SUM(btc * sell_usd), SUM(btc * buy_usd))) AS a_sth_sopr
  FROM spent_filtered
)
-- Add the next scalar fields to the production SELECT, preserving the raw metrics.
SELECT
  'STH_155D' AS scope,
  (SELECT ARRAY_AGG(STRUCT(i, btc) ORDER BY i) FROM price_bins) AS sparse_bins,
  (SELECT a_sth_sopr FROM adjusted) AS a_sth_sopr

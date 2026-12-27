#!/usr/bin/env python3
"""
Atoryn On-chain T-0 Pipeline (Google BigQuery Sandbox -> Cloudflare D1)
======================================================================
Computes real, license-clean Bitcoin Short-Term Holder metrics at T-0/T-1
directly from public blockchain data (`bigquery-public-data.crypto_bitcoin`):
  - STH Realized Price (155-day unspent UTXO cohort)
  - STH Supply in Profit (%)
  - STH-SOPR (24h spent outputs aged <= 155 days)

Cost & Safety Guardrails ($0/month BigQuery Sandbox, 1 TiB/month free cap):
  - Every query enforces partition pruning on `block_timestamp_month >= ...`
  - Only scalar columns are selected (NEVER SELECT *)
  - Hard cap `MAX_BYTES_BILLED = 40 GiB` per query (every-2-day cadence keeps ~375 GiB/mo < 37% of 1 TiB)
  - Supports `--dry-run` to inspect exact scanned bytes before executing
  - Supports `--mock-test` for zero-credential local verification
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import sys
import urllib.error
import urllib.request
from typing import Dict, Optional, Tuple

MAX_BYTES_BILLED = 40 * 1024 * 1024 * 1024  # Hard cap: 40 GiB per query
STH_DAYS = 155
DEFAULT_PUSH_URL = "https://btc-macro-edge-worker.thunderkill016.workers.dev/api/admin/ingest-onchain-t0"

# Single-pass partition-pruned SQL against the base `transactions` table
# (the flattened `outputs`/`inputs` views do not expose `block_timestamp_month`).
SQL_STH_COMBINED = """
WITH recent_outputs AS (
  SELECT
    t.`hash` AS transaction_hash,
    o.`index` AS output_index,
    DATE(t.block_timestamp) AS created_date,
    t.block_timestamp AS created_ts,
    o.value AS satoshis
  FROM `bigquery-public-data.crypto_bitcoin.transactions` t,
  UNNEST(t.outputs) AS o
  WHERE t.block_timestamp_month >= @month_155d
    AND t.block_timestamp >= @ts_155d
    AND o.value > 0
),
recent_inputs AS (
  SELECT
    i.spent_transaction_hash,
    i.spent_output_index,
    MAX(t.block_timestamp) AS spent_ts
  FROM `bigquery-public-data.crypto_bitcoin.transactions` t,
  UNNEST(t.inputs) AS i
  WHERE t.block_timestamp_month >= @month_155d
    AND t.block_timestamp >= @ts_155d
    AND i.spent_transaction_hash IS NOT NULL
  GROUP BY i.spent_transaction_hash, i.spent_output_index
)
SELECT
  CAST(o.created_date AS STRING) AS day,
  CAST(SUM(IF(i.spent_transaction_hash IS NULL, o.satoshis, 0)) / 1e8 AS FLOAT64) AS unspent_btc,
  CAST(SUM(IF(i.spent_transaction_hash IS NOT NULL AND i.spent_ts >= @ts_24h AND TIMESTAMP_DIFF(i.spent_ts, o.created_ts, SECOND) >= 3600, o.satoshis, 0)) / 1e8 AS FLOAT64) AS spent_24h_btc,
  CAST(SUM(IF(i.spent_transaction_hash IS NOT NULL AND i.spent_ts >= @ts_24h, o.satoshis, 0)) / 1e8 AS FLOAT64) AS spent_24h_raw_btc
FROM recent_outputs o
LEFT JOIN recent_inputs i
  ON o.transaction_hash = i.spent_transaction_hash
 AND o.output_index = i.spent_output_index
GROUP BY day
HAVING unspent_btc > 0 OR spent_24h_btc > 0
ORDER BY day ASC
"""


def validate_sql_invariants(sql: str) -> None:
    norm = " ".join(sql.upper().split())
    if "SELECT *" in norm:
        raise ValueError("Forbidden SELECT * in BigQuery SQL (would exceed free quota).")
    if "BLOCK_TIMESTAMP_MONTH >=" not in norm:
        raise ValueError("Missing required partition filter `block_timestamp_month >=`.")
    if "CRYPTO_BITCOIN.TRANSACTIONS" not in norm:
        raise ValueError("Query must target partitioned base table `crypto_bitcoin.transactions`.")


def _lookup_price(day_str: str, price_by_day: Dict[str, float], fallback: float) -> float:
    if day_str in price_by_day and price_by_day[day_str] > 0:
        return float(price_by_day[day_str])
    # Walk backwards up to 3 days for exact date alignment gaps
    try:
        cur = dt.date.fromisoformat(day_str)
        for delta in (1, 2, 3):
            k = (cur - dt.timedelta(days=delta)).isoformat()
            if k in price_by_day and price_by_day[k] > 0:
                return float(price_by_day[k])
    except ValueError:
        pass
    return fallback


def compute_sth_metrics(
    unspent_by_day: Dict[str, float],
    spent_by_day: Dict[str, float],
    price_by_day: Dict[str, float],
    spot_usd: float,
    as_of_date: str,
    bytes_processed: int = 0,
    spent_raw_by_day: Optional[Dict[str, float]] = None,
) -> dict:
    if not math.isfinite(spot_usd) or spot_usd <= 1000:
        raise ValueError(f"Invalid spot_usd: {spot_usd}")

    total_btc = 0.0
    cost_usd = 0.0
    profit_btc = 0.0
    urpd_buckets = [0.0] * 65
    ln_step = math.log(1.01)

    for day_str, btc in unspent_by_day.items():
        if btc <= 0 or not math.isfinite(btc):
            continue
        px = _lookup_price(day_str, price_by_day, spot_usd)
        total_btc += btc
        cost_usd += btc * px
        if px < spot_usd:
            profit_btc += btc
        if px > 0:
            idx = max(0, min(64, int(math.floor(math.log(px / spot_usd) / ln_step + 32.5))))
            urpd_buckets[idx] += btc

    if total_btc <= 0:
        raise ValueError("Zero unspent STH BTC in cohort.")

    sth_rp = cost_usd / total_btc
    sth_profit_pct = (profit_btc / total_btc) * 100.0

    # 65-bin STH-URPD support peak & below-spot share (exclude edge bins 0,1,63,64 from peak candidates)
    candidates = []
    below_spot_btc = 0.0
    for i in range(65):
        upper_px = spot_usd * (1.01 ** (i + 0.5 - 32.0))
        if upper_px <= spot_usd:
            below_spot_btc += urpd_buckets[i]
        if 2 <= i <= 62 and upper_px <= spot_usd:
            if urpd_buckets[i] > urpd_buckets[i - 1] and urpd_buckets[i] > urpd_buckets[i + 1]:
                candidates.append((urpd_buckets[i], i))
    candidates.sort(key=lambda pair: (pair[0], pair[1]), reverse=True)
    top_support_usd = spot_usd * (1.01 ** (candidates[0][1] - 32.0)) if candidates else None
    below_spot_pct = round((below_spot_btc / total_btc) * 100.0, 2)
    sth_urpd_65 = {
        "scope": "STH_155D",
        "refUsd": round(float(spot_usd), 2),
        "totalBtc": round(total_btc, 2),
        "belowSpotPct": below_spot_pct,
        "topSupportUsd": round(top_support_usd, 2) if top_support_usd is not None else None,
        "buckets": [round(x, 4) for x in urpd_buckets],
    }

    spent_btc_total = 0.0
    spent_cost_usd = 0.0
    for day_str, btc in spent_by_day.items():
        if btc <= 0 or not math.isfinite(btc):
            continue
        px = _lookup_price(day_str, price_by_day, spot_usd)
        spent_btc_total += btc
        spent_cost_usd += btc * px

    sth_sopr = (spent_btc_total * spot_usd) / spent_cost_usd if spent_cost_usd > 0 else None

    sth_sopr_raw = None
    if spent_raw_by_day:
        raw_btc = 0.0
        raw_cost = 0.0
        for day_str, btc in spent_raw_by_day.items():
            if btc <= 0 or not math.isfinite(btc):
                continue
            px = _lookup_price(day_str, price_by_day, spot_usd)
            raw_btc += btc
            raw_cost += btc * px
        if raw_cost > 0:
            cand_raw = (raw_btc * spot_usd) / raw_cost
            if 0.2 <= cand_raw <= 5.0:
                sth_sopr_raw = round(cand_raw, 4)

    if not (1000.0 <= sth_rp <= 1_000_000.0):
        raise ValueError(f"STH Realized Price out of bounds: {sth_rp}")
    if not (0.0 <= sth_profit_pct <= 100.0):
        raise ValueError(f"STH Supply in Profit out of bounds: {sth_profit_pct}")
    if sth_sopr is not None and not (0.2 <= sth_sopr <= 5.0):
        raise ValueError(f"STH-SOPR out of bounds: {sth_sopr}")

    now_iso = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    a_sth_sopr_val = round(sth_sopr, 4) if sth_sopr is not None else None
    return {
        "source": "bigquery_public_bitcoin_t0",
        "asOfDate": as_of_date,
        "computedAtUtc": now_iso,
        "spotUsd": round(float(spot_usd), 2),
        "sthRealizedPriceUtxoUsd": round(sth_rp),
        "sthSupplyInProfitPct": round(sth_profit_pct, 2),
        "sthSopr": a_sth_sopr_val,
        "aSthSopr": a_sth_sopr_val,
        "sthSoprRaw": sth_sopr_raw,
        "sthUrpd65": sth_urpd_65,
        "unspentCohortBtc": round(total_btc, 2),
        "spent24hBtc": round(spent_btc_total, 2),
        "bytesProcessed": int(bytes_processed),
    }


def _http_get_json(url: str, timeout: int = 12) -> dict:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Atoryn-BQ-T0/1.0", "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_daily_btc_prices(days: int = 200) -> Tuple[Dict[str, float], float]:
    """Fetches license-clean daily BTC closes from Kraken Public OHLC (fallback OKX)."""
    prices: Dict[str, float] = {}
    try:
        data = _http_get_json("https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1440")
        series = data.get("result", {}).get("XXBTZUSD") or data.get("result", {}).get("XBTUSD") or []
        for row in series[-days:]:
            ts_sec = int(row[0])
            close = float(row[4])
            if close > 1000:
                d_str = dt.datetime.fromtimestamp(ts_sec, tz=dt.timezone.utc).date().isoformat()
                prices[d_str] = close
        if len(prices) >= 100:
            latest_day = max(prices.keys())
            return prices, prices[latest_day]
    except Exception:
        prices.clear()

    data = _http_get_json(f"https://www.okx.com/api/v5/market/history-candles?instId=BTC-USDT&bar=1Dutc&limit={min(300, days)}")
    for row in data.get("data", []):
        ts_ms = int(row[0])
        close = float(row[4])
        if close > 1000:
            d_str = dt.datetime.fromtimestamp(ts_ms / 1000.0, tz=dt.timezone.utc).date().isoformat()
            prices[d_str] = close
    if not prices:
        raise RuntimeError("Failed to fetch daily BTC prices from Kraken and OKX.")
    latest_day = max(prices.keys())
    return prices, prices[latest_day]


def build_query_params(now_utc: Optional[dt.datetime] = None) -> dict:
    # Truncate to 00:00:00 UTC so retries on the same day hit BigQuery's free query cache.
    now = (now_utc or dt.datetime.now(dt.timezone.utc)).replace(
        hour=0, minute=0, second=0, microsecond=0
    )
    ts_155d = now - dt.timedelta(days=STH_DAYS)
    ts_24h = now - dt.timedelta(hours=24)
    month_155d = dt.date(ts_155d.year, ts_155d.month, 1)
    month_24h = dt.date(ts_24h.year, ts_24h.month, 1)
    return {
        "ts_anchor": now,
        "month_155d": month_155d,
        "ts_155d": ts_155d,
        "month_24h": month_24h,
        "ts_24h": ts_24h,
    }


def run_bigquery(project_id: str, dry_run: bool = False) -> Tuple[dict, int]:
    validate_sql_invariants(SQL_STH_COMBINED)

    from google.cloud import bigquery  # Imported lazily so --mock-test needs zero deps

    client = bigquery.Client(project=project_id)
    now = dt.datetime.now(dt.timezone.utc)
    p = build_query_params(now)

    q_params = [
        bigquery.ScalarQueryParameter("month_155d", "DATE", p["month_155d"]),
        bigquery.ScalarQueryParameter("ts_155d", "TIMESTAMP", p["ts_155d"]),
        bigquery.ScalarQueryParameter("ts_24h", "TIMESTAMP", p["ts_24h"]),
    ]

    cfg_kwargs = {
        "query_parameters": q_params,
        "dry_run": dry_run,
        "use_query_cache": True,
    }
    if not dry_run:
        cfg_kwargs["maximum_bytes_billed"] = MAX_BYTES_BILLED
    cfg = bigquery.QueryJobConfig(**cfg_kwargs)

    job = client.query(SQL_STH_COMBINED, job_config=cfg)

    if dry_run:
        est_bytes = int(job.total_bytes_processed or 0)
        est_gib = round(est_bytes / (1024 ** 3), 3)
        return {
            "dryRun": True,
            "estimatedBytes": est_bytes,
            "estimatedTotalGiB": est_gib,
            "projectedBiDaily15xGiB": round(est_gib * 15.0, 1),
            "freeMonthlyCapGiB": 1024,
            "maxBytesBilledPerQueryGiB": round(MAX_BYTES_BILLED / (1024 ** 3), 1),
            "withinFreeMonthlyBudget": (est_gib * 15.0) <= 800.0,
        }, est_bytes

    unspent_by_day: Dict[str, float] = {}
    spent_by_day: Dict[str, float] = {}
    spent_raw_by_day: Dict[str, float] = {}
    for row in job.result():
        u = float(row["unspent_btc"] or 0.0)
        s = float(row["spent_24h_btc"] or 0.0)
        sr = float(row.get("spent_24h_raw_btc", s) or 0.0) if isinstance(row, dict) else float(row["spent_24h_raw_btc"] or 0.0)
        if u > 0:
            unspent_by_day[row["day"]] = u
        if s > 0:
            spent_by_day[row["day"]] = s
        if sr > 0:
            spent_raw_by_day[row["day"]] = sr

    total_bytes = int(job.total_bytes_processed or 0)
    cache_hit = bool(getattr(job, "cache_hit", False))

    prices, spot_usd = fetch_daily_btc_prices(200)
    as_of_date = now.date().isoformat()
    payload = compute_sth_metrics(
        unspent_by_day,
        spent_by_day,
        prices,
        spot_usd,
        as_of_date,
        total_bytes,
        spent_raw_by_day=spent_raw_by_day,
    )
    payload["cacheHit"] = cache_hit
    payload["soprType"] = "aSTH-SOPR"
    payload["queryAnchorUtc"] = p["ts_anchor"].isoformat().replace("+00:00", "Z")
    return payload, total_bytes


def push_to_worker(url: str, admin_secret: str, payload: dict) -> dict:
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "X-Admin-Secret": admin_secret,
            "User-Agent": "Atoryn-BQ-T0/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_mock_test() -> dict:
    validate_sql_invariants(SQL_STH_COMBINED)
    unspent = {"2026-10-01": 100.0, "2026-11-01": 200.0, "2026-12-01": 100.0}
    spent = {"2026-10-01": 10.0, "2026-11-01": 30.0}
    spent_raw = {"2026-10-01": 20.0, "2026-11-01": 30.0}
    prices = {"2026-10-01": 60000.0, "2026-11-01": 50000.0, "2026-12-01": 40000.0}
    return compute_sth_metrics(
        unspent, spent, prices, spot_usd=50000.0, as_of_date="2026-12-27", bytes_processed=0, spent_raw_by_day=spent_raw
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Compute BTC STH T-0 on-chain metrics from BigQuery Sandbox.")
    parser.add_argument("--project", default=os.environ.get("GCP_PROJECT_ID", ""), help="GCP project ID")
    parser.add_argument("--dry-run", action="store_true", help="Estimate scanned bytes without executing queries")
    parser.add_argument("--mock-test", action="store_true", help="Run offline deterministic math check")
    parser.add_argument("--push-url", default=os.environ.get("ATORYN_INGEST_URL", DEFAULT_PUSH_URL))
    parser.add_argument("--out", default="", help="Optional path to write JSON output")
    args = parser.parse_args()

    if args.mock_test:
        result = run_mock_test()
        print(json.dumps(result, indent=2))
        return 0

    if not args.project:
        print("ERROR: Missing GCP_PROJECT_ID (--project or env).", file=sys.stderr)
        return 2

    result, _ = run_bigquery(args.project, dry_run=args.dry_run)
    print(json.dumps(result, indent=2))

    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(result, fh, indent=2)

    if not args.dry_run:
        admin_secret = os.environ.get("ATORYN_ADMIN_SECRET", "").strip()
        if admin_secret:
            resp = push_to_worker(args.push_url, admin_secret, result)
            print("PUSH_OK:", json.dumps(resp))
        else:
            print("NOTE: ATORYN_ADMIN_SECRET not set; skipped HTTP push to Worker.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

import datetime as dt
import unittest

from scripts import bigquery_onchain_t0 as bq


class TestBigQueryOnchainT0(unittest.TestCase):
    def test_sql_invariants(self) -> None:
        bq.validate_sql_invariants(bq.SQL_STH_COMBINED)
        self.assertLessEqual(bq.MAX_BYTES_BILLED, 40 * 1024 * 1024 * 1024)
        self.assertNotIn("SELECT *", bq.SQL_STH_COMBINED.upper())
        self.assertIn("CRYPTO_BITCOIN.TRANSACTIONS", bq.SQL_STH_COMBINED.upper())
        with self.assertRaises(ValueError):
            bq.validate_sql_invariants(
                "SELECT * FROM `bigquery-public-data.crypto_bitcoin.transactions` WHERE block_timestamp_month >= '2026-01-01'"
            )
        with self.assertRaises(ValueError):
            bq.validate_sql_invariants("SELECT value FROM `bigquery-public-data.crypto_bitcoin.transactions`")
        with self.assertRaises(ValueError):
            bq.validate_sql_invariants(
                "SELECT value FROM `bigquery-public-data.crypto_bitcoin.outputs` WHERE block_timestamp_month >= '2026-01-01'"
            )

    def test_compute_sth_metrics_exact(self) -> None:
        # 100 @ 60k + 200 @ 50k + 100 @ 40k = 20,000,000 / 400 = 50,000.0
        # Spot = 50k -> strictly in profit only 100/400 = 25.0%
        # Spent 10 @ 60k + 30 @ 50k = 2,100,000 cost; sold 40 @ 50k = 2,000,000 -> SOPR = 0.9524
        res = bq.run_mock_test()
        self.assertEqual(res["sthRealizedPriceUtxoUsd"], 50000)
        self.assertEqual(res["sthSupplyInProfitPct"], 25.0)
        self.assertAlmostEqual(res["sthSopr"], 2000000 / 2100000, places=4)
        self.assertEqual(res["unspentCohortBtc"], 400.0)
        self.assertEqual(res["spent24hBtc"], 40.0)
        self.assertEqual(res["aSthSopr"], res["sthSopr"])
        self.assertIsNotNone(res["sthSoprRaw"])
        urpd = res["sthUrpd65"]
        self.assertEqual(urpd["scope"], "STH_155D")
        self.assertEqual(len(urpd["buckets"]), 65)
        self.assertAlmostEqual(sum(urpd["buckets"]), 400.0, places=3)
        self.assertIn("SPENT_24H_RAW_BTC", bq.SQL_STH_COMBINED.upper())

    def test_rejects_bad_spot(self) -> None:
        with self.assertRaises(ValueError):
            bq.compute_sth_metrics({"2026-12-01": 10.0}, {}, {"2026-12-01": 50000.0}, spot_usd=0, as_of_date="2026-12-27")

    def test_query_anchor_truncated_and_asth_sopr_filter(self) -> None:
        sample = dt.datetime(2026, 12, 27, 15, 42, 19, 123456, tzinfo=dt.timezone.utc)
        p = bq.build_query_params(sample)
        self.assertEqual((p["ts_anchor"].hour, p["ts_anchor"].minute, p["ts_anchor"].second, p["ts_anchor"].microsecond), (0, 0, 0, 0))
        self.assertEqual((p["ts_155d"].hour, p["ts_155d"].minute, p["ts_155d"].second, p["ts_155d"].microsecond), (0, 0, 0, 0))
        self.assertEqual((p["ts_24h"].hour, p["ts_24h"].minute, p["ts_24h"].second, p["ts_24h"].microsecond), (0, 0, 0, 0))
        self.assertIn("TIMESTAMP_DIFF", bq.SQL_STH_COMBINED.upper())
        self.assertIn(">= 3600", bq.SQL_STH_COMBINED)


if __name__ == "__main__":
    unittest.main()

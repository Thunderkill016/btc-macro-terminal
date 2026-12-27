import unittest

from scripts import bigquery_onchain_t0 as bq


class TestBigQueryOnchainT0(unittest.TestCase):
    def test_sql_invariants(self) -> None:
        bq.validate_sql_invariants(bq.SQL_STH_COMBINED)
        self.assertLessEqual(bq.MAX_BYTES_BILLED, 25 * 1024 * 1024 * 1024)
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

    def test_rejects_bad_spot(self) -> None:
        with self.assertRaises(ValueError):
            bq.compute_sth_metrics({"2026-12-01": 10.0}, {}, {"2026-12-01": 50000.0}, spot_usd=0, as_of_date="2026-12-27")


if __name__ == "__main__":
    unittest.main()

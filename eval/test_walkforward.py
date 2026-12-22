#!/usr/bin/env python3
"""Unit tests for Goi 1 walk-forward framework (purge/embargo, leakage, quantiles, determinism)."""

from __future__ import annotations

import math
import unittest
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory

import eval.walkforward as wf


class WalkForwardFrameworkTests(unittest.TestCase):
    def test_purged_splits_respect_horizon_and_embargo(self) -> None:
        indices = list(range(1000))
        horizon = 90
        purge = 90
        embargo = 90
        splits = wf.make_purged_splits(
            indices,
            min_train_samples=500,
            horizon=horizon,
            purge_days=purge,
            embargo_days=embargo,
            retrain_every_days=30,
        )
        self.assertGreater(len(splits), 5)
        for train_idx, test_idx in splits:
            max_train = max(train_idx)
            min_test = min(test_idx)
            self.assertLessEqual(
                max_train + horizon,
                min_test - embargo,
                "Training label window violates purge + embargo gap",
            )

    def test_monotonic_quantiles_and_pinball(self) -> None:
        self.assertTrue(
            wf.assert_quantiles_monotonic({0.10: -0.2, 0.25: -0.1, 0.50: 0.05, 0.75: 0.2, 0.90: 0.4})
        )
        self.assertFalse(
            wf.assert_quantiles_monotonic({0.10: -0.2, 0.25: 0.05, 0.50: 0.05, 0.75: 0.2, 0.90: 0.4})
        )
        self.assertAlmostEqual(wf.pinball_loss(0.1, 0.1, 0.5), 0.0, places=9)
        self.assertGreater(wf.pinball_loss(0.2, 0.0, 0.9), wf.pinball_loss(0.2, 0.0, 0.1))

    def test_holm_bonferroni_is_monotone_and_bounded(self) -> None:
        adj = wf.holm_bonferroni({"a": 0.01, "b": 0.04, "c": 0.20})
        self.assertAlmostEqual(adj["a"], 0.03, places=4)
        self.assertAlmostEqual(adj["b"], 0.08, places=4)
        self.assertAlmostEqual(adj["c"], 0.20, places=4)
        self.assertTrue(all(0.0 <= v <= 1.0 for v in adj.values()))

    def test_one_day_per_row_and_no_weekly_future_closes(self) -> None:
        rows = wf.load_candles()
        self.assertEqual(rows[0].close, 10.9)
        self.assertEqual(rows[1].date, "2011-08-19")
        self.assertEqual(len(rows), 1 + (date.fromisoformat(rows[-1].date) - date.fromisoformat(rows[0].date)).days)
        for days in (30, 90, 180):
            self.assertTrue(all((date.fromisoformat(b.date) - date.fromisoformat(a.date)).days == days
                                for a, b in zip(rows, rows[days:])))

    def test_reject_corrupt_daily_section(self) -> None:
        src = wf.CANDLES_PATH.read_text(encoding="utf-8")
        with TemporaryDirectory() as folder:
            path = Path(folder) / "candles.ts"
            for bad in ("2011-08-18", "2011-08-21"):
                path.write_text(src.replace("2011-08-19", bad, 1))
                with self.assertRaisesRegex(ValueError, "daily bar"):
                    wf.load_candles(path)
            path.write_text(src.replace("RAW_HISTORICAL_DAILY", "DAILY_REMOVED"))
            with self.assertRaisesRegex(ValueError, "RAW_HISTORICAL_DAILY"):
                wf.load_candles(path)
            path.write_text(src.replace("10.9, 10.9, 10.9, 10.9, 0", "10.9, 1, 10.9, 10.9, 0", 1))
            with self.assertRaisesRegex(ValueError, "OHLCV"):
                wf.load_candles(path)

    def test_real_datasets_load_and_exclude_hy_oas(self) -> None:
        candles = wf.load_candles()
        exog = wf.load_exogenous_pit()
        self.assertGreaterEqual(len(candles), 5000)
        self.assertGreaterEqual(len(exog), 2000)
        c_feats = wf.build_candle_features(candles)
        _, ex_feats = wf.build_exogenous_features(candles, exog, c_feats)
        self.assertNotIn("hy", ex_feats)
        self.assertNotIn("hy_oas", ex_feats)
        self.assertIn("mvrv_log", ex_feats)

    def test_permutation_leakage_test_near_zero_on_real_data(self) -> None:
        rows = wf.load_candles()
        c_feats = wf.build_candle_features(rows)
        t90 = wf.compute_forward_targets(rows, 90)
        idx_90 = [
            t
            for t in range(1400, len(rows) - 90)
            if t90["up"][t] is not None
            and c_feats["dist_200w_ma"][t] is not None
            and c_feats["mayer_multiple"][t] is not None
            and c_feats["ahr999_log"][t] is not None
            and c_feats["weekly_rsi_norm"][t] is not None
        ]
        cfg = wf.EvalConfig(bootstrap_draws=100)
        leak = wf.run_leakage_checks(
            idx_90,
            lambda i: [
                float(c_feats["ahr999_log"][i]),  # type: ignore[arg-type]
                float(c_feats["dist_200w_ma"][i]),  # type: ignore[arg-type]
                float(c_feats["mayer_multiple"][i]),  # type: ignore[arg-type]
                float(c_feats["weekly_rsi_norm"][i]),  # type: ignore[arg-type]
            ],
            lambda i: [
                float(c_feats["ahr999_log"][max(1400, i - 1)]),  # type: ignore[arg-type]
                float(c_feats["dist_200w_ma"][max(1400, i - 1)]),  # type: ignore[arg-type]
                float(c_feats["mayer_multiple"][max(1400, i - 1)]),  # type: ignore[arg-type]
                float(c_feats["weekly_rsi_norm"][max(1400, i - 1)]),  # type: ignore[arg-type]
            ],
            t90["up"],
            horizon=90,
            min_train=cfg.full_min_train_days,
            cfg=cfg,
        )
        self.assertTrue(leak["permutation_test"]["passed"], f"Permutation leak failed: {leak['permutation_test']}")
        self.assertLess(abs(float(leak["permutation_test"]["bss_shuffled"])), 0.05)

    def test_block_bootstrap_ci_reproducible(self) -> None:
        preds = [0.6 if i % 2 == 0 else 0.4 for i in range(200)]
        ref = [0.5] * 200
        ys = [1.0 if i % 2 == 0 else 0.0 for i in range(200)]
        c1 = wf.circular_block_bootstrap_bss_ci(preds, ref, ys, block_len=20, draws=100, seed=123)
        c2 = wf.circular_block_bootstrap_bss_ci(preds, ref, ys, block_len=20, draws=100, seed=123)
        self.assertEqual(c1, c2)
        self.assertTrue(math.isfinite(c1["point"]))
        self.assertLessEqual(c1["ci95_low"], c1["point"])
        self.assertLessEqual(c1["point"], c1["ci95_high"])


if __name__ == "__main__":
    unittest.main()

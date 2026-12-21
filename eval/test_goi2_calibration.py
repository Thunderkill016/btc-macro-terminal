#!/usr/bin/env python3
"""Unit tests for Goi 2 OU vs FHS comparison and Adaptive Conformal Inference (ACI)."""

from __future__ import annotations

import math
import random
import unittest

import eval.goi2_calibration as g2


class Goi2CalibrationTests(unittest.TestCase):
    def test_aci_step_direction_and_bounds(self) -> None:
        # Miss (err=1) must decrease alpha_t (wider future interval)
        a_miss = g2.aci_step(0.20, 1.0, target_alpha=0.20, gamma=0.005)
        self.assertLess(a_miss, 0.20)
        self.assertAlmostEqual(a_miss, 0.196, places=6)
        # Hit (err=0) must increase alpha_t (tighter future interval)
        a_hit = g2.aci_step(0.20, 0.0, target_alpha=0.20, gamma=0.005)
        self.assertGreater(a_hit, 0.20)
        self.assertAlmostEqual(a_hit, 0.201, places=6)
        # Bounds enforced
        self.assertEqual(g2.aci_step(0.011, 1.0, target_alpha=0.20, gamma=0.5), 0.01)
        self.assertEqual(g2.aci_step(0.989, 0.0, target_alpha=0.20, gamma=0.5), 0.99)

    def test_aci_recovers_coverage_after_simulated_regime_shift(self) -> None:
        # Calm regime (sigma=1.0) followed by abrupt volatility regime shift (sigma=3.0)
        rng = random.Random(2026)
        scores = [abs(rng.gauss(0.0, 1.0)) for _ in range(350)] + [
            abs(rng.gauss(0.0, 3.0)) for _ in range(450)
        ]
        res = g2.run_delayed_aci_on_scores(
            scores, target_alpha=0.20, gamma=0.005, delay_days=1, warmup=100
        )
        static_gap = abs(float(res["static_coverage"]) - 0.80)
        aci_gap = abs(float(res["aci_coverage"]) - 0.80)
        # ACI must stay closer to target 80% coverage than static quantile after regime shift
        self.assertLess(aci_gap, static_gap)
        self.assertLess(float(res["final_alpha_t"]), 0.20)

    def test_ar1_ou_kappa_recovers_mean_reversion_speed(self) -> None:
        rng = random.Random(99)
        true_kappa = 1.8
        dt = 1.0 / 365.0
        phi = math.exp(-true_kappa * dt)
        x = [0.0]
        for _ in range(4000):
            x.append(phi * x[-1] + rng.gauss(0.0, 0.03))
        est_k, est_phi, _ = g2.estimate_ou_kappa_ar1(x, dt_years=dt)
        self.assertTrue(0.5 < est_k < 5.0, f"Unexpected kappa estimate {est_k}")
        self.assertTrue(0.95 < est_phi < 0.9999)

    def test_ou_quantiles_strictly_monotonic(self) -> None:
        qm = g2.ou_quantile_map(log_deviation=-0.35, kappa=1.5, sigma_daily=0.035, horizon_days=90)
        vals = [qm[q] for q in (0.10, 0.25, 0.50, 0.75, 0.90)]
        for i in range(len(vals) - 1):
            self.assertLess(vals[i], vals[i + 1])


if __name__ == "__main__":
    unittest.main()

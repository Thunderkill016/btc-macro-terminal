#!/usr/bin/env python3
"""
Goi 2: Walk-Forward OU vs FHS vs RW-EWMA Comparison & Adaptive Conformal Inference (ACI).

Implements Plan Section 6 (stdlib Python 3.12, zero external deps):
  1. Estimates OU mean-reversion speed kappa strictly walk-forward via causal AR(1)
     on log(P_t / SMA_200W_t) inside each purged training fold, with bootstrap 95% CI,
     and compares against hardcoded kappa=2.05.
  2. Compares 90D quantile cones on Pinball Loss, CRPS proxy, and 80% coverage:
       - ou_fixed_kappa_2_05 (current production OU parameter)
       - ou_walkforward_kappa (causally estimated kappa)
       - fhs_vol_scaled (driftless Filtered Historical Simulation, no mean reversion)
       - rw_ewma_vol (driftless Gaussian random walk with causal EWMA vol)
  3. Runs Adaptive Conformal Inference (Gibbs & Candes 2021):
       alpha_{t+1} = clamp(alpha_t + gamma * (alpha - err_t), 0.01, 0.99), gamma = 0.005
     using STRICTLY delayed feedback (at day t, only outcomes from <= t - horizon are observed!)
     and logs global, rolling 90D/365D, and volatility-regime coverage.
"""

from __future__ import annotations

import argparse
import json
import math
import random
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import eval.walkforward as wf

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_PATH = REPO_ROOT / "goi2_calibration.json"
FIXED_KAPPA = 2.05
HORIZON_DAYS = 90
TARGET_ALPHA = 0.20  # 80% prediction interval
ACI_GAMMA = 0.005


def estimate_ou_kappa_ar1(x_series: Sequence[float], dt_years: float = 1.0 / 365.0) -> Tuple[float, float, float]:
    """
    Fits x_{t+1} = c + phi * x_t + eps via OLS.
    Returns (kappa_annual, phi, residual_daily_sigma).
    """
    n = len(x_series)
    if n < 60:
        return FIXED_KAPPA, math.exp(-FIXED_KAPPA * dt_years), 0.04
    xs = x_series[:-1]
    ys = x_series[1:]
    m = len(xs)
    mx = sum(xs) / m
    my = sum(ys) / m
    sxx = sum((x - mx) ** 2 for x in xs)
    if sxx < 1e-12:
        return 0.05, 0.9999, 0.04
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    phi = sxy / sxx
    phi_clamped = max(0.01, min(0.9995, phi))
    intercept = my - phi_clamped * mx
    res_var = sum((y - (intercept + phi_clamped * x)) ** 2 for x, y in zip(xs, ys)) / max(m - 2, 1)
    kappa = -math.log(phi_clamped) / dt_years
    return kappa, phi_clamped, max(0.005, math.sqrt(res_var))


def ou_quantile_map(
    log_deviation: float,
    kappa: float,
    sigma_daily: float,
    horizon_days: int = HORIZON_DAYS,
) -> Dict[float, float]:
    """Exact discrete-time OU conditional return quantiles for R_H = exp(x_{t+H} - x_t) - 1."""
    T = horizon_days / 365.0
    exp_kt = math.exp(-max(0.01, kappa) * T)
    mu_dx = (exp_kt - 1.0) * log_deviation
    sigma_ann = sigma_daily * math.sqrt(365.0)
    var_x_h = (sigma_ann ** 2) * (1.0 - math.exp(-2.0 * max(0.01, kappa) * T)) / (2.0 * max(0.01, kappa))
    sd_h = max(1e-4, math.sqrt(max(var_x_h, 1e-8)))
    return {q: math.exp(mu_dx + wf.Z_NORM_QUANTILES[q] * sd_h) - 1.0 for q in wf.QUANTILES}


def aci_step(
    alpha_t: float,
    err_t: float,
    target_alpha: float = TARGET_ALPHA,
    gamma: float = ACI_GAMMA,
) -> float:
    """Gibbs & Candes (2021) Adaptive Conformal Inference update."""
    updated = alpha_t + gamma * (target_alpha - err_t)
    return max(0.01, min(0.99, updated))


def run_delayed_aci_on_scores(
    nonconformity_scores: Sequence[float],
    target_alpha: float = TARGET_ALPHA,
    gamma: float = ACI_GAMMA,
    delay_days: int = HORIZON_DAYS,
    warmup: int = 180,
) -> Dict[str, object]:
    """
    Applies online ACI to a time series of realized nonconformity scores s_t = |y_t - mid_t| / width_t.
    At step t, the interval threshold q_hat_t is the empirical (1 - alpha_t) quantile of
    strictly resolved historical scores s[0 .. t - delay_days].
    Once outcome at t - delay_days resolves, alpha_t updates using err_{t - delay_days}.
    """
    n = len(nonconformity_scores)
    alpha_t = target_alpha
    covered_aci: List[int] = []
    covered_static: List[int] = []
    alphas: List[float] = []
    eval_indices: List[int] = []

    for t in range(warmup + delay_days, n):
        resolved_end = t - delay_days + 1
        hist = sorted(nonconformity_scores[:resolved_end])
        if len(hist) < 30:
            continue

        # Update alpha using the newly resolved outcome from t - delay_days
        last_resolved_pos = t - delay_days
        if last_resolved_pos >= warmup + delay_days:
            # Find previous prediction threshold for last_resolved_pos
            prev_idx = last_resolved_pos - (warmup + delay_days)
            if 0 <= prev_idx < len(covered_aci):
                err_resolved = 0.0 if covered_aci[prev_idx] == 1 else 1.0
                alpha_t = aci_step(alpha_t, err_resolved, target_alpha=target_alpha, gamma=gamma)

        q_aci = wf.empirical_quantile(hist, max(0.01, min(0.99, 1.0 - alpha_t)))
        q_stat = wf.empirical_quantile(hist, 1.0 - target_alpha)
        s_t = nonconformity_scores[t]

        eval_indices.append(t)
        alphas.append(alpha_t)
        covered_aci.append(1 if s_t <= q_aci else 0)
        covered_static.append(1 if s_t <= q_stat else 0)

    def _rolling_cov(arr: Sequence[int], win: int) -> Dict[str, Optional[float]]:
        if len(arr) < win:
            return {"mean": None, "min": None, "max": None, "last": None}
        vals = [sum(arr[i : i + win]) / win for i in range(len(arr) - win + 1)]
        return {
            "mean": round(sum(vals) / len(vals), 4),
            "min": round(min(vals), 4),
            "max": round(max(vals), 4),
            "last": round(vals[-1], 4),
        }

    m = max(len(covered_aci), 1)
    return {
        "n_eval": len(covered_aci),
        "target_coverage": round(1.0 - target_alpha, 4),
        "gamma": gamma,
        "delay_days": delay_days,
        "static_coverage": round(sum(covered_static) / m, 4),
        "aci_coverage": round(sum(covered_aci) / m, 4),
        "aci_gap_pp": round((sum(covered_aci) / m - (1.0 - target_alpha)) * 100.0, 2),
        "static_gap_pp": round((sum(covered_static) / m - (1.0 - target_alpha)) * 100.0, 2),
        "final_alpha_t": round(alphas[-1], 4) if alphas else target_alpha,
        "alpha_t_min": round(min(alphas), 4) if alphas else target_alpha,
        "alpha_t_max": round(max(alphas), 4) if alphas else target_alpha,
        "rolling_90d": _rolling_cov(covered_aci, 90),
        "rolling_365d": _rolling_cov(covered_aci, 365),
        "last_12m_coverage": round(sum(covered_aci[-365:]) / max(len(covered_aci[-365:]), 1), 4),
        "within_80_pm_3pp_last_12m": (
            abs((sum(covered_aci[-365:]) / max(len(covered_aci[-365:]), 1)) - 0.80) <= 0.03
        ),
        "_covered_aci": covered_aci,
        "_eval_indices": eval_indices,
    }


def evaluate_goi2(seed: int = 20261221, bootstrap_draws: int = 300) -> Dict[str, object]:
    rows = wf.load_candles()
    c_feats = wf.build_candle_features(rows)
    ewma_vols = c_feats["ewma_vol"]
    dist_200w = c_feats["dist_200w_ma"]
    targets = wf.compute_forward_targets(rows, HORIZON_DAYS)
    rets = targets["ret"]

    valid_idx = [
        t for t in range(1400, len(rows) - HORIZON_DAYS)
        if rets[t] is not None and dist_200w[t] is not None
    ]
    splits = wf.make_purged_splits(
        valid_idx,
        min_train_samples=1095,
        horizon=HORIZON_DAYS,
        purge_days=HORIZON_DAYS,
        embargo_days=HORIZON_DAYS,
        retrain_every_days=30,
    )

    models = ("ou_fixed_kappa_2_05", "ou_walkforward_kappa", "fhs_vol_scaled", "rw_ewma_vol")
    pinballs: Dict[str, List[float]] = {m: [] for m in models}
    covered: Dict[str, List[float]] = {m: [] for m in models}
    monotonic_ok: Dict[str, bool] = {m: True for m in models}
    kappa_estimates: List[float] = []

    rw_scores_for_aci: List[float] = []
    rw_vols_for_aci: List[float] = []

    for train_idx, test_idx in splits:
        x_train = [float(dist_200w[i]) for i in train_idx]  # type: ignore[arg-type]
        kappa_wf, _phi, _sig_ou = estimate_ou_kappa_ar1(x_train)
        kappa_estimates.append(kappa_wf)

        std_res = sorted(
            math.log(1.0 + float(rets[i])) / max(1e-4, ewma_vols[i] * math.sqrt(HORIZON_DAYS))  # type: ignore[arg-type]
            for i in train_idx
        )
        std_qs = {q: wf.empirical_quantile(std_res, q) for q in wf.QUANTILES}

        for t in test_idx:
            y = float(rets[t])  # type: ignore[arg-type]
            x_t = float(dist_200w[t])  # type: ignore[arg-type]
            sig_d = ewma_vols[t]
            sig_h = max(1e-4, sig_d * math.sqrt(HORIZON_DAYS))

            q_sets = {
                "ou_fixed_kappa_2_05": ou_quantile_map(x_t, FIXED_KAPPA, sig_d, HORIZON_DAYS),
                "ou_walkforward_kappa": ou_quantile_map(x_t, kappa_wf, sig_d, HORIZON_DAYS),
                "fhs_vol_scaled": {q: math.exp(std_qs[q] * sig_h) - 1.0 for q in wf.QUANTILES},
                "rw_ewma_vol": {q: math.exp(wf.Z_NORM_QUANTILES[q] * sig_h) - 1.0 for q in wf.QUANTILES},
            }
            for m, q_map in q_sets.items():
                if not wf.assert_quantiles_monotonic(q_map):
                    monotonic_ok[m] = False
                pl = sum(wf.pinball_loss(y, q_map[q], q) for q in wf.QUANTILES) / len(wf.QUANTILES)
                pinballs[m].append(pl)
                covered[m].append(1.0 if q_map[0.10] <= y <= q_map[0.90] else 0.0)

            rw_scores_for_aci.append(abs(math.log(1.0 + y)) / sig_h)
            rw_vols_for_aci.append(sig_d)

    # Full-sample bootstrap CI on OU kappa (for diagnostic comparison vs hardcoded 2.05)
    all_x = [float(dist_200w[i]) for i in valid_idx]  # type: ignore[arg-type]
    kappa_full, phi_full, _ = estimate_ou_kappa_ar1(all_x)
    rng = random.Random(seed)
    boot_k: List[float] = []
    bl = 180
    n_x = len(all_x)
    n_blk = int(math.ceil(n_x / bl))
    for _ in range(bootstrap_draws):
        seg: List[float] = []
        for _ in range(n_blk):
            s = rng.randrange(0, n_x - bl)
            seg.extend(all_x[s : s + bl])
        k_b, _, _ = estimate_ou_kappa_ar1(seg[:n_x])
        boot_k.append(k_b)
    boot_k.sort()

    # Run delayed-feedback ACI (gamma=0.005) on RW-EWMA standardized residual scores
    aci_raw = run_delayed_aci_on_scores(
        rw_scores_for_aci,
        target_alpha=TARGET_ALPHA,
        gamma=ACI_GAMMA,
        delay_days=HORIZON_DAYS,
        warmup=180,
    )
    covered_aci = aci_raw.pop("_covered_aci")
    eval_idxs = aci_raw.pop("_eval_indices")
    eval_vols = [rw_vols_for_aci[i] for i in eval_idxs]  # type: ignore[index]
    med_vol = sorted(eval_vols)[len(eval_vols) // 2] if eval_vols else 0.03
    low_vol_cov = [c for c, v in zip(covered_aci, eval_vols) if v <= med_vol]  # type: ignore[arg-type]
    high_vol_cov = [c for c, v in zip(covered_aci, eval_vols) if v > med_vol]  # type: ignore[arg-type]
    aci_raw["regime_coverage"] = {
        "low_vol_half": round(sum(low_vol_cov) / max(len(low_vol_cov), 1), 4),
        "high_vol_half": round(sum(high_vol_cov) / max(len(high_vol_cov), 1), 4),
        "median_daily_vol_split": round(med_vol, 5),
    }

    cone_summary: Dict[str, object] = {}
    for m in models:
        pb = sum(pinballs[m]) / max(len(pinballs[m]), 1)
        cov = sum(covered[m]) / max(len(covered[m]), 1)
        cone_summary[m] = {
            "mean_pinball_loss": round(pb, 5),
            "crps_proxy_2x_pinball": round(2.0 * pb, 5),
            "coverage_80pct": round(cov, 4),
            "coverage_gap_pp": round((cov - 0.80) * 100.0, 2),
            "strictly_monotonic": monotonic_ok[m],
        }

    best_cone = min(cone_summary.items(), key=lambda kv: kv[1]["mean_pinball_loss"])[0]  # type: ignore[index]

    return {
        "schema_version": "goi-2.calibration.v1",
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "code_commit_sha": wf.get_git_short_sha(),
        "evaluator_sha256": wf.sha256_file(Path(__file__)),
        "walkforward_sha256": wf.sha256_file(Path(wf.__file__)),
        "daily_rows": len(rows),
        "candles_sha256": wf.sha256_file(wf.CANDLES_PATH),
        "horizon_days": HORIZON_DAYS,
        "n_eval_days": len(pinballs["rw_ewma_vol"]),
        "n_eff_non_overlapping": max(1, len(pinballs["rw_ewma_vol"]) // HORIZON_DAYS),
        "ou_kappa_audit": {
            "production_hardcoded_kappa": FIXED_KAPPA,
            "walkforward_kappa_median": round(sorted(kappa_estimates)[len(kappa_estimates) // 2], 4),
            "walkforward_kappa_min": round(min(kappa_estimates), 4),
            "walkforward_kappa_max": round(max(kappa_estimates), 4),
            "full_sample_ar1_phi": round(phi_full, 5),
            "full_sample_kappa_point": round(kappa_full, 4),
            "full_sample_kappa_ci95_low": round(wf.empirical_quantile(boot_k, 0.025), 4),
            "full_sample_kappa_ci95_high": round(wf.empirical_quantile(boot_k, 0.975), 4),
            "fixed_2_05_inside_ci95": (
                wf.empirical_quantile(boot_k, 0.025) <= FIXED_KAPPA <= wf.empirical_quantile(boot_k, 0.975)
            ),
        },
        "cone_comparison_90d": {
            "best_by_pinball": best_cone,
            "models": cone_summary,
        },
        "adaptive_conformal_inference": aci_raw,
        "notes": [
            "ACI uses strictly delayed feedback (delay_days = 90) so day t never observes unresolved errors.",
            "Lower mean_pinball_loss indicates better quantile calibration; FHS makes zero equilibrium reversion assumption.",
            "Compare production hardcoded kappa=2.05 against empirical walk-forward CI95 before changing any model defaults.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Goi 2 OU vs FHS & ACI calibration audit")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_PATH)
    args = parser.parse_args()

    res = evaluate_goi2()
    args.out.write_text(json.dumps(res, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    k = res["ou_kappa_audit"]  # type: ignore[index]
    cc = res["cone_comparison_90d"]  # type: ignore[index]
    aci = res["adaptive_conformal_inference"]  # type: ignore[index]
    print(f"Wrote {args.out}")
    print(
        f"OU kappa audit: hardcoded={k['production_hardcoded_kappa']} | "
        f"WF_med={k['walkforward_kappa_median']} | "
        f"CI95=[{k['full_sample_kappa_ci95_low']}, {k['full_sample_kappa_ci95_high']}] "
        f"(2.05 inside CI95={k['fixed_2_05_inside_ci95']})"
    )
    print(f"Best 90D cone by pinball: {cc['best_by_pinball']}")
    for m, s in cc["models"].items():
        print(f"  {m:24s} pinball={s['mean_pinball_loss']:.5f} cov80={s['coverage_80pct']*100:.1f}% ({s['coverage_gap_pp']:+.2f}pp)")
    print(
        f"ACI (gamma={aci['gamma']}, delay=90D): static={aci['static_coverage']*100:.1f}% | "
        f"ACI={aci['aci_coverage']*100:.1f}% | last12m={aci['last_12m_coverage']*100:.1f}% | "
        f"regimes={aci['regime_coverage']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
Goi 1: Strictly Causal Walk-Forward Evaluation Framework (stdlib Python 3.12).

Evaluates BTC Quant targets on authentic repo datasets:
  - src/data/historicalMultiCycleCandles.ts (2011-08-18 to 2026-11-08, OHLCV)
  - src/data/historicalExogenousPit.ts      (2021-01-01 to 2026-11-19, PiT exogenous)

Key guarantees:
  - Zero look-ahead: features at t depend only on data <= t; monthly retrains use
    strict purge (purge_days >= horizon) and embargo (embargo_days >= horizon).
  - Mandatory baselines: Climatology, Driftless Random Walk (EWMA vol),
    Distance-to-200W-MA, Mayer Multiple, and MVRV alone (2021-2026 PiT track).
  - Ablation: multi-pillar composite vs MVRV alone and leave-one-pillar-out.
  - Proper scoring: Brier, BSS, Log Loss, Pinball Loss (10/25/50/75/90),
    CRPS proxy, Calibration Bins, ECE, Block Bootstrap 95% CI, n_eff.
  - Anti-overfitting & leakage checks: Holm-Bonferroni correction, permutation
    label test (BSS <= ~0), 1-step lagged feature check, frozen config hash.
  - License note: FRED ICE BofA HY OAS ('hy') is EXCLUDED from primary model
    features to align with public-deployment license rules; CoinMetrics MVRV
    ('mv') is flagged strictly as an internal research benchmark (CC BY-NC 4.0).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import random
import re
import subprocess
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Iterable, List, Optional, Sequence, Tuple

GENESIS_DATE = datetime(2009, 1, 3, tzinfo=timezone.utc)
REPO_ROOT = Path(__file__).resolve().parent.parent
CANDLES_PATH = REPO_ROOT / "src" / "data" / "historicalMultiCycleCandles.ts"
EXOG_PATH = REPO_ROOT / "src" / "data" / "historicalExogenousPit.ts"
DEFAULT_OUTPUT_PATH = REPO_ROOT / "model_card.json"

QUANTILES: Tuple[float, ...] = (0.10, 0.25, 0.50, 0.75, 0.90)
Z_NORM_QUANTILES: Dict[float, float] = {
    0.10: -1.2815515655446004,
    0.25: -0.6744897501960817,
    0.50: 0.0,
    0.75: 0.6744897501960817,
    0.90: 1.2815515655446004,
}


@dataclass(frozen=True)
class CandleRow:
    date: str
    open: float
    high: float
    low: float
    close: float
    volume: float


@dataclass(frozen=True)
class EvalConfig:
    seed: int = 20261221
    retrain_every_days: int = 30
    l2_lambda: float = 2.0
    gd_steps: int = 80
    bootstrap_draws: int = 500
    full_min_train_days: int = 1095
    exog_min_train_days: int = 540
    ewma_lambda: float = 0.94
    max_dd_threshold: float = -0.20
    n_configs_tried: int = 1
    note: str = "Frozen pre-registered Gói 1 baseline config; no hyperparameter search."


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def config_hash(cfg: EvalConfig) -> str:
    blob = json.dumps(cfg.__dict__, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()[:16]


def get_git_short_sha() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "--short", "HEAD"],
            cwd=str(REPO_ROOT),
            stderr=subprocess.DEVNULL,
            text=True,
        ).strip()
        return out or "unknown"
    except Exception:
        return "unknown"


def load_candles(path: Path = CANDLES_PATH) -> List[CandleRow]:
    text = path.read_text(encoding="utf-8")
    # Weekly bars share dates with daily bars and include future closes.
    # Mixing them corrupts both trailing features and forward horizons.
    sections = re.findall(
        r"^export const RAW_HISTORICAL_DAILY:\s*RawCandleTuple\[\]\s*=\s*\[(.*?)^\s*\];",
        text, re.MULTILINE | re.DOTALL,
    )
    if len(sections) != 1:
        raise ValueError("Expected exactly one complete RAW_HISTORICAL_DAILY array")
    # Match array tuples like ['2011-08-18', 10.9, 10.9, 10.9, 10.9, 0]
    pat = re.compile(
        r"\['(\d{4}-\d{2}-\d{2})',\s*([0-9eE.+-]+),\s*([0-9eE.+-]+),\s*([0-9eE.+-]+),\s*([0-9eE.+-]+),\s*([0-9eE.+-]+)\]"
    )
    rows: List[CandleRow] = []
    # Fail even on malformed first/last tuples, where a date-gap check cannot help.
    for line in sections[0].strip().splitlines():
        m = pat.fullmatch(line.strip().removesuffix(","))
        if not m:
            raise ValueError("Malformed daily OHLCV tuple")
        d, o, h, l, c, v = m.groups()
        close = float(c)
        high = float(h)
        low = float(l)
        if not (0 < low <= min(float(o), close) <= max(float(o), close) <= high
                and all(math.isfinite(float(x)) for x in (o, h, l, c, v)) and float(v) >= 0):
            raise ValueError(f"Invalid daily candle at {d}")
        rows.append(CandleRow(d, float(o), high, low, close, float(v)))
    if len(rows) < 2000:
        raise ValueError(f"Expected >=2000 candles from {path}, parsed {len(rows)}")
    dates = [datetime.fromisoformat(row.date) for row in rows]
    for prev, curr in zip(dates, dates[1:]):
        if (curr - prev).days != 1:
            raise ValueError(f"Expected consecutive daily candles: {prev} -> {curr}")
    return rows


def load_exogenous_pit(path: Path = EXOG_PATH) -> Dict[str, Dict[str, Optional[float]]]:
    text = path.read_text(encoding="utf-8")
    marker = "JSON.parse("
    idx = text.find(marker)
    if idx == -1:
        raise ValueError(f"Could not find JSON.parse payload in {path}")
    start = text.find('"', idx + len(marker))
    # Scan for the closing unescaped double quote of the JS string literal
    i = start + 1
    while i < len(text):
        ch = text[i]
        if ch == "\\":
            i += 2
            continue
        if ch == '"':
            break
        i += 1
    js_str_literal = text[start : i + 1]
    raw_json_str = json.loads(js_str_literal)
    arr = json.loads(raw_json_str)
    out: Dict[str, Dict[str, Optional[float]]] = {}
    for item in arr:
        d = item.get("d")
        if not d:
            continue
        out[d] = {
            "dv": item.get("dv"),
            "hy": item.get("hy"),  # Retained solely for provenance note; excluded from model features
            "vx": item.get("vx"),
            "nl": item.get("nl"),
            "sc": item.get("sc"),
            "mv": item.get("mv"),
        }
    if len(out) < 1000:
        raise ValueError(f"Expected >=1000 exogenous PiT rows from {path}, parsed {len(out)}")
    return out


# ---------------------------------------------------------------------------
# Causal Feature Builders (all features at t use strictly <= t)
# ---------------------------------------------------------------------------


def _causal_ewma_daily_vol(closes: Sequence[float], lam: float) -> List[float]:
    n = len(closes)
    vols = [0.04] * n
    var = 0.04 ** 2
    for t in range(1, n):
        ret = math.log(max(closes[t], 1e-9) / max(closes[t - 1], 1e-9))
        var = lam * var + (1.0 - lam) * (ret * ret)
        vols[t] = max(0.005, math.sqrt(var))
    return vols


def _causal_weekly_rsi14(closes: Sequence[float]) -> List[float]:
    """Causal weekly RSI-14 updated on every 7-day block (uses closes <= t)."""
    n = len(closes)
    rsi = [50.0] * n
    period = 14
    weekly: List[float] = []
    avg_gain = 0.0
    avg_loss = 0.0
    last_rsi = 50.0
    for t in range(n):
        if t % 7 == 0:
            weekly.append(closes[t])
            if len(weekly) == period + 1:
                gains = []
                losses = []
                for k in range(1, len(weekly)):
                    diff = weekly[k] - weekly[k - 1]
                    gains.append(max(diff, 0.0))
                    losses.append(max(-diff, 0.0))
                avg_gain = sum(gains) / period
                avg_loss = sum(losses) / period
                rs = avg_gain / avg_loss if avg_loss > 1e-12 else 100.0
                last_rsi = 100.0 - 100.0 / (1.0 + rs)
            elif len(weekly) > period + 1:
                diff = weekly[-1] - weekly[-2]
                g = max(diff, 0.0)
                l = max(-diff, 0.0)
                avg_gain = (avg_gain * (period - 1) + g) / period
                avg_loss = (avg_loss * (period - 1) + l) / period
                rs = avg_gain / avg_loss if avg_loss > 1e-12 else 100.0
                last_rsi = 100.0 - 100.0 / (1.0 + rs)
        rsi[t] = last_rsi
    return rsi


def build_candle_features(rows: Sequence[CandleRow], ewma_lambda: float = 0.94) -> Dict[str, List[Optional[float]]]:
    n = len(rows)
    closes = [r.close for r in rows]
    log_closes = [math.log(max(c, 1e-9)) for c in closes]
    vols = _causal_ewma_daily_vol(closes, ewma_lambda)
    w_rsi = _causal_weekly_rsi14(closes)

    # Prefix sums for O(N) causal moving averages
    ps_close = [0.0] * (n + 1)
    ps_log = [0.0] * (n + 1)
    for t in range(n):
        ps_close[t + 1] = ps_close[t] + closes[t]
        ps_log[t + 1] = ps_log[t] + log_closes[t]

    dist_200w: List[Optional[float]] = [None] * n
    mayer_log: List[Optional[float]] = [None] * n
    ahr999_log: List[Optional[float]] = [None] * n
    rsi_norm: List[Optional[float]] = [None] * n
    fixed_price_score: List[Optional[float]] = [None] * n
    ret_30_lag: List[Optional[float]] = [None] * n

    for t in range(n):
        c = closes[t]
        if t >= 30:
            ret_30_lag[t] = math.log(c / closes[t - 30])
        if t >= 199:
            sma200d = (ps_close[t + 1] - ps_close[t - 199]) / 200.0
            gma200d = math.exp((ps_log[t + 1] - ps_log[t - 199]) / 200.0)
            mayer = c / max(sma200d, 1e-9)
            mayer_log[t] = math.log(max(mayer, 1e-6))

            dt = datetime.strptime(rows[t].date, "%Y-%m-%d").replace(tzinfo=timezone.utc)
            coin_age = max(1.0, (dt - GENESIS_DATE).total_seconds() / 86400.0)
            exp_val = 10.0 ** (5.84 * math.log10(coin_age) - 17.01)
            ahr = (c / max(gma200d, 1e-9)) * (c / max(exp_val, 1e-9))
            ahr999_log[t] = math.log(max(ahr, 1e-6))
            rsi_norm[t] = (w_rsi[t] - 50.0) / 15.0

        if t >= 1399:
            sma200w = (ps_close[t + 1] - ps_close[t - 1399]) / 1400.0
            dist_200w[t] = math.log(max(c / max(sma200w, 1e-9), 1e-6))

            # Causal renormalized 4-pillar fixed formula matching src/quantEngine.ts weights:
            # AHR999 (0.25), 200W MA (0.15), Mayer (0.15), Weekly RSI-14 (0.10) => sum 0.65
            ahr_val = math.exp(ahr999_log[t]) if ahr999_log[t] is not None else 1.0
            mayer_val = math.exp(mayer_log[t]) if mayer_log[t] is not None else 1.0
            ratio_200w = math.exp(dist_200w[t]) if dist_200w[t] is not None else 1.0
            ahr_s = max(0.0, min(100.0, 80.0 + ((0.45 - ahr_val) / 0.15) * 22.0 if ahr_val <= 0.45 else 80.0 - ((ahr_val - 0.45) / 0.75) * 30.0))
            ma_s = max(0.0, min(100.0, 86.0 - ((ratio_200w - 1.0) / 1.2) * 85.0))
            mayer_s = max(0.0, min(100.0, 84.0 - ((mayer_val - 0.65) / 1.4) * 80.0))
            rsi_s = max(0.0, min(100.0, 84.0 - ((w_rsi[t] - 30.0) / 45.0) * 65.0))
            fixed_price_score[t] = (0.25 * ahr_s + 0.15 * ma_s + 0.15 * mayer_s + 0.10 * rsi_s) / 0.65

    return {
        "ewma_vol": [v for v in vols],
        "dist_200w_ma": dist_200w,
        "mayer_multiple": mayer_log,
        "ahr999_log": ahr999_log,
        "weekly_rsi_norm": rsi_norm,
        "fixed_price_score": fixed_price_score,
        "ret_30_lag": ret_30_lag,
    }


def build_exogenous_features(
    rows: Sequence[CandleRow],
    exog_map: Dict[str, Dict[str, Optional[float]]],
    candle_feats: Dict[str, List[Optional[float]]],
) -> Tuple[List[int], Dict[str, List[Optional[float]]]]:
    """Aligned indices in `rows` where exogenous PiT data exists (strictly excluding HY OAS)."""
    idxs: List[int] = []
    feats: Dict[str, List[Optional[float]]] = {
        "mvrv_log": [],
        "dist_200w_ma": [],
        "ahr999_log": [],
        "dvol": [],
        "vix": [],
        "net_liq_28d_roc": [],
        "stablecoin_30d_roc": [],
        "ewma_vol": [],
    }
    last_dv: Optional[float] = None
    last_vx: Optional[float] = None
    last_nl: Optional[float] = None
    last_sc: Optional[float] = None
    last_mv: Optional[float] = None

    for t, r in enumerate(rows):
        ex = exog_map.get(r.date)
        if ex is None:
            continue
        # Strictly causal forward-fill within PiT window (missing values never turned into 0)
        if ex["dv"] is not None:
            last_dv = float(ex["dv"])
        if ex["vx"] is not None:
            last_vx = float(ex["vx"])
        if ex["nl"] is not None:
            last_nl = float(ex["nl"])
        if ex["sc"] is not None:
            last_sc = float(ex["sc"])
        if ex["mv"] is not None and float(ex["mv"]) > 0:
            last_mv = float(ex["mv"])

        idxs.append(t)
        feats["mvrv_log"].append(math.log(last_mv) if last_mv is not None else None)
        feats["dist_200w_ma"].append(candle_feats["dist_200w_ma"][t])
        feats["ahr999_log"].append(candle_feats["ahr999_log"][t])
        feats["dvol"].append(last_dv)
        feats["vix"].append(last_vx)
        feats["net_liq_28d_roc"].append(last_nl)
        feats["stablecoin_30d_roc"].append(last_sc)
        feats["ewma_vol"].append(candle_feats["ewma_vol"][t])

    return idxs, feats


# ---------------------------------------------------------------------------
# Targets (computed strictly from future window [t+1..t+H] for labeling only)
# ---------------------------------------------------------------------------


def compute_forward_targets(rows: Sequence[CandleRow], horizon: int, max_dd_threshold: float = -0.20) -> Dict[str, List[Optional[float]]]:
    n = len(rows)
    ret_h: List[Optional[float]] = [None] * n
    up_h: List[Optional[float]] = [None] * n
    dd_hit: List[Optional[float]] = [None] * n

    for t in range(n - horizon):
        c0 = rows[t].close
        c_end = rows[t + horizon].close
        r = c_end / c0 - 1.0
        ret_h[t] = r
        up_h[t] = 1.0 if r > 0.0 else 0.0
        if horizon == 90:
            min_low = min(rows[k].low for k in range(t + 1, t + horizon + 1))
            dd_hit[t] = 1.0 if (min_low / c0 - 1.0) < max_dd_threshold else 0.0

    return {"ret": ret_h, "up": up_h, "dd_hit": dd_hit}


# ---------------------------------------------------------------------------
# Fast Pure-Python L2 Logistic Regression (with standardization inside fold)
# ---------------------------------------------------------------------------


def _sigmoid(z: float) -> float:
    if z >= 35.0:
        return 1.0
    if z <= -35.0:
        return 0.0
    return 1.0 / (1.0 + math.exp(-z))


def _standardize_fit(X: Sequence[Sequence[float]]) -> Tuple[List[float], List[float]]:
    d = len(X[0])
    m = len(X)
    means = [sum(row[j] for row in X) / m for j in range(d)]
    stds: List[float] = []
    for j in range(d):
        var = sum((row[j] - means[j]) ** 2 for row in X) / max(m, 1)
        stds.append(math.sqrt(var) if var > 1e-12 else 1.0)
    return means, stds


def _standardize_apply(x: Sequence[float], means: Sequence[float], stds: Sequence[float]) -> List[float]:
    return [(x[j] - means[j]) / stds[j] for j in range(len(x))]


def fit_l2_logistic(
    X_raw: Sequence[Sequence[float]],
    y: Sequence[float],
    l2_lambda: float = 2.0,
    steps: int = 80,
    init_wb: Optional[Tuple[List[float], float]] = None,
) -> Tuple[List[float], float, List[float], List[float]]:
    """Standardizes features inside training fold, fits L2-regularized logistic regression via damped Newton/IRLS."""
    m = len(X_raw)
    d = len(X_raw[0])
    means, stds = _standardize_fit(X_raw)
    inv_stds = [1.0 / s for s in stds]
    X = [[(row[j] - means[j]) * inv_stds[j] for j in range(d)] for row in X_raw]

    if init_wb is not None and len(init_wb[0]) == d:
        w = init_wb[0][:]
        b = init_wb[1]
    else:
        w = [0.0] * d
        p_bar = max(1e-4, min(1.0 - 1e-4, sum(y) / max(m, 1)))
        b = math.log(p_bar / (1.0 - p_bar))

    lam_eff = l2_lambda
    dim = d + 1  # weights + intercept (intercept unpenalized)
    max_iters = min(steps, 12)
    exp = math.exp

    for _ in range(max_iters):
        grad = [0.0] * dim
        H = [[0.0] * dim for _ in range(dim)]
        if d == 1:
            w0 = w[0]
            g0 = gd = h00 = h0d = hdd = 0.0
            for xi, yi in zip(X, y):
                x0 = xi[0]
                z = b + w0 * x0
                p = 1.0 if z >= 35.0 else (0.0 if z <= -35.0 else 1.0 / (1.0 + exp(-z)))
                err = p - yi
                wt = p * (1.0 - p)
                if wt < 1e-6:
                    wt = 1e-6
                g0 += err * x0
                gd += err
                wtx0 = wt * x0
                h00 += wtx0 * x0
                h0d += wtx0
                hdd += wt
            grad[0] = g0 + lam_eff * w0
            grad[1] = gd
            H[0][0] = h00 + lam_eff
            H[0][1] = H[1][0] = h0d
            H[1][1] = hdd + 1e-6
        else:
            for xi, yi in zip(X, y):
                z = b
                for j in range(d):
                    z += w[j] * xi[j]
                p = 1.0 if z >= 35.0 else (0.0 if z <= -35.0 else 1.0 / (1.0 + exp(-z)))
                err = p - yi
                wt = p * (1.0 - p)
                if wt < 1e-6:
                    wt = 1e-6
                for j in range(d):
                    xj = xi[j]
                    grad[j] += err * xj
                    wtxj = wt * xj
                    row_H = H[j]
                    for k in range(j, d):
                        row_H[k] += wtxj * xi[k]
                    row_H[d] += wtxj
                grad[d] += err
                H[d][d] += wt

            for j in range(d):
                grad[j] += lam_eff * w[j]
                H[j][j] += lam_eff
                H[d][j] = H[j][d]
                for k in range(j + 1, d):
                    H[k][j] = H[j][k]
            H[d][d] += 1e-6

        delta = _solve_linear(H, grad)
        if delta is None:
            break
        max_step = max(abs(v) for v in delta)
        step_scale = 1.0 if max_step <= 3.0 else 3.0 / max_step
        for j in range(d):
            w[j] -= step_scale * delta[j]
        b -= step_scale * delta[d]
        if max_step < 1e-4:
            break

    return w, b, means, stds


def _solve_linear(A: List[List[float]], b: List[float]) -> Optional[List[float]]:
    n = len(b)
    M = [row[:] + [b[i]] for i, row in enumerate(A)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(M[r][col]))
        if abs(M[pivot][col]) < 1e-12:
            return None
        M[col], M[pivot] = M[pivot], M[col]
        div = M[col][col]
        for j in range(col, n + 1):
            M[col][j] /= div
        for r in range(n):
            if r == col:
                continue
            factor = M[r][col]
            if factor == 0.0:
                continue
            for j in range(col, n + 1):
                M[r][j] -= factor * M[col][j]
    return [M[i][n] for i in range(n)]


def predict_l2_logistic(
    x_raw: Sequence[float],
    model: Tuple[List[float], float, List[float], List[float]],
) -> float:
    w, b, means, stds = model
    x = _standardize_apply(x_raw, means, stds)
    return _sigmoid(b + sum(w[j] * x[j] for j in range(len(w))))


# ---------------------------------------------------------------------------
# Scoring Metrics, Calibration, Block Bootstrap CI & Holm-Bonferroni
# ---------------------------------------------------------------------------


def norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def brier_score(preds: Sequence[float], ys: Sequence[float]) -> float:
    return sum((p - y) ** 2 for p, y in zip(preds, ys)) / max(len(ys), 1)


def log_loss(preds: Sequence[float], ys: Sequence[float]) -> float:
    eps = 1e-6
    total = 0.0
    for p, y in zip(preds, ys):
        pc = max(eps, min(1.0 - eps, p))
        total -= y * math.log(pc) + (1.0 - y) * math.log(1.0 - pc)
    return total / max(len(ys), 1)


def calibration_bins_and_ece(preds: Sequence[float], ys: Sequence[float], n_bins: int = 5) -> Tuple[List[Dict[str, object]], float]:
    n = len(ys)
    if n == 0:
        return [], 0.0
    edges = [i / n_bins for i in range(n_bins + 1)]
    bins: List[Dict[str, object]] = []
    ece = 0.0
    for i in range(n_bins):
        lo, hi = edges[i], edges[i + 1]
        if i < n_bins - 1:
            sel = [(p, y) for p, y in zip(preds, ys) if lo <= p < hi]
        else:
            sel = [(p, y) for p, y in zip(preds, ys) if lo <= p <= hi]
        if not sel:
            bins.append({"bin": f"[{lo:.1f},{hi:.1f}]", "count": 0, "mean_pred": None, "empirical_rate": None})
            continue
        mp = sum(p for p, _ in sel) / len(sel)
        er = sum(y for _, y in sel) / len(sel)
        ece += (len(sel) / n) * abs(mp - er)
        bins.append({
            "bin": f"[{lo:.1f},{hi:.1f}]",
            "count": len(sel),
            "mean_pred": round(mp, 4),
            "empirical_rate": round(er, 4),
        })
    return bins, round(ece, 4)


def pinball_loss(y: float, q_hat: float, tau: float) -> float:
    diff = y - q_hat
    return diff * (tau if diff >= 0.0 else (tau - 1.0))


def empirical_quantile(sorted_vals: Sequence[float], q: float) -> float:
    n = len(sorted_vals)
    if n == 0:
        return 0.0
    pos = q * (n - 1)
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    if lo == hi:
        return sorted_vals[lo]
    frac = pos - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def circular_block_bootstrap_bss_ci(
    preds: Sequence[float],
    ref_preds: Sequence[float],
    ys: Sequence[float],
    block_len: int,
    draws: int = 500,
    seed: int = 20261221,
) -> Dict[str, float]:
    """Circular moving-block bootstrap 95% CI for skill score 1 - BS(model)/BS(ref)."""
    n = len(ys)
    if n == 0:
        return {"point": 0.0, "ci95_low": 0.0, "ci95_high": 0.0, "p_value_le_zero": 1.0}
    bl = max(1, min(block_len, n))
    err_m = [(p - y) ** 2 for p, y in zip(preds, ys)]
    err_r = [(p - y) ** 2 for p, y in zip(ref_preds, ys)]
    bs_r_full = sum(err_r) / n
    point = 1.0 - (sum(err_m) / n) / max(bs_r_full, 1e-12)

    rng = random.Random(seed)
    n_blocks = int(math.ceil(n / bl))
    # Prefix sums over circularly doubled error arrays turn O(n * draws) into O(n_blocks * draws) (~30x faster)
    ps_m = [0.0] * (2 * n + 1)
    ps_r = [0.0] * (2 * n + 1)
    for i in range(2 * n):
        idx = i % n
        ps_m[i + 1] = ps_m[i] + err_m[idx]
        ps_r[i + 1] = ps_r[i] + err_r[idx]

    samples: List[float] = []
    le_zero = 0
    for _ in range(draws):
        sm = 0.0
        sr = 0.0
        rem = n
        for _ in range(n_blocks):
            take = bl if rem >= bl else rem
            start = rng.randrange(0, n)
            end = start + take
            sm += ps_m[end] - ps_m[start]
            sr += ps_r[end] - ps_r[start]
            rem -= take
            if rem <= 0:
                break
        bss_b = 1.0 - sm / max(sr, 1e-12)
        samples.append(bss_b)
        if bss_b <= 0.0:
            le_zero += 1

    samples.sort()
    return {
        "point": round(point, 4),
        "ci95_low": round(empirical_quantile(samples, 0.025), 4),
        "ci95_high": round(empirical_quantile(samples, 0.975), 4),
        "p_value_le_zero": round(le_zero / max(draws, 1), 4),
    }


def holm_bonferroni(p_values: Dict[str, float]) -> Dict[str, float]:
    items = sorted(p_values.items(), key=lambda kv: kv[1])
    m = len(items)
    adjusted: Dict[str, float] = {}
    running_max = 0.0
    for rank, (name, p) in enumerate(items):
        adj = min(1.0, (m - rank) * p)
        running_max = max(running_max, adj)
        adjusted[name] = round(running_max, 4)
    return adjusted


def assert_quantiles_monotonic(q_map: Dict[float, float]) -> bool:
    vals = [q_map[q] for q in QUANTILES]
    return all(vals[i] < vals[i + 1] for i in range(len(vals) - 1))


# ---------------------------------------------------------------------------
# Walk-Forward Binary Runner (strict purge >= horizon, embargo >= horizon)
# ---------------------------------------------------------------------------


def make_purged_splits(
    indices: Sequence[int],
    min_train_samples: int,
    horizon: int,
    purge_days: int,
    embargo_days: int,
    retrain_every_days: int,
) -> List[Tuple[List[int], List[int]]]:
    """
    Produces strictly causal (train_indices, test_indices) pairs using calendar day index.

    For test window starting at t_start, every training index i satisfies:
      i <= t_start - purge_days - embargo_days
    so when purge_days >= horizon, no training outcome window [i, i + horizon] overlaps t_start,
    and there is an additional embargo_days gap before t_start.
    """
    if min(horizon, min_train_samples, retrain_every_days) <= 0:
        raise ValueError("Expected positive horizon, training size and retraining interval")
    if purge_days < horizon or embargo_days < horizon:
        raise ValueError("Purge and embargo must each cover the forecast horizon")
    if any(i >= j for i, j in zip(indices, indices[1:])):
        raise ValueError("Indices must be strictly increasing")
    if len(indices) < min_train_samples + 1:
        return []
    first_t = indices[min_train_samples]
    last_t = indices[-1]
    splits: List[Tuple[List[int], List[int]]] = []
    block_start = first_t
    while block_start <= last_t:
        block_end = block_start + retrain_every_days
        cutoff = block_start - purge_days - embargo_days
        train_idx = [i for i in indices if i <= cutoff]
        test_idx = [i for i in indices if block_start <= i < block_end]
        if len(train_idx) >= min_train_samples and test_idx:
            splits.append((train_idx, test_idx))
        block_start = block_end
    return splits


def evaluate_binary_walkforward(
    valid_indices: Sequence[int],
    feature_getter: Callable[[int], List[float]],
    y_all: Sequence[Optional[float]],
    horizon: int,
    min_train_samples: int,
    purge_days: int,
    embargo_days: int,
    retrain_every_days: int,
    l2_lambda: float,
    gd_steps: int,
    mode: str = "logistic",
    ewma_vols: Optional[Sequence[float]] = None,
    max_dd_threshold: float = -0.20,
    is_drawdown_target: bool = False,
) -> Tuple[List[int], List[float], List[float]]:
    splits = make_purged_splits(
        valid_indices, min_train_samples, horizon, purge_days, embargo_days, retrain_every_days
    )
    eval_t: List[int] = []
    preds: List[float] = []
    ys: List[float] = []

    prev_wb: Optional[Tuple[List[float], float]] = None
    for train_idx, test_idx in splits:
        y_train = [float(y_all[i]) for i in train_idx]  # type: ignore[arg-type]
        if mode == "climatology":
            p_const = sum(y_train) / len(y_train)
            for t in test_idx:
                eval_t.append(t)
                preds.append(p_const)
                ys.append(float(y_all[t]))  # type: ignore[arg-type]
        elif mode == "random_walk":
            assert ewma_vols is not None
            for t in test_idx:
                eval_t.append(t)
                if is_drawdown_target:
                    sigma_h = max(1e-4, ewma_vols[t] * math.sqrt(horizon))
                    barrier = math.log(1.0 / (1.0 + max_dd_threshold))
                    p = min(0.999, max(0.001, 2.0 * norm_cdf(-barrier / sigma_h)))
                else:
                    p = 0.5
                preds.append(p)
                ys.append(float(y_all[t]))  # type: ignore[arg-type]
        else:
            X_train = [feature_getter(i) for i in train_idx]
            model = fit_l2_logistic(X_train, y_train, l2_lambda=l2_lambda, steps=gd_steps, init_wb=prev_wb)
            prev_wb = (model[0], model[1])
            for t in test_idx:
                eval_t.append(t)
                preds.append(predict_l2_logistic(feature_getter(t), model))
                ys.append(float(y_all[t]))  # type: ignore[arg-type]

    return eval_t, preds, ys


def summarize_binary_model(
    preds: Sequence[float],
    clim_preds: Sequence[float],
    ys: Sequence[float],
    horizon: int,
    block_draws: int,
    seed: int,
    mvrv_preds: Optional[Sequence[float]] = None,
) -> Dict[str, object]:
    bs = brier_score(preds, ys)
    bs_clim = brier_score(clim_preds, ys)
    ll = log_loss(preds, ys)
    bins, ece = calibration_bins_and_ece(preds, ys, n_bins=5)
    n_eval = len(ys)
    n_eff = max(1, n_eval // horizon)
    ci_clim = circular_block_bootstrap_bss_ci(
        preds, clim_preds, ys, block_len=horizon, draws=block_draws, seed=seed
    )
    out: Dict[str, object] = {
        "n_eval_days": n_eval,
        "n_eff_non_overlapping": n_eff,
        "base_rate": round(sum(ys) / max(n_eval, 1), 4),
        "brier": round(bs, 4),
        "brier_climatology": round(bs_clim, 4),
        "bss_vs_climatology": ci_clim["point"],
        "bss_ci95_low": ci_clim["ci95_low"],
        "bss_ci95_high": ci_clim["ci95_high"],
        "p_value_vs_climatology": ci_clim["p_value_le_zero"],
        "log_loss": round(ll, 4),
        "ece": ece,
        "calibration_bins": bins,
    }
    if mvrv_preds is not None:
        ci_mv = circular_block_bootstrap_bss_ci(
            preds, mvrv_preds, ys, block_len=horizon, draws=block_draws, seed=seed + 17
        )
        out["bss_vs_mvrv"] = ci_mv["point"]
        out["bss_vs_mvrv_ci95_low"] = ci_mv["ci95_low"]
        out["bss_vs_mvrv_ci95_high"] = ci_mv["ci95_high"]
        out["p_value_vs_mvrv"] = ci_mv["p_value_le_zero"]
    return out


# ---------------------------------------------------------------------------
# Walk-Forward Quantile Cone Runner (R30, R90, R180)
# ---------------------------------------------------------------------------


def evaluate_quantile_walkforward(
    rows: Sequence[CandleRow],
    ewma_vols: Sequence[float],
    horizon: int,
    cfg: EvalConfig,
) -> Dict[str, object]:
    targets = compute_forward_targets(rows, horizon, cfg.max_dd_threshold)
    rets = targets["ret"]
    valid_idx = [t for t in range(1399, len(rows) - horizon) if rets[t] is not None]
    splits = make_purged_splits(
        valid_idx,
        min_train_samples=cfg.full_min_train_days,
        horizon=horizon,
        purge_days=horizon,
        embargo_days=horizon,
        retrain_every_days=cfg.retrain_every_days,
    )

    models = ("empirical_unconditional", "rw_ewma_vol", "fhs_vol_scaled")
    pinballs: Dict[str, List[float]] = {m: [] for m in models}
    covered_80: Dict[str, List[float]] = {m: [] for m in models}
    monotonic_ok: Dict[str, bool] = {m: True for m in models}
    n_eval = 0

    for train_idx, test_idx in splits:
        train_rets = sorted(float(rets[i]) for i in train_idx)  # type: ignore[arg-type]
        train_std_res = sorted(
            math.log(1.0 + float(rets[i])) / max(1e-4, ewma_vols[i] * math.sqrt(horizon))  # type: ignore[arg-type]
            for i in train_idx
        )
        emp_qs = {q: empirical_quantile(train_rets, q) for q in QUANTILES}
        std_qs = {q: empirical_quantile(train_std_res, q) for q in QUANTILES}

        for t in test_idx:
            y = float(rets[t])  # type: ignore[arg-type]
            sig_h = max(1e-4, ewma_vols[t] * math.sqrt(horizon))
            rw_qs = {q: math.exp(Z_NORM_QUANTILES[q] * sig_h) - 1.0 for q in QUANTILES}
            fhs_qs = {q: math.exp(std_qs[q] * sig_h) - 1.0 for q in QUANTILES}
            q_sets = {
                "empirical_unconditional": emp_qs,
                "rw_ewma_vol": rw_qs,
                "fhs_vol_scaled": fhs_qs,
            }
            for m, q_map in q_sets.items():
                if not assert_quantiles_monotonic(q_map):
                    monotonic_ok[m] = False
                pl = sum(pinball_loss(y, q_map[q], q) for q in QUANTILES) / len(QUANTILES)
                pinballs[m].append(pl)
                covered_80[m].append(1.0 if q_map[0.10] <= y <= q_map[0.90] else 0.0)
            n_eval += 1

    out_models: Dict[str, object] = {}
    for m in models:
        mean_pb = sum(pinballs[m]) / max(len(pinballs[m]), 1)
        cov = sum(covered_80[m]) / max(len(covered_80[m]), 1)
        out_models[m] = {
            "mean_pinball_loss": round(mean_pb, 5),
            "crps_proxy_2x_pinball": round(2.0 * mean_pb, 5),
            "coverage_80pct": round(cov, 4),
            "coverage_gap_from_80pct_pp": round((cov - 0.80) * 100.0, 2),
            "strictly_monotonic": monotonic_ok[m],
        }

    return {
        "horizon_days": horizon,
        "n_eval_days": n_eval,
        "n_eff_non_overlapping": max(1, n_eval // horizon),
        "models": out_models,
    }


# ---------------------------------------------------------------------------
# Full Pipeline
# ---------------------------------------------------------------------------


def _run_track(
    name: str,
    valid_indices: Sequence[int],
    y_all: Sequence[Optional[float]],
    horizon: int,
    min_train: int,
    ewma_vols: Sequence[float],
    feature_specs: Dict[str, Callable[[int], List[float]]],
    cfg: EvalConfig,
    is_drawdown_target: bool = False,
    reference_model: Optional[str] = None,
) -> Dict[str, object]:
    eval_t, clim_p, ys = evaluate_binary_walkforward(
        valid_indices,
        lambda _: [],
        y_all,
        horizon=horizon,
        min_train_samples=min_train,
        purge_days=horizon,
        embargo_days=horizon,
        retrain_every_days=cfg.retrain_every_days,
        l2_lambda=cfg.l2_lambda,
        gd_steps=cfg.gd_steps,
        mode="climatology",
    )
    _, rw_p, _ = evaluate_binary_walkforward(
        valid_indices,
        lambda _: [],
        y_all,
        horizon=horizon,
        min_train_samples=min_train,
        purge_days=horizon,
        embargo_days=horizon,
        retrain_every_days=cfg.retrain_every_days,
        l2_lambda=cfg.l2_lambda,
        gd_steps=cfg.gd_steps,
        mode="random_walk",
        ewma_vols=ewma_vols,
        max_dd_threshold=cfg.max_dd_threshold,
        is_drawdown_target=is_drawdown_target,
    )

    preds_map: Dict[str, List[float]] = {
        "climatology": clim_p,
        "random_walk_ewma_vol": rw_p,
    }
    for m_name, fn in feature_specs.items():
        _, p, _ = evaluate_binary_walkforward(
            valid_indices,
            fn,
            y_all,
            horizon=horizon,
            min_train_samples=min_train,
            purge_days=horizon,
            embargo_days=horizon,
            retrain_every_days=cfg.retrain_every_days,
            l2_lambda=cfg.l2_lambda,
            gd_steps=cfg.gd_steps,
            mode="logistic",
        )
        preds_map[m_name] = p

    ref_p = preds_map[reference_model] if reference_model and reference_model in preds_map else None
    results: Dict[str, object] = {}
    p_vals_clim: Dict[str, float] = {}
    for m_idx, (m_name, p_list) in enumerate(preds_map.items()):
        summary = summarize_binary_model(
            p_list,
            clim_p,
            ys,
            horizon=horizon,
            block_draws=cfg.bootstrap_draws,
            seed=cfg.seed + m_idx * 97 + horizon,
            mvrv_preds=(ref_p if ref_p is not None and m_name != reference_model else None),
        )
        results[m_name] = summary
        if m_name != "climatology":
            p_vals_clim[m_name] = float(summary["p_value_vs_climatology"])  # type: ignore[arg-type]

    holm = holm_bonferroni(p_vals_clim)
    for m_name, adj_p in holm.items():
        results[m_name]["holm_p_value_vs_climatology"] = adj_p  # type: ignore[index]

    return {
        "target": name,
        "horizon_days": horizon,
        "purge_days": horizon,
        "embargo_days": horizon,
        "n_eval_days": len(ys),
        "n_eff_non_overlapping": max(1, len(ys) // horizon),
        "models": results,
    }


def run_leakage_checks(
    valid_indices: Sequence[int],
    feature_getter: Callable[[int], List[float]],
    lagged_getter: Callable[[int], List[float]],
    y_all: Sequence[Optional[float]],
    horizon: int,
    min_train: int,
    cfg: EvalConfig,
) -> Dict[str, object]:
    # 1) Label permutation test (row-shuffled labels inside a deterministic RNG)
    rng = random.Random(cfg.seed + 777)
    y_vals = [y_all[i] for i in valid_indices]
    shuffled = y_vals[:]
    rng.shuffle(shuffled)
    y_perm: List[Optional[float]] = [None] * (max(valid_indices) + 1)
    for idx, val in zip(valid_indices, shuffled):
        y_perm[idx] = val

    _, clim_perm, ys_perm = evaluate_binary_walkforward(
        valid_indices, lambda _: [], y_perm, horizon, min_train, horizon, horizon, cfg.retrain_every_days, cfg.l2_lambda, cfg.gd_steps, mode="climatology"
    )
    _, mod_perm, _ = evaluate_binary_walkforward(
        valid_indices, feature_getter, y_perm, horizon, min_train, horizon, horizon, cfg.retrain_every_days, cfg.l2_lambda, cfg.gd_steps, mode="logistic"
    )
    bss_perm = 1.0 - brier_score(mod_perm, ys_perm) / max(brier_score(clim_perm, ys_perm), 1e-12)

    # 2) 1-step lagged feature check (shift features t -> t-1)
    _, clim_lag, ys_lag = evaluate_binary_walkforward(
        valid_indices, lambda _: [], y_all, horizon, min_train, horizon, horizon, cfg.retrain_every_days, cfg.l2_lambda, cfg.gd_steps, mode="climatology"
    )
    _, mod_orig, _ = evaluate_binary_walkforward(
        valid_indices, feature_getter, y_all, horizon, min_train, horizon, horizon, cfg.retrain_every_days, cfg.l2_lambda, cfg.gd_steps, mode="logistic"
    )
    _, mod_lag, _ = evaluate_binary_walkforward(
        valid_indices, lagged_getter, y_all, horizon, min_train, horizon, horizon, cfg.retrain_every_days, cfg.l2_lambda, cfg.gd_steps, mode="logistic"
    )
    bs_clim = max(brier_score(clim_lag, ys_lag), 1e-12)
    bss_orig = 1.0 - brier_score(mod_orig, ys_lag) / bs_clim
    bss_lag = 1.0 - brier_score(mod_lag, ys_lag) / bs_clim
    lag_jump = bss_lag - bss_orig

    return {
        "permutation_test": {
            "target": f"P(R{horizon} > 0) shuffled",
            "bss_shuffled": round(bss_perm, 4),
            "pass_threshold_abs_lt": 0.05,
            "passed": abs(bss_perm) < 0.05,
        },
        "lag_1_step_check": {
            "bss_t": round(bss_orig, 4),
            "bss_t_minus_1": round(bss_lag, 4),
            "delta_lag_minus_t": round(lag_jump, 4),
            "no_suspicious_jump_lt_0_05": lag_jump < 0.05,
            "passed": lag_jump < 0.05,
        },
    }


def generate_model_card(cfg: EvalConfig = EvalConfig()) -> Dict[str, object]:
    rows = load_candles()
    exog_map = load_exogenous_pit()
    c_feats = build_candle_features(rows, ewma_lambda=cfg.ewma_lambda)
    ewma_vols = c_feats["ewma_vol"]

    # Track A: Full cycle history (2015-06-18 .. 2026-11-08 after 200W MA warmup)
    t30 = compute_forward_targets(rows, 30, cfg.max_dd_threshold)
    t90 = compute_forward_targets(rows, 90, cfg.max_dd_threshold)

    def _valid_candle_idx(horizon: int, y_arr: Sequence[Optional[float]]) -> List[int]:
        return [
            t
            for t in range(1400, len(rows) - horizon)
            if y_arr[t] is not None
            and c_feats["dist_200w_ma"][t] is not None
            and c_feats["mayer_multiple"][t] is not None
            and c_feats["ahr999_log"][t] is not None
            and c_feats["weekly_rsi_norm"][t] is not None
            and c_feats["fixed_price_score"][t] is not None
        ]

    candle_specs: Dict[str, Callable[[int], List[float]]] = {
        "dist_200w_ma": lambda i: [float(c_feats["dist_200w_ma"][i])],  # type: ignore[arg-type]
        "mayer_multiple": lambda i: [float(c_feats["mayer_multiple"][i])],  # type: ignore[arg-type]
        "composite_price_fixed_score": lambda i: [float(c_feats["fixed_price_score"][i])],  # type: ignore[arg-type]
        "composite_price_4pillar": lambda i: [
            float(c_feats["ahr999_log"][i]),  # type: ignore[arg-type]
            float(c_feats["dist_200w_ma"][i]),  # type: ignore[arg-type]
            float(c_feats["mayer_multiple"][i]),  # type: ignore[arg-type]
            float(c_feats["weekly_rsi_norm"][i]),  # type: ignore[arg-type]
        ],
    }

    idx_30 = _valid_candle_idx(30, t30["up"])
    idx_90 = _valid_candle_idx(90, t90["up"])

    track_a_r30 = _run_track(
        "P(R30 > 0)", idx_30, t30["up"], 30, cfg.full_min_train_days, ewma_vols, candle_specs, cfg, reference_model="dist_200w_ma"
    )
    track_a_r90 = _run_track(
        "P(R90 > 0)", idx_90, t90["up"], 90, cfg.full_min_train_days, ewma_vols, candle_specs, cfg, reference_model="dist_200w_ma"
    )
    track_a_dd90 = _run_track(
        "P(MaxDD90 < -20%)",
        idx_90,
        t90["dd_hit"],
        90,
        cfg.full_min_train_days,
        ewma_vols,
        candle_specs,
        cfg,
        is_drawdown_target=True,
        reference_model="dist_200w_ma",
    )

    quantiles = {
        "R30": evaluate_quantile_walkforward(rows, ewma_vols, 30, cfg),
        "R90": evaluate_quantile_walkforward(rows, ewma_vols, 90, cfg),
        "R180": evaluate_quantile_walkforward(rows, ewma_vols, 180, cfg),
    }

    # Track B: 2021-2026 PiT exogenous window (mvrv, dist_200w, ahr999, dvol, vix, net_liq, stablecoin)
    exog_row_idxs, ex_feats = build_exogenous_features(rows, exog_map, c_feats)
    ex_pos_by_row = {r_i: pos for pos, r_i in enumerate(exog_row_idxs)}

    def _exog_ready(r_i: int) -> bool:
        pos = ex_pos_by_row.get(r_i)
        if pos is None:
            return False
        return all(
            ex_feats[k][pos] is not None
            for k in ("mvrv_log", "dist_200w_ma", "ahr999_log", "dvol", "vix", "net_liq_28d_roc", "stablecoin_30d_roc")
        )

    def _exog_vec(keys: Sequence[str]) -> Callable[[int], List[float]]:
        def _fn(r_i: int) -> List[float]:
            pos = ex_pos_by_row[r_i]
            return [float(ex_feats[k][pos]) for k in keys]  # type: ignore[arg-type]
        return _fn

    full_exog_keys = [
        "mvrv_log",
        "dist_200w_ma",
        "ahr999_log",
        "dvol",
        "vix",
        "net_liq_28d_roc",
        "stablecoin_30d_roc",
    ]
    exog_specs: Dict[str, Callable[[int], List[float]]] = {
        "mvrv_alone": _exog_vec(["mvrv_log"]),
        "dist_200w_ma_alone": _exog_vec(["dist_200w_ma"]),
        "composite_pit_exog_7f": _exog_vec(full_exog_keys),
    }
    # Leave-one-pillar-out ablation against full 7-feature composite
    for drop_key in full_exog_keys:
        kept = [k for k in full_exog_keys if k != drop_key]
        exog_specs[f"ablation_drop_{drop_key}"] = _exog_vec(kept)

    idx_ex_30 = [r_i for r_i in exog_row_idxs if r_i < len(rows) - 30 and t30["up"][r_i] is not None and _exog_ready(r_i)]
    idx_ex_90 = [r_i for r_i in exog_row_idxs if r_i < len(rows) - 90 and t90["up"][r_i] is not None and _exog_ready(r_i)]

    track_b_r30 = _run_track(
        "P(R30 > 0) [Exog PiT 2021-2026]",
        idx_ex_30,
        t30["up"],
        30,
        cfg.exog_min_train_days,
        ewma_vols,
        exog_specs,
        cfg,
        reference_model="mvrv_alone",
    )
    track_b_r90 = _run_track(
        "P(R90 > 0) [Exog PiT 2021-2026]",
        idx_ex_90,
        t90["up"],
        90,
        cfg.exog_min_train_days,
        ewma_vols,
        exog_specs,
        cfg,
        reference_model="mvrv_alone",
    )

    # Leakage checks on Track A (P(R90 > 0), composite_price_4pillar)
    leakage = run_leakage_checks(
        idx_90,
        candle_specs["composite_price_4pillar"],
        lambda i: candle_specs["composite_price_4pillar"](max(1400, i - 1)),
        t90["up"],
        horizon=90,
        min_train=cfg.full_min_train_days,
        cfg=cfg,
    )

    # Honest language verdict (Plan Section 6 & 10)
    comp_a_r90 = track_a_r90["models"]["composite_price_4pillar"]  # type: ignore[index]
    comp_b_r90 = track_b_r90["models"]["composite_pit_exog_7f"]  # type: ignore[index]
    beats_clim_a = float(comp_a_r90["bss_ci95_low"]) > 0.0  # type: ignore[index]
    beats_mvrv_b = float(comp_b_r90["bss_vs_mvrv_ci95_low"]) > 0.0  # type: ignore[index]

    verdict = (
        "CANDIDATE_PROBABILISTIC_EDGE"
        if (beats_clim_a and beats_mvrv_b and leakage["permutation_test"]["passed"])  # type: ignore[index]
        else "VALUATION_AND_CONTEXT_ONLY"
    )

    return {
        "schema_version": "goi-1.model-card.v1",
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "code_commit_sha": get_git_short_sha(),
        "evaluator_sha256": sha256_file(Path(__file__)),
        "config_hash": config_hash(cfg),
        "config": cfg.__dict__,
        "datasets": {
            "candles": {
                "path": "src/data/historicalMultiCycleCandles.ts",
                "series": "RAW_HISTORICAL_DAILY",
                "sha256": sha256_file(CANDLES_PATH),
                "rows": len(rows),
                "start": rows[0].date,
                "end": rows[-1].date,
            },
            "exogenous_pit": {
                "path": "src/data/historicalExogenousPit.ts",
                "sha256": sha256_file(EXOG_PATH),
                "rows": len(exog_map),
                "start": min(exog_map.keys()),
                "end": max(exog_map.keys()),
                "excluded_for_license_compliance": ["hy (FRED ICE BofA HY OAS — internal only)"],
                "internal_research_benchmark_only": ["mv (CoinMetrics Community v4 — CC BY-NC 4.0)"],
            },
        },
        "evaluation_protocol": {
            "cv_scheme": "Expanding-window walk-forward, monthly retrain, strict purge >= horizon + embargo >= horizon",
            "bootstrap": "Circular moving-block bootstrap (block_len = horizon, B = 500)",
            "multiple_testing": "Holm-Bonferroni step-down adjustment across models per track",
            "anti_overfitting": "n_configs_tried = 1 (frozen pre-registered config; no search performed)",
            "targets": ["P(R30 > 0)", "P(R90 > 0)", "P(MaxDD90 < -20%)", "Quantiles R30/R90/R180"],
        },
        "honest_verdict": {
            "ui_language_tier": verdict,
            "composite_4p_beats_climatology_r90_ci95": beats_clim_a,
            "composite_7f_beats_mvrv_alone_r90_ci95": beats_mvrv_b,
            "rationale": (
                "If 95% block-bootstrap CI for BSS crosses 0 or composite fails to beat MVRV alone with CI > 0, "
                "public UI must frame outputs as valuation/context rather than calibrated predictive edge."
            ),
        },
        "track_a_full_cycle_price_only": {
            "r30_up": track_a_r30,
            "r90_up": track_a_r90,
            "max_dd90_lt_neg20pct": track_a_dd90,
        },
        "track_b_exogenous_pit_ablation_2021_2026": {
            "r30_up": track_b_r30,
            "r90_up": track_b_r90,
        },
        "quantile_cones_full_cycle": quantiles,
        "leakage_checks": leakage,
        "limitations": [
            "Bitcoin has only ~4 full halving cycles, so effective non-overlapping sample size n_eff is small.",
            "Structural regime break after US Spot BTC ETF launch (2024) limits stationarity of 2011-2023 statistics.",
            "Full-cycle Track A omits CoinMetrics MVRV prior to 2021, so 6-pillar vs MVRV ablation runs strictly on Track B (2021-2026 PiT).",
            "Quantile evaluation tests Empirical Unconditional, Random Walk EWMA, and FHS-vol-scaled; OU cone comparison vs FHS and ACI are scheduled for Goi 2.",
            "FRED ICE BofA HY OAS is excluded from model features per public-display license matrix; CoinMetrics MVRV is used strictly as an offline research benchmark.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Goi 1 walk-forward evaluation and write model_card.json")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUTPUT_PATH)
    parser.add_argument("--bootstrap", type=int, default=500)
    args = parser.parse_args()

    cfg = EvalConfig(bootstrap_draws=args.bootstrap)
    card = generate_model_card(cfg)
    args.out.write_text(json.dumps(card, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    a90 = card["track_a_full_cycle_price_only"]["r90_up"]["models"]  # type: ignore[index]
    b90 = card["track_b_exogenous_pit_ablation_2021_2026"]["r90_up"]["models"]  # type: ignore[index]
    lk = card["leakage_checks"]  # type: ignore[index]
    print(f"Wrote {args.out}")
    print(f"Verdict: {card['honest_verdict']['ui_language_tier']}")  # type: ignore[index]
    print(
        f"Track A P(R90>0) [n_eff={card['track_a_full_cycle_price_only']['r90_up']['n_eff_non_overlapping']}]: "  # type: ignore[index]
        f"4P BSS={a90['composite_price_4pillar']['bss_vs_climatology']} "
        f"[{a90['composite_price_4pillar']['bss_ci95_low']}, {a90['composite_price_4pillar']['bss_ci95_high']}] | "
        f"200WMA BSS={a90['dist_200w_ma']['bss_vs_climatology']}"
    )
    print(
        f"Track B P(R90>0) [n_eff={card['track_b_exogenous_pit_ablation_2021_2026']['r90_up']['n_eff_non_overlapping']}]: "  # type: ignore[index]
        f"MVRV BSS={b90['mvrv_alone']['bss_vs_climatology']} | "
        f"7F BSS={b90['composite_pit_exog_7f']['bss_vs_climatology']} | "
        f"7F vs MVRV={b90['composite_pit_exog_7f']['bss_vs_mvrv']} "
        f"[{b90['composite_pit_exog_7f']['bss_vs_mvrv_ci95_low']}, {b90['composite_pit_exog_7f']['bss_vs_mvrv_ci95_high']}]"
    )
    print(
        f"Leakage checks: perm_BSS={lk['permutation_test']['bss_shuffled']} (pass={lk['permutation_test']['passed']}), "
        f"lag1_jump={lk['lag_1_step_check']['delta_lag_minus_t']} (pass={lk['lag_1_step_check']['passed']})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

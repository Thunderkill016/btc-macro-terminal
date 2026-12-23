"""python -m eval.phase2 [panel.json] -- local, no D1 access.

Optional frozen strategy panel (one currency, common 30-day excess returns):
{source, trials:[id,...], selected, registered_at, complete:true, rows:[
 {issued, feature_known_at, trained_through, settled, recorded_at,
  published_at, weights:{id:x}, costs:{id:x}, asset_return, benchmark_return}]}
All timestamps UTC ISO; trained_through = latest label availability at fit.
Costs are fractions of starting capital, declared before the trade. All trials
including failures must be present. This is an input contract, not attestation.

References: Bailey & Lopez de Prado (2014), Deflated Sharpe Ratio;
Bailey et al. (2017), Probability of Backtest Overfitting;
Angelopoulos & Bates (2021), arXiv:2107.07511.
"""
import json
import math
import statistics as st
import sys
from datetime import datetime, timedelta, timezone
from itertools import combinations
from pathlib import Path

from eval.walkforward import load_candles, _causal_ewma_daily_vol

ROOT = Path(__file__).resolve().parents[1]
H = 30
EMBARGO = timedelta(days=H)
# Operating minima, not claims of statistical power.
MIN_CAL, MIN_DSR, BLOCKS, BLOCK_SIZE = 24, 36, 8, 6


def utc(value):
    t = datetime.fromisoformat(value)
    if t.utcoffset() != timedelta(0):
        raise ValueError("UTC timestamp required")
    return t


def finite(x):
    return type(x) in (int, float) and math.isfinite(x)


def panel_returns(panel, now):
    """Expanding time order; purge overlapping targets and embargo late labels."""
    ids = panel["trials"]
    if (panel.get("complete") is not True or not panel.get("source") or
            len(set(ids)) != len(ids) or panel["selected"] not in ids):
        raise ValueError("Incomplete experiment register")
    registered = utc(panel["registered_at"])
    seen, matrix, dates = set(), [], []
    next_origin = registered
    for r in sorted(panel["rows"], key=lambda x: utc(x["issued"])):
        t = utc(r["issued"])
        if t in seen:
            raise ValueError("Duplicate origin")
        seen.add(t)
        due = t + timedelta(days=H)
        if (t < next_origin or not registered <= utc(r["published_at"]) <= t or
                utc(r["feature_known_at"]) > utc(r["published_at"]) or
                utc(r["trained_through"]) + EMBARGO >= utc(r["published_at"]) or
                utc(r["settled"]) != due or not due <= utc(r["recorded_at"]) <= now):
            continue
        weights, costs = r["weights"], r["costs"]
        if (set(weights) != set(ids) or set(costs) != set(ids) or
                not all(finite(v) for v in [*weights.values(), *costs.values(),
                                            r["asset_return"], r["benchmark_return"]]) or
                any(c < 0 for c in costs.values())):
            continue
        matrix.append([weights[k]*r["asset_return"] - costs[k] - r["benchmark_return"] for k in ids])
        dates.append(t.date().isoformat())
        next_origin = due
    return matrix, dates


def sharpe(xs):
    sd = st.stdev(xs)
    return st.fmean(xs)/sd if sd else None


def dsr(matrix, selected):
    """Unannualised SR, raw kurtosis. Assume independent trials; correlation matters."""
    if len(matrix) < MIN_DSR or len(matrix[0]) < 2:
        return None
    columns = list(zip(*matrix))
    srs = [sharpe(x) for x in columns]
    if None in srs or not st.stdev(srs):
        return None
    normal, gamma, trials = st.NormalDist(), 0.5772156649015329, len(srs)
    threshold = st.stdev(srs) * ((1-gamma)*normal.inv_cdf(1-1/trials) +
                                gamma*normal.inv_cdf(1-1/(trials*math.e)))
    x, sr = columns[selected], srs[selected]
    mu, sd = st.fmean(x), st.pstdev(x)
    z = [(v-mu)/sd for v in x]
    variance = 1 - st.fmean(v**3 for v in z)*sr + (st.fmean(v**4 for v in z)-1)*sr**2/4
    return normal.cdf((sr-threshold)*math.sqrt((len(x)-1)/variance)) if variance > 0 else None


def pbo(matrix):
    """CSCV diagnostic on frozen walk-forward OOS returns only, never for fitting.
    Use equal contiguous blocks. Reject degenerate splits instead of cherry-picking.
    """
    size = len(matrix)//BLOCKS
    if size < BLOCK_SIZE or len(matrix[0]) < 2:
        return None
    blocks = [matrix[i*size:(i+1)*size] for i in range(BLOCKS)]
    losses = []
    for group in combinations(range(BLOCKS), BLOCKS//2):
        def ratios(inside):
            rows = [r for i, block in enumerate(blocks) if (i in group) == inside for r in block]
            return [sharpe(x) for x in zip(*rows)]
        train, test = ratios(True), ratios(False)
        if None in train or None in test or train.count(max(train)) != 1:
            return None
        chosen = test[train.index(max(train))]
        if len(set(test)) == 1:
            return None
        rank = 1 + sum(v < chosen for v in test) + (test.count(chosen)-1)/2
        losses.append(rank/(len(test)+1) <= .5)
    return st.fmean(losses)


def conformal(rows):
    """Historical driftless RW/EWMA benchmark only. No mixing venues or live claims."""
    closes = [r.close for r in rows]
    vol = _causal_ewma_daily_vol(closes, lam=.94)
    scores, folds = [], []
    for i in range(H, len(rows)-H, H):
        sigma = vol[i]*math.sqrt(H)
        if not math.isfinite(sigma) or sigma <= 0:
            continue
        # Each test origin is a new fold. Remove unexpired labels plus a full embargo.
        past = sorted(score for settled, score in scores if settled + H < i)
        if len(past) >= MIN_CAL:
            radius = past[math.ceil(.8*(len(past)+1))-1]*sigma
            lo, hi = math.expm1(-radius), math.expm1(radius)
            y = closes[i+H]/closes[i]-1
            folds.append(dict(origin=rows[i].date, target=rows[i+H].date, calibration=len(past),
                              low=lo, high=hi, hit=lo <= y <= hi))
        scores.append((i+H, abs(math.log(closes[i+H]/closes[i]))/sigma))
    return folds


def report(panel=None):
    now = datetime.now(timezone.utc)
    matrix, dates = panel_returns(panel, now) if panel else ([], [])
    selected = panel["trials"].index(panel["selected"]) if panel else 0
    rows = [r for r in load_candles() if '2018-01-01' <= r.date < now.date().isoformat()]
    folds = conformal(rows)
    return dict(horizonDays=H, embargoDays=H, trials=len(panel["trials"]) if panel else 0,
                source=panel["source"] if panel else None, selected=panel["selected"] if panel else None,
                first=dates[0] if dates else None, last=dates[-1] if dates else None,
                dsr=dict(n=len(matrix), minimum=MIN_DSR, value=dsr(matrix, selected)),
                pbo=dict(n=len(matrix), used=len(matrix)//BLOCKS*BLOCKS, minimum=BLOCK_SIZE*BLOCKS, value=pbo(matrix)),
                conformal=dict(n=len(folds), minimumCalibration=MIN_CAL, target=.8,
                               source="historicalMultiCycleCandles.ts · Binance 1D",
                               first=folds[0]["origin"] if folds else None,
                               hits=sum(x["hit"] for x in folds),
                               last=folds[-1] if folds else None))


if __name__ == "__main__":
    panel_data = json.loads(Path(sys.argv[1]).read_text(encoding="utf8")) if len(sys.argv) > 1 else None
    out = ROOT / "src/domain/quant/phase2Results.json"
    out.write_text(json.dumps(report(panel_data), ensure_ascii=False, indent=2, allow_nan=False)+"\n", encoding="utf8")

/**
 * Carver v2 Quantitative Engine (zero-dependency pure ES module).
 * Implements:
 *  - Robust Z-Score (Median / MAD, strictly causal) & Gram-Schmidt orthogonalization
 *  - Slow Carver EWMAC (16/64, 32/128, 64/256) with prior scalars
 *  - Volatility Targeting (sqrt(365), sigma floor) + Shrinkage FDM + No-Trade Buffer
 *  - Conditional Funding Carry Hedge (T-bill 3M hurdle + hysteresis)
 *  - Residual Spot ETF Flow (Ridge OLS regression removing chasing & autocorrelation)
 *  - Dealer GEX Regime & Gamma Flip (Black-Scholes Gamma, relative-mode only)
 *  - Triple-Barrier Labeling + Purged/Embargoed L2 Logistic Meta-Labeling
 *  - 5-Gate Statistical Verification (WFE, BSS, MCPT p-value, DSR, Post-Fee PF)
 *
 * All PnL series use ARITHMETIC returns (never weighted log returns).
 */

const DAY_PER_YEAR = 365;
const SQRT_365 = Math.sqrt(DAY_PER_YEAR);
const SQRT_2PI = Math.sqrt(2 * Math.PI);
const EULER_GAMMA = 0.5772156649015329;

export const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

/** Abramowitz & Stegun 26.2.17 (error < 7.5e-8) */
export function normCdf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return 0.5 * (1 + sign * y);
}

/** Peter J. Acklam inverse standard normal CDF (error < 1.15e-9) */
export function normInv(p) {
  const pp = clamp(p, 1e-12, 1 - 1e-12);
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const plow = 0.02425;
  const phigh = 1 - plow;
  if (pp < plow) {
    const q = Math.sqrt(-2 * Math.log(pp));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (pp <= phigh) {
    const q = pp - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - pp));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

function median(values) {
  if (!values.length) return NaN;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Strictly causal rolling Robust Z-Score using Median / (1.4826 * MAD).
 */
export function robustZScore(series, window = 252, minObs = 60) {
  const n = series.length;
  const out = new Float64Array(n).fill(NaN);
  const buf = [];
  for (let i = 0; i < n; i++) {
    const x = series[i];
    if (Number.isFinite(x)) {
      buf.push(x);
      if (buf.length > window) buf.shift();
    }
    if (!Number.isFinite(x) || buf.length < minObs) continue;
    const med = median(buf);
    const absDev = buf.map((v) => Math.abs(v - med));
    const mad = median(absDev);
    const scale = 1.4826 * mad;
    out[i] = scale > 1e-12 ? (x - med) / scale : 0;
  }
  return out;
}

/**
 * Strictly causal Gram-Schmidt orthogonalization: removes the component of x2
 * explained by x1 using ONLY lagged observations <= t - 1.
 */
export function gramSchmidtOrthogonalize(x1, x2, window = 252, minObs = 60) {
  const n = Math.min(x1.length, x2.length);
  const out = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(x2[i]) || !Number.isFinite(x1[i])) continue;
    const start = Math.max(0, i - window);
    let sx = 0;
    let sy = 0;
    let cnt = 0;
    for (let j = start; j < i; j++) {
      if (Number.isFinite(x1[j]) && Number.isFinite(x2[j])) {
        sx += x1[j];
        sy += x2[j];
        cnt++;
      }
    }
    if (cnt < minObs) {
      out[i] = x2[i];
      continue;
    }
    const mx = sx / cnt;
    const my = sy / cnt;
    let cov = 0;
    let vx = 0;
    for (let j = start; j < i; j++) {
      if (Number.isFinite(x1[j]) && Number.isFinite(x2[j])) {
        const dx = x1[j] - mx;
        cov += dx * (x2[j] - my);
        vx += dx * dx;
      }
    }
    const beta = vx > 1e-12 ? cov / vx : 0;
    out[i] = x2[i] - beta * x1[i];
  }
  return out;
}

export function scaleCarverForecast(z, scalar = 10, cap = 20) {
  if (!Number.isFinite(z)) return 0;
  return clamp(scalar * z, -cap, cap);
}

function ewmaArray(values, span) {
  const n = values.length;
  const out = new Float64Array(n).fill(NaN);
  const alpha = 2 / (span + 1);
  let started = false;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const x = values[i];
    if (!Number.isFinite(x)) {
      out[i] = started ? v : NaN;
      continue;
    }
    if (!started) {
      v = x;
      started = true;
    } else {
      v = alpha * x + (1 - alpha) * v;
    }
    out[i] = v;
  }
  return out;
}

function ewmaStdArray(values, span) {
  const n = values.length;
  const out = new Float64Array(n).fill(NaN);
  const alpha = 2 / (span + 1);
  let started = false;
  let mean = 0;
  let varEma = 0;
  for (let i = 0; i < n; i++) {
    const x = values[i];
    if (!Number.isFinite(x)) {
      out[i] = started ? Math.sqrt(varEma) : NaN;
      continue;
    }
    if (!started) {
      mean = x;
      varEma = 0;
      started = true;
    } else {
      const diff = x - mean;
      mean = alpha * x + (1 - alpha) * mean;
      varEma = (1 - alpha) * (varEma + alpha * diff * diff);
    }
    out[i] = Math.sqrt(Math.max(0, varEma));
  }
  return out;
}

export const SLOW_EWMAC_SPECS = Object.freeze([
  { fast: 16, slow: 64, scalar: 3.75 },
  { fast: 32, slow: 128, scalar: 2.65 },
  { fast: 64, slow: 256, scalar: 1.87 },
]);

/**
 * Slow Carver EWMAC forecasts (strictly causal, fixed Carver prior scalars).
 */
export function computeEwmacForecasts(closes, specs = SLOW_EWMAC_SPECS, cap = 20) {
  const n = closes.length;
  const priceDiffs = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) priceDiffs[i] = closes[i] - closes[i - 1];
  const sigmaP = ewmaStdArray(priceDiffs, 35);

  const legs = specs.map((sp) => {
    const ef = ewmaArray(closes, sp.fast);
    const es = ewmaArray(closes, sp.slow);
    const arr = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      if (i < sp.slow || !Number.isFinite(sigmaP[i]) || sigmaP[i] <= 1e-12) {
        arr[i] = 0;
        continue;
      }
      const raw = (ef[i] - es[i]) / sigmaP[i];
      arr[i] = clamp(sp.scalar * raw, -cap, cap);
    }
    return arr;
  });

  // Carver FDM for 3 correlated EWMAC speeds ≈ 1.08
  const combined = new Float64Array(n);
  const fdm = legs.length === 3 ? 1.08 : 1.0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < legs.length; k++) s += legs[k][i];
    combined[i] = clamp((s / legs.length) * fdm, -cap, cap);
  }
  return { legs, combined, sigmaP };
}

/**
 * Single-representative On-chain Cycle forecast (strictly causal: uses t-1 value).
 * Low valuation (below rolling median) => positive forecast; elevated => negative.
 */
export function computeCycleForecast(valuationSeries, window = 365, minObs = 90, scalar = 8, cap = 20) {
  const n = valuationSeries.length;
  const lagged = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) lagged[i] = Number.isFinite(valuationSeries[i - 1]) ? valuationSeries[i - 1] : NaN;
  const z = robustZScore(lagged, window, minObs);
  const forecast = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    forecast[i] = Number.isFinite(z[i]) ? clamp(-scalar * z[i], -cap, cap) : 0;
  }
  return { z, forecast };
}

/**
 * Computes annualized 24/7 blended volatility (0.7*var35 + 0.3*var252) with floor.
 */
export function computeBlendedVolAnn(closes, sigmaFloor = 0.35) {
  const n = closes.length;
  const rets = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) rets[i] = closes[i] / closes[i - 1] - 1;
  }
  const sd35 = ewmaStdArray(rets, 35);
  const sd252 = ewmaStdArray(rets, 252);
  const volAnn = new Float64Array(n).fill(sigmaFloor);
  for (let i = 1; i < n; i++) {
    const v35 = Number.isFinite(sd35[i]) ? sd35[i] * sd35[i] : 0;
    const v252 = Number.isFinite(sd252[i]) ? sd252[i] * sd252[i] : v35;
    const blend = Math.sqrt(Math.max(0, 0.7 * v35 + 0.3 * v252)) * SQRT_365;
    volAnn[i] = Math.max(sigmaFloor, Number.isFinite(blend) ? blend : sigmaFloor);
  }
  return { rets, volAnn };
}

/**
 * Shrinkage FDM for 2 forecast pillars: R = 0.5*R_hat + 0.5*I (floored at >= 0).
 */
export function computeShrinkageFdm2(f1, f2, w1, w2, window = 252, minObs = 60) {
  const n = Math.min(f1.length, f2.length);
  const combined = new Float64Array(n);
  const fdmSeries = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - window);
    let sx = 0, sy = 0, cnt = 0;
    for (let j = start; j < i; j++) {
      if (Number.isFinite(f1[j]) && Number.isFinite(f2[j])) {
        sx += f1[j]; sy += f2[j]; cnt++;
      }
    }
    let rho = 0;
    if (cnt >= minObs) {
      const mx = sx / cnt, my = sy / cnt;
      let cov = 0, vx = 0, vy = 0;
      for (let j = start; j < i; j++) {
        if (Number.isFinite(f1[j]) && Number.isFinite(f2[j])) {
          const dx = f1[j] - mx, dy = f2[j] - my;
          cov += dx * dy; vx += dx * dx; vy += dy * dy;
        }
      }
      if (vx > 1e-12 && vy > 1e-12) rho = clamp(cov / Math.sqrt(vx * vy), -1, 1);
    }
    const rShrunk = Math.max(0, 0.5 * rho);
    const denom = Math.sqrt(Math.max(1e-6, w1 * w1 + w2 * w2 + 2 * w1 * w2 * rShrunk));
    const fdm = Math.min(2.5, 1 / denom);
    fdmSeries[i] = fdm;
    combined[i] = clamp(fdm * (w1 * (f1[i] || 0) + w2 * (f2[i] || 0)), -20, 20);
  }
  return { combined, fdmSeries };
}

export function summarizeReturns(dailyRets, totalTurnover = 0, totalFeePct = 0, tradeCount = 0) {
  const n = dailyRets.length;
  if (n < 2) {
    return { n, totalReturnPct: 0, cagrPct: 0, sharpe: 0, sortino: 0, maxDdPct: 0, profitFactor: 1, winRatePct: 0, totalTurnover, totalFeePct, tradeCount, skewness: 0, kurtosis: 3 };
  }
  let sum = 0;
  let equity = 1;
  let peak = 1;
  let maxDd = 0;
  let gain = 0;
  let loss = 0;
  let wins = 0;
  let active = 0;
  let downSq = 0;
  let downN = 0;
  for (let i = 0; i < n; i++) {
    const r = dailyRets[i];
    sum += r;
    equity *= Math.max(1e-6, 1 + r);
    if (equity > peak) peak = equity;
    const dd = (equity - peak) / peak;
    if (dd < maxDd) maxDd = dd;
    if (Math.abs(r) > 1e-10) {
      active++;
      if (r > 0) { gain += r; wins++; }
      else loss -= r;
    }
    if (r < 0) { downSq += r * r; downN++; }
  }
  const mean = sum / n;
  let m2 = 0, m3 = 0, m4 = 0;
  for (let i = 0; i < n; i++) {
    const d = dailyRets[i] - mean;
    const d2 = d * d;
    m2 += d2;
    m3 += d2 * d;
    m4 += d2 * d2;
  }
  const variance = m2 / (n - 1);
  const sd = Math.sqrt(variance);
  const popVar = m2 / n;
  const skewness = popVar > 1e-18 ? (m3 / n) / Math.pow(popVar, 1.5) : 0;
  const kurtosis = popVar > 1e-18 ? (m4 / n) / (popVar * popVar) : 3;
  const sharpe = sd > 1e-12 ? (mean / sd) * SQRT_365 : 0;
  const downSd = downN > 0 ? Math.sqrt(downSq / n) : 0;
  const sortino = downSd > 1e-12 ? (mean / downSd) * SQRT_365 : 0;
  const years = n / DAY_PER_YEAR;
  const cagrPct = years > 0 ? (Math.pow(Math.max(1e-6, equity), 1 / years) - 1) * 100 : 0;
  const profitFactor = loss > 0 ? gain / loss : gain > 0 ? 10 : 1;
  return {
    n,
    totalReturnPct: (equity - 1) * 100,
    cagrPct,
    sharpe,
    sortino,
    maxDdPct: maxDd * 100,
    profitFactor,
    winRatePct: active > 0 ? (wins / active) * 100 : 0,
    totalTurnover,
    totalFeePct,
    tradeCount,
    skewness,
    kurtosis,
  };
}

/**
 * Runs a strictly causal Carver backtest over daily bars using ARITHMETIC returns.
 */
export function runCarverBacktest(dailyBars, opts = {}) {
  const {
    forecasts,
    startIdx = 256,
    endIdx = dailyBars.length,
    tauAnn = 0.20,
    sigmaFloor = 0.35,
    maxLev = 1.0,
    bufferFrac = 0.10,
    longOnly = true,
    costPerSide = 0.0008, // 0.05% taker + 0.03% slippage
    applyFunding = false,
  } = opts;

  const n = dailyBars.length;
  const closes = dailyBars.map((b) => b.close);
  const { rets, volAnn } = computeBlendedVolAnn(closes, sigmaFloor);
  const fc = forecasts || computeEwmacForecasts(closes).combined;

  const weights = new Float64Array(n);
  const dailyRets = [];
  const dates = [];
  let wPrev = 0;
  let totalTurnover = 0;
  let totalFee = 0;
  let tradeCount = 0;

  const lo = Math.max(1, startIdx);
  const hi = Math.min(n, endIdx);

  for (let i = lo; i < hi; i++) {
    // Execute PnL from yesterday's weight on today's return
    const assetRet = Number.isFinite(rets[i]) ? rets[i] : 0;
    const fundingCost = applyFunding ? wPrev * (dailyBars[i].fundingDaily || 0) : 0;

    // Decide new target weight at close of bar i using only data <= i
    const rawF = Number.isFinite(fc[i]) ? fc[i] : 0;
    const effF = longOnly ? Math.max(0, rawF) : rawF;
    const scalar = tauAnn / volAnn[i];
    const wRaw = clamp((effF / 10) * scalar, longOnly ? 0 : -maxLev, maxLev);
    const buf = bufferFrac * scalar;
    const wNew = clamp(wPrev, wRaw - buf, wRaw + buf);

    const turn = Math.abs(wNew - wPrev);
    const fee = turn * costPerSide;
    if (turn > 1e-6) {
      totalTurnover += turn;
      totalFee += fee;
      tradeCount++;
    }
    const netRet = wPrev * assetRet - fee - fundingCost;
    dailyRets.push(netRet);
    dates.push(dailyBars[i].date);
    weights[i] = wNew;
    wPrev = wNew;
  }

  return {
    dailyRets,
    dates,
    weights,
    volAnn,
    stats: summarizeReturns(dailyRets, totalTurnover, totalFee * 100, tradeCount),
  };
}

/**
 * Conditional delta-neutral Cash-and-Carry Hedge (Long Spot + Short Perp)
 * with 3M T-bill hurdle and hysteresis.
 */
export function runConditionalCarryBacktest(dailyBars, opts = {}) {
  const {
    startIdx = 256,
    endIdx = dailyBars.length,
    tBillPct = 4.46,
    entryHurdlePct = 3.0,
    dualLegSideCost = 0.0023, // spot 0.12% + perp 0.07% + slip 0.04%
    notionalFrac = 0.5, // 50% spot + 50% perp collateral => delta-neutral 0.5x notional
  } = opts;

  const n = dailyBars.length;
  const dailyRets = [];
  const dates = [];
  let inPos = false;
  let totalTurnover = 0;
  let totalFee = 0;
  let tradeCount = 0;

  const lo = Math.max(21, startIdx);
  const hi = Math.min(n, endIdx);

  for (let i = lo; i < hi; i++) {
    // Strictly causal 7-day average funding (using bars i-7 .. i-1)
    let sumF = 0;
    for (let j = i - 7; j < i; j++) sumF += dailyBars[j].fundingDaily || 0;
    const annFundingPct = (sumF / 7) * DAY_PER_YEAR * 100;

    // Earn today's funding + basis drift if already holding
    let grossRet = 0;
    if (inPos) {
      const fEarned = notionalFrac * (dailyBars[i].fundingDaily || 0);
      const bPrev = dailyBars[i - 1].basisFrac || 0;
      const bCur = dailyBars[i].basisFrac || 0;
      // Short perp loses when basis widens (perp rises relative to spot)
      const basisPnl = -notionalFrac * clamp(bCur - bPrev, -0.03, 0.03);
      grossRet = fEarned + basisPnl;
    }

    let fee = 0;
    if (!inPos && annFundingPct > tBillPct + entryHurdlePct) {
      inPos = true;
      fee = notionalFrac * dualLegSideCost;
      totalTurnover += notionalFrac;
      totalFee += fee;
      tradeCount++;
    } else if (inPos && annFundingPct < tBillPct) {
      inPos = false;
      fee = notionalFrac * dualLegSideCost;
      totalTurnover += notionalFrac;
      totalFee += fee;
      tradeCount++;
    }

    dailyRets.push(grossRet - fee);
    dates.push(dailyBars[i].date);
  }

  return {
    dailyRets,
    dates,
    stats: summarizeReturns(dailyRets, totalTurnover, totalFee * 100, tradeCount),
  };
}

/**
 * Simple Gauss-Jordan solver for small linear systems A*x = b (d <= 12).
 */
function solveLinear(A, b) {
  const m = b.length;
  const aug = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < m; col++) {
    let pivot = col;
    for (let r = col + 1; r < m; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    const tmp = aug[col];
    aug[col] = aug[pivot];
    aug[pivot] = tmp;
    const pv = aug[col][col];
    if (Math.abs(pv) < 1e-12) continue;
    for (let c = col; c <= m; c++) aug[col][c] /= pv;
    for (let r = 0; r < m; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      for (let c = col; c <= m; c++) aug[r][c] -= factor * aug[col][c];
    }
  }
  return aug.map((row) => row[m]);
}

/**
 * Residual Spot ETF Flow (Ridge OLS removing price-chasing & flow autocorrelation).
 * Fail-closed when fewer than minSessions sessions are available.
 */
export function computeResidualEtfFlow(etfRows, dailyReturnMap, opts = {}) {
  const { minSessions = 40, ridgeLambda = 1.0 } = opts;
  const sorted = (Array.isArray(etfRows) ? etfRows : [])
    .map((r) => ({
      dateIso: String(r.dateIso || r.date || '').slice(0, 10),
      flowM: Number(r.netFlowMillionsUSD ?? r.totalM ?? r.flowM),
    }))
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.dateIso) && Number.isFinite(r.flowM))
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  if (sorted.length < minSessions) {
    return {
      ready: false,
      reason: 'insufficient_history',
      sessions: sorted.length,
      minRequired: minSessions,
      residuals: [],
    };
  }

  const X = [];
  const y = [];
  const dates = [];
  for (let i = 3; i < sorted.length; i++) {
    const r0 = dailyReturnMap.get(sorted[i].dateIso) ?? 0;
    const r1 = dailyReturnMap.get(sorted[i - 1].dateIso) ?? 0;
    const r2 = dailyReturnMap.get(sorted[i - 2].dateIso) ?? 0;
    const r3 = dailyReturnMap.get(sorted[i - 3].dateIso) ?? 0;
    X.push([1, r0 * 100, r1 * 100, r2 * 100, r3 * 100, sorted[i - 1].flowM, sorted[i - 2].flowM, sorted[i - 3].flowM]);
    y.push(sorted[i].flowM);
    dates.push(sorted[i].dateIso);
  }

  const d = X[0].length;
  const XtX = Array.from({ length: d }, () => new Array(d).fill(0));
  const Xty = new Array(d).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let j = 0; j < d; j++) {
      Xty[j] += X[i][j] * y[i];
      for (let k = 0; k < d; k++) XtX[j][k] += X[i][j] * X[i][k];
    }
  }
  // Do not penalize intercept (j === 0)
  for (let j = 1; j < d; j++) XtX[j][j] += ridgeLambda;
  const beta = solveLinear(XtX, Xty);

  const rawRes = [];
  let ssRes = 0;
  const meanY = y.reduce((a, b) => a + b, 0) / y.length;
  let ssTot = 0;
  for (let i = 0; i < X.length; i++) {
    let pred = 0;
    for (let j = 0; j < d; j++) pred += X[i][j] * beta[j];
    const eps = y[i] - pred;
    rawRes.push(eps);
    ssRes += eps * eps;
    ssTot += (y[i] - meanY) * (y[i] - meanY);
  }
  const z = robustZScore(rawRes, 120, Math.min(20, rawRes.length));
  return {
    ready: true,
    sessions: sorted.length,
    r2: ssTot > 1e-12 ? 1 - ssRes / ssTot : 0,
    beta,
    residuals: dates.map((dateIso, i) => ({
      dateIso,
      flowM: y[i],
      residualM: rawRes[i],
      zScore: Number.isFinite(z[i]) ? z[i] : 0,
    })),
  };
}

/**
 * Dealer GEX sign & Gamma Flip estimation using Black-Scholes Gamma.
 * Convention: +Call OI - Put OI. Relative regime only (do not treat USD values as exact).
 */
export function computeDealerGexFlip(strikeBuckets, spotUsd, atmIvPct = 55, daysToExpiry = 14) {
  const S0 = Number(spotUsd);
  const sigma = clamp((Number(atmIvPct) || 55) / 100, 0.15, 2.5);
  const T = Math.max(1 / 365, (Number(daysToExpiry) || 14) / 365);
  const buckets = (Array.isArray(strikeBuckets) ? strikeBuckets : []).filter(
    (b) => Number(b?.strike) > 0 && (Number(b?.callOiBtc) > 0 || Number(b?.putOiBtc) > 0)
  );
  if (!(S0 > 100) || buckets.length < 3) {
    return { ready: false, gexRegime: 'NEUTRAL', gammaFlipUsd: null, gexLeverageCap: 0.85, relativeModeOnly: true };
  }

  const netGexAt = (S) => {
    let net = 0;
    const sqrtT = Math.sqrt(T);
    for (const b of buckets) {
      const K = Number(b.strike);
      const d1 = (Math.log(S / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
      const gamma = normPdf(d1) / (S * sigma * sqrtT);
      // 0.01 * S^2 converts gamma per 1$ move into relative 1% move exposure
      net += (Number(b.callOiBtc || 0) - Number(b.putOiBtc || 0)) * gamma * S * S * 0.01;
    }
    return net;
  };

  const spotGex = netGexAt(S0);
  const lo = S0 * 0.65;
  const hi = S0 * 1.35;
  const steps = 140;
  let flip = null;
  let bestDist = Infinity;
  let prevS = lo;
  let prevG = netGexAt(lo);
  for (let i = 1; i <= steps; i++) {
    const s = lo + ((hi - lo) * i) / steps;
    const g = netGexAt(s);
    if ((prevG <= 0 && g >= 0) || (prevG >= 0 && g <= 0)) {
      const frac = Math.abs(g - prevG) > 1e-12 ? Math.abs(prevG) / Math.abs(g - prevG) : 0.5;
      const cand = prevS + frac * (s - prevS);
      const dist = Math.abs(cand - S0);
      if (dist < bestDist) {
        bestDist = dist;
        flip = cand;
      }
    }
    prevS = s;
    prevG = g;
  }

  const gexRegime = spotGex > 0 ? 'POSITIVE_DAMPENING' : spotGex < 0 ? 'NEGATIVE_AMPLIFYING' : 'NEUTRAL';
  return {
    ready: true,
    spotUsd: S0,
    relativeSpotGex: Number(spotGex.toFixed(1)),
    gexRegime,
    gammaFlipUsd: flip != null ? Math.round(flip) : null,
    distToFlipPct: flip != null ? Number((((S0 - flip) / flip) * 100).toFixed(2)) : null,
    gexLeverageCap: gexRegime === 'NEGATIVE_AMPLIFYING' ? 0.65 : 1.0,
    relativeModeOnly: true,
  };
}

/**
 * Triple-Barrier Labeling + Purged & Embargoed Walk-Forward L2 Logistic Meta-Labeling
 * (Marcos López de Prado, AFML Ch. 3 & Ch. 10).
 */
export function runPurgedMetaLabeling(dailyBars, primarySignal, featureRows, opts = {}) {
  const {
    maxHold = 14,
    tpMult = 1.5,
    slMult = 1.5,
    roundTripCost = 0.0016,
    purgeDays = 14,
    embargoDays = 7,
    minTrain = 80,
    lambda = 1.0,
    retrainEvery = 14,
  } = opts;

  const n = dailyBars.length;
  const closes = dailyBars.map((b) => b.close);
  const { volAnn } = computeBlendedVolAnn(closes, 0.35);

  // Build Triple-Barrier events strictly on nonzero primary signal entries (non-overlapping spacing >= 3d)
  const events = [];
  for (let i = 60; i < n - maxHold; i++) {
    const side = primarySignal[i];
    if (side !== 1 && side !== -1) continue;
    const feats = featureRows[i];
    if (!feats || feats.some((v) => !Number.isFinite(v))) continue;
    const sigma = (volAnn[i] / SQRT_365) * Math.sqrt(maxHold);
    const tp = tpMult * sigma * 0.5;
    const sl = slMult * sigma * 0.5;
    let exitIdx = i + maxHold;
    let grossRet = side * (closes[i + maxHold] / closes[i] - 1);
    for (let j = i + 1; j <= i + maxHold; j++) {
      const r = side * (closes[j] / closes[i] - 1);
      if (r >= tp || r <= -sl) {
        exitIdx = j;
        grossRet = r;
        break;
      }
    }
    const netRet = grossRet - roundTripCost;
    events.push({
      idx: i,
      exitIdx,
      date: dailyBars[i].date,
      side,
      features: feats,
      netRet,
      label: netRet > 0 ? 1 : 0,
    });
    i += 2; // reduce serial overlap
  }

  if (events.length < minTrain + 20) {
    return { ready: false, eventCount: events.length, oosCount: 0, brier: null, bss: null, events: [] };
  }

  const d = events[0].features.length;
  const sigmoid = (z) => (z >= 0 ? 1 / (1 + Math.exp(-z)) : Math.exp(z) / (1 + Math.exp(z)));

  const fitL2Logistic = (trainEvents) => {
    const means = new Array(d).fill(0);
    const stds = new Array(d).fill(1);
    for (const ev of trainEvents) for (let j = 0; j < d; j++) means[j] += ev.features[j] / trainEvents.length;
    const vars = new Array(d).fill(0);
    for (const ev of trainEvents) for (let j = 0; j < d; j++) vars[j] += Math.pow(ev.features[j] - means[j], 2) / trainEvents.length;
    for (let j = 0; j < d; j++) stds[j] = Math.sqrt(Math.max(1e-8, vars[j]));

    const w = new Array(d).fill(0);
    let b = 0;
    const lr = 0.08;
    for (let iter = 0; iter < 180; iter++) {
      const gw = new Array(d).fill(0);
      let gb = 0;
      for (const ev of trainEvents) {
        let z = b;
        for (let j = 0; j < d; j++) z += w[j] * ((ev.features[j] - means[j]) / stds[j]);
        const err = sigmoid(z) - ev.label;
        gb += err;
        for (let j = 0; j < d; j++) gw[j] += err * ((ev.features[j] - means[j]) / stds[j]);
      }
      b -= (lr * gb) / trainEvents.length;
      for (let j = 0; j < d; j++) w[j] -= lr * (gw[j] / trainEvents.length + (lambda * w[j]) / trainEvents.length);
    }
    return { w, b, means, stds };
  };

  const oos = [];
  let model = null;
  let lastTrainIdx = -999;

  for (let k = minTrain; k < events.length; k++) {
    const ev = events[k];
    if (!model || k - lastTrainIdx >= retrainEvery) {
      // Strictly purged & embargoed training set: outcome must have settled before ev.idx - purgeDays - embargoDays
      const cutoff = ev.idx - purgeDays - embargoDays;
      const train = events.slice(0, k).filter((tr) => tr.exitIdx <= cutoff);
      if (train.length < Math.floor(minTrain * 0.6)) continue;
      model = fitL2Logistic(train);
      lastTrainIdx = k;
    }
    let z = model.b;
    for (let j = 0; j < d; j++) z += model.w[j] * ((ev.features[j] - model.means[j]) / model.stds[j]);
    const p = clamp(sigmoid(z), 0.01, 0.99);
    const sizeZ = (p - 0.5) / Math.sqrt(p * (1 - p));
    const m = p > 0.5 ? Math.max(0, 2 * normCdf(sizeZ) - 1) : 0;
    oos.push({ ...ev, prob: p, metaSize: m, scaledRet: m * ev.netRet });
  }

  if (oos.length < 15) {
    return { ready: false, eventCount: events.length, oosCount: oos.length, brier: null, bss: null, events: oos };
  }

  const baseRate = oos.reduce((s, e) => s + e.label, 0) / oos.length;
  const brierRef = baseRate * (1 - baseRate);
  const brier = oos.reduce((s, e) => s + Math.pow(e.prob - e.label, 2), 0) / oos.length;
  const bss = brierRef > 1e-12 ? 1 - brier / brierRef : 0;

  const rawRets = oos.map((e) => e.netRet);
  const metaRets = oos.map((e) => e.scaledRet);
  const gain = metaRets.filter((r) => r > 0).reduce((a, b) => a + b, 0);
  const loss = Math.abs(metaRets.filter((r) => r < 0).reduce((a, b) => a + b, 0));
  const rawAvg = rawRets.reduce((a, b) => a + b, 0) / rawRets.length;
  const metaAvg = metaRets.reduce((a, b) => a + b, 0) / metaRets.length;

  return {
    ready: true,
    eventCount: events.length,
    oosCount: oos.length,
    baseRate,
    brier,
    brierRef,
    bss,
    rawAvgPct: rawAvg * 100,
    metaAvgPct: metaAvg * 100,
    metaProfitFactor: loss > 0 ? gain / loss : gain > 0 ? 10 : 1,
    activeTrades: oos.filter((e) => e.metaSize > 0).length,
    events: oos,
  };
}

/**
 * Deflated Sharpe Ratio (Bailey & López de Prado, 2014).
 * Uses daily non-annualized Sharpe estimate and trial count K.
 */
export function deflatedSharpeRatio({ sharpeAnn, nObs, skewness = 0, kurtosis = 3, trials = 8 }) {
  const N = Math.max(3, Number(nObs) || 3);
  const K = Math.max(1, Number(trials) || 1);
  const sr = (Number(sharpeAnn) || 0) / SQRT_365;
  const srBench =
    K === 1
      ? 0
      : (1 / Math.sqrt(N - 1)) *
        ((1 - EULER_GAMMA) * normInv(1 - 1 / K) + EULER_GAMMA * normInv(1 - 1 / (K * Math.E)));
  const denomSq = Math.max(1e-8, 1 - skewness * sr + ((kurtosis - 1) / 4) * sr * sr);
  const z = ((sr - srBench) * Math.sqrt(N - 1)) / Math.sqrt(denomSq);
  return {
    dsr: normCdf(z),
    zScore: z,
    srBenchAnn: srBench * SQRT_365,
  };
}

/**
 * Evaluates the 5 objective promotion gates before allowing Live deployment.
 */
export function evaluateStatisticalGates({
  wfe = null,
  bss = null,
  mcptP = 1,
  dsr = 0,
  profitFactor = 1,
  nTrades = 0,
}) {
  const checks = {
    wfe: wfe != null && wfe >= 0.5,
    bss: bss == null ? null : bss > 0,
    mcpt: mcptP <= 0.05,
    dsr: dsr >= 0.95,
    pfAndN: profitFactor >= 1.25 && nTrades >= 30,
  };
  const passCount = Object.values(checks).filter((v) => v === true).length;
  const required = checks.bss === null ? 4 : 5;
  const status =
    passCount === required
      ? 'PROMOTE_TO_LIVE'
      : checks.pfAndN && (checks.mcpt || (wfe != null && wfe >= 0.5))
      ? 'SHADOW_ONLY'
      : 'REJECT';
  return { status, passCount, required, checks };
}

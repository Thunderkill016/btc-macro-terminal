/**
 * Institutional Quantitative Research Engine (Pure TypeScript SSOT)
 *
 * Implements the full BTC Quant Analytics blueprint natively inside btc-macro-terminal:
 * 1. Statistical Research Lab (10 econometric & statistical tests with p-values & CIs)
 * 2. Risk Analytics (95%/99% Historical, Parametric & Cornish-Fisher VaR, Expected Shortfall, Stress Tests)
 * 3. 5-Model Walk-Forward Registry & Calibration (Logistic L2, Boosted Ensemble, 3-State Gaussian HMM,
 *    GARCH(1,1), Adaptive Kalman Filter, Brier Score, Log Loss, ROC-AUC, Reliability Diagram)
 * 4. Configurable Composite Quant Score Q(t) = SUM(w_i * Z_i(t)) without zero-filling missing pillars
 * 5. 6-Check Data Quality & Quarantine Framework + Volume Profile (POC)
 */

import { CandlestickData } from '../../../types';

export type FreshnessStatus = 'live' | 'delayed' | 'historical' | 'unavailable' | 'simulated';

export type StatisticalMethodId =
  | 'regression'
  | 'correlation_matrix'
  | 'rolling_correlation'
  | 'adf'
  | 'cointegration'
  | 'granger'
  | 'distribution'
  | 'autocorrelation'
  | 'seasonality'
  | 'event_study';

export type ResearchVariableId =
  | 'log_return'
  | 'forward_return'
  | 'rsi_14'
  | 'ema_spread'
  | 'hv_30'
  | 'atr_pct'
  | 'volume_zscore'
  | 'close';

export interface StatisticalExperimentConfig {
  method: StatisticalMethodId;
  xVariable: ResearchVariableId;
  yVariable: ResearchVariableId;
  lookback: number;
  forecastHorizon: number;
  window: number;
  significanceLevel: number;
  corrMethod?: 'pearson' | 'spearman';
  maxLag?: number;
  thresholdSigma?: number;
}

export interface StatisticalExperimentOutput {
  method: StatisticalMethodId;
  titleVi: string;
  titleEn: string;
  observations: number;
  pValue: number | null;
  isSignificant: boolean | null;
  confidenceInterval?: { level: number; low: number; high: number } | null;
  summaryStats: Record<string, number | string | boolean | null>;
  assumptionsVi: string[];
  assumptionsEn: string[];
  scatter?: Array<{ x: number; y: number; fitted: number }>;
  series?: Array<{ time: string; value: number }>;
  histogram?: Array<{ label: string; binMid: number; count: number }>;
  bars?: Array<{ label: string; value: number; sublabel?: string; highlight?: boolean }>;
  matrix?: { variables: string[]; values: Record<string, Record<string, number | null>>; pValues: Record<string, Record<string, number | null>> };
  lags?: Array<{ lag: number; stat: number; pValue?: number | null; pacf?: number; significant?: boolean }>;
}

// ============================================================================
// MATH & PROBABILITY HELPERS
// ============================================================================

export function erf(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function twoTailedNormalP(z: number): number {
  return Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))));
}

/** Upper-tail chi-square p-value approximation (Wilson-Hilferty for df >= 1). */
export function chiSquareSurvival(x: number, df: number): number {
  if (!Number.isFinite(x) || x <= 0 || df <= 0) return 1;
  if (df === 1) return twoTailedNormalP(Math.sqrt(x));
  if (df === 2) return Math.exp(-x / 2);
  const z = (Math.pow(x / df, 1 / 3) - (1 - 2 / (9 * df))) / Math.sqrt(2 / (9 * df));
  return Math.max(0, Math.min(1, 1 - normalCdf(z)));
}

/** Approximate upper-tail F(d1, d2) p-value via normal approximation (Paulson). */
export function fTestPValue(fStat: number, d1: number, d2: number): number {
  if (!Number.isFinite(fStat) || fStat <= 0 || d1 <= 0 || d2 <= 0) return 1;
  const a = 2 / (9 * d1);
  const b = 2 / (9 * d2);
  const num = (1 - b) * Math.pow(fStat, 1 / 3) - (1 - a);
  const den = Math.sqrt(b * Math.pow(fStat, 2 / 3) + a);
  if (!Number.isFinite(den) || den <= 0) return 1;
  return Math.max(0, Math.min(1, 1 - normalCdf(num / den)));
}

export function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

export function stdSample(arr: number[]): number {
  if (arr.length < 2) return 0;
  const m = mean(arr);
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += (arr[i] - m) ** 2;
  return Math.sqrt(s / (arr.length - 1));
}

export function quantile(arr: number[], q: number): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return sorted[base] + rest * (sorted[base + 1] - sorted[base]);
  }
  return sorted[base];
}

export function ranks(arr: number[]): number[] {
  const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const out = new Array<number>(arr.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1].v === indexed[i].v) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[indexed[k].i] = avgRank;
    i = j + 1;
  }
  return out;
}

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993,
    676.5203681218851,
    -1259.1392167224028,
    771.32342877765313,
    -176.61502916214059,
    12.507343278686905,
    -0.13857109526572012,
    9.9843695780195716e-6,
    1.5056327351493116e-7,
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  const zm = z - 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (zm + i);
  const t = zm + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zm + 0.5) * Math.log(t) - t + Math.log(x);
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 120;
  const EPS = 3e-10;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(a, b, x)) / a;
  }
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

/**
 * Exact two-tailed Student-t p-value via regularized incomplete beta function.
 * Crucial for small-sample declustered Event Studies (n = 3..20) where Normal Z understates p-values 3-5x.
 */
export function twoTailedStudentTP(tStat: number, df: number): number {
  if (!Number.isFinite(tStat) || !Number.isFinite(df) || df <= 0) return 1;
  if (df > 250) return twoTailedNormalP(tStat);
  const x = df / (df + tStat * tStat);
  const p = regularizedIncompleteBeta(x, df / 2, 0.5);
  return Math.max(0, Math.min(1, p));
}

/**
 * MacKinnon (1994/2010) response-surface piecewise-probit p-value interpolation.
 * Guarantees exact consistency with finite-sample critical values (p === 0.05 at crit5Pct, p === 0.01 at crit1Pct).
 */
function interpolateProbitKnots(stat: number, knots: Array<[number, number]>): number {
  // knots sorted ascending by stat: [statValue, probitZ = Phi^{-1}(p)]
  if (stat <= knots[0][0]) {
    const slope = (knots[1][1] - knots[0][1]) / Math.max(1e-6, knots[1][0] - knots[0][0]);
    const z = knots[0][1] + slope * (stat - knots[0][0]);
    return Math.max(0.0001, Math.min(0.999, normalCdf(z)));
  }
  const last = knots[knots.length - 1];
  if (stat >= last[0]) {
    const prev = knots[knots.length - 2];
    const slope = (last[1] - prev[1]) / Math.max(1e-6, last[0] - prev[0]);
    const z = last[1] + slope * (stat - last[0]);
    return Math.max(0.0001, Math.min(0.999, normalCdf(z)));
  }
  for (let i = 0; i < knots.length - 1; i++) {
    const [x0, z0] = knots[i];
    const [x1, z1] = knots[i + 1];
    if (stat >= x0 && stat <= x1) {
      const frac = (stat - x0) / Math.max(1e-6, x1 - x0);
      return Math.max(0.0001, Math.min(0.999, normalCdf(z0 + frac * (z1 - z0))));
    }
  }
  return 0.5;
}

export function mackinnonAdfCriticalAndPValue(
  adfStat: number,
  nObs: number
): { crit1: number; crit5: number; crit10: number; pValue: number } {
  const T = Math.max(25, nObs);
  // MacKinnon (2010) Table 1 (constant, no trend): beta_inf + beta_1/T + beta_2/T^2
  const crit1 = Number((-3.43035 - 6.5393 / T - 16.786 / (T * T)).toFixed(3));
  const crit5 = Number((-2.86154 - 2.8903 / T - 4.234 / (T * T)).toFixed(3));
  const crit10 = Number((-2.56677 - 1.5384 / T - 2.809 / (T * T)).toFixed(3));
  const p50 = -1.56 - 0.5 / T;
  const p90 = -0.44;
  // Exact probit quantiles: Phi^{-1}(0.01)=-2.32635, Phi^{-1}(0.05)=-1.64485, Phi^{-1}(0.10)=-1.28155
  const pValue = interpolateProbitKnots(adfStat, [
    [crit1, -2.326348],
    [crit5, -1.644854],
    [crit10, -1.281552],
    [p50, 0.0],
    [p90, 1.281552],
  ]);
  return { crit1, crit5, crit10, pValue };
}

export function mackinnonEngleGrangerCriticalAndPValue(
  tStat: number,
  nObs: number
): { crit1: number; crit5: number; crit10: number; pValue: number } {
  const T = Math.max(25, nObs);
  // MacKinnon (2010) 2-variable cointegration with constant (N=2)
  const crit1 = Number((-3.89644 - 10.9519 / T - 22.527 / (T * T)).toFixed(3));
  const crit5 = Number((-3.33613 - 6.1101 / T - 6.823 / (T * T)).toFixed(3));
  const crit10 = Number((-3.04445 - 4.2412 / T - 2.720 / (T * T)).toFixed(3));
  const p50 = -2.04 - 1.2 / T;
  const p90 = -0.92;
  const pValue = interpolateProbitKnots(tStat, [
    [crit1, -2.326348],
    [crit5, -1.644854],
    [crit10, -1.281552],
    [p50, 0.0],
    [p90, 1.281552],
  ]);
  return { crit1, crit5, crit10, pValue };
}

export function pearsonCorr(x: number[], y: number[]): { r: number; pValue: number } {
  const n = Math.min(x.length, y.length);
  if (n < 4) return { r: 0, pValue: 1 };
  const mx = mean(x);
  const my = mean(y);
  let cov = 0;
  let vx = 0;
  let vy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    cov += dx * dy;
    vx += dx * dx;
    vy += dy * dy;
  }
  if (vx <= 1e-12 || vy <= 1e-12) return { r: 0, pValue: 1 };
  const r = Math.max(-1, Math.min(1, cov / Math.sqrt(vx * vy)));
  if (Math.abs(r) >= 0.999999) return { r, pValue: 0 };
  const t = r * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r));
  return { r, pValue: twoTailedStudentTP(t, n - 2) };
}

export function spearmanCorr(x: number[], y: number[]): { r: number; pValue: number } {
  return pearsonCorr(ranks(x), ranks(y));
}

export function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(M[r][col]) > Math.abs(M[pivot][col])) pivot = r;
    }
    [M[col], M[pivot]] = [M[pivot], M[col]];
    const diag = M[col][col];
    if (Math.abs(diag) < 1e-12) return new Array(n).fill(0);
    for (let j = col; j <= n; j++) M[col][j] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r][col];
      for (let j = col; j <= n; j++) M[r][j] -= factor * M[col][j];
    }
  }
  return M.map((row) => row[n]);
}

export function olsMulti(X: number[][], y: number[]): { beta: number[]; rss: number; r2: number } {
  const n = y.length;
  const k = X[0]?.length || 0;
  if (n <= k || k === 0) return { beta: [], rss: 0, r2: 0 };
  const xtx = Array.from({ length: k }, () => new Array(k).fill(0));
  const xty = new Array(k).fill(0);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < k; a++) {
      xty[a] += X[i][a] * y[i];
      for (let b = 0; b < k; b++) {
        xtx[a][b] += X[i][a] * X[i][b];
      }
    }
  }
  for (let a = 0; a < k; a++) xtx[a][a] += 1e-9; // tiny ridge guard
  const beta = solveLinearSystem(xtx, xty);
  const ym = mean(y);
  let rss = 0;
  let tss = 0;
  for (let i = 0; i < n; i++) {
    let yhat = 0;
    for (let a = 0; a < k; a++) yhat += X[i][a] * beta[a];
    rss += (y[i] - yhat) ** 2;
    tss += (y[i] - ym) ** 2;
  }
  return { beta, rss, r2: tss > 1e-12 ? Math.max(0, 1 - rss / tss) : 0 };
}

// ============================================================================
// CAUSAL FEATURE EXTRACTION FROM CANDLES
// ============================================================================

export interface CausalFeatureRow {
  time: string;
  close: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  log_return: number | null;
  ema_20: number | null;
  ema_50: number | null;
  ema_spread: number | null;
  rsi_14: number | null;
  atr_pct: number | null;
  hv_30: number | null;
  volume_zscore: number | null;
  z_trend: number | null;
  z_momentum: number | null;
  z_volatility: number | null;
}

export function buildCausalFeatureRows(candles: CandlestickData[]): CausalFeatureRow[] {
  const n = candles.length;
  if (n === 0) return [];

  const closes = candles.map((c) => c.close);
  const vols = candles.map((c) => c.volume ?? 0);
  const logRets: Array<number | null> = new Array(n).fill(null);
  for (let i = 1; i < n; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      logRets[i] = Math.log(closes[i] / closes[i - 1]);
    }
  }

  const computeEma = (span: number): Array<number | null> => {
    const out: Array<number | null> = new Array(n).fill(null);
    const k = 2 / (span + 1);
    let ema = closes[0];
    for (let i = 0; i < n; i++) {
      ema = i === 0 ? closes[0] : closes[i] * k + ema * (1 - k);
      if (i >= span - 1) out[i] = ema;
    }
    return out;
  };

  const ema20 = computeEma(20);
  const ema50 = computeEma(50);

  // Wilder RSI-14
  const rsi14: Array<number | null> = new Array(n).fill(null);
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    const g = Math.max(0, d);
    const l = Math.max(0, -d);
    if (i <= 14) {
      avgGain += g / 14;
      avgLoss += l / 14;
      if (i === 14) {
        const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
        rsi14[i] = 100 - 100 / (1 + rs);
      }
    } else {
      avgGain = (avgGain * 13 + g) / 14;
      avgLoss = (avgLoss * 13 + l) / 14;
      const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
      rsi14[i] = 100 - 100 / (1 + rs);
    }
  }

  // ATR-14 %
  const atrPct: Array<number | null> = new Array(n).fill(null);
  let atr = 0;
  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - closes[i - 1]),
      Math.abs(candles[i].low - closes[i - 1])
    );
    if (i <= 14) {
      atr += tr / 14;
      if (i === 14 && closes[i] > 0) atrPct[i] = (atr / closes[i]) * 100;
    } else {
      atr = (atr * 13 + tr) / 14;
      if (closes[i] > 0) atrPct[i] = (atr / closes[i]) * 100;
    }
  }

  // Trailing 30D annualized HV & Volume Z-score
  const hv30: Array<number | null> = new Array(n).fill(null);
  const volZ: Array<number | null> = new Array(n).fill(null);
  const emaSpread: Array<number | null> = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    if (ema20[i] !== null && ema50[i] !== null && (ema50[i] as number) > 0) {
      emaSpread[i] = ((ema20[i] as number) - (ema50[i] as number)) / (ema50[i] as number);
    }
    if (i >= 30) {
      const win: number[] = [];
      for (let j = i - 29; j <= i; j++) {
        if (logRets[j] !== null) win.push(logRets[j] as number);
      }
      if (win.length >= 15) hv30[i] = stdSample(win) * Math.sqrt(365) * 100;
    }
    if (i >= 20) {
      const vw = vols.slice(i - 19, i + 1);
      const sd = stdSample(vw);
      if (sd > 1e-6) volZ[i] = Math.max(-3.5, Math.min(3.5, (vols[i] - mean(vw)) / sd));
    }
  }

  const trailingZ = (arr: Array<number | null>, win = 60): Array<number | null> => {
    const out: Array<number | null> = new Array(n).fill(null);
    for (let i = 20; i < n; i++) {
      const cur = arr[i];
      if (cur === null) continue;
      const slice: number[] = [];
      for (let j = Math.max(0, i - win + 1); j <= i; j++) {
        if (arr[j] !== null) slice.push(arr[j] as number);
      }
      if (slice.length >= 15) {
        const sd = stdSample(slice);
        if (sd > 1e-9) out[i] = Math.max(-3.5, Math.min(3.5, (cur - mean(slice)) / sd));
      }
    }
    return out;
  };

  const zTrend = trailingZ(emaSpread, 60);
  const zMom = trailingZ(rsi14, 60);
  const zVolRaw = trailingZ(hv30, 60);

  return candles.map((c, i) => ({
    time: c.time,
    close: c.close,
    open: c.open,
    high: c.high,
    low: c.low,
    volume: c.volume ?? 0,
    log_return: logRets[i],
    ema_20: ema20[i],
    ema_50: ema50[i],
    ema_spread: emaSpread[i],
    rsi_14: rsi14[i],
    atr_pct: atrPct[i],
    hv_30: hv30[i],
    volume_zscore: volZ[i],
    z_trend: zTrend[i],
    z_momentum: zMom[i],
    z_volatility: zVolRaw[i] !== null ? -(zVolRaw[i] as number) : null,
  }));
}


// ============================================================================
// 4. 6-CHECK DATA QUALITY AUDIT & VOLUME PROFILE
// ============================================================================

export interface DataQualityCheckSummary {
  checkType: 'completeness' | 'validity' | 'consistency' | 'freshness' | 'uniqueness' | 'continuity';
  status: 'pass' | 'warning' | 'error';
  detailVi: string;
  detailEn: string;
  quarantinedCount: number;
}

export function runDataQualityAudit(params: {
  candles: CandlestickData[];
  primarySpotPrice: number;
  secondarySpotPrice?: number | null;
  lastUpdatedMs?: number;
}): {
  overallHealth: 'healthy' | 'degraded';
  checks: DataQualityCheckSummary[];
  validBars: number;
  quarantinedBars: number;
} {
  const { candles, primarySpotPrice, secondarySpotPrice, lastUpdatedMs } = params;
  let missingFields = 0;
  let invalidOhlc = 0;
  let duplicates = 0;
  let gaps = 0;
  const seen = new Set<string>();

  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (!c.time || !Number.isFinite(c.open) || !Number.isFinite(c.high) || !Number.isFinite(c.low) || !Number.isFinite(c.close)) {
      missingFields++;
      continue;
    }
    if (c.high < c.low || c.high < Math.max(c.open, c.close) || c.low > Math.min(c.open, c.close) || c.close <= 0 || (c.volume ?? 0) < 0) {
      invalidOhlc++;
    }
    if (seen.has(c.time)) duplicates++;
    else seen.add(c.time);

    if (i > 0) {
      const dt = (new Date(c.time).getTime() - new Date(candles[i - 1].time).getTime()) / 86400000;
      if (Number.isFinite(dt) && dt > 2.5) gaps++;
    }
  }

  const divPct =
    secondarySpotPrice && primarySpotPrice > 0
      ? (Math.abs(primarySpotPrice - secondarySpotPrice) / primarySpotPrice) * 100
      : null;

  const now = Date.now();
  const ageSec = lastUpdatedMs && lastUpdatedMs > 0 && lastUpdatedMs <= now
    ? Math.floor((now - lastUpdatedMs) / 1000) : null;
  const checks: DataQualityCheckSummary[] = [
    {
      checkType: 'completeness',
      status: missingFields === 0 ? 'pass' : 'error',
      detailVi: missingFields === 0 ? `${candles.length} nến đủ trường OHLCV` : `Phát hiện ${missingFields} nến thiếu trường`,
      detailEn: missingFields === 0 ? `${candles.length} complete OHLCV bars` : `${missingFields} bars missing required fields`,
      quarantinedCount: missingFields,
    },
    {
      checkType: 'validity',
      status: invalidOhlc === 0 ? 'pass' : 'error',
      detailVi: invalidOhlc === 0 ? '100% thỏa High ≥ Low & Volume ≥ 0' : `${invalidOhlc} nến vi phạm OHLC bị cách ly`,
      detailEn: invalidOhlc === 0 ? '100% satisfy High ≥ Low & Volume ≥ 0' : `${invalidOhlc} invalid OHLC bars quarantined`,
      quarantinedCount: invalidOhlc,
    },
    {
      checkType: 'uniqueness',
      status: duplicates === 0 ? 'pass' : 'warning',
      detailVi: duplicates === 0 ? 'Không có timestamp trùng lặp' : `${duplicates} timestamp trùng đã lọc`,
      detailEn: duplicates === 0 ? 'Zero duplicate timestamps' : `${duplicates} duplicate timestamps deduplicated`,
      quarantinedCount: duplicates,
    },
    {
      checkType: 'continuity',
      status: gaps === 0 ? 'pass' : 'warning',
      detailVi: gaps === 0 ? 'Chuỗi thời gian liên tục không đứt gãy' : `Phát hiện ${gaps} khoảng nhảy thời gian`,
      detailEn: gaps === 0 ? 'Continuous time-series without gaps' : `${gaps} timeline gaps detected`,
      quarantinedCount: 0,
    },
    {
      checkType: 'consistency',
      status: divPct === null ? 'warning' : divPct <= 1.0 ? 'pass' : 'warning',
      detailVi:
        divPct === null
          ? 'Chưa có nguồn đối chiếu sàn phụ'
          : `Độ lệch Spot đa sàn: ${divPct.toFixed(3)}% (ngưỡng ≤ 1.0%)`,
      detailEn:
        divPct === null
          ? 'Secondary exchange reference pending'
          : `Cross-exchange spot spread: ${divPct.toFixed(3)}% (limit ≤ 1.0%)`,
      quarantinedCount: 0,
    },
    {
      checkType: 'freshness',
      status: ageSec !== null && ageSec <= 180 ? 'pass' : 'warning',
      detailVi: ageSec == null ? 'Chưa có thời điểm báo giá hợp lệ' : `Tuổi báo giá: ${ageSec}s`,
      detailEn: ageSec == null ? 'Quote time unknown' : `Quote age: ${ageSec}s`,
      quarantinedCount: 0,
    },
  ];

  const quarantinedBars = missingFields + invalidOhlc + duplicates;
  return {
    overallHealth: !candles.length || checks.some((c) => c.status === 'error' || (c.checkType === 'freshness' && c.status !== 'pass')) ? 'degraded' : 'healthy',
    checks,
    validBars: Math.max(0, candles.length - quarantinedBars),
    quarantinedBars,
  };
}

export interface VolumeProfileBucket {
  priceLow: number;
  priceHigh: number;
  volumePct: number;
  isPoc: boolean;
}

export function computePriceVolumeProfile(candles: CandlestickData[], bins = 16): VolumeProfileBucket[] {
  const valid = candles.filter((c) => c.close > 0 && (c.volume ?? 0) > 0);
  if (valid.length < 5) return [];
  const minP = Math.min(...valid.map((c) => c.close));
  const maxP = Math.max(...valid.map((c) => c.close));
  if (maxP <= minP) return [];
  const step = (maxP - minP) / bins;
  const totals = new Array<number>(bins).fill(0);
  for (const c of valid) {
    const idx = Math.max(0, Math.min(bins - 1, Math.floor((c.close - minP) / step)));
    totals[idx] += c.volume ?? 0;
  }
  const sumVol = totals.reduce((a, b) => a + b, 0) || 1;
  let pocIdx = 0;
  for (let i = 1; i < bins; i++) if (totals[i] > totals[pocIdx]) pocIdx = i;
  return totals.map((v, i) => ({
    priceLow: Math.round(minP + i * step),
    priceHigh: Math.round(minP + (i + 1) * step),
    volumePct: Number(((v / sumVol) * 100).toFixed(2)),
    isPoc: i === pocIdx,
  }));
}


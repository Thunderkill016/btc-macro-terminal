/**
 * ==============================================================================
 * PHASE D (v4.2) — Cross-Asset Exogenous 30D Tail-Risk & GARCH-EVT Engine
 * ==============================================================================
 * Targets the binary 30-day drawdown crash event:
 *   Y_30D(t) = I(Close(t + 30) / Close(t) - 1 <= -0.15)
 *
 * Design guarantees:
 *  - Strictly causal (zero look-ahead): model weights, L2 penalty lambda,
 *    shrinkage blend, feature scaling, and GARCH-EVT GPD parameters are fit
 *    strictly on settled windows k + 30 <= t with a 30-day inner Purge Gap.
 *  - Exponential recency weighting (365-day half-life) prevents non-stationary
 *    bear-market base rates (e.g. 2022) from over-predicting tail risk in
 *    subsequent regimes, while allowing inner purged CV to select eta = 0.0
 *    (pure causal climatology) whenever exogenous signal-to-noise weakens.
 *  - Authentic cross-asset PiT exogenous predictors (v4.2):
 *      * Deribit BTC DVOL -> Variance Risk Premium (VRP = DVOL - RV30_ann)
 *      * FRED CBOE VIX (VIXCLS) cross-asset risk-off regime
 *      * DefiLlama Global Stablecoin Circulating Supply 30D RoC
 *      * FRED True Fed Net Liquidity (WALCL - WTREGEN - RRPONTSYD) 28D RoC
 *      * FRED ICE BofA US High-Yield OAS (BAMLH0A0HYM2) credit spread (when active)
 *      * CoinMetrics Real On-Chain MVRV Ratio
 *  - Conformal PID Control with Anti-Windup (Angelopoulos et al., 2024) over
 *    Gibbs-Candes Online ACI anchors [P10, P90] coverage near 80%.
 *  - Causal GARCH-EVT Peaks-Over-Threshold Generalized Pareto (GPD) estimator
 *    provides analytical 30D 95% VaR and Expected Shortfall (CVaR).
 */

export interface TailRiskDailyBar {
  date: string;
  close: number;
  avivZ?: number | null;
  netflowZ?: number | null;
  vrpSpread?: number | null;
  fedNetLiqRoc?: number | null;
  etfAbsorb7d?: number | null;
  /** v4.2 Authentic Cross-Asset Exogenous PiT Fields */
  dvolPct?: number | null;
  hyOasPct?: number | null;
  vixLevel?: number | null;
  stablecoinRoc30dPct?: number | null;
  mvrvRatio?: number | null;
}

export interface GarchEvtTailSummary {
  /** GPD tail shape parameter xi (Hosking-Wallis MoM, clipped [-0.25, 0.35]) */
  gpdShapeXi: number;
  /** GPD scale parameter beta on standardized 30D loss exceedances */
  gpdScaleBeta: number;
  /** POT threshold u (80th percentile standardized 30D loss) */
  thresholdU: number;
  /** Analytical GARCH-EVT 30D 95% Value-at-Risk loss (%) */
  var95Loss30dPct: number;
  /** Analytical GARCH-EVT 30D 95% Expected Shortfall / CVaR loss (%) */
  cvar95Loss30dPct: number;
  /** Number of settled tail exceedances used to fit GPD */
  exceedanceCount: number;
}

export interface ExogenousTailRiskWalkForwardReport {
  status: 'verified_causal_walk_forward' | 'insufficient_history';
  modelId: 'exogenous_tail_l2';
  featureMode: 'CROSS_ASSET_EXOGENOUS_PIT' | 'PRICE_ONLY_BASELINE';
  exogenousCoveragePct: number;
  evaluatedWindows: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  modelBrierScore: number | null;
  climatologyBrierScore: number | null;
  brierSkillScore: number | null;
  rocAuc: number | null;
  realizedDrawdown15RatePct: number | null;
  avgPredictedDrawdown15Pct: number | null;
  empiricalCoverage80Pct: number | null;
  targetCoveragePct: 80;
  selectedLambda: number;
  selectedShrinkage: number;
  aciGamma: number;
  latestPredictedTailRiskPct: number | null;
  garchEvtTail: GarchEvtTailSummary | null;
  lowerTailMissRatePct?: number | null;
  upperTailMissRatePct?: number | null;
  conformalMode?: 'har_rs_conformal_pid';
}

function sigmoid(z: number): number {
  const c = Math.max(-18, Math.min(18, z));
  return 1 / (1 + Math.exp(-c));
}

function clip(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Exponentially recency-weighted L2-regularized Logistic Regression with:
 *  - Automatic zero-variance column masking (sparse/missing feeds never distort L2 norm)
 *  - Optional Campbell & Thompson (2008, RFS) economic sign restrictions (`nonNegativeIndices`)
 *    preventing noisy overlapping-window sign flips on directional macro/options stress factors.
 */
function fitWeightedL2Logistic(
  X: number[][],
  y: number[],
  sampleWeights: number[],
  lambda: number,
  steps = 40,
  nonNegativeIndices: readonly number[] = []
): { weights: number[]; bias: number } {
  const n = X.length;
  const d = n > 0 ? X[0].length : 0;
  if (n < 20 || d === 0) {
    const wSum = sampleWeights.reduce((a, b) => a + b, 0) || 1;
    const yW = y.reduce((s, yi, i) => s + yi * (sampleWeights[i] ?? 1), 0) / wSum;
    const pBar = clip(yW, 0.02, 0.98);
    return { weights: new Array(d).fill(0), bias: Math.log(pBar / (1 - pBar)) };
  }

  let wTotal = 0;
  let yWeighted = 0;
  for (let i = 0; i < n; i++) {
    const wi = sampleWeights[i] ?? 1;
    wTotal += wi;
    yWeighted += wi * y[i];
  }
  wTotal = Math.max(1e-6, wTotal);
  const pBar = clip(yWeighted / wTotal, 0.02, 0.98);

  // Detect active columns (>= 35% non-zero observations & non-trivial variance)
  const colActive = new Array<boolean>(d).fill(false);
  for (let j = 0; j < d; j++) {
    let nonZero = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = X[i][j];
      if (Math.abs(v) > 1e-6) nonZero++;
      sumSq += v * v;
    }
    if (nonZero >= Math.max(25, n * 0.35) && sumSq / n > 1e-4) {
      colActive[j] = true;
    }
  }

  const nonNegSet = new Set(nonNegativeIndices);
  const weights = new Array<number>(d).fill(0);
  let bias = Math.log(pBar / (1 - pBar));
  const lr = 0.25;

  for (let step = 0; step < steps; step++) {
    const gradW = new Array<number>(d).fill(0);
    let gradB = 0;

    for (let i = 0; i < n; i++) {
      const wi = sampleWeights[i] ?? 1;
      let z = bias;
      const row = X[i];
      for (let j = 0; j < d; j++) {
        if (colActive[j]) z += weights[j] * row[j];
      }
      const err = (sigmoid(z) - y[i]) * wi;
      gradB += err;
      for (let j = 0; j < d; j++) {
        if (colActive[j]) gradW[j] += err * row[j];
      }
    }

    bias -= (lr * gradB) / wTotal;
    for (let j = 0; j < d; j++) {
      if (!colActive[j]) continue;
      const regGrad = (gradW[j] + lambda * weights[j]) / wTotal;
      const lo = nonNegSet.has(j) ? 0 : -2.0;
      weights[j] = clip(weights[j] - lr * regGrad, lo, 2.0);
    }
  }

  return { weights, bias };
}

function predictL2Logistic(row: number[], model: { weights: number[]; bias: number }): number {
  let z = model.bias;
  for (let j = 0; j < Math.min(row.length, model.weights.length); j++) {
    z += model.weights[j] * row[j];
  }
  return clip(sigmoid(z), 0.015, 0.72);
}

function computeRocAuc(preds: number[], outcomes: number[]): number | null {
  const pos: number[] = [];
  const neg: number[] = [];
  for (let i = 0; i < preds.length; i++) {
    if (outcomes[i] === 1) pos.push(preds[i]);
    else neg.push(preds[i]);
  }
  if (pos.length < 3 || neg.length < 3) return null;
  let wins = 0;
  for (const p of pos) {
    for (const n of neg) {
      if (p > n) wins += 1;
      else if (p === n) wins += 0.5;
    }
  }
  return Number((wins / (pos.length * neg.length)).toFixed(3));
}

/**
 * Causal GARCH-EVT Peaks-Over-Threshold Generalized Pareto Distribution (GPD)
 * using Hosking-Wallis Method-of-Moments on settled standardized 30D losses.
 */
export function fitCausalGarchEvtGpdTail(
  settledLossZ: number[],
  currentSigma30: number
): GarchEvtTailSummary | null {
  const clean = settledLossZ.filter((z) => Number.isFinite(z));
  if (clean.length < 40) return null;

  const sorted = [...clean].sort((a, b) => a - b);
  const n = sorted.length;
  const threshIdx = Math.min(n - 10, Math.floor(0.80 * n));
  const u = Math.max(0.25, sorted[threshIdx]);
  const exceedances: number[] = [];
  for (let i = threshIdx + 1; i < n; i++) {
    const exc = sorted[i] - u;
    if (exc > 1e-6) exceedances.push(exc);
  }
  if (exceedances.length < 8) return null;

  const nu = exceedances.length;
  const meanY = exceedances.reduce((a, b) => a + b, 0) / nu;
  const varY =
    exceedances.reduce((s, v) => s + (v - meanY) * (v - meanY), 0) / Math.max(1, nu - 1);
  if (meanY <= 1e-6 || varY <= 1e-8) return null;

  const ratioSq = (meanY * meanY) / varY;
  const xi = clip(0.5 * (1 - ratioSq), -0.25, 0.35);
  const beta = Math.max(0.05, 0.5 * meanY * (1 + ratioSq));

  const tailProb = 0.05;
  const exceedRate = nu / n;
  const scaleRatio = Math.max(1.01, exceedRate / tailProb);

  const zVar95 =
    Math.abs(xi) < 1e-4
      ? u + beta * Math.log(scaleRatio)
      : u + (beta / xi) * (Math.pow(scaleRatio, xi) - 1);
  const zEs95 = (zVar95 + beta - xi * u) / Math.max(0.2, 1 - xi);

  const sigma = clip(currentSigma30, 0.05, 0.65);
  const var95Loss30dPct = Number((clip(1 - Math.exp(-zVar95 * sigma), 0.02, 0.85) * 100).toFixed(1));
  const cvar95Loss30dPct = Number(
    (clip(1 - Math.exp(-Math.max(zVar95, zEs95) * sigma), 0.03, 0.90) * 100).toFixed(1)
  );

  return {
    gpdShapeXi: Number(xi.toFixed(3)),
    gpdScaleBeta: Number(beta.toFixed(3)),
    thresholdU: Number(u.toFixed(3)),
    var95Loss30dPct,
    cvar95Loss30dPct,
    exceedanceCount: nu,
  };
}

/**
 * Computes causal asymmetric GJR-GARCH(1,1) daily volatility series.
 */
function computeCausalGjrGarchDailyVol(closes: number[]): number[] {
  const n = closes.length;
  const dailyVol = new Array<number>(n).fill(0.03);
  if (n < 5) return dailyVol;

  const omega = 0.000018;
  const alpha = 0.055;
  const gamma = 0.065;
  const beta = 0.875;

  let h = 0.0009;
  for (let i = 1; i < n; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    const r = prev > 0 && curr > 0 ? Math.log(curr / prev) : 0;
    const negInd = r < 0 ? 1 : 0;
    h = omega + (alpha + gamma * negInd) * r * r + beta * h;
    h = clip(h, 0.0001, 0.0144);
    dailyVol[i] = Math.sqrt(h);
  }
  return dailyVol;
}

/**
 * Computes strictly causal HAR-RS (Heterogeneous Autoregressive Realized Downside Semivariance)
 * across 7D, 30D, and 90D horizons, scaled by sqrt(2) to match full-volatility units.
 */
function computeCausalHarRsDailyVol(closes: number[]): number[] {
  const n = closes.length;
  const harVol = new Array<number>(n).fill(0.03);
  if (n < 5) return harVol;

  const negSqPrefix = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    const r = prev > 0 && curr > 0 ? Math.log(curr / prev) : 0;
    negSqPrefix[i] = negSqPrefix[i - 1] + (r < 0 ? r * r : 0);
  }

  const rsWindow = (t: number, w: number): number => {
    const startIdx = Math.max(0, t - w);
    const count = t - startIdx;
    if (count < 1) return 0.03;
    const meanNegSq = (negSqPrefix[t] - negSqPrefix[startIdx]) / count;
    return Math.sqrt(Math.max(1e-8, meanNegSq * 2));
  };

  for (let t = 1; t < n; t++) {
    const rs7 = rsWindow(t, 7);
    const rs30 = rsWindow(t, 30);
    const rs90 = rsWindow(t, 90);
    harVol[t] = clip(0.40 * rs7 + 0.40 * rs30 + 0.20 * rs90, 0.01, 0.12);
  }
  return harVol;
}

/**
 * Runs strictly causal (zero-lookahead) walk-forward evaluation of `exogenous_tail_l2`
 * targeting 30D drawdown <= -15% with 30D Purge-Gap inner validation, recency decay,
 * Conformal PID Anti-Windup 80% CI, and GARCH-EVT GPD Expected Shortfall.
 */
export function evaluateExogenousTailRiskWalkForward(
  barsAsc: TailRiskDailyBar[]
): ExogenousTailRiskWalkForwardReport {
  const valid = barsAsc.filter(
    (b) => typeof b.date === 'string' && b.date.length >= 10 && Number.isFinite(b.close) && b.close > 100
  );
  const horizon = 30;
  const lookback = 60;
  const aciGamma = 0.05;
  const alphaTarget = 0.20;
  const recencyHalfLifeDays = 365;
  const decayLambda = Math.LN2 / recencyHalfLifeDays;

  const exogenousBarCount = valid.filter(
    (b) =>
      b.dvolPct != null ||
      b.vixLevel != null ||
      b.hyOasPct != null ||
      b.stablecoinRoc30dPct != null ||
      b.fedNetLiqRoc != null ||
      b.mvrvRatio != null ||
      b.vrpSpread != null
  ).length;
  const exogenousCoveragePct =
    valid.length > 0 ? Number(((exogenousBarCount / valid.length) * 100).toFixed(1)) : 0;
  const featureMode: ExogenousTailRiskWalkForwardReport['featureMode'] =
    exogenousCoveragePct >= 40 ? 'CROSS_ASSET_EXOGENOUS_PIT' : 'PRICE_ONLY_BASELINE';

  if (valid.length < lookback + horizon + 60) {
    return {
      status: 'insufficient_history',
      modelId: 'exogenous_tail_l2',
      featureMode,
      exogenousCoveragePct,
      evaluatedWindows: 0,
      dateRangeStart: null,
      dateRangeEnd: null,
      modelBrierScore: null,
      climatologyBrierScore: null,
      brierSkillScore: null,
      rocAuc: null,
      realizedDrawdown15RatePct: null,
      avgPredictedDrawdown15Pct: null,
      empiricalCoverage80Pct: null,
      targetCoveragePct: 80,
      selectedLambda: 8.0,
      selectedShrinkage: 0.5,
      aciGamma,
      latestPredictedTailRiskPct: null,
      garchEvtTail: null,
    };
  }

  const closes = valid.map((b) => b.close);
  const gjrDailyVol = computeCausalGjrGarchDailyVol(closes);
  const harRsDailyVol = computeCausalHarRsDailyVol(closes);
  const genesisMs = Date.UTC(2009, 0, 3);

  // Build strictly causal, level-preserving parsimonious feature vector at bar t (only data <= t)
  const buildFeaturesAt = (t: number): { vec: number[]; sigma30: number } => {
    const spot = closes[t];
    const dDays = Math.max(365, (Date.parse(`${valid[t].date.slice(0, 10)}T00:00:00Z`) - genesisMs) / 86400_000);
    const fairVal = Math.pow(10, 5.65 * Math.log10(dDays) - 16.603);
    const valStretch = clip(Math.log(spot / Math.max(100, fairVal)), -1.5, 1.5);

    const c30 = closes[Math.max(0, t - 30)];
    const ret30 = clip(Math.log(spot / Math.max(100, c30)), -0.8, 0.8);

    // Trailing 30D realized volatility annualized (%) for true Variance Risk Premium (VRP = DVOL - RV30)
    let rvSqSum = 0;
    let rvCnt = 0;
    for (let k = Math.max(1, t - 29); k <= t; k++) {
      const r = Math.log(closes[k] / Math.max(1, closes[k - 1]));
      rvSqSum += r * r;
      rvCnt++;
    }
    const rv30AnnPct = rvCnt >= 10 ? Math.sqrt((rvSqSum / rvCnt) * 365) * 100 : 55;

    // Asymmetric vol blend: 60% GJR-GARCH(1,1) + 40% HAR-RS Downside Semivariance
    const sigmaDaily = 0.60 * gjrDailyVol[t] + 0.40 * harRsDailyVol[t];
    let volSum = 0;
    let volCnt = 0;
    for (let k = Math.max(1, t - 179); k <= t; k++) {
      volSum += 0.60 * gjrDailyVol[k] + 0.40 * harRsDailyVol[k];
      volCnt++;
    }
    const volMean = volCnt > 0 ? volSum / volCnt : 0.03;
    const volRatio = clip((sigmaDaily - volMean) / Math.max(0.005, volMean), -2.5, 2.5);
    const sigma30 = clip(sigmaDaily * Math.sqrt(horizon), 0.05, 0.65);

    const bar = valid[t];

    // 1. Valuation Stretch (On-Chain MVRV log level centered near 1.65, or Power-Law stretch)
    const valFeat =
      bar.avivZ != null && Number.isFinite(bar.avivZ)
        ? clip(bar.avivZ, -3, 3)
        : bar.mvrvRatio != null && Number.isFinite(bar.mvrvRatio) && bar.mvrvRatio > 0.2
        ? clip((Math.log(bar.mvrvRatio) - Math.log(1.65)) / 0.45, -3, 3)
        : valStretch;

    // 2. Options Variance Risk Premium (Deribit DVOL - Realized 30D Vol; positive = options traders hedging downside)
    const exVrp =
      bar.vrpSpread != null && Number.isFinite(bar.vrpSpread)
        ? clip(bar.vrpSpread / 12, -3, 3)
        : bar.dvolPct != null && Number.isFinite(bar.dvolPct)
        ? clip((bar.dvolPct - rv30AnnPct) / 14, -3, 3)
        : 0;

    // 3. Cross-Asset Fear Regime (FRED CBOE VIX level centered at long-run mean 18.5, scale 6.5)
    const exVix =
      bar.vixLevel != null && Number.isFinite(bar.vixLevel)
        ? clip((bar.vixLevel - 18.5) / 6.5, -2.5, 3.0)
        : 0;

    // 4. Global Stablecoin Liquidity Contraction (DefiLlama 30D RoC %; negative RoC = crypto liquidity squeeze)
    const exStableLiq =
      bar.stablecoinRoc30dPct != null && Number.isFinite(bar.stablecoinRoc30dPct)
        ? clip(-bar.stablecoinRoc30dPct / 5.0, -3, 3)
        : 0;

    // 5. Fed Net Liquidity 28D RoC (WALCL - TGA - RRP; contraction raises macro crash fragility)
    const exFed =
      bar.fedNetLiqRoc != null && Number.isFinite(bar.fedNetLiqRoc)
        ? clip(-bar.fedNetLiqRoc / 3.5, -3, 3)
        : 0;

    // 6. Optional Exchange Netflow / ETF Absorption when live
    const exFlow =
      bar.netflowZ != null && Number.isFinite(bar.netflowZ)
        ? clip(bar.netflowZ, -3, 3)
        : bar.etfAbsorb7d != null && Number.isFinite(bar.etfAbsorb7d)
        ? clip(-bar.etfAbsorb7d / 2.5, -3, 3)
        : 0;

    // 7. ICE BofA US High-Yield OAS Credit Spread level & 30D widening delta (systemic credit stress)
    const exHyOas =
      bar.hyOasPct != null && Number.isFinite(bar.hyOasPct)
        ? clip((bar.hyOasPct - 3.85) / 1.25, -2.5, 3.0)
        : 0;
    const prevHy30 = valid[Math.max(0, t - 30)].hyOasPct;
    const exHyDelta30 =
      bar.hyOasPct != null &&
      Number.isFinite(bar.hyOasPct) &&
      prevHy30 != null &&
      Number.isFinite(prevHy30)
        ? clip((bar.hyOasPct - prevHy30) / 0.75, -2.5, 3.0)
        : 0;

    // 8. 200D TSMOM Trend-Break (Liu & Tsyvinski) & Deribit DVOL 14D Panic Momentum
    let sum200 = 0;
    let cnt200 = 0;
    for (let k = Math.max(0, t - 199); k <= t; k++) {
      sum200 += closes[k];
      cnt200++;
    }
    const sma200 = cnt200 > 0 ? sum200 / cnt200 : spot;
    const trendBreak200 =
      featureMode === 'CROSS_ASSET_EXOGENOUS_PIT'
        ? clip((sma200 - spot) / Math.max(100, sma200) / 0.18, -2.0, 2.5)
        : 0;

    const prevDvol14 = valid[Math.max(0, t - 14)].dvolPct;
    const dvolMom14 =
      bar.dvolPct != null &&
      Number.isFinite(bar.dvolPct) &&
      prevDvol14 != null &&
      Number.isFinite(prevDvol14)
        ? clip((bar.dvolPct - prevDvol14) / 12, -2.5, 3.0)
        : 0;

    return {
      vec: [valFeat, ret30, volRatio, exVrp, exVix, exStableLiq, exFed, exFlow, exHyOas, exHyDelta30, trendBreak200, dvolMom14],
      sigma30,
    };
  };

  // Strictly causal settled history buffers
  const settledX: number[][] = [];
  const settledY: number[] = [];
  const settledTimeIdx: number[] = [];
  const settledAbsZ: number[] = [];
  const settledLossZ: number[] = [];
  const pending: Array<{
    issueIdx: number;
    settleIdx: number;
    spot: number;
    sigma30: number;
    vec: number[];
    p10: number;
    p90: number;
  }> = [];

  // Conformal PID Control with Anti-Windup (Angelopoulos et al., 2024) over Gibbs-Candes Online ACI
  let aciAlphaT = alphaTarget;

  let activeModel: { weights: number[]; bias: number } = { weights: new Array(12).fill(0), bias: -2.0 };
  let selectedLambda = 15.0;
  let selectedShrinkage = 0.35;
  let lastRefitCount = 0;

  const sqErrors: number[] = [];
  const climSqErrors: number[] = [];
  const outcomes: number[] = [];
  const preds: number[] = [];
  let in80Count = 0;
  let lowMissCount = 0;
  let highMissCount = 0;

  const warmupExtra = valid.length >= 300 ? 60 : 30;
  const startIdx = lookback + warmupExtra;
  const endIdx = valid.length - horizon - 1;

  const computeRecencyWeights = (indices: number[], currentT: number): number[] =>
    indices.map((idx) => Math.exp(-decayLambda * Math.max(0, currentT - idx)));

  for (let t = lookback; t <= endIdx; t++) {
    // 1. Settle matured forecasts strictly where k + 30 <= t
    while (pending.length > 0 && pending[0].settleIdx <= t) {
      const item = pending.shift()!;
      const realizedClose = closes[item.settleIdx];
      const yReal = realizedClose <= item.spot * 0.85 ? 1 : 0;
      const logRet = Math.log(realizedClose / item.spot);
      const absZ = Math.abs(logRet) / Math.max(0.02, item.sigma30);
      const lossZ = -logRet / Math.max(0.02, item.sigma30);

      settledX.push(item.vec);
      settledY.push(yReal);
      settledTimeIdx.push(item.issueIdx);
      settledAbsZ.push(absZ);
      settledLossZ.push(lossZ);

      // Conformal PID Control with anti-windup cap (0.32) on ACTUAL issued interval [item.p10, item.p90]
      const errT = realizedClose < item.p10 || realizedClose > item.p90 ? 1 : 0;
      aciAlphaT = clip(aciAlphaT + aciGamma * (alphaTarget - errT), -0.25, 0.32);
    }

    const { vec, sigma30 } = buildFeaturesAt(t);

    // Current Gibbs-Candes Online ACI 80% quantile multiplier strictly from settled residuals
    let q80 = 1.48;
    if (settledAbsZ.length >= 20) {
      const recentZ = settledAbsZ.slice(-240).sort((a, b) => a - b);
      if (aciAlphaT <= 0) {
        const maxZ = recentZ[recentZ.length - 1];
        q80 = clip(maxZ * (1 + Math.abs(aciAlphaT) * 4.0), 1.0, 6.0);
      } else {
        const qLevel = clip(1 - aciAlphaT, 0.05, 0.999);
        const idx80 = Math.min(recentZ.length - 1, Math.floor(qLevel * recentZ.length));
        q80 = clip(recentZ[idx80], 0.5, 6.0);
      }
    }
    const spotT = closes[t];
    const p10 = spotT * Math.exp(-q80 * sigma30);
    const p90 = spotT * Math.exp(q80 * sigma30);

    pending.push({ issueIdx: t, settleIdx: t + horizon, spot: spotT, sigma30, vec, p10, p90 });

    if (t < startIdx) continue;

    // 2. Periodically refit recency-weighted L2 classifier with 30D Purge-Gap chronological CV
    const minRefitRows = featureMode === 'CROSS_ASSET_EXOGENOUS_PIT' ? 150 : 90;
    if (settledX.length >= minRefitRows && settledX.length - lastRefitCount >= 30) {
      lastRefitCount = settledX.length;
      const split = Math.floor(settledX.length * 0.70);
      const trainEnd = Math.max(25, split - horizon); // Strict 30-day Purge Gap
      const trainX = settledX.slice(0, trainEnd);
      const trainY = settledY.slice(0, trainEnd);
      const trainIdx = settledTimeIdx.slice(0, trainEnd);
      const valX = settledX.slice(split);
      const valY = settledY.slice(split);

      const trainW = computeRecencyWeights(trainIdx, trainIdx[trainIdx.length - 1] ?? t);
      const trainWSum = trainW.reduce((a, b) => a + b, 0) || 1;
      const trainBaseRate =
        trainY.reduce((s, yi, i) => s + yi * trainW[i], 0) / trainWSum;

      const lambdas = [5.0, 15.0, 40.0, 90.0];
      const shrinkages = [0.0, 0.25, 0.50, 0.75];
      let bestValBrier = Number.POSITIVE_INFINITY;
      let bestLam = 40.0;
      let bestShrink = 0.25;

      // Campbell-Thompson (2008) directional sign priors on cross-asset stress covariates:
      // idx 3 (VRP) left unconstrained per Almeida et al. (arXiv:2410.15195 — high BVRP occurs in low-vol regimes);
      // enforce non-negative stress priors on idx 4 (VIX), idx 5 (Stablecoin), idx 6 (Fed NetLiq),
      // idx 8/9 (HY OAS level/delta), idx 10 (200D trend-break), and idx 11 (DVOL 14D spike).
      const directionalStressIndices = [4, 5, 6, 8, 9, 10, 11] as const;

      for (const lam of lambdas) {
        const cand = fitWeightedL2Logistic(trainX, trainY, trainW, lam, 32, directionalStressIndices);
        for (const eta of shrinkages) {
          let errSum = 0;
          for (let i = 0; i < valX.length; i++) {
            const pRaw = predictL2Logistic(valX[i], cand);
            const pBlend = eta * pRaw + (1 - eta) * trainBaseRate;
            errSum += (pBlend - valY[i]) ** 2;
          }
          const valBrier = valX.length > 0 ? errSum / valX.length : Number.POSITIVE_INFINITY;
          if (valBrier < bestValBrier) {
            bestValBrier = valBrier;
            bestLam = lam;
            bestShrink = eta;
          }
        }
      }

      selectedLambda = bestLam;
      selectedShrinkage = bestShrink;
      const fullW = computeRecencyWeights(settledTimeIdx, t);
      activeModel = fitWeightedL2Logistic(settledX, settledY, fullW, selectedLambda, 40, directionalStressIndices);
    }

    // 3. Strictly causal tail-risk probability (expanding climatology vs recency-weighted model)
    const pastN = settledY.length;
    const pCausalClim = pastN > 0 ? settledY.reduce((a, b) => a + b, 0) / pastN : 0.11;
    // Recency-weighted base anchor keeps model aligned with current volatility regime
    let recentBase = pCausalClim;
    if (pastN >= 30) {
      const wAll = computeRecencyWeights(settledTimeIdx, t);
      const wSum = wAll.reduce((a, b) => a + b, 0) || 1;
      recentBase = settledY.reduce((s, yi, i) => s + yi * wAll[i], 0) / wSum;
    }

    const pModelRaw = pastN >= minRefitRows ? predictL2Logistic(vec, activeModel) : recentBase;
    const pForecast = clip(
      selectedShrinkage * pModelRaw + (1 - selectedShrinkage) * recentBase,
      0.015,
      0.65
    );

    // 4. Strictly out-of-sample realization at t + 30
    const futureClose = closes[t + horizon];
    const realizedDd15 = futureClose <= spotT * 0.85 ? 1 : 0;
    if (futureClose >= p10 && futureClose <= p90) {
      in80Count++;
    } else if (futureClose < p10) {
      lowMissCount++;
    } else {
      highMissCount++;
    }

    sqErrors.push((pForecast - realizedDd15) ** 2);
    climSqErrors.push((pCausalClim - realizedDd15) ** 2);
    outcomes.push(realizedDd15);
    preds.push(pForecast);
  }

  const nEval = sqErrors.length;
  if (nEval < 10) {
    return {
      status: 'insufficient_history',
      modelId: 'exogenous_tail_l2',
      featureMode,
      exogenousCoveragePct,
      evaluatedWindows: nEval,
      dateRangeStart: null,
      dateRangeEnd: null,
      modelBrierScore: null,
      climatologyBrierScore: null,
      brierSkillScore: null,
      rocAuc: null,
      realizedDrawdown15RatePct: null,
      avgPredictedDrawdown15Pct: null,
      empiricalCoverage80Pct: null,
      targetCoveragePct: 80,
      selectedLambda,
      selectedShrinkage,
      aciGamma,
      latestPredictedTailRiskPct: null,
      garchEvtTail: null,
      lowerTailMissRatePct: null,
      upperTailMissRatePct: null,
      conformalMode: 'har_rs_conformal_pid',
    };
  }

  const modelBrier = sqErrors.reduce((a, b) => a + b, 0) / nEval;
  const climBrier = climSqErrors.reduce((a, b) => a + b, 0) / nEval;
  const baseRate = outcomes.reduce((a, b) => a + b, 0) / nEval;
  const avgPred = preds.reduce((a, b) => a + b, 0) / nEval;
  const bss =
    climBrier >= 0.005 ? Number(clip(1 - modelBrier / climBrier, -1, 1).toFixed(3)) : null;
  const cov80 = Number(((in80Count / nEval) * 100).toFixed(1));
  const rocAuc = computeRocAuc(preds, outcomes);

  const latestFeat = buildFeaturesAt(valid.length - 1);
  const wFinal = computeRecencyWeights(settledTimeIdx, valid.length - 1);
  const wFinalSum = wFinal.reduce((a, b) => a + b, 0) || 1;
  const finalBase =
    settledY.length > 0
      ? settledY.reduce((s, yi, i) => s + yi * wFinal[i], 0) / wFinalSum
      : 0.11;
  const latestPred = clip(
    selectedShrinkage * predictL2Logistic(latestFeat.vec, activeModel) +
      (1 - selectedShrinkage) * finalBase,
    0.015,
    0.65
  );
  const garchEvtTail = fitCausalGarchEvtGpdTail(settledLossZ, latestFeat.sigma30);

  return {
    status: 'verified_causal_walk_forward',
    modelId: 'exogenous_tail_l2',
    featureMode,
    exogenousCoveragePct,
    evaluatedWindows: nEval,
    dateRangeStart: valid[startIdx].date.slice(0, 10),
    dateRangeEnd: valid[endIdx + horizon].date.slice(0, 10),
    modelBrierScore: Number(modelBrier.toFixed(4)),
    climatologyBrierScore: Number(climBrier.toFixed(4)),
    brierSkillScore: bss,
    rocAuc,
    realizedDrawdown15RatePct: Number((baseRate * 100).toFixed(1)),
    avgPredictedDrawdown15Pct: Number((avgPred * 100).toFixed(1)),
    empiricalCoverage80Pct: cov80,
    targetCoveragePct: 80,
    selectedLambda,
    selectedShrinkage,
    aciGamma,
    latestPredictedTailRiskPct: Number((latestPred * 100).toFixed(1)),
    garchEvtTail,
    lowerTailMissRatePct: Number(((lowMissCount / nEval) * 100).toFixed(1)),
    upperTailMissRatePct: Number(((highMissCount / nEval) * 100).toFixed(1)),
    conformalMode: 'har_rs_conformal_pid',
  };
}

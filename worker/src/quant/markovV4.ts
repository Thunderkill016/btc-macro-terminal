/**
 * Pure deterministic quantitative engine for Atoryn v4:
 * - 1H EWMA volatility (RiskMetrics lambda=0.94)
 * - 3-state underflow-safe Bayesian Gaussian HMM filter (DOWN / RANGE / UP)
 * - 3 pre-trade execution gates (trend conviction, no volatility shock, cost edge)
 */

export type MarkovStateV4 = 'DOWN' | 'RANGE' | 'UP';

export interface MarkovProbsV4 {
  down: number;
  range: number;
  up: number;
}

export interface MarkovParamsV4 {
  version: string;
  states: ['DOWN', 'RANGE', 'UP'];
  mu: [number, number, number];
  sigma: [number, number, number];
  transition: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  probThreshold: number;
  sampleBars?: number;
  source?: string;
  calibratedAtUtc?: string;
}

export interface EwmaVolResultV4 {
  sigma1h: number;
  sigmaAnn: number;
  volShockRatio: number;
  barZscore: number;
  lastLogReturn: number;
  return1hPct: number;
  return4hPct: number;
}

export interface PreTradeGateInputV4 {
  markovProbs: MarkovProbsV4;
  probThreshold: number;
  volShockRatio: number;
  barZscore: number;
  expectedMoveBps: number;
  roundtripFeeBps?: number;
  estFundingBps?: number;
}

export interface PreTradeGateResultV4 {
  passCount: number;
  total: 3;
  gates: {
    trend: boolean;
    noShock: boolean;
    costEdge: boolean;
  };
}

// Calibrated by @quant-lab on 960 live OKX V5 BTC-USDT-SWAP 1H closed bars.
export const DEFAULT_MARKOV_PARAMS_V4: MarkovParamsV4 = {
  version: 'v4.0',
  states: ['DOWN', 'RANGE', 'UP'],
  mu: [-0.004022, -0.00012, 0.002844],
  sigma: [0.017659, 0.003631, 0.009643],
  transition: [
    [0.903365, 0.079066, 0.017569],
    [0.015722, 0.89371, 0.090568],
    [0.000009, 0.208167, 0.791824],
  ],
  probThreshold: 0.58,
  sampleBars: 960,
  source: 'okx_v5_btc_usdt_swap_1h',
  calibratedAtUtc: '2026-12-29T03:26:40Z',
};

const MIN_PROB = 1e-12;
const MIN_SIGMA = 0.0015;
const HOURS_PER_YEAR = 8760;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Computes 1H EWMA volatility metrics from chronological (oldest -> newest) closed candle prices.
 */
export function computeEwmaVol1h(closes: number[], lambda = 0.94): EwmaVolResultV4 {
  const clean = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (clean.length < 2) {
    return {
      sigma1h: 0,
      sigmaAnn: 0,
      volShockRatio: 1,
      barZscore: 0,
      lastLogReturn: 0,
      return1hPct: 0,
      return4hPct: 0,
    };
  }

  const clampedLambda = Math.min(0.999, Math.max(0.5, lambda));
  const returns: number[] = [];
  for (let i = 1; i < clean.length; i++) {
    returns.push(Math.log(clean[i] / clean[i - 1]));
  }

  const seedCount = Math.min(24, returns.length);
  let seedVar = 0;
  for (let i = 0; i < seedCount; i++) {
    seedVar += returns[i] * returns[i];
  }
  let variance = Math.max(1e-10, seedVar / seedCount);

  const sigmaSeries: number[] = [];
  let prevSigma = Math.sqrt(variance);
  for (let i = 0; i < returns.length; i++) {
    const r = returns[i];
    if (i === returns.length - 1) {
      prevSigma = Math.sqrt(variance);
    }
    variance = clampedLambda * variance + (1 - clampedLambda) * r * r;
    sigmaSeries.push(Math.sqrt(Math.max(1e-10, variance)));
  }

  const lastLogReturn = returns[returns.length - 1];
  const sigma1h = sigmaSeries[sigmaSeries.length - 1];
  const sigmaAnn = sigma1h * Math.sqrt(HOURS_PER_YEAR);

  const baselineSlice = sigmaSeries.length > 1
    ? sigmaSeries.slice(Math.max(0, sigmaSeries.length - 169), sigmaSeries.length - 1)
    : sigmaSeries;
  const medianSigma = median(baselineSlice);
  const volShockRatio = medianSigma > 0 ? sigma1h / medianSigma : 1;
  const barZscore = prevSigma > 0 ? Math.abs(lastLogReturn) / prevSigma : 0;

  const lastClose = clean[clean.length - 1];
  const prevClose = clean[clean.length - 2];
  const return1hPct = ((lastClose / prevClose) - 1) * 100;
  const return4hPct =
    clean.length >= 5 ? ((lastClose / clean[clean.length - 5]) - 1) * 100 : 0;

  return {
    sigma1h,
    sigmaAnn,
    volShockRatio,
    barZscore,
    lastLogReturn,
    return1hPct,
    return4hPct,
  };
}

/**
 * Single underflow-safe Bayesian HMM filter update step in log space.
 */
export function updateBayesianMarkov(
  prevProbs: MarkovProbsV4,
  logReturn: number,
  params: MarkovParamsV4 = DEFAULT_MARKOV_PARAMS_V4
): { probs: MarkovProbsV4; state: MarkovStateV4 } {
  const safeR = Number.isFinite(logReturn) ? logReturn : 0;
  const pPrev: [number, number, number] = [
    Math.max(MIN_PROB, Number.isFinite(prevProbs.down) ? prevProbs.down : 1 / 3),
    Math.max(MIN_PROB, Number.isFinite(prevProbs.range) ? prevProbs.range : 1 / 3),
    Math.max(MIN_PROB, Number.isFinite(prevProbs.up) ? prevProbs.up : 1 / 3),
  ];
  const prevSum = pPrev[0] + pPrev[1] + pPrev[2];
  pPrev[0] /= prevSum;
  pPrev[1] /= prevSum;
  pPrev[2] /= prevSum;

  const sigmaDown = Math.max(MIN_SIGMA, Number.isFinite(params.sigma[0]) ? params.sigma[0] : 0.005);
  const sigmaUp = Math.max(MIN_SIGMA, Number.isFinite(params.sigma[2]) ? params.sigma[2] : 0.005);
  const isLargePositiveShock = safeR > 2 * sigmaUp;
  const isLargeNegativeShock = safeR < -2 * sigmaDown;
  const symShockSigma = Math.max(sigmaDown, sigmaUp);

  const logUnnorm: [number, number, number] = [0, 0, 0];
  for (let j = 0; j < 3; j++) {
    let pred = 0;
    for (let i = 0; i < 3; i++) {
      const trans = Number.isFinite(params.transition[i]?.[j]) ? params.transition[i][j] : 1 / 3;
      pred += pPrev[i] * Math.max(0, trans);
    }
    const mu = Number.isFinite(params.mu[j]) ? params.mu[j] : 0;
    const rawSigma = Math.max(MIN_SIGMA, Number.isFinite(params.sigma[j]) ? params.sigma[j] : 0.005);
    // On extreme directional moves (|r| > 2*sigma of matching direction), evaluate BOTH
    // directional states on a symmetric shock scale so wider DOWN variance cannot invert
    // an extreme +5%/1h rally into DOWN (and symmetrically -5%/1h into UP).
    const sigma =
      (j === 0 || j === 2) && (isLargePositiveShock || isLargeNegativeShock)
        ? symShockSigma
        : rawSigma;
    const z = (safeR - mu) / sigma;
    const logLik = -Math.log(sigma) - 0.5 * z * z;
    logUnnorm[j] = Math.log(Math.max(MIN_PROB, pred)) + logLik;
  }

  const maxLog = Math.max(logUnnorm[0], logUnnorm[1], logUnnorm[2]);
  const w0 = Math.max(MIN_PROB, Math.exp(logUnnorm[0] - maxLog));
  const w1 = Math.max(MIN_PROB, Math.exp(logUnnorm[1] - maxLog));
  const w2 = Math.max(MIN_PROB, Math.exp(logUnnorm[2] - maxLog));
  const sumW = w0 + w1 + w2;

  const probs: MarkovProbsV4 = {
    down: w0 / sumW,
    range: w1 / sumW,
    up: w2 / sumW,
  };

  let state: MarkovStateV4 = 'RANGE';
  if (probs.up >= probs.down && probs.up >= probs.range) state = 'UP';
  else if (probs.down >= probs.up && probs.down >= probs.range) state = 'DOWN';

  return { probs, state };
}

/**
 * Runs the Bayesian HMM filter forward over a chronological series of closes.
 */
export function runMarkovFilterSeries(
  closes: number[],
  params: MarkovParamsV4 = DEFAULT_MARKOV_PARAMS_V4,
  initialProbs: MarkovProbsV4 = { down: 1 / 3, range: 1 / 3, up: 1 / 3 }
): { probs: MarkovProbsV4; state: MarkovStateV4 } {
  const clean = closes.filter((c) => Number.isFinite(c) && c > 0);
  if (clean.length < 2) {
    return { probs: { ...initialProbs }, state: 'RANGE' };
  }
  let cur = { probs: { ...initialProbs }, state: 'RANGE' as MarkovStateV4 };
  for (let i = 1; i < clean.length; i++) {
    const r = Math.log(clean[i] / clean[i - 1]);
    cur = updateBayesianMarkov(cur.probs, r, params);
  }
  return cur;
}

/**
 * Evaluates the 3 Atoryn v4 pre-trade execution gates.
 */
export function evaluatePreTradeGates(input: PreTradeGateInputV4): PreTradeGateResultV4 {
  const roundtripFeeBps = input.roundtripFeeBps ?? 10;
  const estFundingBps = input.estFundingBps ?? 1;

  const directionalProb = Math.max(
    Number.isFinite(input.markovProbs.up) ? input.markovProbs.up : 0,
    Number.isFinite(input.markovProbs.down) ? input.markovProbs.down : 0
  );
  const trend = directionalProb >= input.probThreshold;
  const noShock =
    Number.isFinite(input.volShockRatio) &&
    Number.isFinite(input.barZscore) &&
    input.volShockRatio < 2.5 &&
    input.barZscore < 3.0;
  const minRequiredEdgeBps = Math.max(30, 2.5 * (roundtripFeeBps + estFundingBps));
  const costEdge = Number.isFinite(input.expectedMoveBps) && input.expectedMoveBps >= minRequiredEdgeBps;

  const passCount = (trend ? 1 : 0) + (noShock ? 1 : 0) + (costEdge ? 1 : 0);
  return {
    passCount,
    total: 3,
    gates: { trend, noShock, costEdge },
  };
}

/**
 * Validates MarkovParamsV4 payload including probability simplex row sums.
 */
export function validateMarkovParamsV4(
  raw: unknown
): { ok: true; params: MarkovParamsV4 } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Payload must be a JSON object' };
  }
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.version === 'string' && obj.version.trim() ? obj.version.trim() : 'v4.0';

  if (
    !Array.isArray(obj.states) ||
    obj.states.length !== 3 ||
    obj.states[0] !== 'DOWN' ||
    obj.states[1] !== 'RANGE' ||
    obj.states[2] !== 'UP'
  ) {
    return { ok: false, error: 'states must be ["DOWN","RANGE","UP"]' };
  }

  if (
    !Array.isArray(obj.mu) ||
    obj.mu.length !== 3 ||
    !obj.mu.every((v) => typeof v === 'number' && Number.isFinite(v))
  ) {
    return { ok: false, error: 'mu must be 3 finite numbers' };
  }

  if (
    !Array.isArray(obj.sigma) ||
    obj.sigma.length !== 3 ||
    !obj.sigma.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0)
  ) {
    return { ok: false, error: 'sigma must be 3 positive finite numbers' };
  }

  if (!Array.isArray(obj.transition) || obj.transition.length !== 3) {
    return { ok: false, error: 'transition must be a 3x3 matrix' };
  }
  const transition: number[][] = [];
  for (let i = 0; i < 3; i++) {
    const row = obj.transition[i];
    if (
      !Array.isArray(row) ||
      row.length !== 3 ||
      !row.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)
    ) {
      return { ok: false, error: `transition[${i}] must contain 3 probabilities in [0, 1]` };
    }
    const rowSum = row[0] + row[1] + row[2];
    if (Math.abs(rowSum - 1) > 0.01) {
      return { ok: false, error: `transition[${i}] must sum to 1 (got ${rowSum.toFixed(6)})` };
    }
    transition.push([row[0] / rowSum, row[1] / rowSum, row[2] / rowSum]);
  }

  if (
    typeof obj.probThreshold !== 'number' ||
    !Number.isFinite(obj.probThreshold) ||
    obj.probThreshold <= 0 ||
    obj.probThreshold >= 1
  ) {
    return { ok: false, error: 'probThreshold must be a finite number in (0, 1)' };
  }

  return {
    ok: true,
    params: {
      version,
      states: ['DOWN', 'RANGE', 'UP'],
      mu: [obj.mu[0], obj.mu[1], obj.mu[2]],
      sigma: [obj.sigma[0], obj.sigma[1], obj.sigma[2]],
      transition: [
        [transition[0][0], transition[0][1], transition[0][2]],
        [transition[1][0], transition[1][1], transition[1][2]],
        [transition[2][0], transition[2][1], transition[2][2]],
      ],
      probThreshold: obj.probThreshold,
      ...(typeof obj.sampleBars === 'number' && Number.isFinite(obj.sampleBars)
        ? { sampleBars: Math.floor(obj.sampleBars) }
        : {}),
      ...(typeof obj.source === 'string' && obj.source.trim() ? { source: obj.source.trim() } : {}),
      ...(typeof obj.calibratedAtUtc === 'string' && obj.calibratedAtUtc.trim()
        ? { calibratedAtUtc: obj.calibratedAtUtc.trim() }
        : {}),
    },
  };
}

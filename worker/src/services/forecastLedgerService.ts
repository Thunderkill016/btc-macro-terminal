import { fetchJsonSafe } from './edgeHttpHelpers';
import { computeCanonicalForwardBand } from '../../../src/domain/quant/canonicalForwardBand';

export interface QuantileBand {
  // Optional on historical records. Never synthesize missing quantiles on read.
  p10?: number;
  p90?: number;
  p5: number;
  p15: number;
  p50: number;
  p85: number;
  p95: number;
}

export interface ForecastEventsPayload {
  pCloseBelow200w30D: number;
  pDrawdownOver15Pct30D: number;
  pReturnOver20Pct90D: number | null;
  appliedMultiplier?: number | null;
  gateState?: string | null;
  calibrationStatus?: 'uncalibrated_omitted';
  forwardBandModel?: 'rw_student_t_calibrated';
}

export interface EdgeForecastLedgerEntry {
  index: number;
  dateUtc: string;
  timestampUtc: string;
  modelVerHash: string;
  prevEntryHash: string;
  entryHash: string;
  currentPrice: number;
  dvol: number;
  confluenceScore: number;
  calibratedProb90D: number;
  brierSkillScore: number;
  quantiles30D: QuantileBand;
  quantiles90D: QuantileBand;
  events: ForecastEventsPayload;
  hashVerified?: boolean;
}

export const GENESIS_HASH_HEX = '0'.repeat(64);
export const CANONICAL_MODEL_VER = 'v6.7-rw-hardgate-sha256';

/**
 * Genuine WebCrypto SHA-256 digest (64-char lowercase hex).
 */
export async function computeSha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Deterministic pairwise SHA-256 Merkle Root over ordered entry hashes (`SHA256(left + ":" + right)`).
 * Byte-identical to `src/domain/quant/modernForecastModels.ts#computeMerkleRootSha256` for zero-trust client verification.
 */
export async function computeMerkleRootSha256(leafHashes: string[]): Promise<string> {
  if (!leafHashes || leafHashes.length === 0) {
    return GENESIS_HASH_HEX;
  }
  let level = [...leafHashes];
  if (level.length === 1) {
    return computeSha256Hex(`${level[0]}:${level[0]}`);
  }
  while (level.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(await computeSha256Hex(`${left}:${right}`));
    }
    level = next;
  }
  return level[0];
}

export function buildCanonicalLedgerPayload(params: {
  index: number;
  timestampUtc: string;
  modelVerHash: string;
  prevEntryHash: string;
  currentPrice: number;
  dvol: number;
  confluenceScore: number;
  calibratedProb90D: number;
  brierSkillScore: number;
  quantiles30D: QuantileBand;
  quantiles90D: QuantileBand;
  events: ForecastEventsPayload;
}): string {
  return JSON.stringify({
    index: params.index,
    time: params.timestampUtc,
    ver: params.modelVerHash,
    prev: params.prevEntryHash,
    price: Number(params.currentPrice.toFixed(2)),
    dvol: Number(params.dvol.toFixed(2)),
    score: Number(params.confluenceScore.toFixed(1)),
    p90: Number(params.calibratedProb90D.toFixed(3)),
    bss: Number(params.brierSkillScore.toFixed(3)),
    q30: params.quantiles30D,
    q90: params.quantiles90D,
    ev: params.events,
  });
}

function buildQuantilesForSpot(spot: number, dvol: number, horizonDays: number): QuantileBand {
  const b = computeCanonicalForwardBand({
    spotUsd: spot,
    annualVolPct: dvol,
    horizonDays,
  });
  return {
    p5: b.p5,
    p10: b.p10,
    p90: b.p90,
    p15: b.p15,
    p50: b.p50,
    p85: b.p85,
    p95: b.p95,
  };
}

// Match a D1 snapshot only on its UTC target date and after the full horizon.
// created_at is a database timestamp, not independent proof of publication.
export function issuedBeforeTarget(row: { timestamp_utc: string; date_utc: string; created_at?: number },
    target: { timestamp_utc: string; date_utc: string; created_at?: number }, now: number, h: number) {
  const issued = Date.parse(row.timestamp_utc);
  const due = issued + h * 86400000;
  const observed = Date.parse(target.timestamp_utc);
  if (!Number.isFinite(due) || !Number.isFinite(observed) || !row.created_at || !target.created_at) return false;
  const day = (ms: number) => new Date(ms).toISOString().slice(0,10);
  return day(issued) === row.date_utc && day(due) === target.date_utc && day(observed) === target.date_utc &&
    issued <= row.created_at && day(row.created_at) === row.date_utc && row.created_at < due &&
    observed >= due && observed <= target.created_at && target.created_at <= now;
}

async function recordMatchesHash(r: ForecastLedgerDbRow) {
  const canonical = buildCanonicalLedgerPayload({
    index: r.idx, timestampUtc: r.timestamp_utc, modelVerHash: r.model_ver_hash,
    prevEntryHash: r.prev_entry_hash, currentPrice: r.spot_price, dvol: r.dvol,
    confluenceScore: r.confluence_score, calibratedProb90D: r.calibrated_prob_90d,
    brierSkillScore: r.brier_skill_score, quantiles30D: JSON.parse(r.quantiles_30d_json),
    quantiles90D: JSON.parse(r.quantiles_90d_json), events: JSON.parse(r.events_json),
  });
  return await computeSha256Hex(canonical) === r.entry_hash;
}

interface ForecastLedgerDbRow {
  created_at?: number;
  idx: number;
  date_utc: string;
  timestamp_utc: string;
  model_ver_hash: string;
  prev_entry_hash: string;
  entry_hash: string;
  spot_price: number;
  dvol: number;
  confluence_score: number;
  calibrated_prob_90d: number;
  brier_skill_score: number;
  quantiles_30d_json: string;
  quantiles_90d_json: string;
  events_json: string;
}

/**
 * Minimal structural subset of Cloudflare's D1Database used by the ledger.
 * Kept structural so this module also type-checks under the browser/Vitest tsconfig.
 */
export interface LedgerD1Like {
  prepare(query: string): {
    bind(...values: unknown[]): { run(): Promise<unknown> };
    run(): Promise<unknown>;
    all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  };
}

export interface WalkForwardBrierAudit {
  status: 'verified_causal_walk_forward' | 'insufficient_history';
  isCausalZeroLookahead: true;
  horizonDays: 30;
  evaluatedWindows: number;
  effectiveIndependentSamples?: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  modelBrierScore: number | null;
  climatologyBrierScore: number | null;
  brierSkillScore: number | null;
  bssCi95Low?: number | null;
  bssCi95High?: number | null;
  isBssStatisticallySignificant?: boolean;
  realizedDrawdown15RatePct: number | null;
  avgPredictedDrawdown15Pct: number | null;
  empiricalCoverage80Pct: number | null;
  targetCoveragePct: 80;
  coverageGapPct: number | null;
  dataSource: string;
  computedAtUtc: string;
  methodologyVi: string;
  methodologyEn: string;
}

/**
 * Strictly causal (zero-lookahead) 30-day rolling walk-forward probabilistic audit
 * with Online Adaptive Conformal Inference (ACI) + Student-t fat-tail calibration.
 * At each historical day `t`, uses ONLY data available on or before `t` (settled
 * outcomes with `k + 30 <= t` and trailing 30D realized volatility):
 *  1) P(Close[t+30] <= 0.85 * Close[t]) — scored via out-of-sample Brier Score & BSS
 *  2) Adaptive Conformal 80% CI [P10, P90] — scored via empirical hit-rate vs 80% target
 */
export function computeCausalWalkForwardBrierAudit(
  dailyClosesAsc: Array<{ date: string; close: number }>,
  dataSource = 'CoinMetrics Community Daily PriceUSD'
): WalkForwardBrierAudit {
  const nowIso = new Date().toISOString();
  const valid = dailyClosesAsc.filter(
    (d) => typeof d.date === 'string' && d.date.length >= 10 && Number.isFinite(d.close) && d.close > 100
  );
  const horizon = 30;
  const lookback = 30;

  if (valid.length < lookback + horizon + 10) {
    return {
      status: 'insufficient_history',
      isCausalZeroLookahead: true,
      horizonDays: 30,
      evaluatedWindows: 0,
      dateRangeStart: null,
      dateRangeEnd: null,
      modelBrierScore: null,
      climatologyBrierScore: null,
      brierSkillScore: null,
      realizedDrawdown15RatePct: null,
      avgPredictedDrawdown15Pct: null,
      empiricalCoverage80Pct: null,
      targetCoveragePct: 80,
      coverageGapPct: null,
      dataSource,
      computedAtUtc: nowIso,
      methodologyVi: 'Chưa đủ tối thiểu 70 phiên giá đóng cửa để chạy kiểm định Walk-Forward 30 ngày.',
      methodologyEn: 'Insufficient daily history (< 70 closes) to run causal 30D walk-forward audit.',
    };
  }

  const sqErrors: number[] = [];
  const causalClimSqErrors: number[] = [];
  const outcomes: number[] = [];
  const predictions: number[] = [];
  let in80Count = 0;

  // Strictly causal settled buffers (populated ONLY once settleIdx = k + 30 <= t)
  const pastSettledAbsZ: number[] = [];
  const pastSettledDd15: number[] = [];
  const settledX: number[][] = [];
  const settledY: number[] = [];
  const settledTimeIdx: number[] = [];
  const pending: Array<{
    issueIdx: number;
    settleIdx: number;
    spot: number;
    sigma30: number;
    vec: number[];
    p10: number;
    p90: number;
  }> = [];

  // Precompute strictly causal HAR-RS (Realized Downside Semivariance) prefix sum
  const negSqPrefix = new Float64Array(valid.length);
  for (let i = 1; i < valid.length; i++) {
    const prev = valid[i - 1].close;
    const curr = valid[i].close;
    const r = prev > 0 && curr > 0 ? Math.log(curr / prev) : 0;
    negSqPrefix[i] = negSqPrefix[i - 1] + (r < 0 ? r * r : 0);
  }
  const rsWindowDaily = (tIdx: number, w: number): number => {
    const startW = Math.max(0, tIdx - w);
    const cnt = tIdx - startW;
    if (cnt < 1) return 0.03;
    return Math.sqrt(Math.max(1e-8, ((negSqPrefix[tIdx] - negSqPrefix[startW]) / cnt) * 2));
  };

  // Conformal PID Control with Anti-Windup (Angelopoulos et al., 2024) over Gibbs-Candes Online ACI (target 80% CI)
  const aciGamma = 0.05;
  const alphaTarget = 0.20;
  let aciAlphaT = alphaTarget;

  // 365-day exponential recency-weighted L2 classifier state (strictly causal)
  const decayLambda = Math.LN2 / 365;
  const recencyWeights = (indices: number[], currentT: number): number[] =>
    indices.map((idx) => Math.exp(-decayLambda * Math.max(0, currentT - idx)));

  let tailWeights = [0, 0, 0, 0];
  let tailBias = -2.0;
  let tailLambda = 16.0;
  let tailShrink = 0.35;
  let lastRefitCount = 0;

  const sigmoidLocal = (z: number) => 1 / (1 + Math.exp(-Math.max(-18, Math.min(18, z))));
  const fitTailL2 = (X: number[][], y: number[], sampleW: number[], lam: number) => {
    const n = X.length;
    if (n < 20) return { w: [0, 0, 0, 0], b: -2.0 };
    const w = [0, 0, 0, 0];
    let wSum = 0;
    let ySum = 0;
    for (let i = 0; i < n; i++) {
      const wi = sampleW[i] ?? 1;
      wSum += wi;
      ySum += wi * y[i];
    }
    wSum = Math.max(1e-6, wSum);
    const pBar = Math.max(0.02, Math.min(0.98, ySum / wSum));
    let b = Math.log(pBar / (1 - pBar));
    for (let step = 0; step < 30; step++) {
      const gw = [0, 0, 0, 0];
      let gb = 0;
      for (let i = 0; i < n; i++) {
        const row = X[i];
        const wi = sampleW[i] ?? 1;
        const err = (sigmoidLocal(b + w[0] * row[0] + w[1] * row[1] + w[2] * row[2] + w[3] * row[3]) - y[i]) * wi;
        gb += err;
        for (let j = 0; j < 4; j++) gw[j] += err * row[j];
      }
      b -= (0.25 * gb) / wSum;
      for (let j = 0; j < 4; j++) {
        w[j] = Math.max(-2.0, Math.min(2.0, w[j] - (0.25 * (gw[j] + lam * w[j])) / wSum));
      }
    }
    return { w, b };
  };

  const genesisMs = Date.UTC(2009, 0, 3);
  const warmupExtra = valid.length >= 300 ? horizon + 30 : 0;
  const startIdx = lookback + warmupExtra;
  const endIdx = valid.length - horizon - 1;

  for (let t = lookback; t <= endIdx; t++) {
    const logReturns: number[] = [];
    for (let k = t - lookback + 1; k <= t; k++) {
      const prev = valid[k - 1].close;
      const curr = valid[k].close;
      if (prev > 0 && curr > 0) {
        logReturns.push(Math.log(curr / prev));
      }
    }
    if (logReturns.length < 15) continue;

    const meanR = logReturns.reduce((a, b) => a + b, 0) / logReturns.length;
    const variance =
      logReturns.reduce((s, r) => s + (r - meanR) * (r - meanR), 0) / Math.max(1, logReturns.length - 1);
    const rvDailyVol = Math.sqrt(Math.max(1e-8, variance));
    const harRsVol = Math.max(
      0.01,
      Math.min(0.12, 0.40 * rsWindowDaily(t, 7) + 0.40 * rsWindowDaily(t, 30) + 0.20 * rsWindowDaily(t, 90))
    );
    const dailyVol = 0.55 * rvDailyVol + 0.45 * harRsVol;
    const annVol = Math.max(0.2, Math.min(1.5, dailyVol * Math.sqrt(365)));
    const sigma30 = annVol * Math.sqrt(horizon / 365);

    // Strictly causal valuation & overheat features at day t
    const spotT = valid[t].close;
    const dDays = Math.max(365, (Date.parse(`${valid[t].date.slice(0, 10)}T00:00:00Z`) - genesisMs) / 86400_000);
    const fairVal = Math.pow(10, 5.65 * Math.log10(dDays) - 16.603);
    const valStretch = Math.max(-1.5, Math.min(1.5, Math.log(spotT / Math.max(100, fairVal))));
    const ret30Past = Math.max(-0.8, Math.min(0.8, Math.log(spotT / Math.max(100, valid[t - 30].close))));
    let high60 = spotT;
    for (let k = Math.max(0, t - 59); k <= t; k++) {
      if (valid[k].close > high60) high60 = valid[k].close;
    }
    const ddFromHigh = Math.max(-0.6, Math.min(0, (spotT - high60) / Math.max(1, high60)));
    const volFeature = Math.max(-2.0, Math.min(2.5, (annVol - 0.55) / 0.25));
    const vec = [valStretch, ret30Past, ddFromHigh, volFeature];

    // 1. Settle matured historical forecasts whose outcome occurred on or before day t
    while (pending.length > 0 && pending[0].settleIdx <= t) {
      const item = pending.shift()!;
      const realizedClose = valid[item.settleIdx].close;
      const logRet30 = Math.log(realizedClose / item.spot);
      const absZ = Math.abs(logRet30) / Math.max(0.02, item.sigma30);
      const yDd15 = realizedClose <= item.spot * 0.85 ? 1 : 0;
      pastSettledAbsZ.push(absZ);
      pastSettledDd15.push(yDd15);
      settledX.push(item.vec);
      settledY.push(yDd15);
      settledTimeIdx.push(item.issueIdx);

      // Conformal PID Control with anti-windup on the ACTUAL issued interval [item.p10, item.p90]
      const errT = realizedClose < item.p10 || realizedClose > item.p90 ? 1 : 0;
      aciAlphaT = Math.max(-0.25, Math.min(0.32, aciAlphaT + aciGamma * (alphaTarget - errT)));
    }

    // 2. Online Adaptive Conformal 80% quantile multiplier strictly from past settled residuals
    let q80 = 1.48;
    if (pastSettledAbsZ.length >= 20) {
      const recentZ = pastSettledAbsZ.slice(-240).sort((a, b) => a - b);
      if (aciAlphaT <= 0) {
        const maxZ = recentZ[recentZ.length - 1];
        q80 = Math.max(1.0, Math.min(6.0, maxZ * (1 + Math.abs(aciAlphaT) * 4.0)));
      } else {
        const qLevel = Math.max(0.05, Math.min(0.999, 1 - aciAlphaT));
        const idx80 = Math.min(recentZ.length - 1, Math.floor(qLevel * recentZ.length));
        q80 = Math.max(0.5, Math.min(6.0, recentZ[idx80]));
      }
    }
    const p10 = spotT * Math.exp(-q80 * sigma30);
    const p90 = spotT * Math.exp(q80 * sigma30);

    pending.push({ issueIdx: t, settleIdx: t + horizon, spot: spotT, sigma30, vec, p10, p90 });
    if (t < startIdx) continue;

    // Periodic inner chronological tuning of recency-weighted L2 penalty lambda & shrinkage blend with strict 30D Purge Gap
    if (settledX.length >= 90 && settledX.length - lastRefitCount >= 30) {
      lastRefitCount = settledX.length;
      const split = Math.floor(settledX.length * 0.70);
      const trainEnd = Math.max(20, split - horizon); // 30-day purge gap prevents target-horizon overlap
      const trX = settledX.slice(0, trainEnd);
      const trY = settledY.slice(0, trainEnd);
      const trIdx = settledTimeIdx.slice(0, trainEnd);
      const vaX = settledX.slice(split);
      const vaY = settledY.slice(split);
      const trW = recencyWeights(trIdx, trIdx[trIdx.length - 1] ?? t);
      const trWSum = trW.reduce((a, b) => a + b, 0) || 1;
      const trBase = trY.length > 0 ? trY.reduce((s, yi, i) => s + yi * trW[i], 0) / trWSum : 0.11;
      let bestBrier = Number.POSITIVE_INFINITY;
      let bestLam = 15.0;
      let bestShrink = 0.25;
      for (const lam of [5.0, 15.0, 40.0]) {
        const cand = fitTailL2(trX, trY, trW, lam);
        for (const eta of [0.0, 0.25, 0.50, 0.75]) {
          let errSum = 0;
          for (let i = 0; i < vaX.length; i++) {
            const row = vaX[i];
            const pRaw = sigmoidLocal(cand.b + cand.w[0] * row[0] + cand.w[1] * row[1] + cand.w[2] * row[2] + cand.w[3] * row[3]);
            const pBlend = eta * pRaw + (1 - eta) * trBase;
            errSum += (pBlend - vaY[i]) ** 2;
          }
          const vb = vaX.length > 0 ? errSum / vaX.length : Number.POSITIVE_INFINITY;
          if (vb < bestBrier) {
            bestBrier = vb;
            bestLam = lam;
            bestShrink = eta;
          }
        }
      }
      tailLambda = bestLam;
      tailShrink = bestShrink;
      const fullW = recencyWeights(settledTimeIdx, t);
      const refit = fitTailL2(settledX, settledY, fullW, tailLambda);
      tailWeights = refit.w;
      tailBias = refit.b;
    }

    // 3. Causal exogenous_tail_l2 forecast shrunk toward 365D recency-weighted base rate (scored vs expanding climatology)
    const pastN = pastSettledDd15.length;
    const pastSum = pastSettledDd15.reduce((a, b) => a + b, 0);
    const pCausalClim = pastN > 0 ? pastSum / pastN : 0.11;
    let recentBase = pCausalClim;
    if (pastN >= 30) {
      const wAll = recencyWeights(settledTimeIdx, t);
      const wSum = wAll.reduce((a, b) => a + b, 0) || 1;
      recentBase = pastSettledDd15.reduce((s, yi, i) => s + yi * wAll[i], 0) / wSum;
    }
    const pRawModel =
      settledX.length >= 60
        ? sigmoidLocal(
            tailBias +
              tailWeights[0] * vec[0] +
              tailWeights[1] * vec[1] +
              tailWeights[2] * vec[2] +
              tailWeights[3] * vec[3]
          )
        : recentBase;
    const pForecast = Math.max(0.015, Math.min(0.65, tailShrink * pRawModel + (1 - tailShrink) * recentBase));

    // 4. Strictly out-of-sample realization at t + 30
    const futureClose = valid[t + horizon].close;
    const realizedDd15 = futureClose <= spotT * 0.85 ? 1 : 0;
    if (futureClose >= p10 && futureClose <= p90) {
      in80Count++;
    }

    sqErrors.push((pForecast - realizedDd15) ** 2);
    causalClimSqErrors.push((pCausalClim - realizedDd15) ** 2);
    outcomes.push(realizedDd15);
    predictions.push(pForecast);
  }

  const nEval = sqErrors.length;
  if (nEval < 10) {
    return {
      status: 'insufficient_history',
      isCausalZeroLookahead: true,
      horizonDays: 30,
      evaluatedWindows: nEval,
      dateRangeStart: null,
      dateRangeEnd: null,
      modelBrierScore: null,
      climatologyBrierScore: null,
      brierSkillScore: null,
      realizedDrawdown15RatePct: null,
      avgPredictedDrawdown15Pct: null,
      empiricalCoverage80Pct: null,
      targetCoveragePct: 80,
      coverageGapPct: null,
      dataSource,
      computedAtUtc: nowIso,
      methodologyVi: 'Không đủ cửa sổ hợp lệ để tính điểm Brier Walk-Forward.',
      methodologyEn: 'Insufficient valid rolling windows to compute walk-forward Brier metrics.',
    };
  }

  const modelBrier = sqErrors.reduce((a, b) => a + b, 0) / nEval;
  const causalClimBrier = causalClimSqErrors.reduce((a, b) => a + b, 0) / nEval;
  const baseRate = outcomes.reduce((a, b) => a + b, 0) / nEval;
  const avgPred = predictions.reduce((a, b) => a + b, 0) / nEval;
  const bss =
    causalClimBrier >= 0.005
      ? Number(Math.max(-1, Math.min(1, 1 - modelBrier / causalClimBrier)).toFixed(3))
      : null;

  // Deterministic circular block-bootstrap (block size = horizon = 30d, 200 resamples)
  // accounts for autocorrelation of overlapping 30D windows.
  const effectiveIndependentSamples = Math.max(1, Math.floor(nEval / horizon));
  let bssCi95Low: number | null = null;
  let bssCi95High: number | null = null;
  let isBssStatisticallySignificant = false;
  if (causalClimBrier >= 0.005 && nEval >= horizon * 2) {
    const B = 200;
    const blockSize = horizon;
    const numBlocks = Math.ceil(nEval / blockSize);
    let seed = 0x5f3759df;
    const nextRand = () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const bootBss: number[] = [];
    for (let b = 0; b < B; b++) {
      let mSum = 0;
      let cSum = 0;
      let cnt = 0;
      for (let k = 0; k < numBlocks; k++) {
        const start = Math.floor(nextRand() * nEval);
        for (let j = 0; j < blockSize && cnt < nEval; j++) {
          const idx = (start + j) % nEval;
          mSum += sqErrors[idx];
          cSum += causalClimSqErrors[idx];
          cnt++;
        }
      }
      const cMean = cSum / Math.max(1, cnt);
      if (cMean >= 0.005) {
        bootBss.push(Math.max(-1, Math.min(1, 1 - (mSum / Math.max(1, cnt)) / cMean)));
      }
    }
    if (bootBss.length >= 20) {
      bootBss.sort((a, b) => a - b);
      bssCi95Low = Number(bootBss[Math.floor(bootBss.length * 0.025)].toFixed(3));
      bssCi95High = Number(bootBss[Math.floor(bootBss.length * 0.975)].toFixed(3));
      isBssStatisticallySignificant = bssCi95Low > 0;
    }
  }

  const cov80 = Number(((in80Count / nEval) * 100).toFixed(1));
  const covGap = Number((cov80 - 80).toFixed(1));
  const dateStart = valid[startIdx].date.slice(0, 10);
  const dateEnd = valid[endIdx + horizon].date.slice(0, 10);

  return {
    status: 'verified_causal_walk_forward',
    isCausalZeroLookahead: true,
    horizonDays: 30,
    evaluatedWindows: nEval,
    effectiveIndependentSamples,
    dateRangeStart: dateStart,
    dateRangeEnd: dateEnd,
    modelBrierScore: Number(modelBrier.toFixed(4)),
    climatologyBrierScore: Number(causalClimBrier.toFixed(4)),
    brierSkillScore: bss,
    bssCi95Low,
    bssCi95High,
    isBssStatisticallySignificant,
    realizedDrawdown15RatePct: Number((baseRate * 100).toFixed(1)),
    avgPredictedDrawdown15Pct: Number((avgPred * 100).toFixed(1)),
    empiricalCoverage80Pct: cov80,
    targetCoveragePct: 80,
    coverageGapPct: covGap,
    dataSource,
    computedAtUtc: nowIso,
    methodologyVi: `Kiểm định Walk-Forward 30 ngày nhân quả hoàn toàn trên ${nEval.toLocaleString('en-US')} cửa sổ chồng lấn (~${effectiveIndependentSamples} mẫu độc lập không chồng lấn, ${dateStart} → ${dateEnd}, nguồn ${dataSource}). Block-bootstrap 95% CI cho BSS: [${bssCi95Low ?? '—'}, ${bssCi95High ?? '—'}] (${isBssStatisticallySignificant ? 'có ý nghĩa thống kê' : 'chưa có ý nghĩa thống kê ở mức 95%'}).`,
    methodologyEn: `Strictly causal zero-lookahead 30D walk-forward audit across ${nEval.toLocaleString('en-US')} overlapping windows (~${effectiveIndependentSamples} non-overlapping samples, ${dateStart} → ${dateEnd}, ${dataSource}). 30D circular block-bootstrap 95% CI for BSS: [${bssCi95Low ?? '—'}, ${bssCi95High ?? '—'}] (${isBssStatisticallySignificant ? 'statistically significant' : 'not statistically significant at 95%'}).`,
  };
}

/**
 * Fetches ~3 years (~1,160 days) of real daily BTC closes from CoinMetrics Community
 * (fallback: Coinbase Exchange 300D daily candles) to run multi-regime causal walk-forward evaluation.
 */
export async function fetchLiveWalkForwardBrierAudit(): Promise<WalkForwardBrierAudit> {
  // Primary: CoinMetrics Community v4 Daily PriceUSD (~1,160 days -> ~1,040 settled multi-regime 30D windows)
  const startDate = new Date(Date.now() - 1160 * 86400_000).toISOString().slice(0, 10);
  const cmUrl = `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=PriceUSD&frequency=1d&start_time=${startDate}&page_size=1300`;
  const cmRes = await fetchJsonSafe<{ data?: Array<{ time?: string; PriceUSD?: string | null }> }>(
    cmUrl,
    6000
  );
  const cmCloses = (cmRes?.data || [])
    .map((r) => ({
      date: (r.time || '').slice(0, 10),
      close: Number(r.PriceUSD),
    }))
    .filter((r) => r.date.length === 10 && Number.isFinite(r.close) && r.close > 100);

  if (cmCloses.length >= 90) {
    return computeCausalWalkForwardBrierAudit(cmCloses, 'CoinMetrics Community v4 (3Y Daily)');
  }

  // Fallback: Coinbase Exchange US-native daily candles (~300 days)
  const cbRes = await fetchJsonSafe<number[][]>(
    'https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=86400',
    5000
  );
  if (Array.isArray(cbRes) && cbRes.length >= 90) {
    const cbCloses = [...cbRes]
      .reverse()
      .map((k) => ({
        date: new Date((Number(k[0]) || 0) * 1000).toISOString().slice(0, 10),
        close: Number(k[4]),
      }))
      .filter((r) => Number.isFinite(r.close) && r.close > 100);
    return computeCausalWalkForwardBrierAudit(cbCloses, 'Coinbase Exchange BTC-USD Daily Candles');
  }

  return computeCausalWalkForwardBrierAudit([], 'unavailable');
}

/**
 * Commits or retrieves the real D1 SHA-256 hash-chained Forecast Ledger up to today's UTC date.
 * Computes honest out-of-sample Brier Skill Score from rows that have matured >= 30 days
 * (never hardcodes a synthetic 0.165 BSS before settlement).
 */
const ensuredForecastLedgerDbs = new WeakSet<object>();

export async function syncAndVerifyForecastLedger(
  db: LedgerD1Like,
  currentPrice: number,
  dvol: number,
  confluenceScore: number,
  calibratedProb90D: number,
  brierSkillScoreOverride?: number,
  sma200wFloor?: number,
  readOnly = false,
  gateMeta?: { appliedMultiplier?: number | null; gateState?: string | null }
): Promise<{
  entries: EdgeForecastLedgerEntry[];
  chainVerified: boolean;
  merkleRoot: string;
  merkleLeafCount: number;
  proofSpec: 'SHA256_PAIRWISE_MERKLE_V1';
  source: 'cloudflare_d1_sha256';
  calibrationStatus: 'settled_out_of_sample' | 'pending_30d_settlement';
  settledEntriesCount: number;
  minRequiredForBss: number;
  liveBrierSkillScore: number | null;
  settlementPolicy: 'd1_same_day_after_horizon_v1';
}> {
  // Ensure table exists at most once per D1 binding instance on write paths (never DDL on read-only GETs)
  if (!readOnly && !ensuredForecastLedgerDbs.has(db as unknown as object)) {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS forecast_ledger (
          idx INTEGER PRIMARY KEY AUTOINCREMENT,
          date_utc TEXT UNIQUE NOT NULL,
          timestamp_utc TEXT NOT NULL,
          model_ver_hash TEXT NOT NULL,
          prev_entry_hash TEXT NOT NULL,
          entry_hash TEXT NOT NULL,
          spot_price REAL NOT NULL,
          dvol REAL NOT NULL,
          confluence_score REAL NOT NULL,
          calibrated_prob_90d REAL NOT NULL,
          brier_skill_score REAL NOT NULL,
          quantiles_30d_json TEXT NOT NULL,
          quantiles_90d_json TEXT NOT NULL,
          events_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )`
      )
      .run();
    ensuredForecastLedgerDbs.add(db as unknown as object);
  }

  // Query the latest 180 entries (ORDER BY idx DESC LIMIT 180) so chains > 180 days never lose the true tail
  const recentSettlingRes = await db
    .prepare('SELECT * FROM forecast_ledger ORDER BY idx DESC LIMIT 180')
    .all<ForecastLedgerDbRow>();
  const existingRows = [...(recentSettlingRes.results || [])].reverse();
  const tail = existingRows.length > 0 ? existingRows[existingRows.length - 1] : null;

  const nowIso = new Date().toISOString();
  const todayDate = nowIso.slice(0, 10);
  const todayMs = Date.parse(`${todayDate}T00:00:00Z`);
  const existingDates = new Set(existingRows.map((r: ForecastLedgerDbRow) => r.date_utc));

  // Score matured >= 30D entries on the 30D -15% drawdown binary event (realized outcome vs forecast prob)
  const MIN_REQUIRED_FOR_BSS = 5;
  const settledModelSqErrors: number[] = [];
  const settledOutcomes: number[] = [];
  for (const row of existingRows) {
    const rowMs = Date.parse(`${row.date_utc}T00:00:00Z`);
    if (!Number.isFinite(rowMs) || todayMs - rowMs < 30 * 86400_000) continue;
    const targetMs = rowMs + 30 * 86400_000;
    const settlementRow = existingRows.find(cand => cand.date_utc === new Date(targetMs).toISOString().slice(0, 10));
    if (!settlementRow || !issuedBeforeTarget(row, settlementRow, Date.parse(nowIso), 30)) continue;
    const settledSpot = settlementRow.spot_price;
    if (![settledSpot, row.spot_price].every(x => Number.isFinite(x) && x > 0)) continue;
    try {
      const ev = JSON.parse(row.events_json) as ForecastEventsPayload;
      const pForecast = ev.pDrawdownOver15Pct30D;
      if (typeof pForecast !== 'number' || !Number.isFinite(pForecast) || pForecast < 0 || pForecast > 1 ||
          !await recordMatchesHash(row) || !await recordMatchesHash(settlementRow)) continue;
      const realizedDd15 = settledSpot <= row.spot_price * 0.85 ? 1 : 0;
      settledModelSqErrors.push((pForecast - realizedDd15) ** 2);
      settledOutcomes.push(realizedDd15);
    } catch {
      // Skip malformed historical event JSON
    }
  }

  const settledEntriesCount = settledModelSqErrors.length;
  let liveBrierSkillScore: number | null = null;
  if (settledEntriesCount >= MIN_REQUIRED_FOR_BSS) {
    const baseRate = settledOutcomes.reduce((a, b) => a + b, 0) / settledEntriesCount;
    const climBrier = Math.max(0.04, baseRate * (1 - baseRate));
    const modelBrier = settledModelSqErrors.reduce((a, b) => a + b, 0) / settledEntriesCount;
    liveBrierSkillScore = Number(Math.max(-1, Math.min(1, 1 - modelBrier / climBrier)).toFixed(3));
  }
  const calibrationStatus: 'settled_out_of_sample' | 'pending_30d_settlement' =
    liveBrierSkillScore !== null ? 'settled_out_of_sample' : 'pending_30d_settlement';
  const brierSkillScore =
    brierSkillScoreOverride !== undefined && Number.isFinite(brierSkillScoreOverride)
      ? brierSkillScoreOverride
      : liveBrierSkillScore ?? 0;

  let prevHash = tail ? tail.entry_hash : GENESIS_HASH_HEX;
  let nextIdx = tail ? tail.idx + 1 : 1;

  // Append only today's genuine real-time snapshot when missing AND caller is trusted server write path
  // (never insert on public read-only GET requests — closes ledger poisoning vector!)
  const datesToCommit: string[] = [];
  if (!readOnly && !existingDates.has(todayDate)) {
    datesToCommit.push(todayDate);
  }

  for (const dateUtc of datesToCommit) {
    if (existingDates.has(dateUtc)) continue;
    const timestampUtc = nowIso;
    const price = Math.round(currentPrice);
    const q30 = buildQuantilesForSpot(price, dvol, 30);
    const q90 = buildQuantilesForSpot(price, dvol, 90);
    // Log-normal 30D probability of finishing below 200W floor (only when real 200W MA is available)
    const sigma30 = Math.max(0.05, (dvol / 100) * Math.sqrt(30 / 365));
    const erfApprox = (x: number) => {
      const sign = x >= 0 ? 1 : -1;
      const ax = Math.abs(x);
      const t = 1 / (1 + 0.3275911 * ax);
      return sign * (1 - (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t) * Math.exp(-ax * ax));
    };
    const normCdf = (z: number) => 0.5 * (1 + erfApprox(z / Math.SQRT2));
    const pBelow200w =
      sma200wFloor && sma200wFloor > 10000
        ? Number(
            Math.max(
              0.01,
              Math.min(0.95, normCdf((Math.log(sma200wFloor / Math.max(1000, price)) + 0.5 * sigma30 * sigma30) / sigma30))
            ).toFixed(3)
          )
        : 0;
    const recordedProb90D = Number.isFinite(calibratedProb90D) && calibratedProb90D > 0 ? calibratedProb90D : 0;
    // P1-1: Drop synthetic linear formulas for calibratedProb90D & pReturnOver20Pct90D on new v6.7 entries;
    // persist real Hard Gate appliedMultiplier & gateState + canonical RW quantiles.
    const events: ForecastEventsPayload = {
      pCloseBelow200w30D: pBelow200w,
      pDrawdownOver15Pct30D: Number(Math.max(0.04, Math.min(0.65, normCdf((Math.log(0.85) + 0.5 * sigma30 * sigma30) / sigma30))).toFixed(3)),
      pReturnOver20Pct90D: null,
      appliedMultiplier: gateMeta?.appliedMultiplier ?? null,
      gateState: gateMeta?.gateState ?? null,
      calibrationStatus: 'uncalibrated_omitted',
      forwardBandModel: 'rw_student_t_calibrated',
    };
    const canonical = buildCanonicalLedgerPayload({
      index: nextIdx,
      timestampUtc,
      modelVerHash: CANONICAL_MODEL_VER,
      prevEntryHash: prevHash,
      currentPrice: price,
      dvol,
      confluenceScore,
      calibratedProb90D: recordedProb90D,
      brierSkillScore,
      quantiles30D: q30,
      quantiles90D: q90,
      events,
    });
    const entryHash = await computeSha256Hex(canonical);

    await db
      .prepare(
        `INSERT OR IGNORE INTO forecast_ledger
         (idx, date_utc, timestamp_utc, model_ver_hash, prev_entry_hash, entry_hash, spot_price, dvol,
          confluence_score, calibrated_prob_90d, brier_skill_score, quantiles_30d_json, quantiles_90d_json,
          events_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        nextIdx,
        dateUtc,
        timestampUtc,
        CANONICAL_MODEL_VER,
        prevHash,
        entryHash,
        price,
        Number(dvol.toFixed(2)),
        Number(confluenceScore.toFixed(1)),
        Number(recordedProb90D.toFixed(3)),
        Number(brierSkillScore.toFixed(3)),
        JSON.stringify(q30),
        JSON.stringify(q90),
        JSON.stringify(events),
        Date.now()
      )
      .run();

    prevHash = entryHash;
    nextIdx++;
  }

  const finalRes = await db
    .prepare('SELECT * FROM forecast_ledger ORDER BY idx DESC LIMIT 30')
    .all<ForecastLedgerDbRow>();
  const rowsAsc = [...(finalRes.results || [])].reverse();

  let chainVerified = rowsAsc.length > 0;
  const entries: EdgeForecastLedgerEntry[] = [];
  for (let i = 0; i < rowsAsc.length; i++) {
    const r = rowsAsc[i];
    const q30 = JSON.parse(r.quantiles_30d_json) as QuantileBand;
    const q90 = JSON.parse(r.quantiles_90d_json) as QuantileBand;
    const events = JSON.parse(r.events_json) as ForecastEventsPayload;
    const expectedPrev = i === 0 ? r.prev_entry_hash : rowsAsc[i - 1].entry_hash;
    const linkValid = r.prev_entry_hash === expectedPrev && await recordMatchesHash(r);
    if (!linkValid) chainVerified = false;
    entries.push({
      index: r.idx,
      dateUtc: r.date_utc,
      timestampUtc: r.timestamp_utc,
      modelVerHash: r.model_ver_hash,
      prevEntryHash: r.prev_entry_hash,
      entryHash: r.entry_hash,
      currentPrice: r.spot_price,
      dvol: r.dvol,
      confluenceScore: r.confluence_score,
      calibratedProb90D: r.calibrated_prob_90d,
      brierSkillScore: r.brier_skill_score,
      quantiles30D: q30,
      quantiles90D: q90,
      events,
      hashVerified: linkValid,
    });
  }

  const merkleRoot = await computeMerkleRootSha256(entries.map((e) => e.entryHash));

  return {
    entries: entries.reverse(),
    chainVerified,
    merkleRoot,
    merkleLeafCount: entries.length,
    proofSpec: 'SHA256_PAIRWISE_MERKLE_V1',
    source: 'cloudflare_d1_sha256',
    calibrationStatus,
    settledEntriesCount,
    minRequiredForBss: MIN_REQUIRED_FOR_BSS,
    liveBrierSkillScore,
    settlementPolicy: 'd1_same_day_after_horizon_v1',
  };
}


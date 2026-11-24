import type { CandlestickData } from '../../../types';
import {
  buildCausalFeatureRows,
  mean,
  normalCdf,
  olsMulti,
  quantile,
  stdSample,
} from './mathAndFeatures';

// ============================================================================
// 3. 5-MODEL WALK-FORWARD REGISTRY, CALIBRATION & COMPOSITE QUANT SCORE Q(t)
// ============================================================================

export interface ReliabilityBin {
  binRange: string;
  meanPredicted: number;
  observedFreq: number;
  count: number;
}

export interface QuantModelRegistryEntry {
  key: 'logistic_l2' | 'boosted_stumps' | 'hmm_3state' | 'garch_11' | 'kalman_trend';
  nameVi: string;
  nameEn: string;
  family: string;
  version: string;
  horizon: string;
  probabilityUp: number | null;
  expectedReturnPct: number | null;
  predictedVolAnnPct: number | null;
  regimeLabel?: 'bullish' | 'sideways' | 'bearish';
  regimeProbabilities?: { bullish: number; sideways: number; bearish: number };
  accuracyPct: number | null;
  rocAuc: number | null;
  brierScore: number | null;
  logLoss: number | null;
  oosSamples: number;
  validationProtocol: string;
  reliabilityBins?: ReliabilityBin[];
  featureImportance?: Array<{ feature: string; importancePct: number }>;
  extra?: Record<string, number | string>;
}

export interface CompositeQuantScoreResult {
  scoreZ: number | null;
  score0To100: number | null;
  pillars: Array<{
    key: 'trend' | 'momentum' | 'onchain' | 'derivatives' | 'volatility';
    zScore: number | null;
    configuredWeight: number;
    effectiveWeight: number;
    available: boolean;
  }>;
}

function computeCalibration(yTrue: number[], yProb: number[]) {
  const n = yTrue.length;
  if (n === 0) {
    return { accuracyPct: null, rocAuc: null, brierScore: null, logLoss: null, bins: [] as ReliabilityBin[] };
  }
  let correct = 0;
  let brier = 0;
  let logLoss = 0;
  for (let i = 0; i < n; i++) {
    const p = Math.max(1e-6, Math.min(1 - 1e-6, yProb[i]));
    const y = yTrue[i];
    if ((p >= 0.5 ? 1 : 0) === y) correct++;
    brier += (p - y) ** 2;
    logLoss += -(y * Math.log(p) + (1 - y) * Math.log(1 - p));
  }
  // Exact Mann-Whitney ROC-AUC
  const pos: number[] = [];
  const neg: number[] = [];
  for (let i = 0; i < n; i++) (yTrue[i] === 1 ? pos : neg).push(yProb[i]);
  let auc: number | null = null;
  if (pos.length > 0 && neg.length > 0) {
    let wins = 0;
    for (const pp of pos) for (const nn of neg) wins += pp > nn ? 1 : pp === nn ? 0.5 : 0;
    auc = Number((wins / (pos.length * neg.length)).toFixed(3));
  }

  const bins: ReliabilityBin[] = [];
  for (let b = 0; b < 5; b++) {
    const lo = b * 0.2;
    const hi = (b + 1) * 0.2;
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      if (yProb[i] >= lo && (b === 4 ? yProb[i] <= hi : yProb[i] < hi)) idx.push(i);
    }
    if (idx.length > 0) {
      bins.push({
        binRange: `${Math.round(lo * 100)}–${Math.round(hi * 100)}%`,
        meanPredicted: Number((mean(idx.map((k) => yProb[k])) * 100).toFixed(1)),
        observedFreq: Number((mean(idx.map((k) => yTrue[k])) * 100).toFixed(1)),
        count: idx.length,
      });
    }
  }
  return {
    accuracyPct: Number(((correct / n) * 100).toFixed(1)),
    rocAuc: auc,
    brierScore: Number((brier / n).toFixed(4)),
    logLoss: Number((logLoss / n).toFixed(4)),
    bins,
  };
}

function fitLogisticL2(X: number[][], y: number[], l2 = 0.5, epochs = 120): number[] {
  const n = X.length;
  const d = X[0].length;
  const w = new Array<number>(d + 1).fill(0);
  const lr = 0.15;
  for (let ep = 0; ep < epochs; ep++) {
    const grad = new Array<number>(d + 1).fill(0);
    for (let i = 0; i < n; i++) {
      let z = w[0];
      for (let j = 0; j < d; j++) z += w[j + 1] * X[i][j];
      const p = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
      const err = p - y[i];
      grad[0] += err;
      for (let j = 0; j < d; j++) grad[j + 1] += err * X[i][j];
    }
    w[0] -= (lr / n) * grad[0];
    for (let j = 0; j < d; j++) {
      w[j + 1] -= lr * (grad[j + 1] / n + (l2 / n) * w[j + 1]);
    }
  }
  return w;
}

function predictLogistic(w: number[], x: number[]): number {
  let z = w[0];
  for (let j = 0; j < x.length; j++) z += w[j + 1] * x[j];
  return 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, z))));
}

interface DecisionStump {
  featureIdx: number;
  threshold: number;
  leftVal: number;
  rightVal: number;
  gain: number;
}

interface BoostedStumpsEnsemble {
  baseLogOdd: number;
  learningRate: number;
  stumps: DecisionStump[];
  featureGains: number[];
}

const STUMP_THRESHOLDS = [-1.5, -0.85, -0.35, 0.0, 0.35, 0.85, 1.5];

/**
 * Genuine Functional Gradient Boosting over 1-Split Decision Stumps (Friedman 2001 / LogitBoost).
 * At each boosting round, fits a 1-feature threshold split to negative log-likelihood gradient
 * residuals r_i = y_i - p_i with Newton-Raphson L2 leaf shrinkage and tracks exact split gain per feature.
 */
function fitBoostedDecisionStumps(
  X: number[][],
  y: number[],
  rounds = 24,
  learningRate = 0.22,
  l2Leaf = 3.0
): BoostedStumpsEnsemble {
  const n = X.length;
  const d = X[0]?.length || 0;
  const featureGains = new Array<number>(d).fill(0);
  if (n === 0 || d === 0) {
    return { baseLogOdd: 0, learningRate, stumps: [], featureGains };
  }
  const posRate = Math.max(0.05, Math.min(0.95, y.reduce((a, b) => a + b, 0) / n));
  const baseLogOdd = Math.log(posRate / (1 - posRate));
  const F = new Array<number>(n).fill(baseLogOdd);
  const stumps: DecisionStump[] = [];

  for (let m = 0; m < rounds; m++) {
    const grad = new Array<number>(n);
    const hess = new Array<number>(n);
    let totalGrad = 0;
    let totalHess = 0;
    for (let i = 0; i < n; i++) {
      const p = 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, F[i]))));
      const g = y[i] - p;
      const h = Math.max(0.04, p * (1 - p));
      grad[i] = g;
      hess[i] = h;
      totalGrad += g;
      totalHess += h;
    }
    const baseScore = (totalGrad * totalGrad) / (totalHess + l2Leaf);

    let bestStump: DecisionStump = {
      featureIdx: 0,
      threshold: 0,
      leftVal: 0,
      rightVal: 0,
      gain: -1,
    };

    for (let j = 0; j < d; j++) {
      for (let tIdx = 0; tIdx < STUMP_THRESHOLDS.length; tIdx++) {
        const thr = STUMP_THRESHOLDS[tIdx];
        let gL = 0;
        let hL = 0;
        for (let i = 0; i < n; i++) {
          if (X[i][j] <= thr) {
            gL += grad[i];
            hL += hess[i];
          }
        }
        const gR = totalGrad - gL;
        const hR = totalHess - hL;
        if (hL < 0.2 || hR < 0.2) continue;
        const gain =
          (gL * gL) / (hL + l2Leaf) + (gR * gR) / (hR + l2Leaf) - baseScore;
        if (gain > bestStump.gain) {
          bestStump = {
            featureIdx: j,
            threshold: thr,
            leftVal: gL / (hL + l2Leaf),
            rightVal: gR / (hR + l2Leaf),
            gain: Math.max(0, gain),
          };
        }
      }
    }

    if (bestStump.gain <= 1e-6) break;
    stumps.push(bestStump);
    featureGains[bestStump.featureIdx] += bestStump.gain;
    for (let i = 0; i < n; i++) {
      const leaf = X[i][bestStump.featureIdx] <= bestStump.threshold ? bestStump.leftVal : bestStump.rightVal;
      F[i] += learningRate * leaf;
    }
  }

  return { baseLogOdd, learningRate, stumps, featureGains };
}

function predictBoostedDecisionStumps(ens: BoostedStumpsEnsemble, x: number[]): number {
  let f = ens.baseLogOdd;
  for (let i = 0; i < ens.stumps.length; i++) {
    const s = ens.stumps[i];
    f += ens.learningRate * (x[s.featureIdx] <= s.threshold ? s.leftVal : s.rightVal);
  }
  return 1 / (1 + Math.exp(-Math.max(-20, Math.min(20, f))));
}

export function evaluateQuantModelRegistry(candles: CandlestickData[]): QuantModelRegistryEntry[] {
  const rows = buildCausalFeatureRows(candles);
  const featureNames = ['log_return', 'ema_spread', 'rsi_14', 'atr_pct', 'hv_30', 'volume_zscore'] as const;

  // Build supervised dataset (target = next-day up)
  const Xraw: number[][] = [];
  const yAll: number[] = [];
  const fwdRets: number[] = [];
  for (let i = 0; i < rows.length - 1; i++) {
    const r = rows[i];
    const next = rows[i + 1];
    const vals = featureNames.map((f) => r[f]);
    if (vals.some((v) => v === null || !Number.isFinite(v)) || r.close <= 0 || next.close <= 0) continue;
    Xraw.push(vals as number[]);
    const fr = Math.log(next.close / r.close);
    fwdRets.push(fr);
    yAll.push(fr > 0 ? 1 : 0);
  }

  const latestFeatRow = [...rows]
    .reverse()
    .find((r) => featureNames.every((f) => r[f] !== null && Number.isFinite(r[f])));
  const latestX = latestFeatRow ? (featureNames.map((f) => latestFeatRow[f]) as number[]) : null;

  // 1. Purged Expanding Walk-Forward Logistic Regression (L2)
  const nSup = Xraw.length;
  const oosY: number[] = [];
  const oosP: number[] = [];
  const oosBoostP: number[] = [];
  const nSplits = 4;
  const minTrain = Math.max(40, Math.floor(nSup * 0.45));
  const purgeGap = 2;
  const stepWin = Math.max(10, Math.floor((nSup - minTrain - purgeGap * nSplits) / nSplits));

  const standardize = (trainX: number[][], testX: number[][]) => {
    const d = trainX[0].length;
    const ms: number[] = [];
    const sds: number[] = [];
    for (let j = 0; j < d; j++) {
      const col = trainX.map((r) => r[j]);
      ms.push(mean(col));
      sds.push(stdSample(col) || 1);
    }
    const tx = (M: number[][]) => M.map((r) => r.map((v, j) => (v - ms[j]) / sds[j]));
    return { tr: tx(trainX), te: tx(testX), ms, sds };
  };

  for (let f = 0; f < nSplits; f++) {
    const trEnd = minTrain + f * stepWin;
    const teStart = trEnd + purgeGap;
    const teEnd = Math.min(nSup, teStart + stepWin);
    if (teEnd - teStart < 5 || trEnd >= nSup) break;
    const { tr, te } = standardize(Xraw.slice(0, trEnd), Xraw.slice(teStart, teEnd));
    const trY = yAll.slice(0, trEnd);
    const w = fitLogisticL2(tr, trY, 1.0, 100);
    // Genuine Gradient-Boosted Decision Stumps (24 boosting stages, L2 leaf shrinkage)
    const boostEns = fitBoostedDecisionStumps(tr, trY, 24, 0.22, 3.0);

    for (let i = 0; i < te.length; i++) {
      oosY.push(yAll[teStart + i]);
      oosP.push(predictLogistic(w, te[i]));
      oosBoostP.push(predictBoostedDecisionStumps(boostEns, te[i]));
    }
  }

  let logProbUp: number | null = null;
  let boostProbUp: number | null = null;
  let featImp: Array<{ feature: string; importancePct: number }> = [];
  let boostFeatImp: Array<{ feature: string; importancePct: number }> = [];
  if (nSup >= 50 && latestX) {
    const { tr, te } = standardize(Xraw, [latestX]);
    const wFull = fitLogisticL2(tr, yAll, 1.0, 120);
    logProbUp = Number(predictLogistic(wFull, te[0]).toFixed(4));

    const boostFull = fitBoostedDecisionStumps(tr, yAll, 28, 0.22, 3.0);
    boostProbUp = Number(predictBoostedDecisionStumps(boostFull, te[0]).toFixed(4));

    const absW = wFull.slice(1).map((v) => Math.abs(v));
    const sumW = absW.reduce((a, b) => a + b, 0) || 1;
    featImp = featureNames
      .map((f, i) => ({ feature: f, importancePct: Number(((absW[i] / sumW) * 100).toFixed(1)) }))
      .sort((a, b) => b.importancePct - a.importancePct);

    const sumGain = boostFull.featureGains.reduce((a, b) => a + b, 0) || 1;
    boostFeatImp = featureNames
      .map((f, i) => ({
        feature: f,
        importancePct: Number((((boostFull.featureGains[i] || 0) / sumGain) * 100).toFixed(1)),
      }))
      .sort((a, b) => b.importancePct - a.importancePct);
  }

  const posMean = mean(fwdRets.filter((r) => r > 0)) || 0.015;
  const negMean = mean(fwdRets.filter((r) => r <= 0)) || -0.015;
  const logCal = computeCalibration(oosY, oosP);
  const boostCal = computeCalibration(oosY, oosBoostP);

  // 3. 3-State Gaussian HMM with Causal Iterative EM / State-Specific Variances & Transition Updating
  const driftObs: Array<{ drift: number; vol: number }> = [];
  for (let i = 14; i < rows.length; i++) {
    if (rows[i].close > 0 && rows[i - 14].close > 0 && rows[i].hv_30 !== null) {
      driftObs.push({
        drift: Math.log(rows[i].close / rows[i - 14].close) / 14,
        vol: (rows[i].hv_30 as number) / 100,
      });
    }
  }
  let hmmProbs = { bullish: 0.333, sideways: 0.334, bearish: 0.333 };
  let hmmLabel: 'bullish' | 'sideways' | 'bearish' = 'sideways';
  if (driftObs.length >= 40) {
    const warmup = Math.min(90, Math.floor(driftObs.length * 0.35));
    let trans = [
      [0.92, 0.06, 0.02],
      [0.05, 0.9, 0.05],
      [0.02, 0.06, 0.92],
    ];
    let alphaState = [1 / 3, 1 / 3, 1 / 3];
    const pastObs = driftObs.slice(0, warmup);
    let means: number[][] = [
      [-0.005, 0.55],
      [0, 0.45],
      [0.005, 0.5],
    ];
    let stateSdD = [0.006, 0.004, 0.005];
    let stateSdV = [0.12, 0.08, 0.1];

    // True Causal Forward-Backward Baum-Welch EM on trailing window with gamma-weighted
    // heteroskedastic variances and simultaneous row/column transition-matrix permutation
    const recalibrateCausalBaumWelch = () => {
      const win = pastObs.slice(-365);
      const T = win.length;
      if (T < 15) return;
      const winD = win.map((o) => o.drift);
      const winV = win.map((o) => o.vol);
      const sortedD = [...winD].sort((a, b) => a - b);
      const pickQ = (q: number) => sortedD[Math.min(sortedD.length - 1, Math.floor((sortedD.length - 1) * q))] ?? 0;
      const baseSdD = stdSample(winD) || 0.005;
      const baseSdV = stdSample(winV) || 0.1;
      const mV = mean(winV);

      means = [
        [pickQ(0.2), mV * 1.15],
        [pickQ(0.5), mV * 0.9],
        [pickQ(0.8), mV * 1.0],
      ];
      stateSdD = [baseSdD * 1.15, baseSdD * 0.85, baseSdD];
      stateSdV = [baseSdV * 1.15, baseSdV * 0.85, baseSdV];

      let pi = [1 / 3, 1 / 3, 1 / 3];

      // 3 Forward-Backward Baum-Welch EM iterations on strictly trailing causal window
      for (let em = 0; em < 3; em++) {
        // Precompute emission likelihoods B[t][s]
        const B: number[][] = new Array(T);
        for (let t = 0; t < T; t++) {
          const obs = win[t];
          const lk = [0, 0, 0];
          for (let s = 0; s < 3; s++) {
            const zD = (obs.drift - means[s][0]) / Math.max(1e-4, stateSdD[s]);
            const zV = (obs.vol - means[s][1]) / Math.max(1e-3, stateSdV[s]);
            lk[s] = Math.max(1e-12, Math.exp(-0.5 * (zD * zD + zV * zV)) / (stateSdD[s] * stateSdV[s]));
          }
          B[t] = lk;
        }

        // Scaled Forward pass: alpha[t][s] and scale factors c[t]
        const alpha: number[][] = new Array(T);
        const scales = new Array<number>(T).fill(1);
        alpha[0] = [pi[0] * B[0][0], pi[1] * B[0][1], pi[2] * B[0][2]];
        scales[0] = alpha[0][0] + alpha[0][1] + alpha[0][2] || 1;
        alpha[0] = [alpha[0][0] / scales[0], alpha[0][1] / scales[0], alpha[0][2] / scales[0]];

        for (let t = 1; t < T; t++) {
          const cur = [0, 0, 0];
          for (let s = 0; s < 3; s++) {
            const prior =
              alpha[t - 1][0] * trans[0][s] +
              alpha[t - 1][1] * trans[1][s] +
              alpha[t - 1][2] * trans[2][s];
            cur[s] = prior * B[t][s];
          }
          const c = cur[0] + cur[1] + cur[2] || 1;
          scales[t] = c;
          alpha[t] = [cur[0] / c, cur[1] / c, cur[2] / c];
        }

        // Scaled Backward pass: beta[t][s]
        const beta: number[][] = new Array(T);
        beta[T - 1] = [1, 1, 1];
        for (let t = T - 2; t >= 0; t--) {
          const cur = [0, 0, 0];
          const cNext = scales[t + 1] || 1;
          for (let i = 0; i < 3; i++) {
            cur[i] =
              (trans[i][0] * B[t + 1][0] * beta[t + 1][0] +
                trans[i][1] * B[t + 1][1] * beta[t + 1][1] +
                trans[i][2] * B[t + 1][2] * beta[t + 1][2]) /
              cNext;
          }
          beta[t] = cur;
        }

        // Smoothed state posteriors gamma[t][s] and pairwise transitions xi_t(a, b)
        const gamma: number[][] = new Array(T);
        const sumW = [1e-4, 1e-4, 1e-4];
        const sumD = [0, 0, 0];
        const sumV = [0, 0, 0];
        // Weak Dirichlet prior for numerical stability
        const transCounts = [
          [2.0, 0.25, 0.15],
          [0.25, 2.0, 0.25],
          [0.15, 0.25, 2.0],
        ];

        for (let t = 0; t < T; t++) {
          const g = [alpha[t][0] * beta[t][0], alpha[t][1] * beta[t][1], alpha[t][2] * beta[t][2]];
          const gSum = g[0] + g[1] + g[2] || 1;
          g[0] /= gSum;
          g[1] /= gSum;
          g[2] /= gSum;
          gamma[t] = g;
          for (let s = 0; s < 3; s++) {
            sumW[s] += g[s];
            sumD[s] += g[s] * win[t].drift;
            sumV[s] += g[s] * win[t].vol;
          }
          if (t < T - 1) {
            let xiSum = 0;
            const xi = [
              [0, 0, 0],
              [0, 0, 0],
              [0, 0, 0],
            ];
            for (let a = 0; a < 3; a++) {
              for (let b = 0; b < 3; b++) {
                const v = alpha[t][a] * trans[a][b] * B[t + 1][b] * beta[t + 1][b];
                xi[a][b] = v;
                xiSum += v;
              }
            }
            if (xiSum > 0) {
              for (let a = 0; a < 3; a++) {
                for (let b = 0; b < 3; b++) {
                  transCounts[a][b] += xi[a][b] / xiSum;
                }
              }
            }
          }
        }

        // Compute gamma-weighted means and variances BEFORE permuting states
        const rawMeans = [0, 1, 2].map((s) => ({
          oldIdx: s,
          mD: sumD[s] / sumW[s],
          mV: sumV[s] / sumW[s],
          varD: 0,
          varV: 0,
        }));
        for (let t = 0; t < T; t++) {
          const obs = win[t];
          for (let s = 0; s < 3; s++) {
            const w = gamma[t][s];
            rawMeans[s].varD += w * (obs.drift - rawMeans[s].mD) ** 2;
            rawMeans[s].varV += w * (obs.vol - rawMeans[s].mV) ** 2;
          }
        }
        for (let s = 0; s < 3; s++) {
          rawMeans[s].varD /= sumW[s];
          rawMeans[s].varV /= sumW[s];
        }

        // Sort states ascending by drift mean (0=bearish, 1=sideways, 2=bullish)
        // AND simultaneously permute BOTH rows & columns of transCounts + initial pi!
        rawMeans.sort((a, b) => a.mD - b.mD);
        const perm = rawMeans.map((r) => r.oldIdx);

        const nextTrans: number[][] = [
          [0, 0, 0],
          [0, 0, 0],
          [0, 0, 0],
        ];
        const nextPi = [0, 0, 0];
        for (let a = 0; a < 3; a++) {
          const oldA = perm[a];
          means[a] = [rawMeans[a].mD, rawMeans[a].mV];
          stateSdD[a] = Math.max(baseSdD * 0.35, Math.sqrt(Math.max(1e-10, rawMeans[a].varD)));
          stateSdV[a] = Math.max(baseSdV * 0.35, Math.sqrt(Math.max(1e-8, rawMeans[a].varV)));
          nextPi[a] = gamma[0][oldA];
          let rowSum = 0;
          for (let b = 0; b < 3; b++) {
            rowSum += transCounts[oldA][perm[b]];
          }
          // Dirichlet prior smoothing (alpha=0.25) prevents absorbing-state collapse to exact 0% probabilities
          const smoothAlpha = 0.25;
          for (let b = 0; b < 3; b++) {
            const rawProb =
              (transCounts[oldA][perm[b]] + smoothAlpha) /
              Math.max(1e-9, rowSum + 3 * smoothAlpha);
            nextTrans[a][b] = Math.max(0.015, rawProb);
          }
          const transNorm = nextTrans[a][0] + nextTrans[a][1] + nextTrans[a][2];
          nextTrans[a] = [
            nextTrans[a][0] / transNorm,
            nextTrans[a][1] / transNorm,
            nextTrans[a][2] / transNorm,
          ];
        }
        trans = nextTrans;
        const piSum = nextPi[0] + nextPi[1] + nextPi[2] || 1;
        pi = [nextPi[0] / piSum, nextPi[1] / piSum, nextPi[2] / piSum];
      }
    };

    recalibrateCausalBaumWelch();

    for (let i = warmup; i < driftObs.length; i++) {
      const o = driftObs[i];
      pastObs.push(o);
      if ((i - warmup) % 21 === 0) {
        recalibrateCausalBaumWelch();
      }
      const next = [0, 0, 0];
      for (let s = 0; s < 3; s++) {
        let pred = 0;
        for (let prev = 0; prev < 3; prev++) pred += alphaState[prev] * trans[prev][s];
        const zD = Math.max(-3.2, Math.min(3.2, (o.drift - means[s][0]) / Math.max(1e-4, stateSdD[s])));
        const zV = Math.max(-3.2, Math.min(3.2, (o.vol - means[s][1]) / Math.max(1e-3, stateSdV[s])));
        const emit = Math.exp(-0.5 * (zD * zD + zV * zV)) / (stateSdD[s] * stateSdV[s]);
        next[s] = pred * Math.max(1e-6, emit);
      }
      const norm = next[0] + next[1] + next[2] || 1;
      alphaState = [next[0] / norm, next[1] / norm, next[2] / norm];
    }
    hmmProbs = {
      bearish: Number(alphaState[0].toFixed(4)),
      sideways: Number(alphaState[1].toFixed(4)),
      bullish: Number(alphaState[2].toFixed(4)),
    };
    hmmLabel =
      alphaState[2] >= alphaState[0] && alphaState[2] >= alphaState[1]
        ? 'bullish'
        : alphaState[0] >= alphaState[1]
          ? 'bearish'
          : 'sideways';
  }

  // 4. Asymmetric GJR-GARCH(1,1) Conditional Volatility Forecast (1-step + Integrated 7-day average variance)
  const retsAll = rows.map((r) => r.log_return).filter((v): v is number => v !== null);
  const sampleVar = stdSample(retsAll) ** 2 || 0.0006;
  const garchAlpha = 0.065;
  const gjrGamma = 0.045; // Glosten-Jagannathan-Runkle downside leverage asymmetry
  const garchBeta = 0.875;
  const persistence = garchAlpha + 0.5 * gjrGamma + garchBeta; // 0.9625
  const garchOmega = sampleVar * Math.max(0.01, 1 - persistence);
  let hVar = sampleVar;
  for (const r of retsAll) {
    const negInd = r < 0 ? 1 : 0;
    hVar = garchOmega + (garchAlpha + gjrGamma * negInd) * r * r + garchBeta * hVar;
  }
  const nextDayVar = hVar;
  let stepVar = nextDayVar;
  let integrated7dVarSum = nextDayVar;
  for (let step = 1; step < 7; step++) {
    stepVar = garchOmega + persistence * stepVar;
    integrated7dVarSum += stepVar;
  }
  const h7Avg = integrated7dVarSum / 7;
  const garchNextAnnVol = Number((Math.sqrt(nextDayVar * 365) * 100).toFixed(2));
  const garch7dAnnVol = Number((Math.sqrt(h7Avg * 365) * 100).toFixed(2));

  // 5. 2-State Innovation-Adaptive Local Linear Trend Kalman Filter [log_level, velocity]
  const closes = rows.map((r) => r.close).filter((c) => c > 0);
  let kLevel = Math.log(closes[0] || 60000);
  let kVel = 0;
  let p00 = 0.01;
  let p01 = 0;
  let p11 = 0.001;
  const q0 = 2.5e-4;
  const q1 = 2.5e-5;
  let rNoise = 8e-4; // ~2.8% daily observation noise baseline, adapted online via innovation EWMA
  let lastInnovZ = 0;
  let nextPredictiveVar = rNoise + q0;
  for (const c of closes) {
    const y = Math.log(c);
    const x0 = kLevel + kVel;
    const x1 = kVel;
    const np00 = p00 + 2 * p01 + p11 + q0;
    const np01 = p01 + p11;
    const np11 = p11 + q1;
    const S = np00 + rNoise;
    const k0 = np00 / S;
    const k1 = np01 / S;
    const innov = y - x0;
    kLevel = x0 + k0 * innov;
    kVel = x1 + k1 * innov;
    p00 = (1 - k0) * np00;
    p01 = (1 - k0) * np01;
    p11 = np11 - k1 * np01;
    lastInnovZ = innov / Math.sqrt(Math.max(1e-12, S));
    // Online Myers-Tapley innovation variance adaptation (clamped to realistic BTC daily bounds)
    const obsVarEst = Math.max(1.5e-4, Math.min(4e-3, innov * innov - np00));
    rNoise = 0.94 * rNoise + 0.06 * obsVarEst;
    // Exact 1-step-ahead predictive log-return variance Var(y_{t+1} - y_t | F_t)
    nextPredictiveVar = p00 + 2 * p01 + p11 + q0 + rNoise;
  }
  const kalmanNextPrice = Math.exp(kLevel + kVel);
  const lastPrice = closes[closes.length - 1] || kalmanNextPrice;
  const kalmanExpRetPct = Number((((kalmanNextPrice / lastPrice) - 1) * 100).toFixed(2));
  const kalmanStepStdPct = Math.max(0.6, Math.sqrt(Math.max(1e-6, nextPredictiveVar)) * 100);

  return [
    {
      key: 'logistic_l2',
      nameVi: 'Hồi Quy Logistic L2 — Research Benchmark (1D Direction)',
      nameEn: 'L2 Logistic Classifier — Research Benchmark (1D Direction)',
      family: 'Research Benchmark (Direction)',
      version: 'v1.2.0',
      horizon: '24H',
      probabilityUp: logProbUp,
      expectedReturnPct:
        logProbUp !== null ? Number(((logProbUp * posMean + (1 - logProbUp) * negMean) * 100).toFixed(2)) : null,
      predictedVolAnnPct: null,
      accuracyPct: logCal.accuracyPct,
      rocAuc: logCal.rocAuc,
      brierScore: logCal.brierScore,
      logLoss: logCal.logLoss,
      oosSamples: oosY.length,
      validationProtocol: `Purged Walk-Forward (${nSplits} folds, gap=${purgeGap}d) • Non-Action Benchmark`,
      reliabilityBins: logCal.bins,
      featureImportance: featImp,
    },
    {
      key: 'boosted_stumps',
      nameVi: 'LogitBoost Stumps — Research Benchmark (1D Direction)',
      nameEn: 'LogitBoost Stumps — Research Benchmark (1D Direction)',
      family: 'Research Benchmark (Direction)',
      version: 'v2.0.0',
      horizon: '24H',
      probabilityUp: boostProbUp,
      expectedReturnPct:
        boostProbUp !== null ? Number(((boostProbUp * posMean + (1 - boostProbUp) * negMean) * 100).toFixed(2)) : null,
      predictedVolAnnPct: null,
      accuracyPct: boostCal.accuracyPct,
      rocAuc: boostCal.rocAuc,
      brierScore: boostCal.brierScore,
      logLoss: boostCal.logLoss,
      oosSamples: oosY.length,
      validationProtocol: `Purged Walk-Forward (28 Stumps, ν=0.22, L2 Leaf=3.0)`,
      reliabilityBins: boostCal.bins,
      featureImportance: boostFeatImp.length > 0 ? boostFeatImp : featImp,
    },
    {
      key: 'hmm_3state',
      nameVi: 'Mô Hình Markov Ẩn 3 Trạng Thái (Baum-Welch EM HMM)',
      nameEn: '3-State Heteroskedastic Baum-Welch HMM',
      family: 'Latent Regime Model',
      version: 'v2.0.0',
      horizon: '1D Regime',
      probabilityUp: hmmProbs.bullish,
      expectedReturnPct: null,
      predictedVolAnnPct: null,
      regimeLabel: hmmLabel,
      regimeProbabilities: hmmProbs,
      accuracyPct: null,
      rocAuc: null,
      brierScore: null,
      logLoss: null,
      oosSamples: driftObs.length,
      validationProtocol: 'Causal Baum-Welch EM + State-Specific Covariance Filter',
    },
    {
      key: 'garch_11',
      nameVi: 'Mô Hình Biến Động Bất Đối Xứng GJR-GARCH(1,1)',
      nameEn: 'Asymmetric GJR-GARCH(1,1) Integrated Volatility',
      family: 'Volatility Forecasting',
      version: 'v2.0.0',
      horizon: '1D / 7D Integrated Vol',
      probabilityUp: null,
      expectedReturnPct: null,
      predictedVolAnnPct: garchNextAnnVol,
      accuracyPct: null,
      rocAuc: null,
      brierScore: null,
      logLoss: null,
      oosSamples: retsAll.length,
      validationProtocol: 'Asymmetric GJR-GARCH(1,1) (α=0.065, γ=0.045, β=0.875)',
      extra: {
        next_day_vol_pct: garchNextAnnVol,
        horizon_7d_vol_pct: garch7dAnnVol,
        persistence: Number(persistence.toFixed(4)),
      },
    },
    {
      key: 'kalman_trend',
      nameVi: 'Bộ Lọc Kalman Thích Nghi Đổi Mới (Adaptive State-Space)',
      nameEn: 'Innovation-Adaptive Kalman Trend Filter',
      family: 'State-Space Filter',
      version: 'v2.0.0',
      horizon: '24H Trend',
      probabilityUp: Number(normalCdf(kalmanExpRetPct / kalmanStepStdPct).toFixed(4)),
      expectedReturnPct: kalmanExpRetPct,
      predictedVolAnnPct: null,
      accuracyPct: null,
      rocAuc: null,
      brierScore: null,
      logLoss: null,
      oosSamples: closes.length,
      validationProtocol: 'Myers-Tapley Innovation-Adaptive Local Linear Trend',
      extra: {
        filtered_trend_usd: Math.round(Math.exp(kLevel)),
        innovation_zscore: Number(lastInnovZ.toFixed(3)),
      },
    },
  ];
}

export function computeConfigurableCompositeScore(
  candles: CandlestickData[],
  weights: { trend: number; momentum: number; onchain: number; derivatives: number; volatility: number },
  externalZ: { onchainZ?: number | null; derivativesZ?: number | null }
): CompositeQuantScoreResult {
  const rows = buildCausalFeatureRows(candles);
  const latest = rows[rows.length - 1];
  const rawMap: Record<'trend' | 'momentum' | 'onchain' | 'derivatives' | 'volatility', number | null> = {
    trend: latest?.z_trend ?? null,
    momentum: latest?.z_momentum ?? null,
    onchain: externalZ.onchainZ !== undefined && externalZ.onchainZ !== null && Number.isFinite(externalZ.onchainZ) ? externalZ.onchainZ : null,
    derivatives: externalZ.derivativesZ !== undefined && externalZ.derivativesZ !== null && Number.isFinite(externalZ.derivativesZ) ? externalZ.derivativesZ : null,
    volatility: latest?.z_volatility ?? null,
  };

  const keys: Array<'trend' | 'momentum' | 'onchain' | 'derivatives' | 'volatility'> = [
    'trend',
    'momentum',
    'onchain',
    'derivatives',
    'volatility',
  ];
  const availWeightSum = keys.reduce(
    (sum, k) => (rawMap[k] !== null ? sum + Math.max(0, weights[k]) : sum),
    0
  );

  let qZ = 0;
  const pillars = keys.map((k) => {
    const val = rawMap[k];
    const avail = val !== null;
    const effW = avail && availWeightSum > 0 ? Math.max(0, weights[k]) / availWeightSum : 0;
    if (avail) qZ += effW * (val as number);
    return {
      key: k,
      zScore: avail ? Number((val as number).toFixed(3)) : null,
      configuredWeight: weights[k],
      effectiveWeight: Number(effW.toFixed(4)),
      available: avail,
    };
  });

  if (availWeightSum <= 0) {
    return { scoreZ: null, score0To100: null, pillars };
  }
  const score0To100 = Number((100 / (1 + Math.exp(-1.15 * qZ))).toFixed(1));
  return { scoreZ: Number(qZ.toFixed(3)), score0To100, pillars };
}

export interface BmaModelConsensusResult {
  bmaProbUpPct: number | null;
  modelDisagreementSdPct: number;
  effectiveModelCount: number;
  consensusBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  weights: Record<string, number>;
}

/**
 * Computes Bayesian Model Averaging (BMA) directional consensus across active registry models
 * using exponential inverse OOS Brier evidence weights (favors lowest out-of-sample calibration error).
 */
export function computeBmaModelRegistryConsensus(
  models: QuantModelRegistryEntry[]
): BmaModelConsensusResult {
  const candidates = models.filter(
    (m) => m.probabilityUp !== null && Number.isFinite(m.probabilityUp)
  );
  if (candidates.length === 0) {
    return {
      bmaProbUpPct: null,
      modelDisagreementSdPct: 0,
      effectiveModelCount: 0,
      consensusBias: 'NEUTRAL',
      weights: {},
    };
  }

  const rawScores = candidates.map((m) =>
    m.brierScore !== null && Number.isFinite(m.brierScore)
      ? Math.exp(-10 * Math.max(0.05, m.brierScore))
      : Math.exp(-10 * 0.255) * 0.55
  );
  const totalScore = rawScores.reduce((a, b) => a + b, 0) || 1;

  const weights: Record<string, number> = {};
  let bmaProb = 0;
  let weightSqSum = 0;

  for (let i = 0; i < candidates.length; i++) {
    const w = rawScores[i] / totalScore;
    const p = Math.max(0, Math.min(1, candidates[i].probabilityUp as number));
    weights[candidates[i].key] = Number(w.toFixed(4));
    bmaProb += w * p;
    weightSqSum += w * w;
  }

  let varSum = 0;
  for (let i = 0; i < candidates.length; i++) {
    const w = rawScores[i] / totalScore;
    const p = Math.max(0, Math.min(1, candidates[i].probabilityUp as number));
    varSum += w * (p - bmaProb) * (p - bmaProb);
  }

  const bmaProbUpPct = Number((bmaProb * 100).toFixed(1));
  const modelDisagreementSdPct = Number((Math.sqrt(Math.max(0, varSum)) * 100).toFixed(1));
  const effectiveModelCount = Number((1 / Math.max(1e-6, weightSqSum)).toFixed(2));
  const consensusBias: BmaModelConsensusResult['consensusBias'] =
    bmaProbUpPct >= 54 ? 'BULLISH' : bmaProbUpPct <= 46 ? 'BEARISH' : 'NEUTRAL';

  return {
    bmaProbUpPct,
    modelDisagreementSdPct,
    effectiveModelCount,
    consensusBias,
    weights,
  };
}


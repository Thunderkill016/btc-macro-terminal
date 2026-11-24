import type { CandlestickData, LpplsBubbleIndicatorResult } from '../../types';

const LPPLS_WINDOWS = [60, 90, 120, 160, 210, 270, 340] as const;
const GRID_M = [0.25, 0.45, 0.65, 0.85] as const;
const GRID_OMEGA = [6.0, 8.0, 10.0, 12.0] as const;
const GRID_DT_C = [5, 14, 30, 50] as const;

interface LinearFitCandidate {
  A: number;
  B: number;
  C1: number;
  C2: number;
  m: number;
  omega: number;
  dtC: number;
  sse: number;
  r2: number;
}

/**
 * Solves a 4x4 symmetric linear system via Gaussian elimination with partial pivoting.
 */
function solve4x4(mat: number[][], rhs: number[]): [number, number, number, number] | null {
  const a = [
    [mat[0][0], mat[0][1], mat[0][2], mat[0][3], rhs[0]],
    [mat[1][0], mat[1][1], mat[1][2], mat[1][3], rhs[1]],
    [mat[2][0], mat[2][1], mat[2][2], mat[2][3], rhs[2]],
    [mat[3][0], mat[3][1], mat[3][2], mat[3][3], rhs[3]],
  ];

  for (let col = 0; col < 4; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(a[col][col]);
    for (let r = col + 1; r < 4; r++) {
      const v = Math.abs(a[r][col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }

    const diag = a[col][col];
    for (let j = col; j < 5; j++) a[col][j] /= diag;

    for (let r = 0; r < 4; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      if (factor === 0) continue;
      for (let j = col; j < 5; j++) {
        a[r][j] -= factor * a[col][j];
      }
    }
  }

  return [a[0][4], a[1][4], a[2][4], a[3][4]];
}

function fitLpplsWindow(logPrices: Float64Array, endIdx: number, winLen: number): LinearFitCandidate | null {
  const n = winLen + 1;
  const startIdx = endIdx - winLen;
  if (startIdx < 0 || n < 30) return null;

  let ySum = 0;
  for (let i = 0; i < n; i++) {
    ySum += logPrices[startIdx + i];
  }
  const yMean = ySum / n;

  let sst = 0;
  for (let i = 0; i < n; i++) {
    const d = logPrices[startIdx + i] - yMean;
    sst += d * d;
  }
  if (sst < 1e-9) return null;

  const phi1 = new Float64Array(n);
  const phi2 = new Float64Array(n);
  const phi3 = new Float64Array(n);
  let best: LinearFitCandidate | null = null;

  for (let dIdx = 0; dIdx < GRID_DT_C.length; dIdx++) {
    const dtC = GRID_DT_C[dIdx];
    const lnTau = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      lnTau[i] = Math.log((winLen - i) + dtC);
    }

    for (let mIdx = 0; mIdx < GRID_M.length; mIdx++) {
      const m = GRID_M[mIdx];
      const fArr = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        fArr[i] = Math.exp(m * lnTau[i]);
      }

      for (let oIdx = 0; oIdx < GRID_OMEGA.length; oIdx++) {
        const omega = GRID_OMEGA[oIdx];

        let s1 = 0;
        let s2 = 0;
        let s3 = 0;
        let s11 = 0;
        let s12 = 0;
        let s13 = 0;
        let s22 = 0;
        let s23 = 0;
        let s33 = 0;
        let sy1 = 0;
        let sy2 = 0;
        let sy3 = 0;

        for (let i = 0; i < n; i++) {
          const f = fArr[i];
          const phase = omega * lnTau[i];
          const g = f * Math.cos(phase);
          const h = f * Math.sin(phase);
          const y = logPrices[startIdx + i];
          phi1[i] = f;
          phi2[i] = g;
          phi3[i] = h;

          s1 += f;
          s2 += g;
          s3 += h;
          s11 += f * f;
          s12 += f * g;
          s13 += f * h;
          s22 += g * g;
          s23 += g * h;
          s33 += h * h;
          sy1 += y * f;
          sy2 += y * g;
          sy3 += y * h;
        }

        const xtx = [
          [n + 1e-9, s1, s2, s3],
          [s1, s11 + 1e-9, s12, s13],
          [s2, s12, s22 + 1e-9, s23],
          [s3, s13, s23, s33 + 1e-9],
        ];
        const xty = [ySum, sy1, sy2, sy3];
        const coef = solve4x4(xtx, xty);
        if (!coef) continue;

        const [A, B, C1, C2] = coef;
        if (!Number.isFinite(A) || !Number.isFinite(B) || !Number.isFinite(C1) || !Number.isFinite(C2)) {
          continue;
        }

        let sse = 0;
        for (let i = 0; i < n; i++) {
          const yHat = A + B * phi1[i] + C1 * phi2[i] + C2 * phi3[i];
          const err = logPrices[startIdx + i] - yHat;
          sse += err * err;
        }

        if (!best || sse < best.sse) {
          best = {
            A,
            B,
            C1,
            C2,
            m,
            omega,
            dtC,
            sse,
            r2: 1 - sse / sst,
          };
        }
      }
    }
  }

  return best;
}

function medianNumber(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Computes strictly causal Filimonov-Sornette (2013) LPPLS (Log-Periodic Power Law Singularity)
 * bubble and capitulation confidence across multiple trailing causal horizons up to the latest candle.
 */
export function computeCausalLpplsIndicator(candles: CandlestickData[]): LpplsBubbleIndicatorResult {
  const validCloses: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i]?.close;
    if (Number.isFinite(c) && c > 0) {
      validCloses.push(c);
    }
  }

  const candidateWindows = LPPLS_WINDOWS.filter((w) => w <= validCloses.length - 1);
  if (validCloses.length < 90 || candidateWindows.length === 0) {
    return {
      posBubbleConfidencePct: 0,
      negBubbleConfidencePct: 0,
      regime: 'NEUTRAL_NO_SINGULARITY',
      medianCriticalDaysAhead: null,
      bestFitR2: 0,
      qualifiedPosWindows: 0,
      qualifiedNegWindows: 0,
      totalWindows: 0,
      summaryVi: 'Chưa đủ dữ liệu nến (≥ 90 ngày) để quét pha kỳ dị LPPLS.',
      summaryEn: 'Insufficient daily history (≥ 90 candles required) for multi-scale LPPLS scan.',
    };
  }

  const logPrices = new Float64Array(validCloses.length);
  for (let i = 0; i < validCloses.length; i++) {
    logPrices[i] = Math.log(validCloses[i]);
  }
  const endIdx = validCloses.length - 1;

  let qualifiedPosWindows = 0;
  let qualifiedNegWindows = 0;
  let bestFitR2 = 0;
  const posCriticalDays: number[] = [];
  const negCriticalDays: number[] = [];

  for (const winLen of candidateWindows) {
    const fit = fitLpplsWindow(logPrices, endIdx, winLen);
    if (!fit) continue;
    if (fit.r2 > bestFitR2) bestFitR2 = fit.r2;
    if (fit.r2 < 0.72) continue;

    const cAmp = Math.hypot(fit.C1, fit.C2);
    const damping = (fit.m * Math.abs(fit.B)) / Math.max(1e-9, fit.omega * cAmp);
    const oscillations = (fit.omega / (2 * Math.PI)) * Math.log((winLen + fit.dtC) / fit.dtC);
    const superExpAmp = Math.abs(fit.B) * Math.pow(winLen, fit.m);

    if (damping < 0.5 || oscillations < 1.5 || superExpAmp < 0.15) {
      continue;
    }

    if (fit.B < 0) {
      qualifiedPosWindows++;
      posCriticalDays.push(fit.dtC);
    } else if (fit.B > 0) {
      qualifiedNegWindows++;
      negCriticalDays.push(fit.dtC);
    }
  }

  const totalWindows = candidateWindows.length;
  const posBubbleConfidencePct = Number(((100 * qualifiedPosWindows) / totalWindows).toFixed(1));
  const negBubbleConfidencePct = Number(((100 * qualifiedNegWindows) / totalWindows).toFixed(1));
  const roundedR2 = Number(Math.max(0, Math.min(1, bestFitR2)).toFixed(3));

  let regime: LpplsBubbleIndicatorResult['regime'] = 'NEUTRAL_NO_SINGULARITY';
  let medianCriticalDaysAhead: number | null = null;
  if (posBubbleConfidencePct >= 30 && posBubbleConfidencePct > negBubbleConfidencePct) {
    regime = 'POSITIVE_BUBBLE_WARNING';
    medianCriticalDaysAhead = medianNumber(posCriticalDays);
  } else if (negBubbleConfidencePct >= 30 && negBubbleConfidencePct > posBubbleConfidencePct) {
    regime = 'NEGATIVE_BUBBLE_CAPITULATION';
    medianCriticalDaysAhead = medianNumber(negCriticalDays);
  }

  let summaryVi: string;
  let summaryEn: string;
  if (regime === 'POSITIVE_BUBBLE_WARNING') {
    summaryVi = `Cảnh báo bong bóng tăng siêu mũ LPPLS (${posBubbleConfidencePct}% · ${qualifiedPosWindows}/${totalWindows} khung): đà tăng tăng tốc kém bền vững, cửa sổ tới hạn trung vị ~${medianCriticalDaysAhead ?? '—'} ngày.`;
    summaryEn = `LPPLS Positive Bubble Warning (${posBubbleConfidencePct}% · ${qualifiedPosWindows}/${totalWindows} windows): super-exponential blow-off acceleration detected, median critical horizon ~${medianCriticalDaysAhead ?? '—'}D.`;
  } else if (regime === 'NEGATIVE_BUBBLE_CAPITULATION') {
    summaryVi = `Tín hiệu bán tháo hoảng loạn LPPLS (${negBubbleConfidencePct}% · ${qualifiedNegWindows}/${totalWindows} khung): gia tốc xả xuống vùng cạn cung đáy, cửa sổ đảo chiều trung vị ~${medianCriticalDaysAhead ?? '—'} ngày.`;
    summaryEn = `LPPLS Negative Bubble Capitulation (${negBubbleConfidencePct}% · ${qualifiedNegWindows}/${totalWindows} windows): super-exponential selloff approaching capitulation singularity, median horizon ~${medianCriticalDaysAhead ?? '—'}D.`;
  } else {
    summaryVi = `Không có kỳ dị bong bóng/đầu hàng (Pos ${posBubbleConfidencePct}% · Neg ${negBubbleConfidencePct}% · Max R² ${roundedR2.toFixed(2)}): giá vận động tự nhiên trong biên độ chu kỳ.`;
    summaryEn = `No LPPLS singularity active (Pos ${posBubbleConfidencePct}% · Neg ${negBubbleConfidencePct}% · Best R² ${roundedR2.toFixed(2)}): price evolves organically without blow-off instability.`;
  }

  return {
    posBubbleConfidencePct,
    negBubbleConfidencePct,
    regime,
    medianCriticalDaysAhead,
    bestFitR2: roundedR2,
    qualifiedPosWindows,
    qualifiedNegWindows,
    totalWindows,
    summaryVi,
    summaryEn,
  };
}

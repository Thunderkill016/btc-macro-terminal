/**
 * Goi 2: Adaptive Conformal Inference (Gibbs & Candes 2021) + Honest Calibration Metadata.
 * Zero external dependencies — safe across Browser, Cloudflare Worker, and Vitest.
 */

export interface AciUpdateResult {
  nextAlpha: number;
  intervalTargetCoverage: number;
}

export interface AciSequenceSummary {
  targetCoverage: number;
  gamma: number;
  delaySteps: number;
  staticCoverage: number;
  aciCoverage: number;
  finalAlpha: number;
  rolling90dCoverage: number[];
}

export const DEFAULT_ACI_TARGET_ALPHA = 0.2;
export const DEFAULT_ACI_GAMMA = 0.005;

/**
 * alpha_{t+1} = clamp(alpha_t + gamma * (alpha - err_t), 0.01, 0.99)
 * where err_t = 1 if realized outcome fell outside the interval, else 0.
 */
export function updateAciAlpha(
  alphaT: number,
  errT: 0 | 1,
  targetAlpha = DEFAULT_ACI_TARGET_ALPHA,
  gamma = DEFAULT_ACI_GAMMA
): AciUpdateResult {
  const raw = alphaT + gamma * (targetAlpha - errT);
  const nextAlpha = Math.max(0.01, Math.min(0.99, Number(raw.toFixed(6))));
  return {
    nextAlpha,
    intervalTargetCoverage: Number((1 - nextAlpha).toFixed(4)),
  };
}

function empiricalQuantile(sortedVals: number[], q: number): number {
  if (sortedVals.length === 0) return 0;
  const pos = q * (sortedVals.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sortedVals[lo];
  const frac = pos - lo;
  return sortedVals[lo] * (1 - frac) + sortedVals[hi] * frac;
}

/**
 * Runs strictly delayed-feedback ACI over a nonconformity score series.
 * At step t, only outcomes resolved at <= t - delaySteps are visible.
 */
export function runDelayedAciSequence(
  nonconformityScores: readonly number[],
  options?: {
    targetAlpha?: number;
    gamma?: number;
    delaySteps?: number;
    warmup?: number;
  }
): AciSequenceSummary {
  const targetAlpha = options?.targetAlpha ?? DEFAULT_ACI_TARGET_ALPHA;
  const gamma = options?.gamma ?? DEFAULT_ACI_GAMMA;
  const delaySteps = Math.max(1, options?.delaySteps ?? 90);
  const warmup = Math.max(30, options?.warmup ?? 120);

  let alphaT = targetAlpha;
  const aciCovered: number[] = [];
  const staticCovered: number[] = [];

  for (let t = warmup + delaySteps; t < nonconformityScores.length; t++) {
    const resolvedEnd = t - delaySteps + 1;
    const hist = nonconformityScores.slice(0, resolvedEnd).sort((a, b) => a - b);
    if (hist.length < 30) continue;

    const resolvedIdx = t - delaySteps - (warmup + delaySteps);
    if (resolvedIdx >= 0 && resolvedIdx < aciCovered.length) {
      const errResolved: 0 | 1 = aciCovered[resolvedIdx] === 1 ? 0 : 1;
      alphaT = updateAciAlpha(alphaT, errResolved, targetAlpha, gamma).nextAlpha;
    }

    const qAci = empiricalQuantile(hist, Math.max(0.01, Math.min(0.99, 1 - alphaT)));
    const qStatic = empiricalQuantile(hist, 1 - targetAlpha);
    const s = nonconformityScores[t];
    aciCovered.push(s <= qAci ? 1 : 0);
    staticCovered.push(s <= qStatic ? 1 : 0);
  }

  const n = Math.max(aciCovered.length, 1);
  const rolling90dCoverage: number[] = [];
  for (let i = 89; i < aciCovered.length; i++) {
    let s = 0;
    for (let j = i - 89; j <= i; j++) s += aciCovered[j];
    rolling90dCoverage.push(Number((s / 90).toFixed(4)));
  }

  return {
    targetCoverage: Number((1 - targetAlpha).toFixed(4)),
    gamma,
    delaySteps,
    staticCoverage: Number((staticCovered.reduce((a, b) => a + b, 0) / n).toFixed(4)),
    aciCoverage: Number((aciCovered.reduce((a, b) => a + b, 0) / n).toFixed(4)),
    finalAlpha: Number(alphaT.toFixed(4)),
    rolling90dCoverage,
  };
}

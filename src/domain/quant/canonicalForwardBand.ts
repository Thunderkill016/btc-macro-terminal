/**
 * Single Canonical Forward Price-Band Function (P0-4).
 * Shared across UI, SSR digest, SHA-256 Forecast Ledger, and Walk-Forward checks.
 *
 * Empirical z multipliers on a live volatility input. Keep the legacy modelId
 * for existing clients and immutable ledger records. The offline Gaussian EWMA
 * experiment has different quantiles and volatility inputs.
 *
 * Ornstein-Uhlenbeck (OU) mean-reversion cones are NOT backtested for the live
 * equilibrium anchor (65% Power Law + 35% TMM) and MUST be labeled scenario-only.
 */

export interface CanonicalForwardBand {
  modelId: 'rw_student_t_calibrated';
  modelLabelVi: string;
  modelLabelEn: string;
  horizonDays: number;
  spotUsd: number;
  annualVolPct: number;
  sigmaHorizon: number;
  p5: number;
  p10: number;
  p15: number;
  p25: number;
  p50: number;
  p75: number;
  p85: number;
  p90: number;
  p95: number;
  isBacktested: false;
  calibrationNote: string;
}

export function computeCanonicalForwardBand(params: {
  spotUsd: number;
  annualVolPct: number; // e.g. 55 for 55% (also accepts decimal 0.55 cleanly)
  horizonDays: number;
}): CanonicalForwardBand {
  const spot = Number.isFinite(params.spotUsd) && params.spotUsd > 0 ? params.spotUsd : 0;
  const rawVol = Number.isFinite(params.annualVolPct) ? params.annualVolPct : 45;
  const volPct = rawVol > 0 && rawVol <= 2.5 ? rawVol * 100 : rawVol;
  const clampedVolPct = Math.max(18, Math.min(150, volPct));
  const horizon = Math.max(1, Math.min(365, Math.round(params.horizonDays || 90)));
  const sigma = (clampedVolPct / 100) * Math.sqrt(horizon / 365);

  const q = (z: number) => Math.round(spot * Math.exp(z * sigma));
  return {
    modelId: 'rw_student_t_calibrated',
    modelLabelVi: 'Kịch bản biến động · Chưa kiểm định riêng',
    modelLabelEn: 'Volatility scenario · No matching backtest',
    horizonDays: horizon,
    spotUsd: Math.round(spot),
    annualVolPct: Number(clampedVolPct.toFixed(2)),
    sigmaHorizon: Number(sigma.toFixed(4)),
    p5: q(-1.72),
    p10: q(-1.31),
    p15: q(-1.08),
    p25: q(-0.69),
    p50: Math.round(spot),
    p75: q(0.69),
    p85: q(1.12),
    p90: q(1.31),
    p95: q(1.81),
    isBacktested: false,
    calibrationNote: 'Scenario only. The live volatility input and fixed multipliers differ from the Gaussian EWMA backtest.',
  };
}

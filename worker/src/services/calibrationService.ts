/**
 * ==============================================================================
 * Empirical Model Card & Calibrated RW-EWMA + ACI 90D Cone Service (Gói 1 & 2)
 * ==============================================================================
 * Curated directly from verified repository artifacts:
 *  - model_card.json (schema goi-1.model-card.v1, commit 1c08260, config 0f4557fc660fe4be)
 *  - goi2_calibration.json (schema goi-2.calibration.v1, commit e0d503a)
 *
 * License-safe: excludes ICE BofA HY OAS and does not claim Coin Metrics public redistribution.
 * Honesty invariant: ui_language_tier stays VALUATION_AND_CONTEXT_ONLY while BSS 95% CI crosses 0.
 */

export interface AblationModelRow {
  id: string;
  labelVi: string;
  labelEn: string;
  bss: number;
  ci95Low: number;
  ci95High: number;
  ece: number;
}

export interface ConeBenchmarkRow {
  id: string;
  label: string;
  meanPinballLoss: number;
  crpsProxy: number;
  coverage80Pct: number;
  coverageGapPp: number;
  strictlyMonotonic: boolean;
}

export interface CalibratedCone90d {
  horizonDays: 90;
  method: 'rw_ewma_vol_aci_v1';
  spotUsd: number;
  annualizedVolPct: number;
  aciAlphaT: number;
  effectiveNominalCoveragePct: number;
  empirical12mCoveragePct: number;
  meanPinballLoss: number;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
  isBacktested: true;
  calibration_status: 'calibrated_rw_ewma_aci_80pm3pp';
  noteVi: string;
}

export const CALIBRATION_MODEL_CARD = {
  schema_version: 'goi-1-2.public-card.v1',
  model_card_commit: '1c08260',
  calibration_commit: 'e0d503a',
  config_hash: '0f4557fc660fe4be',
  generated_at_utc: '2026-12-21T13:44:36Z',
  honest_verdict: {
    ui_language_tier: 'VALUATION_AND_CONTEXT_ONLY' as const,
    composite_4p_beats_climatology_r90_ci95: false,
    composite_7f_beats_mvrv_alone_r90_ci95: false,
    summary_vi:
      'Khoảng tin cậy 95% (block bootstrap) của điểm BSS cho tổ hợp trụ vẫn chứa 0 trên R30/R90. Giao diện công khai giữ ở vai trò định giá & quản trị rủi ro.',
    summary_en:
      'Block-bootstrap 95% CIs for composite BSS cross zero on R30/R90. Public UI frames outputs strictly as valuation and risk context.',
  },
  leakage_checks: {
    permutation_test: {
      target: 'P(R90 > 0) shuffled',
      bss_shuffled: -0.0138,
      threshold_abs_lt: 0.05,
      passed: true,
    },
    lag_1_step_check: {
      bss_t: -0.0417,
      bss_t_minus_1: -0.0402,
      delta_lag_minus_t: 0.0015,
      passed: true,
    },
  },
  track_a_r30: {
    horizon_days: 30,
    n_eval_days: 3832,
    n_eff: 127,
    models: [
      { id: 'random_walk_ewma_vol', labelVi: 'RW + EWMA Vol (baseline)', labelEn: 'RW + EWMA Vol', bss: 0.0208, ci95Low: -0.0347, ci95High: 0.0709, ece: 0.0423 },
      { id: 'dist_200w_ma', labelVi: 'Khoảng cách MA200W', labelEn: 'Dist to 200W MA', bss: 0.0039, ci95Low: -0.0217, ci95High: 0.027, ece: 0.0749 },
      { id: 'composite_price_fixed_score', labelVi: 'Điểm cố định (giá)', labelEn: 'Fixed price score', bss: 0.0007, ci95Low: -0.0341, ci95High: 0.0304, ece: 0.0639 },
      { id: 'climatology', labelVi: 'Climatology (tỷ lệ nền)', labelEn: 'Climatology', bss: 0.0, ci95Low: 0.0, ci95High: 0.0, ece: 0.0609 },
      { id: 'mayer_multiple', labelVi: 'Mayer Multiple', labelEn: 'Mayer Multiple', bss: -0.0088, ci95Low: -0.0224, ci95High: 0.0055, ece: 0.0851 },
      { id: 'composite_price_4pillar', labelVi: 'Tổ hợp 4 trụ (giá)', labelEn: '4-pillar composite', bss: -0.067, ci95Low: -0.1814, ci95High: 0.0474, ece: 0.1159 },
    ] as AblationModelRow[],
  },
  track_a_max_dd90: {
    horizon_days: 90,
    n_eval_days: 3772,
    n_eff: 41,
    models: [
      { id: 'dist_200w_ma', labelVi: 'Khoảng cách MA200W', labelEn: 'Dist to 200W MA', bss: 0.1376, ci95Low: 0.0033, ci95High: 0.2612, ece: 0.0457 },
      { id: 'composite_price_4pillar', labelVi: 'Tổ hợp 4 trụ (giá)', labelEn: '4-pillar composite', bss: 0.1139, ci95Low: -0.1044, ci95High: 0.2991, ece: 0.1114 },
      { id: 'composite_price_fixed_score', labelVi: 'Điểm cố định (giá)', labelEn: 'Fixed price score', bss: 0.0676, ci95Low: -0.0844, ci95High: 0.2129, ece: 0.0781 },
      { id: 'climatology', labelVi: 'Climatology', labelEn: 'Climatology', bss: 0.0, ci95Low: 0.0, ci95High: 0.0, ece: 0.2014 },
    ] as AblationModelRow[],
  },
  track_b_r30_2021_2026: {
    horizon_days: 30,
    n_eff: 59,
    note: 'Point-in-time ablation 2021–2026 (excludes license-restricted internal credit series).',
    models: [
      { id: 'random_walk_ewma_vol', labelVi: 'RW + EWMA Vol', labelEn: 'RW + EWMA Vol', bss: 0.0344, ci95Low: -0.0056, ci95High: 0.0731, ece: 0.05 },
      { id: 'dist_200w_ma_alone', labelVi: 'MA200W đơn lẻ', labelEn: '200W MA alone', bss: 0.0295, ci95Low: -0.0235, ci95High: 0.0771, ece: 0.0644 },
      { id: 'onchain_ratio_alone', labelVi: 'Tỷ số giá vốn đơn lẻ*', labelEn: 'Cost-basis ratio alone*', bss: -0.0056, ci95Low: -0.0592, ci95High: 0.0481, ece: 0.096 },
      { id: 'composite_pit_exog_7f', labelVi: 'Tổ hợp 7 đặc trưng', labelEn: '7-feature composite', bss: -0.049, ci95Low: -0.1759, ci95High: 0.0667, ece: 0.1076 },
    ] as AblationModelRow[],
  },
  ou_kappa_audit: {
    production_hardcoded_kappa: 2.05,
    walkforward_kappa_median: 1.5349,
    walkforward_kappa_min: 0.1825,
    walkforward_kappa_max: 5.7143,
    full_sample_kappa_ci95_low: 2.6528,
    full_sample_kappa_ci95_high: 5.0483,
    fixed_2_05_inside_ci95: false,
  },
  cone_comparison_90d: {
    n_eval_days: 3772,
    n_eff: 41,
    best_by_pinball: 'rw_ewma_vol',
    models: [
      { id: 'rw_ewma_vol', label: 'RW + EWMA Vol', meanPinballLoss: 0.12519, crpsProxy: 0.25038, coverage80Pct: 80.62, coverageGapPp: 0.62, strictlyMonotonic: true },
      { id: 'fhs_vol_scaled', label: 'FHS (Filtered Hist. Sim)', meanPinballLoss: 0.14534, crpsProxy: 0.29069, coverage80Pct: 73.57, coverageGapPp: -6.43, strictlyMonotonic: true },
      { id: 'ou_walkforward_kappa', label: 'OU (walk-forward κ)', meanPinballLoss: 0.14574, crpsProxy: 0.29147, coverage80Pct: 69.09, coverageGapPp: -10.91, strictlyMonotonic: true },
      { id: 'ou_fixed_kappa_2_05', label: 'OU (cứng κ=2.05)', meanPinballLoss: 0.14726, crpsProxy: 0.29452, coverage80Pct: 64.45, coverageGapPp: -15.55, strictlyMonotonic: true },
    ] as ConeBenchmarkRow[],
  },
  adaptive_conformal_inference: {
    n_eval: 3502,
    target_coverage_pct: 80.0,
    gamma: 0.005,
    delay_days: 90,
    static_coverage_pct: 81.41,
    aci_coverage_pct: 78.7,
    last_12m_coverage_pct: 78.36,
    within_80_pm_3pp_last_12m: true,
    final_alpha_t: 0.177,
    rolling_90d_last_pct: 83.33,
    regime_coverage: {
      low_vol_half_pct: 65.18,
      high_vol_half_pct: 92.23,
      median_daily_vol_pct: 3.87,
    },
  },
};

/**
 * Rational inverse standard normal approximation (Acklam) for arbitrary tail alpha/2.
 * Lightweight, zero-dependency, accurate to ~1e-9.
 */
function invNormCdf(p: number): number {
  const clamped = Math.max(1e-6, Math.min(1 - 1e-6, p));
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (clamped < pLow) {
    const q = Math.sqrt(-2 * Math.log(clamped));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (clamped <= pHigh) {
    const q = clamped - 0.5;
    const r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const q = Math.sqrt(-2 * Math.log(1 - clamped));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

/**
 * Generates live 90D log-normal quantile cone anchored strictly to spot (no OU reversion)
 * using the walk-forward winning RW-EWMA-Vol specification calibrated with live ACI alpha_t.
 */
export function buildCalibratedRwAciCone90d(
  spotUsd: number | null,
  annualizedVolPct: number | null | undefined,
  aciAlphaT = CALIBRATION_MODEL_CARD.adaptive_conformal_inference.final_alpha_t
): CalibratedCone90d | null {
  if (!spotUsd || !Number.isFinite(spotUsd) || spotUsd <= 100) return null;
  const volAnnual =
    typeof annualizedVolPct === 'number' && Number.isFinite(annualizedVolPct) && annualizedVolPct > 5 && annualizedVolPct < 300
      ? annualizedVolPct
      : 55;
  const alpha = Math.max(0.05, Math.min(0.45, Number.isFinite(aciAlphaT) ? aciAlphaT : 0.177));
  const horizonYears = 90 / 365;
  const sigmaH = (volAnnual / 100) * Math.sqrt(horizonYears);
  const zOuter = Math.abs(invNormCdf(alpha / 2));
  const zInner = Math.abs(invNormCdf(0.25));
  const drift = -0.5 * sigmaH * sigmaH;

  const px = (z: number) => Math.round(spotUsd * Math.exp(drift + z * sigmaH));
  const p10 = px(-zOuter);
  const p25 = px(-zInner);
  const p50 = Math.round(spotUsd);
  const p75 = px(zInner);
  const p90 = px(zOuter);

  // Strict monotonicity guard
  if (!(p10 < p25 && p25 < p50 && p50 < p75 && p75 < p90)) return null;

  return {
    horizonDays: 90,
    method: 'rw_ewma_vol_aci_v1',
    spotUsd: Math.round(spotUsd),
    annualizedVolPct: Number(volAnnual.toFixed(1)),
    aciAlphaT: Number(alpha.toFixed(3)),
    effectiveNominalCoveragePct: Number(((1 - alpha) * 100).toFixed(1)),
    empirical12mCoveragePct: CALIBRATION_MODEL_CARD.adaptive_conformal_inference.last_12m_coverage_pct,
    meanPinballLoss: CALIBRATION_MODEL_CARD.cone_comparison_90d.models[0].meanPinballLoss,
    p10,
    p25,
    p50,
    p75,
    p90,
    isBacktested: true,
    calibration_status: 'calibrated_rw_ewma_aci_80pm3pp',
    noteVi: 'RW-EWMA-Vol không giả định hồi quy về mức cân bằng; hiệu chuẩn biên bằng Adaptive Conformal Inference (12T đạt 78.4%, mục tiêu 80% ± 3%).',
  };
}

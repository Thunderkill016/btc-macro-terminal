import { describe, expect, it } from 'vitest';
import {
  buildCalibratedRwAciCone90d,
  CALIBRATION_MODEL_CARD,
} from '../services/calibrationService';
import {
  applyEventStudyStep,
  summarizeEventStudy,
} from '../services/newsEventStudyService';

describe('Phase 46 — Empirical Model Card, RW+ACI Cone & 24h News Event Study', () => {
  it('enforces honest valuation verdict and license compliance on public model card', () => {
    const raw = JSON.stringify(CALIBRATION_MODEL_CARD);
    expect(CALIBRATION_MODEL_CARD.honest_verdict.ui_language_tier).toBe('VALUATION_AND_CONTEXT_ONLY');
    expect(CALIBRATION_MODEL_CARD.leakage_checks.permutation_test.passed).toBe(true);
    expect(CALIBRATION_MODEL_CARD.leakage_checks.lag_1_step_check.passed).toBe(true);
    expect(CALIBRATION_MODEL_CARD.adaptive_conformal_inference.within_80_pm_3pp_last_12m).toBe(true);
    expect(CALIBRATION_MODEL_CARD.ou_kappa_audit.fixed_2_05_inside_ci95).toBe(false);
    // License invariants
    expect(raw.toLowerCase()).not.toContain('hy oas');
    expect(raw.toLowerCase()).not.toContain('bamlh0a0hym2');
    expect(raw.toLowerCase()).not.toContain('coin metrics');
  });

  it('builds strictly monotonic calibrated RW-EWMA-Vol + ACI 90D cone', () => {
    const cone = buildCalibratedRwAciCone90d(50000, 58, 0.177);
    expect(cone).not.toBeNull();
    expect(cone!.isBacktested).toBe(true);
    expect(cone!.p10).toBeLessThan(cone!.p25);
    expect(cone!.p25).toBeLessThan(cone!.p50);
    expect(cone!.p50).toBe(50000);
    expect(cone!.p50).toBeLessThan(cone!.p75);
    expect(cone!.p75).toBeLessThan(cone!.p90);
    expect(cone!.empirical12mCoveragePct).toBeCloseTo(78.36, 2);
    expect(buildCalibratedRwAciCone90d(0, 55)).toBeNull();
  });

  it('enrolls whitelist catalysts and resolves 24h |return| accurately', () => {
    const t0 = 1_798_000_000_000;
    const news: any[] = [
      { id: 'n1', title: 'ETF inflow +$300M', category: 'ETF_INSTITUTIONAL', sentiment: 'BULLISH', impactLevel: 'HIGH', source: 'Farside', timeMs: t0 },
      { id: 'n2', title: 'Minor opinion blog', category: 'BITCOIN_MARKET', sentiment: 'NEUTRAL', impactLevel: 'LOW', source: 'Blog', timeMs: t0 },
    ];
    const step1 = applyEventStudyStep([], news, 50000, t0 + 60_000);
    expect(step1.changed).toBe(true);
    expect(step1.events).toHaveLength(1);
    expect(step1.events[0].resolvedAtMs).toBeNull();

    // Resolve after 24h at +4% move
    const step2 = applyEventStudyStep(step1.events, news, 52000, t0 + 24 * 3600_000 + 60_000);
    expect(step2.changed).toBe(true);
    expect(step2.events[0].return24hPct).toBe(4);
    expect(step2.events[0].absReturn24hPct).toBe(4);

    const summary = summarizeEventStudy(step2.events, t0 + 24 * 3600_000 + 60_000);
    expect(summary.resolvedCount).toBe(1);
    expect(summary.overallAvgAbsReturn24hPct).toBe(4);
    const etfCat = summary.byCategory.find((c) => c.category === 'ETF_INSTITUTIONAL')!;
    expect(etfCat.directionHitRatePct).toBe(100);
  });
});

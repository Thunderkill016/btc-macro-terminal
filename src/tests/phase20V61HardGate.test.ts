import { describe, expect, it } from 'vitest';
import { getVisibleSidebarRoutes } from '../app/layout/WorkspaceShell';
import {
  evaluateIndicatorHealth,
  evaluateV61HardGate,
} from '../domain/quant/v61HardGateEngine';
import {
  formatDivergenceCodeLabel,
  formatFreshnessStatusLabel,
} from '../lib/derivativesCopy';

describe('Phase 20: Master Spec v6.1 3-Layer Hard Gate, Indicator Health & P0 UX', () => {
  it('locks Kelly > 1.0x down to [0.5x, 0.8x] in Dec 2026 real falling-knife scenario & flags 200W MA breach', () => {
    const decision = evaluateV61HardGate({
      spotPrice: 43922,
      sma200w: 68358,
      powerLawFairValue: 89646,
      mvrv: 0.85,
      realizedPrice: 51670,
      trueMarketMean: 75306,
      sthCostBasis: 71874,
      coinbasePremiumPct: -0.463,
      etfNetFlow7dUsdM: -1540,
      etfNetFlow30dUsdM: -1640,
      bmaProbUpPct: 30.1,
      bmaBias: 'BEARISH',
      rawKellyMultiplier: 1.47,
      rawPillarMultiplier: 2.1,
      isVi: true,
    });

    expect(decision.layer1Valuation).toBe('DEEP_DISCOUNT');
    expect(decision.layer2Flow).toBe('NEGATIVE_FLOW');
    expect(decision.layer3Trend).toBe('BEARISH_UNCONFIRMED');
    expect(decision.gateState).toBe('DEEP_DISCOUNT_UNCONFIRMED');
    expect(decision.isHardGateLocked).toBe(true);
    expect(decision.appliedMultiplier).toBeGreaterThanOrEqual(0.5);
    expect(decision.appliedMultiplier).toBeLessThanOrEqual(0.8);
    expect(decision.rawOptimalKelly).toBe(1.47);
    expect(decision.indicatorHealth.is200wBreached).toBe(true);
    expect(decision.indicatorHealth.isCapitalProtectionActive).toBe(true);
    expect(decision.indicatorHealth.legacyRegressionWeightPct).toBeLessThan(20);
    expect(decision.indicatorHealth.alertTextVi).toContain('200W MA');
  });

  it('unlocks [1.25x, 1.85x] sizing only when MVRV <= 1.1 aligns with positive flows & BMA >= 50%', () => {
    const decision = evaluateV61HardGate({
      spotPrice: 56000,
      sma200w: 52000,
      powerLawFairValue: 74000,
      mvrv: 0.95,
      coinbasePremiumPct: 0.15,
      etfNetFlow7dUsdM: 380,
      etfNetFlow30dUsdM: 1200,
      bmaProbUpPct: 56.0,
      bmaBias: 'BULLISH',
      rawKellyMultiplier: 1.55,
      rawPillarMultiplier: 1.8,
      isVi: true,
    });

    expect(decision.gateState).toBe('CONFIRMED_INFLOW_ACCUMULATION');
    expect(decision.appliedMultiplier).toBeGreaterThanOrEqual(1.25);
    expect(decision.appliedMultiplier).toBeLessThanOrEqual(1.85);
    expect(decision.indicatorHealth.is200wBreached).toBe(false);
    expect(decision.legacyRegressionWeightPct).toBeLessThan(20);
  });

  it('activates scale-out ceiling <= 0.5x when MVRV > 2.0 (Overheated Distribution)', () => {
    const decision = evaluateV61HardGate({
      spotPrice: 126000,
      sma200w: 58000,
      powerLawFairValue: 96000,
      mvrv: 2.35,
      coinbasePremiumPct: 0.25,
      etfNetFlow7dUsdM: 600,
      bmaProbUpPct: 62,
      rawKellyMultiplier: 1.1,
      rawPillarMultiplier: 0.4,
      isVi: true,
    });

    expect(decision.gateState).toBe('DISTRIBUTION_TAKE_PROFIT');
    expect(decision.scaleOutActive).toBe(true);
    expect(decision.appliedMultiplier).toBeLessThanOrEqual(0.5);
  });

  it('never exceeds 0.80x across 2024–2026 negative-flow drawdown walk-through', () => {
    const negativeFlowRegimes = [
      { date: '2024-08-05', spot: 51000, mvrv: 1.08, cb: -0.18, etf7d: -420, bma: 34, kelly: 1.35 },
      { date: '2025-04-07', spot: 76000, mvrv: 1.05, cb: -0.22, etf7d: -680, bma: 32, kelly: 1.42 },
      { date: '2026-12-04', spot: 52202, mvrv: 1.01, cb: -0.35, etf7d: -910, bma: 33, kelly: 1.34 },
      { date: '2026-12-06', spot: 43922, mvrv: 0.85, cb: -0.46, etf7d: -1540, bma: 30.1, kelly: 1.47 },
    ];

    for (const bar of negativeFlowRegimes) {
      const health = evaluateIndicatorHealth({
        spotPrice: bar.spot,
        sma200w: 68358,
        powerLawFairValue: 89646,
      });
      const res = evaluateV61HardGate({
        spotPrice: bar.spot,
        sma200w: 68358,
        powerLawFairValue: 89646,
        mvrv: bar.mvrv,
        coinbasePremiumPct: bar.cb,
        etfNetFlow7dUsdM: bar.etf7d,
        bmaProbUpPct: bar.bma,
        rawKellyMultiplier: bar.kelly,
        rawPillarMultiplier: 1.85,
        isVi: true,
      });
      expect(res.appliedMultiplier).toBeLessThanOrEqual(0.8);
      expect(res.isHardGateLocked).toBe(true);
      expect(health.legacyRegressionWeightPct).toBeLessThan(20);
    }
  });

  it('maps all derivatives divergence & freshness enums to natural Vietnamese without raw UPPER_SNAKE_CASE', () => {
    const codes = [
      'NEW_LONGS_BUILDUP',
      'SHORT_COVERING_SQUEEZE',
      'NEW_SHORTS_PRESSURE',
      'LONG_LIQUIDATION_FLUSH',
    ];
    for (const c of codes) {
      const viLabel = formatDivergenceCodeLabel(c, true);
      expect(viLabel).not.toContain('_');
      expect(viLabel).not.toBe(c);
    }

    const freshLabels = ['live', 'delayed', 'degraded', 'simulated', 'unavailable'].map((s) =>
      formatFreshnessStatusLabel(s, true)
    );
    expect(freshLabels).toEqual(['Trực tiếp', 'Trễ nhẹ', 'Gián đoạn', 'Mô phỏng', 'Chưa kết nối']);
  });

  it('splits Sidebar navigation strictly into 4 Simple items and 9 Pro items (Task P0.2)', () => {
    const simpleItems = getVisibleSidebarRoutes('simple');
    const proItems = getVisibleSidebarRoutes('pro');

    expect(simpleItems).toHaveLength(4);
    expect(simpleItems.map((i) => i.tab)).toEqual(['valuation', 'models', 'portfolio', 'verify']);
    expect(proItems).toHaveLength(9);
  });
});

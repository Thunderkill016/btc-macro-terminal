import { describe, expect, it } from 'vitest';
import { generateOrnsteinUhlenbeckCone } from '../domain/quant/institutionalQuantEngine';
import { computeCausalMarkovHistory } from '../components/quant/MarkovRegimeChart';
import { computeCausalMarketPulseSeries } from '../components/quant/MarketPulseChart';
import { evaluateInvalidationAndLeverageRisk } from '../components/shared/InvalidationBox';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import { useTerminalStore } from '../store/useTerminalStore';

describe('Phase 26 Sprint 2 + 3 Upgrades', () => {
  it('Regime-Dampened OU 90D tightens P90 under strong headwinds while preserving monotonicity and P50 drift', () => {
    const baseInput = {
      spotPrice: 47500,
      realizedPrice: 51700,
      trueMarketMeanPrice: 77700,
      powerLawFairValue: 135000,
      sthCostBasis: 65000,
      mvrv: 0.92,
      avivRatio: 0.61,
      annualizedVol: 0.62,
      impliedVolDvol: 0.58,
      deribitSkew25d: -2.0,
      oiZScore: -0.4,
      fundingRateAprPct: 2.0,
      m2MomentumYoYPct: 1.5,
      etfNetFlow7dUsdM: -650,
      horizonDays: 90,
    };

    const rawCone = generateOrnsteinUhlenbeckCone({
      ...baseInput,
      headwindIndex: 0,
      bmaProbUpPct: 60,
    });
    const dampenedCone = generateOrnsteinUhlenbeckCone({
      ...baseInput,
      headwindIndex: 0.56,
      bmaProbUpPct: 29.8,
    });

    expect(rawCone.p90DampeningApplied).toBe(false);
    expect(dampenedCone.p90DampeningApplied).toBe(true);
    expect(dampenedCone.p90).toBeLessThan(rawCone.p90);
    expect(dampenedCone.p10).toBeLessThan(dampenedCone.p25);
    expect(dampenedCone.p25).toBeLessThan(dampenedCone.p50);
    expect(dampenedCone.p50).toBeLessThan(dampenedCone.p75);
    expect(dampenedCone.p75).toBeLessThan(dampenedCone.p90);
    expect(dampenedCone.p50).toBeGreaterThan(baseInput.spotPrice);
  });

  it('computeCausalMarkovHistory and computeCausalMarketPulseSeries produce valid bounded series', () => {
    const sample = HISTORICAL_DAILY_CANDLES.slice(-300);
    const markovSeries = computeCausalMarkovHistory(sample, 180);
    expect(markovSeries).toHaveLength(180);
    for (let i = 1; i < markovSeries.length; i++) {
      expect(markovSeries[i].date > markovSeries[i - 1].date).toBe(true);
      expect(markovSeries[i].close).toBeGreaterThan(1000);
    }

    const pulseSeries = computeCausalMarketPulseSeries(sample, 29.8, 180);
    expect(pulseSeries).toHaveLength(180);
    expect(pulseSeries.every((p) => p.pulseScore >= 0 && p.pulseScore <= 100)).toBe(true);
    expect(pulseSeries[pulseSeries.length - 1].pulseScore).toBe(29.8);
  });

  it('evaluateInvalidationAndLeverageRisk triggers EXTREME alert on DVOL >= 80 or US10Y >= 5.0%', () => {
    const extremeYield = evaluateInvalidationAndLeverageRisk({
      spotPrice: 47500,
      realizedPrice: 51700,
      sma200w: 55000,
      dvolPct: 55,
      us10yYieldPct: 5.12,
      etfFlow7dUsdM: -800,
      headwindIndex: 0.56,
    });
    expect(extremeYield.leverageAlertLevel).toBe('EXTREME');
    expect(extremeYield.conditions).toHaveLength(3);
    expect(extremeYield.conditions.find((c) => c.id === 'realized_floor')?.status).toBe('TRIGGERED');
    expect(extremeYield.conditions.find((c) => c.id === 'macro_yield_vol')?.status).toBe('TRIGGERED');
    expect(extremeYield.conditions.find((c) => c.id === 'etf_outflow')?.status).toBe('TRIGGERED');

    const calm = evaluateInvalidationAndLeverageRisk({
      spotPrice: 68000,
      realizedPrice: 51700,
      sma200w: 55000,
      dvolPct: 44,
      us10yYieldPct: 4.1,
      etfFlow7dUsdM: 420,
      headwindIndex: 0.15,
    });
    expect(calm.leverageAlertLevel).toBe('STANDARD');
    expect(calm.conditions.every((c) => c.status === 'SAFE')).toBe(true);
  });

  it('openAiWithContext populates aiContextMetric, aiPendingPrompt, and opens commandPalette', () => {
    const store = useTerminalStore.getState();
    store.openAiWithContext(
      'Nón Xác Suất OU 90D',
      'Giải thích P10-P90',
      ['Gợi ý 1', 'Gợi ý 2', 'Gợi ý 3']
    );
    const updated = useTerminalStore.getState();
    expect(updated.commandPaletteOpen).toBe(true);
    expect(updated.aiPendingPrompt).toBe('Giải thích P10-P90');
    expect(updated.aiContextMetric).toEqual({
      metricName: 'Nón Xác Suất OU 90D',
      suggestions: ['Gợi ý 1', 'Gợi ý 2', 'Gợi ý 3'],
    });
    updated.clearAiContextMetric();
    updated.setCommandPaletteOpen(false);
    expect(useTerminalStore.getState().aiContextMetric).toBeNull();
  });
});

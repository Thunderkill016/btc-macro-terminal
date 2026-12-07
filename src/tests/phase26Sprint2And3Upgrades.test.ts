import { describe, expect, it } from 'vitest';
import { generateOrnsteinUhlenbeckCone } from '../domain/quant/institutionalQuantEngine';
import { computeCausalMarkovHistory } from '../components/quant/MarkovRegimeChart';
import { computeCausalMarketPulseSeries } from '../components/quant/MarketPulseChart';
import { evaluateInvalidationAndLeverageRisk } from '../components/shared/InvalidationBox';
import { resolveFeatureImportanceLabel } from '../components/research/institutional/QuantModelsCalibrationPanel';
import { buildQuantPillarInspection } from '../domain/quant/engines/pillarInspection';
import { buildDualHorizonSynthesis } from '../domain/quant/dualHorizonSynthesis';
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
    expect(useTerminalStore.getState().commandPaletteMode).toBe('commands');

    updated.setCommandPaletteOpen(true, 'ai');
    expect(useTerminalStore.getState().commandPaletteMode).toBe('ai');
    updated.setCommandPaletteOpen(true);
    expect(useTerminalStore.getState().commandPaletteMode).toBe('commands');
    updated.setCommandPaletteOpen(false);
  });

  it('formats negative MVRV PnL without +- typo and applies plain Vietnamese copy when isPro is false', () => {
    const dummyMaster: any = {
      masterScore: 91,
      trueMarketMean: 74200,
      avivRatio: 0.62,
      legacyAhr999: 0.16,
      daysSinceCyclePeak: 428,
      benchmarkScores: [85, 88, 90, 82, 85, 80],
      axes: {
        ahr999: { rawValue: 0.34, dca200d: 71000, expValuation: 90695, weight: 0.25, score: 100 },
        mvrv: { rawValue: 0.9, weight: 0.15, score: 100 },
        ma200w: { sma200w: 68164, weight: 0.2, score: 100 },
        mayer: { rawValue: 0.65, sma200d: 70607, weight: 0.15, score: 89 },
        weeklyRsi: { weight: 0.15, score: 57 },
        sentimentAndFlow: { fngValue: 6, weight: 0.1, score: 96 },
      },
    };
    const { recentSignals } = buildQuantPillarInspection({
      currentPrice: 46257,
      realizedPrice: 51820,
      master: dummyMaster,
      mvrvRatioDisplay: 0.9,
      latestFlowDeltaMillions: -120,
      latestFlowIsPositive: false,
    });
    const mvrvRow = recentSignals.find((r) => r.pillarId === 'mvrv');
    expect(mvrvRow?.value).toContain('(-10%)');
    expect(mvrvRow?.value).not.toContain('+-');

    const simpleSynth = buildDualHorizonSynthesis({
      cycleScore: 91,
      dcaMultiplier: 0.51,
      bmaProbUpPct: 31.7,
      bmaBias: 'BEARISH',
      headwindIndex: 0.65,
      markovRegimeLabelVi: 'Tích Lũy / Hoảng Loạn Đáy',
      markovRegimeLabelEn: 'Capitulation',
      hardGateDecision: {
        gateState: 'DEEP_DISCOUNT_UNCONFIRMED',
        layer1Valuation: 'DEEP_DISCOUNT',
        layer2Flow: 'NEGATIVE_FLOW',
        layer3Trend: 'BEARISH_UNCONFIRMED',
        labelVi: 'Vùng chiết khấu sâu — Dòng tiền chưa xác nhận đáy',
        labelEn: 'Deep Discount',
        badgeTone: 'warning',
        minMultiplier: 0.5,
        maxMultiplier: 0.8,
        appliedMultiplier: 0.51,
        rawOptimalKelly: 1.69,
        isHardGateLocked: true,
        scaleOutActive: false,
        indicatorHealth: {
          is200wBreached: true,
          dist200wPct: -32.1,
          isPowerLawDiverged: false,
          isCapitalProtectionActive: true,
          legacyRegressionWeightPct: 12,
          alertTextVi: '200W MA bị thủng',
          alertTextEn: '200W MA breached',
        },
        legacyRegressionWeightPct: 12,
        v61CompositeScore: 68,
        reasonVi: 'Hard Gate',
        reasonEn: 'Hard Gate',
      },
      isVi: true,
      isPro: false,
    });
    expect(simpleSynth.momentumTier.horizonLabel).toBe('Xu hướng 30 ngày: Nghiêng giảm (32% cơ hội tăng)');
    expect(simpleSynth.executionDirective).toContain('Bộ phanh tự động (giảm tốc độ mua)');
    expect(simpleSynth.executionDirective).toContain('đặt lệnh chờ ở vùng giá thấp hơn');
  });

  it('translates raw L2 feature keys to readable labels and formats InvalidationBox ETF/USD with en-US commas', () => {
    expect(resolveFeatureImportanceLabel('ema_spread', true).label).toBe('Độ giãn EMA');
    expect(resolveFeatureImportanceLabel('log_return', true).label).toBe('Lợi suất Log');
    expect(resolveFeatureImportanceLabel('volume_zscore', true).label).toBe('Đột biến Volume');
    expect(resolveFeatureImportanceLabel('hv_30', true).label).toBe('Biến động 30D');
    expect(resolveFeatureImportanceLabel('rsi_14', true).label).toBe('RSI 14');
    expect(resolveFeatureImportanceLabel('atr_pct', true).label).toBe('Biên độ ATR%');

    const evalOut = evaluateInvalidationAndLeverageRisk({
      spotPrice: 47700,
      realizedPrice: 51820,
      sma200w: 68600,
      dvolPct: 78.8,
      us10yYieldPct: 4.19,
      etfFlow7dUsdM: -1119,
      headwindIndex: 0.65,
    });
    const etfCond = evalOut.conditions.find((c) => c.id === 'etf_outflow');
    const floorCond = evalOut.conditions.find((c) => c.id === 'realized_floor');
    expect(etfCond?.detailVi).toContain('-$1,119M');
    expect(floorCond?.titleVi).toContain('$51,820');
    expect(floorCond?.detailVi).toContain('$44,047');
  });
});

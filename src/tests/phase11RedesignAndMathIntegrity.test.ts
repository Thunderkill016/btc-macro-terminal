import { describe, it, expect, beforeEach } from 'vitest';
import { useQuantTerminalStore, useTerminalStore } from '../store/useTerminalStore';
import {
  describeCycleScore,
  describeCycleStagePlain,
  describeFearGreed,
  describeMempoolPlain,
  describeMvrvPlain,
  describeValuationVsFair,
} from '../lib/plainQuantCopy';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import { computeCycleSeriesForCandles } from '../domain/quant/cycleModelMath';
import { calculateDynamicTopAndScaleOut } from '../domain/quant/quantEngine';
import {
  computeInstitutionalRiskSuite,
  evaluateQuantModelRegistry,
} from '../domain/quant/institutionalResearchEngine';
import {
  runStudentTJumpDiffusionMC,
  runWalkForwardCalibration,
} from '../domain/quant/modernForecastModels';

describe('Phase 11: Simple/Pro UX Architecture, Budget Sync & Algorithmic Integrity', () => {
  beforeEach(() => {
    useQuantTerminalStore.setState({
      experienceMode: 'simple',
      userBaseBudget: 500,
      dcaBudget: 500,
    });
  });

  it('defaults to Simple beginner-friendly mode and synchronizes experienceMode into useTerminalStore', () => {
    expect(useTerminalStore.getState().experienceMode).toBe('simple');
    useQuantTerminalStore.getState().toggleExperienceMode();
    expect(useTerminalStore.getState().experienceMode).toBe('pro');
    useQuantTerminalStore.getState().setExperienceMode('simple');
    expect(useTerminalStore.getState().experienceMode).toBe('simple');
  });

  it('keeps userBaseBudget and dcaBudget bidirectionally synchronized', () => {
    useQuantTerminalStore.getState().setUserBaseBudget(1200);
    expect(useTerminalStore.getState().userBaseBudget).toBe(1200);
    expect(useTerminalStore.getState().dcaBudget).toBe(1200);
    expect(useTerminalStore.getState().backtestParams.monthlyBudgetUsd).toBe(1200);
  });

  it('generates clear plain-language Vietnamese and English guidance across all market regimes', () => {
    for (const score of [15, 32, 48, 65, 85]) {
      const vi = describeCycleScore(score, true);
      const en = describeCycleScore(score, false);
      expect(vi.verdict.length).toBeGreaterThan(8);
      expect(en.verdict.length).toBeGreaterThan(8);
      expect(vi.shortSummary).not.toContain('Ornstein-Uhlenbeck');
      expect(vi.shortSummary).not.toContain('Cornish-Fisher');
    }

    expect(describeValuationVsFair(62000, 88000, true).status).toBe('cheap');
    expect(describeValuationVsFair(130000, 88000, false).status).toBe('expensive');
    expect(describeFearGreed(18, true).tone).toBe('good');
    expect(describeFearGreed(82, false).tone).toBe('warn');
    expect(describeMvrvPlain(0.92, true).headline).toContain('lỗ');
    expect(describeMvrvPlain(1.25, true).headline).toContain('+25%');
    expect(describeMempoolPlain(4, 65000, true).isGoodTime).toBe(true);
    expect(describeMempoolPlain(40, 65000, false).isGoodTime).toBe(false);
    expect(describeCycleStagePlain(700, true).stageIndex).toBe(2);
  });

  it('computes Scale-Out triggerPrice strictly from realizedPrice * mvrvTarget without anchor mismatch', () => {
    const res = calculateDynamicTopAndScaleOut({
      currentPrice: 68000,
      realizedPrice: 54000,
      trueMarketMean: 66000,
      sth155dVwap: 65000,
      ma350d: 75000,
      avivZScore2Y: -0.5,
      halvingEpochOffset: 4,
    });
    const tier1 = res.scaleOutPlan[0];
    expect(tier1.triggerPrice).toBe(Math.round(54000 * tier1.mvrvTarget));
  });

  it('computes live rolling 111DMA & 2x350DMA on newer candles without hardcoded 76159/151524 overrides', () => {
    const customCandles = Array.from({ length: 360 }, (_, i) => ({
      time: new Date(Date.UTC(2028, 0, 1 + i)).toISOString().slice(0, 10),
      open: 120000,
      high: 122000,
      low: 118000,
      close: 120000,
      volume: 10000,
    }));
    const series = computeCycleSeriesForCandles(customCandles);
    const last = series[series.length - 1];
    expect(last.pi111).toBe(120000);
    expect(last.pi350x2).toBe(240000);
  });

  it('verifies unbiased Merton-compensated Student-t MC, analytical CRPS, causal HMM & monotonic Cornish-Fisher VaR', () => {
    const mc = runStudentTJumpDiffusionMC({
      spotPrice: 68000,
      annualVolPct: 48,
      dvolPct: 50,
      floor200wUsd: 56000,
      powerLawFairUsd: 68000, // Neutral fair value -> P50 should stay near spot (no -25%/yr jump drag!)
      paths: 1500,
      seed: 42,
    });
    const h90 = mc.horizons.find((h) => h.days === 90)!;
    // Without Merton compensator, 90D P50 dropped ~7-10% below spot; with compensator it stays near spot
    expect(h90.p50).toBeGreaterThan(62000);
    expect(h90.p50).toBeLessThan(76000);

    const cal = runWalkForwardCalibration(HISTORICAL_DAILY_CANDLES.slice(-600), 10);
    expect(cal.crpsCandidateUsd).toBeGreaterThan(0);
    expect(cal.crpsBaseline0Usd).toBeGreaterThan(0);

    const risk = computeInstitutionalRiskSuite(HISTORICAL_DAILY_CANDLES, 365, 100000);
    expect(risk.var99.cornishFisherVarPct).toBeGreaterThanOrEqual(risk.var95.cornishFisherVarPct);

    const models = evaluateQuantModelRegistry(HISTORICAL_DAILY_CANDLES.slice(-500));
    const hmm = models.find((m) => m.key === 'hmm_3state')!;
    const sumP =
      (hmm.regimeProbabilities?.bullish || 0) +
      (hmm.regimeProbabilities?.sideways || 0) +
      (hmm.regimeProbabilities?.bearish || 0);
    expect(sumP).toBeCloseTo(1, 2);
  });
});

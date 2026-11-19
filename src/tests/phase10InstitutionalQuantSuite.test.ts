import { describe, it, expect } from 'vitest';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import {
  StatisticalMethodId,
  computeConfigurableCompositeScore,
  computeInstitutionalRiskSuite,
  computePriceVolumeProfile,
  evaluateQuantModelRegistry,
  runDataQualityAudit,
  runStatisticalLabExperiment,
} from '../domain/quant/institutionalResearchEngine';

describe('Phase 10: Institutional BTC Quant Analytics Engine Suite', () => {
  it('executes all 10 statistical research lab tests with valid outputs and bounds', () => {
    const methods: StatisticalMethodId[] = [
      'regression',
      'correlation_matrix',
      'rolling_correlation',
      'adf',
      'cointegration',
      'granger',
      'distribution',
      'autocorrelation',
      'seasonality',
      'event_study',
    ];

    for (const method of methods) {
      const out = runStatisticalLabExperiment(HISTORICAL_DAILY_CANDLES, {
        method,
        xVariable: 'rsi_14',
        yVariable: 'forward_return',
        lookback: 365,
        forecastHorizon: 7,
        window: 30,
        significanceLevel: 0.05,
        corrMethod: 'pearson',
        maxLag: 5,
        thresholdSigma: 2.0,
      });

      expect(out.method).toBe(method);
      expect(out.observations).toBeGreaterThan(20);
      expect(Object.keys(out.summaryStats).length).toBeGreaterThan(0);
      expect(out.assumptionsVi.length).toBeGreaterThan(0);
      expect(out.assumptionsEn.length).toBeGreaterThan(0);
      if (out.pValue !== null) {
        expect(out.pValue).toBeGreaterThanOrEqual(0);
        expect(out.pValue).toBeLessThanOrEqual(1);
      }
    }
  });

  it('computes coherent VaR 95%/99%, CVaR, Underwater Drawdown, and 5 Stress Scenarios', () => {
    const risk = computeInstitutionalRiskSuite(HISTORICAL_DAILY_CANDLES, 180, 100000);

    expect(risk.annualizedVolPct).toBeGreaterThan(5);
    expect(risk.maxDrawdownPct).toBeLessThanOrEqual(0);
    expect(risk.var99.historicalVarPct).toBeGreaterThanOrEqual(risk.var95.historicalVarPct);
    expect(risk.var95.expectedShortfallPct).toBeGreaterThanOrEqual(risk.var95.historicalVarPct);
    expect(risk.var99.expectedShortfallPct).toBeGreaterThanOrEqual(risk.var99.historicalVarPct);
    expect(risk.var99.expectedShortfallUsd).toBeGreaterThanOrEqual(risk.var99.historicalVarUsd);
    expect(risk.drawdownSeries.length).toBeGreaterThan(50);
    expect(risk.stressTests).toHaveLength(5);

    for (const st of risk.stressTests) {
      expect(st.portfolioPnlUsd).toBeLessThan(0);
      expect(st.postShockEquityUsd).toBe(100000 + st.portfolioPnlUsd);
      expect(st.stressedVar99Pct).toBeGreaterThan(0);
    }
  });

  it('evaluates all 5 quantitative model families with purged walk-forward calibration', () => {
    const models = evaluateQuantModelRegistry(HISTORICAL_DAILY_CANDLES);
    expect(models).toHaveLength(5);

    const keys = models.map((m) => m.key);
    expect(keys).toEqual(['logistic_l2', 'boosted_stumps', 'hmm_3state', 'garch_11', 'kalman_trend']);

    const logistic = models[0];
    expect(logistic.probabilityUp).toBeGreaterThanOrEqual(0);
    expect(logistic.probabilityUp).toBeLessThanOrEqual(1);
    expect(logistic.brierScore).toBeGreaterThanOrEqual(0);
    expect(logistic.brierScore).toBeLessThanOrEqual(1);
    expect(logistic.rocAuc).toBeGreaterThanOrEqual(0);
    expect(logistic.rocAuc).toBeLessThanOrEqual(1);
    expect((logistic.featureImportance || []).length).toBe(6);

    const hmm = models.find((m) => m.key === 'hmm_3state')!;
    const sumP =
      (hmm.regimeProbabilities?.bullish || 0) +
      (hmm.regimeProbabilities?.sideways || 0) +
      (hmm.regimeProbabilities?.bearish || 0);
    expect(sumP).toBeCloseTo(1, 2);

    const garch = models.find((m) => m.key === 'garch_11')!;
    expect(garch.predictedVolAnnPct).toBeGreaterThan(5);
  });

  it('computes Composite Quant Score Q(t) without ever zero-filling missing pillars', () => {
    const weights = { trend: 0.25, momentum: 0.2, onchain: 0.2, derivatives: 0.2, volatility: 0.15 };

    const missingExt = computeConfigurableCompositeScore(HISTORICAL_DAILY_CANDLES, weights, {
      onchainZ: null,
      derivativesZ: null,
    });
    expect(missingExt.score0To100).not.toBeNull();
    const onchainPillar = missingExt.pillars.find((p) => p.key === 'onchain')!;
    const derivPillar = missingExt.pillars.find((p) => p.key === 'derivatives')!;
    expect(onchainPillar.available).toBe(false);
    expect(onchainPillar.zScore).toBeNull();
    expect(onchainPillar.effectiveWeight).toBe(0);
    expect(derivPillar.available).toBe(false);
    expect(derivPillar.effectiveWeight).toBe(0);

    const effSum = missingExt.pillars.reduce((s, p) => s + p.effectiveWeight, 0);
    expect(effSum).toBeCloseTo(1, 3);

    const withExt = computeConfigurableCompositeScore(HISTORICAL_DAILY_CANDLES, weights, {
      onchainZ: 1.5,
      derivativesZ: 1.2,
    });
    expect(withExt.pillars.find((p) => p.key === 'onchain')?.available).toBe(true);
    expect(withExt.pillars.find((p) => p.key === 'onchain')?.effectiveWeight).toBeCloseTo(0.2, 3);
    expect(withExt.scoreZ).not.toBe(missingExt.scoreZ);
  });

  it('audits 6 data quality dimensions and detects anomalies + computes Volume Profile POC', () => {
    const sample = HISTORICAL_DAILY_CANDLES.slice(-60).map((c) => ({ ...c }));
    sample[5] = { ...sample[5], high: sample[5].low - 500 };
    sample.push({ ...sample[sample.length - 1] });

    const audit = runDataQualityAudit({
      candles: sample,
      primarySpotPrice: 68000,
      secondarySpotPrice: 68050,
      lastUpdatedMs: Date.now() - 15_000,
    });

    expect(audit.checks).toHaveLength(6);
    expect(audit.overallHealth).toBe('degraded');
    expect(audit.checks.find((c) => c.checkType === 'validity')?.status).toBe('error');
    expect(audit.checks.find((c) => c.checkType === 'uniqueness')?.status).toBe('warning');
    expect(audit.checks.find((c) => c.checkType === 'consistency')?.status).toBe('pass');

    const profile = computePriceVolumeProfile(HISTORICAL_DAILY_CANDLES.slice(-180), 12);
    expect(profile).toHaveLength(12);
    expect(profile.filter((b) => b.isPoc)).toHaveLength(1);
    const totalPct = profile.reduce((s, b) => s + b.volumePct, 0);
    expect(totalPct).toBeCloseTo(100, 0);
  });
});

import { describe, expect, it } from 'vitest';
import type { CandlestickData } from '../types';
import { computeCausalLpplsIndicator } from '../domain/quant/lpplsBubbleEngine';
import {
  buildDefaultInstitutionalInput,
  calculateInstitutionalCommandDesk,
  detectMarkovRegime,
  generateOrnsteinUhlenbeckCone,
} from '../domain/quant/institutionalQuantEngine';
import { computeSharedAllocation } from '../domain/quant/v3/sharedAllocationKernel';
import { runBacktest } from '../domain/quant/backtester';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import { computeBmaModelRegistryConsensus } from '../domain/quant/research/quantModelFamilies';
import { parseUsTreasuryRealYieldCsv } from '../../worker/src/services/fredMacroService';

function buildCandlesFromCloses(closes: number[], startIso = '2025-01-01'): CandlestickData[] {
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  return closes.map((close, idx) => {
    const time = new Date(startMs + idx * 86400_000).toISOString().slice(0, 10);
    return {
      time,
      open: close * 0.995,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: 1000,
    };
  });
}

describe('Phase 18 (v6.0.0): Master Quant Research Upgrades', () => {
  it('Sornette LPPLS detects positive bubbles, negative capitulations, and stays calm on organic drift (<100ms)', () => {
    const N = 240;
    const m = 0.45;
    const omega = 8.0;
    const dtC = 14;

    // 1. Positive Bubble (B < 0 -> super-exponential rally accelerating upward)
    const posCloses: number[] = [];
    for (let i = 0; i <= N; i++) {
      const tau = N - i + dtC;
      const f = Math.pow(tau, m);
      const logP =
        12.2 - 0.08 * f + f * (0.005 * Math.cos(omega * Math.log(tau)) + 0.004 * Math.sin(omega * Math.log(tau)));
      posCloses.push(Math.exp(logP));
    }
    const t0 = performance.now();
    const posRes = computeCausalLpplsIndicator(buildCandlesFromCloses(posCloses));
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(100);
    expect(posRes.posBubbleConfidencePct).toBeGreaterThanOrEqual(30);
    expect(posRes.regime).toBe('POSITIVE_BUBBLE_WARNING');
    expect(posRes.medianCriticalDaysAhead).not.toBeNull();

    // 2. Negative Bubble (B > 0 -> accelerating downward capitulation)
    const negCloses: number[] = [];
    for (let i = 0; i <= N; i++) {
      const tau = N - i + dtC;
      const f = Math.pow(tau, m);
      const logP =
        10.2 + 0.08 * f + f * (0.005 * Math.cos(omega * Math.log(tau)) + 0.004 * Math.sin(omega * Math.log(tau)));
      negCloses.push(Math.exp(logP));
    }
    const negRes = computeCausalLpplsIndicator(buildCandlesFromCloses(negCloses));
    expect(negRes.negBubbleConfidencePct).toBeGreaterThanOrEqual(30);
    expect(negRes.regime).toBe('NEGATIVE_BUBBLE_CAPITULATION');

    // 3. Calm steady drift with bounded noise -> neutral
    const calmCloses: number[] = [];
    for (let i = 0; i <= N; i++) {
      const logP = 11.0 + 0.0005 * i + 0.015 * Math.sin(0.65 * i);
      calmCloses.push(Math.exp(logP));
    }
    const calmRes = computeCausalLpplsIndicator(buildCandlesFromCloses(calmCloses));
    expect(calmRes.regime).toBe('NEUTRAL_NO_SINGULARITY');
  });

  it('Upgrades 90D OU Cone to Exact 4-Regime BMA with smooth continuity, Butterfly tail scaling, and Almeida VRP fix', () => {
    const baseInput = buildDefaultInstitutionalInput({
      spotPrice: 68000,
      realizedPrice: 52000,
      trueMarketMeanPrice: 72000,
      powerLawFairValue: 88000,
      sthCostBasis: 74000,
      mvrv: 1.31,
      annualizedVol: 0.45,
      impliedVolDvol: 0.58, // high positive VRP (DVOL > RV)
      butterfly25dPct: 0,
    });

    const lowVrp = buildDefaultInstitutionalInput({
      ...baseInput,
      impliedVolDvol: 0.46, // low positive VRP
    });

    // Almeida et al. fix: high calm VRP must NOT inflate DISTRIBUTION_BEAR probability
    const regimeHighVrp = detectMarkovRegime(baseInput);
    const regimeLowVrp = detectMarkovRegime(lowVrp);
    expect(regimeHighVrp.probabilities.DISTRIBUTION_BEAR).toBeLessThanOrEqual(
      regimeLowVrp.probabilities.DISTRIBUTION_BEAR + 0.01
    );

    const coneBase = generateOrnsteinUhlenbeckCone(baseInput);
    expect(coneBase.modelMethod).toBe('BMA_4REGIME_OU_FAT_TAIL');
    expect(coneBase.bmaRegimeVarianceSharePct).toBeGreaterThanOrEqual(0);
    expect(coneBase.p10).toBeLessThan(coneBase.p25);
    expect(coneBase.p25).toBeLessThan(coneBase.p50);
    expect(coneBase.p50).toBeLessThan(coneBase.p75);
    expect(coneBase.p75).toBeLessThan(coneBase.p90);

    // Smooth continuity across small mvrv perturbation (no discrete argmax jump)
    const nearA = generateOrnsteinUhlenbeckCone(buildDefaultInstitutionalInput({ ...baseInput, mvrv: 1.54 }));
    const nearB = generateOrnsteinUhlenbeckCone(buildDefaultInstitutionalInput({ ...baseInput, mvrv: 1.55 }));
    expect(Math.abs(nearA.p50 - nearB.p50) / nearA.p50).toBeLessThan(0.015);

    // Fat-tail 25D Butterfly wing expansion widens P10..P90 span while keeping P50 stable
    const coneFat = generateOrnsteinUhlenbeckCone(
      buildDefaultInstitutionalInput({ ...baseInput, butterfly25dPct: 3.0 })
    );
    expect(coneFat.p90 - coneFat.p10).toBeGreaterThan(coneBase.p90 - coneBase.p10);

    // Stress-aware Kelly damping when optional VIX/HY/RealYield/IVSlope macro stresses fire
    const deskCalm = calculateInstitutionalCommandDesk(baseInput);
    const deskStress = calculateInstitutionalCommandDesk(
      buildDefaultInstitutionalInput({
        ...baseInput,
        vixIndex: 29,
        hyCreditSpreadPct: 5.2,
        us10yRealYieldPct: 2.9,
        ivTermSlope7d30dPct: 3.5,
      })
    );
    expect(deskStress.kellyMultiplier).toBeLessThan(deskCalm.kellyMultiplier);
  });

  it('Enforces V3_B causal Dry-Powder Recycle Protocol and strict backtester conservation invariants', () => {
    const frame = {
      dateUtc: '2026-11-24',
      spotPrice: 65000,
      realizedPrice: 55000,
      trueMarketMeanPrice: 77000,
      sthRealizedPrice: 74000,
      sma200w: 68000,
      mvrvRatio: 1.18,
      rsi14w: 44,
      pillarMultiplier: 1.5,
      kellyMultiplier: 1.5,
      hmmBearishProb: 0.35,
      etfAbsorb7dRatio: 0.4,
      longMagnetPrice: null,
      skew25dPct: 1.2,
    };

    const liveNoReserve = computeSharedAllocation(frame, 100);
    expect(liveNoReserve.recycledReserveUsd).toBe(0);
    expect(liveNoReserve.effectiveDeploymentUsd).toBe(liveNoReserve.totalBudgetUsd);

    const withExcessReserve = computeSharedAllocation({ ...frame, dryPowderReserveUsd: 450 }, 100);
    expect(withExcessReserve.recycledReserveUsd).toBeGreaterThan(0);
    expect(withExcessReserve.effectiveDeploymentUsd).toBe(
      Number((withExcessReserve.totalBudgetUsd + (withExcessReserve.recycledReserveUsd ?? 0)).toFixed(2))
    );

    const euphoriaWithReserve = computeSharedAllocation(
      { ...frame, mvrvRatio: 3.1, rsi14w: 78, pillarMultiplier: 0.4, kellyMultiplier: 0.4, dryPowderReserveUsd: 500 },
      100
    );
    expect(euphoriaWithReserve.recycledReserveUsd).toBe(0);

    const v3b = runBacktest(
      {
        startDate: '2021-01-01',
        endDate: '2026-11-18',
        monthlyBudgetUsd: 500,
        strategy: 'DYNAMIC_CONFLUENCE_DCA',
        frequency: 'weekly',
        exchangeFeeRate: 0.001,
        p2pSpreadRate: 0.005,
        sjcGoldAnnualReturn: 0.142,
        sjcPhysicalSpread: 0.015,
        vndBankAnnualRate: 0.06,
        vndInflationRate: 0.038,
        backtestMode: 'MULTI_CYCLE_CORE',
        enableV3LimitPacing: true,
      },
      HISTORICAL_DAILY_CANDLES
    );
    expect(v3b.timeline[v3b.timeline.length - 1].btcValue).toBe(v3b.btcPortfolio.currentValueUsd);
    expect(v3b.btcPortfolio.alphaPercentOverStandard).toBeGreaterThan(4);
  });

  it('Parses official US Treasury Daily Real Yield CSV (positive & negative TIPS yields) cleanly', () => {
    const sampleCsv = [
      'Date,"5 YR","7 YR","10 YR","20 YR","30 YR"',
      '11/23/2026,2.59,2.68,2.79,3.04,3.17',
      '01/15/2021,-1.72,-1.38,-1.04,-0.55,-0.32',
    ].join('\n');

    const parsed = parseUsTreasuryRealYieldCsv(sampleCsv);
    expect(parsed.real10y).toEqual([
      { date: '2021-01-15', value: -1.04 },
      { date: '2026-11-23', value: 2.79 },
    ]);
    expect(parsed.real5y).toEqual([
      { date: '2021-01-15', value: -1.72 },
      { date: '2026-11-23', value: 2.59 },
    ]);
    const nominal10y = 4.35;
    const breakeven = Number((nominal10y - parsed.real10y[1].value).toFixed(2));
    expect(breakeven).toBe(1.56);
  });

  it('Computes normalized BMA Model Registry Consensus favoring lower OOS Brier models', () => {
    const res = computeBmaModelRegistryConsensus([
      {
        key: 'logistic_l2',
        nameVi: 'L2',
        nameEn: 'L2',
        family: 'Dir',
        version: 'v1',
        horizon: '24H',
        probabilityUp: 0.62,
        expectedReturnPct: 0.4,
        predictedVolAnnPct: null,
        accuracyPct: 55,
        rocAuc: 0.56,
        brierScore: 0.21,
        logLoss: 0.61,
        oosSamples: 400,
        validationProtocol: 'Purged',
      },
      {
        key: 'boosted_stumps',
        nameVi: 'Boost',
        nameEn: 'Boost',
        family: 'Dir',
        version: 'v2',
        horizon: '24H',
        probabilityUp: 0.50,
        expectedReturnPct: 0.0,
        predictedVolAnnPct: null,
        accuracyPct: 50,
        rocAuc: 0.50,
        brierScore: 0.28,
        logLoss: 0.72,
        oosSamples: 400,
        validationProtocol: 'Purged',
      },
      {
        key: 'hmm_3state',
        nameVi: 'HMM',
        nameEn: 'HMM',
        family: 'Regime',
        version: 'v2',
        horizon: '1D',
        probabilityUp: 0.45,
        expectedReturnPct: null,
        predictedVolAnnPct: null,
        accuracyPct: null,
        rocAuc: null,
        brierScore: null,
        logLoss: null,
        oosSamples: 400,
        validationProtocol: 'Baum-Welch',
      },
    ]);

    const weightSum = Object.values(res.weights).reduce((a, b) => a + b, 0);
    expect(weightSum).toBeCloseTo(1.0, 3);
    expect(res.weights.logistic_l2).toBeGreaterThan(res.weights.boosted_stumps);
    expect(res.weights.logistic_l2).toBeGreaterThan(res.weights.hmm_3state);
    expect(res.effectiveModelCount).toBeGreaterThan(1);
    expect(res.consensusBias).toBe('BULLISH');
  });
});

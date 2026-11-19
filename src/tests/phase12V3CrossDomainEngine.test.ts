import { describe, it, expect } from 'vitest';
import {
  addPublicationLagDays,
  buildExogenousFeatureMatrix,
  computeCausalRobustZScore,
  computeNormalizedExogenousWeights,
  filterPointInTimeAvailable,
} from '../domain/quant/v3/exogenousFeatures';
import {
  computeSharedAllocation,
  type PointInTimeMarketFrame,
} from '../domain/quant/v3/sharedAllocationKernel';
import { evaluateExogenousTailRiskWalkForward } from '../domain/quant/v3/exogenousTailRiskModel';
import { buildQuantPillarInspection, calculateMasterCycleConfluence } from '../domain/quant/quantEngine';
import { runBacktest } from '../domain/quant/backtester';
import {
  mackinnonAdfCriticalAndPValue,
  twoTailedStudentTP,
} from '../domain/quant/research/mathAndFeatures';
import { runV3AblationStudy } from '../../scripts/run_v3_ablation';
import { HISTORICAL_DAILY_CANDLES, HISTORICAL_WEEKLY_CANDLES } from '../data/historicalMultiCycleCandles';
import { SHARED_INSTITUTIONAL_FALLBACKS } from '../lib/metricsSelector';

describe('Phase 12: BTC Quant Analytics v3.0 Cross-Domain Engine, PiT Features & Shared Kernel Parity', () => {
  // ---------------------------------------------------------------------------
  // PHASE A.3 (Test 3): Pillar Inspection SSOT (Gauss 335-425 & Live FRED M2)
  // ---------------------------------------------------------------------------
  it('Phase A: renders Gauss 335-425 window in Pillar 5 and live FRED US M2 in Pillar 6 (zero static +1.2%)', () => {
    const dailyKlines = HISTORICAL_DAILY_CANDLES.slice(-300).map((c) => ({
      openTime: Date.parse(`${c.time}T00:00:00Z`),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume ?? 1000,
      closeTime: Date.parse(`${c.time}T23:59:59Z`),
      quoteVolume: (c.volume ?? 1000) * c.close,
      trades: 0,
      takerBuyBaseVolume: (c.volume ?? 1000) * 0.5,
      takerBuyQuoteVolume: (c.volume ?? 1000) * c.close * 0.5,
      timeStr: c.time,
    }));
    const weeklyKlines = HISTORICAL_WEEKLY_CANDLES.slice(-220).map((c) => ({
      openTime: Date.parse(`${c.time}T00:00:00Z`),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume ?? 7000,
      closeTime: Date.parse(`${c.time}T23:59:59Z`),
      quoteVolume: (c.volume ?? 7000) * c.close,
      trades: 0,
      takerBuyBaseVolume: (c.volume ?? 7000) * 0.5,
      takerBuyQuoteVolume: (c.volume ?? 7000) * c.close * 0.5,
      timeStr: c.time,
    }));

    const master = calculateMasterCycleConfluence(
      63692,
      dailyKlines,
      weeklyKlines,
      [],
      [{ value: 10, value_classification: 'Extreme Fear', timestamp: 0, timeStr: '2026-11-19' }],
      Date.now(),
      { trueMarketMean: 78318, realizedPrice: 53448, avivRatio: 0.81 }
    );

    const { recentSignals } = buildQuantPillarInspection({
      currentPrice: 63692,
      realizedPrice: 53448,
      master,
      mvrvRatioDisplay: 1.19,
      latestFlowDeltaMillions: -5.39,
      latestFlowIsPositive: false,
      usM2Trillions: 23.41,
      usM2YoYPct: 5.7,
      etfFlow7dMillions: -428,
    });

    const pillar5 = recentSignals.find((s) => s.pillarId === 'weeklyRsi');
    const pillar6 = recentSignals.find((s) => s.pillarId === 'sentiment');
    const pillar3 = recentSignals.find((s) => s.pillarId === 'ma200w');

    expect(pillar5?.triggerPrice).toBe('335–425 Ngày');
    expect(pillar6?.subValue).toContain('US M2 $23.41T (+5.7% YoY FRED)');
    expect(pillar6?.subValue).toContain('ETF 7D -$428M');
    expect(pillar6?.subValue).not.toContain('108.6T');
    expect(pillar3?.subValue).toContain('78,318');
    expect(SHARED_INSTITUTIONAL_FALLBACKS.m2MomentumYoYPct).toBe(1.2);
  });

  // ---------------------------------------------------------------------------
  // PHASE B: Cross-Domain Exogenous Feature Matrix (PiT Lag, Robust Z, Decay)
  // ---------------------------------------------------------------------------
  it('Phase B: enforces T-7 PiT lag, causal MAD robust Z-score, and staleness weight re-normalization', () => {
    // 1. Causal Robust Z-score bounds & outlier resistance
    const history = [0.95, 0.98, 1.0, 1.02, 1.04, 0.99, 1.01, 1.03, 0.97, 1.02];
    const zNormal = computeCausalRobustZScore(history, 1.01);
    const zExtreme = computeCausalRobustZScore(history, 5.0);
    expect(Math.abs(zNormal)).toBeLessThan(1.0);
    expect(zExtreme).toBe(3); // Strictly clipped to [-3, +3]

    // 2. Point-in-Time T-7 publication shift prevents future lookahead
    const sthSeries = [
      { observedAt: '2026-11-10', value: 75000 },
      { observedAt: '2026-11-14', value: 74200 },
    ];
    expect(addPublicationLagDays('2026-11-10', 7)).toBe('2026-11-17');
    const availableNov16 = filterPointInTimeAvailable(sthSeries, '2026-11-16', 7);
    const availableNov18 = filterPointInTimeAvailable(sthSeries, '2026-11-18', 7);
    expect(availableNov16).toHaveLength(0); // Neither available yet with T-7 lag
    expect(availableNov18).toHaveLength(1); // Only Nov 10 (available Nov 17) is visible on Nov 18

    // 3. Missing & stale features get weight 0 and remaining active weights re-normalize to 1.0
    const matrix = buildExogenousFeatureMatrix({
      evalDateUtc: '2026-11-19',
      spotPrice: 63692,
      trueMarketMeanPrice: 78318,
      trueMarketMeanObservedDate: '2026-11-18', // T-1 -> available 2026-11-19 (LIVE!)
      sthRealizedPrice: 75457,
      sthSopr: 0.9898,
      sthObservedDate: '2026-11-12', // T-7 -> available 2026-11-19 (LIVE!)
      etfNetFlow7dBtc: -6700,
      etfObservedDate: '2026-11-17', // T+1 -> available 2026-11-18 (LIVE!)
      exchangeNetflowBtc: null,      // Missing -> weight MUST be 0
      dvolPct: 46.1,
      gjrGarch30dRvPct: 47.2,
      skew25dPct: 5.0,
      putCallOiRatio: 0.78,
      shortLiqClusterUsd: 1_680_000_000,
      longLiqClusterUsd: 1_020_000_000,
      longMagnetPrice: 61875,
      fedNetLiq4wRocPct: null,       // Missing -> weight MUST be 0
      usM2YoYPct: null,
    });

    expect(matrix.activeWeights.EX_NETFLOW_Z).toBe(0);
    expect(matrix.activeWeights.EX_FED_NETLIQ).toBe(0);
    expect(matrix.liveFeatureCount).toBe(6);

    const weightSum = Object.values(matrix.activeWeights).reduce((a, b) => a + b, 0);
    expect(weightSum).toBeCloseTo(1.0, 2);

    // Explicitly verify stale observation (> maxStaleDays) drops to weight 0
    const staleFeatures = {
      ...matrix.features,
      EX_AVIV_Z: {
        ...matrix.features.EX_AVIV_Z,
        observedAt: '2026-11-01', // 18 days old > maxStaleDays(3)
        availableAt: '2026-11-02',
      },
    };
    const reweighted = computeNormalizedExogenousWeights(staleFeatures, '2026-11-19');
    expect(reweighted.EX_AVIV_Z).toBe(0);
    expect(Object.values(reweighted).reduce((a, b) => a + b, 0)).toBeCloseTo(1.0, 2);
  });

  // ---------------------------------------------------------------------------
  // PHASE C: Shared Allocation Kernel (`LIVE ENGINE == BACKTEST ENGINE`)
  // ---------------------------------------------------------------------------
  it('Phase C: guarantees 0% divergence on identical frames, respects 1.85x gate, and executes zero-lookahead 3-tier pacing in Backtester', () => {
    const sampleFrame: PointInTimeMarketFrame = {
      dateUtc: '2026-11-19',
      spotPrice: 63692,
      realizedPrice: 53448,
      trueMarketMeanPrice: 78318,
      sthRealizedPrice: 75457,
      sma200w: 68188,
      mvrvRatio: 1.19,
      rsi14w: 37.3,
      pillarMultiplier: 2.15,
      kellyMultiplier: 1.92,
      hmmBearishProb: 0.764,
      etfAbsorb7dRatio: -2.1,
      longMagnetPrice: 61875,
      skew25dPct: 5.0,
    };

    // Identical frame executed twice (Live Engine vs Backtest Engine contract) -> strict 0% divergence
    const liveDecision = computeSharedAllocation(sampleFrame, 500);
    const backtestDecision = computeSharedAllocation({ ...sampleFrame }, 500);
    expect(liveDecision).toEqual(backtestDecision);

    // Axis A: Hard Capitulation Gate locked at 1.85x because MVRV (1.19) > 1.05 and RSI14W (37.3) > 35
    expect(liveDecision.isGateLocked).toBe(true);
    expect(liveDecision.maxGateCap).toBe(1.85);
    expect(liveDecision.valuationMultiplier).toBe(1.85);
    expect(liveDecision.totalBudgetUsd).toBe(925);

    // Unlock gate when MVRV <= 1.05 or RSI14W <= 35 -> allows up to min(2.15, 1.92, 2.50) = 1.92x
    const unlockedDecision = computeSharedAllocation({ ...sampleFrame, mvrvRatio: 1.02 }, 500);
    expect(unlockedDecision.isGateLocked).toBe(false);
    expect(unlockedDecision.maxGateCap).toBe(2.5);
    expect(unlockedDecision.valuationMultiplier).toBe(1.92);

    // Axis B: High headwind (Bearish HMM 76.4%, ETF outflow, near Long Magnet $61,875, high 5% Skew)
    // must reduce immediate Market Spot tranche towards 25% and boost Liquidation Limit towards 45%
    expect(liveDecision.headwindIndex).toBeGreaterThan(0.7);
    const [tMkt, tLiq, tFloor] = liveDecision.tranches;
    expect(tMkt.tier).toBe('MARKET_SPOT');
    expect(tLiq.tier).toBe('LIMIT_LIQUIDATION');
    expect(tFloor.tier).toBe('LIMIT_ONCHAIN_FLOOR');
    expect(tMkt.weight + tLiq.weight + tFloor.weight).toBeCloseTo(1.0, 3);
    expect(tMkt.amountUsd + tLiq.amountUsd + tFloor.amountUsd).toBeCloseTo(liveDecision.totalBudgetUsd, 1);
    expect(tLiq.limitPriceUsd).toBe(61875); // Captures exact Long Liquidation Magnet ($61,875)
    expect(tFloor.limitPriceUsd).toBeLessThan(tLiq.limitPriceUsd);

    // Backtester integration: verify V3_B places & fills/expires limit orders cleanly and preserves terminal invariant
    const resV3B = runBacktest(
      {
        startDate: '2023-01-01',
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
    expect(resV3B.v3ExecutionStats?.sharedKernelParityVerified).toBe(true);
    expect(resV3B.v3ExecutionStats?.limitOrdersPlaced).toBeGreaterThan(50);
    expect(
      (resV3B.v3ExecutionStats?.limitOrdersFilled ?? 0) +
        (resV3B.v3ExecutionStats?.limitOrdersExpired ?? 0)
    ).toBeGreaterThan(0);
    expect(resV3B.timeline[resV3B.timeline.length - 1].btcValue).toBe(
      resV3B.btcPortfolio.currentValueUsd
    );
  });

  // ---------------------------------------------------------------------------
  // PHASE D: Exogenous 30D Tail-Risk Refit & Automated Ablation Study
  // ---------------------------------------------------------------------------
  it('Phase D: runs causal exogenous_tail_l2 walk-forward and full 5-variant ablation study cleanly', () => {
    const tailReport = evaluateExogenousTailRiskWalkForward(
      HISTORICAL_DAILY_CANDLES.slice(-1160).map((c) => ({ date: c.time, close: c.close }))
    );
    expect(tailReport.status).toBe('verified_causal_walk_forward');
    expect(tailReport.evaluatedWindows).toBeGreaterThan(900);
    expect(tailReport.empiricalCoverage80Pct).toBeGreaterThanOrEqual(74);
    expect(tailReport.empiricalCoverage80Pct).toBeLessThanOrEqual(86);

    const ablation = runV3AblationStudy(HISTORICAL_DAILY_CANDLES);
    expect(ablation.rows).toHaveLength(6);
    expect(ablation.markdownTable).toContain('Baseline_0');
    expect(ablation.markdownTable).toContain('V3_B');
    expect(ablation.markdownTable).toContain('V3_C');
    expect(ablation.markdownTable).toContain('V3_C_Exogenous');
    // P1-04: Stationary Block Bootstrap CI must have genuine non-zero width (fixes swapped args bug)
    expect(ablation.bootstrap95CiAlpha.ciUpper95).toBeGreaterThan(ablation.bootstrap95CiAlpha.ciLower95);
    console.log('\n[V3 ABLATION STUDY EMPIRICAL TABLE]\n' + ablation.markdownTable);
  });

  it('v3.1 Hardening (P1-02, P1-09, P1-11): verifies MacKinnon ADF p-value consistency, Student-t small-sample p-values, Tier-2 bull-market -4% limit, and Backtester XIRR/Gold/custom-startDate/LUMP_SUM', () => {
    // 1. MacKinnon ADF p-value MUST be <= 0.05 at its own 5% critical value!
    const adfAt5 = mackinnonAdfCriticalAndPValue(-2.875, 300);
    expect(adfAt5.pValue).toBeLessThanOrEqual(0.05);
    const adfAt1 = mackinnonAdfCriticalAndPValue(-3.46, 300);
    expect(adfAt1.pValue).toBeLessThanOrEqual(0.01);

    // 2. Exact Student-t(df=4) small-sample p-value is strictly more conservative than Gaussian Z (~0.0124)
    const pSmallSample = twoTailedStudentTP(2.5, 4);
    expect(pSmallSample).toBeGreaterThan(0.06);
    expect(pSmallSample).toBeLessThan(0.08);

    // 3. Tier 2 bull-market limit (Spot $100k, 200W MA $68k, no LongMagnet) places genuine -4% ($96,000), NOT -35% ($65,280)
    const bullDecision = computeSharedAllocation(
      {
        dateUtc: '2026-11-19',
        spotPrice: 100000,
        realizedPrice: 55000,
        trueMarketMeanPrice: 78000,
        sthRealizedPrice: 88000,
        sma200w: 68000,
        mvrvRatio: 1.82,
        rsi14w: 62,
        pillarMultiplier: 0.9,
        kellyMultiplier: 0.9,
        hmmBearishProb: 0.2,
        etfAbsorb7dRatio: 1.5,
        longMagnetPrice: null,
        skew25dPct: 1.0,
      },
      500
    );
    expect(bullDecision.tranches[1].limitPriceUsd).toBe(96000);

    // 4. Backtester honors custom startDate ('2024-01-01'), LUMP_SUM strategy, and Gold summary === timeline[last]
    const customLump = runBacktest(
      {
        startDate: '2024-01-01',
        endDate: '2026-11-18',
        monthlyBudgetUsd: 500,
        strategy: 'LUMP_SUM',
        frequency: 'monthly',
        exchangeFeeRate: 0.001,
        p2pSpreadRate: 0.005,
        sjcGoldAnnualReturn: 0.142,
        sjcPhysicalSpread: 0.015,
        vndBankAnnualRate: 0.06,
        vndInflationRate: 0.038,
      },
      HISTORICAL_DAILY_CANDLES
    );
    expect(customLump.timeline[0].date >= '2024-01-01').toBe(true);
    expect(customLump.timeline[customLump.timeline.length - 1].goldValue).toBe(
      customLump.goldPortfolio.currentValueUsd
    );
    expect(customLump.btcPortfolio.avgBuyPrice).toBeGreaterThan(35000);
    expect(customLump.btcPortfolio.avgBuyPrice).toBeLessThan(55000); // Jan 2024 lump-sum entry (~$42k-$44k)
  });
});

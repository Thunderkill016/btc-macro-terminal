import { describe, expect, it } from 'vitest';
import {
  calculateMasterCycleConfluence,
  calculateBottomConfluenceAndDCA,
  calculateCommandDeskDCA,
  calculateDynamicTopAndScaleOut,
  calculateRadarAndHybridScaleOut,
  computeRolling730dAvivZScore,
  buildDefaultInstitutionalInput,
  detectMarkovRegime,
  generateOrnsteinUhlenbeckCone,
  generateOrnsteinUhlenbeckConeSeries,
  calculateInstitutionalCommandDesk,
  computeInstitutionalStrategyTearsheet,
} from '../domain/quant/quantEngine';
import { buildQuantPillarInspection } from '../domain/quant/quantEngine';
import { buildAccumulationSeriesData } from '../features/overview/TradingViewAccumulationSplineChart';
import { get200WFloorAtDate } from '../domain/quant/cycleModelMath';
import { selectUnifiedMetrics } from '../lib/metricsSelector';
import { BinanceRawKline, CoinMetricsItem, FearAndGreedItem } from '../types';

function makeDailyKlines(count: number, startClose = 52000): BinanceRawKline[] {
  const endMs = Date.UTC(2026, 10, 12);
  const startMs = endMs - (count - 1) * 86400000;
  const rows: BinanceRawKline[] = [];
  for (let i = 0; i < count; i++) {
    const openTime = startMs + i * 86400000;
    const close = Math.round(startClose + i * 35 + Math.sin(i / 14) * 2800);
    rows.push({
      openTime,
      open: close * 0.995,
      high: close * 1.015,
      low: close * 0.985,
      close,
      volume: 18000,
      closeTime: openTime + 86399999,
      quoteVolume: 18000 * close,
      trades: 45000,
      takerBuyBaseVolume: 9600,
      takerBuyQuoteVolume: 9600 * close,
      timeStr: new Date(openTime).toISOString().slice(0, 10),
    });
  }
  return rows;
}

describe('Phase 3: Command Desk 1:1 Radar Parity & TradingView Layers', () => {
  it('enforces exact 1:1 parity between Radar axes and Audit Table rows with zero ad-hoc overrides', () => {
    const daily = makeDailyKlines(420, 56000);
    const weekly = makeDailyKlines(210, 32000);
    const cm: CoinMetricsItem[] = [
      { time: '2026-11-12T00:00:00Z', PriceUSD: 72000, CapMVRVCur: 1.33 },
    ];
    const fng: FearAndGreedItem[] = [
      { value: 24, value_classification: 'Extreme Fear', timestamp: 0, timeStr: '2026-11-12' },
    ];

    const master = calculateMasterCycleConfluence(
      64000,
      daily,
      weekly,
      cm,
      fng,
      Date.UTC(2026, 10, 12)
    );

    const { radarAxes, recentSignals } = buildQuantPillarInspection({
      currentPrice: 64000,
      realizedPrice: 54135,
      master,
      mvrvRatioDisplay: Number((64000 / 54135).toFixed(2)),
      latestFlowDeltaMillions: 42.5,
      latestFlowIsPositive: true,
    });

    expect(radarAxes).toHaveLength(6);
    expect(recentSignals).toHaveLength(6);

    const totalWeight = radarAxes.reduce((sum, a) => sum + a.weightPct, 0);
    expect(totalWeight).toBe(100);

    const expectedScores = [
      Math.round(master.axes.ahr999.score),
      Math.round(master.axes.mvrv.score),
      Math.round(master.axes.ma200w.score),
      Math.round(master.axes.mayer.score),
      Math.round(master.axes.weeklyRsi.score),
      Math.round(master.axes.sentimentAndFlow.score),
    ];

    radarAxes.forEach((axis, idx) => {
      const row = recentSignals[idx];
      expect(row.pillarId).toBe(axis.pillarId);
      expect(row.score).toBe(axis.score);
      expect(axis.score).toBe(expectedScores[idx]);
      expect(row.weightPct).toBe(axis.weightPct);
      expect(row.benchmark).toBe(axis.benchmark);
    });
  });

  it('builds TradingView Spot, DCA 200D, Realized Price, and 200W MA curves cleanly across 90D / 1Y / 1000D', () => {
    const daily = makeDailyKlines(1000, 38000);
    const points = daily.map((k) => ({
      date: k.timeStr,
      isoDate: k.timeStr,
      time: k.timeStr,
      price: k.close,
      fairValue: Math.round(k.close * 0.94),
      isBuyZone: true,
    }));

    const cm: CoinMetricsItem[] = [
      { time: daily[900].timeStr + 'T00:00:00Z', PriceUSD: 70000, CapMVRVCur: 1.4 },
      { time: daily[999].timeStr + 'T00:00:00Z', PriceUSD: 72000, CapMVRVCur: 1.333 },
    ];

    const s90 = buildAccumulationSeriesData({
      points,
      coinMetrics: cm,
      livePrice: 72150,
      realizedPrice: 54000,
      ma200wFloor: 67766,
      range: '90D',
    });
    const s1y = buildAccumulationSeriesData({
      points,
      coinMetrics: cm,
      livePrice: 72150,
      realizedPrice: 54000,
      ma200wFloor: 67766,
      range: '1Y',
    });
    const s1000 = buildAccumulationSeriesData({
      points,
      coinMetrics: cm,
      livePrice: 72150,
      realizedPrice: 54000,
      ma200wFloor: 67766,
      range: '1000D',
    });

    expect(s90).toHaveLength(90);
    expect(s1y).toHaveLength(365);
    expect(s1000).toHaveLength(1000);

    const lastPoint = s1000[s1000.length - 1];
    expect(lastPoint.price).toBe(72150);
    expect(lastPoint.realizedPrice).toBe(54000);
    expect(lastPoint.floor200w).toBe(67766);

    const earlierPoint = s1y[0];
    expect(earlierPoint.floor200w).toBe(Math.round(get200WFloorAtDate(earlierPoint.time)));
    expect(lastPoint.trueMarketMean).toBeGreaterThan(lastPoint.realizedPrice);
    expect(Number.isFinite(s90[0].trueMarketMean)).toBe(true);
  });

  it('computes 6-pillar Mod-AHR999 Bottom Confluence with Capitulation Gate at $67,694 vs deep capitulation', () => {
    const midCorrection = calculateBottomConfluenceAndDCA({
      spotPrice: 67694,
      dca200d: 72574,
      powerLawFairValue: 88862,
      ma200wFloor: 67994,
      trueMarketMean: 66325,
      realizedPrice: 55833,
      avivRatio: 1.02,
      mvrvRatio: 1.26,
      puellMultiple: 0.89,
      arkSellerExhaustion: 0.26,
      hashRibbonsRecovery: true,
      daysSinceCyclePeak: 380,
      fearGreedIndex: 20,
      macrom2YoY: 3.5,
      lthSopr: 1.08,
      baseDcaBudgetUsd: 500,
    });

    expect(midCorrection.modAhr999).toBe(0.71);
    expect(midCorrection.pillars.pFloor).toBe(54.5);
    expect(midCorrection.capitulationUnlocked).toBe(false);
    expect(midCorrection.dcaMultiplier).toBeLessThanOrEqual(1.85);
    expect(midCorrection.dcaMultiplier).toBeGreaterThan(1.4);
    expect(midCorrection.recommendedOrderUsd).toBe(Math.round(500 * midCorrection.dcaMultiplier));

    const deepBottom = calculateBottomConfluenceAndDCA({
      spotPrice: 53000,
      dca200d: 72574,
      powerLawFairValue: 88862,
      ma200wFloor: 67994,
      trueMarketMean: 66325,
      realizedPrice: 55833,
      avivRatio: 0.8,
      mvrvRatio: 0.95,
      puellMultiple: 0.48,
      arkSellerExhaustion: 0.21,
      hashRibbonsRecovery: true,
      daysSinceCyclePeak: 380,
      fearGreedIndex: 10,
      macrom2YoY: 4.5,
      lthSopr: 0.88,
      baseDcaBudgetUsd: 500,
    });

    expect(deepBottom.capitulationUnlocked).toBe(true);
    expect(deepBottom.dcaMultiplier).toBeGreaterThan(1.85);
    expect(deepBottom.dcaMultiplier).toBeLessThanOrEqual(2.5);
  });

  it('computes Epoch-4 diminishing cycle top thresholds, Calm-Top Divergence & 85% dynamic Scale-Out', () => {
    const res = calculateDynamicTopAndScaleOut({
      currentPrice: 118000,
      realizedPrice: 55833,
      trueMarketMean: 66325,
      halvingEpochOffset: 4,
      mvrvRatio: 2.11,
      mayerMultiple: 1.62,
      ma350d: 82000,
      avivZScore2Y: 1.65,
      isNear180dHigh: true,
      aviv60dDelta: -0.08,
      m2Lagged60dDelta: -1.4,
      etf30dFlowDelta: -420,
    });

    expect(res.mvrvTop).toBe(2.27);
    expect(res.mayerTop).toBe(1.75);
    expect(res.piMultiplier).toBe(1.555);
    expect(res.bearishDivergenceScore).toBe(100);
    expect(res.isCycleTopWarning).toBe(true);
    expect(res.dynamicCostAnchor).toBe(61079);
    expect(res.scaleOutPlan).toHaveLength(4);
    expect(res.scaleOutPlan.map((t) => t.mvrvTarget)).toEqual([1.85, 2.15, 2.35, 2.65]);
    const totalSellPct = res.scaleOutPlan.reduce((sum, t) => sum + t.percentage, 0);
    expect(totalSellPct).toBe(85);
    expect(res.scaleOutPlan.map((t) => t.percentage)).toEqual([15, 25, 25, 20]);
  });

  it('transitions Hybrid Scale-Out Tiers 1-2 Fixed Limit & Tiers 3-4 Trailing Stop (WAITING -> ARMED_TRAILING -> TRIGGERED)', () => {
    const baseSnapshot = {
      spotPrice: 67694,
      high30dPrice: 74000,
      dca200dPrice: 72574,
      ma200wFloor: 67994,
      trueMarketMean: 66325,
      realizedPrice: 55833,
      sth155dVwap: 71000,
      powerLawFairValue: 88862,
      sma111d: 76437,
      sma350d: 75448,
      mvrvRatio: 1.26,
      peak30dMvrv: 1.32,
      avivRatio: 1.02,
      avivZScore2Y: 0.04,
      puellMultiple: 0.89,
      arkExhaustion: 0.26,
      hashRibbonsRecovery: true,
      daysSinceCyclePeak: 395,
      halvingCycleIndex: 4,
      fearAndGreed: 13,
      m2MomentumPositive: true,
      lthSoprBelowOne: false,
      isNear180dHigh: false,
      aviv60dDelta: -0.02,
      m2Lagged60dDelta: 1.5,
      etf30dFlowDelta: 1200,
    };

    const desk = calculateCommandDeskDCA(baseSnapshot, 500);
    expect(desk.modAhr999).toBe(0.71);
    expect(desk.capitulationUnlocked).toBe(false);
    expect(desk.dcaMultiplier).toBeLessThanOrEqual(1.85);

    // Waiting regime
    const waiting = calculateRadarAndHybridScaleOut(baseSnapshot);
    expect(waiting.dynamicMvrvTop).toBe(2.27);
    expect(waiting.dynamicMayerTop).toBe(1.75);
    expect(waiting.scaleOutTiers.map((t) => t.status)).toEqual([
      'WAITING',
      'WAITING',
      'WAITING',
      'WAITING',
    ]);

    // Armed parabolic wave (Tier 1-2 Limit triggered, Tier 3-4 Trailing Stop ARMED and riding above stop)
    const armedWave = calculateRadarAndHybridScaleOut({
      ...baseSnapshot,
      spotPrice: 175000,
      high30dPrice: 178000,
      sth155dVwap: 135000,
      mvrvRatio: 2.85,
      peak30dMvrv: 2.90,
      avivZScore2Y: 2.1,
    });
    expect(armedWave.scaleOutTiers[0].mode).toBe('LIMIT_VALUATION');
    expect(armedWave.scaleOutTiers[1].mode).toBe('LIMIT_DIVERGENCE');
    expect(armedWave.scaleOutTiers[2].mode).toBe('ONCHAIN_TRAILING_STOP');
    expect(armedWave.scaleOutTiers[3].mode).toBe('ONCHAIN_TRAILING_STOP');
    expect(armedWave.scaleOutTiers.map((t) => t.status)).toEqual([
      'TRIGGERED',
      'TRIGGERED',
      'ARMED_TRAILING',
      'ARMED_TRAILING',
    ]);

    // Structure break: 15% MVRV drawdown from peak30dMvrv triggers both Tier 3 (-10%) and Tier 4 (-14%)
    const triggeredWave = calculateRadarAndHybridScaleOut({
      ...baseSnapshot,
      spotPrice: 142000,
      high30dPrice: 185000,
      sth155dVwap: 138000,
      mvrvRatio: 2.45,
      peak30dMvrv: 2.95,
      avivZScore2Y: 1.7,
    });
    expect(triggeredWave.scaleOutTiers[2].status).toBe('TRIGGERED');
    expect(triggeredWave.scaleOutTiers[3].status).toBe('TRIGGERED');
  });

  it('computes rolling 730D AVIV Z-Score without lookahead bias', () => {
    const series: number[] = [];
    for (let i = 0; i < 729; i++) {
      series.push(1.0 + (i % 2 === 0 ? 0.1 : -0.1));
    }
    series.push(1.4);
    const zRes = computeRolling730dAvivZScore(series);
    expect(zRes.latestAviv).toBe(1.4);
    expect(zRes.zScore).toBeGreaterThan(2.0);
  });

  it('computes 4-State Markov Regime, 90D Ornstein-Uhlenbeck Cone, Vol-Targeted Kelly & Out-of-Sample Tearsheet', () => {
    const accumInput = buildDefaultInstitutionalInput({
      spotPrice: 67694,
      realizedPrice: 53833,
      trueMarketMeanPrice: 66325,
      powerLawFairValue: 88862,
      sthCostBasis: 74500,
      mvrv: 67694 / 53833,
      annualizedVol: 0.52,
      impliedVolDvol: 0.56,
      deribitSkew25d: -2.4,
      oiZScore: -0.6,
      horizonDays: 90,
    });
    const regimeAccum = detectMarkovRegime(accumInput);
    expect(regimeAccum.regime).toBe('ACCUMULATION_CAPITULATION');
    expect(regimeAccum.probabilityPct).toBeGreaterThan(35);

    const euphoriaInput = buildDefaultInstitutionalInput({
      spotPrice: 145000,
      realizedPrice: 58000,
      trueMarketMeanPrice: 72000,
      powerLawFairValue: 92000,
      sthCostBasis: 110000,
      mvrv: 2.5,
      deribitSkew25d: 5.5,
      oiZScore: 2.1,
      fundingRateAprPct: 38,
      horizonDays: 90,
    });
    const regimeEuphoria = detectMarkovRegime(euphoriaInput);
    expect(regimeEuphoria.regime).toBe('EUPHORIA_PARABOLIC');

    const ouCone = generateOrnsteinUhlenbeckCone(accumInput);
    expect(ouCone.p10).toBeLessThan(ouCone.p25);
    expect(ouCone.p25).toBeLessThan(ouCone.p50);
    expect(ouCone.p50).toBeLessThan(ouCone.p75);
    expect(ouCone.p75).toBeLessThan(ouCone.p90);
    // Mean-reversion pulls P50 toward Equilibrium Anchor when Spot < Equilibrium Anchor
    expect(ouCone.equilibriumPrice).toBeGreaterThan(accumInput.spotPrice);
    expect(ouCone.p50).toBeGreaterThan(accumInput.spotPrice);

    const ouSeries = generateOrnsteinUhlenbeckConeSeries(accumInput, '2026-11-14');
    expect(ouSeries).toHaveLength(7);
    expect(ouSeries[0].p50).toBe(67694);
    expect(ouSeries[6].dayOffset).toBe(90);

    const deskAccum = calculateInstitutionalCommandDesk(accumInput);
    const deskEuphoria = calculateInstitutionalCommandDesk(euphoriaInput);
    expect(deskAccum.payoffRatio).toBeGreaterThan(1.1);
    expect(deskAccum.payoffRatio).toBeLessThan(2.5);
    expect(deskAccum.payoffRatio).toBeGreaterThan(deskEuphoria.payoffRatio);
    expect(deskAccum.kellyMultiplier).toBeGreaterThan(0.8);
    expect(deskEuphoria.kellyMultiplier).toBe(0);

    const tearsheet = computeInstitutionalStrategyTearsheet();
    expect(tearsheet).toHaveLength(3);
    const [quantRow, fixedDcaRow, buyHoldRow] = tearsheet;
    // Causal zero-lookahead invariants:
    // - Causal Quant achieves higher risk-adjusted Sharpe & positive alpha vs Buy & Hold
    // - Sequential Fixed DCA materially lowers Max Drawdown vs Lump-Sum Buy & Hold
    // - Honest causal Brier score stays well-bounded in (0, 0.35)
    expect(quantRow.sharpeRatio).toBeGreaterThan(fixedDcaRow.sharpeRatio);
    expect(quantRow.sharpeRatio).toBeGreaterThan(buyHoldRow.sharpeRatio);
    expect(Math.abs(fixedDcaRow.maxDrawdownPct)).toBeLessThan(Math.abs(buyHoldRow.maxDrawdownPct));
    expect(Math.abs(quantRow.maxDrawdownPct)).toBeLessThan(Math.abs(buyHoldRow.maxDrawdownPct));
    expect(quantRow.btcAlphaPct).toBeGreaterThan(0);
    expect(quantRow.brierScore).toBeGreaterThan(0);
    expect(quantRow.brierScore).toBeLessThan(0.35);

    const unified = selectUnifiedMetrics({
      ticker: { price: 67694, p2pUsdtVndRate: 25650 },
      realCyclePoints: [],
      liveCoinMetrics: {
        realizedPrice: 53833,
        mvrv: 67694 / 53833,
        priceUsd: 67694,
        time: '2026-11-14',
      },
      derivatives: { fundingRate: 0.0001, dvolIndex: 56, openInterestUsd: 6.5e9 },
      macro: { globalM2YoY: 4.8, etfNetInflow7dUsd: 140 },
    });
    expect(unified.markovRegime.regime).toBe('ACCUMULATION_CAPITULATION');
    expect(unified.ouCone90d.p10).toBeLessThan(unified.ouCone90d.p50);
    expect(unified.ouCone90d.p50).toBeLessThan(unified.ouCone90d.p90);
    expect(unified.institutionalInput.oiZScore).toBeTypeOf('number');
  });
});

import { describe, it, expect } from 'vitest';
import {
  deriveLatestRealizedPrice,
  calculateOnChainMetrics,
  calculateMvrv,
  calculateMa200w,
  calculateMasterCycleConfluence,
  calculateDcaFairValueLine,
  scanRecentIndicatorSignals,
  computeQuantMetrics,
  buildQuantPillarInspection,
  BinanceKlineRaw,
} from '../domain/quant/quantEngine';
import { calculateHistoricalSpotWinrate180D } from '../domain/quant/backtester';
import { getMonotonic200WMA, VIETNAM_FINANCIAL_BENCHMARKS } from '../data/historicalSeed';
import { BinanceRawKline, CoinMetricsItem, FearAndGreedItem } from '../types';
import { useQuantTerminalStore, useTerminalStore, useTickerStore } from '../store/useTerminalStore';
import { readCachedCointimeUtxo } from '../infrastructure/api/institutionalQuantClient';
import { collectTerminalTelemetrySnapshot } from '../infrastructure/ai/quantAiAgent';

function buildSyntheticDailyKlines(count: number, startPrice = 50000, step = 50): BinanceRawKline[] {
  const startMs = Date.UTC(2024, 0, 1);
  const res: BinanceRawKline[] = [];
  for (let i = 0; i < count; i++) {
    const openTime = startMs + i * 86400000;
    const close = Math.max(1000, startPrice + i * step + Math.sin(i / 7) * 800);
    const quoteVolume = 1_500_000_000;
    res.push({
      openTime,
      open: close * 0.99,
      high: close * 1.02,
      low: close * 0.98,
      close,
      volume: quoteVolume / close,
      closeTime: openTime + 86399999,
      quoteVolume,
      trades: 10000,
      takerBuyBaseVolume: (quoteVolume / close) * 0.55,
      takerBuyQuoteVolume: quoteVolume * 0.55,
      timeStr: new Date(openTime).toISOString().slice(0, 10),
    });
  }
  return res;
}

function toBinanceTupleArray(
  klines: BinanceRawKline[],
  buyRatioOverride?: number
): BinanceKlineRaw[] {
  return klines.map((k) => {
    const quoteVol = k.quoteVolume;
    const buyRatio = buyRatioOverride ?? (k.takerBuyQuoteVolume / Math.max(1, quoteVol));
    const takerBuyQuote = quoteVol * buyRatio;
    return [
      k.openTime,
      String(k.open),
      String(k.high),
      String(k.low),
      String(k.close),
      String(k.volume),
      k.closeTime,
      String(quoteVol),
      k.trades,
      String(k.takerBuyBaseVolume),
      String(takerBuyQuote),
      '0',
    ];
  });
}

describe('Phase 1: SSOT Quant Core, Store Consolidation & Bug Fixes', () => {
  it('deriveLatestRealizedPrice computes PriceUSD / CapMVRVCur instead of returning Spot PriceUSD', () => {
    const cm: CoinMetricsItem[] = [
      { time: '2026-11-10T00:00:00Z', PriceUSD: 72000, CapMVRVCur: 1.35 },
      { time: '2026-11-11T00:00:00Z', PriceUSD: 75600, CapMVRVCur: 1.40 },
      { time: '2026-11-12T00:00:00Z', PriceUSD: 75900, CapMVRVCur: 0 }, // invalid row ignored
    ];
    const realized = deriveLatestRealizedPrice(cm, 53950);
    expect(realized).toBe(54000);
    expect(realized).not.toBe(75600);
    expect(realized).not.toBe(75900);
  });

  it('calculateMvrv reacts dynamically to live currentPrice against CoinMetrics Realized Price', () => {
    const cm: CoinMetricsItem[] = [
      { time: '2026-11-11T00:00:00Z', PriceUSD: 75600, CapMVRVCur: 1.40 }, // RP = 54000
    ];
    const at60k = calculateMvrv(60000, cm);
    const at108k = calculateMvrv(108000, cm);
    expect(at60k.mvrv).toBeCloseTo(60000 / 54000, 1);
    expect(at108k.mvrv).toBeCloseTo(2.0, 2);
    expect(at60k.score).toBeGreaterThan(at108k.score);
    expect(at60k.score).toBeGreaterThanOrEqual(0);
    expect(at60k.score).toBeLessThanOrEqual(100);
  });

  it('calculateMa200w uses getMonotonic200WMA fallback when weekly history has < 150 candles', () => {
    const shortWeekly = buildSyntheticDailyKlines(20, 95000, 200);
    const res = calculateMa200w(72000, shortWeekly);
    expect(res.sma200w).toBe(Math.round(getMonotonic200WMA()));
    expect(res.score).toBeGreaterThanOrEqual(0);
    expect(res.score).toBeLessThanOrEqual(100);
  });

  it('clamps all 6 radarScores and masterScore strictly within [0, 100] at extreme prices', () => {
    const daily = buildSyntheticDailyKlines(260, 45000, 100);
    const weekly = buildSyntheticDailyKlines(220, 35000, 150);
    const cm: CoinMetricsItem[] = [{ time: '2026-11-12T00:00:00Z', PriceUSD: 75600, CapMVRVCur: 1.4 }];
    const fng: FearAndGreedItem[] = [{ value: 1, value_classification: 'Extreme Fear', timestamp: 0, timeStr: '2026-11-12' }];

    const crashRes = calculateMasterCycleConfluence(10000, daily, weekly, cm, fng, Date.UTC(2026, 10, 12));
    const maniaRes = calculateMasterCycleConfluence(600000, daily, weekly, cm, fng, Date.UTC(2026, 10, 12));

    for (const res of [crashRes, maniaRes]) {
      expect(res.masterScore).toBeGreaterThanOrEqual(0);
      expect(res.masterScore).toBeLessThanOrEqual(100);
      res.radarScores.forEach((s) => {
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(100);
      });
    }
  });

  it('computeQuantMetrics blends sentimentScore with net spot order flow and builds causal dailyCloses60', () => {
    const daily = buildSyntheticDailyKlines(420, 40000, 90);
    const weekly = buildSyntheticDailyKlines(210, 30000, 160);

    const inflowRes = computeQuantMetrics(
      toBinanceTupleArray(daily, 0.70), // strong taker buy inflow
      toBinanceTupleArray(weekly),
      40,
      72000,
      500,
      Date.UTC(2026, 10, 12)
    );
    const outflowRes = computeQuantMetrics(
      toBinanceTupleArray(daily, 0.30), // strong taker sell outflow
      toBinanceTupleArray(weekly),
      40,
      72000,
      500,
      Date.UTC(2026, 10, 12)
    );

    // Sentiment must react to spot flow, not just 100 - fngValue (which would equal 60 for both)
    expect(inflowRes.sentimentScore).toBeGreaterThan(outflowRes.sentimentScore);
    expect(inflowRes.sentimentScore).not.toBe(60);

    // Causal rolling fairValue in dailyCloses60 must vary across days rather than flat constant dca200d
    const uniqueFairValues = new Set(inflowRes.dailyCloses60.map((d) => d.fairValue));
    expect(uniqueFairValues.size).toBeGreaterThan(10);

    // Radar scores strictly bounded [0, 100]
    inflowRes.radarScores.forEach((s) => {
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(100);
    });
  });

  it('calculateDcaFairValueLine and calculateHistoricalSpotWinrate180D are strictly causal (zero lookahead)', () => {
    const baseDaily = buildSyntheticDailyKlines(450, 30000, 100);
    const modifiedFuture = baseDaily.map((k, idx) =>
      idx >= 300 ? { ...k, close: k.close * 3 } : k
    );

    const fvBase = calculateDcaFairValueLine(baseDaily);
    const fvMod = calculateDcaFairValueLine(modifiedFuture);
    expect(fvBase[250].fairValue).toBe(fvMod[250].fairValue);

    const winBase = calculateHistoricalSpotWinrate180D(baseDaily);
    expect(winBase.evaluatedDaysCount).toBe(baseDaily.length - 380);
    expect(winBase.winRatePercent).toBeGreaterThan(0);
    expect(winBase.winRatePercent).toBeLessThanOrEqual(100);
  });

  it('scanRecentIndicatorSignals matches real closing price at F&G date instead of hardcoded 75925', () => {
    const daily = buildSyntheticDailyKlines(260, 61000, 20);
    const targetCandle = daily[daily.length - 5];
    const weekly = buildSyntheticDailyKlines(50, 60000, 100);
    const fng: FearAndGreedItem[] = [
      {
        value: 15,
        value_classification: 'Extreme Fear',
        timestamp: Math.floor(targetCandle.openTime / 1000),
        timeStr: targetCandle.timeStr,
      },
    ];

    const signals = scanRecentIndicatorSignals(daily, weekly, fng);
    const fngSignal = signals.find((s) => s.id === `fng-${targetCandle.timeStr}`);
    expect(fngSignal).toBeDefined();
    expect(fngSignal?.priceAtSignal).toBe(Math.round(targetCandle.close));
    expect(fngSignal?.priceAtSignal).not.toBe(75925);
  });

  it('synchronizes useQuantTerminalStore and useTickerStore into unified useTerminalStore facade', () => {
    useQuantTerminalStore.getState().setUserBaseBudget(1250);
    expect(useTerminalStore.getState().userBaseBudget).toBe(1250);

    useTerminalStore.getState().updateSpotTicker({ price: 81234, change24h: 2.5 });
    expect(useTickerStore.getState().ticker.price).toBe(81234);
    expect(useTerminalStore.getState().ticker.price).toBe(81234);
    expect(useTerminalStore.getState().isLiveConnected).toBe(true);
    expect(VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate).toBe(25603);
  });

  it('validates readCachedCointimeUtxo TTL/corruption, enforces AI telemetry SSOT score parity, and verifies 100% pillar weight sum', () => {
    const storeMap = new Map<string, string>();
    const prevWindow = (globalThis as any).window;
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => storeMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storeMap.set(k, v);
        },
        removeItem: (k: string) => {
          storeMap.delete(k);
        },
      },
    };
    try {
      storeMap.set(
        'btc_terminal_cointime_utxo_v1',
        JSON.stringify({
          savedAt: Date.now() - 60_000,
          trueMarketMeanUtxoUsd: 77914,
          sthRealizedPriceUtxoUsd: 74316,
          realizedPriceUtxoUsd: 53175,
        })
      );
      const fresh = readCachedCointimeUtxo();
      expect(fresh?.trueMarketMeanUtxoUsd).toBe(77914);
      expect(fresh?.realizedPriceUtxoUsd).toBe(53175);

      storeMap.set(
        'btc_terminal_cointime_utxo_v1',
        JSON.stringify({
          savedAt: Date.now() - 25 * 3600_000,
          trueMarketMeanUtxoUsd: 77914,
        })
      );
      expect(readCachedCointimeUtxo()).toBeNull();

      storeMap.set('btc_terminal_cointime_utxo_v1', '{invalid-json');
      expect(readCachedCointimeUtxo()).toBeNull();
    } finally {
      (globalThis as any).window = prevWindow;
    }

    const telemetry = collectTerminalTelemetrySnapshot();
    const confluenceAndDca = telemetry.confluenceAndDca as Record<string, unknown>;
    expect(confluenceAndDca.masterCycleScore6Pillar0to100).not.toBeNull();
    expect(confluenceAndDca.tacticalConfluenceScore0to100).toBe(
      confluenceAndDca.masterCycleScore6Pillar0to100
    );

    const daily = buildSyntheticDailyKlines(260, 62000, -15);
    const weekly = buildSyntheticDailyKlines(220, 42000, 110);
    const fng: FearAndGreedItem[] = [
      { value: 11, value_classification: 'Extreme Fear', timestamp: Date.now(), timeStr: '2026-11-24' },
    ];
    const master = calculateMasterCycleConfluence(60350, daily, weekly, [], fng, Date.now(), {
      trueMarketMean: 77914,
      realizedPrice: 53175,
      avivRatio: Number((60350 / 77914).toFixed(2)),
      fearGreedIndex: 11,
      macrom2YoY: 5.71,
    });
    const inspection = buildQuantPillarInspection({
      currentPrice: 60350,
      realizedPrice: 53175,
      master,
      mvrvRatioDisplay: Number((60350 / 53175).toFixed(2)),
      latestFlowDeltaMillions: -4.6,
      latestFlowIsPositive: false,
      usM2Trillions: 23.41,
      usM2YoYPct: 5.71,
      etfFlow7dMillions: -1540,
    });
    const weightSum = inspection.recentSignals.reduce((s, r) => s + (r.weightPct ?? 0), 0);
    expect(weightSum).toBe(100);
    const weightedTotal = inspection.recentSignals.reduce(
      (s, r) => s + ((r.score ?? 0) * (r.weightPct ?? 0)) / 100,
      0
    );
    expect(Math.abs(weightedTotal - master.masterScore)).toBeLessThanOrEqual(1.5);

    // v5.5.2: MVRV Z-Score must equal 0.0 when Spot === Realized Price (no +1.0σ offset)
    const parityAtRealized = calculateOnChainMetrics(53950);
    expect(parityAtRealized.mvrvRatio).toBeCloseTo(1.0, 2);
    expect(parityAtRealized.mvrvZScore).toBe(0);
  });
});

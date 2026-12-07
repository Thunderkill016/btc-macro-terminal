import { describe, expect, it } from 'vitest';
import {
  formatCompactBtc,
  formatShortDateDdMm,
  resolveFedNetLiquidity,
  resolveFedNetLiquidityMetric,
} from '../lib/macroMetricHelpers';
import { formatSpotAxisK, normalizeEtfDailyHistory } from '../components/research/EtfFlowLightweightChart';
import { buildMacroNonOverlappingXTicks } from '../components/research/FedNetLiquidityAndMacroRadar';
import {
  formatStatisticalLabTitle,
  getStatMetricLabel,
  getVariableDisplayName,
} from '../components/research/institutional/StatisticalResearchLab';
import {
  buildForecastChartSeriesData,
  evaluateForecastLedgerOutcomes,
  filterEvaluatedForecastRows,
} from '../domain/quant/forecastLedgerOutcome';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import type { ForecastLedgerEntry } from '../domain/quant/quantForecastingEngine';
import type { LiveFredMacroSnapshot } from '../types';

function makeSampleLedgerEntry(
  index: number,
  dateIso: string,
  price: number,
  p15_30: number,
  p85_30: number,
  p15_90 = p15_30 * 0.9,
  p85_90 = p85_30 * 1.1
): ForecastLedgerEntry {
  return {
    index,
    timestampUtc: `${dateIso} 00:05:00 UTC`,
    modelVerHash: 'v6.2-test',
    prevEntryHash: '0'.repeat(64),
    currentPrice: price,
    dvol: 45,
    confluenceScore: 68,
    calibratedProb90D: 0.62,
    brierSkillScore: 0.04,
    quantiles30D: {
      p5: p15_30 * 0.9,
      p15: p15_30,
      p25: p15_30 * 0.95 + p85_30 * 0.05,
      p50: (p15_30 + p85_30) / 2,
      p75: p15_30 * 0.05 + p85_30 * 0.95,
      p85: p85_30,
      p95: p85_30 * 1.1,
    },
    quantiles90D: {
      p5: p15_90 * 0.9,
      p15: p15_90,
      p25: p15_90 * 0.95 + p85_90 * 0.05,
      p50: (p15_90 + p85_90) / 2,
      p75: p15_90 * 0.05 + p85_90 * 0.95,
      p85: p85_90,
      p95: p85_90 * 1.1,
    },
    events: {
      pCloseBelow200w30D: 0.12,
      pDrawdownOver15Pct30D: 0.18,
      pReturnOver20Pct90D: 0.42,
      pPositiveReturn90D: 0.62,
    },
    entryHash: `hash_${index}_${dateIso.replace(/-/g, '')}_${'a'.repeat(40)}`,
  };
}

describe('Phase 25 /research 5-item upgrades (Unit Suites)', () => {
  it('Item 1: resolveFedNetLiquidity & resolveFedNetLiquidityMetric normalize units (Trillions vs Billions) & LKG fallback cleanly', () => {
    expect(resolveFedNetLiquidity({ fedNetLiquidity: 5.77 })).toBe(5.77);
    expect(
      resolveFedNetLiquidity({
        fedNetLiquidity: null,
        walcl: 6.85,
        tga: 0.78,
        rrp: 0.3,
      })
    ).toBeCloseTo(5.77, 3);
    expect(
      resolveFedNetLiquidity({
        fedNetLiquidity: null,
        walcl: 6.85,
        tga: null,
        rrp: 0.3,
        lastKnownGood: 5.74,
      })
    ).toBe(5.74);

    // Crucial unit test: fedWalclTrillions is in Trillions while TGA/RRP are in Billions!
    const snapshotMissingDirect: LiveFredMacroSnapshot = {
      usM2Billions: 21500,
      usM2YoYPct: 4.1,
      usM23mAnnPct: 4.5,
      usM2Date: '2026-10-01',
      fedWalclTrillions: 6.85,
      fedWalcl4wDeltaBillions: -12.4,
      fedWalclDate: '2026-12-04',
      fedTgaBillions: 780,
      fedRrpBillions: 300,
      fedNetLiquidityTrillions: null,
      fedNetLiquidity4wRocPct: -1.1,
      us10yYieldPct: 4.25,
      us10yDate: '2026-12-05',
      dxyBroadIndex: 124.0,
      dxy30dChangePct: 1.9,
      dxyDate: '2026-12-05',
      m2History24M: [],
      source: 'fred_live_api',
      fetchedAtUtc: '2026-12-07T00:00:00Z',
    };

    const computed = resolveFedNetLiquidityMetric(snapshotMissingDirect);
    expect(computed.value).toBeCloseTo(5.77, 2);
    expect(computed.updatedAt).toBe('2026-12-04');

    const snapshotMissingComponent: LiveFredMacroSnapshot = {
      ...snapshotMissingDirect,
      fedTgaBillions: null,
    };
    const lkgFallback = resolveFedNetLiquidityMetric(snapshotMissingComponent, {
      value: 5.71,
      deltaPct: -0.9,
      updatedAt: '2026-11-28',
    });
    expect(lkgFallback.value).toBe(5.71);
    expect(lkgFallback.isStale).toBe(true);
    expect(lkgFallback.updatedAt).toBe('2026-11-28');
  });

  it('Item 2: formatCompactBtc and formatShortDateDdMm prevent KPI clipping', () => {
    expect(formatCompactBtc(1_491_840)).toBe('1.49M BTC');
    expect(formatCompactBtc(45_200)).toBe('45.2K BTC');
    expect(formatCompactBtc(820)).toBe('820 BTC');
    expect(formatShortDateDdMm('2026-12-04')).toBe('04/12');
    expect(formatShortDateDdMm('2026-12-04T10:20:00Z')).toBe('04/12');
  });

  it('Item 3: normalizeEtfDailyHistory converts DD/MM rollovers into strict ascending YYYY-MM-DD + computes finite Cost Basis', () => {
    const normalized = normalizeEtfDailyHistory(
      [
        { date: '29/12', netFlowMillionsUSD: 210 },
        { date: '30/12', netFlowMillionsUSD: -120 },
        { date: '02/01', netFlowMillionsUSD: 420 },
        { date: '03/01', netFlowMillionsUSD: 180 },
      ],
      HISTORICAL_DAILY_CANDLES,
      68500,
      '2026-11-20'
    );

    expect(normalized).toHaveLength(4);
    expect(normalized.map((p) => p.time)).toEqual([
      '2025-12-29',
      '2025-12-30',
      '2026-01-02',
      '2026-01-03',
    ]);
    for (let i = 1; i < normalized.length; i++) {
      expect(normalized[i].time > normalized[i - 1].time).toBe(true);
    }
    expect(normalized.every((p) => Number.isFinite(p.btcPriceUsd) && p.btcPriceUsd > 1000)).toBe(true);
    expect(normalized.every((p) => Number.isFinite(p.costBasisUsd) && p.costBasisUsd > 1000)).toBe(true);
  });

  it('Item 5: evaluateForecastLedgerOutcomes distinguishes HIT / MISS / RUNNING, keeps Hit Rate null when n=0 matured, and filters cleanly', () => {
    // Case A: zero matured entries -> honest hitRatePct = null
    const runningOnly = [
      makeSampleLedgerEntry(1, '2026-12-01', 68000, 58000, 79000),
      makeSampleLedgerEntry(2, '2026-12-05', 69000, 59000, 80000),
    ];
    const runningEval = evaluateForecastLedgerOutcomes(runningOnly, [], HISTORICAL_DAILY_CANDLES, '30D', 69000);
    expect(runningEval.summary.maturedCount).toBe(0);
    expect(runningEval.summary.runningCount).toBe(2);
    expect(runningEval.summary.hitRatePct).toBeNull();

    // Case B: mixed matured HIT + matured MISS + RUNNING
    const syntheticCandles = [
      { time: '2026-01-01', open: 60000, high: 61000, low: 59000, close: 60000, volume: 100 },
      { time: '2026-02-01', open: 65000, high: 66000, low: 64000, close: 65000, volume: 100 }, // HIT for Jan 01 [55k, 75k]
      { time: '2026-03-01', open: 95000, high: 96000, low: 94000, close: 95000, volume: 100 }, // MISS for Jan 30 [55k, 75k]
    ];
    const mixedEntries = [
      makeSampleLedgerEntry(1, '2026-01-01', 60000, 55000, 75000),
      makeSampleLedgerEntry(2, '2026-01-30', 62000, 55000, 75000),
      makeSampleLedgerEntry(3, '2026-02-25', 85000, 75000, 99000), // target 2026-03-27 > last candle -> RUNNING
    ];
    const mixedEval = evaluateForecastLedgerOutcomes(mixedEntries, [], syntheticCandles, '30D', 95000);
    expect(mixedEval.rows[0].status).toBe('HIT');
    expect(mixedEval.rows[1].status).toBe('MISS');
    expect(mixedEval.rows[2].status).toBe('RUNNING');
    expect(mixedEval.summary.maturedCount).toBe(2);
    expect(mixedEval.summary.hitCount).toBe(1);
    expect(mixedEval.summary.missCount).toBe(1);
    expect(mixedEval.summary.hitRatePct).toBe(50);

    expect(filterEvaluatedForecastRows(mixedEval.rows, 'HIT', '')).toHaveLength(1);
    expect(filterEvaluatedForecastRows(mixedEval.rows, 'ALL', '2026-01-30')).toHaveLength(1);
    expect(filterEvaluatedForecastRows(mixedEval.rows, 'ALL', 'hash_3_20260225')).toHaveLength(1);

    const chartSeries = buildForecastChartSeriesData(mixedEval.rows, syntheticCandles, 95000);
    expect(chartSeries.markers).toHaveLength(2);
    expect(chartSeries.markers.map((m) => m.text)).toEqual(['Hit', 'Miss']);
    for (let i = 1; i < chartSeries.actualPriceData.length; i++) {
      expect(chartSeries.actualPriceData[i].time > chartSeries.actualPriceData[i - 1].time).toBe(true);
    }
  });

  it('Item 6: formatSpotAxisK, buildMacroNonOverlappingXTicks & Statistical Lab humanizers keep axes & labels collision-free', () => {
    expect(formatSpotAxisK(60000)).toBe('$60k');
    expect(formatSpotAxisK(60440)).toBe('$60.4k');
    expect(formatSpotAxisK(60820)).toBe('$60.8k');
    expect(formatSpotAxisK(61000)).toBe('$61k');

    // 32-week Fed Net Liquidity series in 860px SVG: X ticks must never collide near final date
    const sample32W = Array.from({ length: 32 }, (_, i) => ({
      date: `2026-${String(Math.floor(i / 4) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    }));
    const xAt = (i: number) => 62 + (i / 31) * (860 - 62 - 24);
    const ticks = buildMacroNonOverlappingXTicks(sample32W, xAt, 62);
    expect(ticks[0].i).toBe(0);
    expect(ticks[ticks.length - 1].i).toBe(31);
    for (let i = 1; i < ticks.length; i++) {
      expect(ticks[i].x - ticks[i - 1].x).toBeGreaterThanOrEqual(62);
    }

    // Statistical Lab human-readable mappings
    expect(getVariableDisplayName('rsi_14', true)).toBe('Chỉ báo Wilder RSI-14');
    expect(getVariableDisplayName('forward_return', true, true)).toBe('Lợi suất tương lai');
    expect(formatStatisticalLabTitle('Hồi quy OLS: forward_return ~ rsi_14', true)).toBe(
      'Hồi quy OLS: Lợi suất tương lai ~ Wilder RSI-14'
    );
    expect(getStatMetricLabel('durbin_watson', true)).toBe('Thống kê Durbin-Watson');
    expect(getStatMetricLabel('r_squared', false)).toBe('R-Squared (R²)');
  });
});

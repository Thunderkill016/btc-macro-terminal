import { describe, it, expect } from 'vitest';
import {
  BITCOIN_GENESIS_EPOCH,
  calculatePowerLawAtDate,
  getDaysSinceGenesis,
  getMonotonic200WMA as getClient200WMA,
} from '../domain/quant/cycleModelMath';
import {
  CANONICAL_200WMA_FALLBACK_FLOOR_USD,
  CANONICAL_P2P_FX_BENCHMARKS,
  calculateAhr999Index,
  calculatePowerLawFairValue,
  computeMonotonic200WMAFromWeeklyCloses,
  computeWilderRsi14,
  computeWorkerConfluenceScore,
} from '../domain/quant/sharedCoreMath';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../data/historicalSeed';
import { HISTORICAL_WEEKLY_CANDLES } from '../data/historicalMultiCycleCandles';

describe('Phase 6: Shared Quant Core SSOT & Frontend Parity', () => {
  it('maintains 1:1 Power Law Fair Value and Genesis parity across shared core and client wrapper', () => {
    const sampleDates = ['2016-07-09', '2020-05-11', '2024-04-20', '2026-11-08'];
    for (const dateStr of sampleDates) {
      const days = getDaysSinceGenesis(new Date(dateStr).getTime());
      const clientVal = calculatePowerLawAtDate(dateStr).fairValue;
      const sharedVal = calculatePowerLawFairValue(days);
      expect(sharedVal).toBe(clientVal);
      expect(sharedVal).toBeGreaterThan(0);
    }

    expect(calculatePowerLawFairValue(-50)).toBe(calculatePowerLawAtDate(100).fairValue);
    expect(BITCOIN_GENESIS_EPOCH).toBe(new Date('2009-01-03T18:15:05Z').getTime());
  });

  it('maintains 200W SMA Floor and canonical VND P2P FX SSOT parity', () => {
    const weeklyCloses = HISTORICAL_WEEKLY_CANDLES.map((w) => w.close);
    const latestWeekDate = HISTORICAL_WEEKLY_CANDLES[HISTORICAL_WEEKLY_CANDLES.length - 1].time;
    const latestDays = getDaysSinceGenesis(new Date(latestWeekDate).getTime());

    const clientFloor = getClient200WMA(latestDays);
    const sharedFloor = computeMonotonic200WMAFromWeeklyCloses(weeklyCloses);
    expect(sharedFloor).toBe(clientFloor);
    expect(sharedFloor).toBeGreaterThan(65_000);
    expect(computeMonotonic200WMAFromWeeklyCloses([], CANONICAL_200WMA_FALLBACK_FLOOR_USD)).toBe(68033);

    expect(VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate).toBe(CANONICAL_P2P_FX_BENCHMARKS.p2pUsdtVndRate);
    expect(VIETNAM_FINANCIAL_BENCHMARKS.officialUsdVndRate).toBe(CANONICAL_P2P_FX_BENCHMARKS.officialUsdVndRate);
    expect(VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate).toBe(25603);
  });

  it('computes calibrated AHR999, Wilder RSI-14, and Confluence score deterministically', () => {
    const uptrendCloses = Array.from({ length: 30 }, (_, i) => 60000 + i * 500);
    const downtrendCloses = Array.from({ length: 30 }, (_, i) => 90000 - i * 800);

    expect(computeWilderRsi14(uptrendCloses)).toBeGreaterThan(70);
    expect(computeWilderRsi14(downtrendCloses)).toBeLessThan(30);
    expect(computeWilderRsi14([70000, 71000], 48)).toBe(48);

    const fv = calculatePowerLawFairValue(6520);
    expect(calculateAhr999Index(75925, 72500, fv)).toBeCloseTo((75925 / 72500) * (75925 / fv), 3);
    expect(calculateAhr999Index(0, 72500, fv)).toBe(0.88);

    const highConviction = computeWorkerConfluenceScore({
      currentPrice: 68500,
      ahr999: 0.42,
      mayer: 0.92,
      rsi14: 34,
      fundingRate: -0.00015,
      fearGreed: 20,
      dxyChange: -0.2,
      isBearTrap: false,
    });
    const overheated = computeWorkerConfluenceScore({
      currentPrice: 120000,
      ahr999: 2.1,
      mayer: 1.8,
      rsi14: 74,
      fundingRate: 0.0005,
      fearGreed: 82,
      dxyChange: 0.4,
      isBearTrap: false,
    });
    expect(highConviction.score).toBeGreaterThan(overheated.score);
    expect(highConviction.multiplier).toBeGreaterThanOrEqual(overheated.multiplier);
  });
});

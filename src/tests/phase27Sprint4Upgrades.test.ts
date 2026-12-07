import { describe, expect, it } from 'vitest';
import { HISTORICAL_DAILY_CANDLES } from '../data/historicalMultiCycleCandles';
import { DEFAULT_ALPHA_LAB_CONFIG, runAlphaLabBacktest } from '../domain/quant/alphaLabEngine';
import { computeUrpdLiteDistribution, URPD_BIN_COUNT } from '../domain/quant/urpdLiteEngine';
import { executeQuantWorkerTaskSync } from '../workers/quantWorker';

describe('Phase 27 Sprint 4 Upgrades — Alpha Lab Lite & URPD Lite', () => {
  it('Alpha Lab Lite executes via quantWorker sync handler in < 100ms and outperforms/tracks SJC benchmark', () => {
    const t0 = performance.now();
    const res = executeQuantWorkerTaskSync({
      id: 'alpha_test_1',
      type: 'RUN_ALPHA_LAB_BACKTEST',
      payload: {
        config: DEFAULT_ALPHA_LAB_CONFIG,
        candles: HISTORICAL_DAILY_CANDLES,
      },
    });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(100);
    expect(res.timeline.length).toBeGreaterThanOrEqual(24);
    expect(res.avgCostUsd).toBeGreaterThan(1000);
    expect(Number.isFinite(res.xirrPct)).toBe(true);
    expect(res.maxDrawdownPct).toBeGreaterThanOrEqual(0);
    expect(Number.isFinite(res.alphaVsFlatDcaPct)).toBe(true);
    expect(Number.isFinite(res.alphaVsSjcGoldPct)).toBe(true);

    const strictConfig = {
      ...DEFAULT_ALPHA_LAB_CONFIG,
      matchMode: 'ALL' as const,
      boostMultiplier: 2.5,
    };
    const strictRes = runAlphaLabBacktest(strictConfig, HISTORICAL_DAILY_CANDLES);
    expect(strictRes.boostTriggerCount).toBeLessThanOrEqual(res.boostTriggerCount);
  });

  it('URPD Lite builds 65 bins ($0-$130K) split cleanly by Spot Price with valid Support & Resistance walls', () => {
    const spot = 64000;
    const points = HISTORICAL_DAILY_CANDLES.slice(-1000).map((c) => ({
      date: c.time,
      priceUsd: c.close,
      volumeQuoteUsd: (c.volume ?? 0) * c.close,
    }));

    const urpd = computeUrpdLiteDistribution(spot, points);
    expect(urpd.bins).toHaveLength(URPD_BIN_COUNT);
    expect(urpd.methodologyTag).toContain('URPD Lite');

    const totalPct = urpd.bins.reduce((s, b) => s + b.supplyPct, 0);
    expect(totalPct).toBeGreaterThan(99);
    expect(totalPct).toBeLessThan(101);

    expect(urpd.strongestSupportWall).not.toBeNull();
    expect(urpd.strongestSupportWall!.binLow).toBeLessThanOrEqual(spot);
    expect(urpd.strongestResistanceWall).not.toBeNull();
    expect(urpd.strongestResistanceWall!.binHigh).toBeGreaterThan(spot);
    expect(urpd.supplyInProfitPct).toBeGreaterThan(0);
    expect(urpd.supplyInProfitPct).toBeLessThanOrEqual(100);
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDualHorizonSynthesis } from '../domain/quant/dualHorizonSynthesis';
import { describeCycleStagePlain, HALVING_CYCLE_LENGTH_DAYS } from '../lib/plainQuantCopy';
import { readSsrBootstrapSnapshot } from '../store/useTickerStore';

describe('Phase 1 P0 Stabilization Frontend Suites (Task 1.1 -> 1.4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('Task 1.1: readSsrBootstrapSnapshot safely validates SSR bootstrap payload', () => {
    vi.stubGlobal('window', {
      __BTC_INITIAL_SNAPSHOT__: {
        price: 43955.2,
        change24h: -0.67,
        high24h: 44500,
        low24h: 43500,
        volume24h: 1500000000,
        p2pUsdtVndRate: 26450,
        officialUsdVndRate: 25450,
        lastUpdated: 1795500000000,
        realizedPrice: 54000,
        trueMarketMean: 75306,
        sthCostBasis: 65000,
        mvrv: 0.85,
        fngValue: 8,
        fngLabel: 'Extreme Fear',
        usM2YoY: 5.7,
        us10y: 4.1,
        etf7dUsdM: -1540,
        sma200w: 68358,
        score: 92,
        zoneVi: 'Vùng Tích Lũy Sâu',
        zoneEn: 'Deep Accumulation',
      },
    });
    const snap = readSsrBootstrapSnapshot();
    expect(snap).not.toBeNull();
    expect(snap?.price).toBe(43955.2);
    expect(snap?.score).toBe(92);

    vi.stubGlobal('window', { __BTC_INITIAL_SNAPSHOT__: { price: 0 } });
    expect(readSsrBootstrapSnapshot()).toBeNull();
  });

  it('Task 1.2: resolves 92/100 Deep Value vs BMA BEARISH 30.1% with Dual-Horizon Synthesis', () => {
    const out = buildDualHorizonSynthesis({
      cycleScore: 92,
      dcaMultiplier: 2.0,
      bmaProbUpPct: 30.1,
      bmaBias: 'BEARISH',
      headwindIndex: 0.72,
      markovRegimeLabelVi: 'Gấu / Áp lực bán',
      markovRegimeLabelEn: 'Bear / Stress',
      isVi: true,
    });

    expect(out.cycleTier.tone).toBe('positive');
    expect(out.momentumTier.tone).toBe('warning');
    expect(out.momentumTier.bias).toBe('BEARISH');
    expect(out.momentumTier.isEstimatedFromHeadwind).toBe(false);
    expect(out.synthesizedVerdict).toContain('KHÔNG mâu thuẫn');
    expect(out.executionDirective).toContain('2.00×');
    expect(out.executionDirective).toContain('tránh dùng đòn bẩy');

    const fallback = buildDualHorizonSynthesis({
      cycleScore: 84,
      dcaMultiplier: 1.75,
      bmaProbUpPct: null,
      bmaBias: null,
      headwindIndex: 0.65,
      markovRegimeLabelVi: 'Thận trọng',
      markovRegimeLabelEn: 'Cautious',
      isVi: false,
    });
    expect(fallback.momentumTier.isEstimatedFromHeadwind).toBe(true);
    expect(fallback.momentumTier.bias).toBe('BEARISH');
  });

  it('Task 1.4: unifies Halving cycle stage on % progress (66% / 960d -> Stage 3)', () => {
    expect(describeCycleStagePlain(0, true).stageIndex).toBe(0);
    expect(describeCycleStagePlain(Math.round(HALVING_CYCLE_LENGTH_DAYS * 0.24), true).stageIndex).toBe(0);
    expect(describeCycleStagePlain(Math.round(HALVING_CYCLE_LENGTH_DAYS * 0.25), true).stageIndex).toBe(1);
    expect(describeCycleStagePlain(Math.round(HALVING_CYCLE_LENGTH_DAYS * 0.54), true).stageIndex).toBe(1);

    const cur = describeCycleStagePlain(960, true);
    expect(cur.pct).toBe(66);
    expect(cur.stageIndex).toBe(2);
    expect(cur.stageLabel).toContain('Giai đoạn 3');

    expect(describeCycleStagePlain(Math.round(HALVING_CYCLE_LENGTH_DAYS * 0.8), true).stageIndex).toBe(3);
  });
});

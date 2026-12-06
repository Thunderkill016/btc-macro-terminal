import { describe, expect, it } from 'vitest';
import { buildDualHorizonSynthesis } from '../domain/quant/dualHorizonSynthesis';
import { evaluateCrossExchangeStatus } from '../features/market/crossExchangeStatus';

describe('Phase 23 QA Bugfixes — Cross-Exchange Spread Guard & UI Invariants', () => {
  it('returns Awaiting Data (neutral) when fewer than 2 exchanges return valid spot prices', () => {
    const emptyRes = evaluateCrossExchangeStatus(null, true);
    expect(emptyRes.validCount).toBe(0);
    expect(emptyRes.tone).toBe('neutral');
    expect(emptyRes.badgeText).toBe('Đang chờ dữ liệu');
    expect(emptyRes.valueText).toBe('—');

    const singleVenue = evaluateCrossExchangeStatus(
      {
        primary_spot_usd: 44014,
        coinbase_spot_usd: 44024,
        okx_spot_usd: null,
        deribit_index_usd: null,
        kraken_spot_usd: null,
        spread_pct: -0.0235,
        status: 'warn',
      },
      true
    );
    expect(singleVenue.validCount).toBe(1);
    expect(singleVenue.tone).toBe('neutral');
    expect(singleVenue.badgeText).toBe('Đang chờ dữ liệu');
    expect(singleVenue.valueText).toBe('—');
  });

  it('returns positive Synced badge when >= 2 exchanges return valid prices with tight spread', () => {
    const synced = evaluateCrossExchangeStatus(
      {
        primary_spot_usd: 44014,
        coinbase_spot_usd: 44024,
        okx_spot_usd: 44030,
        deribit_index_usd: 44028,
        spread_pct: 0.0136,
        status: 'pass',
      },
      true
    );
    expect(synced.validCount).toBe(3);
    expect(synced.tone).toBe('positive');
    expect(synced.badgeText).toBe('Đồng bộ tốt');
    expect(synced.valueText).toBe('+0.014%');
  });

  it('returns warning Wide Spread badge when spread magnitude exceeds 0.5%', () => {
    const wide = evaluateCrossExchangeStatus(
      {
        primary_spot_usd: 44300,
        coinbase_spot_usd: 44000,
        okx_spot_usd: 44300,
        deribit_index_usd: null,
        spread_pct: 0.6818,
        status: 'warn',
      },
      true
    );
    expect(wide.validCount).toBe(2);
    expect(wide.tone).toBe('warning');
    expect(wide.badgeText).toBe('Lệch cao');
    expect(wide.valueText).toBe('+0.682%');
  });

  it('provides concise shortBadgeText (<32 chars) for Simple Mode Dual-Horizon pills', () => {
    const res = buildDualHorizonSynthesis({
      cycleScore: 92,
      dcaMultiplier: 0.5,
      bmaProbUpPct: 30.1,
      bmaBias: 'BEARISH',
      headwindIndex: 0.72,
      markovRegimeLabelVi: 'Gấu',
      markovRegimeLabelEn: 'Bear',
      isVi: true,
    });
    expect(res.cycleTier.shortBadgeText.length).toBeLessThan(32);
    expect(res.momentumTier.shortBadgeText.length).toBeLessThan(32);
    expect(res.momentumTier.shortBadgeText).toContain('BMA 30%');
  });
});

import { describe, expect, it } from 'vitest';
import { buildSnapshotFromTerminalPayload } from '../../frontend-worker';
import { selectVietnamRate } from '../../worker/src/services/vietnamFxService';
import { etfGateObservation, selectEtfObservation } from '../domain/quant/dataContractGuards';

const now = Date.parse('2026-12-04T12:00:00Z');
const observation = { latestDateIso: '2026-12-04', source: 'farside_etf_live', flow7dMillionsUSD: 0 };

describe('Overview bootstrap', () => {
  it('keeps missing inputs null and real zeroes intact', () => {
    const today = new Date().toISOString().slice(0, 10);
    const etf = { ...observation, latestDateIso: today };
    const snap = buildSnapshotFromTerminalPayload({
      live: { price: 50000, fearGreed: { value: null }, spotSources: ['Kraken', null],
        p2pUsdtVnd: 26411, p2pSource: 'thunderfeed' },
      quant: { mvrv: null, sma200w: '', confluenceScore: 0 },
    }, { fred: { usM2YoYPct: 0, us10yYieldPct: null } }, null, etf, 'edge_ssr_d1');
    expect(snap).toMatchObject({
      mvrv: null, sma200w: null, fngValue: null, score: 0, spotSources: ['Kraken'],
      usM2YoY: 0, us10y: null, etf7dUsdM: 0, etfObservation: etf, lastUpdated: 0,
      p2pUsdtVndRate: 26411, p2pSource: 'thunderfeed',
    });
    expect(buildSnapshotFromTerminalPayload({ live: { price: 43000 } }, null, null, null, 'edge_ssr_api'))
      .toMatchObject({ etf7dUsdM: null, p2pSource: 'fallback_model' });
  });

  it('selects price and provider together including when an override is invalid', () => {
    const quote = { rate: 26411, source: 'okx_p2p_live' as const };
    expect(selectVietnamRate(26303.5, quote)).toEqual({ rate: 26304, source: 'thunderfeed' });
    for (const value of [null, NaN, Infinity, 0]) expect(selectVietnamRate(value, quote)).toEqual(quote);
    expect(selectVietnamRate(null, { rate: 25603, source: 'fallback_model' }).source).toBe('fallback_model');
  });

  it('keeps source and date coupled through failed, older, future and revised refreshes', () => {
    const stored = { ...observation, fromSnapshot: true };
    for (const candidate of [null, { ...observation, flow7dMillionsUSD: null },
      { ...observation, latestDateIso: '2026-12-03' }, { ...observation, latestDateIso: '2026-12-05' },
      { ...observation, source: 'unavailable' }]) {
      expect(selectEtfObservation(stored, candidate, now)).toBe(stored);
    }
    const corrected = { ...observation, flow7dMillionsUSD: -120.75, source: 'bitbo_etf_live' };
    expect(selectEtfObservation(stored, corrected, now)).toEqual(corrected);
  });

  it('retains stale metadata without renewing its lifetime and excludes translated BTC or unknown USD', () => {
    const stale = { ...observation, latestDateIso: '2026-12-01' };
    expect(selectEtfObservation(undefined, stale, now)).toEqual(stale);
    expect(etfGateObservation(stale, now).flow7d).toBeNull();
    for (const source of [undefined, '', 'unknown', 'bgeometrics_btc_live']) {
      expect(etfGateObservation({ ...observation, source }, now).flow7d).toBeNull();
    }
  });
});

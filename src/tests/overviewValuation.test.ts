import { expect, it } from 'vitest';
import { buildSnapshotFromTerminalPayload } from '../../frontend-worker';
import { bootstrapValuation, publicValuation, valuationStatus } from '../features/overview/edgeValuation';
import { DEFAULT_MAX_AGE_MS } from '../domain/quant/dataContractGuards';

const at = Date.parse('2026-11-04T10:00:00Z');
const live = { timestamp: at, price: 45523.19, spotSources: ['Kraken'] };
const quant = { realizedPrice: 49715, mvrv: 0.92, sma200w: 68928, confluenceScore: 88, powerLawFairValue: 91864 };
const cointime = { source: 'bgeometrics_cointime_cdn', realizedPriceUtxoUsd: 49715, realizedPriceDate: '2026-11-03', sthRealizedPriceDate: '2026-10-20' };

it('preserves quote time, zero scores and the distinct 10-minute snapshot policy', () => {
  const snap = bootstrapValuation({ price: live.price, lastUpdated: at, score: 0, spotSources: ['Kraken'] }, at)!;
  expect(snap.score).toBe(0);
  expect(valuationStatus(snap, at + DEFAULT_MAX_AGE_MS.spot)).toBe('snapshot');
  expect(valuationStatus(snap, at + DEFAULT_MAX_AGE_MS.spot + 1)).toBe('stale');
  expect(valuationStatus({ ...snap, venues: [] }, at)).toBe('unknown');
});

it('normalizes server bootstrap and API valuation to the same observation', () => {
  const fromHtml = buildSnapshotFromTerminalPayload({ live, quant }, null, cointime, null, 'edge_ssr_d1');
  const api = publicValuation({ spot: live, quant, valuation: {
    cycleScore: 88, mvrv: 0.92, sma200wUsd: 68928,
  }, cointime_utxo: { ...cointime, sthStale: true } }, at);
  expect(bootstrapValuation(fromHtml, at)).toEqual(api);
  expect(api).toMatchObject({ at, price: live.price, realizedDate: '2026-11-03',
    realized: 49715, powerLaw: 91864, weekly: 68928, sthDate: '2026-10-20', sthSource: cointime.source, sthStale: true });
});

it('does not borrow the date or price from a different UTXO cache vintage', () => {
  const other = { ...cointime, realizedPriceUtxoUsd: 50000 };
  const source = buildSnapshotFromTerminalPayload({ live, quant }, null, other, null, 'edge_ssr_d1');
  expect(bootstrapValuation(source, at)).toMatchObject({ realized: 49715, realizedDate: null });
  const partial = buildSnapshotFromTerminalPayload({ live, quant: { sma200w: 64000 } }, null, other, null, 'edge_ssr_d1');
  expect(bootstrapValuation(partial, at)).toMatchObject({ weekly: 64000, realized: null, mvrv: null, score: null });
});

it('rejects unknown or far-future quote times, invalid scores and non-finite inputs while tolerating minor clock skew', () => {
  expect(bootstrapValuation({ price: live.price, lastUpdated: at + 500, score: 55, spotSources: ['Kraken'] }, at))
    .toMatchObject({ price: live.price, score: 55 });
  for (const lastUpdated of [undefined, 0, NaN, at + 15_000]) {
    expect(bootstrapValuation({ price: live.price, lastUpdated, score: 55 }, at)).toBeNull();
  }
  for (const score of [undefined, null, -1, 101, NaN, Infinity]) {
    expect(bootstrapValuation({ price: live.price, lastUpdated: at, score, mvrv: Infinity }, at)).toBeNull();
  }
  expect(publicValuation({ spot: live, quant, cointime_utxo: { ...cointime, realizedPriceDate: '2026-11-05' } }, at))
    .toMatchObject({ realizedDate: null });
});

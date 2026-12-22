import { it, expect } from 'vitest';
import { overviewDailyCloses } from '../features/overview/overviewDailyCloses';
import type { CandlestickData } from '../types';

const now = Date.parse('2026-11-10T10:00:00Z');
const bar = (time: string, extra: Partial<CandlestickData> = {}): CandlestickData =>
  ({time, open: 100, high: 110, low: 80, close: 90, ...extra});
const fresh = (time: string) => bar(time, { receivedAt: now, venue: 'BTC/USDT' });

it('skips today and yesterday if the batch was received before close', () => {
  const openAtReceipt = bar('2026-11-09', { receivedAt: now - 86_400_000 });
  const futureReceipt = bar('2026-11-09', { receivedAt: now + 1 });
  for (const unusable of [openAtReceipt, futureReceipt, fresh('2026-11-10')]) {
    const result = overviewDailyCloses([fresh('2026-11-07'), unusable, fresh('2026-11-08')], now);
    expect(result.points.map(x => x.time)).toEqual(['2026-11-07', '2026-11-08']);
  }
});

it('keeps one venue and stops at gaps or duplicates', () => {
  const recent = fresh('2026-11-09');
  const prev = fresh('2026-11-08');
  for (const breakRows of [[prev, prev], [bar('2026-11-08', { periodStatus: 'closed' })], []]) {
    const older = fresh('2026-11-07');
    expect(overviewDailyCloses([older, ...breakRows, recent], now).points).toEqual([recent]);
  }
});

it('uses the archive cutoff and reports the source separately', () => {
  const result = overviewDailyCloses([bar('2026-11-06'), bar('2026-11-07'), bar('2026-11-08')], now);
  expect(result.source).toBe('Binance archive');
  expect(result.points.map(x => x.time)).toEqual(['2026-11-06', '2026-11-07']);
  expect(overviewDailyCloses([], now).points).toEqual([]);
});

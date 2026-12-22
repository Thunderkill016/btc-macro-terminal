import { describe, expect, it } from 'vitest';
import { closedCycleTrend, cyclePriceState, DAY, valuationBand } from '../features/overview/cycleSignals';
import { eligibleLedgerPairs, features, forecastOrigins, outcome, type Day } from '../../eval/cycleWalkForward';

const start = Date.parse('2022-01-03T00:00:00Z'); // Monday
const iso = (i: number) => new Date(start + i*DAY).toISOString().slice(0, 10);
const days = (n: number): Day[] => Array.from({ length: n }, (_, i) => ({ date: iso(i), open: 100, close: 100 }));

describe('Overview valuation and trend', () => {
  it('uses the public bands, including the 75 to 79 disagreement and both endpoints', () => {
    expect([null, NaN, -1, 101, 0, 39, 40, 59, 60, 75, 79, 80, 100].map(valuationBand))
      .toEqual([null, null, null, null, 'hot', 'hot', 'neutral', 'neutral', 'discount', 'discount', 'discount', 'deep', 'deep']);
  });

  it('requires a new cross, two complete windows and no forward candle', () => {
    const vector = Array(200).fill(100);
    expect(cyclePriceState(vector)).toBeNull();
    expect(cyclePriceState([...vector, 100])).toMatchObject({ state: 'below', basisGap: 0 });
    const x = [...vector, 110, 111, 90];
    expect(cyclePriceState(x, 200)).toMatchObject({ state: 'reclaim', average: 100.05 });
    expect(cyclePriceState(x, 201)?.state).toBe('above');
    expect(cyclePriceState(x, 202)?.state).toBe('lost');
    expect(cyclePriceState([...x, 1e9], 200)).toEqual(cyclePriceState(x, 200));
    for (const bad of [NaN, 0, -1, Infinity]) expect(cyclePriceState([...vector, bad])).toBeNull();
  });

  it('only confirms the last closed UTC session of an unbroken same-source feed', () => {
    const now = start + 201 * DAY + 1;
    const bars = days(201).map((row, i) => ({
      time: row.date, open: 100, low: 99, high: 111, close: i === 200 ? 110 : 100,
      receivedAt: now, venue: 'fixture',
    }));
    const read = (patch: object) => closedCycleTrend(bars.map((r, i) => i === 199 ? { ...r, ...patch } : r), now);
    expect(read({}).measure?.state).toBe('reclaim');
    for (const patch of [{ venue: 'other' }, { receivedAt: now+1 }, { periodStatus: 'forming' },
      { receivedAt: start + 200*DAY-1 }, { receivedAt: undefined }, { close: 0 }]) {
      expect(read(patch).measure).toBeNull();
    }
    expect(closedCycleTrend([...bars, bars[197]], now).measure).toBeNull();
    expect(closedCycleTrend(bars.slice(1), now).measure).toBeNull();
    expect(closedCycleTrend(bars, now+DAY)).toMatchObject({ stale: true, measure: null });
    expect(closedCycleTrend([...bars].reverse(), now).measure?.state).toBe('reclaim');
    expect(closedCycleTrend([...bars, { ...bars[200], time: iso(201), close: 50 }], now).measure?.state).toBe('reclaim');
  });
});

describe('chronological evidence', () => {
  it('requires matched ledger dates, creation times, version, unique rows and verified content', () => {
    const entry = (i: number) => ({
      dateUtc: iso(i), timestampUtc: new Date(start+i*DAY).toISOString(), createdAt: start+i*DAY+1000,
      modelVerHash: 'v1', currentPrice: 50000, confluenceScore: 81, hashVerified: true,
    });
    const a = entry(0), b = entry(30);
    const now = start+31*DAY;
    expect(eligibleLedgerPairs([b, a], 30, now)).toBe(1);
    expect(eligibleLedgerPairs([a, b, b], 30, now)).toBe(0);
    expect(eligibleLedgerPairs([a, b], 30, now-2*DAY)).toBe(0);
    for (const change of [{ createdAt: undefined }, { createdAt: now }, { hashVerified: false },
      { modelVerHash: 'v2' }, { currentPrice: -1 }, { confluenceScore: 101 }]) {
      expect(eligibleLedgerPairs([{ ...a, ...change }, b], 30, now)).toBe(0);
    }
  });

  it('waits for 200 complete weeks and rejects gaps and duplicates', () => {
    const rows = days(1401);
    const f = features(rows);
    expect(f[1398]).toBeNull();
    expect(f[1399]?.state).toBe('below');
    rows[1400].close = 90;
    expect(features(rows)[1399]).toEqual(f[1399]);
    expect(features(rows)[1400]).toMatchObject({ belowWeekly: true, discounted: true });
    expect(() => features([rows[0], rows[2]])).toThrow();
    expect(() => features([rows[0], rows[0]])).toThrow();
  });

  it('keeps a strict label gap on each fold, and future label mutations cannot change a prediction', () => {
    const rows = days(405).map((r, i) => ({
      ...r, state: i % 2 ? 'reclaim' : 'above', discounted: i % 3 === 0, belowWeekly: false,
      mvrv: 1, up: i % 2 === 0, ret: 0, drawdown: 0, entry: 1, dca: 1,
    }));
    const f = forecastOrigins(rows, 30, true);
    expect(f).toHaveLength(10);
    expect(f[0].date).toBe(iso(395));
    expect(f[0].probabilities[0]).toBe(183 / 365);
    expect(f.every(o => o.lastLabel < o.date && o.probabilities.length === 5)).toBe(true);
    const changed = rows.map((r,i) => i >= 365 ? { ...r, up: !r.up } : r);
    expect(forecastOrigins(changed, 30, true)[0].probabilities).toEqual(f[0].probabilities);
    expect(forecastOrigins(rows, 30, false)[0].probabilities).toEqual(f[0].probabilities.slice(0,4));
  });

  it('measures full-horizon close drawdown and next-open execution without scoring pending windows', () => {
    const rows = days(3);
    rows[1].open = 125;
    rows[1].close = 150;
    rows[2].close = 120;
    const scored = outcome(rows, 0, 2)!;
    expect(scored.drawdown).toBeCloseTo(-20);
    expect(scored.ret).toBeCloseTo(20);
    expect(scored.entry).toBeCloseTo(0.96);
    expect(scored.dca).toBeCloseTo(1.08);
    expect(outcome(rows, 1, 2)).toBeNull();
  });
});

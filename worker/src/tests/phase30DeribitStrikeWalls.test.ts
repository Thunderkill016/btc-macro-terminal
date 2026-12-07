import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildDeribitStrikeSummary,
  computeMaxPain,
  fetchDeribitStrikeWalls,
  type StrikeOiBucket,
} from '../services/deribitOptions';

describe('Phase 30: Deribit Options OI by Strike (Call Wall / Put Wall / Max Pain)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('computes exact Max Pain strike minimizing option buyers aggregate payout', () => {
    const buckets: StrikeOiBucket[] = [
      { strike: 40000, callOiBtc: 100, putOiBtc: 3000, totalOiBtc: 3100, distFromSpotPct: -20 },
      { strike: 50000, callOiBtc: 1500, putOiBtc: 1500, totalOiBtc: 3000, distFromSpotPct: 0 },
      { strike: 60000, callOiBtc: 4000, putOiBtc: 100, totalOiBtc: 4100, distFromSpotPct: 20 },
    ];
    // At k=40000: puts (50k-40k)*1500 + (60k-40k)*100 = 15M+2M = 17M
    // At k=50000: calls (50k-40k)*100 + puts (60k-50k)*100 = 1M+1M = 2M  <-- minimum!
    // At k=60000: calls (60k-40k)*100 + (60k-50k)*1500 = 2M+15M = 17M
    expect(computeMaxPain(buckets)).toBe(50000);
    expect(computeMaxPain([])).toBeNull();
  });

  it('builds Put Wall (< Spot), Call Wall (> Spot), expiries, and precomputed byExpiry views', () => {
    const mockBooks = [
      { instrument_name: 'BTC-26DEC26-38000-P', open_interest: 1200, underlying_price: 47500 },
      { instrument_name: 'BTC-26DEC26-42000-P', open_interest: 5400, underlying_price: 47500 },
      { instrument_name: 'BTC-26DEC26-48000-C', open_interest: 2100, underlying_price: 47500 },
      { instrument_name: 'BTC-26DEC26-60000-C', open_interest: 8420, underlying_price: 47500 },
      { instrument_name: 'BTC-26DEC26-60000-P', open_interest: 2110, underlying_price: 47500 },
      { instrument_name: 'BTC-30JAN27-40000-P', open_interest: 3200, underlying_price: 47500 },
      { instrument_name: 'BTC-30JAN27-55000-C', open_interest: 4100, underlying_price: 47500 },
    ];

    const summary = buildDeribitStrikeSummary(mockBooks, 'ALL');
    expect(summary.spotUsd).toBe(47500);
    expect(summary.putWall).toEqual({ strike: 42000, oiBtc: 5400 });
    expect(summary.callWall).toEqual({ strike: 60000, oiBtc: 8420 });
    // At k=55000 total payout is 7k*2100 + 5k*2110 = 25.25M (< 25.32M at 48000)
    expect(summary.maxPainStrike).toBe(55000);
    expect(summary.expiries[0].expiry).toBe('26DEC26');
    expect(summary.byExpiry?.['30JAN27']?.callWall).toEqual({ strike: 55000, oiBtc: 4100 });
    expect(summary.byExpiry?.['30JAN27']?.putWall).toEqual({ strike: 40000, oiBtc: 3200 });
  });

  it('fetches live Deribit book summary and falls back to OKX Options when Deribit fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('deribit.com')) {
          return new Response(
            JSON.stringify({
              result: [
                { instrument_name: 'BTC-26DEC26-40000-P', open_interest: 6000, underlying_price: 47500 },
                { instrument_name: 'BTC-26DEC26-60000-C', open_interest: 9000, underlying_price: 47500 },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );

    const deribitRes = await fetchDeribitStrikeWalls('ALL', 47500);
    expect(deribitRes.source).toBe('deribit_public_v2');
    expect(deribitRes.callWall?.strike).toBe(60000);
    expect(deribitRes.putWall?.strike).toBe(40000);

    // Force Deribit timeout/error -> OKX fallback
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('deribit.com')) {
          throw new Error('TIMEOUT');
        }
        if (String(url).includes('opt-summary')) {
          return new Response(
            JSON.stringify({
              data: [
                { instId: 'BTC-USD-261226-42000-P', markVol: '0.55', fwdPx: '47500' },
                { instId: 'BTC-USD-261226-58000-C', markVol: '0.52', fwdPx: '47500' },
              ],
            }),
            { status: 200 }
          );
        }
        if (String(url).includes('open-interest')) {
          return new Response(
            JSON.stringify({
              data: [
                { instId: 'BTC-USD-261226-42000-P', oiCcy: '3300' },
                { instId: 'BTC-USD-261226-58000-C', oiCcy: '5200' },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response('{}', { status: 404 });
      })
    );

    const okxRes = await fetchDeribitStrikeWalls('ALL', 47500);
    expect(okxRes.source).toBe('okx_options_v5');
    expect(okxRes.putWall).toEqual({ strike: 42000, oiBtc: 3300 });
    expect(okxRes.callWall).toEqual({ strike: 58000, oiBtc: 5200 });
  });
});

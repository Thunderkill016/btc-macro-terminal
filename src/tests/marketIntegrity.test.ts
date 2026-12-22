import { weeklyBars, recentCandleOrigin, viewportAfterAppend } from '../features/market/chart/marketBars';
import { spotStatus, ageAt } from '../lib/spotStatus';
import { venueSnapshot } from '../features/market/freshness';
import { getSpreadPair } from '../features/market/crossExchangeStatus';
import { useTickerStore } from '../store/useTickerStore';
import { fetchMarketCrossExchange, readCachedExchangeSpread } from '../infrastructure/api/institutionalQuantClient';
import { describe, expect, it, afterEach, vi } from 'vitest';
import { buildMainCycleChartDatasets } from '../features/market/chart/cycleChartDataBuilder';
import { buildDefaultInstitutionalInput } from '../domain/quant/institutionalQuantEngine';
import { HISTORICAL_DAILY_CANDLES, HISTORICAL_WEEKLY_CANDLES } from '../data/historicalMultiCycleCandles';

const input = {
  livePrice: 47800, latestCyclePoint: null, latestFloor200w: 68600,
  latestRealizedPrice: 51800, latestSthCostBasis: 71500, trueMarketMeanPrice: 74200,
  institutionalInput: buildDefaultInstitutionalInput({ spotPrice: 47800 }),
  showCone90D: true, showHalvingMarkers: false, isVi: true,
  binancePortfolio: null, transactions: [],
};

describe('market chronology', () => {
  it('keeps excluded weeks empty and does not manufacture zero volume', () => {
    expect(buildMainCycleChartDatasets({...input, resolution: '1W', bars: []}).areaData).toEqual([]);
    const missing = {...HISTORICAL_DAILY_CANDLES[10], volume:undefined};
    expect(buildMainCycleChartDatasets({...input,resolution:'1D',bars:[missing]}).volumeData).toEqual([]);
  });
  it('never labels sales as buys or shifts Sunday purchases to the following week', () => {
    const days = HISTORICAL_DAILY_CANDLES.filter(c=>c.time>='2026-10-05' && c.time<'2026-10-19');
    const bars = weeklyBars(days, Date.parse('2026-11-01'));
    const tx = {id:'1',date:'2026-10-11',amountBtc:0.1,priceUsd:72000,feeUsd:0,type:'BUY' as const};
    const chart = buildMainCycleChartDatasets({...input,resolution:'1W',bars,
      transactions:[tx,{...tx,type:'SELL',date:'2026-10-15'}]});
    expect(chart.uniqueMarkers.map(m=>m.time)).toEqual(['2026-10-05']);
  });
  it('keeps the dragged logical window on append, without locking the live edge or a new range', () => {
    const dragged = { from: 100.25, to: 135.75 };
    expect(viewportAfterAppend(dragged, 150, 151, true)).toEqual(dragged);
    expect(viewportAfterAppend({ from: 100, to: 149 }, 150, 151, true)).toBeNull();
    expect(viewportAfterAppend(dragged, 150, 151, false)).toBeNull();
  });

  it.each(['1D', '1W'] as const)('never backdates a ticker to the archived %s close', resolution => {
    const rows = resolution === '1D' ? HISTORICAL_DAILY_CANDLES : HISTORICAL_WEEKLY_CANDLES;
    const last = rows[rows.length - 1];
    const chart = buildMainCycleChartDatasets({ ...input, resolution });
    expect(chart.candleData.at(-1)?.close).toBe(last.close);
    expect(chart.candleData.at(-1)?.low).toBe(last.low);
    expect(chart.areaData.at(-1)?.value).toBe(last.close);
    expect(chart.future90Iso).toBeNull();
  });
});

const now = Date.parse('2026-12-22T12:00:00Z');
const bar = { time: '2026-12-22', high: 90000, low: 20000, open: 80000, close: 22000, volume: 4, receivedAt: now };

describe('observation time and fallback', () => {
  const initial = useTickerStore.getState();
  afterEach(() => {
    useTickerStore.setState(initial);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('retains a deep valid wick and anchors the 90D cone to the observation day', () => {
    const bars = weeklyBars([{ ...bar, time: '2026-12-21', low: 70000, close: 71000 }, bar], now);
    expect(bars).toEqual([expect.objectContaining({ time: '2026-12-21', low: 20000, close: 22000, volume: 8 })]);
    const chart = buildMainCycleChartDatasets({ ...input, bars, resolution: '1W', coneOrigin: recentCandleOrigin(bar, now) });
    expect(chart.candleData[0].low).toBe(20000);
    expect(chart.coneMedianData[0].time).toBe(bar.time);
    expect(chart.future90Iso).toBe('2027-03-22');
    expect(recentCandleOrigin(bar, now + 900001)).toBeUndefined();
    expect(recentCandleOrigin({ ...bar, time: '2026-12-21' }, now)).toBeUndefined();
  });

  it('rejects late ticks, keeps FX refresh from renewing spot, and shows staleness', () => {
    const update = initial.updateTicker;
    update({ price: 22000, spotSource: 'binance_ws', spotEventAt: now - 500, lastUpdated: now });
    update({ price: 80000, spotSource: 'binance_rest', spotEventAt: now - 501, lastUpdated: now + 25 });
    update({ p2pUsdtVndRate: 25500, lastUpdated: now + 60000 });
    const { ticker } = useTickerStore.getState();
    expect(ticker.price).toBe(22000);
    expect(ticker.lastUpdated).toBe(now);
    expect(spotStatus(ticker, now, true)).toMatchObject({ fresh: true, delay: 500 });
    expect(spotStatus(ticker, now + 31000, false).fresh).toBe(false);
    expect(spotStatus({ ...ticker, spotSource: 'local_cache' }, now, false).fresh).toBe(false);
    expect(spotStatus({ ...ticker, spotEventAt: undefined }, now, true).delay).toBeNull();
    // Tolerate minor NTP clock drift (<=10s), while still rejecting truly future timestamps.
    expect(ageAt(now + 500, now, 60_000)).toMatchObject({ seconds: 0, stale: false });
    expect(spotStatus({ ...ticker, spotEventAt: now + 500, lastUpdated: now }, now, true)).toMatchObject({
      fresh: true,
      delay: 0,
    });
    expect(ageAt(now + 15_000, now, 60_000)).toBeNull();
    expect(ageAt(NaN, now, 60_000)).toBeNull();
  });

  it('never compares Kraken to itself or refreshes cached timestamps in an outage', async () => {
    const cx = { primary_spot_usd: 50100, coinbase_spot_usd: null, okx_spot_usd: null,
      kraken_spot_usd: 50000, deribit_index_usd: 50100, spread_pct: 0.2, status: 'pass' as const };
    expect(getSpreadPair(cx)).toBe('Deribit Index / Kraken − 1');
    expect(getSpreadPair({ ...cx, deribit_index_usd: null })).toBeNull();
    const storage = new Map<string, string>();
    const localStorage = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) };
    vi.stubGlobal('window', { localStorage });
    vi.stubGlobal('localStorage', localStorage);
    vi.useFakeTimers().setSystemTime(now);
    const checked_at = new Date(now).toISOString();
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ checked_at, is_lkg: false, cross_exchange_consistency: cx }))
      .mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    await fetchMarketCrossExchange(true);
    expect(readCachedExchangeSpread()?.is_lkg).toBe(true);
    const snapshot = { asset: 'BTC/USDT', checked_at, is_lkg: false, cross_exchange_consistency: cx };
    expect(venueSnapshot(snapshot, now, false).spread).toBe('+0.200%');
    expect(venueSnapshot(snapshot, now + 60001, false).spread).toBe('—');
    expect(venueSnapshot({ ...snapshot, is_lkg: true }, now, true).spread).toBe('—');
    expect(venueSnapshot({ ...snapshot, checked_at: '' }, now, true).spread).toBe('—');
    const saved = [...storage.values()];
    vi.setSystemTime(now + 120000);
    expect(await fetchMarketCrossExchange(true)).toMatchObject({ checked_at, is_lkg: true, local_cache: true });
    expect([...storage.values()]).toEqual(saved);
  });
});

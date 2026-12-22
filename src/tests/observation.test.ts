import { describe, it, expect } from 'vitest';
import { bgObservation, capDeltaProxy } from '../../worker/src/services/soprObservation';
import { matrixEligibility, soprStatus, sthStatus } from '../features/onchain/observation';
import type { HybridOnchainResponse as Hybrid } from '../infrastructure/api/institutionalQuantClient';
import { aggregateWeeks, weeklyBars } from '../features/market/chart/marketBars';
import { HISTORICAL_DAILY_CANDLES, HISTORICAL_WEEKLY_CANDLES } from '../data/historicalMultiCycleCandles';

const now = Date.parse('2026-12-22T12:00:00Z');
const day = '2026-12-22';
const fixture = (overrides = {}) => ({
  mode: 'live', ingested_at: day, metrics: [{ key: 'sopr', value: 0.9, sopr_kind: 'direct',
    delayed: false, source: 'bitcoin-data.com/v1/sopr/last', observed_at: day, ingested_at: day,
    available_at: day, update_frequency: 'Daily UTC', freshness_status: 'live', unit: 'ratio',
    is_simulated: false, ...overrides }],
} as Hybrid);
describe('network SOPR and cohort isolation', () => {
  it.each([[0.99, 'VALUE'], [1, 'NEUTRAL'], [1.05, 'NEUTRAL'], [1.06, 'OVERHEAT']])('retains %s boundary', (value, status) => {
    expect(soprStatus(fixture({ value }), now, true).status).toBe(status);
  });
  it.each([{observed_at: null}, {value: null}, {value: NaN}, {observed_at: '2026-12-14'},
    {observed_at: '2026-12-23'}, {available_at: '2026-12-23'}, {observed_at: '2026-02-31'},
    {freshness_status: 'delayed'}, {delayed: true}, {delayed: undefined}, {is_simulated: true},
    {source: 'CoinMetrics Community (Realized Cap Delta SOPR)'}, {sopr_kind: 'proxy'}])('excludes %o', override => {
    expect(soprStatus(fixture(override), now, true).eligible).toBe(false);
  });
  it('excludes absent and cached series without counting neutral observations', () => {
    expect(matrixEligibility(null, null, now, false).some(Boolean)).toBe(false);
    expect(soprStatus({...fixture(), local_cache: true}, now, true).status).toBe('EXCLUDED');
  });
  it.each([true, false, undefined])('preserves delayed=%s and the STH cohort', delayed => {
    const point = bgObservation({d: '2026-12-15', unixTs: 1797292800, sthSopr: '0.9746', delayed}, 'sth')!;
    expect(point).toMatchObject({date: '2026-12-15', value: 0.9746, cohort: 'sth', delayed: delayed ?? null});
    const data = {...fixture(), metrics: [], bottom_exhaustion: { sth_sopr: point }};
    expect(sthStatus(data, now, true).eligible).toBe(false);
    expect(sthStatus(data, now - 4.5 * 86400000, true).eligible).toBe(false);
    expect(sthStatus({...data,ingested_at:'2026-12-15'}, now - 4.5 * 86400000, true).eligible).toBe(delayed === false);
    expect(soprStatus(data, now, true).value).toBeNull();
  });
  it('validates unix time and the 3-day STH contract independently of cost basis', () => {
    expect(bgObservation({d:day,unixTs:1,sthSopr:1},'sth')?.date).toBeNull();
    const t = Date.parse(day);
    const data = {...fixture(),bottom_exhaustion:{sth_sopr:bgObservation({d:day,sthSopr:1,delayed:false},'sth')}};
    expect(sthStatus(data,t + 3 * 86400000,true).eligible).toBe(true);
    expect(sthStatus(data,t + 3 * 86400000 + 1,true).eligible).toBe(false);
  });
  it('requires complete USD inputs and adjacent days, retains the proxy clamps', () => {
    const prev = {time: '2026-12-21',rcap: 5e9, flowInUsd: 1e8,flowOutUsd: 1e8, issUsd: 1e8};
    const row = {...prev, time:day, rcap:5.1e9};
    expect(capDeltaProxy(prev,row)).toBe(1.01);
    expect(capDeltaProxy(prev,{...row,rcap:1e9})).toBe(.975);
    expect(capDeltaProxy(prev,{...row,rcap:1e10})).toBe(1.035);
    expect(capDeltaProxy(prev,{...row,flowInUsd:null})).toBeNull();
    expect(capDeltaProxy(prev,{...row,time:'2026-12-23'})).toBeNull();
  });
});

describe('1W cutoff and venue', () => {
  const start = 1797811200000;
  const end = start + 7 * 86400000;
  const days = Array.from({length:7}, (_, i) => ({
    time:new Date(start + i * 86400000).toISOString().slice(0,10), venue:'A', open:11+i,
    close:12+i, high:15+i, low:i===4?1:9, volume:i,
  }));
  it('uses Monday UTC and true extrema out of order', () => {
    expect(weeklyBars([...days].reverse(),end)[0]).toMatchObject({time:'2026-12-21',open:11,close:18,high:21,low:1,volume:21,periodStatus:'closed'});
    expect(weeklyBars(days,end-1)[0].periodStatus).toBe('forming');
    expect(weeklyBars(days,now)[0]).toMatchObject({close:13,volume:1,periodStatus:'forming'});
  });
  it('does not fabricate partial historical endpoints, gaps, duplicates or cross-venue bars', () => {
    for (const input of [days.slice(1),days.slice(0,6),days.filter((_,i)=>i!==2),[...days,days[0]],
      [{...days[0],venue:'B'}, ...days.slice(1)]]) expect(aggregateWeeks(input,end)).toEqual({weeks:[],rejected:1});
    expect(weeklyBars([{...days[0],volume:undefined},...days.slice(1)],end)[0].volume).toBeUndefined();
  });
  it('reconciles a complete archived Thursday OHLCV using the very same seven 1D rows', () => {
    const legacy = HISTORICAL_WEEKLY_CANDLES.find(w=>w.time==='2026-10-22')!;
    const rows = HISTORICAL_DAILY_CANDLES.filter(d=>d.time>=legacy.time).slice(0,7);
    expect(legacy).toMatchObject({open:rows[0].open,high:Math.max(...rows.map(d=>d.high)),low:Math.min(...rows.map(d=>d.low)),
      close:rows[6].close,volume:rows.reduce((n,d)=>n+d.volume!,0)});
  });
});

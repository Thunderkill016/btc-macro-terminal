import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanCoinDays, closedPrices, DAY, rollingMetrics } from '../domain/quant/onchainDaily';
import { alignFlows, historyFromCm, mergeCohorts, priceIndicators, trailingDays } from '../features/onchain/cycleReadings';
import { matrixEligibility } from '../features/onchain/observation';
import type { HybridOnchainResponse as Hybrid, InstitutionalOnchainFlowsResponse as Flows } from '../infrastructure/api/institutionalQuantClient';
import { extractLatestBgSeriesPoint } from '../../worker/src/services/cointimeUtxoService';
import { handleHybridOnchainEndpoint } from '../../worker/src/services/instOnchainHybridService';

const now = Date.parse('2026-12-22T15:20:00Z');
const iso = (days: number) => new Date(Date.UTC(2026,11,22-days)).toISOString();
const days = Array.from({length: 760}, (_,i) => ({
  time: iso(760-i), PriceUSD: String(30000+i), CapMrktCurUSD: String((1000+i)*1e9), CapMVRVCur: '2',
  SplyCur:'20000000', SplyExNtv:'2500000', IssTotUSD:String(i+1), IssTotNtv:'450', AdrActCnt:'222',
  FlowInExNtv:'4',FlowOutExNtv:'5',FlowInExUSD:'10000000',FlowOutExUSD:'20000000',
}));
const series = historyFromCm(days,now);
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('daily BTC observations',() => {
  it('requires 365 days, computes sample sigma and never rewrites earlier history',()=>{
    const before = rollingMetrics(cleanCoinDays(days.slice(0,365), now));
    const after = rollingMetrics(cleanCoinDays([...days].reverse(),now));
    expect(before[363]).toEqual({z:null,puell:null});
    expect(before[364].puell).toBeCloseTo(365/183,12);
    expect(before[364].z).toBeCloseTo(682/Math.sqrt(365*366/12),10);
    expect(after[364]).toEqual(before[364]);
    expect(after[759].puell).toBeCloseTo(760/578,12);
  });
  it('rejects duplicate, missing, future and unclosed days and preserves real price moves',()=>{
    const rows = cleanCoinDays([...days,days[720],{...days[0],time:iso(0)},{...days[0],time:iso(-1)}],now);
    expect(rows.length).toBe(759);
    expect(rollingMetrics(rows).at(-1)).toEqual({z:null,puell:null});
    const shock = historyFromCm([...days.slice(0,-1),{...days[759],PriceUSD:'5000'}],now);
    expect(shock.at(-1)?.price_usd).toBe(5000);
    expect(priceIndicators(shock,now).mayer).toBeLessThan(.2);
  });
  it('keeps a published close without advancing the valuation date or using an open day',()=>{
    const raw = [...days,{time:iso(0),PriceUSD:'48090.28',CapMrktCurUSD:null,CapMVRVCur:null},
      {time:iso(-1),PriceUSD:'99000'}];
    const cut = now + DAY;
    const prices = closedPrices([...raw].reverse(),cut);
    expect(priceIndicators(prices,cut)).toMatchObject({day:'2026-12-22',close:48090.28});
    expect(historyFromCm(raw,cut).at(-1)?.date).toBe('2026-12-21');
    expect(closedPrices([...raw,raw[760]],cut).at(-1)?.date).toBe('2026-12-21');
  });
  it('does not turn missing issuance or zero variance into observations',()=>{
    const rs = cleanCoinDays(days.map((r,i)=>({...r,CapMrktCurUSD:'100',IssTotUSD:i===700?null:r.IssTotUSD})),now);
    expect(rollingMetrics(rs).at(-1)).toEqual({z:null,puell:null});
  });
  it('uses closed UTC Sundays for Wilder RSI, matched daily close for Mayer and 111 / (2 × 350) for Pi',()=>{
    const p = priceIndicators(series, now);
    expect(p.week).toBe('2026-12-20');
    expect(p.rsi).toBe(100);
    expect(p.ma200).toBe(30659.5);
    expect(p.mayer).toBeCloseTo(30759/30659.5,10);
    expect(p.pi).toBeCloseTo(30704/(2*30584.5),10);
    expect(p.crossed).toBe(false);
    expect(priceIndicators([],now).rsi).toBeNull();
    expect(priceIndicators(series.slice(-199),now).mayer).toBeNull();
    expect(priceIndicators(series.slice(-349),now).pi).toBeNull();
    expect(trailingDays(series.filter((_,i)=>i!==390),30)).toEqual([]);
  });
  it('detects a true upward crossover and does not label the next day as a new one',()=>{
    const prices = series.map((p,i)=>({...p,price_usd:i<series.length-2 ? 1 : 1000}));
    expect(priceIndicators(prices.slice(0,-1),now).crossed).toBe(true);
    expect(priceIndicators(prices,now).crossed).toBe(false);
  });
});

it('selects the newest dated BGeometrics point regardless of order and rejects future or conflicting values',()=>{
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(now);
  const point = [Date.parse(iso(1)),42000];
  expect(extractLatestBgSeriesPoint([point,[Date.parse(iso(2)),41000],[Date.parse(iso(-1)),99999]]))
    .toEqual({date:'2026-12-21',value:42000});
  expect(extractLatestBgSeriesPoint([point,[point[0],1]])).toBeNull();
  expect(extractLatestBgSeriesPoint([[point[0],' ']],-1)).toBeNull();
});

const base = { history_version:2, mode:'live', ingested_at:iso(0), metrics:[], cointime_utxo:{
  source:'bgeometrics_cointime_cdn',fetchedAtUtc:iso(1),lthRealizedPriceDate:'2026-12-20',lthRealizedPriceUtxoUsd:46636,
  sthRealizedPriceDate:'2026-12-15',sthRealizedPriceUtxoUsd:60635,sthStale:true,
}} as unknown as Hybrid;

it('chooses a newer LTH without redating STH, or accepting a future or cached update',()=>{
  const update = {...base.cointime_utxo!,fetchedAtUtc:iso(0),lthRealizedPriceDate:'2026-12-21',
    lthRealizedPriceUtxoUsd:46551,sthRealizedPriceDate:'2026-12-23',sthRealizedPriceUtxoUsd:70000};
  expect(mergeCohorts(base,update,now)?.cointime_utxo).toMatchObject({lthRealizedPriceUtxoUsd:46551,sthRealizedPriceUtxoUsd:60635,sthRealizedPriceDate:'2026-12-15'});
  expect(mergeCohorts(base,{...update,source:'d1_cached_cointime'},now)).toBe(base);
  expect(matrixEligibility(base,null,now,true)[5]).toBe(false);
});

it('requires current USD spot, observed cohort age and a non-future retrieval for live anchors',()=>{
  const c = { ...base.cointime_utxo!, trueMarketMeanUtxoUsd:50000, trueMarketMeanUtxoDate:iso(1),
    sthRealizedPriceDate:iso(1), sthStale:false, sthIsLkg:false };
  const included = (change: Partial<typeof c>, fresh=true) =>
    matrixEligibility({...base,cointime_utxo:{...c,...change}},null,now,fresh).slice(4,6);
  expect(included({})).toEqual([true,true]);
  expect(included({},false)).toEqual([false,false]);
  expect(included({fetchedAtUtc:iso(-1)})).toEqual([false,false]);
  expect(included({sthIsLkg:true})).toEqual([true,false]);
  expect(included({trueMarketMeanUtxoUsd:-1,sthRealizedPriceDate:iso(-1)})).toEqual([false,false]);
});

const hours = Array.from({length:169},(_,i)=>({tsIso:new Date(Date.parse('2026-12-22T15:00Z')-(168-i)*3600000).toISOString(),
  premiumPct:i===168?88:-0.1,spreadUsd:-50,coinbaseUsd:49950,globalUsd:50000}));
const flows = { fetchedAtUtc: new Date(now).toISOString(),
  coinbasePremium:{source:'coinbase_vs_gate',hourly168:hours},
  stablecoinSsr:{source:'defillama_live',ssr:100,history180d:[
    {date:'2026-12-21',billionsUsd:200},{date:'2026-12-22',billionsUsd:220}]},
} as unknown as Flows;

it('matches SSR on the same date, excludes an open hour and refuses incomplete premium windows',()=>{
  const aligned=alignFlows(flows,series,now)!;
  expect(aligned.stablecoinSsr.ssr).toBeCloseTo(1759/200);
  expect(aligned.stablecoinSsr.observedDateUtc).toBe('2026-12-21');
  expect(aligned.coinbasePremium.avg7dPct).toBeCloseTo(-.1);
  expect(aligned.coinbasePremium.avg24hPct).toBeCloseTo(-.1);
  expect(matrixEligibility(base,aligned,now,true).slice(-2)).toEqual([true,false]);
  const gap=alignFlows({...flows,coinbasePremium:{...flows.coinbasePremium,hourly168:[...hours,hours[165]]}},[],now)!;
  expect(gap.coinbasePremium.avg24hPct).toBeNull();
  expect(gap.coinbasePremium.avg7dPct).toBeNull();
  expect(gap.stablecoinSsr.ssr).toBeNull();
});

it('separates a cacheable delayed response from live counts and aligns every chart field',async()=>{
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(now);
  vi.stubGlobal('fetch',vi.fn(async (url:string)=>{
    if (url.includes('coinmetrics.io')) return Response.json({data:days.map((r,i)=>i===610?{...r,AdrActCnt:null}:r)});
    if (url.endsWith('sell-side-risk-ratio/last')) return Response.json({d:'2026-12-15',sellSideRiskRatio:0.0001,delayed:true});
    if (url.endsWith('sth-sopr/last')) return Response.json({d:'2026-12-15',sthSopr:0.9746,delayed:true});
    return new Response(null,{status:503});
  }));
  const r=await handleHybridOnchainEndpoint({} as never,new URL('https://example.test/?mode=live'),{price:45000} as never,{});
  const data=await r.json() as Hybrid;
  expect(data.history_version).toBe(2);
  expect(data.observed_count).toBe(8);
  expect(data.live_count).toBe(0);
  expect(data.metrics.find(m=>m.unit==='addresses')?.percentile_1y).toBeNull();
  expect(data.metrics.find(m=>m.key==='nupl')?.percentile_1y).toBe(100);
  expect(data.history).toHaveLength(365);
  expect(data.price_history).toEqual(closedPrices(days,now).slice(-365));
  expect(data.history[0].puell_multiple).toBeCloseTo(396/214,3);
  expect(data.history.at(-1)?.sopr).toBeNull();
  expect(data.history.at(-1)?.sopr_proxy).toBe(series.at(-1)?.sopr_proxy);
  expect(data.bottom_exhaustion?.sell_side_risk_ratio).toMatchObject({date:'2026-12-15',delayed:true,is_lkg:false,value:.0001,status_vi:'Chỉ tham khảo'});
  expect(data.bottom_exhaustion?.sth_sopr).toMatchObject({date:'2026-12-15',delayed:true,cohort:'sth'});
});

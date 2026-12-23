import { describe, expect, it, vi } from 'vitest';
import { buildCanonical, currentGate, estimateTmm, freshLevel, isStale, parseCanonical } from '../domain/quant/canonicalSnapshot';
import { buildAccumulationSeriesData } from '../features/overview/TradingViewAccumulationSplineChart';
import { matrixEligibility } from '../features/onchain/observation';
import { useQuantTerminalStore } from '../store/useQuantTerminalStore';
import front, { displaySnapshot } from '../../frontend-worker';

const date = '2026-05-02', now = Date.parse(date+'T00:00:00Z');
const term = {live:{timestamp:now,price:64000},quant:{dailyBasis:{source:'Coinbase' as const,receivedAt:now,count:200},
        weeklyBasis:{source:'Coin Metrics 7D' as const,receivedAt:now,count:200},geom200d:61234,sma200w:48456,effectiveGate:{appliedMultiplier:0}}};
const basis = {source:'bgeometrics_cointime_cdn',fetchedAtUtc:date,
  realizedPriceUtxoUsd:50100,realizedPriceDate:date,trueMarketMeanUtxoUsd:57500,trueMarketMeanUtxoDate:date,
  sthRealizedPriceUtxoUsd:60606,sthRealizedPriceDate:'2026-05-01'};
const snapshot = buildCanonical(term,basis,now);

describe('Canonical display contract',()=>{
  it('uses a single SSR projection without mutating the gate inputs',()=>{
    const base = {realizedPrice:9,sma200w:8,trueMarketMean:7} as any;
    expect(displaySnapshot(base,snapshot)).toMatchObject({realizedPrice:50100,sma200w:48456,
      trueMarketMean:57500,sthCostBasis:60606,canonical_snapshot:snapshot});
    expect(base.realizedPrice).toBe(9);
    expect(parseCanonical(JSON.parse(JSON.stringify(snapshot)),now)).toEqual(snapshot);
    expect(currentGate(snapshot,now+600000)).toBe(0);
    expect(currentGate(snapshot,now+600001)).toBeNull();
    expect(parseCanonical(snapshot,now-1)).toBeNull();
  });
  it('keeps stale STH and a cached weekly estimate as dated references only',()=>{
    expect(isStale(snapshot.sth!,'sth',now)).toBe(false);
    expect(isStale(snapshot.sth!,'sth',now+1)).toBe(true);
    const partial = buildCanonical({live:term.live,quant:{geom200d:61252}},null,now+1,snapshot);
    expect(partial.sth).toMatchObject({value:60606,cached:true,asOf:'2026-05-01'});
    expect(partial.levels.ma200w).toMatchObject({value:48456,cached:true,estimated:true});
    expect(freshLevel(partial,'ma200w',now+1)).toBeNull();
    expect(partial.levels.tmm).toMatchObject({value:57500,cached:true,estimated:false});
    expect(partial.gate).toBeNull();
  });
  it('preserves candle source, unit and receipt time independently of the latest tick',()=>{
    const s = buildCanonical({...term,quant:{...term.quant,weeklyBasis:{
      source:'OKX',receivedAt:now-123456,count:197,cached:true},
      dailyBasis:{source:'Binance',receivedAt:now,count:200}}},basis,now);
    expect(s.levels.ma200w).toMatchObject({source:'OKX · SMA 1W (197)',unit:'USDT',cached:true,
      asOf:new Date(now-123456).toISOString()});
    expect(freshLevel(s,'ma200w',now)).toBeNull();
    expect(freshLevel(s,'dca200d',now,'USD')).toBeNull();
    expect(freshLevel(s,'dca200d',now,'USDT')).toBe(61234);
  });
  it('rejects future/unknown inputs and never borrows an undated value',()=>{
    const bad = buildCanonical(term,{...basis,realizedPriceDate:'2026-05-03',sthRealizedPriceDate:'2026-02-30'},now);
    expect(bad.levels.realized).toBeNull();
    expect(bad.sth).toBeNull();
    expect(bad.levels.tmm?.value).toBe(57500);
    expect(buildCanonical(term,{...basis,source:'unknown'},now).levels.tmm).toBeNull();
    expect(parseCanonical({...snapshot,levels:{...snapshot.levels,tmm:{...snapshot.levels.tmm,value:Infinity}}},now)?.levels.tmm).toBeNull();
    expect(buildCanonical(term,{...basis,realizedPriceDate:'2026-04-01'},now,snapshot).levels.realized?.asOf).toBe(date);
  });
  it('distinguishes a derived TMM from a measured one',()=>{
    const proxy = buildCanonical(term,{...basis,trueMarketMeanUtxoUsd:null},now).levels.tmm;
    expect(proxy).toMatchObject({estimated:true,value:estimateTmm(50100,61234)});
    expect(proxy?.source).toContain('1.185');
    expect(buildCanonical(term,null,now).levels.tmm).toBeNull();
  });
  it('missing or ambiguous overlays cannot remove closes or other curves',()=>{
    const pts = [date,'2026-05-01'].map((d,i)=>({date:d,price:53000,fairValue:i?50000:NaN,isBuyZone:false}));
    const daily = pts.map(p=>({date:p.date,realized_price_usd:35000})) as any;
    const build = (data:any,quoteUnit:'USD'|'USDT'='USD')=>buildAccumulationSeriesData({points:pts,range:'90D',daily:data,quoteUnit});
    const rows = build(daily);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({price:53000,dcaFairValue:null,realizedPrice:35000,trueMarketMean:null});
    expect(rows[1].floor200w).toBeGreaterThan(0);
    expect(rows[0].trueMarketMean).toBe(estimateTmm(35000,50000));
    expect(build(daily,'USDT')[0].trueMarketMean).toBeNull();
    expect(build([...daily,daily[1]])[0]).toMatchObject({realizedPrice:null,dcaFairValue:50000});
  });
  it('counts only MVRV for identical valuation information',()=>{
    const metrics = ['mvrv_zscore','nupl'].map(key=>({key,observed_at:date,available_at:date,ingested_at:date,
      source:'Coin Metrics',freshness_status:'live',value:0.2}));
    const votes = matrixEligibility({mode:'live',ingested_at:date,history_version:2,metrics} as any,null,now,true);
    expect(votes.slice(0,2)).toEqual([true,false]);
  });
  it('initializes one monthly budget and preserves custom cadence',()=>{
    const state = useQuantTerminalStore.getState();
    expect(state.dcaFrequency).toBe('monthly');
    expect(state.backtestParams.frequency).toBe(state.dcaFrequency);
    expect(state.userBaseBudget).toBe(state.backtestParams.monthlyBudgetUsd);
    expect(state.dcaBudget).toBe(state.userBaseBudget);
    try {
      state.setDcaFrequency('weekly');
      expect(useQuantTerminalStore.getState().dcaFrequency).toBe('weekly');
    } finally {state.setDcaFrequency(state.dcaFrequency);}
  });
  it('reads the identical D1 cache row in Edge and SSR, with no live network',async()=>{
    const edge = (await import('../../worker/src/index')).default;
    const time = Date.now() - 5000;
    const terminal = {...term,live:{...term.live,timestamp:time},quant:{...term.quant,realizedPrice:99999}};
    const s = buildCanonical(terminal,basis,time);
    const cache = new Map([['canonical_snapshot',s],['terminal_state_v4',terminal]] as const);
    const row = (key:string,value:unknown)=>({cache_key:key,payload_json:JSON.stringify(value),updated_at:time});
    const DB = {prepare(sql:string){return {
      run:async()=>({}),first:async()=>null,
      bind:(key:string)=>({first:async()=>cache.has(key as any) ? row(key,cache.get(key as any)) : null}),
      all:async()=>({results:sql.includes('edge_json_cache') ? [...cache].filter(([key])=>sql.includes(key))
        .map(([key,value])=>row(key,value)) : []}),
    };}};
    let head = '', body = '';
    vi.stubGlobal('HTMLRewriter',class {
      on(key:string,handler:any){
        if(key==='head')handler.element({prepend:(text:string)=>head=text});
        if(key==='body')handler.element({append:(text:string)=>body=text});
        return this;
      }
      transform(response:Response){return response;}
    });
    const net = vi.fn(async()=>{throw Error('No network in parity tests');});
    vi.stubGlobal('fetch',net);
    try {
      const read = ()=>edge.fetch(new Request('https://test.invalid/api/v1/canonical'),{DB,ENVIRONMENT:'test'} as any,{} as any);
      const data = await read();
      expect(data.status).toBe(200);
      const res = await front.fetch(new Request('https://test.invalid/'),{DB,
        ASSETS:{fetch:async()=>new Response('<html/>',{headers:{'Content-Type':'text/html'}})}} as any);
      expect(res.headers.get('X-BTC-SSR')).toBe('edge_ssr_d1');
      const boot = JSON.parse(head.split('id="btc-ssr-snapshot">')[1].split('</script>')[0]);
      expect(boot.canonical_snapshot).toEqual(await data.json());
      expect(boot.realizedPrice).toBe(50100);
      expect(boot.strategyInputs.realizedPrice).toBe(99999);
      expect((body.match(/data-level=/g)||[])).toHaveLength(4);
      cache.delete('canonical_snapshot');
      expect((await read()).status).toBe(503);
      expect(net).not.toHaveBeenCalled();
    } finally {vi.unstubAllGlobals();}
  });
  it('API mirrors cannot certify a screen or coerce missing values to zero',async()=>{
    const time = Date.now();
    const s = buildCanonical({...term,live:{...term.live,timestamp:time}},null,time);
    const check = async(v:number|null)=>{
      const response = await front.fetch(new Request('https://test.invalid/status?format=json'),{
        EDGE_WORKER:{fetch:async()=>Response.json({canonical_snapshot:s,applied_multiplier:v,
          effective_gate:{applied_multiplier:0},valuation:{dcaMultiplier:0},quant:{recommendedMultiplier:0}})}
      } as any);
      return response.json();
    };
    expect(await check(0)).toMatchObject({multiplier_api_ok:true,multiplier_parity_ok:null});
    expect(await check(null)).toMatchObject({multiplier_api_ok:null,multiplier_parity_ok:null});
    expect(await check(1)).toMatchObject({multiplier_api_ok:false,multiplier_parity_ok:false});
  });
});

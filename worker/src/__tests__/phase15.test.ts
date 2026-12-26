import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { currentStrategy, parseCanonical, isStale, buildCanonical } from '../../../src/domain/quant/canonicalSnapshot';
import { canonicalFixture } from '../../../src/tests/canonicalFixture';
import { buildEffectiveGate } from '../../../src/domain/quant/effectiveGateBuilder';
import { handle15MinCron, scheduledTask, reusableBasis } from '../cron/pipelines';
import { handleInstitutionalDerivativesEndpoint, sameDerivativesCycle } from '../services/instDerivativesService';
import { publishCacheSet, readCacheSet } from '../core/edgeCache';
import { measureCron, meterFetch } from '../core/cronUsage';
import type { LiveMarketSnapshot } from '../core/types';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
function setup() {
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE edge_json_cache(cache_key TEXT PRIMARY KEY,payload_json TEXT,updated_at INTEGER)');
  const DB = { prepare(query:string) {
    const statement=sql.prepare(query);
    const bind=(...args:string[]): any=>({
      bind,run:async()=>({ ...statement.run(...args), meta:{rows_read:0,rows_written:1} }),
      first:async()=>statement.get(...args)??null,
      all:async()=>({results:statement.all(...args), meta:{rows_read:1,rows_written:0}}),
    });
    return bind();
  }} as unknown as D1Database;
  return {DB,sql};
}
const basis = (time:number) => ({
  dailyCloses:Array.from({length:200},(_,i)=>50000+i), weeklyCloses:Array(200).fill(40000),
  dailyBasis:{source:'Coinbase',receivedAt:time,count:200},
  weeklyBasis:{source:'Coin Metrics 7D',receivedAt:time,count:200},
  price:45000,timestamp:time,fearGreed:{value:40},officialUsdVnd:25000,p2pUsdtVnd:25500,
} as LiveMarketSnapshot);

describe('Phase 1.5 single published decision',()=>{
  it('reproduces the BMA disagreement and rejects mixed, stale, future and incomplete snapshots',()=>{
    const now=Date.now(), s=canonicalFixture(0.8,now), x=s.strategy!;
    const inputs={sma200d:47000,sthCostBasis:49000,oiUsd:1e9,powerLawFairValue:60000,coinbasePremiumPct:0,spotPrice:46404,mvrv:0.94,realizedPrice:49900,sma200w:44100,
      etfNetFlow7dUsdM:-660.6,rawPillarMultiplier:2,rawKellyMultiplier:1.41,hmmBearishProb:0.1813};
    expect(buildEffectiveGate(inputs).appliedMultiplier).toBe(0.8);
    expect(buildEffectiveGate({...inputs,bmaProbUpPct:39.4,rawKellyMultiplier:1.58}).appliedMultiplier).toBe(0.65);
    expect(currentStrategy(parseCanonical(s,now),now)?.effective.appliedMultiplier).toBe(0.8);
    expect(currentStrategy(s,now+600001)).toBeNull();
    expect(currentStrategy(s,now-1)).toBeNull();
    for(const change of [{spotTime:now-1},{hmmBearishProb:2},{bmaProbUpPct:39.4},
      {desk:{...x.desk,kellyMultiplier:1.58}}, {effective:{...x.effective,appliedMultiplier:0.65}},{effective:null}]){
      const parsed=parseCanonical({...s,strategy:{...x,...change}},now);
      expect(currentStrategy(parsed,now)).toBeNull();
      expect(parsed?.spot?.value).toBe(46404);
    }
  });
  it('retains restrictive hysteresis without feeding a held value back as a candidate',()=>{
    let proposed;
    const gate=buildEffectiveGate({sma200w:44100,sma200d:47000,sthCostBasis:49000,oiUsd:1e9,powerLawFairValue:60000,coinbasePremiumPct:0,rawPillarMultiplier:2,spotPrice:46404,mvrv:0.94,realizedPrice:49900,rawKellyMultiplier:1.41,
      etfNetFlow7dUsdM:-660.6,hmmBearishProb:0.1813,persistedGate:{appliedMultiplier:0.5}},
      d=>{proposed=d.appliedMultiplier;});
    expect(proposed).toBe(0.8);
    expect(gate.v61Decision.appliedMultiplier).toBe(0.5);
  });
  it('assigns each task to its own scheduled invocation and rejects a missing venue stage without refetching',async()=>{
    const cfg=readFileSync('worker/wrangler.toml','utf8');
    const crons=JSON.parse(cfg.match(/^crons = (.*)$/m)![1]) as string[];
    expect(crons).toHaveLength(2);
    const slots=crons[1].split(' ')[0].split(',').map(Number);
    expect(slots).toEqual(Array.from({length:60},(_,i)=>i).filter(m=>scheduledTask(crons[1],m*60000)));
    expect(scheduledTask(crons[0],0)).toBe('flash');
    expect(scheduledTask(crons[1],0)).toBe('integrity');
    expect(scheduledTask(crons[1],180000)).toBe('daily');
    expect(scheduledTask(crons[1],3600000)).toBeNull();
    expect(scheduledTask(crons[1],3780000)).toBeNull();
    expect(slots.every(m=>m===0 || m%5!==0)).toBe(true);
    expect(sameDerivativesCycle(6*60000,8*60000)).toBe(true);
    expect(sameDerivativesCycle(6*60000,23*60000)).toBe(false);
    expect(sameDerivativesCycle(9*60000,8*60000)).toBe(false);
    const {DB,sql}=setup(), net=vi.fn();
    vi.stubGlobal('fetch',net);
    try {
      await expect(handleInstitutionalDerivativesEndpoint({DB} as any,new URL('https://test.invalid/'),
        basis(Date.now()),{},8*60000)).rejects.toThrow('Missing or expired');
      expect(net).not.toHaveBeenCalled();
    } finally {vi.unstubAllGlobals();sql.close();}
  });
  it('does not renew candle dates or accept a future or expired basis',()=>{
    const now=Date.now();
    expect(reusableBasis(basis(now-3599999),now)).toBeDefined();
    expect(reusableBasis(basis(now-3600000),now)).toBeUndefined();
    expect(reusableBasis(basis(now+1),now)).toBeUndefined();
    expect(reusableBasis({...basis(now),weeklyBasis:undefined},now)).toBeUndefined();
  });
  it('projects only flash inputs, preserving zeros, false and malformed row isolation',async()=>{
    const {DB,sql}=setup();
    const derivatives={ingested_at:'2026-12-23T03:00:00Z',options_surface:{dvol_observed:false},
      coinbase_premium:{coinbasePremiumPct:0},summary:{avg_funding_8h_pct:-0.02}};
    const keys=['onchain_hybrid_live_v8','derivatives_inst_live_v9'];
    try {
      await publishCacheSet(DB,{[keys[0]]:{history:[1,2],metrics:{mvrv_zscore:{value:0}}},[keys[1]]:{...derivatives,extra:[1,2]}});
      const read=await readCacheSet(DB,keys,'flash');
      expect(read(keys[0])?.data).toEqual({metrics:{mvrv_zscore:{value:0}}});
      expect(read(keys[1])?.data).toEqual(derivatives);
      sql.prepare("UPDATE edge_json_cache SET payload_json='{' WHERE cache_key=?").run(keys[0]);
      const broken=await readCacheSet(DB,keys,'flash');
      expect(broken(keys[0])).toBeNull();
      expect(broken(keys[1])?.data).toEqual(derivatives);
    } finally {sql.close();}
  });
  it('runs a real flash pipeline against SQLite without slow network calls or ledger changes',async()=>{
    const {DB,sql}=setup(), now=Date.now(), dateUtc=new Date(now).toISOString().slice(0,10);
    const slow=basis(now-600000);
    const urls:string[]=[];
    vi.stubGlobal('fetch',meterFetch(async url=>{
      const u=String(url);urls.push(u);
      if(u.includes('/ticker/24hr')) return Response.json({lastPrice:'46404',priceChangePercent:'0'});
      if(u.includes('bar=1H')) return Response.json({data:[[0,46500]]});
      if(u.includes('premiumIndex')) return Response.json({lastFundingRate:'0.0001'});
      return Response.json({});
    }));
    try {
      sql.exec('CREATE TABLE forecast_ledger(idx INTEGER,date_utc TEXT,timestamp_utc TEXT,entry_hash TEXT); CREATE TABLE alert_subscribers(alert_fee_sniper INTEGER,last_fee_above_threshold INTEGER,max_mempool_fee REAL)');
      sql.prepare('INSERT INTO forecast_ledger VALUES(1,?,?,?)').run(dateUtc,new Date(now).toISOString(),'unchanged');
      await publishCacheSet(DB,{cron_market_basis_v1:slow,v3_limit_targets_v1:{dateUtc},
        cointime_utxo_v3:{realizedPriceUtxoUsd:49900,realizedPriceDate:dateUtc,source:'bgeometrics_cointime_cdn',
          fetchedAtUtc:new Date(now).toISOString(),trueMarketMeanUtxoUsd:61000,trueMarketMeanUtxoDate:dateUtc}});
      const u=await measureCron('*/5 * * * *',{DB,ENVIRONMENT:'test'} as any,{waitUntil() {}} as any,handle15MinCron);
      expect(u.fetch_calls+u.d1_calls+u.cache_calls+u.binding_calls).toBeLessThanOrEqual(30);
      expect(u.fetch_calls).toBe(urls.length);
      expect(urls.join(' ')).not.toMatch(/interval=1[dw]|bar=1[DW]|coinmetrics|alternative.me|fred|granularity=86400|granularity=3600|er-api/i);
      const read=await readCacheSet(DB,['canonical_snapshot','terminal_state_v4']);
      const s=parseCanonical(read('canonical_snapshot')?.data);
      const term=read<any>('terminal_state_v4')?.data;
      expect(s?.levels.dca200d?.asOf).toBe(new Date(slow.timestamp).toISOString());
      const weekly = s!.levels.ma200w!;
      expect(weekly).toMatchObject({cached:true,scheduledReuse:true});
      expect(isStale(weekly,'ma200w',now)).toBe(false);
      expect(isStale(weekly,'ma200w',slow.timestamp+3600000)).toBe(true);
      const outage = buildCanonical({},null,Date.now(),s);
      expect(isStale(outage.levels.ma200w!,'ma200w',Date.now())).toBe(true);
      expect(s?.spot?.value).toBe(46404);
      expect(currentStrategy(s)?.effective.appliedMultiplier).toBe(term.quant.applied_multiplier);
      expect(currentStrategy(s)?.desk.kellyMultiplier).toBe(term.quant.raw_kelly_multiplier);
      expect(sql.prepare('SELECT entry_hash FROM forecast_ledger').all()).toEqual([{entry_hash:'unchanged'}]);
    } finally {vi.unstubAllGlobals();sql.close();}
  });
});

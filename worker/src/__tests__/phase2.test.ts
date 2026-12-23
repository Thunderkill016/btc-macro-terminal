import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { buildCanonical, isStale, referenceHealth } from '../../../src/domain/quant/canonicalSnapshot';
import { audit, auditLines } from '../../../src/domain/quant/phase2Audit';
import { canonicalFixture } from '../../../src/tests/canonicalFixture';
import { scheduledTask } from '../cron/pipelines';
import { publishCacheSet, readCacheSet } from '../core/edgeCache';
import { asOfVintage, recordVintages, observations } from '../services/macroVintages';
import { logDrift, logShadow, driftFlag, psiBand, scorePsi, shadowDecision } from '../services/shadowResearch';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
const now = Date.parse('2026-01-05T02:03:00Z'), day = 86400000;
function fixture() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('worker/migrations/0071_phase2.sql','utf8'));
  sql.exec('CREATE TABLE edge_json_cache(cache_key TEXT PRIMARY KEY,payload_json TEXT,updated_at INTEGER)');
  sql.exec('CREATE TABLE forecast_ledger(idx INTEGER PRIMARY KEY)');
  const db = {
    prepare(q:string) {
      if (/forecast_ledger/i.test(q) && !/^SELECT/.test(q)) throw Error('ledger write');
      const s = sql.prepare(q);
      const bind = (...args:any[]):any => ({bind,run:async()=>s.run(...args),first:async()=>s.get(...args)??null,
        all:async()=>({results:s.all(...args)})});
      return bind();
    },
    batch:(stmts:any[])=>Promise.all(stmts.map(s=>s.run())),
  } as unknown as D1Database;
  return {db,sql};
}

describe('Phase 2 independent research',()=>{
  it('retains revisions A/B/A, rejects rewrites and respects both cutoffs',async()=>{
    const {db,sql} = fixture();
    try {
      for(const [i,value] of [3,3,5,3].entries())
        await recordVintages(db,'alfred',{series_id:'TEST',date:'2025-11-01',realtime_start:'2026-01-01',value},now+i);
      expect(sql.prepare('SELECT * FROM macro_vintages').all()).toHaveLength(3);
      const read=(t:number,until=now)=>asOfVintage(db,'TEST','ALFRED','native-v1',until,t);
      expect(await read(now-1)).toBeNull();
      expect(await read(now,Date.parse('2025-10-31'))).toBeNull();
      expect(await read(now+2)).toMatchObject({value:5});
      expect(await read(now+3)).toMatchObject({value:3});
      for(const statement of ['UPDATE macro_vintages SET value=4','DELETE FROM macro_vintages',
        'INSERT OR REPLACE INTO macro_vintages SELECT * FROM macro_vintages'])
        expect(()=>sql.exec(statement)).toThrow();
    } finally {sql.close();}
  });

  it('accepts observed zeroes and ignores undated, default, estimated and simulated inputs',()=>{
    const date='2026-01-01';
    const macro={source:'fred_live_api',usM2Date:date,usM2Billions:44,m2Source:'fred_live_csv'};
    expect(observations('macro',macro,now)).toEqual([]);
    expect(observations('macro',{...macro,m2History24M:[{date,value:44}]},now)[0].source).toBe('fred_live_csv');
    const flow={latestDateIso:date,source:'farside_etf_live',dayNetInflowMillionsUSD:0};
    expect(observations('etf',flow,now)[0].value).toBe(0);
    expect(observations('etf',{...flow,latestDateIso:'2027-01-01'},now)).toEqual([]);
    expect(observations('etf',{...flow,source:'bgeometrics_btc_live'},now)).toEqual([]);
    const m={key:'nupl',value:0,observed_at:date,source:'CM',freshness_status:'delayed',is_simulated:false};
    expect(observations('onchain',{mode:'live',metrics:[m,{...m,is_simulated:true}]},now)).toHaveLength(1);
  });

  it('separates 4+3, preserves a single investor primary, projects only the research fields',async()=>{
    const {db,sql}=fixture();
    try {
      const research={at:'2026-01-01',mvrv:1,nupl:0,activity:100};
      const key='onchain_hybrid_live_v8';
      await publishCacheSet(db,{[key]:{research,metrics:[],history:[1]}});
      const read=await readCacheSet(db,[key],'flash');
      expect(read(key)?.data).toMatchObject({research});
      expect(read(key)?.data).not.toHaveProperty('history');
      const cm={source:'CM',at:research.at};
      const s=buildCanonical({lenses:{mvrv:{...cm,value:1},nupl:{...cm,value:0},
        cycle:{...cm,value:70},activity:{...cm,at:'2027-01-01',value:5}}},null,now);
      const {leading,standalone}=s.lenses!;
      expect(Object.keys(leading)).toHaveLength(4);
      expect(Object.keys(standalone)).toHaveLength(3);
      expect(leading.investorBehaviour.primary.series).toBe('MVRV');
      expect(leading.investorBehaviour.referenceOnly.observation?.value).toBe(0);
      expect(leading.onChainActivity.observation).toBeNull();
      expect(s.gate).toBeNull();
    } finally {sql.close();}
  });

  it('labels display and registry identically at boundaries, future and cache',()=>{
    for(const [key,limit] of [['tmm',3*day],['sth',day]] as const){
      for(const [age,cached,stale] of [[limit,false,false],[limit+1,false,true],[-1,false,true],[1,true,true]] as const){
        const ref={value:1,source:'fixture',asOf:new Date(now-age).toISOString(),unit:'USD' as const,estimated:false,cached};
        expect(isStale(ref,key,now)).toBe(stale);
        expect(referenceHealth(key,ref,now)).toMatchObject({stale,max_age_ms:limit});
      }
      expect(referenceHealth(key,null,now).stale).toBe(true);
    }
  });

  it('holds changes inside ±5 for two elapsed days and resets on gaps or reversals',()=>{
    const run=(score:number,d:number,prior:any=null)=> {
      const day='2026-01-0'+d;
      return {day,...shadowDecision({score,fullKellyPct:d*10},prior,day)};
    };
    const a=run(40,1), b=run(41,2,a), c=run(42,3,b);
    expect(a.multiplier).toBe(.59);
    expect(c.multiplier).toBe(a.multiplier);
    expect(run(42,4,c).reason).toBe('two_days');
    expect(run(39,4,c).reason).toBe('held');
    expect(run(35,4,c).reason).toBe('five_points');
    expect(run(45,4,c).reason).toBe('five_points');
    expect(run(41,5,c).reason).toBe('initial');
    expect(shadowDecision(null,a,'2026-01-02')).toMatchObject({multiplier:1,anchor:null});
  });

  it('logs once daily, never feeds back, and cannot write to ledger during weekly verification',async()=>{
    const {db,sql}=fixture();
    try {
      const s=canonicalFixture(.8,now);
      s.strategy!.regimeFallback=false;
      const ref={...s.spot!,source:'fixture'};
      s.levels.realized=ref; s.levels.ma200w=ref;
      await publishCacheSet(db,{canonical_snapshot:s,cron_market_flash_v1:{
        live:{timestamp:now,price:s.spot!.value},quant:{conf:{scoreExact:45},institutional:{fullKellyPct:20,kellyMultiplier:1.47}}}});
      await logShadow(db,now);
      await logShadow(db,now+1);
      await logShadow(db,now+day);
      expect(sql.prepare('SELECT multiplier,live_multiplier FROM shadow_runs ORDER BY day').all())
        .toEqual([{multiplier:.78,live_multiplier:.8},{multiplier:1,live_multiplier:null}]);
      const read=await readCacheSet(db,['canonical_snapshot']);
      expect(read('canonical_snapshot')?.data).toMatchObject({gate:{multiplier:.8}});
      await logDrift(db,now+day*7);
      expect(sql.prepare('SELECT * FROM drift_metrics').get()).toMatchObject({recent_n:1,psi:null,brier_n:0,concept_drift:null});
      expect(scheduledTask('maintenance',now)).toBe('shadow');
      expect(scheduledTask('maintenance',now+3600000)).toBe('drift');
      expect(scheduledTask('maintenance',now+day+3600000)).toBeNull();
    } finally {sql.close();}
  });

  it('requires both high PSI and worse paired live Brier for the drift warning',()=>{
    const a=Array(28).fill(10),b=Array(28).fill(85);
    expect(scorePsi(a,a)).toBe(0);
    expect(scorePsi(a.slice(1),b)).toBeNull();
    expect([.099,.1,.2,.201].map(psiBand)).toEqual(['stable','watch','watch','large']);
    const paired={origins:Array(5).fill('fixture'),modelBrier:.2,baselineBrier:.1};
    expect(driftFlag(scorePsi(a,b),paired,5)).toBe(true);
    expect(driftFlag(scorePsi(a,b),paired,6)).toBeNull();
    expect(driftFlag(null,paired,5)).toBeNull();
    expect(driftFlag(.3,{...paired,modelBrier:.09},5)).toBe(false);
    expect(driftFlag(.1,paired,5)).toBe(false);
  });

  it('discloses the static sample and separates historical coverage from live',()=>{
    const body=auditLines().join(' ');
    if(!audit.trials) expect(body).toContain('DSR · Chưa đủ mẫu · n=0');
    expect(body).toContain('PBO');
    expect(body).toContain('chưa kiểm chứng Shadow');
    if(audit.conformal.n) expect(body).toContain(audit.conformal.hits+'/'+audit.conformal.n);
  });
});

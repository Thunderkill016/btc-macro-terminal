// Frozen historical walk-forward. No network, no price proxy, no live signal.
import { readFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { loadCycleCache } from './cycle-cache.mjs';
import { sourcePlan } from './derivatives-plan.mjs';

const {api,dir,panel,json,input}=await loadCycleCache();
const {addWindow,emptyHistory,regimeAt,attachDerivatives,runRegime,compareRuns,parseDaily,iso}=api;
const digest=data=>createHash('sha256').update(data).digest('hex');
const summary=await json('liq-summary');
const past=await json('liq-history-predictions'),bridge=await json('liq-bridge-predictions');
assert.equal(input['liq-history-predictions.json'],summary.before);
assert.equal(input['liq-bridge-predictions.json'],summary.second);
assert.equal(bridge.before,summary.before);
const price=panel.price;
for(const key of ['liq-bridge-price','liq-outcomes']){
  const next=parseDaily('price',(await json(key)).body);
  for (const [day,p] of next){
    if(price.has(day)) assert.equal(price.get(day),p);
    price.set(day,p);
  }
}
for(const key of ['early-price','price','liq-bridge-price','liq-outcomes'])
  assert.equal(input[key+'.json'],summary.input[key+'.json']);
const s=emptyHistory(),plan=sourcePlan();
const received=[];
for(const win of plan){
  const raw=await readFile(resolve(dir,win.file));
  input[win.file]=digest(raw);
  const snapshot=JSON.parse(raw);
  addWindow(s,win,snapshot);
  received.push(snapshot.received);
}
const DAY=86400000, start=Date.parse('2013-01-01'), end=Date.parse(summary.originsEnd);
const markets=[];
for(let t=start+199*DAY;t<=end;t+=DAY){
  const m=regimeAt(price,t);
  if(!m) throw Error('Incomplete price panel '+iso(t));
  markets.push(m);
}
const runs=[2,1,8].map(lag=>({lag,rows:attachDerivatives(markets,s,lag)}));
const paired=[],covered=runs[0].rows.filter(x=>x.signals);
const sources={lastOrigin:summary.originsEnd,lastOutcome:summary.outcomeEnd,
  windows:plan.length,firstRead:received.sort()[0],lastRead:received.at(-1),
  fundingHours:s.funding.size,dvolDays:s.dvol.size,oiDays:s.oi.size,contracts:s.contracts.size,
  futuresCloses:s.futures.size,noTrade:[...s.zeroVolume].map(t=>iso(t-DAY)),
  firstDvol:iso(Math.min(...s.dvol.keys())),firstJoint:covered[0].day,nJoint:covered.length};
console.log('Coverage',JSON.stringify(sources));
const results=[30,90,180].map(h=>{
  const refs=[...past.main.find(r=>r.h===h).predictions,...bridge.bridge.find(r=>r.h===h).predictions];
  const limited=refs.filter(o=>o.due<=summary.outcomeEnd);
  const baseline=summary.results.find(r=>r.h===h).all;
  assert.equal(limited.length,baseline.n);
  for(const key of ['c','d']){
    const brier=limited.reduce((a,o)=>a+(o[key]-Number(price.get(o.due)>price.get(o.day)))**2,0)/limited.length;
    assert.equal(Number(brier.toFixed(6)),baseline[key]);
  }
  const folds=runs.map(r=>({lag:r.lag,rows:runRegime(r.rows,price,refs,h,summary.outcomeEnd)}));
  paired.push({h,rows:folds[0].rows});
  return compareRuns(folds,h);
});
const states=['up','mixed','down'].flatMap(trend=>['higher','lowerOrEqual'].map(v=>trend+'-'+v));
const matrix=states.map(state=>{
  const ix=markets.map((_,i)=>i).filter(i=>i+30<markets.length && markets[i].state===state);
  return {state,n:ix.length,next30:states.map(k=>ix.filter(i=>markets[i+30].state===k).length)};
});
const protocol=digest(await readFile(new URL('../docs/regime-protocol.md',import.meta.url)));
const report={protocol,sources,input,states,matrix,asOf:covered.at(-1),results};
console.table(results.map(x=>({h:x.h,n:x.n,first:x.first,last:x.last,disjoint:x.disjoint,
  C:x.scores.c.brier,D:x.scores.d.brier,U:x.scores.u.brier,R:x.scores.regime.brier,S:x.scores.sameEra.brier,
  E:x.e,half:x.scores.half.brier,bss50:x.bss50})));
for(const [key,value] of Object.entries({'regime-summary':report,'regime-forecasts':paired})){
  const path=resolve(dir,key+'.json'),data=JSON.stringify(value)+'\n';
  if(process.argv.includes('--save')) await writeFile(path,data,{flag:'wx'});
  else assert.equal(digest(data),digest(await readFile(path)),'Mismatch '+key);
}
console.log('Checked paired C/D forecasts and all regime results');

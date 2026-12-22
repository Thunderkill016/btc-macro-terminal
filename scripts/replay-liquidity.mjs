// Staged, local walk-forward. Fixed protocol in docs/liquidity-protocol.md.
// The two forecast files must match a fresh replay before scoring later prices.
import assert from 'node:assert/strict';
import { readFile,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { loadCycleCache } from './cycle-cache.mjs';

const stage=process.argv[3],save=process.argv.includes('--save');
if(!['history','bridge','outcomes'].includes(stage)) throw Error('Use history, bridge or outcomes');
const {api,panel,input,dir,json}=await loadCycleCache();
const {units,parseBitview,realizedCap,stableSupply,etfTotals,featureRows,predictD,settle,scoreD,
  parseDaily,reconstruct,replaceMiner,LAST}=api;
const BRIDGE='2026-11-20',FINAL='2026-12-20', horizons=[30,90,180];
const digest=x=>createHash('sha256').update(x).digest('hex');
const protocol=digest(await readFile(new URL('../docs/liquidity-protocol.md',import.meta.url)));
const archive=async name=>JSON.parse(await readFile(resolve(dir,name+'.json'),'utf8'));
async function check(name,value,write=false){
  const data=JSON.stringify(value)+'\n';
  if(write) await writeFile(resolve(dir,name+'.json'),data,{flag:'wx'});
  else if(digest(data)!==digest(await readFile(resolve(dir,name+'.json')))) throw Error('Replay changed '+name);
  return digest(data);
}
const files={};
for(const k of Object.keys(units)) files[k]=await json('bitview-'+k);
await json('blockchain-miners-revenue');
const frozen=await archive('miner-summary');
assert.deepEqual(input,frozen.input,'Original inputs changed');
const history=parseBitview(files,'2017-01-01','2026-11-08');
const old=await archive('miner-forecasts');
const stable=stableSupply(await json('liq-stable'));
const etf=etfTotals(await json('liq-etf'));
const dates=await json('liq-date');
assert.equal(dates.height,files.date.height);
const capital=realizedCap(dates,await json('liq-realized_cap'),'2017-01-01','2026-11-08');
const feeds={stable,etf,capital,price:panel.price};
const origins=last=>reconstruct(panel,2,last).records.map(row=>{
  const fresh=replaceMiner(row,history);
  if(!fresh) throw Error('Missing C inputs '+row.day);
  return fresh;
});
const make=(rows,lag,periods)=> {
  const features=featureRows(rows,feeds,lag);
  return periods.map(h=>({h,predictions:predictD(features,panel.price,h)}));
};
const original=origins(LAST);
const main=make(original,2,horizons);
for(const {h,predictions} of main){
  const baseline=old.find(x=>x.h===h).primary;
  const matched=settle(predictions,panel.price,h,LAST);
  assert.equal(matched.length,baseline.length,'Inconsistent historical sample');
  matched.forEach((o,i)=>{
    const prior=baseline[i];
    if(prior.day!==o.day || prior.lastLabel!==o.lastLabel || prior.p.newC!==o.c || o.y!==prior.y)
      throw Error('C parity failure '+h+' '+o.day);
  });
  console.log('C matches',h,matched.length,'not yet scored',predictions.length-matched.length);
}
const before=await check('liq-history-predictions',{protocol,input,main},stage==='history'&&save);
console.log('History forecasts',before);
if(stage==='history') process.exit(0);

// Join only after checking overlap. Old rows are immutable even when the
// other provider reports the same metric using a different vintage.
function append(target,extra,cutoff,tag){
  let checked=0;
  for(const [day,v] of extra) {
    if(day<=cutoff) {
      if(!target.has(day) || JSON.stringify(target.get(day))!==JSON.stringify(v))
        throw Error(tag+' changed on '+day);
      checked++;
    } else target.set(day,v);
  }
  if(!checked) throw Error('No overlap for '+tag);
}
const bridgePrice=await json('liq-bridge-price'), miners=await json('liq-bridge-miners');
append(panel.price,parseDaily('price',bridgePrice.body),LAST,'price');
append(panel.issuance,parseDaily('miners',miners.body,'IssTotUSD'),LAST,'issuance');
append(panel.hash,parseDaily('miners',miners.body,'HashRate'),LAST,'hash');
const next={};
for(const k of Object.keys(units)) next[k]=await json('liq-bridge-'+k);
for(const k of Object.keys(units)) assert.equal(next[k].body.version,files[k].body.version,'Changed '+k);
const extension=parseBitview(next,'2026-09-01','2026-11-21');
append(history,extension,LAST,'Bitview');
const bridgeCapital=await json('liq-bridge-realized_cap');
assert.equal(bridgeCapital.body.version,(await json('liq-realized_cap')).body.version);
append(capital,realizedCap(next.date,bridgeCapital,'2026-09-01','2026-11-21'),LAST,'capital');
const all=origins(BRIDGE);
assert.equal(all.at(-1).day,BRIDGE);
assert.equal(all.length-original.length,13);
const extended=make(all,2,horizons);
for(const [i,{predictions}] of extended.entries()){
  assert.equal(digest(JSON.stringify(predictions.filter(o=>o.day<=LAST))),digest(JSON.stringify(main[i].predictions)));
}
const bridge=extended.map(({h,predictions})=>({h,predictions:predictions.filter(o=>o.day>LAST)}));
const bridgeScores=all.filter(x=>x.day>LAST).map(({day,score})=>({day,score}));
const second=await check('liq-bridge-predictions',{before,input,bridge,bridgeScores},stage==='bridge'&&save);
console.log('Bridge forecasts',second);
if(stage==='bridge') process.exit(0);

const outcomes=await json('liq-outcomes');
append(panel.price,parseDaily('price',outcomes.body),BRIDGE,'final close');
if(!panel.price.has(FINAL)) throw Error('Missing holdout cutoff');
const experiments=[1,8].map(lag=>({lag,run:make(all,lag,horizons)}));
// Sensitivity check after discovering an early coverage jump in the
// stablecoin series. Reuse the restart date from the previous miner study.
const restart=make(all.filter(row=>row.day>='2021-01-08'),2,horizons);
const results=extended.map(({h,predictions},i)=>{
  const scored=settle(predictions,panel.price,h,FINAL);
  const past=scored.filter(o=>o.due<=LAST),tail=scored.filter(o=>o.due>LAST);
  const fullNew=tail.filter(o=>o.day>LAST);
  assert.equal(tail.length,43);
  assert.equal(fullNew.length,h===30?13:0);
  const other=experiments.map(({lag,run})=>({lag,data:settle(run[i].predictions,panel.price,h,FINAL)}));
  const sensitivity=[{lag:2,data:scored},...other];
  const dates=sensitivity.map(e=>new Set(e.data.map(o=>o.day)));
  const common=o=>dates.every(set=>set.has(o.day));
  return {h,history:scoreD(past,h,true),newTargets:scoreD(tail,h),newOrigins:scoreD(fullNew,h),
    restart:scoreD(settle(restart[i].predictions,panel.price,h,LAST),h),
    all:scoreD(scored,h,true),years:[...new Set(scored.map(o=>o.day.slice(0,4)))].map(year=>({
      year,...scoreD(scored.filter(o=>o.day.startsWith(year)),h)})),
    sensitivity:sensitivity.map(({lag,data})=>({lag,history:scoreD(data.filter(o=>common(o)&&o.due<=LAST),h),
      newTargets:scoreD(data.filter(o=>common(o)&&o.due>LAST),h)}))};
});
const report={protocol,before,second,input,originalHeight:files.date.height,bridgeHeight:next.date.height,
  first:original[0].day,historyEnd:LAST,originsEnd:BRIDGE,outcomeEnd:FINAL,results};
await check('liq-summary',report,save);
console.table(results.flatMap(r=>['history','newTargets','newOrigins','all'].flatMap(window=>{
  const s=r[window];
  return s?[{h:s.h,window,n:s.n,disjoint:s.disjoint,up:s.up,c:s.c,d:s.d,shrunk:s.shrunk,bss50:s.bss50}]:[];
})));

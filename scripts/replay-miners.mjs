// Recompute paired models, never update the first experiment or the application.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { loadCycleCache } from './cycle-cache.mjs';

const {api,panel,input,dir,json}=await loadCycleCache();
const {units,parseBitview,parseRevenue,reconstruct,matchedInputs,pairedWalk,summarize,LAST}=api;
const saved=async name=>JSON.parse(await readFile(resolve(dir,name+'.json'),'utf8'));
const frozen=await saved('extended-summary'), ordinal=await saved('ordinal-summary');
assert.deepEqual(input,frozen.input,'Changed cycle inputs');
const files={};
for(const key of Object.keys(units)) files[key]=await json('bitview-'+key);
const history=parseBitview(files,'2017-01-01','2026-11-08');
const blockchain=await json('blockchain-miners-revenue');
const revenue=parseRevenue(blockchain.body);
const lags=[2,1,8];
const runs=lags.map(lag=>{
  const {records}=reconstruct(panel,lag);
  return matchedInputs(records,history,revenue,panel.profit);
});
const provenance=Object.fromEntries(Object.entries(files).map(([key,v])=>[key,{
  height:v.height, unit:v.body.type, version:v.body.version, received:v.received, url:v.url,
}]));
const first=runs[0];
console.log('Bitview block',files.date.height,JSON.stringify(first.stats));
const predictions=[];
const results=[30,90,180,365].map((h,i)=>{
  const folds=runs.map(run=>pairedWalk(run,panel.price,h,LAST));
  const primary=folds[0];
  const main=summarize(primary,h,true);
  if (!first.stats.skipped) {
    assert.equal(main.n,ordinal.ordinal[i].n);
    assert.equal(main.scores.oldB.brier,ordinal.ordinal[i].brier);
    assert.equal(main.scores.oldA.brier,frozen.horizons[i].scores.candidate.brier);
    assert.equal(main.scores.ma200.brier,frozen.horizons[i].scores.trend.brier);
  }
  const dates=folds.map(f=>new Set(f.map(o=>o.day)));
  const sensitivity=folds.map((f,j)=>({lag:lags[j],...summarize(f.filter(o=>dates.every(s=>s.has(o.day))),h)}));
  const years=[...new Set(primary.map(o=>o.day.slice(0,4)))].map(year=>({
    year,...summarize(primary.filter(o=>o.day.startsWith(year)),h),
  }));
  const since2021={...first,before:first.before.filter(o=>o.day>='2021-01-08'),
    after:first.after.filter(o=>o.day>='2021-01-08')};
  const reset=summarize(pairedWalk(since2021,panel.price,h,LAST),h);
  predictions.push({h,primary});
  return {...main,years,sensitivity,reset};
});
const report={source:'Bitview (bitview.space), CC BY 4.0, modified for BTC QUANT, historical research only',
  provenance,blockchain:{url:blockchain.url,received:blockchain.received},input,
  coverage:runs.map(({stats},i)=>({lag:lags[i],...stats})),results};
console.table(results.map(({h,n,disjoint,scores:s,comparisons:c})=>({
  h,n,disjoint,oldB:s.oldB.brier,newB:s.newB.brier,oldC:s.oldC.brier,newC:s.newC.brier,
  BSS50:s.newC.bss50,delta50:c.versusHalf.delta,ci:c.versusHalf.ci95?.join(' to ')??'—',
})));
const artifacts={'miner-summary':report,'miner-forecasts':predictions};
for (const [name,value] of Object.entries(artifacts)) {
  if(process.argv.includes('--write')) await writeFile(resolve(dir,name+'.json'),JSON.stringify(value)+'\n',{flag:'wx'});
  else if(JSON.stringify(value)!==JSON.stringify(await saved(name))) throw Error('Mismatch in '+name);
}
const variants=api.minerVariants(first,history);
const attribution=results.map(({h,n,scores})=>{
  const models=api.attribute(variants,panel.price,h,LAST);
  if(first.after.length===variants.full.length) {
    assert.equal(models.full.n,n);
    assert.equal(models.full.brier,scores.newC.brier);
  }
  return {h,models};
});
console.table(attribution.map(({h,models})=>({h,...Object.fromEntries(
  Object.entries(models).map(([k,v])=>[k,v.brier]))})));
if(process.argv.includes('--write') || process.argv.includes('--add-attribution')) {
  await writeFile(resolve(dir,'miner-attribution.json'),JSON.stringify(attribution)+'\n',{flag:'wx'});
} else assert.deepEqual(await saved('miner-attribution'),attribution);
console.log('Matched original inputs and prior models. Miner comparison',process.argv.includes('--write')?'saved':'verified');

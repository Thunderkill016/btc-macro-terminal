// Verify or create the initial frozen cycle experiment.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { loadCycleCache } from './cycle-cache.mjs';

const {api,panel,input,dir,releases}=await loadCycleCache();
const { reconstruct, walkForward, evaluate, evaluateOrdinal, bandOutcomes, FIRST, LAST }=api;
const lags = [2,1,8];
const runs = lags.map(lag=>({ lag, ...reconstruct(panel, lag) }));
const primary = runs[0].records;
const coverage = runs.map(({ lag, records, missing })=>({ lag, n:records.length, missing,
  profitCoverage: records.filter(row=>row.profitCoverage).length }));
const short = primary.filter(row=>row.day>='2021-10-31');
const ordinal = [];
const periods = [30,90,180,365];
const horizons = periods.map(h => {
  const folds = runs.map(({records})=>walkForward(records,panel.price,h,LAST));
  const dates = folds.map(rows=>new Set(rows.map(o=>o.day)));
  const common = folds.map(rows=>rows.filter(o=>dates.every(s=>s.has(o.day))));
  ordinal.push({ ...evaluateOrdinal(folds[0],h),
    sensitivity: common.map((f,i)=>({ lag:lags[i], ...evaluateOrdinal(f,h,false) })) });
  const sensitivity = common.map((f,i)=>({ lag:lags[i], ...evaluate(f,h,false) }));
  const shorter = evaluate(walkForward(short,panel.price,h,LAST),h,false);
  return { ...evaluate(folds[0],h), shorter, bands:bandOutcomes(primary,panel.price,h,LAST), sensitivity };
});
const summary = { dataset:'Coin Metrics PriceUSD, IssTotUSD, HashRate; BGeometrics; Alternative.me; Federal Reserve H.6',
  first:FIRST, last:LAST, releases:releases.length, coverage, horizons, input };
console.log('H.6 releases:', releases.length, 'coverage:', JSON.stringify(coverage));
console.table(horizons.map(({h,n,disjoint,scores:s,deltaBrier,interval95})=>({
  h,n,disjoint, base:s.base.brier, MA200:s.trend.brier, band:s.score.brier, candidate:s.candidate.brier,
  delta:deltaBrier, bss:s.candidate.skill, ci95:interval95?.join(' / ') ?? '—',
})));
console.table(horizons.map(({h,bands,scores:s})=>({
  h,deep:bands[3].wins+'/'+bands[3].n, disjoint:bands[3].disjoint, median:bands[3].median,
  maxDD:bands[3].worstDrawdown, all:bands[4].wins+'/'+bands[4].n, noMiner:s.noMiner.brier, noScore:s.noScore.brier,
})));
// Live cost-basis overrides in worker/src/services/marketSnapshot.ts require
// more than USD 10,000. Restart both training and testing after the final
// affected date. Do not replace historical cost bases with a fallback.
const rejected = primary.filter(row=>row.realized<=10000 || row.trueMean<=10000);
const postFloor = primary.filter(row=>row.day>(rejected.at(-1)?.day ?? ''));
console.log('Cost-basis diagnostic', rejected.length, 'excluded by value, restart', postFloor[0]?.day);
console.table(periods.map(h=>{
  const f = walkForward(postFloor,panel.price,h,LAST);
  const { first,n,disjoint,scores }=evaluate(f,h,false);
  const { rawAuc,brier }=evaluateOrdinal(f,h,false);
  return {h,first,n,disjoint,rawAuc,base:scores.base.brier,MA200:scores.trend.brier,
    pooled:scores.candidate.brier,ordinal:brier,coinFlip:scores.coinFlip.brier};
}));
const write = (name,data)=>writeFile(resolve(dir,name),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const report = { source: createHash('sha256').update(JSON.stringify(summary)).digest('hex'), ordinal };
console.table(ordinal.map(({h,n,rawAuc,brier,accuracy,comparisons:c})=>({
  h,n,rawAuc,brier,accuracy,vsMA200:c.trend.delta,vsHalf:c.coinFlip.delta,
  ci95:c.coinFlip.interval95?.join(' / ') ?? '—',
})));
if (process.argv.includes('--write')) {
  await write('extended-summary.json',summary);
  await write('extended-m2.json', releases);
  await write('extended-replay.json', primary);
  await write('ordinal-summary.json',report);
} else {
  const saved = JSON.parse(await readFile(resolve(dir,'extended-summary.json'),'utf8'));
  const derived = async file => JSON.parse(await readFile(resolve(dir, file), 'utf8'));
  const sameReplay = JSON.stringify(await derived('extended-replay.json')) === JSON.stringify(primary);
  const sameReleases = JSON.stringify(await derived('extended-m2.json')) === JSON.stringify(releases);
  if (!sameReplay || !sameReleases || JSON.stringify(saved)!==JSON.stringify(summary)) throw Error('Input vintages or results changed');
  console.log('Matched source digests and first experiment');
  if (process.argv.includes('--add-ordinal')) await write('ordinal-summary.json',report);
  else if (JSON.stringify(await derived('ordinal-summary.json'))!==JSON.stringify(report)) throw Error('Ordinal results changed');
  console.log('Checked ordinal comparison');
}

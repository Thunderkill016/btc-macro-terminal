import { DAY, valuationBand } from '../src/features/overview/cycleSignals';
import { walkForward, pairedInterval, nonOverlapping, type Forecast, type Row } from './cycleComparison';
import { iso, type Daily } from './cycleSources';
import { checkExhaustion, type MiningHistory } from './minerSources';

export type Replayed = Row & { contributions:number[]; puell:number; hashRatio:number };
const clamp=(v:number)=>Math.min(100,Math.max(0,v));
const r=(x:number)=>Number(x.toFixed(6));
const mean=(xs:number[])=>xs.reduce((s,v)=>s+v,0)/xs.length;
const median=(xs:number[])=>{
  const sorted=[...xs].sort((a,b)=>a-b);
  return sorted.length ? r((sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2) : null;
};

export function replaceMiner(row:Replayed, history:MiningHistory) {
  if (!(row.sourceDay<row.day)) throw Error('Mining observation must precede forecast');
  const now=history.get(row.sourceDay);
  const previous=history.get(iso(Date.parse(row.sourceDay)-DAY));
  if (!now || !previous) return null;
  const discrepancy=checkExhaustion(history,row.sourceDay);
  if (discrepancy===null) return null;
  if (discrepancy>1e-6) throw Error('Seller exhaustion unit mismatch at '+row.sourceDay);
  const above=now.hashrate_sma_1m>now.hashrate_sma_2m;
  const cross=above && previous.hashrate_sma_1m<=previous.hashrate_sma_2m;
  // Preserve the existing score thresholds and weights. Bitview reports
  // 30-day rather than annualized volatility, so convert the time scale.
  const annual=now.seller_exhaustion*Math.sqrt(365/30);
  const puellPoints=clamp(100*(1.20-now.puell_multiple)/.70);
  const supplyPoints=clamp(100*(.50-annual)/.35);
  const mining=.4*puellPoints+.35*supplyPoints+(cross?25:0);
  const contributions=row.contributions.slice();
  if (contributions.length!==6 || contributions.some(x=>!Number.isFinite(x))) throw Error('Incomplete score');
  contributions[3]=.15*mining;
  const exact=Number(clamp(contributions.reduce((s,v)=>s+v,0)).toFixed(1));
  const score=Math.round(exact), band=valuationBand(score);
  if (!band) throw Error('Invalid replacement score');
  return { ...row, contributions, exact, score, band, cross, annual, discrepancy, puellPoints, supplyPoints,
    puell:now.puell_multiple, hashRatio:now.hashrate_sma_1m/now.hashrate_sma_2m,
    miner:(now.puell_multiple<1?'low':'normal')+(now.hashrate_sma_1m>=now.hashrate_sma_2m?'-firm':'-weak') } as const;
}

export function matchedInputs(rows:Replayed[], history:MiningHistory, revenue:Daily, profits:Daily) {
  const before:Replayed[]=[], after:NonNullable<ReturnType<typeof replaceMiner>>[]=[];
  const revenueGaps:number[]=[], supplyGaps:number[]=[], puellGaps:number[]=[];
  let agreed=0;
  for (const row of rows) {
    const updated=replaceMiner(row,history);
    if (!updated) continue;
    before.push(row);
    after.push(updated);
    const x=history.get(row.sourceDay)!;
    const total=revenue.get(row.sourceDay), percent=profits.get(row.sourceDay);
    if(total && total>0) revenueGaps.push(Math.abs(x.coinbase_usd/total-1));
    if(percent!=null) supplyGaps.push(Math.abs(x.supply_in_profit_share-percent));
    puellGaps.push(Math.abs(x.puell_multiple/row.puell-1));
    if ((row.hashRatio>1)===(updated.hashRatio>1)) agreed++;
  }
  if (!before.length) throw Error('No matched miner inputs');
  const stats={ n:before.length, skipped:rows.length-before.length, first:before[0].day, last:before[before.length-1].day,
    crosses:after.filter(x=>x.cross).length, changes:after.filter((x,i)=>x.score!==before[i].score).length,
    bandChanges:after.filter((x,i)=>x.band!==before[i].band).length,
    maxExhaustionResidual:Math.max(...after.map(x=>x.discrepancy)),
    puellMedianRelativeGap:median(puellGaps), agreesHash:agreed,
    revenueDates:revenueGaps.length,revenueMedianRelativeGap:median(revenueGaps),
    profitDates:supplyGaps.length,profitMedianPoints:median(supplyGaps) };
  return {before,after,stats};
}

export function matchForecasts(before:Forecast[],after:Forecast[]) {
  if(!before.length || before.length!==after.length || before.some((o,i)=>
    o.day!==after[i].day || o.y!==after[i].y || o.lastLabel!==after[i].lastLabel ||
    o.lastLabel>=o.day || o.probabilities.base!==after[i].probabilities.base)) throw Error('Different forecast samples');
  return before.map((o,i)=>({day:o.day,y:o.y,lastLabel:o.lastLabel,p:{
    half:.5, base:o.probabilities.base, ma200:o.probabilities.trend,
    oldA:o.probabilities.candidate, newA:after[i].probabilities.candidate,
    oldB:o.ordinal,newB:after[i].ordinal,oldC:o.centered,newC:after[i].centered,
  }}));
}

type Pair = ReturnType<typeof matchForecasts>[number];
type Model = keyof Pair['p'];
export function summarize(rows:Pair[], h:number, bootstrap=false) {
  if(!rows.length) throw Error('Empty comparison');
  const losses=(k:Model)=>rows.map(o=>(o.p[k]-o.y)**2);
  const measure=(k:Model)=>{
    const brier=mean(losses(k));
    if (!Number.isFinite(brier) || rows.some(o=>o.p[k]<0 || o.p[k]>1)) throw Error('Invalid probability');
    const decided=rows.filter(o=>o.p[k]!==.5);
    return {brier:r(brier),bss50:r(1-brier/.25),ties:rows.length-decided.length,
      accuracy:k==='half'?null:r(mean(rows.map(o=>Number((o.p[k]>=.5)===Boolean(o.y))))),
      accuracyExcludingTies:decided.length?r(mean(decided.map(o=>Number((o.p[k]>.5)===Boolean(o.y))))):null};
  };
  const diff=(a:Model,b:Model)=>{
    const other=losses(b), delta=losses(a).map((v,i)=>v-other[i]);
    return {delta:r(mean(delta)),ci95:bootstrap?pairedInterval(rows,delta,h):null};
  };
  const dates=rows.map(x=>x.day);
  return {h,first:dates[0],last:dates[dates.length-1],n:dates.length,
    disjoint:nonOverlapping(dates,h),up:rows.filter(o=>o.y).length,
    scores:Object.fromEntries((Object.keys(rows[0].p) as Model[]).map(k=>[k,measure(k)])),
    comparisons:{sourceB:diff('newB','oldB'),sourceC:diff('newC','oldC'),
      model:diff('newC','newB'),overall:diff('newC','oldB'),versusHalf:diff('newC','half')} };
}

export function pairedWalk(input:ReturnType<typeof matchedInputs>,prices:Daily,h:number,cutoff:string) {
  return matchForecasts(walkForward(input.before,prices,h,cutoff),walkForward(input.after,prices,h,cutoff));
}

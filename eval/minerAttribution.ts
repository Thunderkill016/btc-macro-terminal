import { DAY, valuationBand } from '../src/features/overview/cycleSignals';
import { iso, type Daily } from './cycleSources';
import { walkForward, type Row } from './cycleComparison';
import { matchForecasts, matchedInputs, summarize } from './minerComparison';
import type { MiningHistory } from './minerSources';

// Secondary experiment, after the main comparison. Hashprice is revenue per
// PH/s per day, not profit. Use the previous 365 days, excluding the current
// one. High relative stress means low revenue. Never fill a missing day.
export function revenueStress(day:string, history:MiningHistory) {
  const current=history.get(day)?.hash_price;
  if(current==null) return null;
  let higher=0;
  const t=Date.parse(day);
  for(let i=1;i<=365;i++){
    const value=history.get(iso(t-i*DAY))?.hash_price;
    if(value==null) return null;
    higher+=value===current ? .5 : Number(value>current);
  }
  return 100*higher/365;
}

type Input=ReturnType<typeof matchedInputs>;
function alternative(row:Input['after'][number],value:number):Row {
  const score=Math.round(Number(Math.min(100,Math.max(0,value)).toFixed(1)));
  const band=valuationBand(score);
  if(!band) throw Error('Invalid sensitivity score');
  return {...row,score,band};
}

export function minerVariants(input:Input, history:MiningHistory) {
  const variants:Record<string,Row[]>={full:[],noMining:[],noPuell:[],noSupply:[],noCross:[],hashPrice:[]};
  for(const row of input.after) {
    const stress=revenueStress(row.sourceDay,history);
    if(stress===null) continue;
    const total=row.contributions.reduce((s,x)=>s+x,0);
    const omit=(v:number,weight:number)=>alternative(row,(total-weight*v)/(1-weight));
    variants.full.push(row);
    // Drop one term and renormalize all remaining weights to sum to 1.
    variants.noMining.push(alternative(row,(total-row.contributions[3])/.85));
    variants.noPuell.push(omit(row.puellPoints,.15*.4));
    variants.noSupply.push(omit(row.supplyPoints,.15*.35));
    variants.noCross.push(omit(row.cross?100:0,.15*.25));
    variants.hashPrice.push(alternative(row,total+.15*.35*(stress-row.supplyPoints)));
  }
  return variants;
}

export function attribute(variants:ReturnType<typeof minerVariants>,prices:Daily,h:number,last:string) {
  const ref=walkForward(variants.full,prices,h,last);
  return Object.fromEntries(Object.entries(variants).map(([key,rows])=>{
    const f=key==='full'?ref:walkForward(rows,prices,h,last);
    const pairs=matchForecasts(ref,f);
    const report=summarize(pairs,h);
    const recent=summarize(pairs.filter(o=>o.day>='2024-01-01'),h);
    return [key,{n:f.length,brier:report.scores.newC.brier,delta:report.comparisons.sourceC.delta,
      recent:{first:recent.first,n:recent.n,brier:recent.scores.newC.brier,delta:recent.comparisons.sourceC.delta}}];
  }));
}

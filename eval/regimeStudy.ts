import { nonOverlapping, pairedInterval } from './cycleComparison';
import { factors, runRegime } from './marketRegime';

export type Pair=ReturnType<typeof runRegime>[number];
const mean=(x:number[])=>x.reduce((a,b)=>a+b,0)/x.length;
const fmt=(x:number)=>Number(x.toFixed(6));
const loss=(p:number,y:number)=>{
  if(!Number.isFinite(p) || p<0 || p>1 || (y!==0 && y!==1)) throw Error('Invalid probability or label');
  return (p-y)**2;
};

export function regimeMetrics(rows:Pair[],h:number,intervals=false){
  if(!rows.length) return null;
  const errors=(f:(x:Pair)=>number)=>rows.map(o=>loss(f(o),o.y));
  const e=errors(x=>x.e);
  function method(f:(x:Pair)=>number){
    const losses=errors(f);
    const delta=losses.map((v,i)=>e[i]-v);
    return {brier:fmt(mean(losses)),delta:fmt(mean(delta)),ci95:intervals?pairedInterval(rows,delta,h):null};
  }
  const n=rows.length, disjoint=nonOverlapping(rows.map(x=>x.day),h);
  const scores={half:method(()=>.5),c:method(x=>x.c),d:method(x=>x.d),u:method(x=>x.u),
    regime:method(x=>x.regime),sameEra:method(x=>x.sameEra)};
  const decided=rows.filter(x=>x.e!==.5);
  return {h,n,disjoint,first:rows[0].day,last:rows[n-1].day,lastDue:rows[n-1].due,
    up:rows.filter(x=>x.y===1).length,scores,e:fmt(mean(e)),bss50:fmt(1-mean(e)/.25),
    correct:decided.filter(o=>(o.e>.5)===(o.y===1)).length,decided:decided.length,
    replace:factors.map((name,i)=>({name,brier:fmt(mean(errors(o=>o.e+(o.sameEra-o.branches[i])/4)))}))};
}

export function compareRuns(folds:{lag:number;rows:Pair[]}[],h:number){
  const primary=folds.find(f=>f.lag===2)?.rows;
  if(!primary?.length) throw Error('No primary predictions');
  const grouping=(key:(o:Pair)=>string)=>[...new Set(primary.map(key))].sort().map(id=>({
    id,...regimeMetrics(primary.filter(o=>key(o)===id),h)}));
  const calendars=folds.map(f=>new Set(f.rows.map(x=>x.day)));
  return {...regimeMetrics(primary,h,true),years:grouping(o=>o.day.slice(0,4)),states:grouping(o=>o.state),
    sensitivity:folds.map(f=>({lag:f.lag,...regimeMetrics(f.rows.filter(o=>calendars.every(set=>set.has(o.day))),h)})),
    late:regimeMetrics(primary.filter(o=>o.due>'2026-11-07'),h)};
}

import { DAY } from '../src/features/overview/cycleSignals';
import { CenteredForecast } from './centeredForecast';
import { iso, type Daily } from './cycleSources';
import { growth, volatilityRatio } from './liquiditySources';
import { nonOverlapping, pairedInterval } from './cycleComparison';

export type Origin={day:string;sourceDay:string;m2Published:string;m2YoY:number;score:number;price:number};
export type Feeds={price:Daily;stable:Daily;capital:Daily;etf:Daily};
const add=(day:string,n:number)=>iso(Date.parse(day)+n*DAY);
const avg=(xs:number[])=>xs.reduce((s,x)=>s+x,0)/xs.length;
const fix=(v:number)=>Number(v.toFixed(6));

// Current observation is ranked against the matured training sample only.
// Update sufficient statistics for midranks by keeping sorted tie groups.
export class RankSlope {
  private bins:{x:number;n:number;up:number}[]=[];
  private n=0;
  constructor(private readonly h:number) {
    if(!Number.isInteger(h) || h<1) throw Error('Invalid horizon');
  }
  observe(x:number,up:boolean) {
    if(!Number.isFinite(x)) throw Error('Invalid feature');
    let lo=0,hi=this.bins.length;
    while(lo<hi) {
      const mid=(lo+hi)>>>1;
      if(this.bins[mid].x<x) lo=mid+1;
      else hi=mid;
    }
    if(this.bins[lo]?.x!==x) this.bins.splice(lo,0,{x,n:0,up:0});
    this.bins[lo].n++;
    this.bins[lo].up+=Number(up);
    this.n++;
  }
  predict(x:number) {
    if(!Number.isFinite(x)) throw Error('Invalid feature');
    if(this.n<365) return null;
    let lower=0,rank=0,xy=0,xx=0;
    for(const bin of this.bins) {
      const z=(2*lower+bin.n)/this.n-1;
      lower+=bin.n;
      xy+=z*(bin.up-bin.n/2);
      xx+=bin.n*z*z;
      rank+=bin.x<x ? 2*bin.n : bin.x===x ? bin.n : 0;
    }
    return Math.max(0,Math.min(1,.5+(rank/this.n-1)*xy/(xx+this.h)));
  }
}

export function featureRows(rows:Origin[],feeds:Feeds,lag=2) {
  if(!Number.isInteger(lag) || lag<1) throw Error('Invalid feature lag');
  return rows.map((row,i)=>{
    const {day,price,m2YoY,m2Published,sourceDay}=row;
    if(add(day,0)!==day || add(sourceDay,0)!==sourceDay || add(m2Published,0)!==m2Published ||
       day<=sourceDay || day<=m2Published || (i>0 && rows[i-1].day>=day) ||
       !Number.isFinite(m2YoY) || feeds.price.get(day)!==price || !(price>0)) throw Error('Invalid origin '+day);
    const observed=add(day,-lag);
    const values=[growth(feeds.stable,observed),growth(feeds.capital,observed),
      volatilityRatio(feeds.price,day),m2YoY];
    return {day,price,score:row.score,observed,etf:feeds.etf.get(observed),
      values:values.every((x):x is number=>x!=null && Number.isFinite(x)) ? values : null};
  });
}

type Features=ReturnType<typeof featureRows>;
export type ForecastD={day:string;due:string;lastLabel:string;train:number;signals:number[];
  c:number;d:number;base:number;etf:number|null};

export function predictD(rows:Features,prices:Daily,h:number) {
  const c=new CenteredForecast(h), factors=Array.from({length:4},()=>new RankSlope(h));
  const funds=new RankSlope(h);
  const records:ForecastD[]=[];
  let next=0,train=0,up=0,lastLabel='';
  for(const row of rows){
    // No access to the outcome of the current row, even for a historical run.
    while(next<rows.length && add(rows[next].day,h)<row.day) {
      const old=rows[next++], due=add(old.day,h), end=prices.get(due);
      if(end==null || !Number.isFinite(end) || end<=0) continue;
      const rose=end>old.price;
      train++;
      up+=Number(rose);
      lastLabel=due;
      c.observe(old.score,rose);
      if(old.values){
        old.values.forEach((v,j)=>factors[j].observe(v,rose));
        if(old.etf!=null) funds.observe(old.etf,rose);
      }
    }
    if(train<365 || row.values==null) continue;
    const signals=row.values.map((v,j)=>factors[j].predict(v));
    if(!signals.every((p):p is number=>p!=null)) continue;
    const baseline=c.predict(row.score);
    const etf=row.etf!=null ? funds.predict(row.etf) : null;
    records.push({day:row.day,due:add(row.day,h),lastLabel,train,signals,
      c:baseline,d:avg([baseline,...signals]),base:up/train,etf});
  }
  return records;
}

export type Outcome=ForecastD & {y:number};
export function settle(predictions:ForecastD[],prices:Daily,h:number,through:string) {
  const result:Outcome[]=[];
  let previous='';
  for(const row of predictions) {
    if(row.day<=previous || row.lastLabel>=row.day || row.due!==add(row.day,h))
      throw Error('Invalid forecast order or maturity');
    previous=row.day;
    if(row.due>through) continue;
    const start=prices.get(row.day), end=prices.get(row.due);
    if(!start || start<=0 || !end || end<=0 || !Number.isFinite(end)) throw Error('Missing settlement '+row.due);
    result.push({...row,y:Number(end>start)});
  }
  return result;
}

export function scoreD(rows:Outcome[],h:number,intervals=false) {
  if(!rows.length) return null;
  const measure=(fn:(o:Outcome)=>number)=>{
    const losses=rows.map(o=>{
      const p=fn(o);
      if(!Number.isFinite(p) || p<0 || p>1) throw Error('Invalid probability');
      return (p-o.y)**2;
    });
    return {losses,brier:fix(avg(losses))};
  };
  const c=measure(o=>o.c),d=measure(o=>o.d),half=measure(()=>.5);
  const shrunk=measure(o=>.5+(o.c-.5)/5);
  const delta=(other:typeof c)=>{
    const diffs=d.losses.map((loss,i)=>loss-other.losses[i]);
    return {delta:fix(avg(diffs)),ci95:intervals?pairedInterval(rows,diffs,h):null};
  };
  const etf=rows.filter(o=>o.etf!=null);
  const summary={h,n:rows.length,disjoint:nonOverlapping(rows.map(o=>o.day),h),up:rows.filter(o=>o.y).length,
    first:rows[0].day,last:rows[rows.length-1].day,firstDue:rows[0].due,lastDue:rows[rows.length-1].due,
    c:c.brier,d:d.brier,half:half.brier,shrunk:shrunk.brier,base:measure(o=>o.base).brier,
    bss50:fix(1-avg(d.losses)/.25),vsC:delta(c),vsHalf:delta(half),vsShrunk:delta(shrunk),
    individual:['stable','capital','volatility','m2'].map((name,j)=>({
      name,brier:measure(o=>o.signals[j]).brier,
      neutralized:measure(o=>o.d+(.5-o.signals[j])/5).brier,
    })),
    etf:etf.length?{n:etf.length,first:etf[0].day,last:etf[etf.length-1].day,
      d:fix(avg(etf.map(o=>(o.d-o.y)**2))),added:fix(avg(etf.map(o=>((5*o.d+o.etf!)/6-o.y)**2))),
      neutral:fix(avg(etf.map(o=>((5*o.d+.5)/6-o.y)**2)))}:null};
  return summary;
}

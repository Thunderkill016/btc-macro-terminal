import { DAY } from '../src/features/overview/cycleSignals';
import { iso, type Daily } from './cycleSources';
import { derivativeInputs, type Derivatives } from './derivativeHistory';

export type Trend='up'|'down'|'mixed';
export type State=`${Trend}-${'higher'|'lowerOrEqual'}`;
export const factors=['funding','ivSpread','basis','openInterest'] as const;
type Signals=NonNullable<ReturnType<typeof derivativeInputs>>;

export function regimeAt(price:Daily,t:number) {
  if(!Number.isSafeInteger(t) || t%DAY!==0) throw Error('Expected UTC day');
  const close:number[]=[];
  for(let i=199;i>=0;i--){
    const value=price.get(iso(t-i*DAY));
    if(value==null || !Number.isFinite(value) || value<=0) return null;
    close.push(value);
  }
  const spot=close[199], sma200=close.reduce((a,x)=>a+x,0)/200;
  const trend:Trend=spot>sma200 && spot>close[109]?'up':
    spot<sma200 && spot<close[109]?'down':'mixed';
  const returns=close.slice(-90).map((p,i)=>Math.log(p/close[i+109]));
  const rv=(r:number[])=>{
    const mean=r.reduce((a,x)=>a+x,0)/r.length;
    return Math.sqrt(365*r.reduce((a,x)=>a+(x-mean)**2,0)/(r.length-1));
  };
  const rv30=rv(returns.slice(-30)), rv90=rv(returns);
  const state:State=`${trend}-${rv30>rv90?'higher':'lowerOrEqual'}`;
  return {day:iso(t),spot,sma200,return90:spot/close[109]-1,rv30,rv90,state};
}

export type Market=NonNullable<ReturnType<typeof regimeAt>>;
export type Observation=Market & { signals:Signals|null };
export function attachDerivatives(markets:Market[],s:Derivatives,lag:number) {
  if(!Number.isInteger(lag) || lag<1) throw Error('Expected prior event day');
  const lookup=new Map(markets.map(m=>[m.day,m.rv30]));
  return markets.map(m=>{
    const event=Date.parse(m.day)-lag*DAY;
    const rv=lookup.get(iso(event));
    return {...m,signals:rv==null?null:derivativeInputs(s,event,rv)};
  });
}

type Count={n:number;up:number};
const count=():Count=>({n:0,up:0});
const update=(c:Count,up:boolean)=>{c.n++;c.up+=Number(up)};
const group=()=>({all:count(),complete:count(),sides:factors.map(()=>[count(),count()])});
export class RegimeModel {
  private readonly global=count();
  private complete=0;
  private readonly states=new Map<State,ReturnType<typeof group>>();
  constructor(private readonly h:number) {
    if(!Number.isInteger(h) || h<1) throw Error('Invalid horizon');
  }
  observe(state:State,flags:boolean[]|undefined,up:boolean){
    const g=this.states.get(state)??group();
    this.states.set(state,g);
    update(this.global,up);
    update(g.all,up);
    if(!flags) return;
    this.complete++;
    update(g.complete,up);
    g.sides.forEach((pair,i)=>update(pair[Number(flags[i])],up));
  }
  predict(state:State,flags:boolean[]|undefined){
    if(!flags || this.complete<365) return null;
    const g=this.states.get(state)??group();
    const pool=(c:Count,prior:number)=>(c.up+6*this.h*prior)/(c.n+6*this.h);
    const u=(this.global.up+this.h)/(this.global.n+2*this.h);
    const regime=pool(g.all,u);
    const sameEra=pool(g.complete,regime);
    const branches=g.sides.map((pair,i)=>pool(pair[Number(flags[i])],regime));
    const e=branches.reduce((sum,p)=>sum+p,0)/branches.length;
    return {u,regime,sameEra,e,branches,train:this.global.n,eligible:this.complete,inState:g.complete.n};
  }
}

export type Prior={day:string;due:string;lastLabel:string;c:number;d:number};
export function runRegime(rows:Observation[],prices:Daily,refs:Prior[],h:number,through:string){
  const model=new RegimeModel(h), reference=new Map(refs.map(r=>[r.day,r]));
  if(reference.size!==refs.length) throw Error('Duplicate baseline day');
  const due=(x:Observation)=>iso(Date.parse(x.day)+h*DAY);
  const predictions=[];
  let cursor=0,lastLabel='',previous='';
  for(const row of rows){
    if(row.day<=previous || prices.get(row.day)!==row.spot || (row.signals && row.signals.day>=row.day))
      throw Error('Bad forecast origin '+row.day);
    previous=row.day;
    const target=due(row);
    if(target>through) break;
    while(cursor<rows.length && due(rows[cursor])<row.day){
      const x=rows[cursor++];
      const label=due(x),end=prices.get(label);
      if(!end || !Number.isFinite(end) || end<=0) throw Error('Missing matured outcome '+label);
      model.observe(x.state,x.signals?.flags,end>x.spot);
      lastLabel=label;
    }
    const fit=model.predict(row.state,row.signals?.flags),ref=reference.get(row.day);
    if(!fit || !ref || !row.signals) continue;
    if(ref.due!==target || ref.lastLabel>=row.day || ![ref.c,ref.d].every(p=>Number.isFinite(p)&&p>=0&&p<=1))
      throw Error('Unmatched baseline '+row.day);
    predictions.push({day:row.day,due:target,lastLabel,state:row.state,signals:row.signals,
      c:ref.c,d:ref.d,...fit});
  }
  // Settle after fitting. No result after the chosen cutoff enters the comparison.
  return predictions.map(o=>{
    const start=prices.get(o.day),end=prices.get(o.due);
    if(!start || !end || end<=0 || !Number.isFinite(end)) throw Error('Missing exact outcome '+o.due);
    return {...o,y:Number(end>start)};
  });
}

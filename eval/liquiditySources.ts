import { DAY } from '../src/features/overview/cycleSignals';
import { iso, type Daily } from './cycleSources';
import type { BitviewFile } from './minerSources';

export type Envelope<T>={url:string;received:string;height:number|null;body:T};
type Stable={date:string;totalCirculating?:{peggedUSD?:number}};
type Etf={d:string;unixTs:string;etfFlow:string;delayed?:boolean};

function unixDay(seconds:string) {
  if(!/^\d{10}$/.test(seconds) || Number(seconds)%86400!==0) throw Error('Expected UTC seconds');
  return iso(Number(seconds)*1000);
}

// USD-pegged circulating units, not their mark-to-market value in USD.
export function stableSupply(file:Envelope<Stable[]>) {
  if (file.url!=='https://stablecoins.llama.fi/stablecoincharts/all') throw Error('Wrong supply universe');
  const result:Daily=new Map();
  for(const row of file.body){
    const day=unixDay(row.date);
    const v=row.totalCirculating?.peggedUSD;
    if(result.has(day) || v==null || !Number.isFinite(v) || v<=0) throw Error('Invalid stablecoin day '+day);
    result.set(day,v);
  }
  if(!result.size) throw Error('No stablecoin data');
  return result;
}

// Trailing 20 reported observations in BTC. Never synthesize non-reporting
// days. An explicit delay or unavailable value invalidates the full window.
export function etfTotals(file:Envelope<Etf[]>) {
  if (file.url!=='https://bitcoin-data.com/v1/etf-flow-btc') throw Error('Wrong ETF source');
  const result:Daily=new Map(), window:(number|null)[]=[];
  let previous='';
  for(const row of file.body){
    if(unixDay(row.unixTs)!==row.d || row.d<=previous) throw Error('Unmatched or unordered ETF date');
    previous=row.d;
    const v=typeof row.etfFlow==='string' && /^-?\d+(\.\d+)?$/.test(row.etfFlow) ? Number(row.etfFlow) : NaN;
    window.push(row.delayed===true || !Number.isFinite(v) ? null : v);
    if(window.length>20) window.shift();
    if(window.length===20 && window.every((x): x is number=>x!==null))
      result.set(row.d,window.reduce((a,b)=>a+b,0));
  }
  return result;
}

export function realizedCap(date:BitviewFile,cap:BitviewFile,first:string,end:string) {
  const out:Daily=new Map();
  const n=(Date.parse(end)-Date.parse(first))/DAY;
  if(!Number.isSafeInteger(date.height) || date.height<=0 || cap.height!==date.height ||
      cap.body.start!==date.body.start || cap.body.type!=='Dollars' || date.body.type!=='Date')
    throw Error('Incompatible realized cap snapshot');
  for(const [key,f] of [['date',date],['realized_cap',cap]] as const){
    if(f.url!=='https://bitview.space/api/series/'+key+'/day1?start='+first+'&end='+end ||
       f.body.data.length!==n || f.body.end-f.body.start!==n || f.body.index!=='day1')
      throw Error('Incomplete realized cap series');
  }
  for(let i=0;i<n;i++){
    const day=iso(Date.parse(first)+i*DAY), value=cap.body.data[i];
    if(date.body.data[i]!==day) throw Error('Shifted capital series');
    if(value===null) continue;
    if(typeof value!=='number' || !Number.isFinite(value) || value<=0) throw Error('Invalid capital day '+day);
    out.set(day,value);
  }
  return out;
}

export function growth(series:Daily,end:string) {
  const now=series.get(end), past=series.get(iso(Date.parse(end)-30*DAY));
  return now!=null && now>0 && past!=null && past>0 ? now/past-1 : null;
}

export function volatilityRatio(price:Daily,day:string) {
  const t=Date.parse(day);
  const changes:number[]=[];
  let previous=price.get(iso(t-90*DAY));
  if(previous==null || !(previous>0)) return null;
  for(let i=89;i>=0;i--){
    const p=price.get(iso(t-i*DAY));
    if(p==null || !(p>0)) return null;
    changes.push(Math.log(p/previous));
    previous=p;
  }
  const std=(a:number[])=>{
    const mean=a.reduce((s,x)=>s+x,0)/a.length;
    return Math.sqrt(a.reduce((s,x)=>s+(x-mean)**2,0)/(a.length-1));
  };
  const long=std(changes);
  return long>0 ? std(changes.slice(-30))/long : null;
}

import { DAY } from '../src/features/overview/cycleSignals';
import { iso } from './cycleSources';

export const HOUR = DAY / 24;
export type Window = { from:number; to:number; url:string; file:string; kind:string; symbol?:string; expiry?:number };
export type Contract = {instrument_name:string;kind:string;instrument_type:string;price_index:string;
  creation_timestamp:number;expiration_timestamp:number;counter_currency:string;settlement_currency:string};
type Funding = { timestamp:number; interest_1h:number; interest_8h:number; index_price:number };
type Chart = { status:string; ticks:number[]; close:number[]; volume:number[] };
type Interest = { symbol:string; category:string; list:{timestamp:string;singleOpenInterest:string;openInterest:string}[] };
type Volatility = {data:number[][];continuation:number|null};
type Future = { close:number; expiry:number; symbol:string };
export function emptyHistory(){
  return {oi:new Map<number,number>(),dvol:new Map<number,number>(),
    funding:new Map<number,Funding>(),contracts:new Map<string,Contract>(),futures:new Map<number,Future>(),
    zeroVolume:new Set<number>()};
}
export type Derivatives = ReturnType<typeof emptyHistory>;
const positive=(v:number)=>Number.isFinite(v) && v>0;
function unique<T>(series:Map<number,T>,key:number,value:T) {
  if(series.has(key)) throw Error('Duplicate timestamp '+key);
  series.set(key,value);
}
function validateTime(w:Window,ms:number,step:number) {
  if(!Number.isSafeInteger(ms) || ms%step!==0 || ms<w.from || ms>=w.to)
    throw Error('Out of window or misaligned '+w.file);
}

export function addWindow(s:Derivatives,w:Window,file:{url:string;received:string;result:unknown}) {
  if(file.url!==w.url || !Number.isFinite(Date.parse(file.received)) || Date.parse(file.received)<w.to ||
     w.from%DAY!==0 || w.to%DAY!==0 || w.from>=w.to) throw Error('Invalid snapshot '+w.file);
  const raw=file.result;
  switch(w.kind){
    case 'contract': {
      const x=raw as Contract;
      if(x.instrument_name!==w.symbol || x.kind!=='future' || x.instrument_type!=='reversed' ||
         x.price_index!=='btc_usd' || x.counter_currency!=='USD' || x.settlement_currency!=='BTC' ||
         !Number.isSafeInteger(x.creation_timestamp) || x.creation_timestamp>w.from ||
         x.expiration_timestamp!==w.expiry || s.contracts.has(x.instrument_name)) throw Error('Unexpected contract '+w.symbol);
      s.contracts.set(x.instrument_name,x);
      return;
    }
    case 'futures': {
      const contract=w.symbol && s.contracts.get(w.symbol);
      if(!contract || contract.expiration_timestamp!==w.expiry) throw Error('Unverified maturity '+w.file);
      const {ticks,volume,close,status}=raw as Chart;
      if(status!=='ok' || !ticks.length || ticks.length!==volume.length || ticks.length!==close.length)
        throw Error('Incomplete chart '+w.file);
      for(const [i,ms] of ticks.entries()){
        validateTime(w,ms,HOUR);
        if(i && ms<=ticks[i-1]) throw Error('Futures bar order');
        if(ms%DAY!==23*HOUR) continue;
        const end=ms+HOUR;
        if(end>w.expiry-30*DAY || ms<contract.creation_timestamp) throw Error('Wrong contract roll');
        if(!Number.isFinite(volume[i]) || volume[i]<0 || s.zeroVolume.has(end) || s.futures.has(end))
          throw Error('Invalid futures observation '+ms);
        if(volume[i]===0){s.zeroVolume.add(end);continue;}
        if(!positive(close[i])) throw Error('Invalid last futures trade');
        unique(s.futures,end,{close:close[i],expiry:w.expiry,symbol:contract.instrument_name});
      }
      return;
    }
    case 'funding': {
      if(!Array.isArray(raw) || !raw.length) throw Error('No hourly funding '+w.file);
      // The endpoint returns the end time of the hour: (from,to].
      for(const x of raw as Funding[]){
        validateTime(w,x.timestamp-HOUR,HOUR);
        if(!Number.isSafeInteger(x.timestamp) || !Number.isFinite(x.interest_1h) ||
           !Number.isFinite(x.interest_8h) || !positive(x.index_price)) throw Error('Invalid funding');
        unique(s.funding,x.timestamp,x);
      }
      return;
    }
    case 'oi': {
      const x=raw as Interest;
      if(x.symbol!=='BTCUSD' || x.category!=='inverse' || !x.list.length) throw Error('Wrong Bybit market');
      for(const row of x.list){
        const ms=Number(row.timestamp);
        validateTime(w,ms,DAY);
        const one=Number(row.singleOpenInterest),both=Number(row.openInterest);
        if(!/^\d{13}$/.test(row.timestamp) || !positive(one) || !positive(both) || Math.abs(2*one-both)>1)
          throw Error('Bybit OI unit mismatch');
        unique(s.oi,ms,one);
      }
      return;
    }
    case 'dvol': {
      const x=raw as Volatility;
      if(x.continuation!=null || !x.data.length) throw Error('Incomplete DVOL history');
      for(const bar of x.data){
        const [date,open,high,low,close]=bar;
        validateTime(w,date,DAY);
        if(bar.length!==5 || ![open,high,low,close].every(positive) ||
           low>Math.min(open,close) || high<Math.max(open,close)) throw Error('Invalid DVOL');
        unique(s.dvol,date,close/100);
      }
      return;
    }
    default: throw Error('Unexpected source');
  }
}

export function derivativeInputs(s:Derivatives,event:number,rv30:number) {
  if(event%DAY!==0 || !Number.isFinite(rv30) || rv30<0) throw Error('Invalid derivative cutoff');
  const end=event+DAY;
  const oi=s.oi.get(event), prior=s.oi.get(event-7*DAY), iv=s.dvol.get(event);
  const future=s.futures.get(end), index=s.funding.get(end)?.index_price;
  let funding=0;
  for(let i=0;i<168;i++){
    const rate=s.funding.get(end-i*HOUR)?.interest_1h;
    if(rate==null){funding=NaN;break;}
    funding+=rate;
  }
  if(oi==null || prior==null || iv==null || !future || !index || !Number.isFinite(funding)) return null;
  const days=(future.expiry-end)/DAY;
  if(days<30) throw Error('Short-dated contract');
  const basis=(future.close/index-1)*365/days;
  const oiChange=oi/prior-1;
  return {day:iso(event),symbol:future.symbol,days,funding,iv,rv30,oiChange,basis,
    flags:[funding>0,iv>rv30,basis>0,oiChange>0]};
}

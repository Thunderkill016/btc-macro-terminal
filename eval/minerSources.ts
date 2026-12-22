// Bitview day1 series, CC BY 4.0. Public definitions and units are recorded
// in docs/miner-replay.md. Keep dates, types and source block heights together.
import { DAY } from '../src/features/overview/cycleSignals';
import { iso, type Daily } from './cycleSources';

export const units = {
  date:'Date', puell_multiple:'Multiple', seller_exhaustion:'Float',
  hashrate_sma_1m:'Hashrate', hashrate_sma_2m:'Hashrate', supply_in_profit_share:'Percent',
  price_close:'Dollars', coinbase_usd:'Dollars', hashrate:'Hashrate', hash_price:'HashPrice',
} as const;
export type Key = keyof typeof units;
export type BitviewFile = {
  url:string; received:string; height:number;
  body:{ index:string; type:string; start:number; end:number; version:number; data:unknown[] };
};
export type MiningDay = Record<Exclude<Key,'date'>,number>;
export type MiningHistory = Map<string, MiningDay>;

export function parseBitview(files: Record<Key,BitviewFile>, first:string, endExclusive:string): MiningHistory {
  const ref = files.date, from = Date.parse(first), end = Date.parse(endExclusive);
  const n = (end-from)/DAY;
  if (!Number.isSafeInteger(n) || n<1 || iso(from)!==first || iso(end)!==endExclusive ||
      !Number.isSafeInteger(ref.height) || ref.height<=0 || !Number.isSafeInteger(ref.body.start)) {
    throw Error('Invalid Bitview snapshot');
  }
  const keys = Object.keys(units) as Key[];
  for (const key of keys) {
    const { url, received, height, body } = files[key];
    if (url!=='https://bitview.space/api/series/'+key+'/day1?start='+first+'&end='+endExclusive ||
        !Number.isFinite(Date.parse(received)) || Date.parse(received)<end ||
        height!==ref.height || body.index!=='day1' || body.type!==units[key] ||
        !Number.isSafeInteger(body.version) || body.start!==ref.body.start ||
        body.end!==body.start+n || !Array.isArray(body.data) || body.data.length!==n)
      throw Error('Incompatible Bitview series '+key);
  }
  const history: MiningHistory = new Map();
  for (let i=0; i<n; i++) {
    const date = iso(from+i*DAY);
    if (ref.body.data[i]!==date) throw Error('Misaligned Bitview date '+date);
    const row = {} as MiningDay;
    let missing=false;
    for (const key of keys) {
      if (key==='date') continue;
      const v = files[key].body.data[i];
      if (v===null) { missing=true; continue; }
      const canBeZero = key==='seller_exhaustion' || key==='supply_in_profit_share';
      if (typeof v!=='number' || !Number.isFinite(v) || (canBeZero ? v<0 : v<=0) ||
          (key==='supply_in_profit_share' && v>100)) throw Error('Invalid '+key+' on '+date);
      row[key] = v;
    }
    // A missing value removes that day. Never shift the column or reuse a proxy.
    if (!missing) history.set(date,row);
  }
  return history;
}

export function parseRevenue(body: { status:string; name:string; unit:string; period:string; values:{x:number;y:number}[] }) {
  if (body.status!=='ok' || body.name!=='Miners Revenue' || body.unit!=='USD' ||
      body.period!=='day' || !body.values.length) throw Error('Wrong revenue series');
  const result:Daily=new Map();
  for (const {x,y} of body.values) {
    if (!Number.isSafeInteger(x) || x%86400!==0 || !Number.isFinite(y) || y<0 || result.has(iso(x*1000)))
      throw Error('Bad revenue observation');
    result.set(iso(x*1000),y);
  }
  return result;
}

// Bitview uses sample standard deviation on 30 daily log returns, scaled
// by sqrt(30), and the share of UTXOs in profit expressed as a fraction.
export function checkExhaustion(history:MiningHistory, day:string) {
  const t=Date.parse(day);
  const row=history.get(day);
  if (!row) return null;
  const returns:number[]=[];
  let prev=history.get(iso(t-30*DAY))?.price_close;
  if (prev==null) return null;
  for (let i=29;i>=0;i--) {
    const price=history.get(iso(t-i*DAY))?.price_close;
    if (price==null) return null;
    returns.push(Math.log(price/prev));
    prev=price;
  }
  const avg=returns.reduce((s,x)=>s+x,0)/30;
  const volatility=Math.sqrt(returns.reduce((s,x)=>s+(x-avg)**2,0)*30/29);
  return Math.abs(volatility*row.supply_in_profit_share/100-row.seller_exhaustion);
}

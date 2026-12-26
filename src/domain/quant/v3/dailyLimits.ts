const DAY = 86_400_000;
type Venue = 'Binance' | 'OKX' | 'Coinbase';
export type ClosedDay = {date:string; close:number; venue:Venue; unit:'USD'|'USDT'};
export interface DailyLimits {
  dateUtc:string;
  basis:ClosedDay;
  tier2LimitUsd:number;
  tier3LimitUsd:number;
  anchoredAtUtc:string;
}

// Source adapters use different clocks and finality markers. Never assume [-2] is yesterday.
export function previousUtcClose(raw:unknown, venue:Venue, requestedAt:number):ClosedDay|null {
  if (!Array.isArray(raw) || !Number.isFinite(new Date(requestedAt).getTime())) return null;
  const end = Math.floor(requestedAt / DAY)*DAY;
  const open = end-DAY;
  const time = (row:unknown[]) => Number(row[0])*(venue==='Coinbase'?1000:1);
  const candidates = raw.filter(row=>Array.isArray(row) && time(row)===open);
  if (candidates.length !== 1) return null;
  const row = candidates[0], close = Number(row[4]);
  if (!Number.isFinite(close) || close <= 0) return null;
  if (venue==='Binance' && Number(row[6]) !== end-1) return null;
  if (venue==='OKX' && String(row[8]) !== '1') return null;
  if (venue==='Coinbase' && !raw.some(row=>Array.isArray(row) && time(row)===end)) return null;
  return {date:new Date(open).toISOString().slice(0,10), close, venue, unit:venue==='Coinbase'?'USD':'USDT'};
}

export function currentLimits<T extends Omit<DailyLimits,'basis'> & {basis?:ClosedDay}>(entry:T|null|undefined,now:number) {
  if (!entry?.basis || !Number.isFinite(new Date(now).getTime())) return null;
  const {basis,dateUtc,tier2LimitUsd:t2,tier3LimitUsd:t3,anchoredAtUtc:at} = entry;
  const today = new Date(now).toISOString().slice(0,10);
  if (dateUtc!==today || basis.date!==new Date(now-DAY).toISOString().slice(0,10) ||
      !Number.isFinite(Date.parse(at)) || at.slice(0,10)!==today || Date.parse(at)>now ||
      !['Binance','OKX','Coinbase'].includes(basis.venue) ||
      basis.unit!==(basis.venue==='Coinbase'?'USD':'USDT') ||
      !Number.isFinite(basis.close) || !Number.isFinite(t2) || !Number.isFinite(t3) ||
      !(t3>0 && t3<t2 && t2<basis.close)) return null;
  return {...entry,basis};
}

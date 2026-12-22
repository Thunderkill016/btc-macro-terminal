import type { MarketCrossExchangeResponse } from '../../infrastructure/api/institutionalQuantClient';
import { ageAt } from '../../lib/spotStatus';
import { evaluateCrossExchangeStatus, getSpreadPair } from './crossExchangeStatus';

export function venueSnapshot(snapshot: MarketCrossExchangeResponse | null, now: number, vi: boolean) {
  const crossTime = ageAt(Date.parse(snapshot?.checked_at ?? ''), now, 60_000);
  const coinbaseTime = ageAt(Date.parse(snapshot?.coinbase_time ?? ''), now, 60_000);
  const cx = snapshot?.cross_exchange_consistency;
  const evaluation = evaluateCrossExchangeStatus(cx, vi);
  const pair = getSpreadPair(cx);
  const ready = snapshot?.is_lkg === false && crossTime && !crossTime.stale && pair &&
    (!snapshot.coinbase_time || (coinbaseTime && !coinbaseTime.stale)) && evaluation.valueText !== '—';
  const crossLabel = snapshot?.is_lkg ? (snapshot.local_cache ? 'Cache · LKG' : 'Edge · LKG') :
    crossTime?.stale || coinbaseTime?.stale ? (vi ? 'Dữ liệu cũ' : 'Stale') :
    !ready ? (vi ? 'Thiếu dữ liệu' : 'Missing data') :
    evaluation.tone === 'warning' ? evaluation.badgeText : pair;
  return { crossTime, coinbaseTime, cx, spread: ready ? evaluation.valueText : '—', crossLabel };
}

import type { TickerData } from '../types';

export function ageAt(time: number | undefined, now: number, ttl: number) {
  if (!time || !Number.isFinite(time) || time < 0 || time > now || time > 8.64e15) return null;
  return { seconds: Math.floor((now - time) / 1000), stale: now - time > ttl,
    utc: new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC' };
}

export function describeAge(age: ReturnType<typeof ageAt>, vi: boolean) {
  if (!age) return vi ? 'Không rõ thời điểm' : 'Unknown time';
  return [age.utc, age.seconds < 120 ? age.seconds + 's' : Math.floor(age.seconds / 60) + (vi ? ' phút' : ' min'),
    age.stale ? (vi ? 'Cũ' : 'Stale') : ''].filter(Boolean).join(' · ');
}

export function spotStatus(ticker: TickerData, now: number, vi: boolean) {
  const source = ticker.spotSource;
  const feed = source === 'binance_ws' || source === 'binance_rest';
  const price = source && Number.isFinite(ticker.price) && ticker.price > 0 ? ticker.price : null;
  const received = ageAt(ticker.lastUpdated, now, 30_000);
  const event = ageAt(ticker.spotEventAt, now, 30_000);
  const delay = event && received && ticker.spotEventAt! <= ticker.lastUpdated
    ? ticker.lastUpdated - ticker.spotEventAt! : null;
  const label = {
    binance_ws: 'Binance BTC/USDT · WS',
    binance_rest: 'Binance BTC/USDT · REST fallback',
    ssr: 'Edge SSR · snapshot',
    local_cache: vi ? 'Bộ nhớ trình duyệt' : 'Browser cache',
    scenario: vi ? 'Mô phỏng' : 'Simulation',
  };
  return {
    price, feed, received, event, delay, sourceCode: source,
    source: source ? label[source] : '—',
    fresh: !!(price && feed && received && !received.stale && event && !event.stale && delay !== null),
  };
}

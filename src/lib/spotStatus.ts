import type { TickerData } from '../types';

/** Tolerance for minor NTP clock drift between browser and exchange/edge servers. */
export const CLOCK_SKEW_TOLERANCE_MS = 10_000;

export function ageAt(time: number | undefined, now: number, ttl: number) {
  if (
    !time ||
    !Number.isFinite(time) ||
    time < 0 ||
    time > now + CLOCK_SKEW_TOLERANCE_MS ||
    time > 8.64e15
  ) {
    return null;
  }
  const elapsed = Math.max(0, now - time);
  return {
    seconds: Math.floor(elapsed / 1000),
    stale: elapsed > ttl,
    utc: new Date(time).toISOString().slice(0, 19).replace('T', ' ') + ' UTC',
  };
}

export function describeAge(age: ReturnType<typeof ageAt>, vi: boolean) {
  if (!age) return vi ? 'Không rõ thời điểm' : 'Unknown time';
  const span =
    age.seconds < 120
      ? `${age.seconds}s`
      : age.seconds < 7_200
      ? `${Math.floor(age.seconds / 60)}${vi ? ' phút' : ' min'}`
      : age.seconds < 172_800
      ? `${Math.floor(age.seconds / 3_600)}${vi ? ' giờ' : 'h'}`
      : `${(age.seconds / 86_400).toFixed(1).replace(/\.0$/, '')}${vi ? ' ngày' : 'd'}`;
  return [age.utc, span, age.stale ? (vi ? 'Cũ' : 'Stale') : ''].filter(Boolean).join(' · ');
}

const spotFormatter = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function quoteText(spot: ReturnType<typeof spotStatus>) {
  if (spot.price == null) return '—';
  return spotFormatter.format(spot.price) + ' ' + (spot.unit ?? '(?)');
}

export function spotStatus(ticker: TickerData, now: number, vi: boolean) {
  const source = ticker.spotSource;
  const feed = source === 'binance_ws' || source === 'binance_rest';
  const price = source && Number.isFinite(ticker.price) && ticker.price > 0 ? ticker.price : null;
  const received = ageAt(ticker.lastUpdated, now, 30_000);
  const event = ageAt(ticker.spotEventAt, now, 30_000);
  const delay =
    feed && event && received && ticker.spotEventAt! <= ticker.lastUpdated + CLOCK_SKEW_TOLERANCE_MS
      ? Math.max(0, ticker.lastUpdated - ticker.spotEventAt!)
      : null;
  const label = {
    binance_ws: 'Binance BTC/USDT · WS',
    binance_rest: 'Binance BTC/USDT · REST fallback',
    ssr: ['Edge SSR · snapshot', ...(ticker.spotVenues ?? [])].join(' · '),
    local_cache: [vi ? 'Bộ nhớ trình duyệt' : 'Browser cache',
      ticker.cachedFeed === 'binance_ws' ? 'Binance WS' : ticker.cachedFeed === 'binance_rest' ? 'Binance REST' : ''].filter(Boolean).join(' · '),
    scenario: vi ? 'Mô phỏng' : 'Simulation',
  };
  return {
    price, feed, received, event, delay, sourceCode: source,
    unit: feed || (source === 'local_cache' && ticker.cachedFeed) ? 'USDT' : source === 'ssr' ? 'USD' : null,
    source: source ? label[source] : '—',
    fresh: !!(price && feed && received && !received.stale && event && !event.stale && delay !== null),
  };
}

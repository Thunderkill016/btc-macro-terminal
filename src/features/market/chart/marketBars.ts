import type { CandlestickData } from '../../../types';

const DAY_MS = 86_400_000;

export function candleSeries(bar: CandlestickData) {
  if (bar.venue) return bar.venue;
  if (bar.receivedAt) return 'Binance BTC/USDT';
  // The seed documents the year but not the exact switch. Do not combine the
  // apparent transition week, or splice a REST batch into an archive week.
  if (bar.time < '2017') return 'Bitstamp archive';
  if (bar.time < '2018') return '2017 archive (venue uncertain)';
  return 'Binance archive';
}

export function aggregateWeeks(days: CandlestickData[], cutoff = Date.now()) {
  const buckets = new Map<number, CandlestickData[]>();
  const today = Math.floor(cutoff / DAY_MS) * DAY_MS;
  for (const d of days) {
    const ms = Date.parse(d.time);
    if (!Number.isFinite(ms) || ms > today || new Date(ms).toISOString().slice(0, 10) !== d.time) continue;
    const monday = ms - (new Date(ms).getUTCDay() + 6) % 7 * DAY_MS;
    const group = buckets.get(monday) ?? [];
    group.push(d);
    buckets.set(monday, group);
  }
  const weeks: CandlestickData[] = [];
  for (const [start, group] of [...buckets].sort(([a], [b]) => a - b)) {
    group.sort((a, b) => a.time.localeCompare(b.time));
    const first = group[0];
    const last = group[group.length - 1];
    const venue = candleSeries(first);
    const forming = start + 7 * DAY_MS > cutoff;
    const expected = forming ? (today - start) / DAY_MS + 1 : 7;
    if (group.length !== expected || (first.time === '2017-08-14' && !first.venue && !first.receivedAt) ||
        group.some((d, i) => Date.parse(d.time) !== start + i * DAY_MS || candleSeries(d) !== venue ||
          // A calendar rollover does not confirm a cached candle's final trade.
          (Date.parse(d.time) < today && (d.periodStatus === 'forming' ||
            (d.receivedAt != null && d.receivedAt < Date.parse(d.time) + DAY_MS))) ||
          (d.receivedAt != null && (!Number.isFinite(d.receivedAt) || d.receivedAt > cutoff || d.receivedAt < Date.parse(d.time))) ||
          ![d.open, d.high, d.low, d.close].every(Number.isFinite) ||
          d.low <= 0 || d.low > Math.min(d.open, d.close) || d.high < Math.max(d.open, d.close))) continue;
    weeks.push({
      time: first.time, venue, receivedAt: last.receivedAt, fromCache: last.fromCache,
      open: first.open, close: last.close, high: Math.max(...group.map(d => d.high)),
      low: Math.min(...group.map(d => d.low)), periodStatus: forming ? 'forming' : 'closed',
      volume: group.every(d => d.volume != null && Number.isFinite(d.volume) && d.volume >= 0)
        ? group.reduce((sum, d) => sum + d.volume!, 0) : undefined,
    });
  }
  return { weeks, rejected: buckets.size - weeks.length };
}

export function weeklyBars(days: CandlestickData[], cutoff?: number) {
  return aggregateWeeks(days, cutoff).weeks;
}

export function recentCandleOrigin(day: CandlestickData | undefined, now: number) {
  if (!day?.receivedAt || day.receivedAt > now || now - day.receivedAt > 900_000) return;
  if (day.time === new Date(now).toISOString().slice(0, 10)) return day.time;
}

// Preserve fractional logical indices when a user has panned off the right edge.
// At the latest bar the chart library may follow new observations normally.
export function viewportAfterAppend<T extends { from: number; to: number }>(
  viewport: T | null | undefined, previousLength: number, nextLength: number, sameView: boolean
): T | null {
  return sameView && viewport && previousLength > 0 && nextLength > previousLength &&
    viewport.to < previousLength - 1 ? viewport : null;
}

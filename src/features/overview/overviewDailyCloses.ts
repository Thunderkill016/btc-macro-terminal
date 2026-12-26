import type { CandlestickData } from '../../types';
import { candleSeries } from '../market/chart/marketBars';

// The last archive row has no closing confirmation. Use the market audit cutoff.
export const ARCHIVE_CUTOFF = '2026-11-07';

export function overviewDailyCloses(bars: CandlestickData[], cutoff: number, limit = 30) {
  const today = new Date(cutoff).toISOString().slice(0, 10);
  const dates = new Map<string, CandlestickData | null>();
  for (const bar of bars) {
    if (bar.time < today) dates.set(bar.time, dates.has(bar.time) ? null : bar);
  }
  const points: CandlestickData[] = [];
  let source: string | undefined;
  let newer = 0;
  for (const [date, bar] of [...dates].sort(([a], [b]) => b.localeCompare(a))) {
    const time = Date.parse(date);
    const received = bar?.receivedAt;
    const fromFeed = received !== undefined;
    const closedAtReceipt = fromFeed && Number.isFinite(received) &&
      received >= time + 86_400_000 && received <= cutoff;
    if (!bar || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== date ||
        !Number.isFinite(bar.close) || bar.close <= 0 || bar.periodStatus === 'forming' ||
        (fromFeed ? !closedAtReceipt : bar.periodStatus !== 'closed' && date > ARCHIVE_CUTOFF)) {
      if (points.length) break;
      continue;
    }
    const series = candleSeries(bar);
    if (source && (source !== series || newer - time !== 86_400_000)) break;
    source = series;
    newer = time;
    points.push(bar);
    if (points.length === limit) break;
  }
  return { source, points: points.reverse() };
}

/** Only confirmed Binance closes may extend the archive. Never replace an archived date. */
export function archiveExtension(candles:CandlestickData[], now:number) {
  const binance = candles.filter(bar => candleSeries(bar) === 'Binance BTC/USDT' && !!bar.receivedAt);
  return overviewDailyCloses(binance,now,binance.length).points.filter(bar => bar.time > ARCHIVE_CUTOFF);
}

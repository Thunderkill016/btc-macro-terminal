import type { CandlestickData } from '../../types';
import { overviewDailyCloses } from './overviewDailyCloses';

export const DAY = 86_400_000;
export const WINDOW = 200;

// The public snapshot's score_calibration_note uses these cutoffs. Display only.
export function valuationBand(score: number | null) {
  if (score == null || !Number.isFinite(score) || score < 0 || score > 100) return null;
  return score >= 80 ? 'deep' : score >= 60 ? 'discount' : score >= 40 ? 'neutral' : 'hot';
}

// The offline audit calls this exact function at each origin. Both averages include
// the respective close. No trade, intraday tick or estimated on-chain field is used.
export function cyclePriceState(closes: readonly number[], i = closes.length - 1) {
  if (!Number.isInteger(i) || i < WINDOW || i >= closes.length) return null;
  let sum = 0, logs = 0;
  for (let j = i - WINDOW; j <= i; j++) {
    if (!Number.isFinite(closes[j]) || closes[j] <= 0) return null;
    if (j < i) sum += closes[j];
    if (j > i - WINDOW) logs += Math.log(closes[j]);
  }
  const previous = sum / WINDOW;
  const average = (sum - closes[i - WINDOW] + closes[i]) / WINDOW;
  const above = closes[i] > average;
  const wasAbove = closes[i - 1] > previous;
  const state = above ? wasAbove ? 'above' : 'reclaim' : wasAbove ? 'lost' : 'below';
  const basis = Math.exp(logs / WINDOW);
  const basisGap = 100 * (closes[i] / basis - 1);
  return { state, average, basisGap: Math.abs(basisGap) < 1e-10 ? 0 : basisGap, gapPct: 100 * (closes[i] / average - 1) } as const;
}

export function closedCycleTrend(bars: CandlestickData[], now: number) {
  const { points, source } = overviewDailyCloses(bars, now, WINDOW + 1);
  const last = points[points.length - 1];
  const date = last?.time ?? null;
  const stale = !!date && date !== new Date(now - DAY).toISOString().slice(0, 10);
  const measure = cyclePriceState(points.map(p => p.close));
  const hasReceipt = points.every(p => p.receivedAt != null);
  // Archive bars may explain a past reading but can never confirm a live turn.
  return { date, source, stale, count: points.length, measure: !stale && hasReceipt ? measure : null };
}

import { calculatePowerLawFairValue, computeMonotonic200WMAFromWeeklyCloses,
  getDaysSinceGenesis, scoreCycleComponents } from '../src/domain/quant/sharedCoreMath';
import { DAY, cyclePriceState, valuationBand } from '../src/features/overview/cycleSignals';
import { iso, type Daily, type Release } from './cycleSources';

export interface Panel {
  price: Daily; tmm: Daily; realized: Daily; fear: Daily; issuance: Daily; hash: Daily;
  profit: Daily; releases: Release[];
}

export const FIRST = '2018-02-09', LAST = '2026-11-07';
const mean = (xs: number[]) => xs.reduce((a,b) => a+b, 0) / xs.length;

export function trailing(series: Daily, end: number, n: number) {
  const xs: number[] = [];
  for (let i = n-1; i >= 0; i--) {
    const x = series.get(iso(end - i*DAY));
    if (x == null || !Number.isFinite(x) || x <= 0) return null;
    xs.push(x);
  }
  return xs;
}

// H.6 was released during US business hours. Use it only from the next UTC date.
export function knownRelease(releases: Release[], day: string) {
  const eligible = releases.filter(r => r.published < day);
  return eligible[eligible.length - 1];
}

export function minerInputs(panel: Panel, end: number) {
  const issue = trailing(panel.issuance, end, 365);
  const hash = trailing(panel.hash, end, 60);
  if (!issue || !hash) return null;
  const puell = issue[364] / mean(issue);
  const hashRatio = mean(hash.slice(-30)) / mean(hash);
  return { puell, hashRatio, miner: (puell < 1 ? 'low' : 'normal') + (hashRatio >= 1 ? '-firm' : '-weak') };
}

// The project uses a geometric cost basis, a simple weekly average and the
// trailing peak. No 2025 peak, 2026 MA fallback, future weekly close or backfill.
export function reconstruct(panel: Panel, lag: number, last = LAST) {
  if (!Number.isFinite(Date.parse(last)) || iso(Date.parse(last))!==last || last<FIRST)
    throw Error('Invalid historical cutoff');
  if (!Number.isInteger(lag) || lag < 1) throw Error('A completed lag is required');
  if (panel.releases.some((row,i) => row.period >= row.published || !Number.isFinite(row.yoy) ||
      (i > 0 && row.published <= panel.releases[i-1].published))) throw Error('Invalid M2 release sequence');
  const close: number[] = [], weekly: number[] = [];
  const missing: Record<string, number> = {};
  const records = [];
  for (let t = Date.parse('2013-01-01'); t <= Date.parse(last); t += DAY) {
    const day = iso(t), price = panel.price.get(day);
    if (!price || !Number.isFinite(price) || price <= 0) throw Error('Invalid price or date gap at ' + day);
    close.push(price);
    if (new Date(t).getUTCDay() === 0 && close.length >= 7) weekly.push(price);
    if (day < FIRST) continue;
    const end = t - lag * DAY, sourceDay = iso(end);
    const real = panel.realized.get(sourceDay), tmm = panel.tmm.get(sourceDay);
    const fear = panel.fear.get(sourceDay), m2 = knownRelease(panel.releases, day);
    const miners = minerInputs(panel, end);
    if (!real || !tmm || fear == null || !m2 || !miners) {
      for (const [key, value] of Object.entries({ real, tmm, fear, m2, miners })) {
        if (value == null) missing[key] = (missing[key] ?? 0) + 1;
      }
      continue;
    }
    const trend = cyclePriceState(close);
    if (!trend || weekly.length < 200 || close.length < 1461) throw Error('Insufficient price history');
    const window = close.slice(-1461);
    const daysSinceCyclePeak = window.length - 1 - window.indexOf(Math.max(...window));
    const last200 = close.slice(-200);
    const geom200d = Math.round(Math.exp(mean(last200.map(Math.log))));
    const fairValue = calculatePowerLawFairValue(getDaysSinceGenesis(t + DAY - 1));
    const sma200w = computeMonotonic200WMAFromWeeklyCloses(weekly);
    const realized = Math.round(real), trueMean = Math.round(tmm);
    const mvrv = Number((price / realized).toFixed(2)), aviv = Number((price / trueMean).toFixed(2));
    const components = scoreCycleComponents({
      currentPrice: price, geom200d, fairValue, sma200w, realizedPrice: realized, trueMarketMean: trueMean,
      mvrv, avivRatio: aviv, daysSinceCyclePeak, timestampMs: t + DAY - 1,
      ahr999: price / geom200d * (price / fairValue), mayer: price / mean(last200),
      m2YoYPct: m2.yoy, fearGreed: fear,
    });
    const band = valuationBand(components.totalScore);
    if (!band) throw Error('Invalid score');
    // Coverage diagnostic only: BGeometrics profit/loss history is shorter
    // and its original publication timestamps are unavailable.
    const profit = panel.profit.get(sourceDay);
    records.push({
      day, price, sourceDay, m2Published: m2.published, m2Period: m2.period, m2YoY: m2.yoy,
      trend: trend.state, band, score: components.totalScore, exact: components.scoreExact,
      mvrv, aviv, realized, trueMean, fear, daysSinceCyclePeak, geom200d, fairValue, sma200w,
      ...miners, profitCoverage: profit != null,
      contributions: [components.pVal*.25, components.pFloor*.20, components.pCointime*.15,
        components.pMiner*.15, components.pTime*.15, components.pMacro*.10],
    });
  }
  return { records, missing };
}

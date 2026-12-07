import type { CandlestickData } from '../../types';
import { HISTORICAL_DAILY_CANDLES } from '../../data/historicalMultiCycleCandles';
import { computePeriodicXirrPct } from './backtester';
import { get200WFloorAtDate } from './cycleModelMath';

export type AlphaMetric = 'mvrv' | 'mvrv_zscore' | 'fear_greed' | 'price_vs_200wma' | 'nupl';

export interface AlphaCondition {
  id?: string;
  metric: AlphaMetric;
  op: '<' | '<=' | '>' | '>=';
  value: number;
}

export interface AlphaLabConfig {
  boostRules: AlphaCondition[];
  boostMultiplier: number; // e.g. 2.0
  trimRules: AlphaCondition[];
  trimMultiplier: number; // e.g. 0.25
  matchMode: 'ALL' | 'ANY';
  monthlyBudgetUsd: number;
  horizonYears: 1 | 3 | 5;
}

export interface AlphaLabTimelinePoint {
  date: string;
  alphaValue: number;
  flatDcaValue: number;
  sjcGoldValue: number;
  investedUsd: number;
  multiplier: number;
}

export interface AlphaLabResult {
  avgCostUsd: number;
  flatDcaAvgCostUsd: number;
  totalInvestedUsd: number;
  currentValueUsd: number;
  xirrPct: number;
  maxDrawdownPct: number;
  flatDcaValueUsd: number;
  sjcGoldValueUsd: number;
  alphaVsFlatDcaPct: number;
  alphaVsSjcGoldPct: number;
  boostTriggerCount: number;
  trimTriggerCount: number;
  computeMs: number;
  timeline: AlphaLabTimelinePoint[];
}

export const DEFAULT_ALPHA_LAB_CONFIG: AlphaLabConfig = {
  boostRules: [
    { id: 'b_mvrv', metric: 'mvrv', op: '<', value: 1.0 },
    { id: 'b_fng', metric: 'fear_greed', op: '<', value: 25 },
    { id: 'b_200w', metric: 'price_vs_200wma', op: '<', value: 1.0 },
  ],
  boostMultiplier: 2.0,
  trimRules: [
    { id: 't_mvrv', metric: 'mvrv', op: '>', value: 2.5 },
    { id: 't_fng', metric: 'fear_greed', op: '>', value: 75 },
  ],
  trimMultiplier: 0.25,
  matchMode: 'ANY',
  monthlyBudgetUsd: 500,
  horizonYears: 3,
};

const SJC_MONTHLY_VND_M: Record<string, number> = {
  '2021-01': 56.5, '2021-02': 56.3, '2021-03': 54.4, '2021-04': 55.6, '2021-05': 57.4, '2021-06': 56.9,
  '2021-07': 57.3, '2021-08': 57.1, '2021-09': 57.2, '2021-10': 58.3, '2021-11': 60.4, '2021-12': 61.5,
  '2022-01': 62.5, '2022-02': 65.8, '2022-03': 68.6, '2022-04': 69.8, '2022-05': 68.9, '2022-06': 68.5,
  '2022-07': 66.2, '2022-08': 66.8, '2022-09': 66.1, '2022-10': 67.1, '2022-11': 67.3, '2022-12': 67.0,
  '2023-01': 67.4, '2023-02': 66.9, '2023-03': 67.1, '2023-04': 67.2, '2023-05': 67.1, '2023-06': 67.0,
  '2023-07': 67.3, '2023-08': 68.1, '2023-09': 68.9, '2023-10': 70.6, '2023-11': 72.8, '2023-12': 74.5,
  '2024-01': 76.8, '2024-02': 78.9, '2024-03': 81.0, '2024-04': 84.5, '2024-05': 88.8, '2024-06': 76.9,
  '2024-07': 79.0, '2024-08': 81.0, '2024-09': 83.5, '2024-10': 89.0, '2024-11': 85.8, '2024-12': 84.7,
  '2025-01': 88.5, '2025-02': 90.8, '2025-03': 96.2, '2025-04': 102.5, '2025-05': 101.0, '2025-06': 99.8,
  '2025-07': 103.4, '2025-08': 105.2, '2025-09': 108.0, '2025-10': 111.5, '2025-11': 109.2, '2025-12': 110.4,
  '2026-01': 111.8, '2026-02': 113.0, '2026-03': 114.2, '2026-04': 112.9, '2026-05': 113.6, '2026-06': 114.8,
  '2026-07': 115.5, '2026-08': 116.2, '2026-09': 117.0, '2026-10': 118.1, '2026-11': 117.4,
};

function compareCond(lhs: number, op: AlphaCondition['op'], rhs: number): boolean {
  switch (op) {
    case '<':
      return lhs < rhs;
    case '<=':
      return lhs <= rhs;
    case '>':
      return lhs > rhs;
    case '>=':
      return lhs >= rhs;
  }
}

function matchesRuleSet(
  rules: AlphaCondition[],
  matchMode: 'ALL' | 'ANY',
  features: Record<AlphaMetric, number>
): boolean {
  if (!rules || rules.length === 0) return false;
  if (matchMode === 'ALL') {
    return rules.every((r) => compareCond(features[r.metric], r.op, r.value));
  }
  return rules.some((r) => compareCond(features[r.metric], r.op, r.value));
}

/**
 * Runs a fast, strictly causal client-side Alpha Lab Lite DCA backtest over loaded D1/historical candles.
 * Zero external API calls; typically executes in < 5ms.
 */
export function runAlphaLabBacktest(
  config: AlphaLabConfig,
  candles: CandlestickData[] = []
): AlphaLabResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const source = candles && candles.length >= 90 ? candles : HISTORICAL_DAILY_CANDLES;

  // O(N) causal feature extraction across daily bars, keeping first bar of each month
  let rollingLogSum = 0;
  let rollingLogSqSum = 0;
  const win365Logs: number[] = [];
  let rolling90Max = 0;
  let emaRealized = source.length > 0 ? source[0].close * 0.72 : 1000;

  interface MonthlyPointFeatures {
    date: string;
    close: number;
    features: Record<AlphaMetric, number>;
  }

  const monthlyMap = new Map<string, MonthlyPointFeatures>();
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    const close = c.close;
    if (!Number.isFinite(close) || close <= 0) continue;

    const logC = Math.log(Math.max(1, close));
    win365Logs.push(logC);
    rollingLogSum += logC;
    rollingLogSqSum += logC * logC;
    if (win365Logs.length > 365) {
      const oldLog = win365Logs.shift()!;
      rollingLogSum -= oldLog;
      rollingLogSqSum -= oldLog * oldLog;
    }

    // Track 90D peak casually
    if (i % 90 === 0 || close > rolling90Max) {
      let localMax = close;
      const start = Math.max(0, i - 89);
      for (let j = start; j <= i; j++) {
        if (source[j].close > localMax) localMax = source[j].close;
      }
      rolling90Max = localMax;
    }

    emaRealized = emaRealized * 0.996 + close * 0.004;
    const ym = c.time.slice(0, 7);
    if (!monthlyMap.has(ym)) {
      const n = win365Logs.length;
      const meanLog = rollingLogSum / n;
      const varLog = Math.max(0, rollingLogSqSum / n - meanLog * meanLog);
      const stdLog = Math.max(0.12, Math.sqrt(varLog));
      const mvrvZ = (logC - meanLog) / stdLog;

      const sma200w = Math.max(500, get200WFloorAtDate(c.time));
      const costBasisEst = Math.max(500, 0.55 * emaRealized + 0.45 * sma200w * 0.85);
      const mvrv = close / costBasisEst;
      const nupl = Math.max(-0.5, Math.min(0.85, (mvrv - 1) / Math.max(0.45, mvrv)));
      const priceVs200wma = close / sma200w;

      // Causal Fear & Greed proxy (5..95) derived from 90D drawdown + MVRV Z
      const drawdownRatio = rolling90Max > 0 ? Math.max(0, (rolling90Max - close) / rolling90Max) : 0;
      const fearGreed = Math.max(
        5,
        Math.min(95, Math.round(55 + mvrvZ * 16 - drawdownRatio * 95))
      );

      monthlyMap.set(ym, {
        date: c.time,
        close,
        features: {
          mvrv,
          mvrv_zscore: mvrvZ,
          fear_greed: fearGreed,
          price_vs_200wma: priceVs200wma,
          nupl,
        },
      });
    }
  }

  const allMonthly = Array.from(monthlyMap.values());
  const monthsTarget = config.horizonYears === 1 ? 12 : config.horizonYears === 5 ? 60 : 36;
  const periodSlice = allMonthly.slice(-monthsTarget);
  const monthlyBudget = Math.max(10, Number(config.monthlyBudgetUsd) || 500);
  const friction = 0.006; // 0.1% spot fee + 0.5% P2P spread matching RealReturnBacktester

  let alphaBtc = 0;
  let alphaInvested = 0;
  let alphaPeak = 0;
  let maxDrawdownPct = 0;
  let boostTriggerCount = 0;
  let trimTriggerCount = 0;

  let flatBtc = 0;
  let flatInvested = 0;

  let sjcUnits = 0;
  const firstYm = periodSlice[0]?.date.slice(0, 7) ?? '2023-01';
  const startSjcVndM = SJC_MONTHLY_VND_M[firstYm] ?? 67.4;

  const alphaDeposits: number[] = [];
  const timeline: AlphaLabTimelinePoint[] = [];

  for (let idx = 0; idx < periodSlice.length; idx++) {
    const pt = periodSlice[idx];
    const isBoost = matchesRuleSet(config.boostRules, config.matchMode, pt.features);
    const isTrim = !isBoost && matchesRuleSet(config.trimRules, config.matchMode, pt.features);

    const mult = isBoost
      ? Math.max(1.0, config.boostMultiplier)
      : isTrim
      ? Math.max(0, config.trimMultiplier)
      : 1.0;

    if (isBoost) boostTriggerCount++;
    if (isTrim) trimTriggerCount++;

    const alphaUsd = monthlyBudget * mult;
    alphaInvested += alphaUsd;
    alphaBtc += (alphaUsd * (1 - friction)) / pt.close;
    alphaDeposits.push(alphaUsd);

    flatInvested += monthlyBudget;
    flatBtc += (monthlyBudget * (1 - friction)) / pt.close;

    const ym = pt.date.slice(0, 7);
    const sjcPriceIndex = SJC_MONTHLY_VND_M[ym] ?? startSjcVndM * Math.pow(1.142, idx / 12);
    sjcUnits += monthlyBudget / Math.max(1, sjcPriceIndex);

    const alphaVal = alphaBtc * pt.close;
    const flatVal = flatBtc * pt.close;
    const sjcVal = sjcUnits * sjcPriceIndex * 0.985; // 1.5% bid-ask

    if (alphaVal > alphaPeak) alphaPeak = alphaVal;
    if (alphaPeak > 0) {
      const dd = ((alphaPeak - alphaVal) / alphaPeak) * 100;
      if (dd > maxDrawdownPct) maxDrawdownPct = dd;
    }

    timeline.push({
      date: pt.date,
      alphaValue: Math.round(alphaVal),
      flatDcaValue: Math.round(flatVal),
      sjcGoldValue: Math.round(sjcVal),
      investedUsd: Math.round(alphaInvested),
      multiplier: Number(mult.toFixed(2)),
    });
  }

  const lastPoint = timeline[timeline.length - 1];
  const currentValueUsd = lastPoint?.alphaValue ?? 0;
  const flatDcaValueUsd = lastPoint?.flatDcaValue ?? 0;
  const sjcGoldValueUsd = lastPoint?.sjcGoldValue ?? 0;

  const avgCostUsd = alphaBtc > 0 ? Math.round(alphaInvested / alphaBtc) : 0;
  const flatDcaAvgCostUsd = flatBtc > 0 ? Math.round(flatInvested / flatBtc) : 0;
  const xirrPct = computePeriodicXirrPct(alphaDeposits, currentValueUsd, 12);

  const alphaRoi = alphaInvested > 0 ? ((currentValueUsd - alphaInvested) / alphaInvested) * 100 : 0;
  const flatRoi = flatInvested > 0 ? ((flatDcaValueUsd - flatInvested) / flatInvested) * 100 : 0;
  const sjcRoi = flatInvested > 0 ? ((sjcGoldValueUsd - flatInvested) / flatInvested) * 100 : 0;

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    avgCostUsd,
    flatDcaAvgCostUsd,
    totalInvestedUsd: Math.round(alphaInvested),
    currentValueUsd,
    xirrPct: Number(xirrPct.toFixed(1)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(1)),
    flatDcaValueUsd,
    sjcGoldValueUsd,
    alphaVsFlatDcaPct: Number((alphaRoi - flatRoi).toFixed(1)),
    alphaVsSjcGoldPct: Number((alphaRoi - sjcRoi).toFixed(1)),
    boostTriggerCount,
    trimTriggerCount,
    computeMs: Number(Math.max(0.1, t1 - t0).toFixed(2)),
    timeline,
  };
}

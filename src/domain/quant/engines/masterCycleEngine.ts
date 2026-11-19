import {
  BinanceRawKline,
  CoinMetricsItem,
  FearAndGreedItem,
  MempoolFees,
} from '../../../types';
import {
  BITCOIN_GENESIS_EPOCH,
  calculatePowerLawAtDate,
  getMonotonic200WMA,
} from '../../../data/historicalSeed';
import {
  calculatePowerLawFairValue,
  computeAhr999PowerLawEstimate,
  detectDynamicCyclePeakMs,
} from '../sharedCoreMath';
import { calculateHistoricalSpotWinrate180D } from '../backtester';
import { CURRENT_GLOBAL_M2_STATS, ETF_AGGREGATE_SUMMARY } from '../../../data/macroEtfData';
import { clamp, safeNum } from './valuationAndVol';
import {
  calculateBottomConfluenceAndDCA,
  calculateDynamicTopAndScaleOut,
  type BottomConfluencePillarBreakdown,
  type MarketSnapshot,
} from './scaleOutAndDesk';

export interface Quant6AxisBreakdown {
  ahr999: {
    rawValue: number;
    score: number;
    weight: number;
    dca200d: number;
    expValuation: number;
    signal: string;
  };
  mvrv: {
    rawValue: number;
    score: number;
    weight: number;
    zScore: number;
    percentile: number;
    signal: string;
  };
  ma200w: {
    rawValue: number;
    score: number;
    weight: number;
    sma200w: number;
    signal: string;
  };
  mayer: {
    rawValue: number;
    score: number;
    weight: number;
    sma200d: number;
    signal: string;
  };
  weeklyRsi: {
    rawValue: number;
    score: number;
    weight: number;
    signal: string;
  };
  sentimentAndFlow: {
    rawValue: number;
    score: number;
    weight: number;
    fngValue: number;
    netSpotDelta7dUsd: number;
    signal: string;
  };
}

export interface MasterCycleScoreResult {
  masterScore: number; // 0.00 - 100.00
  dcaMultiplier: number; // 0.00 - 2.50x exponential gated
  multiplierLabel: string;
  mode: 'AGGRESSIVE_BUY' | 'ENHANCED_DCA' | 'STANDARD_DCA' | 'HODL_PAUSE' | 'SCALE_OUT';
  modeDescriptionVi: string;
  modeDescriptionEn: string;
  axes: Quant6AxisBreakdown;
  radarScores: [number, number, number, number, number, number];
  benchmarkScores: [number, number, number, number, number, number];
  calculatedAt: number;
  capitulationUnlocked?: boolean;
  modAhr999?: number;
  legacyAhr999?: number;
  daysSinceCyclePeak?: number;
  powerLawFairValue?: number;
  trueMarketMean?: number;
  avivRatio?: number;
  bottomPillars?: BottomConfluencePillarBreakdown;
}

export interface NetSpotOrderFlowItem {
  date: string;
  netDeltaUSD: number;
  isPositive: boolean;
  takerBuyQuoteVolume: number;
  totalQuoteVolume: number;
  formattedDelta: string;
}

export interface ScaleOutTranche {
  trancheNumber: number;
  tier?: number;
  percentage: number; // 15, 25, 25, 20
  sellPct?: number;
  triggerPrice: number;
  activationPrice?: number;
  trailingStopPrice?: number;
  mvrvTarget: number;
  mayerTarget: number;
  mode?: 'LIMIT_VALUATION' | 'LIMIT_DIVERGENCE' | 'ONCHAIN_TRAILING_STOP';
  modeBadgeVi?: string;
  modeBadgeEn?: string;
  name?: string;
  ruleText?: string;
  status?: 'WAITING' | 'ARMED_TRAILING' | 'TRIGGERED';
  statusLabelVi?: string;
  statusLabelEn?: string;
  descriptionVi: string;
  descriptionEn: string;
}

export interface IndicatorCrossSignal {
  id: string;
  date: string;
  indicator: string;
  triggerType: 'BUY' | 'SELL' | 'ALERT';
  actionVi: string;
  actionEn: string;
  valueStr: string;
  priceAtSignal: number;
}

/**
 * Derives latest on-chain Realized Price from CoinMetrics (PriceUSD / CapMVRVCur).
 * Never returns spot PriceUSD as realizedPrice.
 */
export function deriveLatestRealizedPrice(
  coinMetrics: CoinMetricsItem[] | undefined | null,
  fallback = 53950
): number {
  if (!coinMetrics || coinMetrics.length === 0) return fallback;
  for (let i = coinMetrics.length - 1; i >= 0; i--) {
    const row = coinMetrics[i];
    if (
      row &&
      Number.isFinite(row.PriceUSD) &&
      row.PriceUSD > 0 &&
      Number.isFinite(row.CapMVRVCur) &&
      row.CapMVRVCur > 0
    ) {
      return Math.round(row.PriceUSD / row.CapMVRVCur);
    }
  }
  return fallback;
}

/**
 * 1. Mod-AHR999 Hoarder Index (Weight: 25%, Power Law Fair Value)
 */
export function calculateAhr999(
  currentPrice: number,
  dailyKlines: BinanceRawKline[],
  timestampMs = Date.now()
): { ahr999: number; legacyAhr999: number; score: number; dca200d: number; expValuation: number } {
  const closes = dailyKlines.map((k) => k.close);
  const lookback200 = closes.slice(-Math.min(closes.length, 200));

  let dca200d = currentPrice * 0.96;
  if (lookback200.length > 0) {
    const sumLog = lookback200.reduce((acc, p) => acc + Math.log(Math.max(p, 1)), 0);
    dca200d = Math.exp(sumLog / lookback200.length);
  }

  const coinAgeDays = Math.max(1, (timestampMs - BITCOIN_GENESIS_EPOCH) / 86400000);
  const expValuation = calculatePowerLawAtDate(coinAgeDays).fairValue;
  const legacyExpValuation = computeAhr999PowerLawEstimate(coinAgeDays);
  const ahr999 = (currentPrice / Math.max(1, dca200d)) * (currentPrice / Math.max(1, expValuation));
  const legacyAhr999 = (currentPrice / Math.max(1, dca200d)) * (currentPrice / Math.max(1, legacyExpValuation));

  const score = clamp(((1.20 - ahr999) / (1.20 - 0.45)) * 100, 0, 100);

  return {
    ahr999: parseFloat(ahr999.toFixed(2)),
    legacyAhr999: parseFloat(legacyAhr999.toFixed(2)),
    score: parseFloat(score.toFixed(2)),
    dca200d: Math.round(dca200d),
    expValuation: Math.round(expValuation),
  };
}

/**
 * 2. MVRV Z-Score / Ratio Percentile (Weight: 25%)
 * Live MVRV reflects live currentPrice / derived on-chain Realized Price.
 */
export function calculateMvrv(
  currentPrice: number,
  coinMetrics: CoinMetricsItem[],
  fallbackRealizedPrice = 53950
): { mvrv: number; score: number; zScore: number; percentile: number } {
  const realizedPrice = deriveLatestRealizedPrice(coinMetrics, fallbackRealizedPrice);
  let mvrv = currentPrice > 0 && realizedPrice > 0 ? currentPrice / realizedPrice : 1.4;
  if (currentPrice <= 0 && coinMetrics && coinMetrics.length > 0) {
    const valid = coinMetrics.filter((item) => item.CapMVRVCur > 0);
    if (valid.length > 0) {
      mvrv = valid[valid.length - 1].CapMVRVCur;
    }
  }

  const series = (coinMetrics || []).map((c) => c.CapMVRVCur).filter((v) => v > 0);
  let mean = 1.65;
  let stdDev = 0.45;
  let percentile = 50;
  if (series.length >= 10) {
    mean = series.reduce((a, b) => a + b, 0) / series.length;
    const variance = series.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / series.length;
    stdDev = Math.max(0.01, Math.sqrt(variance));
    const countBelow = series.filter((v) => v < mvrv).length;
    percentile = (countBelow / series.length) * 100;
  }
  const zScore = parseFloat(((mvrv - mean) / stdDev).toFixed(2));

  // Normalize (0-100):
  // MVRV near 1.0 or below -> 85-100 (Deep Bottom)
  // MVRV > 3.2 -> 0-20 (Euphoria Top)
  let score: number;
  if (mvrv <= 1.0) {
    const t = Math.max(0, Math.min(1, (mvrv - 0.6) / 0.4));
    score = 85 + (1 - t) * 15;
  } else if (mvrv <= 3.2) {
    const t = (mvrv - 1.0) / (3.2 - 1.0);
    score = 85 - t * 65;
  } else {
    const t = Math.min(1, (mvrv - 3.2) / 1.5);
    score = Math.max(0, 20 - t * 20);
  }

  return {
    mvrv: parseFloat(mvrv.toFixed(2)),
    score: parseFloat(clamp(score, 0, 100).toFixed(2)),
    zScore,
    percentile: parseFloat(percentile.toFixed(1)),
  };
}

/**
 * 3. 200-Week Moving Average (200W MA) Distance (Weight: 15%)
 */
export function calculateMa200w(
  currentPrice: number,
  weeklyKlines: BinanceRawKline[]
): { ratio: number; score: number; sma200w: number } {
  const closes = (weeklyKlines || []).map((k) => k.close).filter((c) => Number.isFinite(c) && c > 0);
  let sma200w: number;
  if (closes.length >= 150) {
    const lookback200w = closes.slice(-200);
    sma200w = lookback200w.reduce((a, b) => a + b, 0) / lookback200w.length;
  } else {
    sma200w = getMonotonic200WMA();
  }
  const ratio = currentPrice / Math.max(1, sma200w);

  // Normalize (0-100):
  // Ratio <= 1.0 -> 95-100
  // Ratio >= 3.5 -> 0-15
  let score: number;
  if (ratio <= 1.0) {
    const t = Math.max(0, Math.min(1, (ratio - 0.75) / 0.25));
    score = 95 + (1 - t) * 5;
  } else if (ratio <= 3.5) {
    const t = (ratio - 1.0) / (3.5 - 1.0);
    score = 95 - t * 80;
  } else {
    const t = Math.min(1, (ratio - 3.5) / 1.5);
    score = Math.max(0, 15 - t * 15);
  }

  return {
    ratio: parseFloat(ratio.toFixed(2)),
    score: parseFloat(clamp(score, 0, 100).toFixed(2)),
    sma200w: Math.round(sma200w),
  };
}

/**
 * 4. Mayer Multiple (Weight: 15%)
 */
export function calculateMayer(
  currentPrice: number,
  dailyKlines: BinanceRawKline[]
): { mayer: number; score: number; sma200d: number } {
  const closes = dailyKlines.map((k) => k.close);
  const lookback200d = closes.slice(-Math.min(closes.length, 200));
  const sma200d = lookback200d.length > 0
    ? lookback200d.reduce((a, b) => a + b, 0) / lookback200d.length
    : 73000;
  const mayer = currentPrice / Math.max(1, sma200d);

  // Normalize (0-100):
  // Mayer < 0.8 -> 85-100
  // Mayer > 2.4 -> 0-15
  let score: number;
  if (mayer < 0.8) {
    const t = Math.max(0, Math.min(1, (mayer - 0.5) / 0.3));
    score = 85 + (1 - t) * 15;
  } else if (mayer <= 2.4) {
    const t = (mayer - 0.8) / (2.4 - 0.8);
    score = 85 - t * 70;
  } else {
    const t = Math.min(1, (mayer - 2.4) / 1.2);
    score = Math.max(0, 15 - t * 15);
  }

  return {
    mayer: parseFloat(mayer.toFixed(2)),
    score: parseFloat(clamp(score, 0, 100).toFixed(2)),
    sma200d: Math.round(sma200d),
  };
}

/**
 * 5. Weekly RSI-14 (Weight: 10%)
 */
export function calculateWeeklyRsi14(
  weeklyKlines: BinanceRawKline[]
): { rsi: number; score: number } {
  const closes = weeklyKlines.map((k) => k.close);
  if (closes.length < 15) {
    return { rsi: 48, score: 50 };
  }

  let initialGain = 0;
  let initialLoss = 0;
  for (let i = 1; i <= 14; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) initialGain += diff;
    else initialLoss -= diff;
  }
  let smoothedGain = initialGain / 14;
  let smoothedLoss = initialLoss / 14;

  for (let i = 15; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) {
      smoothedGain = (smoothedGain * 13 + diff) / 14;
      smoothedLoss = (smoothedLoss * 13) / 14;
    } else {
      smoothedGain = (smoothedGain * 13) / 14;
      smoothedLoss = (smoothedLoss * 13 - diff) / 14;
    }
  }

  const rs = smoothedLoss === 0 ? 100 : smoothedGain / smoothedLoss;
  const rsi = parseFloat((100 - 100 / (1 + rs)).toFixed(1));

  // Normalize (0-100):
  // RSI <= 35 -> 90-100
  // RSI >= 80 -> 0-10
  let score: number;
  if (rsi <= 35) {
    const t = Math.max(0, Math.min(1, (rsi - 15) / 20));
    score = 90 + (1 - t) * 10;
  } else if (rsi <= 80) {
    const t = (rsi - 35) / (80 - 35);
    score = 90 - t * 80;
  } else {
    const t = Math.min(1, (rsi - 80) / 15);
    score = Math.max(0, 10 - t * 10);
  }

  return {
    rsi,
    score: parseFloat(clamp(score, 0, 100).toFixed(2)),
  };
}

/**
 * 6. Sentiment & Spot Volume Flow (Weight: 10%)
 */
export function calculateSentimentAndFlow(
  fearAndGreed: FearAndGreedItem[],
  dailyKlines: BinanceRawKline[]
): { score: number; fngValue: number; netSpotDelta7dUsd: number; invertedFng: number } {
  const fngValue = fearAndGreed.length > 0 ? fearAndGreed[0].value : 28;
  const invertedFng = clamp(100 - fngValue, 0, 100);

  const trailing7d = dailyKlines.slice(-7);
  let netSpotDelta7dUsd = 0;
  for (const k of trailing7d) {
    netSpotDelta7dUsd += (2 * k.takerBuyQuoteVolume) - k.quoteVolume;
  }

  const flowNorm = clamp(50 + (netSpotDelta7dUsd / 1_000_000_000) * 45, 0, 100);
  const score = parseFloat(clamp(0.60 * invertedFng + 0.40 * flowNorm, 0, 100).toFixed(2));

  return {
    score,
    fngValue,
    netSpotDelta7dUsd: Math.round(netSpotDelta7dUsd),
    invertedFng,
  };
}

/**
 * Master Cycle Score & Dynamic DCA Multiplier Engine
 */
export function calculateMasterCycleConfluence(
  currentPrice: number,
  dailyKlines: BinanceRawKline[],
  weeklyKlines: BinanceRawKline[],
  coinMetrics: CoinMetricsItem[],
  fearAndGreed: FearAndGreedItem[],
  timestampMs = Date.now(),
  snapshotOverrides?: Partial<MarketSnapshot>
): MasterCycleScoreResult {
  const ahrRes = calculateAhr999(currentPrice, dailyKlines, timestampMs);
  const mvrvRes = calculateMvrv(currentPrice, coinMetrics);
  const ma200wRes = calculateMa200w(currentPrice, weeklyKlines);
  const mayerRes = calculateMayer(currentPrice, dailyKlines);
  const _rsiRes = calculateWeeklyRsi14(weeklyKlines);
  const sentRes = calculateSentimentAndFlow(fearAndGreed, dailyKlines);

  const realizedPrice =
    snapshotOverrides?.realizedPrice ??
    Math.max(10000, Math.round(currentPrice / Math.max(0.25, mvrvRes.mvrv)));
  const trueMarketMean =
    snapshotOverrides?.trueMarketMean ??
    Math.round(0.72 * (realizedPrice * 1.185) + 0.28 * ahrRes.dca200d);
  const avivRatio =
    snapshotOverrides?.avivRatio ??
    Number((currentPrice / Math.max(1000, trueMarketMean)).toFixed(2));
  const dynamicCyclePeakMs = detectDynamicCyclePeakMs(
    dailyKlines.length >= 30 ? dailyKlines : weeklyKlines,
    timestampMs
  );
  const daysSinceCyclePeak =
    snapshotOverrides?.daysSinceCyclePeak ??
    Math.max(0, Math.round((timestampMs - dynamicCyclePeakMs) / 86400000));

  // Derive genuine CoinMetrics Puell Multiple (IssTotUSD / MA365(IssTotUSD)) when available; fallback to MVRV proxy
  const issSeries = (coinMetrics || [])
    .map((cm) => Number((cm as unknown as Record<string, unknown>)?.IssTotUSD))
    .filter((v) => Number.isFinite(v) && v > 0);
  const derivedCoinMetricsPuell =
    issSeries.length >= 60
      ? (() => {
          const tail = issSeries.slice(-365);
          const ma365 = tail.reduce((s, v) => s + v, 0) / tail.length;
          return ma365 > 0 ? clamp(tail[tail.length - 1] / ma365, 0.25, 4.5) : null;
        })()
      : null;
  const proxyPuell = derivedCoinMetricsPuell ?? clamp(mvrvRes.mvrv * 0.706, 0.35, 2.8);
  const supplyProfitProxy = clamp(0.52 + (mvrvRes.mvrv - 1.0) * 0.42, 0.35, 0.99);
  const proxyArk = Number((supplyProfitProxy * 0.414).toFixed(3));
  const proxyLthSopr = currentPrice <= trueMarketMean ? 0.96 : 1.05;
  const macroEtfPositive =
    CURRENT_GLOBAL_M2_STATS.yoyGrowthPct > 0 || ETF_AGGREGATE_SUMMARY.dayNetInflowMillionsUSD > 0
      ? CURRENT_GLOBAL_M2_STATS.yoyGrowthPct
      : -0.5;

  const bottom = calculateBottomConfluenceAndDCA({
    spotPrice: currentPrice,
    dca200d: ahrRes.dca200d,
    powerLawFairValue: ahrRes.expValuation,
    legacyAhr999: ahrRes.legacyAhr999,
    ma200wFloor: ma200wRes.sma200w,
    trueMarketMean,
    realizedPrice,
    avivRatio,
    mvrvRatio: mvrvRes.mvrv,
    puellMultiple: snapshotOverrides?.puellMultiple ?? proxyPuell,
    arkSellerExhaustion: snapshotOverrides?.arkSellerExhaustion ?? proxyArk,
    hashRibbonsRecovery: snapshotOverrides?.hashRibbonsRecovery ?? ma200wRes.ratio <= 1.3,
    daysSinceCyclePeak,
    fearGreedIndex: snapshotOverrides?.fearGreedIndex ?? sentRes.fngValue,
    macrom2YoY: snapshotOverrides?.macrom2YoY ?? macroEtfPositive,
    lthSopr: snapshotOverrides?.lthSopr ?? proxyLthSopr,
    baseDcaBudgetUsd: snapshotOverrides?.baseDcaBudgetUsd ?? 500,
    ...snapshotOverrides,
  });

  const masterScore = bottom.totalScore;
  const dcaMultiplier = bottom.dcaMultiplier;
  const multiplierLabel =
    masterScore < 25 ? 'Scale-Out' : `${dcaMultiplier.toFixed(2)}x`;

  let mode: 'AGGRESSIVE_BUY' | 'ENHANCED_DCA' | 'STANDARD_DCA' | 'HODL_PAUSE' | 'SCALE_OUT';
  let modeDescriptionVi: string;
  let modeDescriptionEn: string;

  if (masterScore >= 80 && bottom.capitulationUnlocked) {
    mode = 'AGGRESSIVE_BUY';
    modeDescriptionVi = `Đáy Chu Kỳ Xác Nhận / Tích Sản Tối Đa (${dcaMultiplier.toFixed(2)}x Ngân Sách)`;
    modeDescriptionEn = `Confirmed Generational Bottom / Aggressive Accumulation (${dcaMultiplier.toFixed(2)}x Budget)`;
  } else if (masterScore >= 60) {
    mode = 'ENHANCED_DCA';
    modeDescriptionVi = bottom.capitulationUnlocked
      ? `Vùng Định Giá Rẻ / Tích Sản Nâng Cao (${dcaMultiplier.toFixed(2)}x Ngân Sách)`
      : `Vùng Tích Sản Giá Tốt • Trần 1.85x Chờ Xác Nhận Đáy (${dcaMultiplier.toFixed(2)}x)`;
    modeDescriptionEn = bottom.capitulationUnlocked
      ? `Undervalued Range / Enhanced Value DCA (${dcaMultiplier.toFixed(2)}x Budget)`
      : `Value Accumulation • Capped 1.85x Above TMM (${dcaMultiplier.toFixed(2)}x)`;
  } else if (masterScore >= 40) {
    mode = 'STANDARD_DCA';
    modeDescriptionVi = `Cân Bằng Chu Kỳ / Tích Sản Chuẩn (${dcaMultiplier.toFixed(2)}x Ngân Sách)`;
    modeDescriptionEn = `Cycle Neutral / Standard DCA (${dcaMultiplier.toFixed(2)}x Budget)`;
  } else if (masterScore >= 25) {
    mode = 'HODL_PAUSE';
    modeDescriptionVi = 'Định Giá Nóng / Tạm Dừng Mua (HODL Chờ Đợi)';
    modeDescriptionEn = 'Overheated Valuation / Pause Buying (HODL)';
  } else {
    mode = 'SCALE_OUT';
    modeDescriptionVi = 'Hưng Phấn Cực Độ / Chốt Lời Từng Phần (Scale-Out 85% / Cold 15%)';
    modeDescriptionEn = 'Cycle Euphoria Top / Dynamic Scale-Out Mode (Sell 85% / Keep 15%)';
  }

  const axes: Quant6AxisBreakdown = {
    ahr999: {
      rawValue: bottom.modAhr999,
      score: bottom.pillars.pVal,
      weight: 0.25,
      dca200d: ahrRes.dca200d,
      expValuation: ahrRes.expValuation,
      signal: bottom.modAhr999 < 0.45 ? 'BUY_MAX' : bottom.modAhr999 <= 1.2 ? 'DCA' : 'SCALE_OUT',
    },
    mvrv: {
      rawValue: mvrvRes.mvrv,
      score: bottom.pillars.pCointime,
      weight: 0.15,
      zScore: mvrvRes.zScore,
      percentile: mvrvRes.percentile,
      signal: avivRatio <= 0.9 ? 'BUY_MAX' : avivRatio <= 1.35 ? 'DCA' : 'SCALE_OUT',
    },
    ma200w: {
      rawValue: ma200wRes.ratio,
      score: bottom.pillars.pFloor,
      weight: 0.20,
      sma200w: ma200wRes.sma200w,
      signal: ma200wRes.ratio <= 1.0 ? 'FLOOR_BUY' : 'ACCUMULATE',
    },
    mayer: {
      rawValue: mayerRes.mayer,
      score: bottom.pillars.pMiner,
      weight: 0.15,
      sma200d: mayerRes.sma200d,
      signal: bottom.pillars.pMiner >= 75 ? 'MINER_EXHAUSTION' : mayerRes.mayer <= 1.8 ? 'NORMAL' : 'EUPHORIA',
    },
    weeklyRsi: {
      rawValue: _rsiRes.rsi,
      score: bottom.pillars.pTime,
      weight: 0.15,
      signal: bottom.pillars.pTime >= 75 ? 'TROUGH_WINDOW' : _rsiRes.rsi >= 75 ? 'OVERBOUGHT' : 'NEUTRAL',
    },
    sentimentAndFlow: {
      rawValue: sentRes.invertedFng,
      score: bottom.pillars.pMacro,
      weight: 0.10,
      fngValue: sentRes.fngValue,
      netSpotDelta7dUsd: sentRes.netSpotDelta7dUsd,
      signal: sentRes.fngValue <= 25 ? 'EXTREME_FEAR_BUY' : 'NEUTRAL',
    },
  };

  const radarScores: [number, number, number, number, number, number] = [
    axes.ahr999.score,
    axes.mvrv.score,
    axes.ma200w.score,
    axes.mayer.score,
    axes.weeklyRsi.score,
    axes.sentimentAndFlow.score,
  ];

  const benchmarkScores: [number, number, number, number, number, number] = [
    85, 88, 90, 82, 85, 80,
  ];

  return {
    masterScore,
    dcaMultiplier,
    multiplierLabel,
    mode,
    modeDescriptionVi,
    modeDescriptionEn,
    axes,
    radarScores,
    benchmarkScores,
    calculatedAt: timestampMs,
    capitulationUnlocked: bottom.capitulationUnlocked,
    modAhr999: bottom.modAhr999,
    legacyAhr999: bottom.legacyAhr999,
    daysSinceCyclePeak,
    powerLawFairValue: ahrRes.expValuation,
    trueMarketMean,
    avivRatio,
    bottomPillars: bottom.pillars,
  };
}

/**
 * 3. Bottom-Left Vertical Bar Chart: Net Daily Spot Order Flow
 * NetSpotDeltaUSD = (2 * takerBuyQuoteVolume) - totalQuoteVolume
 */
export function calculateNetDailySpotOrderFlow(
  dailyKlines: BinanceRawKline[],
  days = 30
): NetSpotOrderFlowItem[] {
  const slice = dailyKlines.slice(-Math.min(dailyKlines.length, days));
  return slice.map((k) => {
    const netDeltaUSD = (2 * k.takerBuyQuoteVolume) - k.quoteVolume;
    const isPositive = netDeltaUSD >= 0;
    const absM = Math.abs(netDeltaUSD) / 1_000_000;
    const formattedDelta = `${isPositive ? '+' : '-'}$${absM.toFixed(1)}M`;
    return {
      date: k.timeStr,
      netDeltaUSD: Math.round(netDeltaUSD),
      isPositive,
      takerBuyQuoteVolume: k.takerBuyQuoteVolume,
      totalQuoteVolume: k.quoteVolume,
      formattedDelta,
    };
  });
}

/**
 * 4. Hero Purple Spline Chart: Daily Closes vs DCA Fair Value Curve
 * Highlights dates where MasterScore >= 75
 */
export function calculateDcaFairValueLine(dailyKlines: BinanceRawKline[]): {
  date: string;
  close: number;
  fairValue: number;
  dca200d: number;
  isBuyZone: boolean;
  score: number;
}[] {
  const n = dailyKlines.length;
  const prefixLog = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefixLog[i + 1] = prefixLog[i] + Math.log(Math.max(dailyKlines[i].close, 1));
  }

  return dailyKlines.map((k, idx) => {
    const coinAgeDays = Math.max(1, (k.openTime - BITCOIN_GENESIS_EPOCH) / 86400000);
    const expValuation = calculatePowerLawAtDate(coinAgeDays).fairValue;

    // Causal rolling 200 daily closes geometric mean [idx - 199 .. idx]
    const startIdx = Math.max(0, idx - 199);
    const winLen = idx - startIdx + 1;
    const sumLog = prefixLog[idx + 1] - prefixLog[startIdx];
    const dca200d = Math.exp(sumLog / winLen);

    const ahr = (k.close / Math.max(1, dca200d)) * (k.close / Math.max(1, expValuation));
    const isBuyZone = ahr <= 0.72 && k.close <= dca200d;

    return {
      date: k.timeStr,
      close: Math.round(k.close),
      fairValue: Math.round(dca200d),
      dca200d: Math.round(dca200d),
      isBuyZone,
      score: ahr <= 0.55 ? 90 : ahr <= 1.2 ? 65 : 35,
    };
  });
}

/**
 * 5. Hybrid 4-Tranche Scale-Out Exit Ladder (Limit T1-2 + Trailing Stop T3-4; 15% Cold Storage)
 */
export function generateScaleOutPlan(
  currentPrice: number,
  realizedPrice = 53950,
  _btcHoldings = 1.0,
  trueMarketMean?: number,
  halvingEpochOffset = 4,
  options?: {
    sth155dVwap?: number;
    high30dPrice?: number;
    peak30dMvrv?: number;
    mvrvRatio?: number;
    avivZScore2Y?: number;
    isNear180dHigh?: boolean;
    aviv60dDelta?: number;
    m2Lagged60dDelta?: number;
    etf30dFlowDelta?: number;
  }
): ScaleOutTranche[] {
  const rPrice = Math.max(10000, realizedPrice);
  const tmm =
    trueMarketMean && trueMarketMean > 0
      ? trueMarketMean
      : Math.round(0.72 * (rPrice * 1.185) + 0.28 * Math.max(rPrice, currentPrice * 0.96));
  const result = calculateDynamicTopAndScaleOut({
    currentPrice,
    realizedPrice: rPrice,
    trueMarketMean: tmm,
    halvingEpochOffset,
    ...options,
  });
  return result.scaleOutPlan;
}

/**
 * 6. Historical Indicator Signals Scanner (Tab 1 Recent Signals)
 */
export function scanRecentIndicatorSignals(
  dailyKlines: BinanceRawKline[],
  _weeklyKlines: BinanceRawKline[],
  fng: FearAndGreedItem[]
): IndicatorCrossSignal[] {
  const signals: IndicatorCrossSignal[] = [];
  const n = dailyKlines.length;
  const closeByDate = new Map<string, number>();
  const prefixClose = new Float64Array(n + 1);
  const prefixLog = new Float64Array(n + 1);

  for (let i = 0; i < n; i++) {
    const close = dailyKlines[i].close;
    prefixClose[i + 1] = prefixClose[i] + close;
    prefixLog[i + 1] = prefixLog[i] + Math.log(Math.max(close, 1));
    if (dailyKlines[i].timeStr) {
      closeByDate.set(dailyKlines[i].timeStr, Math.round(close));
    }
  }
  const latestClose = n > 0 ? Math.round(dailyKlines[n - 1].close) : 75925;

  for (let i = n - 1; i >= Math.max(1, n - 180); i--) {
    const k = dailyKlines[i];
    const prev = dailyKlines[i - 1];
    if (!prev) continue;

    // Causal trailing 200D SMA & geometric mean using prefix sums
    const startIdx = Math.max(0, i - 199);
    const len = i - startIdx + 1;
    const sma200 = (prefixClose[i + 1] - prefixClose[startIdx]) / len;
    const mayer = k.close / Math.max(1, sma200);

    const prevStartIdx = Math.max(0, i - 200);
    const prevLen = i - prevStartIdx;
    const prevSma200 = prevLen > 0 ? (prefixClose[i] - prefixClose[prevStartIdx]) / prevLen : k.close;
    const prevMayer = prev.close / Math.max(1, prevSma200);

    // Canonical Mod-AHR999 calculation (Santostasi Power Law 5.65 SSOT — matches sharedCoreMath & Worker)
    const coinAgeDays = Math.max(1, (k.openTime - BITCOIN_GENESIS_EPOCH) / 86400000);
    const expVal = calculatePowerLawFairValue(coinAgeDays);
    const geom200 = Math.exp((prefixLog[i + 1] - prefixLog[startIdx]) / len);
    const ahr = (k.close / Math.max(1, geom200)) * (k.close / Math.max(1, expVal));

    if (ahr < 0.45 && signals.length < 8) {
      signals.push({
        id: `ahr-${k.timeStr}`,
        date: k.timeStr,
        indicator: 'AHR999 Hoarder Index',
        triggerType: 'BUY',
        actionVi: '+2.5x Mua Tối Đa',
        actionEn: '+2.5x Max Buy',
        valueStr: `AHR999 = ${ahr.toFixed(2)} (<0.45)`,
        priceAtSignal: Math.round(k.close),
      });
    }

    if (mayer < 0.8 && prevMayer >= 0.8 && signals.length < 8) {
      signals.push({
        id: `mayer-${k.timeStr}`,
        date: k.timeStr,
        indicator: 'Bội Số Mayer (200D)',
        triggerType: 'BUY',
        actionVi: '+1.5x Tích Sản Nâng Cao',
        actionEn: '+1.5x Enhanced DCA',
        valueStr: `Mayer = ${mayer.toFixed(2)} (<0.80)`,
        priceAtSignal: Math.round(k.close),
      });
    }

    if (mayer > 2.4 && prevMayer <= 2.4 && signals.length < 8) {
      signals.push({
        id: `mayer-top-${k.timeStr}`,
        date: k.timeStr,
        indicator: 'Bội Số Mayer Quá Nhiệt',
        triggerType: 'SELL',
        actionVi: '-15% Chốt Lời Thoái Vốn',
        actionEn: '-15% Scale-Out Sell',
        valueStr: `Mayer = ${mayer.toFixed(2)} (>2.40)`,
        priceAtSignal: Math.round(k.close),
      });
    }
  }

  // Add Fear & Greed signals with actual historical closing price at date
  if (fng && fng.length > 0) {
    for (const item of fng.slice(0, 10)) {
      if (item.value <= 20 && signals.length < 8) {
        signals.push({
          id: `fng-${item.timeStr}`,
          date: item.timeStr,
          indicator: 'Chỉ Số Sợ Hãi & Tham Lam',
          triggerType: 'BUY',
          actionVi: 'Mua Ngược Tâm Lý Hoảng Loạn',
          actionEn: 'Contrarian Panic Buy',
          valueStr: `F&G = ${item.value} (Sợ Hãi Cực Độ)`,
          priceAtSignal: closeByDate.get(item.timeStr) ?? latestClose,
        });
      }
    }
  }

  // Deduplicate and sort descending by date
  const unique = Array.from(new Map(signals.map((s) => [s.id, s])).values());
  unique.sort((a, b) => b.date.localeCompare(a.date));
  return unique.slice(0, 8);
}

// ==============================================================================
// PURE HOME TERMINAL HELPERS & CONFLUENCE ENGINE (Migrated from src/quantEngine.ts)
// ==============================================================================

export type QuantPillarId =
  | 'ahr999'
  | 'mvrv'
  | 'ma200w'
  | 'mayer'
  | 'weeklyRsi'
  | 'sentiment';

export interface QuantRadarAxisItem {
  pillarId: QuantPillarId;
  axisIndex: number;
  axisLabel: string;
  shortLabel: string;
  score: number;
  weightPct: number;
  benchmark: number;
}

export interface SignalItem {
  pillarId?: QuantPillarId;
  date?: string;
  weight?: string;
  weightLabel?: string;
  weightPct?: number;
  score?: number;
  benchmark?: number;
  formulaHint?: string;
  triggerPrice?: number | string;
  triggerNote?: string;
  indicator: string;
  value?: string;
  subValue?: string;
  price?: number;
  action: string;
  isPositive: boolean;
}

export interface DashboardScaleOutTranche {
  tier: string;
  scoreTrigger: string;
  conditionNote?: string;
  sellPercent: string;
  targetPrice: string;
}

export interface QuantTerminalData {
  isLoading: boolean;
  livePrice: number;
  priceChange24h: number;
  masterScore: number;
  dcaMultiplier: number;
  optimalDcaOrder: number;
  capitulationUnlocked?: boolean;
  trueMarketMean?: number;
  powerLawFairValue?: number;
  avivRatio?: number;
  legacyAhr999?: number;
  daysSinceCyclePeak?: number;
  ahr999: number;
  mvrvRatio: number;
  mvrvPercentile: number;
  mayerMultiple: number;
  ma200w: number;
  rsi14w: number;
  nupl: number;
  fearGreed: number;
  spotWinrate: number;
  realAvg180dReturn?: number;
  formattedAvgReturn?: string;
  networkFeeSatVb: number;
  maxSpotDeltaMillions: number;
  weightedAvgExit?: number;
  splineChartPoints: { date: string; price: number; fairValue: number; isBuyZone: boolean }[];
  allSplineChartPoints?: { date: string; isoDate?: string; time?: string; price: number; fairValue: number; isBuyZone: boolean }[];
  splineSvgPath: string;
  netSpotFlows: { date: string; deltaMillions: number; heightPct: number; isPositive: boolean }[];
  radarScores: {
    ahrScore: number;
    mvrvScore: number;
    ma200wScore: number;
    mayerScore: number;
    rsiScore: number;
    sentimentScore: number;
  };
  radarAxes?: QuantRadarAxisItem[];
  radarSvgPointsLive: string;
  radarSvgPointsBenchmark: string;
  recentSignals: SignalItem[];
  scaleOutPlan: DashboardScaleOutTranche[];
  markovRegime?: import('../institutionalQuantEngine').MarketRegime;
  markovRegimeProbPct?: number;
  markovRegimeLabelVi?: string;
  markovRegimeLabelEn?: string;
  markovRegimeToneClass?: string;
  kellyMultiplier?: number;
  payoffRatio?: number;
}

export interface BinanceKlineRaw {
  0: number;
  1: string;
  2: string;
  3: string;
  4: string;
  5: string;
  6: number;
  7: string;
  8: number;
  9: string;
  10: string;
  11: string;
}

export interface DailyCandleParsed {
  time: number;
  dateStr: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  takerBuyQuoteVolume: number;
  netSpotDelta: number;
  fairValue: number;
  dca200d: number;
}

export interface NetSpotOrderItem {
  date: string;
  netDeltaUSD: number;
  isPositive: boolean;
  totalQuoteVol: number;
  takerBuyQuoteVol: number;
  formattedDelta: string;
}

export interface RecentSignalRow {
  id: string;
  date: string;
  indicator: string;
  condition: string;
  price: number;
  action: string;
  badgeType: 'STRONG_BUY' | 'VALUE_BUY' | 'INFLOW' | 'DISTRIBUTION' | 'NEUTRAL';
  scoreImpact: string;
}

export interface QuantConfluenceOutput {
  currentPrice: number;
  change24h: number;
  fngValue: number;
  dca200d: number;
  coinAgeDays: number;
  expValuation: number;
  ahr999: number;
  sma200d: number;
  mayer: number;
  sma200w: number;
  mvrvZProxy: number;
  rsi14w: number;
  ahrScore: number;
  mvrvScore: number;
  mayerScore: number;
  ma200wScore: number;
  rsiScore: number;
  sentimentScore: number;
  masterScore: number;
  dcaMultiplier: number;
  multiplierLabel: string;
  modeLabelVi: string;
  modeLabelEn: string;
  optimalDcaAmount: number;
  spotWinrate: number;
  dailyCloses60: { date: string; close: number; fairValue: number }[];
  netSpotFlow24: NetSpotOrderItem[];
  radarPolygonPoints: string;
  benchmarkPolygonPoints: string;
  radarScores: [number, number, number, number, number, number];
  recentSignals: RecentSignalRow[];
  isLoaded: boolean;
  isLiveWsConnected: boolean;
  lastUpdated: number;
}

/**
 * Wilder RSI-14 pure implementation.
 */
export function calculateRSI(closes: number[], period = 14): number {
  if (closes.length <= period) return 50;
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return clamp(100 - 100 / (1 + rs), 0, 100);
}

export function calculateWilderRSI(closes: number[], period = 14): number {
  return calculateRSI(closes, period);
}

export function formatDeltaUsd(val: number): string {
  const abs = Math.abs(val);
  const sign = val >= 0 ? '+' : '-';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(0)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function generateSmoothSvgPath(values: number[], width = 600, height = 200): string {
  if (!values.length) return `M 0,${height / 2} L ${width},${height / 2}`;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const pad = 16;

  const pts = values.map((v, idx) => {
    const x = (idx / Math.max(1, values.length - 1)) * width;
    const y = height - pad - ((v - min) / range) * (height - pad * 2);
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });

  return pts.reduce((acc, pt, i, a) => {
    if (i === 0) return `M ${pt[0]},${pt[1]}`;
    const prev = a[i - 1];
    const cx1 = Number((prev[0] + (pt[0] - prev[0]) / 2).toFixed(1));
    const cy1 = prev[1];
    const cx2 = cx1;
    const cy2 = pt[1];
    return `${acc} C ${cx1},${cy1} ${cx2},${cy2} ${pt[0]},${pt[1]}`;
  }, '');
}

export function generateHexagonPoints(scores6: number[], cx = 100, cy = 100, maxRadius = 75): string {
  return scores6
    .map((score, i) => {
      const angle = (Math.PI / 3) * i - Math.PI / 2;
      const r = (clamp(score, 10, 100) / 100) * maxRadius;
      const x = (cx + r * Math.cos(angle)).toFixed(1);
      const y = (cy + r * Math.sin(angle)).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
}

export function buildHexagonRadarPoints(
  scores: number[],
  cx = 160,
  cy = 125,
  maxR = 90
): string {
  return scores
    .map((score, i) => {
      const angle = -Math.PI / 2 + (i * 2 * Math.PI) / 6;
      const normalizedScore = clamp(score, 10, 100) / 100;
      const r = maxR * normalizedScore;
      const x = Math.round(cx + r * Math.cos(angle));
      const y = Math.round(cy + r * Math.sin(angle));
      return `${x},${y}`;
    })
    .join(' ');
}

/**
 * Pure quantitative confluence computation from Binance Spot/Weekly raw klines.
 * Fixes 200W MA partial-sample distortion, sentiment blending with net spot flow,
 * causal rolling DCA 200D curve in dailyCloses60, and real causal 180D spot winrate.
 */
export function computeQuantMetrics(
  dailyKlinesRaw: BinanceKlineRaw[],
  weeklyKlinesRaw: BinanceKlineRaw[],
  fngValue: number,
  currentPriceOverride?: number,
  baseBudgetUSD = 500,
  timestampMs = Date.now(),
  spotWinrateOverride?: number
): QuantConfluenceOutput {
  const dailyCloses: number[] = [];
  const parsedDailies: DailyCandleParsed[] = [];
  const n = dailyKlinesRaw.length;
  const prefixLog = new Float64Array(n + 1);

  for (let i = 0; i < n; i++) {
    const k = dailyKlinesRaw[i];
    const c = safeNum(k[4]);
    const o = safeNum(k[1]);
    const h = safeNum(k[2]);
    const l = safeNum(k[3]);
    const vol = safeNum(k[5]);
    const quoteVol = safeNum(k[7]);
    const takerBuyQuoteVol = safeNum(k[10]);
    const netDelta = 2 * takerBuyQuoteVol - quoteVol;

    dailyCloses.push(c);
    prefixLog[i + 1] = prefixLog[i] + Math.log(Math.max(1, c));

    const startIdx = Math.max(0, i - 199);
    const rollingDca200d = Math.exp((prefixLog[i + 1] - prefixLog[startIdx]) / (i - startIdx + 1));

    const dObj = new Date(Number(k[0]));
    const dateStr = `${dObj.getUTCDate().toString().padStart(2, '0')}/${(dObj.getUTCMonth() + 1).toString().padStart(2, '0')}`;

    parsedDailies.push({
      time: Number(k[0]),
      dateStr,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: vol,
      quoteVolume: quoteVol,
      takerBuyQuoteVolume: takerBuyQuoteVol,
      netSpotDelta: netDelta,
      fairValue: Number(rollingDca200d.toFixed(0)),
      dca200d: Number(rollingDca200d.toFixed(0)),
    });
  }

  const weeklyCloses: number[] = [];
  for (let i = 0; i < weeklyKlinesRaw.length; i++) {
    const wc = safeNum(weeklyKlinesRaw[i][4]);
    if (wc > 0) weeklyCloses.push(wc);
  }

  const latestDailyClose = dailyCloses.length > 0 ? dailyCloses[dailyCloses.length - 1] : 68000;
  const currentPrice = currentPriceOverride && currentPriceOverride > 0 ? currentPriceOverride : latestDailyClose;
  const prevPrice = dailyCloses.length > 1 ? dailyCloses[dailyCloses.length - 2] : currentPrice;
  const change24h = prevPrice > 0 ? ((currentPrice - prevPrice) / prevPrice) * 100 : 0;

  const last200Daily = dailyCloses.slice(-200);
  const count200 = Math.max(1, last200Daily.length);
  const logSum = last200Daily.reduce((acc, p) => acc + Math.log(Math.max(1, p)), 0);
  const dca200d = Math.exp(logSum / count200);

  const coinAgeDays = Math.max(1, (timestampMs - BITCOIN_GENESIS_EPOCH) / 86400000);
  const expValuation = calculatePowerLawAtDate(coinAgeDays).fairValue;
  const ahr999 = (currentPrice / Math.max(1, dca200d)) * (currentPrice / Math.max(1, expValuation));

  const sma200d = last200Daily.reduce((acc, p) => acc + p, 0) / count200;
  const mayer = currentPrice / Math.max(1, sma200d);

  const sma200w = weeklyCloses.length >= 150
    ? (() => {
        const last200W = weeklyCloses.slice(-200);
        return last200W.reduce((acc, p) => acc + p, 0) / last200W.length;
      })()
    : getMonotonic200WMA();

  const mvrvZProxy = (currentPrice - sma200w) / Math.max(1, sma200d * 0.45);
  const rsi14w = calculateRSI(weeklyCloses, 14);

  const ahrScore = clamp(((1.20 - ahr999) / (1.20 - 0.45)) * 100, 0, 100);
  const mvrvScore = clamp(100 - (mvrvZProxy / 4.0) * 100, 0, 100);
  const mayerScore = clamp(100 - ((mayer - 0.6) / 1.8) * 100, 0, 100);
  const ma200wScore = clamp(100 - (((currentPrice / Math.max(1, sma200w)) - 1) / 2.5) * 100, 0, 100);
  const rsiScore = clamp(100 - ((rsi14w - 30) / 50) * 100, 0, 100);

  // Blend contrarian Fear & Greed (60%) with trailing 7D Binance net spot order flow (40%)
  const trailing7d = parsedDailies.slice(-7);
  const netSpotDelta7dUsd = trailing7d.reduce((acc, d) => acc + d.netSpotDelta, 0);
  const invertedFng = clamp(100 - fngValue, 0, 100);
  const flowNorm = clamp(50 + (netSpotDelta7dUsd / 1_000_000_000) * 45, 0, 100);
  const sentimentScore = clamp(0.60 * invertedFng + 0.40 * flowNorm, 0, 100);

  const rawMaster = (
    ahrScore * 0.25 +
    mvrvScore * 0.25 +
    mayerScore * 0.15 +
    ma200wScore * 0.15 +
    rsiScore * 0.10 +
    sentimentScore * 0.10
  );
  const masterScore = Number(clamp(rawMaster, 0, 100).toFixed(2));

  let dcaMultiplier = 0;
  let multiplierLabel = '0.0x';
  let modeLabelVi = 'Chờ Đợi / Thoái Vốn Từng Phần';
  let modeLabelEn = 'Wait / Scale Out';

  if (masterScore >= 80) {
    dcaMultiplier = 2.5;
    multiplierLabel = '2.5x';
    modeLabelVi = 'Đáy Chu Kỳ / Tích Sản Tối Đa (2.5x Ngân Sách)';
    modeLabelEn = 'Cycle Bottom / Max Aggressive Accumulation (2.5x)';
  } else if (masterScore >= 60) {
    dcaMultiplier = 1.5;
    multiplierLabel = '1.5x';
    modeLabelVi = 'Vùng Tích Luỹ Rẻ / Gia Tăng Vị Thế (1.5x Ngân Sách)';
    modeLabelEn = 'Value Accumulation Zone / Accelerated DCA (1.5x)';
  } else if (masterScore >= 45) {
    dcaMultiplier = 1.0;
    multiplierLabel = '1.0x';
    modeLabelVi = 'DCA Định Kỳ Tiêu Chuẩn (1.0x Ngân Sách)';
    modeLabelEn = 'Standard Neutral DCA (1.0x)';
  }

  const optimalDcaAmount = Math.round(baseBudgetUSD * dcaMultiplier);
  const spotWinrate = spotWinrateOverride !== undefined && Number.isFinite(spotWinrateOverride)
    ? Number(clamp(spotWinrateOverride, 0, 100).toFixed(1))
    : calculateHistoricalSpotWinrate180D(
        parsedDailies.map((d) => ({ openTime: d.time, close: d.close, timeStr: d.dateStr }))
      ).winRatePercent;

  const recent60 = parsedDailies.slice(-60);
  const dailyCloses60 = recent60.map((d) => ({
    date: d.dateStr,
    close: d.close,
    fairValue: d.fairValue,
  }));

  const recent24 = parsedDailies.slice(-24);
  const netSpotFlow24: NetSpotOrderItem[] = recent24.map((d) => ({
    date: d.dateStr,
    netDeltaUSD: d.netSpotDelta,
    isPositive: d.netSpotDelta >= 0,
    totalQuoteVol: d.quoteVolume,
    takerBuyQuoteVol: d.takerBuyQuoteVolume,
    formattedDelta: formatDeltaUsd(d.netSpotDelta),
  }));

  const radarScores: [number, number, number, number, number, number] = [
    Number(ahrScore.toFixed(2)),
    Number(mvrvScore.toFixed(2)),
    Number(ma200wScore.toFixed(2)),
    Number(mayerScore.toFixed(2)),
    Number(rsiScore.toFixed(2)),
    Number(sentimentScore.toFixed(2)),
  ];

  const radarPolygonPoints = buildHexagonRadarPoints(radarScores, 160, 125, 90);
  const benchmarkPolygonPoints = buildHexagonRadarPoints([88, 92, 90, 85, 84, 82], 160, 125, 90);

  const recentSignals: RecentSignalRow[] = [
    {
      id: 'sig-ahr',
      date: recent60.length > 0 ? recent60[recent60.length - 1].dateStr : '12/11',
      indicator: 'AHR999 Hoarder',
      condition: `AHR999 (${ahr999.toFixed(2)}) < 0.45`,
      price: currentPrice,
      action: ahr999 < 0.45 ? '+2.5x MUA GOM' : ahr999 < 1.2 ? '+1.0x DCA' : 'HODL',
      badgeType: ahr999 < 0.45 ? 'STRONG_BUY' : ahr999 < 1.2 ? 'VALUE_BUY' : 'NEUTRAL',
      scoreImpact: '+25 pts',
    },
    {
      id: 'sig-master',
      date: recent60.length > 0 ? recent60[recent60.length - 1].dateStr : '12/11',
      indicator: 'Hội Tụ Chu Kỳ Spot',
      condition: `Confluence ${masterScore.toFixed(0)}/100`,
      price: currentPrice,
      action: dcaMultiplier >= 2.0 ? '2.5x TÍCH SẢN' : dcaMultiplier >= 1.5 ? '1.5x TÍCH SẢN' : '1.0x DCA',
      badgeType: 'STRONG_BUY',
      scoreImpact: `${masterScore.toFixed(0)}/100`,
    },
    {
      id: 'sig-master-prev',
      date: recent60.length > 1 ? recent60[recent60.length - 2].dateStr : '11/11',
      indicator: 'Hội Tụ Chu Kỳ Spot',
      condition: `Confluence ${masterScore.toFixed(0)}/100`,
      price: dailyCloses.length > 1 ? dailyCloses[dailyCloses.length - 2] : currentPrice,
      action: dcaMultiplier >= 2.0 ? '2.5x TÍCH SẢN' : '1.5x TÍCH SẢN',
      badgeType: 'STRONG_BUY',
      scoreImpact: `${masterScore.toFixed(0)}/100`,
    },
    {
      id: 'sig-cvd-1',
      date: netSpotFlow24.length > 1 ? netSpotFlow24[netSpotFlow24.length - 2].date : '10/11',
      indicator: 'Binance Spot CVD',
      condition: `Mua chủ động ${netSpotFlow24.length > 1 ? netSpotFlow24[netSpotFlow24.length - 2].formattedDelta : '+$35.4M'}`,
      price: dailyCloses.length > 2 ? dailyCloses[dailyCloses.length - 3] : currentPrice,
      action: (netSpotFlow24.length > 1 ? netSpotFlow24[netSpotFlow24.length - 2].isPositive : true) ? 'CÁ VOI HẤP THỤ' : 'ÁP LỰC BÁN',
      badgeType: (netSpotFlow24.length > 1 ? netSpotFlow24[netSpotFlow24.length - 2].isPositive : true) ? 'INFLOW' : 'DISTRIBUTION',
      scoreImpact: '+10 pts',
    },
    {
      id: 'sig-cvd-2',
      date: netSpotFlow24.length > 2 ? netSpotFlow24[netSpotFlow24.length - 3].date : '09/11',
      indicator: 'Binance Spot CVD',
      condition: `Mua chủ động ${netSpotFlow24.length > 2 ? netSpotFlow24[netSpotFlow24.length - 3].formattedDelta : '+$124.3M'}`,
      price: dailyCloses.length > 3 ? dailyCloses[dailyCloses.length - 4] : currentPrice,
      action: (netSpotFlow24.length > 2 ? netSpotFlow24[netSpotFlow24.length - 3].isPositive : true) ? 'CÁ VOI HẤP THỤ' : 'ÁP LỰC BÁN',
      badgeType: (netSpotFlow24.length > 2 ? netSpotFlow24[netSpotFlow24.length - 3].isPositive : true) ? 'INFLOW' : 'DISTRIBUTION',
      scoreImpact: '+10 pts',
    },
    {
      id: 'sig-master-prev2',
      date: recent60.length > 3 ? recent60[recent60.length - 4].dateStr : '08/11',
      indicator: 'Hội Tụ Chu Kỳ Spot',
      condition: `Confluence ${masterScore.toFixed(0)}/100`,
      price: dailyCloses.length > 4 ? dailyCloses[dailyCloses.length - 5] : currentPrice,
      action: dcaMultiplier >= 2.0 ? '2.5x TÍCH SẢN' : '1.5x TÍCH SẢN',
      badgeType: 'STRONG_BUY',
      scoreImpact: `${masterScore.toFixed(0)}/100`,
    },
  ];

  return {
    currentPrice,
    change24h: Number(change24h.toFixed(2)),
    fngValue,
    dca200d: Number(dca200d.toFixed(0)),
    coinAgeDays: Math.round(coinAgeDays),
    expValuation: Number(expValuation.toFixed(0)),
    ahr999: Number(ahr999.toFixed(2)),
    sma200d: Number(sma200d.toFixed(0)),
    mayer: Number(mayer.toFixed(2)),
    sma200w: Number(sma200w.toFixed(0)),
    mvrvZProxy: Number(mvrvZProxy.toFixed(2)),
    rsi14w: Number(rsi14w.toFixed(1)),
    ahrScore: radarScores[0],
    mvrvScore: radarScores[1],
    mayerScore: radarScores[3],
    ma200wScore: radarScores[2],
    rsiScore: radarScores[4],
    sentimentScore: radarScores[5],
    masterScore,
    dcaMultiplier,
    multiplierLabel,
    modeLabelVi,
    modeLabelEn,
    optimalDcaAmount,
    spotWinrate,
    dailyCloses60,
    netSpotFlow24,
    radarPolygonPoints,
    benchmarkPolygonPoints,
    radarScores,
    recentSignals,
    isLoaded: true,
    isLiveWsConnected: true,
    lastUpdated: timestampMs,
  };
}

export {
  detectMarkovRegime,
  generateOrnsteinUhlenbeckCone,
  generateOrnsteinUhlenbeckConeSeries,
  calculateInstitutionalCommandDesk,
  formatMarkovRegimeBadge,
  buildDefaultInstitutionalInput,
  computeInstitutionalStrategyTearsheet,
  computeUnifiedOiZScore,
} from '../institutionalQuantEngine';

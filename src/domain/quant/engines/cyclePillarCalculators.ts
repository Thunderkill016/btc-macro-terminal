import type {
  BinanceRawKline,
  CoinMetricsItem,
  FearAndGreedItem,
} from '../../../types';
import {
  BITCOIN_GENESIS_EPOCH,
  calculatePowerLawAtDate,
  getMonotonic200WMA,
} from '../../../data/historicalSeed';
import {
  computeAhr999PowerLawEstimate,
  detectDynamicCyclePeakMs,
} from '../sharedCoreMath';
import { CURRENT_GLOBAL_M2_STATS, ETF_AGGREGATE_SUMMARY } from '../../../data/macroEtfData';
import { clamp } from './valuationAndVol';
import {
  calculateBottomConfluenceAndDCA,
  type MarketSnapshot,
} from './scaleOutAndDesk';
import type {
  MasterCycleScoreResult,
  Quant6AxisBreakdown,
} from './masterCycleTypes';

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

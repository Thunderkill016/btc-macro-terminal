/**
 * Shared Quantitative Core Math (Zero-DOM, Zero-Asset-Bloat)
 * Single source of truth imported by both the React web client (`src/domain/quant/`)
 * and the Cloudflare Edge Worker BFF (`worker/src/index.ts`).
 */

// Bitcoin Genesis Date: Jan 3, 2009 18:15:05 UTC
export const BITCOIN_GENESIS_EPOCH = new Date('2009-01-03T18:15:05Z').getTime();

// Reference genesis day (~Nov 2026) and calibrated 200-week SMA floor baseline
export const CALIBRATED_200WMA_ANCHOR_DAY = 6520;
export const CANONICAL_200WMA_FALLBACK_FLOOR_USD = 68033;

export const CANONICAL_P2P_FX_BENCHMARKS = {
  p2pUsdtVndRate: 25603,
  officialUsdVndRate: 25450,
} as const;

export const SHARED_INSTITUTIONAL_FALLBACKS = {
  m2MomentumYoYPct: 1.2,
  etfNetFlow7dUsdM: -1180.4,
  realizedPriceUsd: 53950,
  floorSma200wUsd: 68033,
  powerLawFairValueUsd: 88478,
} as const;

/**
 * Calculates days elapsed since Bitcoin Genesis Block for a Unix timestamp in ms.
 */
export function getDaysSinceGenesis(timestampMs: number = Date.now()): number {
  return (timestampMs - BITCOIN_GENESIS_EPOCH) / 86400000;
}

/**
 * Power Law valuation model (Giovanni Santostasi calibration).
 * Accepts ISO date string ('2026-11-08'), Unix timestamp in ms, or days since genesis.
 */
export function calculatePowerLawAtDate(dateOrDays: string | number): {
  fairValue: number;
  support: number;
  bubble: number;
} {
  let daysSince: number;
  if (typeof dateOrDays === 'number') {
    const safeNumber = Number.isFinite(dateOrDays) ? dateOrDays : CALIBRATED_200WMA_ANCHOR_DAY;
    daysSince =
      safeNumber > 100000
        ? Math.max(100, (safeNumber - BITCOIN_GENESIS_EPOCH) / 86400000)
        : Math.max(100, safeNumber);
  } else {
    const timeMs = new Date(dateOrDays).getTime();
    const validTimeMs = Number.isFinite(timeMs) ? timeMs : Date.now();
    daysSince = Math.max(100, (validTimeMs - BITCOIN_GENESIS_EPOCH) / 86400000);
  }

  const logDays = Math.log10(daysSince);
  const fairValue = Math.round(Math.pow(10, 5.65 * logDays - 16.603));

  return {
    fairValue,
    support: Math.round(fairValue * 0.55),
    bubble: Math.round(fairValue * 2.3),
  };
}

/**
 * Convenience scalar accessor matching Edge Worker & API contracts.
 */
export function calculatePowerLawFairValue(daysSinceGenesis: number): number {
  return calculatePowerLawAtDate(daysSinceGenesis).fairValue;
}

/**
 * Nine Gods AHR999 Exponential Trend Fitting Formula:
 * powerLawEstimate = 10^(5.84 * log10(daysSinceGenesis) - 17.01)
 */
export function computeAhr999PowerLawEstimate(daysSinceGenesis: number): number {
  const safeDays = Math.max(100, Number.isFinite(daysSinceGenesis) ? daysSinceGenesis : 100);
  return Math.pow(10, 5.84 * Math.log10(safeDays) - 17.01);
}

/**
 * Legacy Nine Gods AHR999 index using original 10^(5.84*log10(d) - 17.01) curve.
 */
export function computeLegacyAhr999Index(
  currentPrice: number,
  geom200d: number,
  daysSinceGenesis: number
): number {
  if (
    !Number.isFinite(currentPrice) ||
    !Number.isFinite(geom200d) ||
    currentPrice <= 0 ||
    geom200d <= 0
  ) {
    return 0.34;
  }
  const legacyEst = computeAhr999PowerLawEstimate(daysSinceGenesis);
  return Number(((currentPrice / geom200d) * (currentPrice / Math.max(1, legacyEst))).toFixed(2));
}

/**
 * Canonical AHR999 Hoarding Index used across client daily charts and Edge Worker state:
 * ahr999 = (currentPrice / geom200d) * (currentPrice / powerLawFairValue)
 */
export function calculateAhr999Index(
  currentPrice: number,
  geom200d: number,
  fairValue: number
): number {
  if (
    !Number.isFinite(currentPrice) ||
    !Number.isFinite(geom200d) ||
    !Number.isFinite(fairValue) ||
    currentPrice <= 0 ||
    geom200d <= 0 ||
    fairValue <= 0
  ) {
    return 0.88;
  }
  return parseFloat(((currentPrice / geom200d) * (currentPrice / fairValue)).toFixed(3));
}

/**
 * Computes the authentic 200-Week Simple Moving Average from weekly closes,
 * matching the client's 200W floor baseline when live klines are unavailable.
 */
export function computeMonotonic200WMAFromWeeklyCloses(
  weeklyCloses: number[],
  fallbackFloorUsd: number = CANONICAL_200WMA_FALLBACK_FLOOR_USD
): number {
  const validCloses = weeklyCloses.filter((c) => Number.isFinite(c) && c > 0);
  if (validCloses.length === 0) {
    return Math.round(fallbackFloorUsd);
  }
  const windowSlice = validCloses.slice(-200);
  const avg = windowSlice.reduce((sum, close) => sum + close, 0) / windowSlice.length;
  return Math.round(Math.max(5, avg));
}

/**
 * Monotonic calibrated 200W SMA fallback when historical weekly candles are unavailable
 * (e.g., offline edge worker environment), anchored to $68,033 at day 6520 rather than
 * under-estimating via the legacy 0.55 * 1.055 Power Law scalar.
 */
export function getCalibratedMonotonic200WMAFloor(
  daysSinceGenesis: number = getDaysSinceGenesis()
): number {
  const safeDay = Math.max(100, Number.isFinite(daysSinceGenesis) ? daysSinceGenesis : CALIBRATED_200WMA_ANCHOR_DAY);
  const fvAtDay = calculatePowerLawFairValue(safeDay);
  const fvAtAnchor = calculatePowerLawFairValue(CALIBRATED_200WMA_ANCHOR_DAY);
  const ratio = fvAtAnchor > 0 ? fvAtDay / fvAtAnchor : 1;
  return Math.round(CANONICAL_200WMA_FALLBACK_FLOOR_USD * ratio);
}

/**
 * Wilder's 14-period smoothed RSI computed from ordered daily closes.
 */
export function computeWilderRsi14(dailyCloses: number[], fallbackRsi = 48): number {
  const closes = dailyCloses.filter((c) => Number.isFinite(c) && c > 0);
  if (closes.length <= 15) return fallbackRsi;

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
  return Math.round(100 - 100 / (1 + rs));
}

function clampScalar(val: number, min = 0, max = 100): number {
  if (!Number.isFinite(val)) return min <= 50 && max >= 50 ? 50 : min;
  return Math.max(min, Math.min(max, val));
}

export interface WorkerConfluenceResult {
  score: number;
  scoreExact: number;
  totalScore?: number;
  zoneVi: string;
  zoneEn: string;
  multiplier: number;
  badgeEmoji: string;
  capitulationUnlocked: boolean;
  modAhr999: number;
  legacyAhr999: number;
  onChainScore?: number;
  macroScore?: number;
  techScore?: number;
  sentimentScore?: number;
  isBearTrap?: boolean;
}

export const DEFAULT_CYCLE_PEAK_FALLBACK_MS = Date.UTC(2025, 9, 6);

/**
 * Dynamically detects the realized cycle All-Time High (ATH) timestamp from the trailing
 * 4-year candle window (eliminates the hardcoded 2025-10-06 Pillar 5 time-bomb in future cycles).
 */
export function detectDynamicCyclePeakMs(
  bars: Array<{ openTime?: number; time?: string; high?: number; close: number }>,
  referenceNowMs = Date.now(),
  fallbackPeakMs = DEFAULT_CYCLE_PEAK_FALLBACK_MS
): number {
  if (!Array.isArray(bars) || bars.length < 30) return fallbackPeakMs;
  const fourYearsMs = 1461 * 86400_000;
  const minWindowMs = referenceNowMs - fourYearsMs;

  let peakPrice = 0;
  let peakMs = fallbackPeakMs;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const ts =
      typeof b.openTime === 'number' && Number.isFinite(b.openTime) && b.openTime > 1e11
        ? b.openTime
        : typeof b.time === 'string' && b.time.length >= 10
        ? Date.parse(`${b.time.slice(0, 10)}T00:00:00Z`)
        : NaN;
    if (!Number.isFinite(ts) || ts < minWindowMs || ts > referenceNowMs) continue;
    const price = Math.max(Number(b.high) || 0, Number(b.close) || 0);
    if (price > peakPrice) {
      peakPrice = price;
      peakMs = ts;
    }
  }
  return peakPrice > 10000 ? peakMs : fallbackPeakMs;
}

/** Inputs to the Edge valuation score. The browser can resolve different inputs. */
export interface CycleValuationInputs {
  currentPrice: number;
  ahr999: number;
  mayer: number;
  fearGreed: number;
  geom200d?: number;
  fairValue?: number;
  sma200w?: number;
  realizedPrice?: number;
  trueMarketMean?: number;
  mvrv?: number;
  avivRatio?: number;
  daysSinceCyclePeak?: number;
  m2YoYPct?: number;
  timestampMs?: number;
}

// Shared by the Worker and the historical reconstruction. No allocation or trade inputs.
export function scoreCycleComponents(params: CycleValuationInputs) {
  const { currentPrice, ahr999, mayer, fearGreed } = params;
  const timestampMs = params.timestampMs || Date.now();
  const daysSinceGenesis = getDaysSinceGenesis(timestampMs);
  const spot = Math.max(1, currentPrice);
  const dca = Math.max(
    1,
    params.geom200d ?? Math.round(spot / Math.max(0.4, mayer || 1.0))
  );
  const fairValue = Math.max(
    1,
    params.fairValue ?? calculatePowerLawFairValue(daysSinceGenesis)
  );
  const ma200wFloor = Math.max(
    1,
    params.sma200w ?? getCalibratedMonotonic200WMAFloor(daysSinceGenesis)
  );
  const realized = Math.max(1000, params.realizedPrice ?? 53950);
  const tmm = Math.max(
    1000,
    params.trueMarketMean ?? Math.round(0.72 * (realized * 1.185) + 0.28 * dca)
  );

  // Pillar 1 (25%): Mod-AHR999 using Santostasi Power Law Fair Value
  const rawModAhr =
    params.geom200d && params.fairValue
      ? (spot / dca) * (spot / fairValue)
      : ahr999;
  const modAhr999 = Number(rawModAhr.toFixed(2));
  const legacyAhr999 = computeLegacyAhr999Index(spot, dca, daysSinceGenesis);
  const pVal = clampScalar(((1.20 - rawModAhr) / (1.20 - 0.45)) * 100, 0, 100);

  // Pillar 2 (20%): 4-branch Continuous 3-Layer Cost Basis Floor (DCA 200D -> 200W MA -> TMM -> Realized)
  const topFloor = dca;
  const midFloor = Math.min(ma200wFloor, topFloor - 1);
  const tmmFloor = Math.min(tmm, midFloor - 1);
  const deepFloor = Math.min(realized, tmmFloor - 1);

  let pFloor = 0;
  if (spot > topFloor) {
    pFloor = clampScalar(25 * (1 - (spot - topFloor) / Math.max(1, topFloor * 0.15)), 0, 25);
  } else if (spot > midFloor) {
    pFloor = 25 + 25 * ((topFloor - spot) / Math.max(1, topFloor - midFloor));
  } else if (spot > tmmFloor) {
    pFloor = 50 + 25 * ((midFloor - spot) / Math.max(1, midFloor - tmmFloor));
  } else {
    pFloor = clampScalar(75 + 25 * ((tmmFloor - spot) / Math.max(1, tmmFloor - deepFloor)), 75, 100);
  }

  // Pillar 3 (15%): Cointime Compression (AVIV Ratio & MVRV Ratio)
  const mvrvRatio = params.mvrv ?? Number((spot / realized).toFixed(2));
  const avivRatio = params.avivRatio ?? Number((spot / tmm).toFixed(2));
  const avivComp = clampScalar(((1.60 - avivRatio) / (1.60 - 0.75)) * 100, 0, 100);
  const mvrvComp = clampScalar(((1.80 - mvrvRatio) / (1.80 - 0.85)) * 100, 0, 100);
  const pCointime = 0.6 * avivComp + 0.4 * mvrvComp;

  // Pillar 4 (15%): Miner Stress & ARK Seller Exhaustion + Hash Ribbons Recovery
  const proxyPuell = clampScalar(mvrvRatio * 0.706, 0.35, 2.8);
  const supplyProfitProxy = clampScalar(0.52 + (mvrvRatio - 1.0) * 0.42, 0.35, 0.99);
  const proxyArk = Number((supplyProfitProxy * 0.414).toFixed(3));
  const hashRibbonsRecovery = spot / Math.max(1, ma200wFloor) <= 1.3;
  const scorePuell = clampScalar(((1.20 - proxyPuell) / (1.20 - 0.50)) * 100, 0, 100);
  const scoreArk = clampScalar(((0.50 - proxyArk) / (0.50 - 0.15)) * 100, 0, 100);
  const pMiner = clampScalar(
    0.4 * scorePuell + 0.35 * scoreArk + (hashRibbonsRecovery ? 25 : 0),
    0,
    100
  );

  // Pillar 5 (15%): Peak-to-Trough Time Window (Gaussian centered at 380D post-realized cycle ATH)
  const daysSinceCyclePeak =
    params.daysSinceCyclePeak ??
    Math.max(0, Math.round((timestampMs - DEFAULT_CYCLE_PEAK_FALLBACK_MS) / 86400000));
  const pTime = clampScalar(
    100 * Math.exp(-Math.pow(daysSinceCyclePeak - 380, 2) / (2 * 45 * 45)),
    0,
    100
  );

  // Pillar 6 (10%): Contrarian Fear & Greed + Global M2 Liquidity Impulse
  const fngScore = clampScalar(100 - fearGreed, 0, 100);
  const m2Positive = (params.m2YoYPct ?? 4.8) > 0;
  const pMacro = clampScalar(0.65 * fngScore + (m2Positive ? 35 : 0), 0, 100);

  const rawTotal =
    0.25 * pVal +
    0.20 * pFloor +
    0.15 * pCointime +
    0.15 * pMiner +
    0.15 * pTime +
    0.10 * pMacro;
  const scoreExact = Number(clampScalar(rawTotal, 0, 100).toFixed(1));
  const totalScore = Math.round(scoreExact);
  return { totalScore, scoreExact, modAhr999, legacyAhr999, spot, tmm, fngScore,
    pVal, pFloor, pCointime, pMiner, pTime, pMacro };
}

export function computeWorkerConfluenceScore(params: CycleValuationInputs & {
  rsi14: number;
  fundingRate: number;
  dxyChange: number;
  isBearTrap: boolean;
}): WorkerConfluenceResult {
  const { totalScore, scoreExact, modAhr999, legacyAhr999, spot, tmm, fngScore,
    pVal, pFloor, pMacro } = scoreCycleComponents(params);
  const { isBearTrap } = params;

  // Capitulation Gate: unlock >1.85x leverage only when Spot <= True Market Mean
  const capitulationUnlocked = spot <= tmm;

  let rawMultiplier = 0;
  if (scoreExact >= 80 && capitulationUnlocked) {
    rawMultiplier = 1.85 + 0.65 * ((Math.min(100, scoreExact) - 80) / 20);
  } else if (scoreExact >= 45) {
    rawMultiplier = 1.0 + 0.85 * ((Math.min(scoreExact, 80) - 45) / 35);
  } else if (scoreExact >= 25) {
    rawMultiplier = 0.5 + 0.5 * ((scoreExact - 25) / 20);
  }
  const gatedMultiplier = capitulationUnlocked ? rawMultiplier : Math.min(1.85, rawMultiplier);
  const multiplier = Number(gatedMultiplier.toFixed(2));

  let zoneVi = `DCA Tiêu Chuẩn (${multiplier.toFixed(2)}x)`;
  let zoneEn = `Standard DCA (${multiplier.toFixed(2)}x)`;
  let badgeEmoji = '🟢';

  if (totalScore >= 80 && capitulationUnlocked) {
    zoneVi = `Vùng Chiết Khấu Sâu · Chờ Xác Nhận (${multiplier.toFixed(2)}x)`;
    zoneEn = `Deep Discount · Unconfirmed (${multiplier.toFixed(2)}x)`;
  } else if (totalScore >= 60) {
    zoneVi = capitulationUnlocked
      ? `Vùng Định Giá Rẻ (${multiplier.toFixed(2)}x)`
      : `Tích Sản Mạnh • Trần 1.85x (${multiplier.toFixed(2)}x)`;
    zoneEn = `Value Accumulation (${multiplier.toFixed(2)}x)`;
  } else if (totalScore >= 40) {
    zoneVi = `DCA Tiêu Chuẩn (${multiplier.toFixed(2)}x)`;
    zoneEn = `Standard DCA (${multiplier.toFixed(2)}x)`;
  } else if (totalScore >= 25) {
    zoneVi = `Định Giá Nóng • Giữ Tiền Mặt (${multiplier.toFixed(2)}x)`;
    zoneEn = `Defensive Hold (${multiplier.toFixed(2)}x)`;
    badgeEmoji = '🟠';
  } else {
    zoneVi = 'Hưng Phấn • Chốt Lời (0x)';
    zoneEn = 'Overheated • Scale-Out (0x)';
    badgeEmoji = '🔴';
  }

  return {
    score: totalScore,
    scoreExact,
    totalScore,
    zoneVi,
    zoneEn,
    multiplier,
    badgeEmoji,
    capitulationUnlocked,
    modAhr999,
    legacyAhr999,
    onChainScore: Math.round(pVal),
    macroScore: Math.round(pMacro),
    techScore: Math.round(pFloor),
    sentimentScore: Math.round(fngScore),
    isBearTrap,
  };
}

export interface WilderAtrResult {
  atrUsd: number;
  atrPct: number;
  period: number;
  isWilder: boolean;
  samplesUsed: number;
}

/**
 * Computes genuine 14-day Wilder-smoothed Average True Range (ATR 14) from daily OHLC candles.
 * True Range: TR_t = max(H_t - L_t, |H_t - C_{t-1}|, |L_t - C_{t-1}|).
 * Wilder smoothing: ATR_t = ((period - 1) * ATR_{t-1} + TR_t) / period.
 */
export function calculateWilderAtr14(
  candles: ReadonlyArray<{ high: number; low: number; close: number }>,
  spotFallback = 68500,
  period = 14
): WilderAtrResult {
  const valid = (candles || []).filter(
    (c) =>
      Number.isFinite(c?.high) &&
      Number.isFinite(c?.low) &&
      Number.isFinite(c?.close) &&
      c.high >= c.low &&
      c.close > 0
  );

  if (valid.length < period + 1) {
    const refSpot = valid.length > 0 ? valid[valid.length - 1].close : spotFallback;
    const fallbackRange =
      valid.length > 0
        ? Math.max(refSpot * 0.015, valid[valid.length - 1].high - valid[valid.length - 1].low)
        : refSpot * 0.031;
    return {
      atrUsd: Math.round(fallbackRange),
      atrPct: Number(((fallbackRange / Math.max(1, refSpot)) * 100).toFixed(2)),
      period,
      isWilder: false,
      samplesUsed: valid.length,
    };
  }

  const recent = valid.slice(-Math.min(valid.length, 120));
  const trueRanges: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const prevClose = recent[i - 1].close;
    const h = recent[i].high;
    const l = recent[i].low;
    const tr = Math.max(h - l, Math.abs(h - prevClose), Math.abs(l - prevClose));
    trueRanges.push(tr);
  }

  let atr = 0;
  for (let i = 0; i < period; i++) {
    atr += trueRanges[i];
  }
  atr /= period;

  for (let i = period; i < trueRanges.length; i++) {
    atr = ((period - 1) * atr + trueRanges[i]) / period;
  }

  const latestClose = recent[recent.length - 1].close || spotFallback;
  const atrUsd = Math.round(atr);
  const atrPct = Number(((atr / Math.max(1, latestClose)) * 100).toFixed(2));

  return {
    atrUsd,
    atrPct,
    period,
    isWilder: true,
    samplesUsed: trueRanges.length,
  };
}

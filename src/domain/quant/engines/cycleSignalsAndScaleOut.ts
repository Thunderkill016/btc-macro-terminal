import type { BinanceRawKline, CandlestickData, FearAndGreedItem } from '../../../types';
import {
  BITCOIN_GENESIS_EPOCH,
  calculatePowerLawAtDate,
} from '../../../data/historicalSeed';
import { calculatePowerLawFairValue } from '../sharedCoreMath';
import { clamp } from './valuationAndVol';
import { calculateDynamicTopAndScaleOut } from './scaleOutAndDesk';
import type {
  IndicatorCrossSignal,
  NetSpotOrderFlowItem,
  ScaleOutTranche,
} from './masterCycleTypes';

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

export function candlesToRawKlines(candles: CandlestickData[], limit: number): BinanceRawKline[] {
  return candles.slice(-limit).map((c) => {
    const vol = c.volume ?? 0;
    const openTime = Date.parse(`${c.time}T00:00:00Z`) || 0;
    const quoteVolume = vol * (c.close || 0);
    return {
      openTime,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: vol,
      closeTime: openTime + 86399999,
      quoteVolume,
      trades: 0,
      takerBuyBaseVolume: vol * 0.5,
      takerBuyQuoteVolume: quoteVolume * 0.5,
      timeStr: c.time,
    };
  });
}

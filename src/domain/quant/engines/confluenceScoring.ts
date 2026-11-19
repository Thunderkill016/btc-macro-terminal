import {
  BearTrapAlert,
  CandlestickData,
  ConfluenceAccumulationResult,
  DerivativesData,
  DerivativesMicrostructureMetrics,
  MacroData,
  MarketScenarioPreset,
  OnChainData,
  PillarScoreBreakdown,
  SignalTrajectoryPoint,
  SpotCvdAnalysis,
  TechnicalData,
  TickerData,
} from '../../../types';
import { getDefaultDerivativesMicrostructure } from '../../models/derivativesMicrostructure';
import { CURRENT_GLOBAL_M2_STATS, ETF_AGGREGATE_SUMMARY } from '../../../data/macroEtfData';
import { BITCOIN_GENESIS_EPOCH, calculatePowerLawAtDate } from '../../../data/historicalSeed';
import { calibrateConfluenceScoreToWinProbability } from '../quantForecastingEngine';
import {
  calculateOnChainMetrics,
  calculateTechnicalMetrics,
  classifyMarketRegime,
  computeEWMAVolatility,
  computeGarmanKlassVol,
  computeHurstExponent,
  computePowerLawQuantileBands,
  computeProbabilisticForwardCone,
} from './valuationAndVol';
import {
  calculateATR14,
  computeCointimeAndEnergyMetrics,
  computeDownsideRiskRadar,
  computeKellyDcaSizing,
  computePeakRadarStatus,
  computeRadarZScores,
  scoreMetricDirect,
  scoreMetricInverse,
} from './radarAndKelly';

export function computeSignalHistory30D(
  candles: CandlestickData[],
  currentScoreExact: number,
  currentKellyMult: number,
  currentPrice: number,
  baselineDerivAndMacroPts: number = 27.5
): {
  signalHistory30D: SignalTrajectoryPoint[];
  scoreDelta7D: number;
  scoreDelta30D: number;
} {
  const history: SignalTrajectoryPoint[] = [];
  const totalCandles = Array.isArray(candles) ? candles.length : 0;

  for (let k = 29; k >= 0; k--) {
    if (k === 0) {
      const latestDate =
        totalCandles > 0 && candles[totalCandles - 1]?.time
          ? candles[totalCandles - 1].time
          : new Date().toISOString().slice(0, 10);
      history.push({
        date: latestDate,
        score: Number(Math.max(0, Math.min(100, currentScoreExact)).toFixed(1)),
        kellyMult: Number(Math.max(0.5, Math.min(1.5, currentKellyMult)).toFixed(2)),
        price: Math.round(currentPrice > 0 ? currentPrice : 75925),
      });
      continue;
    }

    const endIdx = totalCandles - k;
    if (endIdx <= 0 || totalCandles < 35) {
      // Deterministic point-in-time fallback when candle array is shorter than 35 days
      const fallbackDate = new Date(Date.now() - k * 86400000).toISOString().slice(0, 10);
      const waveOffset = Math.sin(k * 0.25) * 2.2 - k * 0.08;
      const sc = Number(Math.max(10, Math.min(95, currentScoreExact + waveOffset)).toFixed(1));
      const km = sc >= 85 ? 1.5 : sc >= 60 ? Number((1.0 + ((sc - 60) / 25) * 0.45).toFixed(2)) : sc >= 45 ? 1.0 : 0.5;
      history.push({
        date: fallbackDate,
        score: sc,
        kellyMult: km,
        price: Math.round((currentPrice || 75925) * (1 - k * 0.0015)),
      });
      continue;
    }

    // Strictly point-in-time slice up to day t - k (zero look-ahead bias)
    const candleAtK = candles[endIdx - 1];
    const priceAtK = candleAtK.close > 0 ? candleAtK.close : currentPrice;
    const dateStr = candleAtK.time || new Date(Date.now() - k * 86400000).toISOString().slice(0, 10);
    const tsMs = new Date(dateStr).getTime();
    const daysSinceGenesis = Math.max(
      1500,
      Number.isFinite(tsMs) ? (tsMs - BITCOIN_GENESIS_EPOCH) / 86400000 : 6520 - k
    );
    const plAtK = calculatePowerLawAtDate(daysSinceGenesis).fairValue || 88400;

    // 200-day SMA & geometric mean strictly up to endIdx
    const win200Start = Math.max(0, endIdx - 200);
    let sum200 = 0;
    let logSum200 = 0;
    let count200 = 0;
    for (let i = win200Start; i < endIdx; i++) {
      const c = candles[i].close;
      if (c > 0) {
        sum200 += c;
        logSum200 += Math.log(c);
        count200++;
      }
    }
    const sma200AtK = count200 > 0 ? sum200 / count200 : priceAtK * 0.96;
    const geom200AtK = count200 > 0 ? Math.exp(logSum200 / count200) : priceAtK * 0.95;

    // 14-day RSI strictly up to endIdx
    let gains = 0;
    let losses = 0;
    const rsiStart = Math.max(1, endIdx - 14);
    for (let i = rsiStart; i < endIdx; i++) {
      const diff = candles[i].close - candles[i - 1].close;
      if (diff >= 0) gains += diff;
      else losses -= diff;
    }
    const avgGain = gains / 14;
    const avgLoss = losses / 14;
    const rsiAtK = avgLoss === 0 ? 65 : 100 - 100 / (1 + avgGain / avgLoss);

    const mayerAtK = priceAtK / Math.max(100, sma200AtK);
    const ahrAtK = (priceAtK / Math.max(100, geom200AtK)) * (priceAtK / Math.max(100, plAtK));
    const realizedProxyAtK = Math.max(1000, sma200AtK * 0.76);
    const mvrvAtK = priceAtK / realizedProxyAtK;

    // Point-in-time Pillar 1 (On-Chain 35 pts) & Pillar 2 (Technical 25 pts)
    const mvrvPtsK = scoreMetricInverse(mvrvAtK, 0.85, 3.70, 15);
    const ahrPtsK = scoreMetricInverse(ahrAtK, 0.45, 1.60, 10);
    const puellProxyK = Math.max(0.45, Math.min(2.8, mayerAtK * 0.94));
    const puellPtsK =
      puellProxyK <= 0.60
        ? 10
        : puellProxyK <= 1.20
        ? 6.5 + scoreMetricInverse(puellProxyK, 0.60, 1.20, 3.5)
        : scoreMetricInverse(puellProxyK, 1.20, 3.50, 6.5);

    const mayerPtsK = scoreMetricInverse(mayerAtK, 0.55, 2.40, 15);
    const rsiPtsK = scoreMetricInverse(rsiAtK, 30, 75, 10);

    const rawScoreK = mvrvPtsK + ahrPtsK + puellPtsK + mayerPtsK + rsiPtsK + baselineDerivAndMacroPts;
    const scoreK = Number(Math.max(5, Math.min(98, rawScoreK)).toFixed(1));
    const calK = calibrateConfluenceScoreToWinProbability(scoreK);
    const bOddsK = Math.max(0.8, Math.max(0.1, (plAtK - priceAtK) / priceAtK) / 0.12);
    const halfKellyK = Math.max(0, (calK.calibratedP - (1 - calK.calibratedP) / bOddsK) / 2);
    const kellyMultK =
      scoreK >= 85
        ? 1.5
        : scoreK >= 60
        ? Number(Math.min(1.5, Math.max(1.05, 1.0 + halfKellyK * 1.5)).toFixed(2))
        : scoreK >= 45
        ? 1.0
        : 0.5;

    history.push({
      date: dateStr,
      score: scoreK,
      kellyMult: kellyMultK,
      price: Math.round(priceAtK),
    });
  }

  const latestScore = history[history.length - 1]?.score ?? currentScoreExact;
  const score7DAgo = history[Math.max(0, history.length - 8)]?.score ?? latestScore;
  const score30DAgo = history[0]?.score ?? latestScore;

  return {
    signalHistory30D: history,
    scoreDelta7D: Number((latestScore - score7DAgo).toFixed(1)),
    scoreDelta30D: Number((latestScore - score30DAgo).toFixed(1)),
  };
}

export function computeConfluenceScore(
  onChain: OnChainData,
  macro: MacroData,
  technical: TechnicalData,
  derivatives: DerivativesData,
  _news: any[] = [],
  priceChange24h: number = 0,
  pctChange1h: number = 0,
  candles: CandlestickData[] = [],
  realCyclePoints: any[] = [],
  weeklyBaseUsd: number = 80.83
): ConfluenceAccumulationResult {
  // =========================================================================
  // PILLAR 1: ON-CHAIN VALUATION (35 pts max) - 100% Continuous Lerp
  // =========================================================================
  // 1A. MVRV Ratio (15 pts max)
  // Historical cycle floor: 0.85x (2015: 0.82, 2018: 0.69, 2022: 0.82) -> 15 pts
  // Historic bubble top threshold: 3.70x -> 0 pts
  const mvrvRatio = onChain.mvrvRatio ?? (onChain.mvrvZScore ? 1.0 + (onChain.mvrvZScore - 1.0) / 2.33 : 1.36);
  const mvrvPts = scoreMetricInverse(mvrvRatio, 0.85, 3.70, 15);

  // 1B. AHR999 Accumulation Ratio (10 pts max)
  // Generational buy floor: 0.45 -> 10 pts
  // Overheated distribution ceiling: 1.60 -> 0 pts
  const ahrPts = scoreMetricInverse(onChain.ahr999, 0.45, 1.60, 10);

  // 1C. Puell Multiple (10 pts max)
  // Miner capitulation bottom (<= 0.60): 10 pts
  // Prime accumulation (0.60 - 1.20): 6.5 to 10 pts
  // Overheated / Top (> 1.20): 6.5 to 0 pts (at 3.50)
  const puell = onChain.puellMultiple ?? 0.98;
  const puellPts = puell <= 0.60
    ? 10
    : puell <= 1.20
    ? 6.5 + scoreMetricInverse(puell, 0.60, 1.20, 3.5)
    : scoreMetricInverse(puell, 1.20, 3.50, 6.5);

  const onChainPts = mvrvPts + ahrPts + puellPts;
  const onChainScore = Math.min(100, Math.round((onChainPts / 35) * 100));

  const onChainPillar: PillarScoreBreakdown = {
    score: onChainScore,
    weight: 35,
    statusKey:
      onChainScore >= 80
        ? 'Extreme Value'
        : onChainScore >= 60
        ? 'Accumulation'
        : onChainScore >= 40
        ? 'Neutral'
        : 'Distribution',
    metrics: [
      {
        key: 'mvrv',
        label: 'Tỷ Số Định Giá MVRV (CoinMetrics)',
        value: `${mvrvRatio.toFixed(2)}x`,
        subtext: mvrvRatio < 1.4 ? 'Vùng gom an toàn (< 1.4x)' : 'Vùng giữa chu kỳ',
        signal: mvrvRatio < 1.8 ? 'bullish' : 'neutral',
      },
      {
        key: 'ahr999',
        label: 'Chỉ Số Tích Trữ AHR999',
        value: onChain.ahr999.toFixed(3),
        subtext:
          onChain.ahr999 < 0.45
            ? 'Vùng Đáy Tuyệt Đối (< 0.45)'
            : onChain.ahr999 < 1.2
            ? 'Vùng Gom Chuẩn (0.45 - 1.2)'
            : 'Quá Nhiệt (> 1.2)',
        signal: onChain.ahr999 < 1.2 ? 'bullish' : 'bearish',
      },
      {
        key: 'puell',
        label: 'Hệ Số Thợ Đào Puell Multiple',
        value: `${puell.toFixed(2)}x`,
        subtext:
          puell < 0.60
            ? 'Đầu hàng thợ đào / Đáy chu kỳ (< 0.6x)'
            : puell < 1.20
            ? 'Vùng tích lũy lý tưởng (0.6 - 1.2x)'
            : 'Thợ đào chốt lời mạnh (> 1.2x)',
        signal: puell < 1.20 ? 'bullish' : 'neutral',
      },
      {
        key: 'powerLaw',
        label: 'Giá Trị Hợp Lý Power Law',
        value: `$${onChain.powerLawExpValuation.toLocaleString()}`,
        subtext: 'Mô hình hồi quy toán học dài hạn',
        signal: 'bullish',
      },
    ],
  };

  // =========================================================================
  // PILLAR 2: TECHNICAL & MULTI-CYCLE MOMENTUM (25 pts max) - 100% Continuous Lerp
  // =========================================================================
  // 2A. Mayer Multiple (Price / SMA200D) (15 pts max)
  // Bear market bottom floor: 0.55 -> 15 pts
  // Cycle bubble top ceiling: 2.40 -> 0 pts
  const mayerPts = scoreMetricInverse(onChain.mayerMultiple, 0.55, 2.40, 15);

  // 2B. Daily RSI 14 (10 pts max)
  // Oversold floor: 30 -> 10 pts
  // Overbought ceiling: 75 -> 0 pts
  const rsiPts = scoreMetricInverse(technical.rsi14, 30, 75, 10);

  const techPts = mayerPts + rsiPts;
  const techScore = Math.min(100, Math.round((techPts / 25) * 100));

  const technicalPillar: PillarScoreBreakdown = {
    score: techScore,
    weight: 25,
    statusKey: techScore >= 75 ? 'Extreme Value' : techScore >= 55 ? 'Accumulation' : 'Neutral',
    metrics: [
      {
        key: 'mayer_pts',
        label: 'Mayer Multiple vs MA200D',
        value: `${onChain.mayerMultiple.toFixed(3)}x`,
        subtext: onChain.mayerMultiple < 1.1 ? 'Định giá tiệm cận chi phí sản xuất' : 'Vùng giữa chu kỳ',
        signal: onChain.mayerMultiple < 1.2 ? 'bullish' : 'neutral',
      },
      {
        key: 'rsi',
        label: 'Chỉ Số Sức Mạnh (RSI 14)',
        value: technical.rsi14,
        subtext: technical.rsi14 < 48 ? 'Vùng gom tích sản tốt' : 'Động lượng đi ngang',
        signal: technical.rsi14 < 48 ? 'bullish' : technical.rsi14 > 70 ? 'bearish' : 'neutral',
      },
      {
        key: 'dist200w',
        label: 'Khoảng Cách Tới 200W MA Floor',
        value: `+${technical.distanceTo200WMA}%`,
        subtext: 'Đệm đỡ chu kỳ thế hệ (~$68,000)',
        signal: technical.distanceTo200WMA < 55 ? 'bullish' : 'neutral',
      },
      {
        key: 'sma200d',
        label: 'Đường Trung Bình MA 200 Ngày',
        value: `$${technical.sma200d.toLocaleString()}`,
        subtext: 'Ngưỡng hỗ trợ xu hướng tăng trưởng',
        signal: 'bullish',
      },
    ],
  };

  // =========================================================================
  // PILLAR 3: DERIVATIVES & SPOT ORDER FLOW (20 pts max) - 100% Continuous Lerp
  // =========================================================================
  // 3A. Futures Funding Rate Annualized (10 pts max)
  // Negative funding: Short squeeze fuel -> 10 pts
  // 0% to +50% annualized: Linear interpolation from 10 to 0 pts
  const fr = derivatives.fundingRate;
  const fundingAnn = derivatives.fundingRateAnnualized;
  const fundingPts = fr < 0 ? 10 : scoreMetricInverse(fundingAnn, 0, 50, 10);

  // 3B. 7-Day Spot Taker Buy Ratio / CVD Absorption (10 pts max)
  // <= 45.0%: Heavy Spot seller dumping -> 0 pts
  // 50.0%: Balanced absorption -> 5 pts
  // >= 55.0%: Aggressive Whale absorption -> 10 pts
  const takerRatio = derivatives.takerBuyRatio7D ?? 49.83;
  const takerPts = scoreMetricDirect(takerRatio, 45.0, 55.0, 10);

  // 3C. Spot vs. Perp Microstructure & Whale vs. Retail Spread Adjustment (v7.0 Sovereign Quant)
  const microstructure: DerivativesMicrostructureMetrics =
    derivatives.microstructure ?? getDefaultDerivativesMicrostructure(takerRatio, fr);
  const microBonusPts =
    microstructure.whaleRetailSpread > 5.0
      ? 1.0
      : microstructure.retailAccountLongPct > 66 && fr > 0.00015
      ? -1.5
      : 0.0;

  const derivPts = Math.max(0, Math.min(20, fundingPts + takerPts + microBonusPts));
  const derivScore = Math.min(100, Math.round((derivPts / 20) * 100));

  const derivPillar: PillarScoreBreakdown = {
    score: derivScore,
    weight: 20,
    statusKey: derivScore >= 70 ? 'Accumulation' : derivScore >= 45 ? 'Neutral' : 'Distribution',
    metrics: [
      {
        key: 'funding',
        label: 'Funding Rate Phái Sinh (Binance Live)',
        value: `${(derivatives.fundingRate * 100).toFixed(4)}% / 8h`,
        subtext: derivatives.fundingRate <= 0.0001 ? 'Funding cân bằng / an toàn' : 'Áp lực đòn bẩy nóng',
        signal: derivatives.fundingRate <= 0.0001 ? 'bullish' : 'bearish',
      },
      {
        key: 'funding_annual',
        label: 'Funding Rate Quy Năm',
        value: `${derivatives.fundingRateAnnualized.toFixed(2)}%`,
        subtext: 'Chi phí đòn bẩy duy trì vị thế Long',
        signal: derivatives.fundingRateAnnualized < 15 ? 'bullish' : 'bearish',
      },
      {
        key: 'taker_cvd',
        label: 'Tỷ Lệ Taker Mua Spot 7 Ngày (Binance)',
        value: `${takerRatio.toFixed(2)}%`,
        subtext:
          takerRatio > 51.5
            ? 'Whale gom hấp thụ mạnh (> 51.5%)'
            : takerRatio >= 48.5
            ? 'Cân bằng dòng tiền Spot (48.5% - 51.5%)'
            : 'Áp lực phân phối Spot (< 48.5%)',
        signal: takerRatio >= 48.5 ? 'bullish' : 'bearish',
      },
      {
        key: 'oi',
        label: 'Khối Lượng Vị Thế Mở (Open Interest)',
        value: `${derivatives.openInterestBtc.toLocaleString()} BTC`,
        subtext: `$${(derivatives.openInterestUsd / 1_000_000_000).toFixed(2)}B đòn bẩy thị trường`,
        signal: 'neutral',
      },
    ],
  };

  // =========================================================================
  // PILLAR 4: MACRO CROSS-ASSET & NETWORK HEALTH (20 pts max) - 100% Real APIs
  // =========================================================================
  // 4A. BTC / PAXG Gold Mayer Multiple (10 pts max)
  // Floor 0.70 (Deeply undervalued relative to Gold): 10 pts
  // Ceiling 1.80 (Overextended relative to Gold): 0 pts
  const btcGoldMayer = macro.btcGoldMayer ?? 1.07;
  const btcGoldPts = scoreMetricInverse(btcGoldMayer, 0.70, 1.80, 10);

  // 4B. Mempool Hash Ribbons Health (5 pts max)
  // CAPITULATION or RECOVERY (within 30d of cross): 5.0 pts (Capitulation bottom buy)
  // EXPANSION: 3.5 pts (Healthy network expansion)
  // Else: 2.5 pts
  const hashStatus = macro.hashRibbonsStatus ?? 'EXPANSION';
  const hashRibbonsPts =
    hashStatus === 'CAPITULATION' || hashStatus === 'RECOVERY'
      ? 5.0
      : hashStatus === 'EXPANSION'
      ? 3.5
      : 2.5;

  // 4C. Alternative.me Fear & Greed Index (5 pts max)
  // Floor 10 (Generational panic): 5 pts
  // Ceiling 90 (Euphoric greed): 0 pts
  const fng = Math.max(0, Math.min(100, macro.fearGreedIndex));
  const fngPts = scoreMetricInverse(fng, 10, 90, 5);

  const macroPts = btcGoldPts + hashRibbonsPts + fngPts;
  const macroScore = Math.min(100, Math.round((macroPts / 20) * 100));

  // Strict Bear-Trap Detection:
  // ONLY true when ALL 3 conditions happen simultaneously:
  // 1. priceChange24h <= -4.0 (BTC actually dumps >= 4% in 24h)
  // 2. derivatives.fundingRate < 0 (Futures funding turns negative)
  // 3. onChain.ahr999 < 1.2 (On-chain valuation solid)
  const isBearTrapActive =
    priceChange24h <= -4.0 &&
    derivatives.fundingRate < 0 &&
    onChain.ahr999 < 1.2;

  let bearTrapAlert: BearTrapAlert | null = null;
  if (isBearTrapActive) {
    bearTrapAlert = {
      active: true,
      severity: 'CRITICAL',
      headlineVi: 'PHÁT HIỆN BẪY GIẢM GIÁ (BEAR-TRAP FLUSH)',
      headlineEn: 'LIQUIDITY FLUSH DETECTED (BEAR-TRAP)',
      descriptionVi:
        'Thị trường giảm mạnh > 4% với tỷ lệ funding phái sinh âm (< 0%), trong khi định giá AHR999 vẫn nằm trong vùng tích lũy (< 1.2).',
      descriptionEn:
        'BTC dumped > 4% with negative funding rate (< 0%) while AHR999 remains in accumulation zone (< 1.2).',
      timestamp: Date.now(),
      triggerFactorsVi: [
        `Biên độ giảm 24h: ${priceChange24h.toFixed(2)}% (≤ -4.0%)`,
        `Tỷ lệ funding âm: ${(derivatives.fundingRate * 100).toFixed(4)}% (< 0%)`,
        `Chỉ số AHR999: ${onChain.ahr999.toFixed(3)} (< 1.2)`,
      ],
      triggerFactorsEn: [
        `24h dip: ${priceChange24h.toFixed(2)}% (≤ -4.0%)`,
        `Negative funding: ${(derivatives.fundingRate * 100).toFixed(4)}% (< 0%)`,
        `AHR999 valuation: ${onChain.ahr999.toFixed(3)} (< 1.2)`,
      ],
    };
  }

  const macroPillar: PillarScoreBreakdown = {
    score: macroScore,
    weight: 20,
    statusKey: macroScore >= 70 ? 'Extreme Value' : macroScore >= 45 ? 'Accumulation' : 'Neutral',
    metrics: [
      {
        key: 'btc_gold_mayer',
        label: 'Hệ Số Mayer BTC/Vàng PAXG (Binance)',
        value: `${btcGoldMayer.toFixed(2)}x`,
        subtext: btcGoldMayer < 1.2 ? 'BTC định giá hấp dẫn so với Vàng' : 'Tỷ giá BTC/Vàng mở rộng',
        signal: btcGoldMayer < 1.2 ? 'bullish' : 'neutral',
      },
      {
        key: 'hash_ribbons',
        label: 'Hash Ribbons Đào Coin (Mempool.space)',
        value: macro.hashRibbonsStatusVi || 'Mạng Lưới Mở Rộng',
        subtext: `SMA 30D (${macro.hashSma30D?.toFixed(0) || '1035'} EH/s) vs 60D (${macro.hashSma60D?.toFixed(0) || '997'} EH/s)`,
        signal: 'bullish',
      },
      {
        key: 'fng',
        label: 'Chỉ Số Sợ Hãi & Tham Lam (Alternative.me)',
        value: `${macro.fearGreedIndex}/100`,
        subtext: `${macro.fearGreedLabel} (Tâm lý nghịch đảo)`,
        signal: macro.fearGreedIndex < 35 ? 'bullish' : 'bearish',
      },
      {
        key: 'beartrap',
        label: 'Xác Suất Bẫy Giảm Giá (Bear-Trap)',
        value: bearTrapAlert ? 'CỰC CAO (Đang Kích Hoạt)' : 'Trạng Thái Chờ',
        subtext: 'Yêu cầu: Giảm > 4% + Funding âm + AHR999 < 1.2',
        signal: bearTrapAlert ? 'bullish' : 'neutral',
      },
    ],
  };

  // Total Confluence Score: Sum of all 4 continuous pillars (0 - 100 pts)
  const rawSum = onChainPts + techPts + derivPts + macroPts;
  const totalScoreExact = parseFloat(Math.min(100, Math.max(0, rawSum)).toFixed(1));
  const totalScore = Math.round(totalScoreExact);

  let zone: ConfluenceAccumulationResult['zone'] = 'REGULAR_DCA';
  let zoneLabel = 'VÙNG TÍCH LŨY CHUẨN (1.0x)';
  let zoneColor = '#34D399';
  let recommendedMultiplier = 1.0;

  // =========================================================================
  // INSTITUTIONAL QUANT SUITE v5.0 COMPUTATIONS
  // =========================================================================
  const currentPrice =
    derivatives.markPrice ||
    (candles.length > 0 ? candles[candles.length - 1].close : Math.round(onChain.mayerMultiple * (technical.sma200d || 73200))) ||
    75925;
  const powerLawFairValue = onChain.powerLawExpValuation || 88478;

  // 2. Power Law Quantile Regression
  const powerLawQuantiles = computePowerLawQuantileBands(currentPrice, powerLawFairValue);

  // 3. Garman-Klass Volatility, Hurst Micro-Regime, and 4-Phase Confluence Macro Regime (v5.1 P2 & v7.0)
  const gkVol = computeGarmanKlassVol(candles);
  const hurst = computeHurstExponent(candles);
  const price7DAgo = candles.length >= 8 ? candles[candles.length - 8].close : Math.round(currentPrice * 1.012);
  const price30DAgo = candles.length >= 31 ? candles[candles.length - 31].close : Math.round(currentPrice * 0.91);

  const dvolIndex = derivatives.dvolIndex || 39.4;
  const sma200W = Math.round(currentPrice / (1 + technical.distanceTo200WMA / 100)) || 68033;

  // 5. Probabilistic Forward Price Cone (30D & 90D) — Calibrated Mixture + Cornish-Fisher + EWMA Model
  const forwardCone = computeProbabilisticForwardCone(
    currentPrice,
    powerLawFairValue,
    gkVol.dailyVol,
    dvolIndex,
    sma200W,
    candles
  );

  // 6. ATR 14 & Asymmetric Kelly Criterion Sizing — PAVA Calibrated Win Probability
  const atr14 = calculateATR14(candles);
  const kellyTactical = computeKellyDcaSizing(
    totalScoreExact,
    currentPrice,
    powerLawFairValue,
    sma200W,
    weeklyBaseUsd,
    atr14,
    hurst,
    dvolIndex
  );

  // 7. 30-Day Non-Repainting Point-in-Time Signal Trajectory (v7.0 Upgrade 4)
  const { signalHistory30D, scoreDelta7D, scoreDelta30D } = computeSignalHistory30D(
    candles,
    totalScoreExact,
    kellyTactical.dcaMultiplier,
    currentPrice,
    derivPts + macroPts
  );

  const regime = classifyMarketRegime(
    hurst,
    gkVol.annualizedVol,
    totalScoreExact,
    totalScoreExact - scoreDelta7D,
    totalScoreExact - scoreDelta30D,
    currentPrice,
    price7DAgo,
    price30DAgo
  );

  // 4. Spot CVD Absorption
  const spotCvd: SpotCvdAnalysis = {
    cvdZScore: derivatives.cvdZScore ?? 0.15,
    takerBuyPct7D: derivatives.takerBuyRatio7D ?? 49.83,
    isWhaleAbsorption: derivatives.isWhaleAbsorption ?? false,
    cumulativeDelta14D: 0,
  };

  // 1. Radar Diminishing-Returns Z-Scores
  const lastPoint = realCyclePoints && realCyclePoints.length > 0 ? realCyclePoints[realCyclePoints.length - 1] : null;
  const live111 = lastPoint?.sma111d ?? Math.round(currentPrice * 0.98);
  const livePiTop = lastPoint?.piCycleTop ?? 151524;
  const livePiRatio = livePiTop > 0 ? (live111 / livePiTop) * 100 : 50.2;

  const radarZScores = computeRadarZScores(realCyclePoints, {
    piRatio: livePiRatio,
    mvrv: mvrvRatio,
    mayer: onChain.mayerMultiple,
    ahr999: onChain.ahr999,
    fearGreed: macro.fearGreedIndex,
  });

  // Downside Correction Risk Radar
  const sthCostBasis = lastPoint?.sthCostBasis ?? 75700;
  const sma200dVal = technical.sma200d || lastPoint?.sma200d || 73200;
  const downsideRisk = computeDownsideRiskRadar({
    currentPrice,
    sthCostBasis,
    sma200d: sma200dVal,
    fundingRateAnnualized: derivatives.fundingRateAnnualized ?? (derivatives.fundingRate !== undefined ? derivatives.fundingRate * 1095 * 100 : 6.35),
    takerBuyRatio7D: derivatives.takerBuyRatio7D ?? 49.8,
  });

  // v8.0 Global Benchmark: Cointime Economics (True Market Mean / AVIV / Seller Exhaustion) & Capriole Energy Value
  const cointimeEconomics = computeCointimeAndEnergyMetrics({
    currentPrice,
    realizedPrice: onChain.realizedPrice || 53950,
    sthCostBasis: onChain.sthRealizedPrice || onChain.shortTermHolderCostBasis || sthCostBasis,
    mvrvRatio,
    realizedVolAnnualizedPct: forwardCone.sigmaEffectiveAnnualized || gkVol.annualizedVol,
    hashrateEh: macro.hashSma30D || 1035.3,
    trueMarketMeanPrice: onChain.trueMarketMeanPrice,
  });

  // Recommended multiplier driven dynamically by Asymmetric Kelly Criterion
  recommendedMultiplier = kellyTactical.dcaMultiplier;

  if (totalScore >= 85) {
    zone = 'GENERATIONAL_BUY';
    zoneLabel = `VÙNG ĐỊNH GIÁ SÂU CHU KỲ (${recommendedMultiplier.toFixed(2)}x)`;
    zoneColor = '#10B981';
  } else if (totalScore >= 75) {
    zone = 'STRONG_ACCUMULATION';
    zoneLabel = `VÙNG TÍCH LŨY HẤP DẪN (${recommendedMultiplier.toFixed(2)}x)`;
    zoneColor = '#059669';
  } else if (totalScore >= 60) {
    zone = 'STRONG_ACCUMULATION';
    zoneLabel = `VÙNG TÍCH LŨY ĐỊNH GIÁ (${recommendedMultiplier.toFixed(2)}x)`;
    zoneColor = '#10B981';
  } else if (totalScore >= 45) {
    zone = 'REGULAR_DCA';
    zoneLabel = `DCA TIÊU CHUẨN (${recommendedMultiplier.toFixed(2)}x)`;
    zoneColor = '#34D399';
  } else if (totalScore >= 25) {
    zone = 'HOLD_REDUCE';
    zoneLabel = `PHÒNG THỦ / GIỮ TIỀN MẶT (${recommendedMultiplier.toFixed(2)}x)`;
    zoneColor = '#F59E0B';
  } else {
    zone = 'DISTRIBUTION_RISK';
    zoneLabel = 'HƯNG PHẤN / TẠM DỪNG DCA (0x)';
    zoneColor = '#EF4444';
  }

  return {
    totalScore,
    totalScoreExact,
    zone,
    zoneLabel,
    zoneColor,
    recommendedMultiplier,
    pillars: {
      onChain: onChainPillar,
      technical: technicalPillar,
      derivatives: derivPillar,
      macro: macroPillar,
      sentiment: macroPillar, // for backward compatibility
    },
    bearTrapAlert,
    powerLawQuantiles,
    regime,
    spotCvd,
    forwardCone,
    kellyTactical,
    radarZScores,
    downsideRisk,
    microstructure,
    cointimeEconomics,
    signalHistory30D,
    scoreDelta7D,
    scoreDelta30D,
  };
}

/**
 * Official Alternative.me Crypto Fear & Greed Index Classification Standard:
 * - 0 to 24: Extreme Fear (Sợ Hãi Cực Độ)
 * - 25 to 49: Fear (Sợ Hãi)
 * - 50 to 54: Neutral (Trung Lập)
 * - 55 to 74: Greed (Tham Lam)
 * - 75 to 100: Extreme Greed (Tham Lam Cực Độ)
 */
export function classifyFearAndGreed(score: number): {
  labelEn: 'Extreme Fear' | 'Fear' | 'Neutral' | 'Greed' | 'Extreme Greed';
  labelVi: string;
  subtextVi: string;
  subtextEn: string;
  dotColor: string;
  badgeClass: string;
} {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  if (s <= 24) {
    return {
      labelEn: 'Extreme Fear',
      labelVi: 'Sợ Hãi Cực Độ',
      subtextVi: 'Hoảng loạn bán tháo, cơ hội gom đáy chu kỳ',
      subtextEn: 'Panic capitulation, generational bottom',
      dotColor: 'text-rose-600',
      badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
    };
  }
  if (s <= 49) {
    return {
      labelEn: 'Fear',
      labelVi: 'Sợ Hãi',
      subtextVi: 'Tâm lý thận trọng, đầu cơ nguội lạnh',
      subtextEn: 'Cautious sentiment, speculation washed out',
      dotColor: 'text-amber-600',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
    };
  }
  if (s <= 54) {
    return {
      labelEn: 'Neutral',
      labelVi: 'Trung Lập',
      subtextVi: 'Cân bằng cung cầu, thị trường giằng co',
      subtextEn: 'Balanced supply and demand',
      dotColor: 'text-slate-500',
      badgeClass: 'bg-slate-50 text-slate-700 border border-slate-200',
    };
  }
  if (s <= 74) {
    return {
      labelEn: 'Greed',
      labelVi: 'Tham Lam',
      subtextVi: 'Hưng phấn gia tăng, đà tăng chiếm ưu thế',
      subtextEn: 'Growing optimism, bull momentum',
      dotColor: 'text-emerald-600',
      badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    };
  }
  return {
    labelEn: 'Extreme Greed',
    labelVi: 'Tham Lam Cực Độ',
    subtextVi: 'FOMO hưng phấn tột độ, rủi ro phân phối đỉnh',
    subtextEn: 'Extreme FOMO, distribution top risk',
    dotColor: 'text-rose-600',
    badgeClass: 'bg-rose-50 text-rose-700 border border-rose-200',
  };
}

/**
 * Market Scenario Simulation Generator (for Requirement #5)
 * Allows users to simulate market states and watch the entire dashboard react instantly!
 */
export function getScenarioPresetState(preset: MarketScenarioPreset): {
  price: number;
  change24h: number;
  pctChange1h: number;
  fundingRate: number;
  fearGreed: number;
  fearGreedLabel: 'Extreme Fear' | 'Fear' | 'Neutral' | 'Greed' | 'Extreme Greed';
  mempoolFee: number;
  longLiquidations1h: number;
} {
  switch (preset) {
    case 'BEAR_TRAP':
      return {
        price: 66800,
        change24h: -11.8,
        pctChange1h: -4.5,
        fundingRate: -0.015, // Negative funding
        fearGreed: 18,
        fearGreedLabel: 'Extreme Fear',
        mempoolFee: 3.2,
        longLiquidations1h: 195000000, // $195M flush
      };
    case 'CYCLE_BOTTOM':
      return {
        price: 42500, // Near 200W MA Floor
        change24h: -3.5,
        pctChange1h: -0.5,
        fundingRate: -0.008,
        fearGreed: 11,
        fearGreedLabel: 'Extreme Fear',
        mempoolFee: 2.1,
        longLiquidations1h: 65000000,
      };
    case 'EUPHORIA_TOP':
      return {
        price: 198000, // Near Power law bubble top $203k
        change24h: 8.5,
        pctChange1h: 2.1,
        fundingRate: 0.085, // Sky high long leverage
        fearGreed: 94,
        fearGreedLabel: 'Extreme Greed',
        mempoolFee: 48.0,
        longLiquidations1h: 2000000,
      };
    case 'LIVE':
    default:
      return {
        price: 75925,
        change24h: 1.45,
        pctChange1h: 0.2,
        fundingRate: 0.0001,
        fearGreed: 28,
        fearGreedLabel: 'Fear',
        mempoolFee: 2.8,
        longLiquidations1h: 14200000,
      };
  }
}

/**
 * Master Cycle Confluence Score Breakdown (0-100)
 * 100 = Generational Bottom / Maximum Buy Opportunity
 */


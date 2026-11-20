import {
  BITCOIN_GENESIS_EPOCH,
  calculatePowerLawAtDate,
  getMonotonic200WMA,
} from '../../../data/historicalSeed';
import { calculateHistoricalSpotWinrate180D } from '../backtester';
import { clamp, safeNum } from './valuationAndVol';
import type {
  BinanceKlineRaw,
  DailyCandleParsed,
  NetSpotOrderItem,
  QuantConfluenceOutput,
  RecentSignalRow,
} from './masterCycleTypes';
import {
  buildHexagonRadarPoints,
  calculateRSI,
  formatDeltaUsd,
} from './cycleSignalsAndScaleOut';

export * from './masterCycleTypes';
export * from './cyclePillarCalculators';
export * from './cycleSignalsAndScaleOut';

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

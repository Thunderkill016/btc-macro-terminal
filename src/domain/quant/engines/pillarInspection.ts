import {cycleWindowLabel} from '../cycleWindowLabel';
import { useEffect, useMemo } from 'react';
import { useQuantTerminalStore } from '../../../store/useQuantTerminalStore';
import { useTickerStore } from '../../../store/useTickerStore';
import { BinanceRawKline, CandlestickData } from '../../../types';
import {
  HISTORICAL_DAILY_CANDLES,
  HISTORICAL_WEEKLY_CANDLES,
} from '../../../data/historicalMultiCycleCandles';
import { CURRENT_GLOBAL_M2_STATS, ETF_AGGREGATE_SUMMARY } from '../../../data/macroEtfData';
import { SHARED_INSTITUTIONAL_FALLBACKS } from '../sharedCoreMath';
import { calculateHistoricalSpotWinrate180D } from '../backtester';
import { clamp, safeNum } from './valuationAndVol';
import {
  buildDefaultInstitutionalInput,
  calculateInstitutionalCommandDesk,
  computeUnifiedOiZScore,
} from '../institutionalQuantEngine';
import {
  buildHexagonRadarPoints,
  calculateDcaFairValueLine,
  calculateMasterCycleConfluence,
  candlesToRawKlines,
  deriveLatestRealizedPrice,
  formatDeltaUsd,
  generateHexagonPoints,
  generateScaleOutPlan,
  generateSmoothSvgPath,
  type DashboardScaleOutTranche,
  type MasterCycleScoreResult,
  type NetSpotOrderItem,
  type QuantPillarId,
  type QuantRadarAxisItem,
  type QuantTerminalData,
  type RecentSignalRow,
  type SignalItem,
} from './masterCycleEngine';

const SHORT_MONTHS_UTC = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

function formatUtcDayMonth(d: Date): string {
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${day} ${SHORT_MONTHS_UTC[d.getUTCMonth()]}`;
}

export function buildQuantPillarInspection(params: {
  currentPrice: number;
  realizedPrice: number;
  master: MasterCycleScoreResult;
  mvrvRatioDisplay: number;
  latestFlowDeltaMillions: number;
  latestFlowIsPositive: boolean;
  usM2Trillions?: number;
  usM2YoYPct?: number;
  etfFlow7dMillions?: number;
}): {
  radarAxes: QuantRadarAxisItem[];
  recentSignals: SignalItem[];
} {
  const {
    currentPrice,
    realizedPrice,
    master,
    mvrvRatioDisplay,
    latestFlowDeltaMillions,
    latestFlowIsPositive,
    usM2Trillions,
    usM2YoYPct,
    etfFlow7dMillions,
  } = params;

  const gma200d = master.axes.ahr999.dca200d;
  const expValuation = master.axes.ahr999.expValuation;
  const ahr999 =
    currentPrice > 0 && gma200d > 0 && expValuation > 0
      ? Number(((currentPrice / gma200d) * (currentPrice / expValuation)).toFixed(2))
      : master.axes.ahr999.rawValue;
  const legacyAhr999 = master.legacyAhr999 ?? 0.34;
  const ma200w = master.axes.ma200w.sma200w;
  const sma200d = master.axes.mayer.sma200d;
  const daysSinceCyclePeak = master.daysSinceCyclePeak;
  const fearGreed = master.axes.sentimentAndFlow.fngValue;
  const nuplPctInt = Math.round((1 - 1 / Math.max(0.1, mvrvRatioDisplay)) * 100);
  const trueMarketMean =
    master.trueMarketMean ?? Math.round(0.72 * (realizedPrice * 1.185) + 0.28 * gma200d);
  const avivRatio =
    master.avivRatio ?? Number((currentPrice / Math.max(1000, trueMarketMean)).toFixed(2));
  const ahr045Price = Math.round(Math.sqrt(0.45 * Math.max(1, gma200d) * Math.max(1, expValuation)));

  const benchmarks = master.benchmarkScores;

  const pillars: Array<{
    pillarId: QuantPillarId;
    shortLabel: string;
    axisLabel: string;
    indicator: string;
    weightPct: number;
    weightTag: string;
    rawScore: number;
    benchmark: number;
    subValue: string;
    triggerPrice: string;
    triggerNote: string;
    formulaHint: string;
    action: string;
    isPositive: boolean;
  }> = [
    {
      pillarId: 'ahr999',
      shortLabel: 'Mod-AHR999',
      axisLabel: '1. Mod-AHR999',
      indicator: 'Mod-AHR999 (Power Law)',
      weightPct: Math.round((master.axes.ahr999.weight ?? 0.25) * 100),
      weightTag: '25% • Định giá',
      rawScore: clamp(master.axes.ahr999.score, 0, 100),
      benchmark: benchmarks[0] ?? 85,
      subValue: `Mod: ${ahr999.toFixed(2)} • Legacy: ${legacyAhr999.toFixed(2)} (PL: $${Math.round(expValuation).toLocaleString('en-US')})`,
      triggerPrice: `$${ahr045Price.toLocaleString('en-US')}`,
      triggerNote: 'Ngưỡng Gom Sâu < 0.45',
      formulaHint: '(Spot / 200D DCA) × (Spot / Power Law Fair Value)',
      action: ahr999 < 0.45 ? '+2.5x BUY' : ahr999 <= 1.2 ? 'DCA VALUE' : 'HOLD',
      isPositive: ahr999 <= 1.2,
    },
    {
      pillarId: 'mvrv',
      shortLabel: 'Cointime',
      axisLabel: '2. Cointime',
      indicator: 'Cointime AVIV & MVRV',
      weightPct: Math.round((master.axes.mvrv.weight ?? 0.15) * 100),
      weightTag: '15% • Cointime',
      rawScore: clamp(master.axes.mvrv.score, 0, 100),
      benchmark: benchmarks[1] ?? 88,
      subValue: (() => {
        const mvrvPnlPct = Math.round((mvrvRatioDisplay - 1) * 100);
        const mvrvPnlLabel = mvrvPnlPct >= 0 ? `Lãi +${mvrvPnlPct}%` : `${mvrvPnlPct}%`;
        return `AVIV ${avivRatio.toFixed(2)}x • MVRV ${mvrvRatioDisplay.toFixed(2)}x (${mvrvPnlLabel}) • NUPL ${nuplPctInt}%`;
      })(),
      triggerPrice: `$${Math.round(trueMarketMean).toLocaleString('en-US')}`,
      triggerNote: 'True Market Mean (Cointime UTXO)',
      formulaHint: '60% Active Cost Ratio + 40% MVRV Compression',
      action: avivRatio <= 0.9 ? 'UNDERVALUED' : avivRatio <= 1.25 ? 'DCA ZONE' : 'WARM',
      isPositive: avivRatio < 1.5,
    },
    {
      pillarId: 'ma200w',
      shortLabel: 'Hỗ Trợ 4 Mốc',
      axisLabel: '3. Hỗ Trợ Dài Hạn',
      indicator: '4-Level Cost Support',
      weightPct: Math.round((master.axes.ma200w.weight ?? 0.20) * 100),
      weightTag: '20% • Hỗ trợ',
      rawScore: clamp(master.axes.ma200w.score, 0, 100),
      benchmark: benchmarks[2] ?? 90,
      subValue: `200W MA: $${Math.round(ma200w).toLocaleString('en-US')} • TMM (UTXO): $${Math.round(trueMarketMean).toLocaleString('en-US')}`,
      triggerPrice: `$${Math.round(trueMarketMean).toLocaleString('en-US')}`,
      triggerNote: 'Khóa trần 1.85x dưới 80đ',
      formulaHint: 'Piecewise DCA 200D → 200W MA → Giá vốn cung hoạt động → Realized Price',
      action: currentPrice <= trueMarketMean ? 'CAPITULATION' : currentPrice <= ma200w ? 'FLOOR 200W' : 'DCA LAYER',
      isPositive: currentPrice <= gma200d,
    },
    {
      pillarId: 'mayer',
      shortLabel: 'Miner/ARK',
      axisLabel: '4. Thợ Đào',
      indicator: 'Miner & ARK Exhaustion',
      weightPct: Math.round((master.axes.mayer.weight ?? 0.15) * 100),
      weightTag: '15% • Cạn bán',
      rawScore: clamp(master.axes.mayer.score, 0, 100),
      benchmark: benchmarks[3] ?? 82,
      subValue: `Score ${Math.round(master.axes.mayer.score)}/100 • SMA200: $${Math.round(sma200d).toLocaleString('en-US')}`,
      triggerPrice: `$${Math.round(sma200d).toLocaleString('en-US')}`,
      triggerNote: 'Puell + ARK + Hash Ribbons',
      formulaHint: '40% Puell + 35% ARK Seller Exhaustion + 25% Hash Recovery',
      action: master.axes.mayer.score >= 75 ? 'EXHAUSTION' : 'NORMAL',
      isPositive: master.axes.mayer.score >= 50,
    },
    {
      pillarId: 'weeklyRsi',
      shortLabel: 'Cửa Sổ 380D',
      axisLabel: '5. Thời Gian',
      indicator: 'Peak-to-Trough Window',
      weightPct: Math.round((master.axes.weeklyRsi.weight ?? 0.15) * 100),
      weightTag: '15% • Chu kỳ',
      rawScore: clamp(master.axes.weeklyRsi.score, 0, 100),
      benchmark: benchmarks[4] ?? 85,
      subValue: typeof daysSinceCyclePeak==='number' && Number.isFinite(daysSinceCyclePeak)
        ? `${Math.round(daysSinceCyclePeak)} ngày từ đỉnh ATH (Tâm 380D)` : '—',
      triggerPrice: `${380 - 45}–${380 + 45} Ngày`,
      triggerNote: 'Phân phối Gauss σ=45D',
      formulaHint: '100 × exp(-(D_fromATH - 380)² / (2 × 45²))',
      action: cycleWindowLabel(daysSinceCyclePeak,false),
      isPositive: master.axes.weeklyRsi.score >= 55,
    },
    {
      pillarId: 'sentiment',
      shortLabel: 'Macro & F&G',
      axisLabel: '6. Vĩ Mô/F&G',
      indicator: 'Fear & Global M2',
      weightPct: Math.round((master.axes.sentimentAndFlow.weight ?? 0.10) * 100),
      weightTag: '10% • Tâm lý',
      rawScore: clamp(master.axes.sentimentAndFlow.score, 0, 100),
      benchmark: benchmarks[5] ?? 80,
      subValue: `F&G: ${fearGreed} • ${
        usM2Trillions && usM2YoYPct !== undefined
          ? `US M2 $${usM2Trillions.toFixed(2)}T (${usM2YoYPct >= 0 ? '+' : ''}${usM2YoYPct.toFixed(1)}% YoY FRED)`
          : `M2 $${CURRENT_GLOBAL_M2_STATS.totalM2Trillions}T (+${CURRENT_GLOBAL_M2_STATS.yoyGrowthPct}% YoY)`
      } • ${
        etfFlow7dMillions !== undefined
          ? `ETF 7D ${etfFlow7dMillions >= 0 ? '+' : '-'}$${Math.abs(Math.round(etfFlow7dMillions))}M`
          : `ETF ${(ETF_AGGREGATE_SUMMARY.totalBtcHeld / 1_000_000).toFixed(2)}M BTC`
      } • Spot CVD 24h ${latestFlowDeltaMillions >= 0 ? '+' : '-'}$${Math.abs(latestFlowDeltaMillions).toFixed(1)}M`,
      triggerPrice: `$${Math.round(gma200d).toLocaleString('en-US')}`,
      triggerNote: 'F&G (65%) + M2 YoY (35%)',
      formulaHint: '0.65 × (100 - F&G) + 35 × I(Global M2 YoY > 0)',
      action: fearGreed <= 25 ? 'EXTREME FEAR' : latestFlowIsPositive ? 'INFLOW' : 'NEUTRAL',
      isPositive: fearGreed <= 45 || latestFlowIsPositive,
    },
  ];

  const radarAxes: QuantRadarAxisItem[] = pillars.map((p, index) => ({
    pillarId: p.pillarId,
    axisIndex: index,
    axisLabel: p.axisLabel,
    shortLabel: p.shortLabel,
    score: Math.round(p.rawScore),
    weightPct: p.weightPct,
    benchmark: p.benchmark,
  }));

  const recentSignals: SignalItem[] = pillars.map((p) => ({
    pillarId: p.pillarId,
    weightLabel: p.weightTag,
    weight: p.weightTag,
    weightPct: p.weightPct,
    score: Math.round(p.rawScore),
    benchmark: p.benchmark,
    formulaHint: p.formulaHint,
    indicator: p.indicator,
    subValue: p.subValue,
    value: p.subValue,
    triggerPrice: p.triggerPrice,
    triggerNote: p.triggerNote,
    action: p.action,
    isPositive: p.isPositive,
  }));

  return { radarAxes, recentSignals };
}

/**
 * React hook bridging Home / Horizon dashboard to the SSOT store & Domain quant engine.
 * Performs ZERO direct network fetch() or WebSocket connections; subscribes cleanly
 * to `useTerminalStore` slices fed by the unified app data & WebSocket pipeline.
 */
export function useQuantTerminalData(baseBudgetUSD = 500): QuantTerminalData {
  const tickerPrice = useTickerStore((s) => s.ticker.price);
  const tickerChange24h = useTickerStore((s) => s.ticker.change24h);
  const quantKlines = useQuantTerminalStore((s) => s.quantKlines);
  const quantWeeklyKlines = useQuantTerminalStore((s) => s.quantWeeklyKlines);
  const quantCoinMetrics = useQuantTerminalStore((s) => s.quantCoinMetrics);
  const quantFearGreed = useQuantTerminalStore((s) => s.quantFearGreed);
  const quantMempoolFees = useQuantTerminalStore((s) => s.quantMempoolFees);
  const quantMaster = useQuantTerminalStore((s) => s.quantMaster);
  const quant180DWinrate = useQuantTerminalStore((s) => s.quant180DWinrate);
  const isQuantPipelineInitialized = useQuantTerminalStore((s) => s.isQuantPipelineInitialized);
  const initRealtimeQuantPipeline = useQuantTerminalStore((s) => s.initRealtimeQuantPipeline);
  const fallbackCandles = useQuantTerminalStore((s) => s.candles);
  const liveCoinMetrics = useQuantTerminalStore((s) => s.liveCoinMetrics);
  const fredMacro = useQuantTerminalStore((s) => s.fredMacro);
  const macro = useQuantTerminalStore((s) => s.macro);
  const mempool = useQuantTerminalStore((s) => s.mempool);
  const deribitOptions = useQuantTerminalStore((s) => s.deribitOptions);
  const derivatives = useQuantTerminalStore((s) => s.derivatives);
  const realFutures = useQuantTerminalStore((s) => s.realFutures);
  const modernForecastSuite = useQuantTerminalStore((s) => s.modernForecastSuite);

  useEffect(() => {
    if (!isQuantPipelineInitialized) {
      void initRealtimeQuantPipeline();
    }
  }, [isQuantPipelineInitialized, initRealtimeQuantPipeline]);

  return useMemo(() => {
    const effectiveDaily =
      quantKlines.length > 0
        ? quantKlines
        : candlesToRawKlines(
            fallbackCandles.length > 0 ? fallbackCandles : HISTORICAL_DAILY_CANDLES,
            1000
          );

    const effectiveWeekly =
      quantWeeklyKlines.length > 0
        ? quantWeeklyKlines
        : candlesToRawKlines(HISTORICAL_WEEKLY_CANDLES, 300);

    const effectiveFearGreed =
      quantFearGreed.length > 0
        ? quantFearGreed
        : [
            {
              value: macro?.fearGreedIndex ?? 28,
              value_classification: macro?.fearGreedLabel ?? 'Fear',
              timestamp: 0,
              timeStr: effectiveDaily[effectiveDaily.length - 1]?.timeStr || '2026-11-12',
            },
          ];

    const currentPrice =
      tickerPrice > 0
        ? tickerPrice
        : effectiveDaily[effectiveDaily.length - 1]?.close || 75925;

    const realizedPrice =
      liveCoinMetrics?.realizedPrice && liveCoinMetrics.realizedPrice > 10000
        ? liveCoinMetrics.realizedPrice
        : deriveLatestRealizedPrice(quantCoinMetrics, 53950);

    const liveUtxoTmm = (liveCoinMetrics as any)?.trueMarketMeanPrice;
    const latestEffectiveFng = effectiveFearGreed[0]?.value;
    const resolvedM2YoY = fredMacro?.usM2YoYPct ?? macro?.globalM2YoY;
    const needsTmmRecalc =
      typeof liveUtxoTmm === 'number' &&
      liveUtxoTmm > 10000 &&
      (!quantMaster || quantMaster.trueMarketMean !== liveUtxoTmm);
    const needsFngRecalc =
      quantMaster != null &&
      typeof latestEffectiveFng === 'number' &&
      quantMaster.axes.sentimentAndFlow.fngValue !== latestEffectiveFng;
    const expectedAviv = quantMaster?.trueMarketMean
      ? Number((currentPrice / Math.max(1, quantMaster.trueMarketMean)).toFixed(2))
      : null;
    const needsPriceRecalc =
      quantMaster != null &&
      expectedAviv != null &&
      (quantMaster.avivRatio == null || Math.abs(expectedAviv - quantMaster.avivRatio) >= 0.02);

    const master =
      quantMaster &&
      isQuantPipelineInitialized &&
      !needsTmmRecalc &&
      !needsFngRecalc &&
      !needsPriceRecalc
        ? quantMaster
        : calculateMasterCycleConfluence(
            currentPrice,
            effectiveDaily,
            effectiveWeekly,
            quantCoinMetrics,
            effectiveFearGreed,
            Date.now(),
            {
              ...(typeof liveUtxoTmm === 'number' && liveUtxoTmm > 10000
                ? {
                    trueMarketMean: liveUtxoTmm,
                    avivRatio: Number((currentPrice / liveUtxoTmm).toFixed(2)),
                  }
                : {}),
              realizedPrice,
              ...(macro?.hashRibbonsStatus
                ? {
                    hashRibbonsRecovery:
                      macro.hashRibbonsStatus === 'RECOVERY' ||
                      macro.hashRibbonsStatus === 'CAPITULATION',
                  }
                : {}),
              ...(typeof latestEffectiveFng === 'number'
                ? { fearGreedIndex: latestEffectiveFng }
                : {}),
              macrom2YoY: resolvedM2YoY,
            }
          );

    const ahr999 = master.axes.ahr999.rawValue;
    const gma200d = master.axes.ahr999.dca200d;
    const mvrvRatio =
      realizedPrice > 0 ? Number((currentPrice / realizedPrice).toFixed(2)) : master.axes.mvrv.rawValue;
    const mvrvPercentile = master.axes.mvrv.percentile;
    const ma200w = master.axes.ma200w.sma200w;
    const mayerMultiple = master.axes.mayer.rawValue;
    const sma200d = master.axes.mayer.sma200d;
    const rsi14w = master.axes.weeklyRsi.rawValue;
    const fearGreed = master.axes.sentimentAndFlow.fngValue;
    const nupl = Number((1 - 1 / Math.max(0.1, mvrvRatio)).toFixed(2));

    const ahrScore = clamp(master.axes.ahr999.score, 0, 100);
    const mvrvScore = clamp(master.axes.mvrv.score, 0, 100);
    const ma200wScore = clamp(master.axes.ma200w.score, 0, 100);
    const mayerScore = clamp(master.axes.mayer.score, 0, 100);
    const rsiScore = clamp(master.axes.weeklyRsi.score, 0, 100);
    const sentimentScore = clamp(master.axes.sentimentAndFlow.score, 0, 100);

    const masterScore = Number(clamp(master.masterScore, 0, 100).toFixed(2));
    const dcaMultiplier = master.dcaMultiplier;

    const dcaFairSeries = calculateDcaFairValueLine(effectiveDaily);
    const allSplineChartPoints = effectiveDaily.map((k, idx) => {
      const fv = dcaFairSeries[idx]?.fairValue ?? Math.round(gma200d);
      const d = new Date(k.openTime || `${k.timeStr}T00:00:00Z`);
      const dateLabel = Number.isFinite(d.getTime())
        ? formatUtcDayMonth(d)
        : k.timeStr;
      return {
        date: dateLabel,
        isoDate: k.timeStr,
        time: k.timeStr,
        price: k.close,
        fairValue: fv,
        isBuyZone: k.close <= fv * 1.02,
      };
    });

    const splineChartPoints = allSplineChartPoints.slice(-60);
    const splineSvgPath = generateSmoothSvgPath(splineChartPoints.map((pt) => pt.price));

    const recent20 = effectiveDaily.slice(-20);
    const rawDeltas = recent20.map((k) => {
      const netDeltaUSD = 2 * safeNum(k.takerBuyQuoteVolume) - safeNum(k.quoteVolume);
      const d = new Date(k.openTime || `${k.timeStr}T00:00:00Z`);
      return {
        date: Number.isFinite(d.getTime())
          ? formatUtcDayMonth(d)
          : k.timeStr,
        deltaMillions: Number((netDeltaUSD / 1e6).toFixed(2)),
      };
    });
    const maxAbsDelta = Math.ceil(
      Math.max(...rawDeltas.map((d) => Math.abs(d.deltaMillions)), 10)
    );
    const netSpotFlows = rawDeltas.map((d) => ({
      ...d,
      heightPct: clamp((Math.abs(d.deltaMillions) / maxAbsDelta) * 100, 8, 100),
      isPositive: d.deltaMillions >= 0,
    }));

    const latestFlow = netSpotFlows[netSpotFlows.length - 1];

    const { radarAxes, recentSignals } = buildQuantPillarInspection({
      currentPrice,
      realizedPrice,
      master,
      mvrvRatioDisplay: mvrvRatio,
      latestFlowDeltaMillions: latestFlow?.deltaMillions ?? 0,
      latestFlowIsPositive: Boolean(latestFlow?.isPositive),
      usM2Trillions: fredMacro ? fredMacro.usM2Billions / 1000 : undefined,
      usM2YoYPct: fredMacro?.usM2YoYPct ?? macro?.globalM2YoY,
      etfFlow7dMillions: macro?.etfNetInflow7dUsd ?? undefined,
    });

    const last30Daily = effectiveDaily.slice(-30);
    const high30dPrice =
      last30Daily.length > 0
        ? Math.max(currentPrice, ...last30Daily.map((k) => safeNum(k.high, k.close)))
        : currentPrice;
    const peak30dMvrv = realizedPrice > 0 ? Number((high30dPrice / realizedPrice).toFixed(2)) : mvrvRatio;
    const last155Daily = effectiveDaily.slice(-155);
    let sthVolSum = 0;
    let sthVolPriceSum = 0;
    for (const k of last155Daily) {
      const vol = safeNum(k.volume, 0);
      if (vol > 0 && k.close > 0) {
        sthVolSum += vol;
        sthVolPriceSum += vol * k.close;
      }
    }
    const sth155dVwap = sthVolSum > 0 ? Math.round(sthVolPriceSum / sthVolSum) : Math.round(gma200d);
    const liveUtxoSth = (liveCoinMetrics as any)?.sthRealizedPrice;
    const resolvedSthCostBasis =
      typeof liveUtxoSth === 'number' && liveUtxoSth > 10000
        ? liveUtxoSth
        : sth155dVwap;

    const ssotTranches = generateScaleOutPlan(
      currentPrice,
      realizedPrice,
      1,
      master.trueMarketMean,
      4,
      {
        sth155dVwap: resolvedSthCostBasis,
        high30dPrice,
        peak30dMvrv,
        mvrvRatio,
      }
    );
    const tPrices = ssotTranches.map((tr) => tr.triggerPrice);
    const weightedAvgExit = Math.round(
      (0.15 * (tPrices[0] || 0) + 0.25 * (tPrices[1] || 0) + 0.25 * (tPrices[2] || 0) + 0.20 * (tPrices[3] || 0)) /
        0.85
    );

    const tierNames = [
      'Tier 1 (Khóa Vốn Limit)',
      'Tier 2 (Limit / Phân Kỳ)',
      'Tier 3 (Trailing Stop STH)',
      'Tier 4 (Trailing Parabol)',
    ];

    const scaleOutPlan: DashboardScaleOutTranche[] = ssotTranches.map((tr, idx) => ({
      tier: tierNames[idx] ?? `Tier ${tr.trancheNumber}`,
      scoreTrigger:
        tr.mode === 'ONCHAIN_TRAILING_STOP'
          ? `Nạp đạn MVRV ≥ ${tr.mvrvTarget.toFixed(2)}x (Trailing Stop)`
          : `MVRV ≥ ${tr.mvrvTarget.toFixed(2)}x (Limit)`,
      conditionNote: tr.modeBadgeVi
        ? `${tr.modeBadgeVi}${tr.trailingStopPrice ? ` • Stop $${tr.trailingStopPrice.toLocaleString('en-US')}` : ''}`
        : `MVRV ≥ ${tr.mvrvTarget.toFixed(2)}x • Mayer ~${tr.mayerTarget.toFixed(2)}x`,
      sellPercent: `${tr.percentage}% BTC`,
      targetPrice: `$${tr.triggerPrice.toLocaleString('en-US')}`,
    }));

    const winrateRes = quant180DWinrate ?? calculateHistoricalSpotWinrate180D(effectiveDaily);
    const realSpotWinrate = winrateRes.winRatePercent;
    const realAvg180dReturn = winrateRes.avg180DReturnPercent;
    const formattedAvgReturn = `${realAvg180dReturn >= 0 ? '+' : ''}${realAvg180dReturn}% Lãi TB`;

    const networkFeeSatVb =
      isQuantPipelineInitialized && quantMempoolFees?.economyFee
        ? quantMempoolFees.economyFee
        : safeNum(mempool?.economyFee ?? mempool?.halfHourFee, 6);

    const scoresTuple = [ahrScore, mvrvScore, ma200wScore, mayerScore, rsiScore, sentimentScore];

    const logReturns30: number[] = [];
    for (let i = 1; i < last30Daily.length; i++) {
      const prevClose = last30Daily[i - 1]?.close || 0;
      const currClose = last30Daily[i]?.close || 0;
      if (prevClose > 0 && currClose > 0) {
        logReturns30.push(Math.log(currClose / prevClose));
      }
    }
    const meanRet30 =
      logReturns30.length > 0
        ? logReturns30.reduce((a, b) => a + b, 0) / logReturns30.length
        : 0;
    const realizedVol30d =
      logReturns30.length > 5
        ? Math.sqrt(
            (logReturns30.reduce((a, r) => a + (r - meanRet30) ** 2, 0) /
              (logReturns30.length - 1)) *
              365
          )
        : 0.54;

    const unifiedVolPct =
      modernForecastSuite?.calibration?.ewmaVolPct ??
      modernForecastSuite?.calibration?.garmanKlassVolPct;
    const fundingRateAprPct =
      derivatives?.fundingRateAnnualized ??
      realFutures?.fundingRateAnnualized ??
      9.3;

    const institutional = calculateInstitutionalCommandDesk(
      buildDefaultInstitutionalInput({
        spotPrice: currentPrice,
        realizedPrice,
        trueMarketMeanPrice: master.trueMarketMean,
        powerLawFairValue: master.powerLawFairValue ?? master.axes.ahr999.expValuation,
        sthCostBasis: resolvedSthCostBasis,
        mvrv: mvrvRatio,
        avivRatio: master.avivRatio,
        annualizedVol: unifiedVolPct ? unifiedVolPct / 100 : realizedVol30d,
        impliedVolDvol:
          (deribitOptions?.dvolIndex ?? derivatives?.dvolIndex ?? 57) / 100,
        deribitSkew25d: deribitOptions
          ? -deribitOptions.putCall25DeltaSkewPct
          : -1.8,
        oiZScore: computeUnifiedOiZScore(
          derivatives?.aggregatedOiUsd || realFutures?.aggregatedOiUsd,
          derivatives?.openInterestUsd ?? realFutures?.openInterestUsd,
          fundingRateAprPct
        ),
        fundingRateAprPct,
        m2MomentumYoYPct:
          fredMacro?.usM2YoYPct ??
          macro?.globalM2YoY ??
          SHARED_INSTITUTIONAL_FALLBACKS.m2MomentumYoYPct,
        etfNetFlow7dUsdM:
          macro?.etfNetInflow7dUsd ?? SHARED_INSTITUTIONAL_FALLBACKS.etfNetFlow7dUsdM,
        baseDcaMultiplier: dcaMultiplier,
        capitulationGateOpen: master.capitulationUnlocked ?? false,
      })
    );

    return {
      isLoading: !isQuantPipelineInitialized && quantKlines.length === 0 && effectiveDaily.length === 0,
      livePrice: currentPrice,
      priceChange24h: Number(tickerChange24h.toFixed(2)),
      masterScore,
      dcaMultiplier,
      optimalDcaOrder: Math.round(baseBudgetUSD * dcaMultiplier),
      capitulationUnlocked: master.capitulationUnlocked ?? false,
      trueMarketMean: master.trueMarketMean,
      powerLawFairValue: master.powerLawFairValue ?? master.axes.ahr999.expValuation,
      avivRatio: master.avivRatio,
      legacyAhr999: master.legacyAhr999,
      daysSinceCyclePeak: master.daysSinceCyclePeak,
      markovRegime: institutional.regimeResult.regime,
      markovRegimeProbPct: institutional.regimeResult.probabilityPct,
      markovRegimeLabelVi: institutional.regimeResult.labelVi,
      markovRegimeLabelEn: institutional.regimeResult.labelEn,
      markovRegimeToneClass: institutional.regimeResult.toneClass,
      kellyMultiplier: institutional.kellyMultiplier,
      payoffRatio: institutional.payoffRatio,
      ahr999: Number(ahr999.toFixed(2)),
      mvrvRatio: Number(mvrvRatio.toFixed(2)),
      mvrvPercentile: Number(mvrvPercentile.toFixed(2)),
      mayerMultiple: Number(mayerMultiple.toFixed(2)),
      ma200w: Math.round(ma200w),
      rsi14w: Number(rsi14w.toFixed(1)),
      nupl: Number(nupl.toFixed(2)),
      fearGreed,
      spotWinrate: realSpotWinrate,
      realAvg180dReturn,
      formattedAvgReturn,
      networkFeeSatVb,
      maxSpotDeltaMillions: maxAbsDelta,
      weightedAvgExit,
      splineChartPoints,
      allSplineChartPoints,
      splineSvgPath,
      netSpotFlows,
      radarScores: {
        ahrScore,
        mvrvScore,
        ma200wScore,
        mayerScore,
        rsiScore,
        sentimentScore,
      },
      radarAxes,
      radarSvgPointsLive: generateHexagonPoints(scoresTuple),
      radarSvgPointsBenchmark: generateHexagonPoints(master.benchmarkScores),
      recentSignals,
      scaleOutPlan,
    };
  }, [
    baseBudgetUSD,
    tickerPrice,
    tickerChange24h,
    quantKlines,
    quantWeeklyKlines,
    quantCoinMetrics,
    quantFearGreed,
    quantMempoolFees,
    quantMaster,
    quant180DWinrate,
    isQuantPipelineInitialized,
    fallbackCandles,
    liveCoinMetrics,
    fredMacro,
    macro,
    mempool,
    deribitOptions,
    derivatives,
    realFutures,
    modernForecastSuite,
  ]);
}


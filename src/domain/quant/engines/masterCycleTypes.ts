import type { BottomConfluencePillarBreakdown } from './scaleOutAndDesk';
import type { MarketRegime } from '../institutionalQuantEngine';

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
  allSplineChartPoints?: {
    date: string;
    isoDate?: string;
    time?: string;
    price: number;
    fairValue: number;
    isBuyZone: boolean;
  }[];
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
  markovRegime?: MarketRegime;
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

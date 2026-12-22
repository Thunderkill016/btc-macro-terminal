import type { CandlestickData as LWCandlestickData } from 'lightweight-charts';
import {
  HISTORICAL_DAILY_CANDLES,
  HISTORICAL_WEEKLY_CANDLES,
} from '../../../data/historicalMultiCycleCandles';
import { computeCycleSeriesForCandles } from '../../../domain/quant/cycleModelMath';
import {
  buildDefaultInstitutionalInput,
  generateOrnsteinUhlenbeckConeSeries,
} from '../../../domain/quant/quantEngine';
import type { InstitutionalMarketInput } from '../../../domain/quant/institutionalQuantEngine';
import type { BinancePortfolioSummary, PortfolioTransaction } from '../../../types';
import type {
  ChartOscillator,
  ChartResolution,
  OscillatorReferenceLine,
} from './cycleChartTypes';

export interface BuildMainChartDatasetInput {
  resolution: ChartResolution;
  bars?: typeof HISTORICAL_DAILY_CANDLES;
  trueMarketMeanPrice: number;
  institutionalInput: InstitutionalMarketInput;
  showCone90D: boolean;
  coneOrigin?: string;
  showHalvingMarkers: boolean;
  isVi: boolean;
  binancePortfolio: BinancePortfolioSummary | null;
  transactions: PortfolioTransaction[];
}

export interface MainChartDatasetOutput {
  sourceDataset: typeof HISTORICAL_DAILY_CANDLES;
  candleData: LWCandlestickData[];
  areaData: { time: any; value: number }[];
  volumeData: { time: any; value: number; color: string }[];
  plFairData: { time: any; value: number }[];
  plSupportData: { time: any; value: number }[];
  plBubbleData: { time: any; value: number }[];
  ma200wData: { time: any; value: number }[];
  pi111Data: { time: any; value: number }[];
  pi350x2Data: { time: any; value: number }[];
  realizedData: { time: any; value: number }[];
  sthData: { time: any; value: number }[];
  coneP90Data: { time: any; value: number }[];
  coneUpperData: { time: any; value: number }[];
  coneMedianData: { time: any; value: number }[];
  coneLowerData: { time: any; value: number }[];
  coneP10Data: { time: any; value: number }[];
  future90Iso: string | null;
  uniqueMarkers: any[];
}

export function buildMainCycleChartDatasets(
  input: BuildMainChartDatasetInput
): MainChartDatasetOutput {
  const sourceDataset = input.bars ?? (
    input.resolution === '1W' ? HISTORICAL_WEEKLY_CANDLES : HISTORICAL_DAILY_CANDLES);
  const computedModels = computeCycleSeriesForCandles(sourceDataset);

  const candleData: LWCandlestickData[] = [];
  const areaData: { time: any; value: number }[] = [];
  const volumeData: { time: any; value: number; color: string }[] = [];
  const plFairData: { time: any; value: number }[] = [];
  const plSupportData: { time: any; value: number }[] = [];
  const plBubbleData: { time: any; value: number }[] = [];
  const ma200wData: { time: any; value: number }[] = [];
  const pi111Data: { time: any; value: number }[] = [];
  const pi350x2Data: { time: any; value: number }[] = [];
  const realizedData: { time: any; value: number }[] = [];
  const sthData: { time: any; value: number }[] = [];

  for (let i = 0; i < sourceDataset.length; i++) {
    const c = sourceDataset[i];
    const m = computedModels[i];

    candleData.push({
      time: c.time as any,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    });

    areaData.push({
      time: c.time as any,
      value: c.close,
    });

    if (c.volume != null && Number.isFinite(c.volume)) volumeData.push({
      time: c.time as any,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(16, 185, 129, 0.32)' : 'rgba(244, 63, 94, 0.32)',
    });

    plFairData.push({ time: c.time as any, value: m.fairValue });
    plSupportData.push({ time: c.time as any, value: m.support });
    plBubbleData.push({ time: c.time as any, value: m.bubble });
    ma200wData.push({ time: c.time as any, value: m.floor200w });

    if (m.pi111 !== undefined) {
      pi111Data.push({ time: c.time as any, value: m.pi111 });
    }
    if (m.pi350x2 !== undefined) {
      pi350x2Data.push({ time: c.time as any, value: Math.round(m.pi350x2 * (1.555 / 2)) });
    }

    realizedData.push({ time: c.time as any, value: m.realizedPrice });
    if (m.sthCostBasis !== undefined) {
      sthData.push({ time: c.time as any, value: m.sthCostBasis });
    }
  }

  // The ticker and current model estimates have no historical bar timestamp.
  // Never splice them into archived OHLC, area values or indicator series.

  // 90-Day Ornstein-Uhlenbeck Forward Probability Cone (P90, P75, P50, P25, P10)
  let future90Iso: string | null = null;
  let coneP90Data: { time: any; value: number }[] = [];
  let coneUpperData: { time: any; value: number }[] = [];
  let coneMedianData: { time: any; value: number }[] = [];
  let coneLowerData: { time: any; value: number }[] = [];
  let coneP10Data: { time: any; value: number }[] = [];

  if (input.showCone90D && input.coneOrigin && candleData.length > 0) {
    const spot0 = candleData[candleData.length - 1].close;
    const startIso = input.coneOrigin;
    const ouInput = buildDefaultInstitutionalInput({
      ...input.institutionalInput,
      spotPrice: spot0,
      avivRatio: spot0 / Math.max(1000, input.trueMarketMeanPrice),
    });
    const ouSeries = generateOrnsteinUhlenbeckConeSeries(
      ouInput,
      startIso,
      [0, 15, 30, 45, 60, 75, 90]
    );
    future90Iso = ouSeries[ouSeries.length - 1]?.time ?? null;

    coneP90Data = ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p90 }));
    coneUpperData = ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p75 }));
    coneMedianData = ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p50 }));
    coneLowerData = ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p25 }));
    coneP10Data = ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p10 }));
  }

  // Build Markers: Halving milestones + User Buy Execution Markers (▲ MUA) + Historic Pi Crosses
  const markers: any[] = [];
  const datasetTimes = new Set(sourceDataset.map(c => c.time));
  // An event belongs to the bar that contains it, never a nearby future bar.
  // Legacy weekly seeds start on Thursday, the studio supplies Monday bars.
  const weekDay = sourceDataset.length ? new Date(sourceDataset[0].time).getUTCDay() : 1;
  const eventBar = (iso: string) => {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return undefined;
    const offset = input.resolution === '1W' ? (new Date(t).getUTCDay() + 7 - weekDay) % 7 : 0;
    const day = new Date(t - offset * 86400000).toISOString().slice(0, 10);
    return datasetTimes.has(day) ? day : undefined;
  };

  if (input.showHalvingMarkers) {
    const rawMarkers = [
      {
        time: '2012-11-28',
        position: 'belowBar' as const,
        color: '#10B981',
        shape: 'arrowUp' as const,
        text: 'Halving 1 ($12)',
      },
      {
        time: '2013-11-30',
        position: 'aboveBar' as const,
        color: '#F43F5E',
        shape: 'circle' as const,
        text: input.isVi ? 'Đỉnh 2013 ($1.15k)' : '2013 Top ($1.15k)',
      },
      {
        time: '2015-01-14',
        position: 'belowBar' as const,
        color: '#06B6D4',
        shape: 'arrowUp' as const,
        text: input.isVi ? 'Đáy 2015 ($160)' : '2015 Floor ($160)',
      },
      {
        time: '2016-07-09',
        position: 'belowBar' as const,
        color: '#10B981',
        shape: 'arrowUp' as const,
        text: 'Halving 2 ($650)',
      },
      {
        time: '2017-12-16',
        position: 'aboveBar' as const,
        color: '#F43F5E',
        shape: 'circle' as const,
        text: input.isVi ? 'Đỉnh 2017 ($19.8k)' : '2017 Top ($19.8k)',
      },
      {
        time: '2018-12-15',
        position: 'belowBar' as const,
        color: '#06B6D4',
        shape: 'arrowUp' as const,
        text: input.isVi ? 'Đáy 2018 ($3.1k)' : '2018 Floor ($3.1k)',
      },
      {
        time: '2020-05-11',
        position: 'belowBar' as const,
        color: '#10B981',
        shape: 'arrowUp' as const,
        text: 'Halving 3 ($8.6k)',
      },
      {
        time: '2021-11-08',
        position: 'aboveBar' as const,
        color: '#F43F5E',
        shape: 'circle' as const,
        text: input.isVi ? 'Đỉnh 2021 ($69k)' : '2021 Top ($69k)',
      },
      {
        time: '2022-11-21',
        position: 'belowBar' as const,
        color: '#06B6D4',
        shape: 'arrowUp' as const,
        text: input.isVi ? 'Đáy FTX ($15.5k)' : 'FTX Floor ($15.5k)',
      },
      {
        time: '2024-04-20',
        position: 'belowBar' as const,
        color: '#10B981',
        shape: 'arrowUp' as const,
        text: 'Halving 4 ($63.8k)',
      },
      {
        time: '2025-10-06',
        position: 'aboveBar' as const,
        color: '#F43F5E',
        shape: 'circle' as const,
        text: input.isVi ? 'Đỉnh 10/2025 ($126k)' : 'Oct 2025 Top ($126k)',
      },
    ];

    rawMarkers.forEach((m) => {
      const time = eventBar(m.time);
      if (time) markers.push({ ...m, time });
    });
  }

  // Plot User Buy Execution Markers (▲ MUA) from Binance trade history or local ledger
  const buyTrades: { dateStr: string; price: number }[] = [];
  if (input.binancePortfolio?.recentTrades?.length) {
    input.binancePortfolio.recentTrades.filter(t => t.side === 'BUY' && Number.isFinite(t.time)).slice(0, 15).forEach((t) => {
      const dStr = new Date(t.time).toISOString().split('T')[0];
      buyTrades.push({ dateStr: dStr, price: t.price });
    });
  }
  if (input.transactions?.length) {
    input.transactions.filter(tx => tx.type === 'BUY').slice(0, 15).forEach((tx) => {
      const dStr = tx.date.split('T')[0];
      buyTrades.push({ dateStr: dStr, price: tx.priceUsd });
    });
  }

  buyTrades.forEach((bt) => {
    const time = eventBar(bt.dateStr);
    if (time) {
      markers.push({
        time,
        position: 'belowBar' as const,
        color: '#34D399',
        shape: 'arrowUp' as const,
        text: `▲ MUA $${Math.round(bt.price).toLocaleString()}`,
      });
    }
  });

  // Historic Pi Cycle Top Cross Markers (placed strictly belowBar so they never collide with aboveBar cycle peaks)
  const piCrossMarkers = [
    { time: '2013-04-09', position: 'belowBar' as const, color: '#F59E0B', shape: 'arrowUp' as const, text: 'Pi Cross 2013' },
    { time: '2013-12-04', position: 'belowBar' as const, color: '#F59E0B', shape: 'arrowUp' as const, text: 'Pi Cross 2013' },
    { time: '2017-12-16', position: 'belowBar' as const, color: '#F59E0B', shape: 'arrowUp' as const, text: 'Pi Cross 2017' },
    { time: '2021-04-14', position: 'belowBar' as const, color: '#F59E0B', shape: 'arrowUp' as const, text: 'Pi Cross 2021' },
  ];
  if (input.showHalvingMarkers) piCrossMarkers.forEach((m) => {
    const time = eventBar(m.time);
    if (time) markers.push({ ...m, time });
  });

  // Sort chronologically and deduplicate same-timestamp markers (lightweight-charts invariant)
  markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  const uniqueMarkers = markers.filter((m, idx, arr) => idx === 0 || m.time !== arr[idx - 1].time);

  return {
    sourceDataset,
    candleData,
    areaData,
    volumeData,
    plFairData,
    plSupportData,
    plBubbleData,
    ma200wData,
    pi111Data,
    pi350x2Data,
    realizedData,
    sthData,
    coneP90Data,
    coneUpperData,
    coneMedianData,
    coneLowerData,
    coneP10Data,
    future90Iso,
    uniqueMarkers,
  };
}

export interface BuildOscillatorDatasetInput {
  activeOscillator: Exclude<ChartOscillator, 'none'>;
  resolution: ChartResolution;
  bars?: typeof HISTORICAL_DAILY_CANDLES;
  isVi: boolean;
}

export interface OscillatorDatasetOutput {
  oscColor: string;
  oscTitle: string;
  oscData: { time: any; value: number }[];
  referenceLines: OscillatorReferenceLine[];
}

export function buildOscillatorDataset(
  input: BuildOscillatorDatasetInput
): OscillatorDatasetOutput {
  const sourceDataset = input.bars ?? (
    input.resolution === '1W' ? HISTORICAL_WEEKLY_CANDLES : HISTORICAL_DAILY_CANDLES);
  const computedModels = computeCycleSeriesForCandles(sourceDataset);
  const oscData: { time: any; value: number }[] = [];

  if (input.activeOscillator === 'mvrv') {
    for (let i = 0; i < sourceDataset.length; i++) {
      oscData.push({
        time: sourceDataset[i].time as any,
        value: computedModels[i]?.mvrv ?? 1.35,
      });
    }
    return {
      oscColor: '#06B6D4',
      oscTitle: 'MVRV',
      oscData,
      referenceLines: [
        { price: 1.0, color: '#10B981', title: input.isVi ? 'ĐÁY 1.0x' : 'FLOOR 1.0x' },
        { price: 2.27, color: '#F59E0B', title: input.isVi ? 'ĐỈNH ĐỘNG 2.27x' : 'DYN TOP 2.27x' },
        { price: 3.7, color: '#F43F5E', title: input.isVi ? 'CHUẨN CŨ 3.7x' : 'LEGACY 3.7x' },
      ],
    };
  }

  if (input.activeOscillator === 'puell') {
    for (let i = 0; i < sourceDataset.length; i++) {
      oscData.push({
        time: sourceDataset[i].time as any,
        value: computedModels[i]?.puell ?? 1.0,
      });
    }
    return {
      oscColor: '#A855F7',
      oscTitle: 'Puell',
      oscData,
      referenceLines: [
        { price: 0.6, color: '#10B981', title: '0.6x' },
        { price: 3.5, color: '#F43F5E', title: '3.5x' },
      ],
    };
  }

  if (input.activeOscillator === 'mayer') {
    for (let i = 0; i < sourceDataset.length; i++) {
      oscData.push({
        time: sourceDataset[i].time as any,
        value: computedModels[i]?.mayer ?? 1.0,
      });
    }
    return {
      oscColor: '#F59E0B',
      oscTitle: 'Mayer',
      oscData,
      referenceLines: [
        { price: 0.8, color: '#10B981', title: '0.8x' },
        { price: 1.75, color: '#F59E0B', title: input.isVi ? 'ĐỈNH ĐỘNG 1.75x' : 'DYN TOP 1.75x' },
        { price: 2.4, color: '#F43F5E', title: input.isVi ? 'CHUẨN CŨ 2.4x' : 'LEGACY 2.4x' },
      ],
    };
  }

  // RSI-14 (Wilder)
  let avgGain = 0;
  let avgLoss = 0;
  const period = 14;
  for (let i = 0; i < sourceDataset.length; i++) {
    if (i === 0) {
      oscData.push({ time: sourceDataset[i].time as any, value: 50 });
      continue;
    }
    const change = sourceDataset[i].close - sourceDataset[i - 1].close;
    const gain = change > 0 ? change : 0;
    const loss = change < 0 ? -change : 0;
    if (i <= period) {
      avgGain += gain / period;
      avgLoss += loss / period;
    } else {
      avgGain = (avgGain * (period - 1) + gain) / period;
      avgLoss = (avgLoss * (period - 1) + loss) / period;
    }
    const rs = avgLoss === 0 ? 100 : avgGain / avgLoss;
    const rsiVal = parseFloat((100 - 100 / (1 + rs)).toFixed(2));
    oscData.push({ time: sourceDataset[i].time as any, value: rsiVal });
  }
  return {
    oscColor: '#10B981',
    oscTitle: input.resolution === '1W' ? 'RSI 14W' : 'RSI 14D',
    oscData,
    referenceLines: [
      { price: 30, color: '#10B981', title: '30' },
      { price: 70, color: '#F43F5E', title: '70' },
    ],
  };
}

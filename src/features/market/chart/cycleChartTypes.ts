import type {
  CandlestickData as LWCandlestickData,
  IChartApi,
  ISeriesApi,
} from 'lightweight-charts';

export type ChartEngineType = 'macro_cycle' | 'tradingview_free';
export type ChartType = 'candle' | 'area';
export type ChartResolution = '1D' | '1W';
export type ChartRange = '90D' | '1Y' | '4Y' | 'ALL';
export type ChartOscillator = 'none' | 'mvrv' | 'puell' | 'mayer' | 'rsi';

export interface HoverHUDData {
  time: string;
  open?: number;
  high?: number;
  low?: number;
  close: number;
  volume?: number;
  fairValue?: number;
  supportValue?: number;
  bubbleValue?: number;
  floor200w?: number;
  piTarget?: number;
  realizedPrice?: number;
  sthValue?: number;
  discountPct?: number;
}

export interface CycleChartSeriesBundle {
  candle: ISeriesApi<'Candlestick'>;
  area: ISeriesApi<'Area'>;
  volume: ISeriesApi<'Histogram'>;
  powerLawFair: ISeriesApi<'Line'>;
  powerLawSupport: ISeriesApi<'Line'>;
  powerLawBubble: ISeriesApi<'Line'>;
  ma200w: ISeriesApi<'Line'>;
  piCycle111: ISeriesApi<'Line'>;
  piCycle350x2: ISeriesApi<'Line'>;
  realizedPrice: ISeriesApi<'Line'>;
  sth: ISeriesApi<'Line'>;
  coneP90: ISeriesApi<'Line'>;
  coneUpper: ISeriesApi<'Line'>;
  coneMedian: ISeriesApi<'Line'>;
  coneLower: ISeriesApi<'Line'>;
  coneP10: ISeriesApi<'Line'>;
}

export interface OscillatorReferenceLine {
  price: number;
  color: string;
  title: string;
}

export interface CycleChartSyncRefs {
  subChartRef: React.MutableRefObject<IChartApi | null>;
  oscSeriesRef: React.MutableRefObject<ISeriesApi<'Line'> | null>;
  isSyncingMainRef: React.MutableRefObject<boolean>;
  isSyncingSubRef: React.MutableRefObject<boolean>;
  isSyncingCrosshairRef: React.MutableRefObject<boolean>;
}

export type MainCandlePoint = LWCandlestickData;

import {
  ColorType,
  PriceScaleMode,
  type DeepPartial,
  type ChartOptions,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';
import type { ChartType, CycleChartSeriesBundle } from './cycleChartTypes';

export function getChartThemeColors(isDarkChart: boolean) {
  return {
    surfaceBg: isDarkChart ? '#111622' : '#FFFFFF',
    gridColor: isDarkChart ? '#1A2133' : '#F1F5F9',
    borderColor: isDarkChart ? '#1E273B' : '#EEF0F5',
    textColor: isDarkChart ? '#94A3B8' : '#64748B',
    areaLineColor: isDarkChart ? '#E2E8F0' : '#191F2C',
    areaTopColor: isDarkChart ? 'rgba(139, 92, 246, 0.22)' : 'rgba(60, 117, 213, 0.12)',
    areaBottomColor: isDarkChart ? 'rgba(139, 92, 246, 0.01)' : 'rgba(60, 117, 213, 0.0)',
  };
}

export function buildMainChartOptions(params: {
  width: number;
  height: number;
  isDarkChart: boolean;
  isLogScale: boolean;
  showTimeScale: boolean;
}): DeepPartial<ChartOptions> {
  const palette = getChartThemeColors(params.isDarkChart);
  return {
    width: params.width,
    height: params.height,
    layout: {
      background: { type: ColorType.Solid, color: palette.surfaceBg },
      textColor: palette.textColor,
      fontSize: 11,
      fontFamily: '"Inter", -apple-system, sans-serif',
    },
    grid: {
      vertLines: { color: palette.gridColor },
      horzLines: { color: palette.gridColor, visible: false },
    },
    crosshair: {
      vertLine: { color: '#94A3B8', width: 1, style: 3 },
      horzLine: { color: '#94A3B8', width: 1, style: 3 },
    },
    rightPriceScale: {
      borderColor: palette.borderColor,
      mode: params.isLogScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      alignLabels: true,
      scaleMargins: { top: 0.06, bottom: 0.08 },
    },
    timeScale: {
      borderColor: palette.borderColor,
      timeVisible: false,
      minBarSpacing: 0.02,
      visible: params.showTimeScale,
      rightOffset: 24,
    },
    localization: {
      priceFormatter: (p: number) => '$' + Math.round(p).toLocaleString('en-US'),
    },
  };
}

export function buildSubChartOptions(params: {
  width: number;
  height?: number;
  isDarkChart: boolean;
}): DeepPartial<ChartOptions> {
  const palette = getChartThemeColors(params.isDarkChart);
  return {
    width: params.width,
    height: params.height ?? 190,
    layout: {
      background: { type: ColorType.Solid, color: palette.surfaceBg },
      textColor: palette.textColor,
      fontSize: 10,
      fontFamily: '"Inter", -apple-system, sans-serif',
    },
    grid: {
      vertLines: { color: palette.gridColor },
      horzLines: { color: palette.gridColor, visible: false },
    },
    crosshair: {
      vertLine: { color: '#94A3B8', width: 1, style: 3 },
      horzLine: { color: '#94A3B8', width: 1, style: 3 },
    },
    rightPriceScale: {
      borderColor: palette.borderColor,
      mode: PriceScaleMode.Normal,
      alignLabels: true,
    },
    timeScale: {
      borderColor: palette.borderColor,
      timeVisible: false,
      minBarSpacing: 0.02,
    },
    localization: {
      priceFormatter: (p: number) => p.toFixed(2),
    },
  };
}

export function createMainChartSeries(
  chart: IChartApi,
  opts: { isDarkChart: boolean; chartType: ChartType }
): CycleChartSeriesBundle {
  const palette = getChartThemeColors(opts.isDarkChart);

  // 1. Candlestick Series (Core Axis Label #1: Spot Live)
  const candle = chart.addCandlestickSeries({
    upColor: '#16A34A',
    downColor: '#DC2626',
    borderVisible: false,
    wickUpColor: '#16A34A',
    wickDownColor: '#DC2626',
    visible: opts.chartType === 'candle',
    lastValueVisible: true,
    priceLineVisible: true,
  });

  // 2. Smooth Area Series (LookIntoBitcoin Clean Charcoal / Light Slate Price Line)
  const area = chart.addAreaSeries({
    topColor: palette.areaTopColor,
    bottomColor: palette.areaBottomColor,
    lineColor: palette.areaLineColor,
    lineWidth: 2,
    visible: opts.chartType === 'area',
    lastValueVisible: opts.chartType === 'area',
    priceLineVisible: opts.chartType === 'area',
  });

  // 3. Volume Histogram Series (Bottom 16% overlay)
  const volume = chart.addHistogramSeries({
    priceFormat: { type: 'volume' },
    priceScaleId: 'volume_scale',
    lastValueVisible: false,
    priceLineVisible: false,
  });
  chart.priceScale('volume_scale').applyOptions({
    scaleMargins: {
      top: 0.84,
      bottom: 0,
    },
    visible: false,
  });

  // 4. Power Law Fair Value (axis label moved to Interactive Legend Bar to prevent Y-axis pill overlap)
  const powerLawFair = chart.addLineSeries({
    color: '#7C3AED',
    lineWidth: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  const powerLawSupport = chart.addLineSeries({
    color: '#10B981',
    lineWidth: 1,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
    autoscaleInfoProvider: () => null,
  });

  const powerLawBubble = chart.addLineSeries({
    color: '#F43F5E',
    lineWidth: 1,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
    autoscaleInfoProvider: () => null,
  });

  // 5. 200-Week MA Historical Support Band (Core Anchor #1 on Y-axis alongside Spot)
  const ma200w = chart.addLineSeries({
    color: '#10B981', // green — matches legend swatch for 200W MA
    lineWidth: 2,
    title: '200W MA',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  // 6. Pi Cycle Top Indicator (values shown in Interactive Legend Bar)
  const piCycle111 = chart.addLineSeries({
    color: '#FBBF24', // light amber (111DMA) — same family as Pi Cycle legend swatch
    lineWidth: 2,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  const piCycle350x2 = chart.addLineSeries({
    color: '#F59E0B', // orange (350DMA×2 = Pi Cycle Top readout) — matches legend swatch
    lineWidth: 2,
    lineStyle: 0,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  // 7. On-Chain Realized Price Floor (Core Anchor #2 on Y-axis alongside Spot)
  const realizedPrice = chart.addLineSeries({
    color: '#3B82F6',
    lineWidth: 2,
    lineStyle: 2,
    title: 'Realized',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  // 8. 155D STH Cost Basis VWAP (value shown in Interactive Legend Bar)
  const sth = chart.addLineSeries({
    color: '#06B6D4',
    lineWidth: 2,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  // 9. 90-Day Ornstein-Uhlenbeck Mean-Reverting Probability Cone (shown in Legend Bar)
  const coneP90 = chart.addLineSeries({
    color: '#10B981',
    lineWidth: 1,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  const coneUpper = chart.addLineSeries({
    color: '#10B981',
    lineWidth: 2,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  const coneMedian = chart.addLineSeries({
    color: '#A855F7',
    lineWidth: 2,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  const coneLower = chart.addLineSeries({
    color: '#F43F5E',
    lineWidth: 2,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  const coneP10 = chart.addLineSeries({
    color: '#F43F5E',
    lineWidth: 1,
    lineStyle: 2,
    title: '',
    lastValueVisible: false,
    priceLineVisible: false,
  });

  return {
    candle,
    area,
    volume,
    powerLawFair,
    powerLawSupport,
    powerLawBubble,
    ma200w,
    piCycle111,
    piCycle350x2,
    realizedPrice,
    sth,
    coneP90,
    coneUpper,
    coneMedian,
    coneLower,
    coneP10,
  };
}

/**
 * Synchronize Light/Dark theme colors across main & sub charts without destroying instances.
 */
export function applyChartThemePalette(
  mainChart: IChartApi | null,
  areaSeries: ISeriesApi<'Area'> | null,
  subChart: IChartApi | null,
  isDarkChart: boolean
): void {
  const palette = getChartThemeColors(isDarkChart);

  if (mainChart) {
    mainChart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.surfaceBg },
        textColor: palette.textColor,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor, visible: false },
      },
      rightPriceScale: { borderColor: palette.borderColor },
      timeScale: { borderColor: palette.borderColor },
    });
  }

  if (areaSeries) {
    areaSeries.applyOptions({
      lineColor: palette.areaLineColor,
      topColor: palette.areaTopColor,
      bottomColor: palette.areaBottomColor,
    });
  }

  if (subChart) {
    subChart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.surfaceBg },
        textColor: palette.textColor,
      },
      grid: {
        vertLines: { color: palette.gridColor },
        horzLines: { color: palette.gridColor, visible: false },
      },
      rightPriceScale: { borderColor: palette.borderColor },
      timeScale: { borderColor: palette.borderColor },
    });
  }
}

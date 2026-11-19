import { ChartStudioToolbar } from './chart/ChartStudioToolbar';
import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  IChartApi,
  ISeriesApi,
  CandlestickData as LWCandlestickData,
  ColorType,
  PriceScaleMode,
} from 'lightweight-charts';
import { useTerminalStore } from '../../store/useTerminalStore';
import { formatUSD } from '../../lib/formatters';
import { useUnifiedMetrics } from '../../lib/metricsSelector';
import {
  HISTORICAL_DAILY_CANDLES,
  HISTORICAL_WEEKLY_CANDLES,
} from '../../data/historicalMultiCycleCandles';
import {
  computeCycleSeriesForCandles,
} from '../../domain/quant/cycleModelMath';
import {
  buildDefaultInstitutionalInput,
  generateOrnsteinUhlenbeckConeSeries,
} from '../../domain/quant/quantEngine';
import { computeCycleStudioChartHeight } from '../../domain/quant/cycleViewModel';
import {
  Maximize2,
  Minimize2,
  Activity,
  Compass,
  CandlestickChart,
  TrendingUp,
} from 'lucide-react';

interface HoverHUDData {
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

export const AppleCycleChart: React.FC = () => {
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const setExperienceMode = useTerminalStore((s) => s.setExperienceMode);
  const isPro = experienceMode === 'pro';
  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  const [engineType] = useState<'macro_cycle' | 'tradingview_free'>('macro_cycle');

  // Series refs
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const powerLawFairRef = useRef<ISeriesApi<'Line'> | null>(null);
  const powerLawSupportRef = useRef<ISeriesApi<'Line'> | null>(null);
  const powerLawBubbleRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma200wRef = useRef<ISeriesApi<'Line'> | null>(null);
  const piCycle111Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const piCycle350x2Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const realizedPriceRef = useRef<ISeriesApi<'Line'> | null>(null);
  const sthSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const coneP90Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const coneUpperRef = useRef<ISeriesApi<'Line'> | null>(null);
  const coneMedianRef = useRef<ISeriesApi<'Line'> | null>(null);
  const coneLowerRef = useRef<ISeriesApi<'Line'> | null>(null);
  const coneP10Ref = useRef<ISeriesApi<'Line'> | null>(null);

  // Sub-pane oscillator refs & synchronization locks
  const subChartContainerRef = useRef<HTMLDivElement>(null);
  const subChartRef = useRef<IChartApi | null>(null);
  const oscSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const lastOscTimeRef = useRef<any>(null);
  const isSyncingMainRef = useRef(false);
  const isSyncingSubRef = useRef(false);
  const isSyncingCrosshairRef = useRef(false);

  // User price line refs
  const userPriceLinesRef = useRef<any[]>([]);
  const lastCandleRef = useRef<LWCandlestickData | null>(null);
  const lastVisibleRangeKeyRef = useRef<string>('');

  const livePrice = useTerminalStore((s) => s.ticker.price) || 75897;
  const locale = useTerminalStore((s) => s.locale);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const isDarkChart = resolvedTheme === 'dark';
  const binancePortfolio = useTerminalStore((s) => s.binancePortfolio);
  const transactions = useTerminalStore((s) => s.transactions);

  const isVi = locale === 'vi';

  const [chartType, setChartType] = useState<'candle' | 'area'>('area');
  const [resolution, setResolution] = useState<'1D' | '1W'>('1D');
  const [activeRange, setActiveRange] = useState<'90D' | '1Y' | '4Y' | 'ALL'>('ALL');
  const [isLogScale, setIsLogScale] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [activeOscillator, setActiveOscillator] = useState<'none' | 'mvrv' | 'puell' | 'mayer' | 'rsi'>('none');

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);
  const [visibleModels, setVisibleModels] = useState<Set<string>>(
    new Set(['picycle', '200w', 'realized', 'sth', 'cone90d'])
  );
  const [showHalvingMarkers, setShowHalvingMarkers] = useState(true);
  const confluence = useTerminalStore((s) => s.confluenceResult);
  const chartControlsRequest = useTerminalStore((s) => s.chartControlsRequest);

  useEffect(() => {
    if (!chartControlsRequest) return;
    if (chartControlsRequest.resolution) setResolution(chartControlsRequest.resolution);
    if (chartControlsRequest.activeOscillator) {
      setActiveOscillator(chartControlsRequest.activeOscillator);
    }
    if (chartControlsRequest.chartType) setChartType(chartControlsRequest.chartType);
    if (chartControlsRequest.activeRange) setActiveRange(chartControlsRequest.activeRange);
    if (chartControlsRequest.visibleModels) {
      setVisibleModels(new Set(chartControlsRequest.visibleModels));
    }
  }, [chartControlsRequest]);

  const toggleModel = (model: string) => {
    setVisibleModels((prev) => {
      const next = new Set(prev);
      if (next.has(model)) {
        next.delete(model);
      } else {
        next.add(model);
      }
      return next;
    });
  };

  const toggleAllModels = () => {
    const allModels = ['powerlaw', '200w', 'picycle', 'realized', 'sth', 'cone90d'];
    const allOn = allModels.every((m) => visibleModels.has(m));
    if (allOn) {
      setVisibleModels(new Set());
    } else {
      setVisibleModels(new Set(allModels));
    }
  };

  const [hoverData, setHoverData] = useState<HoverHUDData | null>(null);

  const liveCoinMetrics = useTerminalStore((s) => s.liveCoinMetrics);
  const realCyclePoints = useTerminalStore((s) => s.realCyclePoints);
  const quantMaster = useTerminalStore((s) => s.quantMaster);

  const latestCyclePoint = realCyclePoints.length > 0 ? realCyclePoints[realCyclePoints.length - 1] : null;
  const metrics = useUnifiedMetrics();
  const latestPi350x2 = metrics.piCycleTop;
  const latestPi111 = metrics.sma111d;
  const latestFloor200w = metrics.floorSma200w;
  const latestFairValue = metrics.powerLawFairValue;
  const latestFloorSupport = metrics.powerLawFloorSupport;
  const latestBubbleCeiling = metrics.powerLawBubbleCeiling;
  const latestRealizedPrice = metrics.realizedPrice;
  const latestSthCostBasis = metrics.sthCostBasis;
  const liveMvrv = metrics.mvrv;

  // 1. Initialize Main Lightweight Chart Canvas
  useEffect(() => {
    if (engineType !== 'macro_cycle') return;
    if (!chartContainerRef.current) return;

    const measuredInitHeight = Math.floor(chartContainerRef.current.clientHeight);
    const mainHeight = measuredInitHeight > 220
      ? measuredInitHeight
      : computeCycleStudioChartHeight({
          viewportHeight: window.innerHeight,
          isFullscreen,
          hasOscillator: activeOscillator !== 'none',
        });

    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth,
      height: mainHeight,
      layout: {
        background: { type: ColorType.Solid, color: isDarkChart ? '#111622' : '#FFFFFF' },
        textColor: isDarkChart ? '#94A3B8' : '#64748B',
        fontSize: 11,
        fontFamily: '"Inter", -apple-system, sans-serif',
      },
      grid: {
        vertLines: { color: isDarkChart ? '#1A2133' : '#F1F5F9' },
        horzLines: { color: isDarkChart ? '#1A2133' : '#F1F5F9' },
      },
      crosshair: {
        vertLine: { color: '#94A3B8', width: 1, style: 3 },
        horzLine: { color: '#94A3B8', width: 1, style: 3 },
      },
      rightPriceScale: {
        borderColor: isDarkChart ? '#1E273B' : '#EEF0F5',
        mode: isLogScale ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
        alignLabels: true,
        scaleMargins: { top: 0.06, bottom: 0.08 },
      },
      timeScale: {
        borderColor: isDarkChart ? '#1E273B' : '#EEF0F5',
        timeVisible: true,
        visible: activeOscillator === 'none',
      },
      localization: {
        priceFormatter: (p: number) => '$' + Math.round(p).toLocaleString('en-US'),
      },
    });

    chartRef.current = chart;

    // 1. Candlestick Series (Core Axis Label #1: Spot Live)
    const candleSeries = chart.addCandlestickSeries({
      upColor: '#16A34A',
      downColor: '#DC2626',
      borderVisible: false,
      wickUpColor: '#16A34A',
      wickDownColor: '#DC2626',
      visible: chartType === 'candle',
      lastValueVisible: true,
      priceLineVisible: true,
    });
    candleSeriesRef.current = candleSeries;

    // 2. Smooth Area Series (LookIntoBitcoin Clean Charcoal / Light Slate Price Line)
    const areaSeries = chart.addAreaSeries({
      topColor: isDarkChart ? 'rgba(139, 92, 246, 0.22)' : 'rgba(60, 117, 213, 0.12)',
      bottomColor: isDarkChart ? 'rgba(139, 92, 246, 0.01)' : 'rgba(60, 117, 213, 0.0)',
      lineColor: isDarkChart ? '#E2E8F0' : '#191F2C',
      lineWidth: 2,
      visible: chartType === 'area',
      lastValueVisible: chartType === 'area',
      priceLineVisible: chartType === 'area',
    });
    areaSeriesRef.current = areaSeries;

    // 3. Volume Histogram Series (Bottom 16% overlay)
    const volumeSeries = chart.addHistogramSeries({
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
    volumeSeriesRef.current = volumeSeries;

    // 4. Power Law Fair Value (Core Axis Label #2)
    const plFair = chart.addLineSeries({
      color: '#7C3AED',
      lineWidth: 2,
      title: 'Power Law',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    powerLawFairRef.current = plFair;

    // Secondary Bands: exclude from Y-axis autoscale so they don't stretch the chart to $900k
    const plSupport = chart.addLineSeries({
      color: '#10B981',
      lineWidth: 1,
      lineStyle: 2,
      title: '',
      lastValueVisible: false,
      priceLineVisible: false,
      autoscaleInfoProvider: () => null,
    });
    powerLawSupportRef.current = plSupport;

    const plBubble = chart.addLineSeries({
      color: '#F43F5E',
      lineWidth: 1,
      lineStyle: 2,
      title: '',
      lastValueVisible: false,
      priceLineVisible: false,
      autoscaleInfoProvider: () => null,
    });
    powerLawBubbleRef.current = plBubble;

    // 5. 200-Week MA Historical Support Band (Core Axis Label #3)
    const ma200w = chart.addLineSeries({
      color: '#F59E0B',
      lineWidth: 2,
      title: '200W MA',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    ma200wRef.current = ma200w;

    // 6. Pi Cycle Top Indicator (Exact LookInto Colors: Orange 111 DMA & Green 350 DMA x 2)
    const pi111 = chart.addLineSeries({
      color: '#F59E0B',
      lineWidth: 2,
      lineStyle: 0,
      title: '111 DMA',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    piCycle111Ref.current = pi111;

    const pi350x2 = chart.addLineSeries({
      color: '#10B981',
      lineWidth: 2,
      lineStyle: 0,
      title: '1.555×350DMA',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    piCycle350x2Ref.current = pi350x2;

    // 7. On-Chain Realized Price Floor (Tagged on Y-Axis for SSOT clarity)
    const realized = chart.addLineSeries({
      color: '#3B82F6',
      lineWidth: 2,
      lineStyle: 2,
      title: 'Realized',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    realizedPriceRef.current = realized;

    // 8. 155D STH Cost Basis VWAP (Tagged on Y-Axis for comparison with Glassnode $74.1k STH)
    const sth = chart.addLineSeries({
      color: '#06B6D4',
      lineWidth: 2,
      lineStyle: 2,
      title: 'STH 155D',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    sthSeriesRef.current = sth;

    // 9. 90-Day Ornstein-Uhlenbeck Mean-Reverting Probability Cone (P90, P75, P50, P25, P10)
    const coneP90 = chart.addLineSeries({
      color: '#10B981',
      lineWidth: 1,
      lineStyle: 2,
      title: 'OU P90',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    coneP90Ref.current = coneP90;

    const coneUpper = chart.addLineSeries({
      color: '#10B981',
      lineWidth: 2,
      lineStyle: 2,
      title: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    coneUpperRef.current = coneUpper;

    const coneMedian = chart.addLineSeries({
      color: '#A855F7',
      lineWidth: 2,
      lineStyle: 2,
      title: 'OU P50',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    coneMedianRef.current = coneMedian;

    const coneLower = chart.addLineSeries({
      color: '#F43F5E',
      lineWidth: 2,
      lineStyle: 2,
      title: '',
      lastValueVisible: false,
      priceLineVisible: false,
    });
    coneLowerRef.current = coneLower;

    const coneP10 = chart.addLineSeries({
      color: '#F43F5E',
      lineWidth: 1,
      lineStyle: 2,
      title: 'OU P10',
      lastValueVisible: true,
      priceLineVisible: false,
    });
    coneP10Ref.current = coneP10;

    // Subscribe to Crosshair Move for Floating HUD & Sub-Chart Crosshair Sync
    chart.subscribeCrosshairMove((param) => {
      if (subChartRef.current && oscSeriesRef.current && !isSyncingCrosshairRef.current) {
        isSyncingCrosshairRef.current = true;
        try {
          if (param.time) {
            (subChartRef.current as any).setCrosshairPosition?.(0, param.time, oscSeriesRef.current);
          } else {
            (subChartRef.current as any).clearCrosshairPosition?.();
          }
        } catch {}
        isSyncingCrosshairRef.current = false;
      }

      if (!param.time || !param.seriesData) {
        setHoverData(null);
        return;
      }

      const activeSeries = chartType === 'candle' ? candleSeries : areaSeries;
      const point = param.seriesData.get(activeSeries) as any;
      const volPoint = param.seriesData.get(volumeSeries) as any;
      const fairPoint = param.seriesData.get(plFair) as any;
      const supPoint = param.seriesData.get(plSupport) as any;
      const bubPoint = param.seriesData.get(plBubble) as any;
      const floorPoint = param.seriesData.get(ma200w) as any;
      const piPoint = param.seriesData.get(pi350x2) as any;
      const realPoint = param.seriesData.get(realized) as any;
      const sthPoint = param.seriesData.get(sth) as any;

      if (point) {
        const cVal = point.close ?? point.value;
        const fVal = fairPoint?.value;
        const discount = fVal ? Math.round(((cVal - fVal) / fVal) * 100) : undefined;

        setHoverData({
          time: String(param.time),
          open: point.open,
          high: point.high,
          low: point.low,
          close: cVal,
          volume: volPoint?.value,
          fairValue: fVal,
          supportValue: supPoint?.value,
          bubbleValue: bubPoint?.value,
          floor200w: floorPoint?.value,
          piTarget: piPoint?.value,
          realizedPrice: realPoint?.value,
          sthValue: sthPoint?.value,
          discountPct: discount,
        });
      }
    });

    let lastWidth = Math.floor(chartContainerRef.current.clientWidth);
    let lastHeight = mainHeight;

    const handleResize = () => {
      const el = chartContainerRef.current;
      if (!el || !chartRef.current) return;
      const nextWidth = Math.floor(el.clientWidth);
      const measuredHeight = Math.floor(el.clientHeight);
      const nextHeight = measuredHeight > 220
        ? measuredHeight
        : computeCycleStudioChartHeight({
            viewportHeight: window.innerHeight,
            isFullscreen,
            hasOscillator: activeOscillator !== 'none',
          });
      if (nextWidth > 0 && (Math.abs(nextWidth - lastWidth) > 1 || Math.abs(nextHeight - lastHeight) > 1)) {
        lastWidth = nextWidth;
        lastHeight = nextHeight;
        chartRef.current.applyOptions({
          width: nextWidth,
          height: nextHeight,
        });
      }
    };

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => requestAnimationFrame(handleResize))
      : null;
    resizeObserver?.observe(chartContainerRef.current);
    window.addEventListener('resize', handleResize);
    requestAnimationFrame(handleResize);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      chart.remove();
      chartRef.current = null;
    };
  }, [engineType, locale]);

  // Fast option sync when toggling oscillator sub-pane or fullscreen without destroying candle data
  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.applyOptions({
      timeScale: { visible: activeOscillator === 'none' },
    });
    const raf = requestAnimationFrame(() => {
      if (!chartContainerRef.current || !chartRef.current) return;
      const measuredH = Math.floor(chartContainerRef.current.clientHeight);
      const nextH = measuredH > 220
        ? measuredH
        : computeCycleStudioChartHeight({
            viewportHeight: window.innerHeight,
            isFullscreen,
            hasOscillator: activeOscillator !== 'none',
          });
      chartRef.current.applyOptions({
        width: Math.floor(chartContainerRef.current.clientWidth),
        height: nextH,
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeOscillator, isFullscreen]);

  // 2. Feed Full 15-Year Dataset (2011 - 2026), Overlays & Buy Execution Markers
  useEffect(() => {
    if (engineType !== 'macro_cycle') return;

    const sourceDataset =
      resolution === '1W' ? HISTORICAL_WEEKLY_CANDLES : HISTORICAL_DAILY_CANDLES;

    const computedModels = computeCycleSeriesForCandles(sourceDataset);

    const candleData: LWCandlestickData[] = [];
    const areaData: any[] = [];
    const volumeData: any[] = [];
    const plFairData: any[] = [];
    const plSupportData: any[] = [];
    const plBubbleData: any[] = [];
    const ma200wData: any[] = [];
    const pi111Data: any[] = [];
    const pi350x2Data: any[] = [];
    const realizedData: any[] = [];
    const sthData: any[] = [];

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

      volumeData.push({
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

    if (latestCyclePoint) {
      const targetSma111 = latestCyclePoint.sma111d || 76159;
      const targetPi350 = Math.round((latestCyclePoint.piCycleTop || 151524) * (1.555 / 2));
      const liveTime = latestCyclePoint.time as any;
      const lastCandleTime = candleData[candleData.length - 1]?.time;
      const targetTime = (liveTime && liveTime > lastCandleTime) ? liveTime : lastCandleTime;

      if (pi111Data.length > 0) {
        const lastPi111 = pi111Data[pi111Data.length - 1];
        lastPi111.value = targetSma111;
        if (lastPi111.time !== targetTime) {
          pi111Data.push({ time: targetTime, value: targetSma111 });
        }
      }

      if (pi350x2Data.length > 0) {
        const lastPi350 = pi350x2Data[pi350x2Data.length - 1];
        lastPi350.value = targetPi350;
        if (lastPi350.time !== targetTime) {
          pi350x2Data.push({ time: targetTime, value: targetPi350 });
        }
      }

      if (latestCyclePoint.sthCostBasis && sthData.length > 0) {
        const lastSth = sthData[sthData.length - 1];
        lastSth.value = latestCyclePoint.sthCostBasis;
        if (lastSth.time !== targetTime) {
          sthData.push({ time: targetTime, value: latestCyclePoint.sthCostBasis });
        }
      }

      const targetFair = latestCyclePoint.powerLawFairValue || 88478;
      const targetSupport = Math.round(targetFair * 0.55);
      const targetBubble = Math.round(targetFair * 2.3);

      if (plFairData.length > 0) {
        const lastFair = plFairData[plFairData.length - 1];
        lastFair.value = targetFair;
        if (lastFair.time !== targetTime) {
          plFairData.push({ time: targetTime, value: targetFair });
        }
      }

      if (plBubbleData.length > 0) {
        const lastBubble = plBubbleData[plBubbleData.length - 1];
        lastBubble.value = targetBubble;
        if (lastBubble.time !== targetTime) {
          plBubbleData.push({ time: targetTime, value: targetBubble });
        }
      }

      if (plSupportData.length > 0) {
        const lastSupport = plSupportData[plSupportData.length - 1];
        lastSupport.value = targetSupport;
        if (lastSupport.time !== targetTime) {
          plSupportData.push({ time: targetTime, value: targetSupport });
        }
      }
    }

    // Strict 1:1 SSOT Parity for 200W MA, Realized Price & STH 155D Cost Basis across all pages
    if (ma200wData.length > 0 && latestFloor200w > 0) {
      ma200wData[ma200wData.length - 1].value = Math.round(latestFloor200w);
    }
    if (realizedData.length > 0 && latestRealizedPrice > 0) {
      realizedData[realizedData.length - 1].value = Math.round(latestRealizedPrice);
    }
    if (sthData.length > 0 && latestSthCostBasis > 0) {
      sthData[sthData.length - 1].value = Math.round(latestSthCostBasis);
    }

    if (livePrice && candleData.length > 0) {
      const lastBar = candleData[candleData.length - 1];
      candleData[candleData.length - 1] = {
        ...lastBar,
        high: Math.max(lastBar.high, livePrice),
        low: Math.min(lastBar.low, livePrice),
        close: livePrice,
      };
      if (areaData.length > 0) {
        areaData[areaData.length - 1] = {
          ...areaData[areaData.length - 1],
          value: livePrice,
        };
      }
    }

    candleSeriesRef.current?.setData(candleData);
    areaSeriesRef.current?.setData(areaData);
    volumeSeriesRef.current?.setData(volumeData);

    const showPL = visibleModels.has('powerlaw');
    const show200W = visibleModels.has('200w');
    const showPi = visibleModels.has('picycle');
    const showRealized = visibleModels.has('realized');
    const showSTH = visibleModels.has('sth');
    const showCone90D = visibleModels.has('cone90d');

    powerLawFairRef.current?.setData(showPL ? plFairData : []);
    powerLawSupportRef.current?.setData(showPL ? plSupportData : []);
    powerLawBubbleRef.current?.setData(showPL ? plBubbleData : []);
    ma200wRef.current?.setData(show200W ? ma200wData : []);
    piCycle111Ref.current?.setData(showPi ? pi111Data : []);
    piCycle350x2Ref.current?.setData(showPi ? pi350x2Data : []);
    realizedPriceRef.current?.setData(showRealized ? realizedData : []);
    sthSeriesRef.current?.setData(showSTH ? sthData : []);

    // Build 90-Day Ornstein-Uhlenbeck Forward Probability Cone (P90, P75, P50, P25, P10) starting from latest candle
    let future90Iso: string | null = null;
    if (showCone90D && candleData.length > 0) {
      const lastItem = candleData[candleData.length - 1];
      const spot0 = livePrice > 0 ? livePrice : lastItem.close;
      const startIso = String(lastItem.time);
      const ouInput = buildDefaultInstitutionalInput({
        ...metrics.institutionalInput,
        spotPrice: spot0,
        avivRatio: spot0 / Math.max(1000, metrics.trueMarketMeanPrice),
      });
      const ouSeries = generateOrnsteinUhlenbeckConeSeries(
        ouInput,
        startIso,
        [0, 15, 30, 45, 60, 75, 90]
      );
      future90Iso = ouSeries[ouSeries.length - 1]?.time ?? null;

      coneP90Ref.current?.setData(
        ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p90 }))
      );
      coneUpperRef.current?.setData(
        ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p75 }))
      );
      coneMedianRef.current?.setData(
        ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p50 }))
      );
      coneLowerRef.current?.setData(
        ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p25 }))
      );
      coneP10Ref.current?.setData(
        ouSeries.map((pt) => ({ time: pt.time as any, value: pt.p10 }))
      );
    } else {
      coneP90Ref.current?.setData([]);
      coneUpperRef.current?.setData([]);
      coneMedianRef.current?.setData([]);
      coneLowerRef.current?.setData([]);
      coneP10Ref.current?.setData([]);
    }

    // Build Markers: Halving milestones + User Buy Execution Markers (▲ MUA)
    const markers: any[] = [];
    const startTime = sourceDataset[0].time;
    const endTime = sourceDataset[sourceDataset.length - 1].time;
    const datasetTimes = sourceDataset.map((c) => c.time);

    const findClosestCandleTime = (isoDateStr: string) => {
      let closest = datasetTimes[0];
      let minDiff = Infinity;
      const targetMs = new Date(isoDateStr).getTime();
      for (const t of datasetTimes) {
        const diff = Math.abs(new Date(t).getTime() - targetMs);
        if (diff < minDiff) {
          minDiff = diff;
          closest = t;
        }
      }
      return { closest, minDiff };
    };

    if (showHalvingMarkers) {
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
          text: isVi ? 'Đỉnh 2013 ($1.15k)' : '2013 Top ($1.15k)',
        },
        {
          time: '2015-01-14',
          position: 'belowBar' as const,
          color: '#06B6D4',
          shape: 'arrowUp' as const,
          text: isVi ? 'Đáy 2015 ($160)' : '2015 Floor ($160)',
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
          text: isVi ? 'Đỉnh 2017 ($19.8k)' : '2017 Top ($19.8k)',
        },
        {
          time: '2018-12-15',
          position: 'belowBar' as const,
          color: '#06B6D4',
          shape: 'arrowUp' as const,
          text: isVi ? 'Đáy 2018 ($3.1k)' : '2018 Floor ($3.1k)',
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
          text: isVi ? 'Đỉnh 2021 ($69k)' : '2021 Top ($69k)',
        },
        {
          time: '2022-11-21',
          position: 'belowBar' as const,
          color: '#06B6D4',
          shape: 'arrowUp' as const,
          text: isVi ? 'Đáy FTX ($15.5k)' : 'FTX Floor ($15.5k)',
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
          text: isVi ? 'Đỉnh 10/2025 ($126k)' : 'Oct 2025 Top ($126k)',
        },
      ];

      rawMarkers.forEach((m) => {
        if (m.time >= startTime && m.time <= endTime) {
          const { closest, minDiff } = findClosestCandleTime(m.time);
          if (minDiff < 14 * 86400000) {
            markers.push({ ...m, time: closest });
          }
        }
      });
    }

    // Plot User Buy Execution Markers (▲ MUA) from Binance trade history or local ledger
    const buyTrades: { dateStr: string; price: number }[] = [];
    if (binancePortfolio?.recentTrades?.length) {
      binancePortfolio.recentTrades.slice(0, 15).forEach((t) => {
        const dStr = new Date(t.time).toISOString().split('T')[0];
        buyTrades.push({ dateStr: dStr, price: t.price });
      });
    }
    if (transactions?.length) {
      transactions.slice(0, 15).forEach((tx) => {
        const dStr = tx.date.split('T')[0];
        buyTrades.push({ dateStr: dStr, price: tx.priceUsd });
      });
    }

    buyTrades.forEach((bt) => {
      const { closest, minDiff } = findClosestCandleTime(bt.dateStr);
      if (minDiff < 14 * 86400000) {
        markers.push({
          time: closest,
          position: 'belowBar' as const,
          color: '#34D399',
          shape: 'arrowUp' as const,
          text: `▲ MUA $${Math.round(bt.price).toLocaleString()}`,
        });
      }
    });

    // Add LookInto Historic Pi Cycle Top Cross Markers (2013, 2017, 2021)
    const piCrossMarkers = [
      { time: '2013-04-09', position: 'aboveBar' as const, color: '#EF4444', shape: 'circle' as const, text: 'Pi Cross 2013' },
      { time: '2013-12-04', position: 'aboveBar' as const, color: '#EF4444', shape: 'circle' as const, text: 'Pi Cross 2013' },
      { time: '2017-12-16', position: 'aboveBar' as const, color: '#EF4444', shape: 'circle' as const, text: 'Pi Cross 2017' },
      { time: '2021-04-14', position: 'aboveBar' as const, color: '#EF4444', shape: 'circle' as const, text: 'Pi Cross 2021' },
    ];
    piCrossMarkers.forEach((m) => {
      const { closest, minDiff } = findClosestCandleTime(m.time);
      if (minDiff < 14 * 86400000) {
        markers.push({ ...m, time: closest });
      }
    });

    // Sort markers chronologically as required by lightweight-charts
    markers.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
    // Deduplicate same-timestamp markers
    const uniqueMarkers = markers.filter((m, idx, arr) => idx === 0 || m.time !== arr[idx - 1].time);
    candleSeriesRef.current?.setMarkers(uniqueMarkers);
    areaSeriesRef.current?.setMarkers(uniqueMarkers);

    if (candleData.length > 0) {
      lastCandleRef.current = candleData[candleData.length - 1];
    }

    const timeScale = chartRef.current?.timeScale();
    const rangeKey = `${engineType}:${resolution}:${activeRange}:${sourceDataset.length}`;
    if (timeScale && sourceDataset.length > 0 && lastVisibleRangeKeyRef.current !== rangeKey) {
      lastVisibleRangeKeyRef.current = rangeKey;
      if (activeRange === 'ALL') {
        timeScale.fitContent();
        timeScale.setVisibleLogicalRange({ from: 0, to: sourceDataset.length + 30 });
      } else {
        const total = sourceDataset.length;
        let count = 208;
        if (resolution === '1W') {
          if (activeRange === '90D') count = 13;
          else if (activeRange === '1Y') count = 52;
          else if (activeRange === '4Y') count = 208;
        } else {
          if (activeRange === '90D') count = 90;
          else if (activeRange === '1Y') count = 365;
          else if (activeRange === '4Y') count = 1460;
        }
        const fromIndex = Math.max(0, total - count);
        const fromTime = sourceDataset[fromIndex].time;
        const toTime = future90Iso || sourceDataset[total - 1].time;
        timeScale.setVisibleRange({
          from: fromTime as any,
          to: toTime as any,
        });
      }
    }
  }, [
    engineType,
    resolution,
    activeRange,
    visibleModels,
    showHalvingMarkers,
    isVi,
    binancePortfolio,
    transactions,
    metrics.trueMarketMeanPrice,
    // Intentionally exclude 1Hz livePrice & volatile object refs (handled O(1) in effect #5 via .update())
  ]);

  // 3. Switch between Candle and Area smoothly
  useEffect(() => {
    if (engineType !== 'macro_cycle') return;
    candleSeriesRef.current?.applyOptions({
      visible: chartType === 'candle',
      lastValueVisible: chartType === 'candle',
      priceLineVisible: chartType === 'candle',
    });
    areaSeriesRef.current?.applyOptions({
      visible: chartType === 'area',
      lastValueVisible: chartType === 'area',
      priceLineVisible: chartType === 'area',
    });
  }, [chartType, engineType]);

  // 4. Update Log/Linear Scale
  const toggleScale = () => {
    if (!chartRef.current) return;
    const next = !isLogScale;
    setIsLogScale(next);
    chartRef.current.applyOptions({
      rightPriceScale: {
        mode: next ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
      },
    });
  };

  // 5. Update Live Price Tick in real time
  useEffect(() => {
    if (engineType !== 'macro_cycle') return;
    if (!livePrice || !lastCandleRef.current) return;
    const last = lastCandleRef.current;
    const updated = {
      time: last.time,
      open: last.open,
      high: Math.max(last.high, livePrice),
      low: Math.min(last.low, livePrice),
      close: livePrice,
    };
    candleSeriesRef.current?.update(updated);
    areaSeriesRef.current?.update({ time: last.time, value: livePrice });
  }, [livePrice, engineType]);

  // 6. Draw User Binance Portfolio Cost Basis Line (Core Axis Label #4)
  useEffect(() => {
    if (engineType !== 'macro_cycle') return;
    const targetSeries = chartType === 'candle' ? candleSeriesRef.current : areaSeriesRef.current;
    if (!targetSeries) return;

    userPriceLinesRef.current.forEach((line) => {
      try {
        targetSeries.removePriceLine(line);
      } catch {}
    });
    userPriceLinesRef.current = [];

    if (!binancePortfolio) return;

    if (binancePortfolio.costBasis?.avgBuyPrice > 0) {
      const avgLine = targetSeries.createPriceLine({
        price: binancePortfolio.costBasis.avgBuyPrice,
        color: '#F59E0B',
        lineWidth: 2,
        lineStyle: 0,
        axisLabelVisible: true,
        title: isVi ? 'VỐN BINANCE' : 'YOUR COST',
      });
      userPriceLinesRef.current.push(avgLine);
    }
  }, [binancePortfolio, chartType, isVi, engineType]);

  // 7. Sub-Pane Institutional Oscillator (MVRV, Puell, Mayer, RSI 14) with Two-Way Sync
  useEffect(() => {
    if (engineType !== 'macro_cycle' || activeOscillator === 'none') {
      if (subChartRef.current) {
        subChartRef.current.remove();
        subChartRef.current = null;
        oscSeriesRef.current = null;
      }
      return;
    }

    if (!subChartContainerRef.current) return;

    if (subChartRef.current) {
      subChartRef.current.remove();
      subChartRef.current = null;
      oscSeriesRef.current = null;
    }

    const subChart = createChart(subChartContainerRef.current, {
      width: subChartContainerRef.current.clientWidth,
      height: 130,
      layout: {
        background: { type: ColorType.Solid, color: isDarkChart ? '#111622' : '#FFFFFF' },
        textColor: isDarkChart ? '#94A3B8' : '#64748B',
        fontSize: 10,
        fontFamily: '"Inter", -apple-system, sans-serif',
      },
      grid: {
        vertLines: { color: isDarkChart ? '#1A2133' : '#F1F5F9' },
        horzLines: { color: isDarkChart ? '#1A2133' : '#F1F5F9' },
      },
      crosshair: {
        vertLine: { color: '#94A3B8', width: 1, style: 3 },
        horzLine: { color: '#94A3B8', width: 1, style: 3 },
      },
      rightPriceScale: {
        borderColor: isDarkChart ? '#1E273B' : '#EEF0F5',
        mode: PriceScaleMode.Normal,
        alignLabels: true,
      },
      timeScale: {
        borderColor: isDarkChart ? '#1E273B' : '#EEF0F5',
        timeVisible: true,
      },
      localization: {
        priceFormatter: (p: number) => p.toFixed(2),
      },
    });

    subChartRef.current = subChart;

    const sourceDataset =
      resolution === '1W' ? HISTORICAL_WEEKLY_CANDLES : HISTORICAL_DAILY_CANDLES;
    const computedModels = computeCycleSeriesForCandles(sourceDataset);

    let oscColor = '#06B6D4';
    let oscTitle = 'MVRV';
    const oscData: any[] = [];

    if (activeOscillator === 'mvrv') {
      oscColor = '#06B6D4';
      oscTitle = 'MVRV';
      for (let i = 0; i < sourceDataset.length; i++) {
        oscData.push({
          time: sourceDataset[i].time as any,
          value: computedModels[i]?.mvrv ?? 1.35,
        });
      }
      if (oscData.length > 0) {
        oscData[oscData.length - 1].value = liveMvrv;
      }
    } else if (activeOscillator === 'puell') {
      oscColor = '#A855F7';
      oscTitle = 'Puell';
      for (let i = 0; i < sourceDataset.length; i++) {
        oscData.push({
          time: sourceDataset[i].time as any,
          value: computedModels[i]?.puell ?? 1.0,
        });
      }
      if (oscData.length > 0 && latestCyclePoint?.puellMultiple) {
        oscData[oscData.length - 1].value = latestCyclePoint.puellMultiple;
      }
    } else if (activeOscillator === 'mayer') {
      oscColor = '#F59E0B';
      oscTitle = 'Mayer';
      for (let i = 0; i < sourceDataset.length; i++) {
        oscData.push({
          time: sourceDataset[i].time as any,
          value: computedModels[i]?.mayer ?? 1.0,
        });
      }
      if (oscData.length > 0 && metrics.mayerMultiple > 0) {
        oscData[oscData.length - 1].value = metrics.mayerMultiple;
      }
    } else if (activeOscillator === 'rsi') {
      oscColor = '#10B981';
      oscTitle = resolution === '1W' ? 'RSI 14W' : 'RSI 14D';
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
      const liveRsiTarget =
        resolution === '1W'
          ? quantMaster?.axes.weeklyRsi.rawValue
          : latestCyclePoint?.rsi14;
      if (oscData.length > 0 && liveRsiTarget && liveRsiTarget > 0) {
        oscData[oscData.length - 1].value = parseFloat(liveRsiTarget.toFixed(1));
      }
    }

    const oscSeries = subChart.addLineSeries({
      color: oscColor,
      lineWidth: 2,
      title: oscTitle,
      lastValueVisible: true,
      priceLineVisible: false,
    });
    oscSeries.setData(oscData);
    oscSeriesRef.current = oscSeries;
    lastOscTimeRef.current = oscData.length > 0 ? oscData[oscData.length - 1].time : null;

    if (activeOscillator === 'mvrv') {
      oscSeries.createPriceLine({
        price: 1.0,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: isVi ? 'ĐÁY 1.0x' : 'FLOOR 1.0x',
      });
      oscSeries.createPriceLine({
        price: 2.27,
        color: '#F59E0B',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: isVi ? 'ĐỈNH ĐỘNG 2.27x' : 'DYN TOP 2.27x',
      });
      oscSeries.createPriceLine({
        price: 3.7,
        color: '#F43F5E',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: isVi ? 'CHUẨN CŨ 3.7x' : 'LEGACY 3.7x',
      });
    } else if (activeOscillator === 'puell') {
      oscSeries.createPriceLine({
        price: 0.6,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '0.6x',
      });
      oscSeries.createPriceLine({
        price: 3.5,
        color: '#F43F5E',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '3.5x',
      });
    } else if (activeOscillator === 'mayer') {
      oscSeries.createPriceLine({
        price: 0.8,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '0.8x',
      });
      oscSeries.createPriceLine({
        price: 1.75,
        color: '#F59E0B',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: isVi ? 'ĐỈNH ĐỘNG 1.75x' : 'DYN TOP 1.75x',
      });
      oscSeries.createPriceLine({
        price: 2.4,
        color: '#F43F5E',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: isVi ? 'CHUẨN CŨ 2.4x' : 'LEGACY 2.4x',
      });
    } else if (activeOscillator === 'rsi') {
      oscSeries.createPriceLine({
        price: 30,
        color: '#10B981',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '30',
      });
      oscSeries.createPriceLine({
        price: 70,
        color: '#F43F5E',
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: '70',
      });
    }

    // Two-Way Logical Range + Crosshair Synchronization
    let unsubscribeMainRange: ((range: any) => void) | null = null;
    if (chartRef.current) {
      const mainTimeScale = chartRef.current.timeScale();
      const subTimeScale = subChart.timeScale();

      const curRange = mainTimeScale.getVisibleLogicalRange();
      if (curRange) {
        isSyncingSubRef.current = true;
        subTimeScale.setVisibleLogicalRange(curRange);
        isSyncingSubRef.current = false;
      }

      unsubscribeMainRange = (range) => {
        if (range && !isSyncingMainRef.current) {
          isSyncingSubRef.current = true;
          try {
            subTimeScale.setVisibleLogicalRange(range);
          } catch {}
          isSyncingSubRef.current = false;
        }
      };
      mainTimeScale.subscribeVisibleLogicalRangeChange(unsubscribeMainRange);

      subTimeScale.subscribeVisibleLogicalRangeChange((range) => {
        if (range && !isSyncingSubRef.current) {
          isSyncingMainRef.current = true;
          try {
            mainTimeScale.setVisibleLogicalRange(range);
          } catch {}
          isSyncingMainRef.current = false;
        }
      });

      subChart.subscribeCrosshairMove((param) => {
        const activeMainSeries = chartType === 'candle' ? candleSeriesRef.current : areaSeriesRef.current;
        if (chartRef.current && activeMainSeries && !isSyncingCrosshairRef.current) {
          isSyncingCrosshairRef.current = true;
          try {
            if (param.time) {
              (chartRef.current as any).setCrosshairPosition?.(livePrice, param.time, activeMainSeries);
            } else {
              (chartRef.current as any).clearCrosshairPosition?.();
            }
          } catch {}
          isSyncingCrosshairRef.current = false;
        }
      });
    }

    const handleSubResize = () => {
      if (subChartContainerRef.current && subChartRef.current) {
        const nextWidth = Math.floor(subChartContainerRef.current.clientWidth);
        if (nextWidth > 0) {
          subChartRef.current.applyOptions({ width: nextWidth });
        }
      }
    };
    const subObserver = typeof ResizeObserver !== 'undefined' && subChartContainerRef.current
      ? new ResizeObserver(() => requestAnimationFrame(handleSubResize))
      : null;
    if (subChartContainerRef.current) {
      subObserver?.observe(subChartContainerRef.current);
    }
    window.addEventListener('resize', handleSubResize);

    return () => {
      if (unsubscribeMainRange && chartRef.current) {
        try {
          chartRef.current.timeScale().unsubscribeVisibleLogicalRangeChange(unsubscribeMainRange);
        } catch {}
      }
      subObserver?.disconnect();
      window.removeEventListener('resize', handleSubResize);
      subChart.remove();
      subChartRef.current = null;
      oscSeriesRef.current = null;
      lastOscTimeRef.current = null;
    };
  }, [engineType, activeOscillator, resolution, isVi, chartType]);

  // Keep sub-pane oscillator final value in 1:1 lockstep with live Spot ticks & metrics
  useEffect(() => {
    if (engineType !== 'macro_cycle' || activeOscillator === 'none') return;
    const oscSeries = oscSeriesRef.current;
    const lastTime = lastOscTimeRef.current;
    if (!oscSeries || !lastTime) return;

    let liveOscValue: number | null = null;
    if (activeOscillator === 'mvrv') {
      liveOscValue = liveMvrv;
    } else if (activeOscillator === 'mayer' && metrics.mayerMultiple > 0) {
      liveOscValue = metrics.mayerMultiple;
    } else if (activeOscillator === 'puell' && latestCyclePoint?.puellMultiple) {
      liveOscValue = latestCyclePoint.puellMultiple;
    } else if (activeOscillator === 'rsi') {
      const targetRsi =
        resolution === '1W'
          ? quantMaster?.axes.weeklyRsi.rawValue
          : latestCyclePoint?.rsi14;
      if (targetRsi && targetRsi > 0) {
        liveOscValue = parseFloat(targetRsi.toFixed(1));
      }
    }

    if (liveOscValue !== null && Number.isFinite(liveOscValue)) {
      try {
        oscSeries.update({ time: lastTime, value: liveOscValue });
      } catch {}
    }
  }, [
    engineType,
    activeOscillator,
    resolution,
    livePrice,
    liveMvrv,
    metrics.mayerMultiple,
    latestCyclePoint,
    quantMaster,
  ]);

  // Keep Lightweight Charts palette synchronized with Light/Dark theme without rebuilding instances
  useEffect(() => {
    const surfaceBg = isDarkChart ? '#111622' : '#FFFFFF';
    const gridColor = isDarkChart ? '#1A2133' : '#F1F5F9';
    const borderColor = isDarkChart ? '#1E273B' : '#EEF0F5';
    const textColor = isDarkChart ? '#94A3B8' : '#64748B';

    if (chartRef.current) {
      chartRef.current.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: surfaceBg },
          textColor,
        },
        grid: {
          vertLines: { color: gridColor },
          horzLines: { color: gridColor },
        },
        rightPriceScale: { borderColor },
        timeScale: { borderColor },
      });
    }

    if (areaSeriesRef.current) {
      areaSeriesRef.current.applyOptions({
        lineColor: isDarkChart ? '#E2E8F0' : '#191F2C',
        topColor: isDarkChart ? 'rgba(139, 92, 246, 0.22)' : 'rgba(60, 117, 213, 0.12)',
        bottomColor: isDarkChart ? 'rgba(139, 92, 246, 0.01)' : 'rgba(60, 117, 213, 0.0)',
      });
    }

    if (subChartRef.current) {
      subChartRef.current.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: surfaceBg },
          textColor,
        },
        grid: {
          vertLines: { color: gridColor },
          horzLines: { color: gridColor },
        },
        rightPriceScale: { borderColor },
        timeScale: { borderColor },
      });
    }
  }, [isDarkChart]);

  const hudClose = hoverData?.close ?? metrics.livePrice;
  const hudFair = hoverData?.fairValue ?? latestFairValue;
  const hudDiffPct =
    hoverData?.discountPct ??
    (hudFair > 0 ? ((hudClose - hudFair) / hudFair) * 100 : 0);

  return (
    <div
      data-testid="zone2-chart-studio"
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[var(--bg-canvas)] p-2 sm:p-3 h-[100dvh] flex flex-col min-inline-0 overflow-hidden'
          : 'w-full min-h-[580px] md:h-[calc(100dvh-5.5rem)] flex flex-col min-inline-0 transition-all'
      }
    >
      <div className="flex-1 min-h-0 flex flex-col rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] overflow-hidden shadow-card">
        <ChartStudioToolbar
          isVi={isVi}
          isPro={isPro}
          hoverTime={hoverData ? hoverData.time : null}
          hudClose={hudClose}
          hudFair={hudFair}
          hudDiffPct={hudDiffPct}
          liveMvrv={liveMvrv}
          chartType={chartType}
          setChartType={setChartType}
          showHalvingMarkers={showHalvingMarkers}
          setShowHalvingMarkers={setShowHalvingMarkers}
          isFullscreen={isFullscreen}
          setIsFullscreen={setIsFullscreen}
          resolution={resolution}
          setResolution={setResolution}
          isLogScale={isLogScale}
          toggleScale={toggleScale}
          activeRange={activeRange}
          setActiveRange={setActiveRange}
          activeOscillator={activeOscillator}
          setActiveOscillator={setActiveOscillator}
          visibleModels={visibleModels}
          toggleModel={toggleModel}
          toggleAllModels={toggleAllModels}
          setExperienceMode={setExperienceMode}
        />

        {/* 3. Dynamic Expanding Studio Canvas */}
        <div
          ref={chartContainerRef}
          data-testid="chart-main-canvas"
          className="w-full h-[400px] md:h-auto md:flex-1 md:min-h-[380px] bg-[var(--bg-surface)] relative"
        />

        {/* Sub-Pane Oscillator Canvas (Optional) */}
        {activeOscillator !== 'none' && (
          <div className="border-t border-[var(--border-card)] bg-[var(--bg-surface)] shrink-0">
            <div ref={subChartContainerRef} data-testid="chart-osc-canvas" className="w-full h-[130px]" />
          </div>
        )}

        {/* Slim Studio Interaction Hint Footer */}
        <div className="px-4 sm:px-5 py-2 bg-[var(--bg-elevated)] border-t border-[var(--border-card)] flex flex-col sm:flex-row items-center justify-between text-[11px] text-[var(--text-muted)] gap-1 shrink-0">
          <div>
            {isVi
              ? '💡 Kéo để phóng to vùng chu kỳ; nhấp đúp trục thời gian để đặt lại toàn khung.'
              : 'Drag to zoom into a cycle window; double-click axis to reset view.'}
          </div>
          <div className="font-mono text-[10px] text-[var(--text-muted)]">
            {isVi
              ? `SSOT Đồng Bộ 1:1 (200W $${Math.round(latestFloor200w).toLocaleString()} • Realized $${Math.round(latestRealizedPrice).toLocaleString()} • STH $${Math.round(latestSthCostBasis).toLocaleString()}) • Khung 1D: 2017–2026 | 1W: 2011–2026`
              : `1:1 SSOT (200W $${Math.round(latestFloor200w).toLocaleString()} • Realized $${Math.round(latestRealizedPrice).toLocaleString()} • STH $${Math.round(latestSthCostBasis).toLocaleString()}) • 1D: 2017–2026 | 1W: 2011–2026`}
          </div>
        </div>
      </div>
    </div>
  );
};

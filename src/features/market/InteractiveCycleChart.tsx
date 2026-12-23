import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import React, { useEffect, useRef, useState } from 'react';
import {
  createChart,
  PriceScaleMode,
  type IChartApi,
  type ISeriesApi,
} from 'lightweight-charts';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { computeCycleStudioChartHeight } from '../../domain/quant/cycleViewModel';
import { ChartStudioToolbar } from './chart/ChartStudioToolbar';
import type {
  ChartEngineType,
  ChartOscillator,
  ChartRange,
  ChartResolution,
  ChartType,
  CycleChartSeriesBundle,
  HoverHUDData,
} from './chart/cycleChartTypes';
import {
  applyChartThemePalette,
  buildMainChartOptions,
  createMainChartSeries,
} from './chart/cycleChartSeriesFactory';
import { buildMainCycleChartDatasets } from './chart/cycleChartDataBuilder';
import { recentCandleOrigin, viewportAfterAppend, aggregateWeeks, candleSeries } from './chart/marketBars';
import { useOscillatorSubChart } from './chart/useOscillatorSubChart';

export const AppleCycleChart: React.FC<{ now?: number; latest?: string }> = ({ now = Date.now(), latest = '' }) => {
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const setExperienceMode = useTerminalStore((s) => s.setExperienceMode);
  const isPro = experienceMode === 'pro';

  const chartContainerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<CycleChartSeriesBundle | null>(null);

  // Sub-pane oscillator refs & two-way synchronization locks
  const subChartContainerRef = useRef<HTMLDivElement>(null);
  const subChartRef = useRef<IChartApi | null>(null);
  const oscSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const isSyncingMainRef = useRef(false);
  const isSyncingSubRef = useRef(false);
  const isSyncingCrosshairRef = useRef(false);

  const userPriceLinesRef = useRef<any[]>([]);
  const previousLengthRef = useRef(0);
  const lastVisibleRangeKeyRef = useRef<string>('');

  const [engineType] = useState<ChartEngineType>('macro_cycle');
  const daily = useTerminalStore((s) => s.candles);
  const lastDay = daily[daily.length - 1];
  const livePrice = lastDay?.close ?? 0;
  const [coneRange, setConeRange] = useState<{ p10: number; p90: number }>();
  const locale = useTerminalStore((s) => s.locale);
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const isDarkChart = resolvedTheme === 'dark';
  const binancePortfolio = useTerminalStore((s) => s.binancePortfolio);
  const transactions = useTerminalStore((s) => s.transactions);
  const isVi = locale === 'vi';

  const [chartType, setChartType] = useState<ChartType>('area');
  const chartTypeRef = useRef<ChartType>(chartType);
  chartTypeRef.current = chartType;

  const [resolution, setResolution] = useState<ChartResolution>(() => {
    try {
      const tf = new URLSearchParams(window.location.search).get('tf')?.toUpperCase();
      if (tf === '1W' || tf === '1D') return tf;
    } catch {}
    return '1D';
  });
  const cutoff = daily[daily.length - 1]?.receivedAt ?? Date.now();
  const reference = useCanonicalSnapshot();
  const cutoffDay = Math.floor(cutoff / 86400000);
  const weekly = React.useMemo(() => resolution === '1W' ? aggregateWeeks(daily, daily[daily.length - 1]?.receivedAt ?? Date.now()) : null,
    [daily, resolution, cutoffDay]);
  const bars = weekly?.weeks ?? daily;
  const lastBar = bars[bars.length - 1];
  const coneOrigin = !weekly || lastBar?.periodStatus === 'forming' ? recentCandleOrigin(lastDay, now) : undefined;
  const [activeRange, setActiveRange] = useState<ChartRange>(() => {
    try {
      const r = new URLSearchParams(window.location.search).get('range')?.toUpperCase();
      if (r === '90D' || r === '1Y' || r === '4Y' || r === 'ALL') return r;
    } catch {}
    return 'ALL';
  });
  const [activeCyclePreset, setActiveCyclePreset] = useState<
    'cycle4' | 'modern' | 'bear_floor' | null
  >(() => {
    try {
      const r = new URLSearchParams(window.location.search).get('range')?.toLowerCase();
      if (r === 'cycle4' || r === 'modern' || r === 'bear_floor') return r;
    } catch {}
    return null;
  });
  const [isLogScale, setIsLogScale] = useState<boolean>(() => {
    try {
      const sc = new URLSearchParams(window.location.search).get('scale')?.toLowerCase();
      if (sc === 'lin' || sc === 'linear') return false;
      if (sc === 'log') return true;
    } catch {}
    return true;
  });
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [activeOscillator, setActiveOscillator] = useState<ChartOscillator>(() => {
    try {
      const osc = new URLSearchParams(window.location.search).get('osc')?.toLowerCase();
      if (osc === 'mvrv' || osc === 'puell' || osc === 'mayer' || osc === 'rsi' || osc === 'none') {
        return osc;
      }
    } catch {}
    return 'none';
  });
  const [visibleModels, setVisibleModels] = useState<Set<string>>(
    new Set(['picycle', '200w', 'realized', 'sth'])
  );
  const [showHalvingMarkers, setShowHalvingMarkers] = useState(() => typeof window === 'undefined' || window.innerWidth >= 720);
  const [showInfo, setShowInfo] = useState(false);
  const [hoverData, setHoverData] = useState<HoverHUDData | null>(null);
  const setTelegramModalOpen = useTerminalStore((s) => s.setTelegramModalOpen);

  const chartControlsRequest = useTerminalStore((s) => s.chartControlsRequest);
  const { unified: metrics, institutionalInputWithHeadwind } = useLiveV3Allocation();
  const [lastOverlay, setLastOverlay] = useState<Partial<HoverHUDData>>({});

  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullscreen]);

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
      if (next.has(model)) next.delete(model);
      else next.add(model);
      return next;
    });
  };

  const toggleAllModels = () => {
    const allModels = ['powerlaw', '200w', 'picycle', 'realized', 'sth', 'cone90d'];
    const allOn = allModels.every((m) => visibleModels.has(m));
    setVisibleModels(allOn ? new Set() : new Set(allModels));
  };

  // 1. Initialize Main Lightweight Chart Canvas
  useEffect(() => {
    if (engineType !== 'macro_cycle' || !chartContainerRef.current) return;

    const measuredInitHeight = Math.floor(chartContainerRef.current.clientHeight);
    const mainHeight =
      measuredInitHeight > 220
        ? measuredInitHeight
        : computeCycleStudioChartHeight({
            viewportHeight: window.innerHeight,
            isFullscreen,
            hasOscillator: activeOscillator !== 'none',
          });

    const chart = createChart(
      chartContainerRef.current,
      buildMainChartOptions({
        width: chartContainerRef.current.clientWidth,
        height: mainHeight,
        isDarkChart,
        isLogScale,
        showTimeScale: activeOscillator === 'none',
      })
    );
    chartRef.current = chart;

    const series = createMainChartSeries(chart, { isDarkChart, chartType });
    seriesRef.current = series;

    // Crosshair Move -> Floating HUD & Sub-Chart Crosshair Sync
    chart.subscribeCrosshairMove((param) => {
      if (subChartRef.current && oscSeriesRef.current && !isSyncingCrosshairRef.current) {
        isSyncingCrosshairRef.current = true;
        try {
          if (param.time) {
            (subChartRef.current as any).setCrosshairPosition?.(
              0,
              param.time,
              oscSeriesRef.current
            );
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

      const activeSeries = chartTypeRef.current === 'candle' ? series.candle : series.area;
      const point = param.seriesData.get(activeSeries) as any;
      if (!point) { setHoverData(null); return; }

      const volPoint = param.seriesData.get(series.volume) as any;
      const fairPoint = param.seriesData.get(series.powerLawFair) as any;
      const supPoint = param.seriesData.get(series.powerLawSupport) as any;
      const bubPoint = param.seriesData.get(series.powerLawBubble) as any;
      const floorPoint = param.seriesData.get(series.ma200w) as any;
      const piPoint = param.seriesData.get(series.piCycle350x2) as any;
      const realPoint = param.seriesData.get(series.realizedPrice) as any;
      const sthPoint = param.seriesData.get(series.sth) as any;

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
    });

    let lastWidth = Math.floor(chartContainerRef.current.clientWidth);
    let lastHeight = mainHeight;

    const handleResize = () => {
      const el = chartContainerRef.current;
      if (!el || !chartRef.current) return;
      const nextWidth = Math.floor(el.clientWidth);
      const measuredHeight = Math.floor(el.clientHeight);
      const nextHeight =
        measuredHeight > 220
          ? measuredHeight
          : computeCycleStudioChartHeight({
              viewportHeight: window.innerHeight,
              isFullscreen,
              hasOscillator: activeOscillator !== 'none',
            });
      if (
        nextWidth > 0 &&
        (Math.abs(nextWidth - lastWidth) > 1 || Math.abs(nextHeight - lastHeight) > 1)
      ) {
        lastWidth = nextWidth;
        lastHeight = nextHeight;
        chartRef.current.applyOptions({ width: nextWidth, height: nextHeight });
      }
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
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
      seriesRef.current = null;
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
      const nextH =
        measuredH > 220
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

  // Feed dated bars, overlays and execution markers on a single time axis.
  useEffect(() => {
    if (engineType !== 'macro_cycle' || !seriesRef.current) return;
    const series = seriesRef.current;

    const showPL = visibleModels.has('powerlaw');
    const show200W = visibleModels.has('200w');
    const showPi = visibleModels.has('picycle');
    const showRealized = visibleModels.has('realized');
    const showSTH = visibleModels.has('sth');
    const showCone90D = visibleModels.has('cone90d');

    const built = buildMainCycleChartDatasets({
      bars,
      coneOrigin,
      resolution,
      trueMarketMeanPrice: metrics.trueMarketMeanPrice,
      institutionalInput: institutionalInputWithHeadwind,
      showCone90D,
      showHalvingMarkers,
      isVi,
      binancePortfolio,
      transactions,
    });

    const timeScale = chartRef.current?.timeScale();
    const viewport = timeScale?.getVisibleLogicalRange();
    const previousLength = previousLengthRef.current;
    previousLengthRef.current = built.sourceDataset.length;
    series.candle.setData(built.candleData);
    series.area.setData(built.areaData);
    series.volume.setData(built.volumeData);

    series.powerLawFair.setData(showPL ? built.plFairData : []);
    series.powerLawSupport.setData(showPL ? built.plSupportData : []);
    series.powerLawBubble.setData(showPL ? built.plBubbleData : []);
    series.ma200w.setData(show200W ? built.ma200wData : []);
    series.piCycle111.setData(showPi ? built.pi111Data : []);
    series.piCycle350x2.setData(showPi ? built.pi350x2Data : []);
    series.realizedPrice.setData(showRealized ? built.realizedData : []);
    series.sth.setData(showSTH ? built.sthData : []);

    series.coneP90.setData(built.coneP90Data);
    series.coneUpper.setData(built.coneUpperData);
    series.coneMedian.setData(built.coneMedianData);
    series.coneLower.setData(built.coneLowerData);
    series.coneP10.setData(built.coneP10Data);

    series.candle.setMarkers(built.uniqueMarkers);
    series.area.setMarkers(built.uniqueMarkers);

    const tail = built.coneP90Data.length - 1;
    setConeRange(tail < 0 ? undefined : {
      p10: built.coneP10Data[tail].value,
      p90: built.coneP90Data[tail].value,
    });

    const lastValue = (series: { value: number }[]) => series[series.length - 1]?.value;
    setLastOverlay({
      floor200w: lastValue(built.ma200wData),
      realizedPrice: lastValue(built.realizedData),
      sthValue: lastValue(built.sthData),
      fairValue: lastValue(built.plFairData),
      piTarget: lastValue(built.pi350x2Data),
    });
    const rangeKey = `${engineType}:${resolution}:${activeRange}:${activeCyclePreset ?? 'none'}:${showCone90D}`;
    const retained = viewportAfterAppend(viewport, previousLength, built.sourceDataset.length,
      rangeKey === lastVisibleRangeKeyRef.current);
    if (retained) timeScale?.setVisibleLogicalRange(retained);
    if (
      timeScale &&
      built.sourceDataset.length > 0 &&
      lastVisibleRangeKeyRef.current !== rangeKey
    ) {
      lastVisibleRangeKeyRef.current = rangeKey;
      const toTime = built.future90Iso || built.sourceDataset[built.sourceDataset.length - 1].time;
      if (activeCyclePreset) {
        const startIso =
          activeCyclePreset === 'cycle4'
            ? '2024-04-20'
            : activeCyclePreset === 'modern'
            ? '2020-05-11'
            : '2022-06-01';
        const match = built.sourceDataset.find((d) => String(d.time) >= startIso);
        const fromTime = match ? match.time : built.sourceDataset[0].time;
        timeScale.setVisibleRange({
          from: fromTime as any,
          to: toTime as any,
        });
      } else if (activeRange === 'ALL') {
        timeScale.fitContent();
        timeScale.setVisibleLogicalRange({
          from: 0,
          to: built.sourceDataset.length + (resolution === '1W' ? 56 : 110),
        });
      } else {
        const total = built.sourceDataset.length;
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
        const fromTime = built.sourceDataset[fromIndex].time;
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
    activeCyclePreset,
    visibleModels,
    showHalvingMarkers,
    isVi,
    binancePortfolio,
    transactions,
    metrics.trueMarketMeanPrice,
    institutionalInputWithHeadwind.headwindIndex,
    institutionalInputWithHeadwind.bmaProbUpPct,
    bars,
    coneOrigin,
  ]);

  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const url = new URL(window.location.href);
      url.searchParams.set('tf', resolution);
      url.searchParams.set('scale', isLogScale ? 'log' : 'lin');
      url.searchParams.set('range', activeCyclePreset ?? activeRange);
      url.searchParams.set('osc', activeOscillator);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // Ignore in non-DOM tests
    }
  }, [resolution, isLogScale, activeRange, activeCyclePreset, activeOscillator]);

  // 3. Switch between Candle and Area smoothly
  useEffect(() => {
    if (engineType !== 'macro_cycle' || !seriesRef.current) return;
    seriesRef.current.candle.applyOptions({
      visible: chartType === 'candle',
      lastValueVisible: chartType === 'candle',
      priceLineVisible: chartType === 'candle',
    });
    seriesRef.current.area.applyOptions({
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

  // 6. Draw User Binance Portfolio Cost Basis Line (Core Axis Label #4)
  useEffect(() => {
    if (engineType !== 'macro_cycle' || !seriesRef.current) return;
    const targetSeries =
      chartType === 'candle' ? seriesRef.current.candle : seriesRef.current.area;

    userPriceLinesRef.current.forEach((line) => {
      try {
        targetSeries.removePriceLine(line);
      } catch {}
    });
    userPriceLinesRef.current = [];

    if (binancePortfolio?.costBasis?.avgBuyPrice && binancePortfolio.costBasis.avgBuyPrice > 0) {
      const avgLine = targetSeries.createPriceLine({
        price: binancePortfolio.costBasis.avgBuyPrice,
        color: '#F59E0B',
        lineWidth: 2,
        lineStyle: 0,
        axisLabelVisible: false,
        title: isVi ? 'VỐN BINANCE' : 'YOUR COST',
      });
      userPriceLinesRef.current.push(avgLine);
    }
  }, [binancePortfolio, chartType, isVi, engineType]);

  // 7. Institutional Oscillator Sub-Pane Hook (MVRV, Puell, Mayer, RSI-14 + Two-Way Sync)
  useOscillatorSubChart({
    bars,
    engineType,
    activeOscillator,
    resolution,
    chartType,
    isVi,
    isDarkChart,
    livePrice,
    mainChartRef: chartRef,
    seriesRef,
    subChartContainerRef,
    syncRefs: {
      subChartRef,
      oscSeriesRef,
      isSyncingMainRef,
      isSyncingSubRef,
      isSyncingCrosshairRef,
    },
  });

  // 8. Synchronize Light/Dark Theme Palette without rebuilding instances
  useEffect(() => {
    applyChartThemePalette(
      chartRef.current,
      seriesRef.current?.area ?? null,
      subChartRef.current,
      isDarkChart
    );
  }, [isDarkChart]);

  const handleExportPng = () => {
    try {
      const canvas = chartRef.current?.takeScreenshot?.();
      if (!canvas) return;
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `btc-quant-chart-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
    } catch {}
  };

  const handleExportCsv = () => {
    try {
      const header = 'period_start_utc,open,high,low,close,volume_btc,series,period_state\n';
      const body = bars.slice(-365)
        .map(r => [r.time, r.open, r.high, r.low, r.close, r.volume ?? '', candleSeries(r),
          r.periodStatus ?? (r.time === new Date(cutoff).toISOString().slice(0, 10) ? 'forming' : 'unknown')].join(','))
        .join('\n');
      const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `btc-quant-chart-${resolution.toLowerCase()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {}
  };

  const hudClose = hoverData?.close ?? livePrice;
  const hudFair = hoverData?.fairValue ?? lastOverlay.fairValue ?? 0;
  const hudDiffPct =
    hoverData?.discountPct ??
    (hudFair > 0 ? ((hudClose - hudFair) / hudFair) * 100 : 0);

  return (
    <div
      data-testid="zone2-chart-studio"
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[var(--bg-canvas)] p-2 sm:p-3 h-[100dvh] min-w-0 overflow-auto'
          : 'w-full min-w-0'
      }
    >
      <div className="min-w-0 flex flex-col rounded-2xl border border-[var(--border-card)] bg-[var(--bg-surface)] overflow-hidden shadow-card">
        <ChartStudioToolbar
          isVi={isVi}
          isPro={isPro}
          hoverTime={hoverData ? hoverData.time : null}
          hudClose={hudClose}
          hudFair={hudFair}
          hudDiffPct={hudDiffPct}
          latest={latest}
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
          setActiveRange={(r) => {
            setActiveCyclePreset(null);
            setActiveRange(r);
          }}
          activeCyclePreset={activeCyclePreset}
          onCyclePreset={(preset) => setActiveCyclePreset(preset)}
          activeOscillator={activeOscillator}
          setActiveOscillator={setActiveOscillator}
          visibleModels={visibleModels}
          toggleModel={toggleModel}
          toggleAllModels={toggleAllModels}
          setExperienceMode={setExperienceMode}
          overlayReadout={{
            maUnit: !hoverData ? reference?.levels.ma200w?.unit : undefined,
            ma200w: hoverData ? hoverData.floor200w : reference ? reference.levels.ma200w?.value : lastOverlay.floor200w,
            powerLaw: hoverData ? hoverData.fairValue : lastOverlay.fairValue,
            realizedPrice: hoverData ? hoverData.realizedPrice : reference ? reference.levels.realized?.value : lastOverlay.realizedPrice,
            sthCostBasis: hoverData ? hoverData.sthValue : reference ? reference.sth?.value : lastOverlay.sthValue,
            piCycleTop: hoverData ? hoverData.piTarget : lastOverlay.piTarget,
            coneRange: coneOrigin ? coneRange : undefined,
          }}
          showInfo={showInfo}
          setShowInfo={setShowInfo}
          onExportPng={handleExportPng}
          onExportCsv={handleExportCsv}
          onAddAlert={() => setTelegramModalOpen(true)}
        />

        {reference && <p className="px-4 text-xs text-[var(--text-secondary)]">
          {isVi ? 'Mốc giá theo bản chụp bên dưới. Khi rê chuột, giá trị trên đường lịch sử là ước tính theo ngày nến.'
            : 'References from the snapshot below. Hover for historical estimates by candle date.'}
        </p>}
        {weekly && <div data-testid="week-contract" className="px-4 py-1 text-xs text-[var(--text-secondary)]">
          {isVi ? '1W · Thứ Hai 00:00 UTC · Gộp từ 1D' : '1W · Monday 00:00 UTC · From 1D'} · {lastBar?.time ?? '—'}
          {lastBar?.periodStatus === 'forming' && (isVi ? ' · Đang hình thành' : ' · Forming')}
          {' · '}{isVi ? 'Tuần thiếu, trùng hoặc giao nguồn bị loại' : 'Incomplete, duplicate or mixed weeks excluded'} {weekly.rejected}
        </div>}
        {visibleModels.has('cone90d') && (
          <div className="px-4 py-2 text-xs text-[var(--text-secondary)]">
            {!coneOrigin
              ? (isVi ? 'Ẩn dải OU vì thiếu nến hôm nay nhận trong 15 phút qua.' : 'OU hidden. Today’s bar was not received within 15 minutes.')
              : isVi
                ? `Kịch bản OU 90 ngày từ nến tạm ${coneOrigin} · P10–P90 theo mô hình, có đầu vào ước tính. Chưa kiểm chứng độ bao phủ thực tế.`
                : `90-day OU scenario from provisional bar ${coneOrigin} · Model P10–P90 with estimated inputs. Actual coverage unverified.`}
          </div>
        )}
        {/* Dynamic Expanding Studio Canvas (60% Price / 40% Oscillator Split) */}
        <div
          ref={chartContainerRef}
          data-testid="chart-main-canvas"
          className={`w-full ${
            activeOscillator !== 'none' ? 'h-[clamp(310px,45dvh,600px)]' : isFullscreen ? 'h-[max(380px,calc(100dvh-200px))]' : 'h-[clamp(360px,59dvh,740px)]'
          } bg-[var(--bg-surface)] relative`}
        />

        {/* Sub-Pane Oscillator Canvas (40% proportion when active) */}
        {activeOscillator !== 'none' && (
          <div className="border-t border-[var(--border-card)] bg-[var(--bg-surface)] shrink-0">
            <div ref={subChartContainerRef} data-testid="chart-osc-canvas" className="w-full h-[195px]" />
          </div>
        )}

        <div className="btc-legend">
          {visibleModels.has('200w') && <span><i style={{ background: '#10B981' }} />200W MA</span>}
          {visibleModels.has('powerlaw') && <span><i style={{ background: '#7C3AED' }} />Power Law</span>}
          {visibleModels.has('picycle') && <span><i style={{ background: '#F59E0B' }} />Pi Cycle</span>}
          {visibleModels.has('realized') && <span><i style={{ background: '#3B82F6' }} />Realized</span>}
          {visibleModels.has('sth') && <span><i style={{ background: '#06B6D4' }} />STH</span>}
          <span>{isVi ? 'Lớp ước tính · Tuần từ thứ Hai UTC' : 'Estimated overlays · Weeks start Monday UTC'}</span>
        </div>
      </div>
    </div>
  );
};

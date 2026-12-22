import { useEffect, useRef, type MutableRefObject } from 'react';
import { createChart, type IChartApi } from 'lightweight-charts';
import type { CandlestickData } from '../../../types';
import type {
  ChartEngineType,
  ChartOscillator,
  ChartResolution,
  ChartType,
  CycleChartSeriesBundle,
  CycleChartSyncRefs,
} from './cycleChartTypes';
import { buildSubChartOptions } from './cycleChartSeriesFactory';
import { buildOscillatorDataset } from './cycleChartDataBuilder';

export interface UseOscillatorSubChartParams {
  engineType: ChartEngineType;
  activeOscillator: ChartOscillator;
  resolution: ChartResolution;
  chartType: ChartType;
  isVi: boolean;
  isDarkChart: boolean;
  bars: CandlestickData[];
  livePrice: number;
  mainChartRef: MutableRefObject<IChartApi | null>;
  seriesRef: MutableRefObject<CycleChartSeriesBundle | null>;
  subChartContainerRef: MutableRefObject<HTMLDivElement | null>;
  syncRefs: CycleChartSyncRefs;
}

/**
 * Manages the Institutional Oscillator Sub-Pane (MVRV, Puell, Mayer, RSI-14):
 * - Creates & disposes the Lightweight Charts instance cleanly
 * - Draws regime threshold price lines
 * - Maintains bidirectional visible-range & crosshair synchronization with the main chart
 * - Uses the same dated candles as the main pane.
 */
export function useOscillatorSubChart(params: UseOscillatorSubChartParams): void {
  const {
    engineType,
    activeOscillator,
    resolution,
    chartType,
    isVi,
    isDarkChart,
    bars,
    livePrice,
    mainChartRef,
    seriesRef,
    subChartContainerRef,
    syncRefs,
  } = params;

  const livePriceRef = useRef(livePrice);
  livePriceRef.current = livePrice;

  // Mount & wire two-way range + crosshair sync whenever oscillator / resolution / chartType changes
  useEffect(() => {
    const {
      subChartRef,
      oscSeriesRef,
      isSyncingMainRef,
      isSyncingSubRef,
      isSyncingCrosshairRef,
    } = syncRefs;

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

    const subHeight = Math.max(
      170,
      Math.min(240, Math.floor(subChartContainerRef.current.clientHeight) || 195)
    );
    const subChart = createChart(
      subChartContainerRef.current,
      buildSubChartOptions({
        width: subChartContainerRef.current.clientWidth,
        height: subHeight,
        isDarkChart,
      })
    );
    subChartRef.current = subChart;

    const built = buildOscillatorDataset({
      bars,
      activeOscillator,
      resolution,
      isVi,
    });

    // Dual translucent signal zones (Bottom Accumulation Band vs Overheat Band)
    if (built.oscData.length >= 2) {
      const greenFloor =
        activeOscillator === 'mvrv'
          ? 1.0
          : activeOscillator === 'rsi'
          ? 35
          : activeOscillator === 'mayer'
          ? 0.85
          : 0.6;
      const redCeiling =
        activeOscillator === 'mvrv'
          ? 2.4
          : activeOscillator === 'rsi'
          ? 72
          : activeOscillator === 'mayer'
          ? 2.2
          : 2.2;
      const buyZoneSeries = subChart.addAreaSeries({
        lineColor: 'rgba(22, 134, 92, 0.35)',
        lineWidth: 1,
        lineStyle: 2,
        topColor: 'rgba(22, 134, 92, 0.16)',
        bottomColor: 'rgba(22, 134, 92, 0.03)',
        lastValueVisible: false,
        priceLineVisible: false,
      });
      buyZoneSeries.setData(built.oscData.map((pt) => ({ time: pt.time, value: greenFloor })));

      const hotZoneSeries = subChart.addBaselineSeries({
        baseValue: { type: 'price', price: redCeiling },
        topLineColor: 'rgba(220, 38, 38, 0.35)',
        topFillColor1: 'rgba(220, 38, 38, 0.14)',
        topFillColor2: 'rgba(220, 38, 38, 0.04)',
        bottomLineColor: 'transparent',
        bottomFillColor1: 'transparent',
        bottomFillColor2: 'transparent',
        lineWidth: 1,
        lastValueVisible: false,
        priceLineVisible: false,
      });
      hotZoneSeries.setData(built.oscData.map((pt) => ({ time: pt.time, value: Math.max(pt.value, redCeiling) })));
    }

    const oscSeries = subChart.addLineSeries({
      color: built.oscColor,
      lineWidth: 2,
      title: built.oscTitle,
      lastValueVisible: true,
      priceLineVisible: false,
    });
    oscSeries.setData(built.oscData);
    oscSeriesRef.current = oscSeries;

    for (const refLine of built.referenceLines) {
      oscSeries.createPriceLine({
        price: refLine.price,
        color: refLine.color,
        lineWidth: 1,
        lineStyle: 2,
        axisLabelVisible: true,
        title: refLine.title,
      });
    }

    // Two-Way Logical Range + Crosshair Synchronization
    let unsubscribeMainRange: ((range: any) => void) | null = null;
    if (mainChartRef.current) {
      const mainTimeScale = mainChartRef.current.timeScale();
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
        const activeMainSeries =
          chartType === 'candle' ? seriesRef.current?.candle : seriesRef.current?.area;
        if (mainChartRef.current && activeMainSeries && !isSyncingCrosshairRef.current) {
          isSyncingCrosshairRef.current = true;
          try {
            if (param.time) {
              (mainChartRef.current as any).setCrosshairPosition?.(
                livePriceRef.current,
                param.time,
                activeMainSeries
              );
            } else {
              (mainChartRef.current as any).clearCrosshairPosition?.();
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
    const subObserver =
      typeof ResizeObserver !== 'undefined' && subChartContainerRef.current
        ? new ResizeObserver(() => requestAnimationFrame(handleSubResize))
        : null;
    if (subChartContainerRef.current) {
      subObserver?.observe(subChartContainerRef.current);
    }
    window.addEventListener('resize', handleSubResize);

    return () => {
      if (unsubscribeMainRange && mainChartRef.current) {
        try {
          mainChartRef.current.timeScale().unsubscribeVisibleLogicalRangeChange(unsubscribeMainRange);
        } catch {}
      }
      subObserver?.disconnect();
      window.removeEventListener('resize', handleSubResize);
      subChart.remove();
      subChartRef.current = null;
      oscSeriesRef.current = null;
    };
  }, [engineType, activeOscillator, resolution, isVi, chartType, bars]);
}

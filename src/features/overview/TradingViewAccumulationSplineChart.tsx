import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  IChartApi,
  ISeriesApi,
  LineStyle,
  MouseEventParams,
  SeriesMarker,
  Time,
  createChart,
} from 'lightweight-charts';
import { Layers } from 'lucide-react';
import { get200WFloorAtDate } from '../../domain/quant/cycleModelMath';
import { useTerminalStore } from '../../store/useTerminalStore';
import { CoinMetricsItem } from '../../types';

export interface ChartPoint {
  date: string;
  isoDate?: string;
  time?: string;
  price: number;
  fairValue: number;
  isBuyZone: boolean;
}

export interface TradingViewAccumulationSplineChartProps {
  points?: ChartPoint[];
  livePrice?: number;
  isVi?: boolean;
  realizedPrice?: number;
  ma200wFloor?: number;
  trueMarketMean?: number;
}

export type RangeMode = '90D' | '1Y' | '1000D';

export interface ProcessedAccumulationPoint {
  time: string;
  label: string;
  price: number;
  dcaFairValue: number;
  trueMarketMean: number;
  realizedPrice: number;
  floor200w: number;
  isBuyZone: boolean;
}

const MONTH_MAP: Record<string, string> = {
  Jan: '01',
  Feb: '02',
  Mar: '03',
  Apr: '04',
  May: '05',
  Jun: '06',
  Jul: '07',
  Aug: '08',
  Sep: '09',
  Oct: '10',
  Nov: '11',
  Dec: '12',
};

function resolveIsoDate(rawDate: string | undefined, fallbackIdx: number, totalCount: number): string {
  if (rawDate && /^\d{4}-\d{2}-\d{2}/.test(rawDate)) {
    return rawDate.slice(0, 10);
  }
  if (rawDate) {
    const parts = rawDate.trim().split(' ');
    if (parts.length === 2 && MONTH_MAP[parts[1]]) {
      const m = MONTH_MAP[parts[1]];
      const d = parts[0].padStart(2, '0');
      const year = m === '11' || m === '12' ? '2025' : '2026';
      return `${year}-${m}-${d}`;
    }
  }
  const baseMs = Date.UTC(2026, 10, 12) - (totalCount - 1 - fallbackIdx) * 86400000;
  return new Date(baseMs).toISOString().slice(0, 10);
}

/**
 * Pure builder mapping causal full-history daily points into deduplicated, sorted
 * curves (Spot, 200D DCA Fair Value, Historical Realized Price, 200W MA Floor)
 * BEFORE applying display range slicing ('90D' | '1Y' | '1000D').
 */
export function buildAccumulationSeriesData(params: {
  points?: ChartPoint[];
  coinMetrics?: CoinMetricsItem[];
  livePrice?: number;
  realizedPrice?: number;
  ma200wFloor?: number;
  trueMarketMean?: number;
  range: RangeMode;
}): ProcessedAccumulationPoint[] {
  const {
    points = [],
    coinMetrics = [],
    livePrice = 72150,
    realizedPrice = 53950,
    ma200wFloor,
    trueMarketMean,
    range,
  } = params;

  const realizedByDate = new Map<string, number>();
  for (const item of coinMetrics) {
    if (item.time && item.PriceUSD > 0 && item.CapMVRVCur > 0.05) {
      const rp = Math.round(item.PriceUSD / item.CapMVRVCur);
      if (Number.isFinite(rp) && rp > 0) {
        realizedByDate.set(item.time.slice(0, 10), rp);
      }
    }
  }

  let source: ChartPoint[] = points;
  if (!source || source.length < 10) {
    const mock: ChartPoint[] = [];
    const totalDays = 1000;
    const endMs = Date.UTC(2026, 10, 12);
    for (let i = 0; i < totalDays; i++) {
      const tMs = endMs - (totalDays - 1 - i) * 86400000;
      const iso = new Date(tMs).toISOString().slice(0, 10);
      const wave = Math.sin(i / 48) * 14000 + Math.cos(i / 17) * 4500;
      const trend = 45000 + (i / totalDays) * 32000;
      const price = Math.round(Math.max(32000, trend + wave));
      const fv = Math.round(trend * 0.96);
      mock.push({
        date: new Date(tMs).toLocaleDateString('en-GB', {
          day: '2-digit',
          month: 'short',
          timeZone: 'UTC',
        }),
        isoDate: iso,
        time: iso,
        price,
        fairValue: fv,
        isBuyZone: price <= fv,
      });
    }
    if (livePrice > 0 && mock.length > 0) {
      const last = mock[mock.length - 1];
      mock[mock.length - 1] = {
        ...last,
        price: livePrice,
        isBuyZone: livePrice <= last.fairValue,
      };
    }
    source = mock;
  }

  const byIso = new Map<string, ProcessedAccumulationPoint>();
  const latestRpFallback = realizedPrice > 0 ? Math.round(realizedPrice) : 53950;
  let rollingRp = latestRpFallback;

  // Determine earliest known realized price as initial seed
  if (realizedByDate.size > 0) {
    const firstKnown = Array.from(realizedByDate.entries()).sort((a, b) =>
      a[0].localeCompare(b[0])
    )[0];
    if (firstKnown) {
      rollingRp = firstKnown[1];
    }
  }

  for (let i = 0; i < source.length; i++) {
    const p = source[i];
    const iso = resolveIsoDate(p.isoDate || p.time || p.date, i, source.length);
    const knownRp = realizedByDate.get(iso);
    if (knownRp && knownRp > 0) {
      rollingRp = knownRp;
    }

    const spotVal = Math.round(p.price);
    const dcaVal = Math.round(p.fairValue);
    const floorVal = Math.round(
      i === source.length - 1 && ma200wFloor && ma200wFloor > 0
        ? ma200wFloor
        : get200WFloorAtDate(iso)
    );
    const rpVal = i === source.length - 1 ? latestRpFallback : rollingRp;
    const tmmVal =
      i === source.length - 1 && trueMarketMean && trueMarketMean > 0
        ? Math.round(trueMarketMean)
        : Math.round(0.72 * (rpVal * 1.185) + 0.28 * dcaVal);

    byIso.set(iso, {
      time: iso,
      label: p.date || iso,
      price: spotVal,
      dcaFairValue: dcaVal,
      trueMarketMean: tmmVal,
      realizedPrice: rpVal,
      floor200w: floorVal,
      isBuyZone: spotVal <= floorVal * 1.02,
    });
  }

  const fullSorted = Array.from(byIso.values()).sort((a, b) => a.time.localeCompare(b.time));
  if (fullSorted.length > 0 && livePrice > 0) {
    const last = fullSorted[fullSorted.length - 1];
    const resolvedFloor =
      ma200wFloor && ma200wFloor > 0 ? Math.round(ma200wFloor) : last.floor200w;
    const resolvedTmm =
      trueMarketMean && trueMarketMean > 0
        ? Math.round(trueMarketMean)
        : Math.round(0.72 * (latestRpFallback * 1.185) + 0.28 * last.dcaFairValue);
    fullSorted[fullSorted.length - 1] = {
      ...last,
      price: Math.round(livePrice),
      trueMarketMean: resolvedTmm,
      realizedPrice: latestRpFallback,
      floor200w: resolvedFloor,
      isBuyZone: Math.round(livePrice) <= resolvedFloor * 1.02,
    };
  }

  const sliceLen = range === '90D' ? 90 : range === '1Y' ? 365 : 1000;
  return fullSorted.slice(-sliceLen);
}

export const TradingViewAccumulationSplineChart: React.FC<
  TradingViewAccumulationSplineChartProps
> = ({
  points,
  livePrice = 72150,
  isVi = true,
  realizedPrice = 53950,
  ma200wFloor,
  trueMarketMean,
}) => {
  const resolvedTheme = useTerminalStore((s) => s.resolvedTheme);
  const quantCoinMetrics = useTerminalStore((s) => s.quantCoinMetrics);
  const isDark = resolvedTheme === 'dark';

  const [activeRange, setActiveRange] = useState<RangeMode>('1Y');
  const [showDcaLayer, setShowDcaLayer] = useState<boolean>(true);
  const [showTmmLayer, setShowTmmLayer] = useState<boolean>(true);
  const [showRealizedLayer, setShowRealizedLayer] = useState<boolean>(true);
  const [show200wLayer, setShow200wLayer] = useState<boolean>(true);

  const [hoverHud, setHoverHud] = useState<{
    date: string;
    price: number;
    dcaFairValue: number;
    trueMarketMean: number;
    realizedPrice: number;
    floor200w: number;
    dcaDiscountPct: number;
    isBuyZone: boolean;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const spotSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const dcaSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const tmmSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const realizedSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma200wSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);

  const livePriceRef = useRef(livePrice);
  livePriceRef.current = livePrice;
  const lastFittedRangeKeyRef = useRef<string>('');

  // Build historical dataset WITHOUT depending on 1Hz livePrice ticks so charts never rebuild or reset user zoom!
  const processedData = useMemo(
    () =>
      buildAccumulationSeriesData({
        points,
        coinMetrics: quantCoinMetrics,
        livePrice: livePriceRef.current || (points && points.length > 0 ? points[points.length - 1]?.price ?? 0 : 0),
        realizedPrice,
        ma200wFloor,
        trueMarketMean,
        range: activeRange,
      }),
    [points, quantCoinMetrics, realizedPrice, ma200wFloor, trueMarketMean, activeRange]
  );

  const lookupMap = useMemo(() => {
    const m = new Map<string, ProcessedAccumulationPoint>();
    for (const d of processedData) {
      m.set(d.time, d);
    }
    return m;
  }, [processedData]);

  // Initialize lightweight-charts instance once
  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: isDark ? '#94A3B8' : '#64748B',
        fontFamily: "'Plus Jakarta Sans', 'Inter', ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(148, 163, 184, 0.08)' : '#F1F5F9', style: LineStyle.Dotted },
        horzLines: { color: isDark ? 'rgba(148, 163, 184, 0.14)' : '#E2E8F0', style: LineStyle.Dotted },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? 'rgba(167, 139, 250, 0.48)' : 'rgba(124, 58, 237, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1E293B',
        },
        horzLine: {
          color: isDark ? 'rgba(167, 139, 250, 0.48)' : 'rgba(124, 58, 237, 0.4)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1E293B',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
        scaleMargins: { top: 0.14, bottom: 0.12 },
        entireTextOnly: true,
      },
      timeScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
        timeVisible: false,
        fixLeftEdge: true,
        rightOffset: 8,
        minBarSpacing: 1.5,
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: false,
      },
      handleScale: {
        mouseWheel: true,
        pinch: true,
        axisPressedMouseMove: true,
      },
      localization: {
        priceFormatter: (price: number) => `$${(price / 1000).toFixed(1)}k`,
      },
    });

    const spotSeries = chart.addAreaSeries({
      lineColor: '#8B5CF6',
      topColor: isDark ? 'rgba(139, 92, 246, 0.28)' : 'rgba(139, 92, 246, 0.22)',
      bottomColor: 'rgba(139, 92, 246, 0.01)',
      lineWidth: 2,
      priceLineVisible: true,
      priceLineColor: '#8B5CF6',
      priceLineStyle: LineStyle.Dotted,
      lastValueVisible: true,
      title: 'Spot',
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 5,
    });

    // Reference overlays intentionally clear title (''), horizontal ray, and lastValueVisible
    // so ONLY Spot renders on the right Y-axis without pill collisions over $70.0k.
    const dcaSeries = chart.addLineSeries({
      color: '#F59E0B',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    const tmmSeries = chart.addLineSeries({
      color: '#EC4899',
      lineWidth: 2,
      lineStyle: LineStyle.LargeDashed,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    const realizedSeries = chart.addLineSeries({
      color: '#06B6D4',
      lineWidth: 2,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    const ma200wSeries = chart.addLineSeries({
      color: '#10B981',
      lineWidth: 2,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      title: '',
    });

    chartRef.current = chart;
    spotSeriesRef.current = spotSeries;
    dcaSeriesRef.current = dcaSeries;
    tmmSeriesRef.current = tmmSeries;
    realizedSeriesRef.current = realizedSeries;
    ma200wSeriesRef.current = ma200wSeries;

    const resizeObserver = new ResizeObserver((entries) => {
      if (entries.length === 0) return;
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) {
        chart.applyOptions({ width, height });
        chart.timeScale().fitContent();
      }
    });
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      spotSeriesRef.current = null;
      dcaSeriesRef.current = null;
      tmmSeriesRef.current = null;
      realizedSeriesRef.current = null;
      ma200wSeriesRef.current = null;
    };
  }, []);

  // Theme updates
  useEffect(() => {
    if (!chartRef.current || !spotSeriesRef.current) return;
    chartRef.current.applyOptions({
      layout: {
        textColor: isDark ? '#94A3B8' : '#64748B',
      },
      grid: {
        vertLines: {
          color: isDark ? 'rgba(148, 163, 184, 0.08)' : '#F1F5F9',
          style: LineStyle.Dotted,
        },
        horzLines: {
          color: isDark ? 'rgba(148, 163, 184, 0.14)' : '#E2E8F0',
          style: LineStyle.Dotted,
        },
      },
      rightPriceScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
      },
      timeScale: {
        borderColor: isDark ? '#232C40' : '#E2E8F0',
      },
    });
    spotSeriesRef.current.applyOptions({
      topColor: isDark ? 'rgba(139, 92, 246, 0.28)' : 'rgba(139, 92, 246, 0.22)',
    });
  }, [isDark]);

  // Crosshair sync
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    const handleCrosshair = (param: MouseEventParams<Time>) => {
      if (!param.time || !param.point || param.point.x < 0) {
        setHoverHud(null);
        return;
      }
      const timeStr = typeof param.time === 'string' ? param.time : '';
      const row = lookupMap.get(timeStr);
      if (row) {
        const discountPct = Number(
          (((row.price - row.dcaFairValue) / Math.max(1, row.dcaFairValue)) * 100).toFixed(1)
        );
        setHoverHud({
          date: row.time,
          price: row.price,
          dcaFairValue: row.dcaFairValue,
          trueMarketMean: row.trueMarketMean,
          realizedPrice: row.realizedPrice,
          floor200w: row.floor200w,
          dcaDiscountPct: discountPct,
          isBuyZone: row.isBuyZone,
        });
      }
    };

    chart.subscribeCrosshairMove(handleCrosshair);
    return () => {
      chart.unsubscribeCrosshairMove(handleCrosshair);
    };
  }, [lookupMap]);

  // Push series data & toggle visible valuation layers
  useEffect(() => {
    const spotSeries = spotSeriesRef.current;
    const dcaSeries = dcaSeriesRef.current;
    const tmmSeries = tmmSeriesRef.current;
    const realizedSeries = realizedSeriesRef.current;
    const ma200wSeries = ma200wSeriesRef.current;
    const chart = chartRef.current;

    if (!spotSeries || !dcaSeries || !tmmSeries || !realizedSeries || !ma200wSeries || !chart) return;
    if (processedData.length === 0) return;

    spotSeries.setData(
      processedData.map((d) => ({
        time: d.time as Time,
        value: d.price,
      }))
    );

    if (showDcaLayer) {
      dcaSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          value: d.dcaFairValue,
        }))
      );
      dcaSeries.applyOptions({ visible: true });
    } else {
      dcaSeries.setData([]);
      dcaSeries.applyOptions({ visible: false });
    }

    if (showTmmLayer) {
      tmmSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          value: d.trueMarketMean,
        }))
      );
      tmmSeries.applyOptions({ visible: true });
    } else {
      tmmSeries.setData([]);
      tmmSeries.applyOptions({ visible: false });
    }

    if (showRealizedLayer) {
      realizedSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          value: d.realizedPrice,
        }))
      );
      realizedSeries.applyOptions({ visible: true });
    } else {
      realizedSeries.setData([]);
      realizedSeries.applyOptions({ visible: false });
    }

    if (show200wLayer) {
      ma200wSeries.setData(
        processedData.map((d) => ({
          time: d.time as Time,
          value: d.floor200w,
        }))
      );
      ma200wSeries.applyOptions({ visible: true });
    } else {
      ma200wSeries.setData([]);
      ma200wSeries.applyOptions({ visible: false });
    }

    // True structural trough detector (21-day centered window minimum below/near 200W MA Floor, max 2 markers)
    const markers: SeriesMarker<Time>[] = [];
    let lastMarkerIdx = -999;
    const winRadius = 10;
    for (let i = winRadius; i < processedData.length - winRadius; i++) {
      const curr = processedData[i];
      if (curr.price > curr.floor200w * 1.02) continue;
      if (i - lastMarkerIdx < 28) continue;

      let isLocalTrough = true;
      for (let j = i - winRadius; j <= i + winRadius; j++) {
        if (processedData[j].price < curr.price) {
          isLocalTrough = false;
          break;
        }
      }
      if (isLocalTrough && markers.length < 2) {
        markers.push({
          time: curr.time as Time,
          position: 'belowBar',
          color: '#10B981',
          shape: 'arrowUp',
          text: isVi ? 'Vùng chiết khấu sâu (Chờ dòng tiền)' : 'Deep Discount (Awaiting Flow)',
        });
        lastMarkerIdx = i;
      }
    }
    spotSeries.setMarkers(markers);

    const rangeKey = `${activeRange}:${processedData.length}`;
    if (lastFittedRangeKeyRef.current !== rangeKey) {
      chart.timeScale().fitContent();
      lastFittedRangeKeyRef.current = rangeKey;
    }
  }, [processedData, showDcaLayer, showTmmLayer, showRealizedLayer, show200wLayer, isVi, activeRange]);

  // O(1) 1Hz live-tick update via series.update() — preserves user zoom/pan & 60 FPS!
  useEffect(() => {
    const spotSeries = spotSeriesRef.current;
    if (!spotSeries || processedData.length === 0 || !Number.isFinite(livePrice) || livePrice <= 0) return;
    const lastPt = processedData[processedData.length - 1];
    spotSeries.update({
      time: lastPt.time as Time,
      value: Math.round(livePrice),
    });
  }, [livePrice, processedData]);

  const latest = processedData[processedData.length - 1];
  const displayHud = hoverHud ?? (latest
    ? {
        date: latest.time,
        price: Number.isFinite(livePrice) && livePrice > 0 ? Math.round(livePrice) : latest.price,
        dcaFairValue: latest.dcaFairValue,
        trueMarketMean: latest.trueMarketMean,
        realizedPrice: latest.realizedPrice,
        floor200w: latest.floor200w,
        dcaDiscountPct: Number(
          (((latest.price - latest.dcaFairValue) / Math.max(1, latest.dcaFairValue)) * 100).toFixed(1)
        ),
        isBuyZone: latest.isBuyZone,
      }
    : null);

  return (
    <section
      aria-label={isVi ? 'Biểu đồ Định giá & Vùng Tích Sản' : 'Valuation & Accumulation Chart'}
      className="w-full h-full flex flex-col gap-3 min-inline-0"
    >
      {/* Toolbar: Valuation Layers + Timeframe Range */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-1">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={isVi ? 'Lớp định giá' : 'Valuation layers'}>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] mr-1">
            <Layers className="w-3.5 h-3.5 text-[var(--brand-accent)]" aria-hidden="true" />
            <span>{isVi ? 'Đường Định Giá:' : 'Layers:'}</span>
          </span>

          <button
            type="button"
            aria-pressed={showDcaLayer}
            onClick={() => setShowDcaLayer((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              showDcaLayer
                ? 'bg-amber-500/12 border-amber-500/40 text-amber-600 dark:text-amber-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-dashed border-amber-500" aria-hidden="true" />
            <span>{isVi ? 'DCA Fair Value (200D)' : 'DCA Fair Value'}</span>
          </button>

          <button
            type="button"
            aria-pressed={showRealizedLayer}
            onClick={() => setShowRealizedLayer((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              showRealizedLayer
                ? 'bg-cyan-500/12 border-cyan-500/40 text-cyan-600 dark:text-cyan-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-dotted border-cyan-500" aria-hidden="true" />
            <span>Realized Price</span>
          </button>

          <button
            type="button"
            aria-pressed={show200wLayer}
            onClick={() => setShow200wLayer((v) => !v)}
            className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              show200wLayer
                ? 'bg-emerald-500/12 border-emerald-500/40 text-emerald-600 dark:text-emerald-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-emerald-500" aria-hidden="true" />
            <span>{isVi ? 'Hỗ trợ 200W MA' : '200W MA Support'}</span>
          </button>

          <button
            type="button"
            aria-pressed={showTmmLayer}
            onClick={() => setShowTmmLayer((v) => !v)}
            className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
              showTmmLayer
                ? 'bg-pink-500/12 border-pink-500/40 text-pink-600 dark:text-pink-300'
                : 'bg-[var(--bg-elevated)] border-[var(--border-subtle)] text-[var(--text-muted)] opacity-75 hover:opacity-100'
            }`}
          >
            <span className="w-2.5 border-t-2 border-dashed border-pink-500" aria-hidden="true" />
            <span>{isVi ? 'Giá Vốn Cung HĐ (Ước tính)' : 'Active Supply Cost (Est.)'}</span>
          </button>
        </div>

        <div
          className="inline-flex items-center gap-1 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] p-0.5 rounded-xl"
          role="group"
          aria-label={isVi ? 'Khung thời gian' : 'Time range'}
        >
          {(['90D', '1Y', '1000D'] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={activeRange === r}
              onClick={() => setActiveRange(r)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold font-mono transition-colors ${
                activeRange === r
                  ? 'bg-[var(--brand-accent)] text-white shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>

      {/* Live / Crosshair Inspection HUD (Never obscures chart plot area) */}
      {displayHud && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[11px] min-inline-0">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-mono font-semibold text-[var(--text-muted)]">{displayHud.date}</span>
            <span className="font-bold text-[var(--text-primary)]">
              Spot:{' '}
              <span className="font-mono text-[var(--brand-accent)]">
                ${displayHud.price.toLocaleString('en-US')}
              </span>
            </span>
            {showDcaLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                DCA 200D:{' '}
                <span className="font-mono text-amber-500">
                  ${displayHud.dcaFairValue.toLocaleString('en-US')}
                </span>
              </span>
            )}
            {showRealizedLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                Realized:{' '}
                <span className="font-mono text-cyan-500">
                  ${displayHud.realizedPrice.toLocaleString('en-US')}
                </span>
              </span>
            )}
            {show200wLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                200W MA:{' '}
                <span className="font-mono text-emerald-500 tabular-nums">
                  ${displayHud.floor200w.toLocaleString('en-US')}
                </span>
              </span>
            )}
            {showTmmLayer && (
              <span className="font-semibold text-[var(--text-secondary)]">
                {isVi ? 'Cung HĐ (Ước tính):' : 'Active Cost (Est.):'}{' '}
                <span className="font-mono text-pink-500 tabular-nums">
                  ${displayHud.trueMarketMean.toLocaleString('en-US')}
                </span>
              </span>
            )}
          </div>

          <span
            className={`px-2 py-0.5 rounded-md font-bold font-mono ${
              displayHud.isBuyZone
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/30'
                : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] border border-[var(--border-subtle)]'
            }`}
          >
            {displayHud.dcaDiscountPct <= 0
              ? `${displayHud.dcaDiscountPct}% vs DCA`
              : `+${displayHud.dcaDiscountPct}% vs DCA`}
          </span>
        </div>
      )}

      {/* Main TradingView Canvas */}
      <div className="relative flex-1 min-h-[280px] sm:min-h-[320px] w-full rounded-xl overflow-hidden bg-[var(--bg-surface)] border border-[var(--border-subtle)]/70">
        <div
          ref={containerRef}
          className="w-full h-full min-h-[280px] sm:min-h-[320px]"
          data-testid="tv-accumulation-canvas"
        />
      </div>

      {/* Concise Source Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
        <span>
          {(() => {
            if (!latest) {
              return 'TradingView Lightweight Charts™ • 4 On-Chain Support & Cost-Basis Levels.';
            }
            const levels = [
              { label: '200D DCA', val: latest.dcaFairValue },
              { label: '200W MA', val: latest.floor200w },
              {
                label: isVi ? 'Giá vốn cung HĐ (Ước tính)' : 'Active Supply Cost (Est.)',
                val: latest.trueMarketMean,
              },
              { label: 'Realized Price', val: latest.realizedPrice },
            ].sort((a, b) => b.val - a.val);
            const chain = levels
              .map((l) => `${l.label} ($${(l.val / 1000).toFixed(1)}k)`)
              .join(' → ');
            return isVi
              ? `4 Mốc Hỗ Trợ & Giá Vốn Dài Hạn: ${chain}.`
              : `4 Support & Cost-Basis Levels: ${chain}.`;
          })()}
        </span>
        <span className="font-mono tabular-nums">
          {processedData.length} {isVi ? 'phiên ngày' : 'daily sessions'}
        </span>
      </div>
    </section>
  );
};

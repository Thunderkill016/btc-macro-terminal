import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  ColorType,
  IChartApi,
  ISeriesApi,
  LineStyle,
} from 'lightweight-charts';
import { Scale } from 'lucide-react';
import type { CandlestickData } from '../../types';

export type EtfChartZoomRange = '30D' | '90D' | '1Y' | 'ALL';

export interface EtfFlowInputRow {
  dateIso?: string;
  date?: string; // supports YYYY-MM-DD or DD/MM
  netFlowMillionsUSD: number;
  btcAbsorbed?: number;
}

export interface NormalizedEtfChartPoint {
  time: string; // strict ascending YYYY-MM-DD
  netFlowMillionsUSD: number;
  btcPriceUsd: number;
  costBasisUsd: number;
}

/**
 * Resolves `YYYY-MM-DD` or `DD/MM` strings into strict `YYYY-MM-DD`, handling
 * Dec->Jan year rollovers cleanly relative to `refDateIso`.
 */
function normalizeDateIso(
  rawDateIso: string | undefined,
  rawShortDate: string | undefined,
  prevMonthNum: number | null,
  runningYear: { value: number }
): { iso: string; monthNum: number } | null {
  if (rawDateIso && /^\d{4}-\d{2}-\d{2}$/.test(rawDateIso.trim())) {
    const iso = rawDateIso.trim();
    const m = Number(iso.slice(5, 7));
    return { iso, monthNum: m };
  }
  const candidate = (rawDateIso || rawShortDate || '').trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(candidate);
  if (ymd) {
    return { iso: `${ymd[1]}-${ymd[2]}-${ymd[3]}`, monthNum: Number(ymd[2]) };
  }
  const dm = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(candidate);
  if (!dm) return null;
  const dd = dm[1].padStart(2, '0');
  const mm = dm[2].padStart(2, '0');
  const mNum = Number(mm);
  if (dm[3]) {
    const yr = dm[3].length === 2 ? `20${dm[3]}` : dm[3];
    runningYear.value = Number(yr);
    return { iso: `${yr}-${mm}-${dd}`, monthNum: mNum };
  }
  // If static list wraps from Dec -> Jan while walking forward
  if (prevMonthNum !== null && mNum < prevMonthNum && prevMonthNum - mNum >= 6) {
    runningYear.value += 1;
  }
  return { iso: `${runningYear.value}-${mm}-${dd}`, monthNum: mNum };
}

/**
 * Pure data normalizer for Lightweight Charts:
 * - Converts YYYY-MM-DD or DD/MM rows into strict ascending unique YYYY-MM-DD points
 * - Joins BTC spot price from candles (or nearest prior close / fallbackSpot)
 * - Computes cumulative inflow-weighted ETF Cost Basis anchored at spot ETF baseline
 */
export function normalizeEtfDailyHistory(
  rows: EtfFlowInputRow[],
  candles: CandlestickData[],
  fallbackSpotUsd = 68500,
  referenceDateIso = '2026-11-20'
): NormalizedEtfChartPoint[] {
  if (!rows || rows.length === 0) return [];

  // Infer starting year if rows are DD/MM without year
  const refYear = Number(referenceDateIso.slice(0, 4)) || 2026;
  const hasAnyExplicitYear = rows.some(
    (r) =>
      (r.dateIso && /^\d{4}-\d{2}-\d{2}/.test(r.dateIso)) ||
      (r.date && /^\d{4}-\d{2}-\d{2}/.test(r.date))
  );
  let inferredStartYear = refYear;
  if (!hasAnyExplicitYear && rows.length > 1) {
    let wrapCount = 0;
    let prevM: number | null = null;
    for (const r of rows) {
      const dm = /^(\d{1,2})\/(\d{1,2})$/.exec((r.date || '').trim());
      if (dm) {
        const m = Number(dm[2]);
        if (prevM !== null && m < prevM && prevM - m >= 6) wrapCount += 1;
        prevM = m;
      }
    }
    inferredStartYear = refYear - wrapCount;
  }

  const runningYear = { value: inferredStartYear };
  let prevM: number | null = null;
  const dedup = new Map<string, number>();

  for (const r of rows) {
    if (!Number.isFinite(r.netFlowMillionsUSD)) continue;
    const parsed = normalizeDateIso(r.dateIso, r.date, prevM, runningYear);
    if (!parsed) continue;
    prevM = parsed.monthNum;
    dedup.set(parsed.iso, Number(r.netFlowMillionsUSD.toFixed(1)));
  }

  const sortedDates = Array.from(dedup.keys()).sort((a, b) => a.localeCompare(b));
  if (sortedDates.length === 0) return [];

  const sortedCandles = [...(candles || [])]
    .filter((c) => c?.time && Number.isFinite(c.close) && c.close > 0)
    .map((c) => ({ time: c.time.slice(0, 10), close: c.close }))
    .sort((a, b) => a.time.localeCompare(b.time));

  const candleByDate = new Map<string, number>();
  for (const c of sortedCandles) candleByDate.set(c.time, c.close);

  let cPtr = 0;
  let lastClose = sortedCandles.length > 0 ? sortedCandles[0].close : fallbackSpotUsd;
  const findCloseOnOrBefore = (dateIso: string): number => {
    const exact = candleByDate.get(dateIso);
    if (exact != null) {
      lastClose = exact;
      return exact;
    }
    while (cPtr < sortedCandles.length && sortedCandles[cPtr].time <= dateIso) {
      lastClose = sortedCandles[cPtr].close;
      cPtr += 1;
    }
    return lastClose > 0 ? lastClose : fallbackSpotUsd;
  };

  // Flow-weighted average entry basis initialized at pre-window institutional ETF anchor (~$58.5k or first spot)
  const firstSpot = findCloseOnOrBefore(sortedDates[0]);
  let weightedPriceSum = firstSpot * 1200; // $1.2B anchor smoothing weight
  let inflowWeightSum = 1200;

  return sortedDates.map((time) => {
    const netFlowMillionsUSD = dedup.get(time) ?? 0;
    const btcPriceUsd = Math.round(findCloseOnOrBefore(time));
    if (netFlowMillionsUSD > 0) {
      weightedPriceSum += netFlowMillionsUSD * btcPriceUsd;
      inflowWeightSum += netFlowMillionsUSD;
    }
    const costBasisUsd = Math.round(weightedPriceSum / Math.max(1, inflowWeightSum));
    return {
      time,
      netFlowMillionsUSD,
      btcPriceUsd,
      costBasisUsd,
    };
  });
}

function formatFlowMillions(val: number): string {
  if (!Number.isFinite(val)) return '$0M';
  const sign = val > 0 ? '+' : val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs >= 1000) {
    return `${sign}$${(abs / 1000).toFixed(2)}B`;
  }
  return `${sign}$${Math.round(abs)}M`;
}

interface EtfFlowLightweightChartProps {
  rows: EtfFlowInputRow[];
  candles: CandlestickData[];
  liveSpotPrice: number;
  isVi: boolean;
  isDark: boolean;
}

export function formatSpotAxisK(v: number): string {
  if (!Number.isFinite(v)) return '$0k';
  const k = Number((v / 1000).toFixed(1));
  return k % 1 === 0 ? `$${k.toFixed(0)}k` : `$${k.toFixed(1)}k`;
}

export const EtfFlowLightweightChart: React.FC<EtfFlowLightweightChartProps> = ({
  rows,
  candles,
  liveSpotPrice,
  isVi,
  isDark,
}) => {
  const [zoomRange, setZoomRange] = useState<EtfChartZoomRange>('90D');
  const [showSpotOverlay, setShowSpotOverlay] = useState<boolean>(true);
  const [hovered, setHovered] = useState<{
    point: NormalizedEtfChartPoint;
    x: number;
    y: number;
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const flowSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const spotSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const basisSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const pointMapRef = useRef<Map<string, NormalizedEtfChartPoint>>(new Map());
  const lastWidthRef = useRef<number>(0);

  const stableFallbackSpot = useMemo(() => {
    if (candles && candles.length > 0) {
      const last = candles[candles.length - 1];
      if (last && Number.isFinite(last.close) && last.close > 1000) {
        return Math.round(last.close);
      }
    }
    return liveSpotPrice > 1000 ? Math.round(liveSpotPrice / 500) * 500 : 68500;
  }, [candles, candles.length > 0 ? 0 : Math.round(liveSpotPrice / 500)]);

  const fullHistory = useMemo(
    () => normalizeEtfDailyHistory(rows, candles, stableFallbackSpot),
    [rows, candles, stableFallbackSpot]
  );

  const slicedHistory = useMemo(() => {
    if (zoomRange === 'ALL') return fullHistory;
    const maxSessions = zoomRange === '30D' ? 30 : zoomRange === '90D' ? 90 : 252;
    return fullHistory.slice(-maxSessions);
  }, [fullHistory, zoomRange]);

  const pointMap = useMemo(() => {
    const map = new Map<string, NormalizedEtfChartPoint>();
    for (const pt of slicedHistory) map.set(pt.time, pt);
    return map;
  }, [slicedHistory]);

  pointMapRef.current = pointMap;

  const latestPoint = slicedHistory.length > 0 ? slicedHistory[slicedHistory.length - 1] : null;
  const activeReadout = hovered?.point ?? latestPoint;

  // Effect 1: Chart lifecycle (create once per theme)
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (chartRef.current) {
      chartRef.current.remove();
      chartRef.current = null;
    }

    const initialW = Math.max(280, Math.floor(container.clientWidth));
    lastWidthRef.current = initialW;

    const gridColor = isDark ? 'rgba(255, 255, 255, 0.06)' : '#F1F5F9';
    const borderColor = isDark ? '#334155' : '#E2E8F0';
    const textColor = isDark ? '#94A3B8' : '#64748B';

    const chart = createChart(container, {
      width: initialW,
      height: 290,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor,
        fontSize: 11,
        fontFamily: 'monospace',
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      timeScale: {
        borderColor,
        timeVisible: false,
        rightOffset: 2,
      },
      rightPriceScale: {
        visible: true,
        borderColor,
        scaleMargins: { top: 0.14, bottom: 0.08 },
      },
      leftPriceScale: {
        visible: true,
        borderColor,
        scaleMargins: { top: 0.14, bottom: 0.18 },
      },
      crosshair: {
        vertLine: {
          color: 'rgba(124, 58, 237, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
        horzLine: {
          color: 'rgba(124, 58, 237, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
      },
    });

    chartRef.current = chart;

    flowSeriesRef.current = chart.addHistogramSeries({
      priceScaleId: 'right',
      priceFormat: {
        type: 'custom',
        minMove: 0.1,
        formatter: formatFlowMillions,
      },
      priceLineVisible: false,
      lastValueVisible: true,
    });

    spotSeriesRef.current = chart.addLineSeries({
      priceScaleId: 'left',
      color: '#6b7280',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: {
        type: 'custom',
        minMove: 1,
        formatter: formatSpotAxisK,
      },
    });

    basisSeriesRef.current = chart.addLineSeries({
      priceScaleId: 'left',
      color: '#f59e0b',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: {
        type: 'custom',
        minMove: 1,
        formatter: formatSpotAxisK,
      },
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
        setHovered(null);
        return;
      }
      const match = pointMapRef.current.get(String(param.time));
      setHovered(match ? { point: match, x: param.point.x, y: param.point.y } : null);
    });

    const resizeObserver = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0 || !chartRef.current) return;
      const w = Math.floor(entries[0].contentRect.width);
      if (w > 0 && w !== lastWidthRef.current) {
        lastWidthRef.current = w;
        chartRef.current.applyOptions({ width: w, height: 290 });
        chartRef.current.timeScale().fitContent();
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      flowSeriesRef.current = null;
      spotSeriesRef.current = null;
      basisSeriesRef.current = null;
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [isDark]);

  // Effect 2: Update series data & overlay options without destroying chart
  useEffect(() => {
    const chart = chartRef.current;
    const flowSeries = flowSeriesRef.current;
    const spotSeries = spotSeriesRef.current;
    const basisSeries = basisSeriesRef.current;
    if (!chart || !flowSeries || !spotSeries || !basisSeries) return;

    chart.applyOptions({
      leftPriceScale: { visible: showSpotOverlay },
    });
    spotSeries.applyOptions({ visible: showSpotOverlay });
    basisSeries.applyOptions({ visible: showSpotOverlay });

    if (slicedHistory.length > 0) {
      flowSeries.setData(
        slicedHistory.map((pt) => ({
          time: pt.time,
          value: pt.netFlowMillionsUSD,
          color: pt.netFlowMillionsUSD >= 0 ? '#10b981' : '#f43f5e',
        }))
      );
      spotSeries.setData(slicedHistory.map((pt) => ({ time: pt.time, value: pt.btcPriceUsd })));
      basisSeries.setData(slicedHistory.map((pt) => ({ time: pt.time, value: pt.costBasisUsd })));
      chart.timeScale().fitContent();
    }
  }, [slicedHistory, showSpotOverlay, isDark]);

  return (
    <div
      data-testid="etf-flow-lw-chart"
      className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 sm:p-5 mb-5 w-full overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <Scale className="w-4 h-4 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" aria-hidden="true" />
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] truncate">
            {isVi
              ? 'Dòng tiền US Spot Bitcoin ETF ($M / $B)'
              : 'US Spot Bitcoin ETF Daily Net Flow ($M / $B)'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={showSpotOverlay}
            onClick={() => setShowSpotOverlay((prev) => !prev)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono border transition-colors cursor-pointer whitespace-nowrap ${
              showSpotOverlay
                ? 'bg-[var(--bg-surface)] border-[#7C3AED]/45 text-[var(--text-primary)] font-semibold'
                : 'bg-transparent border-[var(--border-card)] text-[var(--text-muted)]'
            }`}
          >
            {isVi ? 'BTC Spot + Giá vốn ETF' : 'BTC Spot + Cost Basis'}
          </button>

          <div
            role="group"
            aria-label={isVi ? 'Khung thời gian dòng tiền ETF' : 'ETF Flow Zoom Range'}
            className="inline-flex items-center rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5"
          >
            {(['30D', '90D', '1Y', 'ALL'] as const).map((range) => {
              const active = zoomRange === range;
              return (
                <button
                  key={range}
                  type="button"
                  data-testid={`etf-zoom-${range.toLowerCase()}`}
                  aria-pressed={active}
                  onClick={() => setZoomRange(range)}
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#7C3AED] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {range}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Live Hover / Latest Readout Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono mb-2.5 px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] tabular-nums">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
            <span className="w-2 h-2 rounded-sm bg-emerald-500" aria-hidden="true" />
            {isVi ? 'Mua ròng' : 'Inflow'}
          </span>
          <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 whitespace-nowrap">
            <span className="w-2 h-2 rounded-sm bg-rose-500" aria-hidden="true" />
            {isVi ? 'Bán ròng' : 'Outflow'}
          </span>
          {showSpotOverlay && (
            <>
              <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)] whitespace-nowrap">
                <span className="w-2.5 h-0.5 bg-[#6b7280]" aria-hidden="true" />
                BTC Spot
              </span>
              <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-300 whitespace-nowrap">
                <span className="w-2.5 h-0.5 border-t border-dashed border-amber-500" aria-hidden="true" />
                {isVi ? 'Giá vốn ETF' : 'ETF Cost Basis'}
              </span>
            </>
          )}
        </div>

        {activeReadout && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[var(--text-muted)] whitespace-nowrap">{activeReadout.time}</span>
            <span
              className={`font-bold whitespace-nowrap ${
                activeReadout.netFlowMillionsUSD >= 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {formatFlowMillions(activeReadout.netFlowMillionsUSD)}
            </span>
            {showSpotOverlay && (
              <>
                <span className="text-[var(--text-secondary)] whitespace-nowrap">
                  Spot ${activeReadout.btcPriceUsd.toLocaleString('en-US')}
                </span>
                <span className="text-amber-700 dark:text-amber-300 whitespace-nowrap">
                  Basis ${activeReadout.costBasisUsd.toLocaleString('en-US')}
                </span>
              </>
            )}
          </div>
        )}
      </div>

      <div className="relative w-full h-[290px] overflow-hidden rounded-lg">
        <div
          ref={containerRef}
          className="w-full h-full"
          aria-label={
            isVi
              ? 'Biểu đồ dòng tiền US Spot Bitcoin ETF cùng giá BTC Spot và giá vốn ETF'
              : 'US Spot Bitcoin ETF Daily Flow Chart with BTC Spot and Cost Basis'
          }
        />
        {hovered && (
          <div
            data-testid="etf-floating-tooltip"
            className="pointer-events-none absolute z-20 min-w-[175px] rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 px-2.5 py-2 text-[10.5px] font-mono shadow-lg backdrop-blur-sm space-y-1"
            style={{
              left: `${Math.min(
                Math.max(10, hovered.x + 14),
                Math.max(10, (containerRef.current?.clientWidth ?? 560) - 205)
              )}px`,
              top: `${Math.max(8, Math.min(hovered.y - 12, 170))}px`,
            }}
          >
            <div className="font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-0.5">
              {hovered.point.time}
            </div>
            <div
              className={`flex justify-between gap-2 font-bold ${
                hovered.point.netFlowMillionsUSD >= 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              <span>{isVi ? 'Dòng ròng' : 'Net Flow'}</span>
              <span>{formatFlowMillions(hovered.point.netFlowMillionsUSD)}</span>
            </div>
            <div className="flex justify-between gap-2 text-[var(--text-secondary)]">
              <span>BTC Spot</span>
              <span>${hovered.point.btcPriceUsd.toLocaleString('en-US')}</span>
            </div>
            {showSpotOverlay && (
              <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300">
                <span>{isVi ? 'Giá vốn ETF' : 'ETF Basis'}</span>
                <span>${hovered.point.costBasisUsd.toLocaleString('en-US')}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

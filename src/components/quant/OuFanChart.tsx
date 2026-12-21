import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  createChart,
  ColorType,
  IChartApi,
  ISeriesApi,
  LineStyle,
} from 'lightweight-charts';
import {
  generateOrnsteinUhlenbeckConeSeries,
  type InstitutionalMarketInput,
  type OrnsteinUhlenbeckConeResult,
} from '../../domain/quant/institutionalQuantEngine';
import type { CandlestickData } from '../../types';

interface OuFanChartProps {
  candles: CandlestickData[];
  institutionalInput: InstitutionalMarketInput;
  cone: OrnsteinUhlenbeckConeResult;
  isVi: boolean;
  isDark: boolean;
}

interface FanHoverReadout {
  date: string;
  actual?: number;
  p10?: number;
  p25?: number;
  p50?: number;
  p75?: number;
  p90?: number;
}

export const OuFanChart: React.FC<OuFanChartProps> = ({
  candles,
  institutionalInput,
  cone,
  isVi,
  isDark,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRefs = useRef<{
    actual: ISeriesApi<'Line'> | null;
    p90: ISeriesApi<'Line'> | null;
    p75: ISeriesApi<'Line'> | null;
    p50: ISeriesApi<'Line'> | null;
    p25: ISeriesApi<'Line'> | null;
    p10: ISeriesApi<'Line'> | null;
  }>({ actual: null, p90: null, p75: null, p50: null, p25: null, p10: null });
  const lookupRef = useRef<Record<string, FanHoverReadout>>({});
  const lastWidthRef = useRef<number>(0);
  const [hover, setHover] = useState<FanHoverReadout | null>(null);

  const liveSpot =
    Number.isFinite(institutionalInput.spotPrice) && institutionalInput.spotPrice > 1000
      ? Math.round(institutionalInput.spotPrice)
      : 0;
  const exactSpot =
    Number.isFinite(institutionalInput.spotPrice) && institutionalInput.spotPrice > 1000
      ? institutionalInput.spotPrice
      : 0;

  const seriesPayload = useMemo(() => {
    const valid = [...(candles || [])]
      .filter((c) => c?.time && Number.isFinite(c.close) && c.close > 0)
      .sort((a, b) => a.time.localeCompare(b.time));
    const recent = valid.slice(-90);
    const dedupActual = new Map<string, number>();
    for (const c of recent) {
      dedupActual.set(c.time.slice(0, 10), Math.round(c.close));
    }
    const todayIso = new Date().toISOString().slice(0, 10);
    const lastCandleDate = recent.length > 0 ? recent[recent.length - 1].time.slice(0, 10) : todayIso;
    if (liveSpot > 0) {
      const targetIso = todayIso >= lastCandleDate ? todayIso : lastCandleDate;
      dedupActual.set(targetIso, liveSpot);
    }
    const actualData = Array.from(dedupActual.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([time, value]) => ({ time, value }));

    const anchorIso =
      actualData.length > 0
        ? actualData[actualData.length - 1].time
        : todayIso;

    const stableInput: InstitutionalMarketInput = {
      ...institutionalInput,
      spotPrice:
        exactSpot > 0
          ? exactSpot
          : actualData.length > 0
            ? actualData[actualData.length - 1].value
            : 65000,
    };

    const rawFanPts = generateOrnsteinUhlenbeckConeSeries(
      stableInput,
      anchorIso,
      [0, 7, 15, 30, 45, 60, 75, 90]
    );
    const fanPts = rawFanPts.map((fp, idx) =>
      idx === rawFanPts.length - 1 && fp.dayOffset === 90
        ? {
            ...fp,
            p10: cone.p10,
            p25: cone.p25,
            p50: cone.p50,
            p75: cone.p75,
            p90: cone.p90,
          }
        : fp
    );

    const lookup: Record<string, FanHoverReadout> = {};
    for (const pt of actualData) {
      lookup[pt.time] = { date: pt.time, actual: pt.value };
    }
    for (const fp of fanPts) {
      lookup[fp.time] = {
        ...(lookup[fp.time] || { date: fp.time }),
        p10: fp.p10,
        p25: fp.p25,
        p50: fp.p50,
        p75: fp.p75,
        p90: fp.p90,
      };
    }

    return { actualData, fanPts, lookup };
  }, [
    candles,
    liveSpot,
    cone.p10,
    cone.p25,
    cone.p50,
    cone.p75,
    cone.p90,
    institutionalInput.realizedPrice,
    institutionalInput.powerLawFairValue,
    institutionalInput.trueMarketMeanPrice,
    institutionalInput.headwindIndex,
    institutionalInput.bmaProbUpPct,
    institutionalInput.impliedVolDvol,
    institutionalInput.annualizedVol,
  ]);

  lookupRef.current = seriesPayload.lookup;

  // Effect 1: Lifecycle (once per theme)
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
      height: 270,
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
        rightOffset: 3,
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      localization: {
        locale: 'en-US',
        priceFormatter: (p: number) => `$${Math.round(p).toLocaleString('en-US')}`,
      },
      crosshair: {
        vertLine: {
          color: 'rgba(37, 99, 235, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
        horzLine: {
          color: 'rgba(37, 99, 235, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: isDark ? '#1E293B' : '#111827',
        },
      },
    });

    chartRef.current = chart;

    const usdPriceFormat = {
      type: 'custom' as const,
      minMove: 1,
      formatter: (p: number) => `$${Math.round(p).toLocaleString('en-US')}`,
    };

    seriesRefs.current.actual = chart.addLineSeries({
      color: isDark ? '#f8fafc' : '#0f172a',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });
    seriesRefs.current.p90 = chart.addLineSeries({
      color: '#10b981',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });
    seriesRefs.current.p75 = chart.addLineSeries({
      color: 'rgba(16, 185, 129, 0.45)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });
    seriesRefs.current.p50 = chart.addLineSeries({
      color: '#2563EB',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });
    seriesRefs.current.p25 = chart.addLineSeries({
      color: 'rgba(245, 158, 11, 0.5)',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });
    seriesRefs.current.p10 = chart.addLineSeries({
      color: '#f43f5e',
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: false,
      priceFormat: usdPriceFormat,
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setHover(null);
        return;
      }
      const d = String(param.time);
      setHover(lookupRef.current[d] ?? { date: d });
    });

    const ro = new ResizeObserver((entries) => {
      if (!entries || entries.length === 0 || !chartRef.current) return;
      const w = Math.floor(entries[0].contentRect.width);
      if (w > 0 && w !== lastWidthRef.current) {
        lastWidthRef.current = w;
        chartRef.current.applyOptions({ width: w, height: 270 });
        chartRef.current.timeScale().fitContent();
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      seriesRefs.current = {
        actual: null,
        p90: null,
        p75: null,
        p50: null,
        p25: null,
        p10: null,
      };
      if (chartRef.current) {
        chartRef.current.remove();
        chartRef.current = null;
      }
    };
  }, [isDark]);

  // Effect 2: Data updates without rebuilding chart
  useEffect(() => {
    const chart = chartRef.current;
    const { actual, p90, p75, p50, p25, p10 } = seriesRefs.current;
    if (!chart || !actual || !p90 || !p75 || !p50 || !p25 || !p10) return;

    actual.setData(seriesPayload.actualData);
    p90.setData(seriesPayload.fanPts.map((pt) => ({ time: pt.time, value: pt.p90 })));
    p75.setData(seriesPayload.fanPts.map((pt) => ({ time: pt.time, value: pt.p75 })));
    p50.setData(seriesPayload.fanPts.map((pt) => ({ time: pt.time, value: pt.p50 })));
    p25.setData(seriesPayload.fanPts.map((pt) => ({ time: pt.time, value: pt.p25 })));
    p10.setData(seriesPayload.fanPts.map((pt) => ({ time: pt.time, value: pt.p10 })));
    chart.timeScale().fitContent();
  }, [seriesPayload, isDark]);

  const tailDisplay =
    hover ??
    (seriesPayload.fanPts.length > 0
      ? {
          date: seriesPayload.fanPts[seriesPayload.fanPts.length - 1].time,
          p10: cone.p10,
          p50: cone.p50,
          p90: cone.p90,
        }
      : null);

  return (
    <div
      data-testid="quant-ou-fan-chart"
      className="mt-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 sm:p-4 space-y-2.5 w-full overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-sans font-bold text-xs text-[var(--text-primary)]">
            {isVi ? 'Biểu Đồ Nón Xác Suất OU 90 Ngày (Fan Chart)' : '90-Day Ornstein-Uhlenbeck Fan Chart'}
          </span>
          {cone.p90DampeningApplied && cone.p90DampeningFactor != null && (
            <span
              data-testid="ou-dampened-badge"
              className="px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/25 text-[10px] font-bold whitespace-nowrap"
            >
              {isVi
                ? `Regime-Dampened P90 (×${cone.p90DampeningFactor.toFixed(2)})`
                : `Regime-Dampened P90 (×${cone.p90DampeningFactor.toFixed(2)})`}
            </span>
          )}
        </div>

        {tailDisplay && (
          <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
            <span className="text-[var(--text-muted)]">{tailDisplay.date}</span>
            {tailDisplay.actual != null && (
              <span className="font-bold text-[var(--text-primary)]">
                Spot ${tailDisplay.actual.toLocaleString('en-US')}
              </span>
            )}
            {tailDisplay.p10 != null && (
              <span className="text-rose-600 dark:text-rose-400">
                P10 ${tailDisplay.p10.toLocaleString('en-US')}
              </span>
            )}
            {tailDisplay.p50 != null && (
              <span className="text-[#2563EB] dark:text-blue-400 font-bold">
                P50 ${tailDisplay.p50.toLocaleString('en-US')}
              </span>
            )}
            {tailDisplay.p90 != null && (
              <span className="text-emerald-700 dark:text-emerald-300">
                P90 ${tailDisplay.p90.toLocaleString('en-US')}
              </span>
            )}
          </div>
        )}
      </div>

      <div
        ref={containerRef}
        className="w-full h-[270px] overflow-hidden relative"
        aria-label={isVi ? 'Biểu đồ Fan Chart OU 90D' : '90D OU Probability Fan Chart'}
      />

      <p className="text-[10.5px] text-[var(--text-muted)] leading-relaxed">
        {isVi
          ? 'Lưu ý ngoại sinh: Nón OU chỉ đọc dữ liệu giá, on-chain & phái sinh lịch sử (tự động co biên trên P90 khi gió ngược/BMA yếu) — không định giá các cú sốc cấu trúc ngoại sinh như rủi ro lượng tử hay chính sách đột xuất.'
          : 'Exogenous risk note: The OU cone models quantitative price/on-chain/options history (dampening P90 upside under active macro/BMA headwinds) and cannot price structural off-chain shocks.'}
      </p>
    </div>
  );
};

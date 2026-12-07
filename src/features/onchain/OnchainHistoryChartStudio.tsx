import React, { useEffect, useMemo, useState } from 'react';
import { Activity } from 'lucide-react';
import type { HybridOnchainResponse } from '../../infrastructure/api/institutionalQuantClient';
import {
  HALVING_EPOCHS,
  HISTORICAL_DAILY_CANDLES,
} from '../../data/historicalMultiCycleCandles';
import { SectionCard, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';
import type { ActiveChartContext } from '../../lib/ssotSnapshot';

type OnchainChartMetric = 'mvrv_zscore' | 'nupl' | 'puell' | 'sopr' | 'cost_basis';
type OnchainWindow = '90D' | '180D' | '1Y' | 'cycle4' | 'modern' | 'bear_floor';

export function spreadVerticalChartLabels<T extends { rawY: number }>(
  items: T[],
  minGapY = 18,
  minBoundY = 26,
  maxBoundY = 228
): Array<T & { labelY: number }> {
  const sorted = [...items].sort((a, b) => a.rawY - b.rawY).map((item) => ({
    ...item,
    labelY: Math.max(minBoundY, Math.min(maxBoundY, item.rawY)),
  }));
  for (let i = 1; i < sorted.length; i++) {
    sorted[i].labelY = Math.min(maxBoundY, Math.max(sorted[i].labelY, sorted[i - 1].labelY + minGapY));
  }
  for (let i = sorted.length - 2; i >= 0; i--) {
    sorted[i].labelY = Math.max(minBoundY, Math.min(sorted[i].labelY, sorted[i + 1].labelY - minGapY));
  }
  return sorted;
}

const VALID_METRICS: readonly OnchainChartMetric[] = [
  'mvrv_zscore',
  'nupl',
  'puell',
  'sopr',
  'cost_basis',
];
const VALID_WINDOWS: readonly OnchainWindow[] = [
  '90D',
  '180D',
  '1Y',
  'cycle4',
  'modern',
  'bear_floor',
];

const CYCLE_START_ISO: Record<'cycle4' | 'modern' | 'bear_floor', string> = {
  cycle4: '2024-04-20',
  modern: '2020-05-11',
  bear_floor: '2022-06-01',
};

function readInitialOnchainUrlParams(): {
  metric: OnchainChartMetric;
  windowRange: OnchainWindow;
} {
  try {
    if (typeof window === 'undefined') {
      return { metric: 'mvrv_zscore', windowRange: '1Y' };
    }
    const params = new URLSearchParams(window.location.search);
    const m = params.get('metric') as OnchainChartMetric | null;
    const r = params.get('range') as OnchainWindow | null;
    return {
      metric: m && VALID_METRICS.includes(m) ? m : 'mvrv_zscore',
      windowRange: r && VALID_WINDOWS.includes(r) ? r : '1Y',
    };
  } catch {
    return { metric: 'mvrv_zscore', windowRange: '1Y' };
  }
}

interface OnchainHistoryChartStudioProps {
  isVi: boolean;
  isPro?: boolean;
  history: HybridOnchainResponse['history'];
  livePrice: number;
  floorSma200w: number;
  trueMarketMean: number;
  sthCostBasis: number;
  realizedPrice: number;
  onAskAi?: (chartContext: ActiveChartContext) => void;
}

interface MetricConfig {
  id: OnchainChartMetric;
  labelVi: string;
  labelEn: string;
  bottomThreshold: number;
  topThreshold: number;
  bottomLabelVi: string;
  bottomLabelEn: string;
  topLabelVi: string;
  topLabelEn: string;
  color: string;
  formatVal: (v: number) => string;
}

const METRIC_CONFIGS: MetricConfig[] = [
  {
    id: 'mvrv_zscore',
    labelVi: 'MVRV Z-Score (365D)',
    labelEn: 'MVRV Z-Score (365D)',
    bottomThreshold: 0.5,
    topThreshold: 2.5,
    bottomLabelVi: 'Vùng Tích Lũy (<0.5σ)',
    bottomLabelEn: 'Accumulation (<0.5σ)',
    topLabelVi: 'Quá Nhiệt (>2.5σ)',
    topLabelEn: 'Overheated (>2.5σ)',
    color: '#2563EB',
    formatVal: (v) => `${v.toFixed(2)}σ`,
  },
  {
    id: 'nupl',
    labelVi: 'NUPL (%)',
    labelEn: 'NUPL (%)',
    bottomThreshold: 0,
    topThreshold: 50,
    bottomLabelVi: 'Đầu Hàng (<0%)',
    bottomLabelEn: 'Capitulation (<0%)',
    topLabelVi: 'Hưng Phấn (>50%)',
    topLabelEn: 'Euphoria (>50%)',
    color: '#7C3AED',
    formatVal: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`,
  },
  {
    id: 'puell',
    labelVi: 'Puell Multiple',
    labelEn: 'Puell Multiple',
    bottomThreshold: 0.65,
    topThreshold: 2.2,
    bottomLabelVi: 'Thợ Đào Đầu Hàng (<0.65×)',
    bottomLabelEn: 'Miner Stress (<0.65×)',
    topLabelVi: 'Đỉnh Doanh Thu (>2.2×)',
    topLabelEn: 'Overheated (>2.2×)',
    color: '#D97706',
    formatVal: (v) => `${v.toFixed(2)}×`,
  },
  {
    id: 'sopr',
    labelVi: 'SOPR',
    labelEn: 'SOPR',
    bottomThreshold: 1.0,
    topThreshold: 1.04,
    bottomLabelVi: 'Hòa Vốn / Cắt Lỗ (1.00)',
    bottomLabelEn: 'Break-Even (1.00)',
    topLabelVi: 'Chốt Lời Mạnh (>1.04)',
    topLabelEn: 'Heavy Profit-Taking (>1.04)',
    color: '#0D9488',
    formatVal: (v) => v.toFixed(4),
  },
  {
    id: 'cost_basis',
    labelVi: '3 Lớp Giá Vốn vs Spot',
    labelEn: '3-Layer Cost Basis',
    bottomThreshold: 0,
    topThreshold: 0,
    bottomLabelVi: 'Realized Price',
    bottomLabelEn: 'Realized Price',
    topLabelVi: 'True Market Mean',
    topLabelEn: 'True Market Mean',
    color: '#2563EB',
    formatVal: (v) => `$${Math.round(v).toLocaleString('en-US')}`,
  },
];

export const OnchainHistoryChartStudio: React.FC<OnchainHistoryChartStudioProps> = ({
  isVi,
  isPro = true,
  history,
  livePrice,
  floorSma200w,
  trueMarketMean,
  sthCostBasis,
  realizedPrice,
  onAskAi,
}) => {
  const initialUrlState = useMemo(() => readInitialOnchainUrlParams(), []);
  const [metric, setMetric] = useState<OnchainChartMetric>(initialUrlState.metric);
  const [windowRange, setWindowRange] = useState<OnchainWindow>(initialUrlState.windowRange);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      const url = new URL(window.location.href);
      url.searchParams.set('metric', metric);
      url.searchParams.set('range', windowRange);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // Ignore in restricted test contexts
    }
  }, [metric, windowRange]);

  const cfg = METRIC_CONFIGS.find((c) => c.id === metric) || METRIC_CONFIGS[0];

  const series = useMemo(() => {
    const safeHistory = Array.isArray(history) ? history : [];
    const byDate = new Map<
      string,
      {
        date: string;
        mvrv_zscore: number;
        nupl: number;
        puell_multiple?: number | null;
        sopr?: number | null;
        price_usd?: number | null;
        realized_price_usd?: number | null;
      }
    >();

    // Stitch multi-cycle historical baseline whenever Cycle Zoom presets are active
    if (windowRange === 'cycle4' || windowRange === 'modern' || windowRange === 'bear_floor') {
      const startIso = CYCLE_START_ISO[windowRange];
      const allCandles = HISTORICAL_DAILY_CANDLES;
      const firstRealRow = safeHistory.find(
        (h) =>
          h.date >= startIso &&
          h.realized_price_usd != null &&
          Number.isFinite(h.realized_price_usd) &&
          h.realized_price_usd > 1000
      );
      let rolling365Sum = 0;
      let rollingLogSum = 0;
      let rollingLogSqSum = 0;
      const win365: number[] = [];
      const win365Logs: number[] = [];
      let cumulativeEmaBasis = allCandles.length > 0 ? allCandles[0].close * 0.65 : 1000;
      const tempCandles: Array<{
        time: string;
        close: number;
        mvrvZProxy: number;
        nuplProxy: number;
        puellProxy: number;
        soprProxy: number;
        emaBasis: number;
      }> = [];

      for (let i = 0; i < allCandles.length; i++) {
        const c = allCandles[i];
        const close = c.close;
        const logC = Math.log(Math.max(1, close));
        win365.push(close);
        win365Logs.push(logC);
        rolling365Sum += close;
        rollingLogSum += logC;
        rollingLogSqSum += logC * logC;
        if (win365.length > 365) {
          rolling365Sum -= win365.shift()!;
          const oldLog = win365Logs.shift()!;
          rollingLogSum -= oldLog;
          rollingLogSqSum -= oldLog * oldLog;
        }
        cumulativeEmaBasis = cumulativeEmaBasis * 0.9985 + close * 0.0015;
        if (c.time < startIso) continue;

        const n = win365.length;
        const ma365 = rolling365Sum / n;
        const meanLog = rollingLogSum / n;
        const varianceLog = Math.max(0, rollingLogSqSum / n - meanLog * meanLog);
        const stdLog = Math.max(0.12, Math.sqrt(varianceLog));
        const mvrvZProxy = Number(((Math.log(Math.max(1, close)) - meanLog) / stdLog).toFixed(2));
        const mvrvRatio = close / Math.max(1, cumulativeEmaBasis);
        const nuplProxy = Math.max(-0.45, Math.min(0.85, (mvrvRatio - 1) / Math.max(0.5, mvrvRatio)));
        const puellProxy = Number((0.45 + Math.max(0, close / Math.max(1, ma365)) * 0.72).toFixed(2));
        const prevClose = i > 0 ? allCandles[i - 1].close : close;
        const soprProxy = Number(
          (0.97 + Math.min(0.08, Math.max(-0.04, (close - prevClose) / Math.max(1, prevClose))) + 0.03).toFixed(4)
        );

        tempCandles.push({
          time: c.time,
          close,
          mvrvZProxy,
          nuplProxy,
          puellProxy,
          soprProxy,
          emaBasis: cumulativeEmaBasis,
        });
      }

      // Smoothly anchor historical EMA proxy to first real CoinMetrics Realized Price to eliminate stitch cliff
      let basisScale = 1;
      if (firstRealRow && firstRealRow.realized_price_usd) {
        const stitchIdx = tempCandles.findIndex((t) => t.time >= firstRealRow.date);
        const stitchEma = stitchIdx >= 0 ? tempCandles[stitchIdx].emaBasis : tempCandles[tempCandles.length - 1]?.emaBasis;
        if (stitchEma && stitchEma > 1000) {
          basisScale = firstRealRow.realized_price_usd / stitchEma;
        }
      }

      for (const tc of tempCandles) {
        byDate.set(tc.time, {
          date: tc.time,
          mvrv_zscore: tc.mvrvZProxy,
          nupl: tc.nuplProxy,
          puell_multiple: tc.puellProxy,
          sopr: tc.soprProxy,
          price_usd: Math.round(tc.close),
          realized_price_usd: Math.round(tc.emaBasis * basisScale),
        });
      }
      for (const h of safeHistory) {
        if (h.date >= startIso) {
          const validRp =
            h.realized_price_usd != null && Number.isFinite(h.realized_price_usd) && h.realized_price_usd > 1000
              ? h.realized_price_usd
              : null;
          byDate.set(h.date, { ...h, realized_price_usd: validRp });
        }
      }
      const stitched = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
      // Downsample cleanly when plotting >400 points so SVG stays crisp and fast
      const step = stitched.length > 420 ? Math.ceil(stitched.length / 400) : 1;
      const sampled = stitched.filter((_, idx) => idx % step === 0 || idx === stitched.length - 1);
      return sampled
        .map((row) => {
          let val: number | null = null;
          if (metric === 'mvrv_zscore') val = row.mvrv_zscore;
          else if (metric === 'nupl') val = Number((row.nupl * 100).toFixed(2));
          else if (metric === 'puell') val = row.puell_multiple ?? null;
          else if (metric === 'sopr') val = row.sopr ?? null;
          else if (metric === 'cost_basis') val = row.price_usd ?? null;
          return {
            date: row.date,
            val,
            priceUsd: row.price_usd ?? null,
            realizedPriceUsd: row.realized_price_usd ?? null,
          };
        })
        .filter((p) => p.val !== null && Number.isFinite(p.val)) as Array<{
        date: string;
        val: number;
        priceUsd: number | null;
        realizedPriceUsd: number | null;
      }>;
    }

    if (safeHistory.length === 0) return [];
    const maxPts = windowRange === '90D' ? 90 : windowRange === '180D' ? 180 : 365;
    const sliced = safeHistory.slice(-maxPts);
    return sliced
      .map((row) => {
        let val: number | null = null;
        if (metric === 'mvrv_zscore') val = row.mvrv_zscore;
        else if (metric === 'nupl') val = Number((row.nupl * 100).toFixed(2));
        else if (metric === 'puell') val = row.puell_multiple ?? null;
        else if (metric === 'sopr') val = row.sopr ?? null;
        else if (metric === 'cost_basis') val = row.price_usd ?? null;

        return {
          date: row.date,
          val,
          priceUsd: row.price_usd != null && Number.isFinite(row.price_usd) && row.price_usd > 1000 ? row.price_usd : null,
          realizedPriceUsd:
            row.realized_price_usd != null &&
            Number.isFinite(row.realized_price_usd) &&
            row.realized_price_usd > 1000
              ? row.realized_price_usd
              : null,
        };
      })
      .filter((p) => p.val !== null && Number.isFinite(p.val)) as Array<{
      date: string;
      val: number;
      priceUsd: number | null;
      realizedPriceUsd: number | null;
    }>;
  }, [history, metric, windowRange]);

  const W = 900;
  const H = 260;
  const PAD_L = 56;
  const PAD_R = 64;
  const PAD_T = 18;
  const PAD_B = 28;
  const chartW = W - PAD_L - PAD_R;
  const chartH = H - PAD_T - PAD_B;

  const geometry = useMemo(() => {
    if (series.length < 2) return null;

    const vals = series.map((s) => s.val);
    let yMin = Math.min(...vals);
    let yMax = Math.max(...vals);

    if (metric === 'cost_basis') {
      const extra = [
        ...series
          .map((s) => s.realizedPriceUsd)
          .filter((v): v is number => v != null && Number.isFinite(v) && v > 1000),
        floorSma200w,
        trueMarketMean,
        sthCostBasis,
        realizedPrice,
        livePrice,
      ].filter((v) => Number.isFinite(v) && v > 1000);
      yMin = Math.min(yMin, ...extra) * 0.94;
      yMax = Math.max(yMax, ...extra) * 1.05;
    } else if (metric === 'sopr') {
      yMin = Math.min(yMin, 0.968);
      yMax = Math.max(yMax, 1.035);
    } else if (metric === 'nupl') {
      yMin = Math.min(yMin, -5);
      yMax = Math.max(yMax, 60);
    } else if (metric === 'mvrv_zscore') {
      yMin = Math.min(yMin, 0);
      yMax = Math.max(yMax, 3.0);
    } else if (metric === 'puell') {
      yMin = Math.min(yMin, 0.45);
      yMax = Math.max(yMax, 2.35);
    }

    const yRange = Math.max(1e-6, yMax - yMin);
    const toX = (i: number) => PAD_L + (i / Math.max(1, series.length - 1)) * chartW;
    const toY = (v: number) => PAD_T + chartH - ((v - yMin) / yRange) * chartH;

    const primaryPath = series
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)},${toY(pt.val).toFixed(1)}`)
      .join(' ');

    const areaPath = `${primaryPath} L ${toX(series.length - 1).toFixed(1)},${(PAD_T + chartH).toFixed(
      1
    )} L ${PAD_L.toFixed(1)},${(PAD_T + chartH).toFixed(1)} Z`;

    // Secondary overlay: BTC Spot Price (for oscillators) OR Realized Price curve (for cost_basis)
    let secondaryPath: string | null = null;
    let rightYTicks: Array<{ v: number; y: number }> = [];
    let toPxY: ((v: number) => number) | null = null;
    let pxSpanUsd = 0;

    if (metric === 'cost_basis') {
      const rpPts = series
        .map((pt, i) =>
          pt.realizedPriceUsd != null && Number.isFinite(pt.realizedPriceUsd) && pt.realizedPriceUsd > 1000
            ? { i, v: pt.realizedPriceUsd }
            : null
        )
        .filter((x): x is { i: number; v: number } => x !== null);
      if (rpPts.length >= 2) {
        secondaryPath = rpPts
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.i).toFixed(1)},${toY(p.v).toFixed(1)}`)
          .join(' ');
      }
    } else {
      const pxPts = series
        .map((pt, i) => (pt.priceUsd ? { i, v: pt.priceUsd } : null))
        .filter((x): x is { i: number; v: number } => x !== null);
      if (pxPts.length >= 2) {
        const pxMin = Math.min(...pxPts.map((p) => p.v)) * 0.96;
        const pxMax = Math.max(...pxPts.map((p) => p.v)) * 1.04;
        const pxRange = Math.max(1, pxMax - pxMin);
        pxSpanUsd = pxRange;
        toPxY = (v: number) => PAD_T + chartH - ((v - pxMin) / pxRange) * chartH;
        secondaryPath = pxPts
          .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(p.i).toFixed(1)},${toPxY!(p.v).toFixed(1)}`)
          .join(' ');
        rightYTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
          const v = pxMin + frac * pxRange;
          return { v, y: toPxY!(v) };
        });
      }
    }

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
      const v = yMin + frac * yRange;
      return { v, y: toY(v) };
    });

    const xLabelIdxs = [0, Math.floor(series.length / 3), Math.floor((series.length * 2) / 3), series.length - 1];

    // Map Halving Dates inside active series window
    const minDate = series[0].date;
    const maxDate = series[series.length - 1].date;
    const halvingMarkers = HALVING_EPOCHS.filter(
      (h) => h.date >= minDate && h.date <= maxDate
    )
      .map((h) => {
        const idx = series.findIndex((pt) => pt.date >= h.date);
        if (idx < 0) return null;
        return {
          date: h.date,
          label: `H${h.blockReward === 6.25 ? '3' : h.blockReward === 3.125 ? '4' : ''} (${h.date.slice(0, 7)})`,
          x: toX(idx),
        };
      })
      .filter((x): x is { date: string; label: string; x: number } => x !== null);

    return {
      yMin,
      yMax,
      toX,
      toY,
      toPxY,
      pxSpanUsd,
      primaryPath,
      areaPath,
      secondaryPath,
      yTicks,
      rightYTicks,
      xLabelIdxs,
      halvingMarkers,
    };
  }, [series, metric, floorSma200w, trueMarketMean, sthCostBasis, realizedPrice, livePrice, chartW, chartH]);

  const activePoint =
    hoverIdx !== null && series[hoverIdx]
      ? series[hoverIdx]
      : series.length > 0
      ? series[series.length - 1]
      : null;

  const activeIdx = hoverIdx !== null && series[hoverIdx] ? hoverIdx : series.length - 1;

  const handlePointerMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (series.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
    const clamped = Math.max(PAD_L, Math.min(PAD_L + chartW, relX));
    const frac = (clamped - PAD_L) / chartW;
    setHoverIdx(Math.round(frac * (series.length - 1)));
  };

  const handleAskChartAi = () => {
    if (!onAskAi) return;
    const metricVal = activePoint ? cfg.formatVal(activePoint.val) : '--';
    const timeframeLabel =
      windowRange === 'cycle4'
        ? 'Cycle 4'
        : windowRange === 'modern'
          ? 'Modern Era'
          : windowRange === 'bear_floor'
            ? 'Bear Floor'
            : windowRange;
    const statusLabel =
      activePoint && cfg.id !== 'cost_basis'
        ? activePoint.val <= cfg.bottomThreshold
          ? isVi
            ? cfg.bottomLabelVi
            : cfg.bottomLabelEn
          : activePoint.val >= cfg.topThreshold
            ? isVi
              ? cfg.topLabelVi
              : cfg.topLabelEn
            : isVi
              ? 'Trung tính'
              : 'Neutral'
        : undefined;
    onAskAi({
      route: '/onchain',
      chartTitle: isVi
        ? 'Biểu Đồ Lịch Sử On-Chain (365D CoinMetrics)'
        : 'Interactive On-Chain Chart Studio (365D CoinMetrics)',
      metricName: isVi ? cfg.labelVi : cfg.labelEn,
      metricValue: metricVal,
      timeframe: timeframeLabel,
      ...(statusLabel ? { statusLabel } : {}),
    });
  };

  return (
    <SectionCard
      title={
        isVi
          ? 'Biểu Đồ Lịch Sử On-Chain Tương Tác (365 Ngày CoinMetrics)'
          : 'Interactive On-Chain Historical Chart Studio (365D CoinMetrics)'
      }
      subtitle={
        isVi
          ? 'Theo dõi biến động lịch sử MVRV Z-Score, NUPL, Puell Multiple, SOPR và 3 lớp giá vốn so với giá Spot BTC (nét đứt).'
          : 'Track 1-year daily trajectories of MVRV Z-Score, NUPL, Puell Multiple, SOPR, and 3-layer cost basis vs BTC spot.'
      }
      action={
        <div className="inline-flex flex-wrap items-center gap-1 max-w-full rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
          {(
            [
              { id: '90D', label: '90D' },
              { id: '180D', label: '180D' },
              { id: '1Y', label: '1Y' },
              { id: 'cycle4', label: 'Cycle 4' },
              { id: 'modern', label: 'Modern Era' },
              { id: 'bear_floor', label: 'Bear Floor' },
            ] as const
          ).map((w) => (
            <button
              key={w.id}
              type="button"
              data-testid={`onchain-zoom-${w.id.toLowerCase()}`}
              aria-pressed={windowRange === w.id}
              onClick={() => {
                setWindowRange(w.id);
                setHoverIdx(null);
              }}
              className={`px-2 py-1 rounded-md font-mono font-bold cursor-pointer whitespace-nowrap ${
                windowRange === w.id
                  ? 'bg-[#2563EB] text-white'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      }
      onAskAi={onAskAi ? handleAskChartAi : undefined}
      askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
    >
      {/* Metric Selector Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="On-chain chart metrics">
          {METRIC_CONFIGS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={metric === m.id}
              onClick={() => {
                setMetric(m.id);
                setHoverIdx(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                metric === m.id
                  ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-xs'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isVi ? m.labelVi : m.labelEn}
            </button>
          ))}
        </div>

        {activePoint && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <TrafficLightBadge tone="info" showDot={false}>
              <Activity className="w-3 h-3" /> {activePoint.date}
            </TrafficLightBadge>
            <span className="font-extrabold text-[var(--text-primary)] tabular-nums">
              {cfg.formatVal(activePoint.val)}
            </span>
            {activePoint.priceUsd != null && metric !== 'cost_basis' && (
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                BTC ${activePoint.priceUsd.toLocaleString('en-US')}
              </span>
            )}
            {metric === 'cost_basis' && activePoint.realizedPriceUsd != null && (
              <span className="text-[11px] text-[#16865C] tabular-nums">
                RP ${activePoint.realizedPriceUsd.toLocaleString('en-US')}
              </span>
            )}
          </div>
        )}
      </div>

      {!isPro && metric === 'cost_basis' && (
        <div
          data-testid="onchain-cost-basis-plain-legend"
          className="mb-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]"
        >
          {isVi
            ? 'Tím = True Market Mean · Cam = Giá vốn ngắn hạn STH · Xanh lá = Trung bình 200 tuần'
            : 'Purple = True Market Mean · Orange = Short-Term Holder STH · Teal = 200-Week MA'}
        </div>
      )}

      {!geometry ? (
        <div className="h-[240px] flex items-center justify-center rounded-xl border border-dashed border-[var(--border-card)] text-xs text-[var(--text-muted)]">
          {isVi ? 'Đang nạp chuỗi lịch sử 365 ngày từ CoinMetrics...' : 'Loading 365-day CoinMetrics history...'}
        </div>
      ) : (
        <div className="relative rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/40 p-2 sm:p-3">
          {/* Floating Cursor-Following Tooltip */}
          {hoverIdx !== null && activePoint && (
            <div
              data-testid="onchain-floating-tooltip"
              className="pointer-events-none absolute z-20 rounded-lg border border-slate-700/80 bg-slate-950/95 px-2.5 py-1.5 text-[11px] font-mono text-slate-100 shadow-lg backdrop-blur-sm whitespace-nowrap"
              style={{
                backgroundColor: 'rgba(15, 23, 42, 0.94)',
                left: `${Math.min(82, Math.max(8, (geometry.toX(activeIdx) / W) * 100))}%`,
                top: `${Math.min(68, Math.max(8, (geometry.toY(activePoint.val) / H) * 100))}%`,
                transform:
                  (geometry.toX(activeIdx) / W) * 100 > 62
                    ? 'translate(-108%, -105%)'
                    : 'translate(10%, -105%)',
              }}
            >
              <div className="text-[10px] text-slate-400">{activePoint.date}</div>
              <div className="font-bold text-white">
                {metric === 'cost_basis' ? (isVi ? 'Spot: ' : 'Spot: ') : ''}
                {cfg.formatVal(activePoint.val)}
              </div>
              {metric !== 'cost_basis' && activePoint.priceUsd != null && (
                <div className="text-slate-300">
                  BTC ${activePoint.priceUsd.toLocaleString('en-US')}
                </div>
              )}
              {metric === 'cost_basis' && activePoint.realizedPriceUsd != null && (
                <div className="text-emerald-400">
                  RP ${activePoint.realizedPriceUsd.toLocaleString('en-US')}
                </div>
              )}
            </div>
          )}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-auto max-h-[280px] select-none overflow-visible"
            onMouseMove={handlePointerMove}
            onMouseLeave={() => setHoverIdx(null)}
            role="img"
            aria-label={isVi ? `Biểu đồ lịch sử ${cfg.labelVi}` : `${cfg.labelEn} historical chart`}
          >
            <defs>
              <linearGradient id={`ocGrad-${metric}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={cfg.color} stopOpacity="0.24" />
                <stop offset="100%" stopColor={cfg.color} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Zone Highlights for Oscillator Metrics */}
            {metric !== 'cost_basis' && (
              <>
                {cfg.bottomThreshold >= geometry.yMin && cfg.bottomThreshold <= geometry.yMax && (
                  <rect
                    x={PAD_L}
                    y={geometry.toY(cfg.bottomThreshold)}
                    width={chartW}
                    height={Math.max(0, PAD_T + chartH - geometry.toY(cfg.bottomThreshold))}
                    fill="#16865C"
                    fillOpacity="0.09"
                  />
                )}
                {cfg.topThreshold >= geometry.yMin && cfg.topThreshold <= geometry.yMax && (
                  <rect
                    x={PAD_L}
                    y={PAD_T}
                    width={chartW}
                    height={Math.max(0, geometry.toY(cfg.topThreshold) - PAD_T)}
                    fill="#DC5757"
                    fillOpacity="0.08"
                  />
                )}
              </>
            )}

            {/* Horizontal Grid + Left Y Axis */}
            {geometry.yTicks.map((t, i) => (
              <g key={i}>
                <line
                  x1={PAD_L}
                  y1={t.y}
                  x2={PAD_L + chartW}
                  y2={t.y}
                  stroke="var(--border-card)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 8}
                  y={t.y + 3.5}
                  textAnchor="end"
                  fontSize="10"
                  fontFamily="ui-monospace, monospace"
                  fill="var(--text-muted)"
                >
                  {metric === 'cost_basis'
                    ? `$${Math.round(t.v / 1000)}k`
                    : metric === 'sopr'
                    ? t.v.toFixed(3)
                    : metric === 'nupl'
                    ? `${Math.round(t.v)}%`
                    : t.v.toFixed(1)}
                </text>
              </g>
            ))}

            {/* Right Y Axis (BTC Spot USD Price Scale for Oscillator Dual Y-Axis) */}
            {geometry.rightYTicks.length > 0 && (
              <g data-testid="onchain-right-price-scale">
                <line
                  x1={PAD_L + chartW}
                  y1={PAD_T}
                  x2={PAD_L + chartW}
                  y2={PAD_T + chartH}
                  stroke="var(--border-card)"
                  strokeWidth="1"
                />
                <text
                  x={PAD_L + chartW + 8}
                  y={PAD_T - 5}
                  textAnchor="start"
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="ui-monospace, monospace"
                  fill="#64748B"
                >
                  BTC Spot
                </text>
                {geometry.rightYTicks.map((t, i) => (
                  <text
                    key={`ry-${i}`}
                    x={PAD_L + chartW + 8}
                    y={t.y + 3.5}
                    textAnchor="start"
                    fontSize="10"
                    fontFamily="ui-monospace, monospace"
                    fill="#64748B"
                  >
                    {geometry.pxSpanUsd < 15000
                      ? `$${(t.v / 1000).toFixed(1)}k`
                      : `$${Math.round(t.v / 1000)}k`}
                  </text>
                ))}
              </g>
            )}

            {/* Threshold Reference Dashed Lines (Drawn beneath primary path) */}
            {metric !== 'cost_basis' ? (
              <>
                {cfg.bottomThreshold >= geometry.yMin && cfg.bottomThreshold <= geometry.yMax && (
                  <line
                    x1={PAD_L}
                    y1={geometry.toY(cfg.bottomThreshold)}
                    x2={PAD_L + chartW}
                    y2={geometry.toY(cfg.bottomThreshold)}
                    stroke="#16865C"
                    strokeWidth="1.2"
                    strokeDasharray="5 4"
                  />
                )}
                {cfg.topThreshold >= geometry.yMin && cfg.topThreshold <= geometry.yMax && (
                  <line
                    x1={PAD_L}
                    y1={geometry.toY(cfg.topThreshold)}
                    x2={PAD_L + chartW}
                    y2={geometry.toY(cfg.topThreshold)}
                    stroke="#DC5757"
                    strokeWidth="1.2"
                    strokeDasharray="5 4"
                  />
                )}
              </>
            ) : (
              (() => {
                // Sort visible cost-basis lines top-to-bottom and spread label Y coordinates by >= 18 SVG px
                const rawLevels = [
                  { val: trueMarketMean, label: `TMM $${Math.round(trueMarketMean / 1000)}k`, color: '#7C3AED' },
                  { val: sthCostBasis, label: `STH $${Math.round(sthCostBasis / 1000)}k`, color: '#D97706' },
                  { val: floorSma200w, label: `200W $${Math.round(floorSma200w / 1000)}k`, color: '#0D9488' },
                ]
                  .filter((lvl) => Number.isFinite(lvl.val) && lvl.val >= geometry.yMin && lvl.val <= geometry.yMax)
                  .map((lvl) => ({ ...lvl, rawY: geometry.toY(lvl.val) }));

                const spreadLevels = spreadVerticalChartLabels(rawLevels, 18, PAD_T + 8, PAD_T + chartH - 4);

                return (
                  <>
                    {spreadLevels.map((lvl) => (
                      <g key={lvl.label}>
                        <line
                          x1={PAD_L}
                          y1={lvl.rawY}
                          x2={PAD_L + chartW}
                          y2={lvl.rawY}
                          stroke={lvl.color}
                          strokeWidth="1.2"
                          strokeDasharray="4 4"
                        />
                        {Math.abs(lvl.labelY - lvl.rawY) > 2 && (
                          <line
                            x1={PAD_L + chartW}
                            y1={lvl.rawY}
                            x2={PAD_L + chartW + 3}
                            y2={lvl.labelY}
                            stroke={lvl.color}
                            strokeWidth="1"
                            strokeOpacity="0.7"
                          />
                        )}
                        <text
                          x={PAD_L + chartW + 5}
                          y={lvl.labelY + 3}
                          fontSize="9.5"
                          fontFamily="ui-monospace, monospace"
                          fontWeight="700"
                          fill={lvl.color}
                        >
                          {lvl.label}
                        </text>
                      </g>
                    ))}
                  </>
                );
              })()
            )}

            {/* Area Fill & Secondary Reference Line */}
            <path d={geometry.areaPath} fill={`url(#ocGrad-${metric})`} />
            {geometry.secondaryPath && (
              <path
                d={geometry.secondaryPath}
                fill="none"
                stroke={metric === 'cost_basis' ? '#16865C' : '#94A3B8'}
                strokeWidth={metric === 'cost_basis' ? '2' : '1.3'}
                strokeDasharray={metric === 'cost_basis' ? undefined : '3 3'}
                strokeOpacity={metric === 'cost_basis' ? 0.95 : 0.7}
              />
            )}

            {/* Halving Dates Vertical Markers */}
            {geometry.halvingMarkers.map((hm) => (
              <g key={hm.date} data-testid="halving-marker">
                <line
                  x1={hm.x}
                  y1={PAD_T}
                  x2={hm.x}
                  y2={PAD_T + chartH}
                  stroke="#7C3AED"
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                  strokeOpacity="0.75"
                />
                <text
                  x={Math.min(PAD_L + chartW - 40, Math.max(PAD_L + 6, hm.x + 4))}
                  y={PAD_T + 10}
                  fontSize="9"
                  fontWeight="700"
                  fontFamily="ui-monospace, monospace"
                  fill="#7C3AED"
                >
                  {hm.label}
                </text>
              </g>
            ))}

            {/* Primary Metric Line */}
            <path
              d={geometry.primaryPath}
              fill="none"
              stroke={cfg.color}
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Threshold Badge Pills (Pinned cleanly to zone edges above plot strokes so curves never cross text) */}
            {metric !== 'cost_basis' && (
              <>
                {cfg.bottomThreshold >= geometry.yMin && cfg.bottomThreshold <= geometry.yMax && (() => {
                  const pillText = isVi ? cfg.bottomLabelVi : cfg.bottomLabelEn;
                  const pillW = Math.max(124, pillText.length * 5.9 + 18);
                  const pillY = PAD_T + chartH - 19;
                  return (
                    <g data-testid="onchain-bottom-threshold-pill">
                      <rect
                        x={PAD_L + 6}
                        y={pillY}
                        width={pillW}
                        height={16}
                        rx={4}
                        fill="rgba(2, 6, 23, 0.85)"
                      />
                      <text
                        x={PAD_L + 14}
                        y={pillY + 11}
                        fontSize="9.5"
                        fontWeight="700"
                        fill="#34D399"
                      >
                        {pillText}
                      </text>
                    </g>
                  );
                })()}
                {cfg.topThreshold >= geometry.yMin && cfg.topThreshold <= geometry.yMax && (() => {
                  const topY = geometry.toY(cfg.topThreshold);
                  const pillText = isVi ? cfg.topLabelVi : cfg.topLabelEn;
                  const pillW = Math.max(115, pillText.length * 5.9 + 18);
                  const pillY = Math.max(PAD_T + 3, topY - 19);
                  return (
                    <g data-testid="onchain-top-threshold-pill">
                      <rect
                        x={PAD_L + 6}
                        y={pillY}
                        width={pillW}
                        height={16}
                        rx={4}
                        fill="rgba(2, 6, 23, 0.85)"
                      />
                      <text
                        x={PAD_L + 14}
                        y={pillY + 11}
                        fontSize="9.5"
                        fontWeight="700"
                        fill="#FCA5A5"
                      >
                        {pillText}
                      </text>
                    </g>
                  );
                })()}
              </>
            )}

            {/* Hover Crosshair & Active Dot */}
            {activePoint && (
              <g>
                <line
                  x1={geometry.toX(activeIdx)}
                  y1={PAD_T}
                  x2={geometry.toX(activeIdx)}
                  y2={PAD_T + chartH}
                  stroke={cfg.color}
                  strokeOpacity="0.45"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                {activePoint.priceUsd != null && geometry.toPxY && (
                  <circle
                    cx={geometry.toX(activeIdx)}
                    cy={geometry.toPxY(activePoint.priceUsd)}
                    r="3.2"
                    fill="#FFFFFF"
                    stroke="#64748B"
                    strokeWidth="1.6"
                  />
                )}
                <circle
                  cx={geometry.toX(activeIdx)}
                  cy={geometry.toY(activePoint.val)}
                  r="4.5"
                  fill={cfg.color}
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              </g>
            )}

            {/* X-Axis Dates */}
            {geometry.xLabelIdxs.map((idx, i) => {
              const pt = series[idx];
              if (!pt) return null;
              return (
                <text
                  key={`${idx}-${i}`}
                  x={geometry.toX(idx)}
                  y={H - 6}
                  textAnchor={i === 0 ? 'start' : i === geometry.xLabelIdxs.length - 1 ? 'end' : 'middle'}
                  fontSize="10"
                  fontFamily="ui-monospace, monospace"
                  fill="var(--text-muted)"
                >
                  {pt.date}
                </text>
              );
            })}
          </svg>

          {/* Compact Legend Footer */}
          <div className="mt-2 pt-2 border-t border-[var(--border-card)] flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 inline-block rounded" style={{ backgroundColor: cfg.color }} />
                {metric === 'cost_basis'
                  ? isVi
                    ? 'Giá Spot BTC'
                    : 'BTC Spot Price'
                  : isVi
                  ? cfg.labelVi
                  : cfg.labelEn}
              </span>
              {metric === 'cost_basis' ? (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 inline-block rounded bg-[#16865C]" />
                  Realized Price (CoinMetrics)
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-0.5 inline-block border-t border-dashed border-[#94A3B8]" />
                  {isVi ? 'Giá Spot BTC (Nét đứt)' : 'BTC Spot Overlay (Dashed)'}
                </span>
              )}
              {metric === 'mvrv_zscore' && (
                <span className="px-2 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[10px]">
                  {isVi ? 'Rolling 365D σ (khác thang All-Time σ của Bitbo)' : '365D Rolling σ (vs Bitbo All-Time σ)'}
                </span>
              )}
            </div>
            <span className="font-mono">
              {series.length} {isVi ? 'phiên ngày · Di chuột để soi chi tiết' : 'daily points · Hover to inspect'}
            </span>
          </div>
        </div>
      )}
    </SectionCard>
  );
};

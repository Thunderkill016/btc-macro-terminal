import React, { useMemo, useState } from 'react';
import type { CandlestickData } from '../../types';

export interface MarketPulsePoint {
  date: string;
  close: number;
  pulseScore: number; // 0 (Strong Bearish) -> 100 (Strong Bullish)
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function pulseScoreToColor(score: number): string {
  if (score >= 62) return '#10b981'; // Emerald
  if (score >= 48) return '#38bdf8'; // Neutral-Positive Sky
  if (score >= 35) return '#f59e0b'; // Amber Caution
  return '#ef4444'; // Red Bearish
}

/**
 * Computes a purely causal 0..100 Market Pulse consensus score over trailing candles,
 * anchoring the final point cleanly to live BMA P(Up) when available.
 */
export function computeCausalMarketPulseSeries(
  candles: CandlestickData[],
  liveBmaProbUpPct?: number | null,
  lookbackDays = 180
): MarketPulsePoint[] {
  const valid = [...(candles || [])]
    .filter((c) => c?.time && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time.localeCompare(b.time));
  if (valid.length < 30) return [];

  const startIdx = Math.max(0, valid.length - lookbackDays);
  const out: MarketPulsePoint[] = [];

  for (let i = startIdx; i < valid.length; i++) {
    const close = valid[i].close;
    const sma50Slice = valid.slice(Math.max(0, i - 49), i + 1);
    const sma200Slice = valid.slice(Math.max(0, i - 199), i + 1);
    const sma50 = sma50Slice.reduce((s, c) => s + c.close, 0) / sma50Slice.length;
    const sma200 = sma200Slice.reduce((s, c) => s + c.close, 0) / sma200Slice.length;

    const rsiStart = Math.max(1, i - 13);
    let gains = 0;
    let losses = 0;
    for (let j = rsiStart; j <= i; j++) {
      const diff = valid[j].close - valid[j - 1].close;
      if (diff >= 0) gains += diff;
      else losses += Math.abs(diff);
    }
    const rsi14 = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);
    const prev21 = valid[Math.max(0, i - 21)].close;
    const mom21Pct = ((close - prev21) / Math.max(1, prev21)) * 100;

    // 4-subfactor normalized consensus (0..100)
    const trendSub = clamp(50 + ((close - sma200) / Math.max(1, sma200)) * 90, 0, 100);
    const crossSub = clamp(50 + ((sma50 - sma200) / Math.max(1, sma200)) * 110, 0, 100);
    const rsiSub = clamp(rsi14, 0, 100);
    const momSub = clamp(50 + mom21Pct * 1.4, 0, 100);

    let score = Number((0.3 * trendSub + 0.25 * crossSub + 0.25 * rsiSub + 0.2 * momSub).toFixed(1));
    if (i === valid.length - 1 && liveBmaProbUpPct != null && Number.isFinite(liveBmaProbUpPct)) {
      score = Number(clamp(liveBmaProbUpPct, 0, 100).toFixed(1));
    }

    out.push({
      date: valid[i].time.slice(0, 10),
      close: Math.round(close),
      pulseScore: score,
    });
  }
  return out;
}

interface MarketPulseChartProps {
  candles: CandlestickData[];
  bmaProbUpPct: number | null;
  isVi: boolean;
}

export const MarketPulseChart: React.FC<MarketPulseChartProps> = ({
  candles,
  bmaProbUpPct,
  isVi,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const points = useMemo(
    () => computeCausalMarketPulseSeries(candles, bmaProbUpPct, 180),
    [candles, bmaProbUpPct]
  );

  const W = 900;
  const H = 230;
  const PAD_L = 56;
  const PAD_R = 16;
  const PAD_T = 16;
  const PAD_B = 26;
  const chartW = W - PAD_L - PAD_R;
  const chartH = H - PAD_T - PAD_B;

  const geometry = useMemo(() => {
    if (points.length < 2) return null;
    const prices = points.map((p) => p.close);
    const minP = Math.min(...prices) * 0.96;
    const maxP = Math.max(...prices) * 1.04;
    const span = Math.max(1, maxP - minP);
    const toX = (i: number) => PAD_L + (i / (points.length - 1)) * chartW;
    const toY = (v: number) => PAD_T + chartH - ((v - minP) / span) * chartH;

    const baseLine = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)},${toY(p.close).toFixed(1)}`)
      .join(' ');
    const yTicks = [0, 0.33, 0.66, 1].map((f) => {
      const v = minP + f * span;
      return { v, y: toY(v) };
    });
    const xTicks = [0, Math.floor(points.length / 2), points.length - 1];
    return { toX, toY, baseLine, yTicks, xTicks };
  }, [points, chartW, chartH]);

  const activeIdx = hoverIdx !== null && points[hoverIdx] ? hoverIdx : points.length - 1;
  const activePt = points[activeIdx] ?? null;

  return (
    <div
      data-testid="quant-market-pulse-chart"
      className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 sm:p-4 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold text-[var(--text-primary)]">
            {isVi
              ? 'Market Pulse — Giá BTC Tô Màu Đồng Thuận 5 Mô Hình BMA'
              : 'Market Pulse — BTC Price Colored by 5-Model BMA Consensus'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
          <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-rose-500" />
            &lt;35% {isVi ? 'Yếu' : 'Weak'}
          </span>
          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-300 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            35–48%
          </span>
          <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-300 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-sky-400" />
            48–62%
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-300 whitespace-nowrap">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            ≥62% {isVi ? 'Đồng thuận tăng' : 'Bullish'}
          </span>
        </div>
      </div>

      {activePt && (
        <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] tabular-nums">
          <span className="text-[var(--text-muted)]">{activePt.date}</span>
          <span className="font-bold text-[var(--text-primary)]">
            Spot ${activePt.close.toLocaleString('en-US')}
          </span>
          <span className="font-bold" style={{ color: pulseScoreToColor(activePt.pulseScore) }}>
            Market Pulse P(Up): {activePt.pulseScore.toFixed(1)}%
          </span>
        </div>
      )}

      {geometry && (() => {
        const hoverPt = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
        const pctX = hoverPt && hoverIdx !== null ? (geometry.toX(hoverIdx) / W) * 100 : 50;
        const translateX = pctX > 72 ? '-92%' : pctX < 28 ? '-8%' : '-50%';
        const pulseLabel = hoverPt
          ? hoverPt.pulseScore >= 62
            ? isVi
              ? 'Đồng thuận tăng'
              : 'Bullish'
            : hoverPt.pulseScore >= 48
            ? isVi
              ? 'Tích cực nhẹ'
              : 'Constructive'
            : hoverPt.pulseScore >= 35
            ? isVi
              ? 'Thận trọng'
              : 'Caution'
            : isVi
            ? 'Yếu'
            : 'Bearish'
          : '';
        return (
          <div className="relative" onMouseLeave={() => setHoverIdx(null)}>
            {hoverPt && (
              <div
                data-testid="market-pulse-floating-tooltip"
                role="status"
                style={{ left: `${pctX.toFixed(1)}%`, transform: `translateX(${translateX})` }}
                className="pointer-events-none absolute top-2 z-20 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 backdrop-blur-sm shadow-lg px-2.5 py-1.5 text-[10.5px] font-mono whitespace-nowrap space-y-0.5"
              >
                <div className="font-bold text-[var(--text-primary)]">{hoverPt.date}</div>
                <div className="text-[var(--text-secondary)] tabular-nums">
                  Spot: <strong className="text-[var(--text-primary)]">${hoverPt.close.toLocaleString('en-US')}</strong>
                </div>
                <div
                  className="inline-flex items-center gap-1.5 font-bold tabular-nums"
                  style={{ color: pulseScoreToColor(hoverPt.pulseScore) }}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: pulseScoreToColor(hoverPt.pulseScore) }}
                  />
                  <span>
                    BMA P(Up): {hoverPt.pulseScore.toFixed(1)}% ({pulseLabel})
                  </span>
                </div>
              </div>
            )}

            <svg
              viewBox={`0 0 ${W} ${H}`}
              className="w-full h-auto max-h-[235px] select-none overflow-visible cursor-crosshair"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
                const clamped = Math.max(PAD_L, Math.min(PAD_L + chartW, relX));
                setHoverIdx(Math.round(((clamped - PAD_L) / chartW) * (points.length - 1)));
              }}
              onTouchMove={(e) => {
                if (!e.touches[0]) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.touches[0].clientX - rect.left) / Math.max(1, rect.width)) * W;
                const clamped = Math.max(PAD_L, Math.min(PAD_L + chartW, relX));
                setHoverIdx(Math.round(((clamped - PAD_L) / chartW) * (points.length - 1)));
              }}
              onMouseLeave={() => setHoverIdx(null)}
              role="img"
              aria-label={isVi ? 'Biểu đồ Market Pulse BMA' : 'Market Pulse BMA Consensus Chart'}
            >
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
                    ${Math.round(t.v / 1000)}k
                  </text>
                </g>
              ))}
              <path
                d={geometry.baseLine}
                fill="none"
                stroke="var(--border-card)"
                strokeWidth="1.8"
                strokeLinejoin="round"
              />
              {activePt && (
                <line
                  x1={geometry.toX(activeIdx)}
                  y1={PAD_T}
                  x2={geometry.toX(activeIdx)}
                  y2={PAD_T + chartH}
                  stroke={pulseScoreToColor(activePt.pulseScore)}
                  strokeDasharray="2 2"
                  strokeWidth="1.2"
                />
              )}
              {points.map((pt, idx) => (
                <circle
                  key={pt.date}
                  cx={geometry.toX(idx)}
                  cy={geometry.toY(pt.close)}
                  r={idx === activeIdx ? 4.8 : 2.3}
                  fill={pulseScoreToColor(pt.pulseScore)}
                  stroke={idx === activeIdx ? '#FFFFFF' : 'none'}
                  strokeWidth={idx === activeIdx ? 1.5 : 0}
                />
              ))}
              {geometry.xTicks.map((idx, i) => {
                const pt = points[idx];
                if (!pt) return null;
                return (
                  <text
                    key={idx}
                    x={geometry.toX(idx)}
                    y={H - 6}
                    textAnchor={i === 0 ? 'start' : i === geometry.xTicks.length - 1 ? 'end' : 'middle'}
                    fontSize="10"
                    fontFamily="ui-monospace, monospace"
                    fill="var(--text-muted)"
                  >
                    {pt.date}
                  </text>
                );
              })}
            </svg>
          </div>
        );
      })()}
    </div>
  );
};

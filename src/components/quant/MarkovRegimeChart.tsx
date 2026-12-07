import React, { useMemo, useState } from 'react';
import type { CandlestickData } from '../../types';
import type { MarketRegime, MarkovRegimeResult } from '../../domain/quant/institutionalQuantEngine';

export interface CausalMarkovPoint {
  date: string;
  close: number;
  regime: MarketRegime;
}

const REGIME_STYLE: Record<
  MarketRegime,
  { color: string; bg: string; labelVi: string; labelEn: string }
> = {
  ACCUMULATION_CAPITULATION: {
    color: '#16865C',
    bg: 'rgba(22, 134, 92, 0.14)',
    labelVi: 'Đáy & Tích Lũy',
    labelEn: 'Accumulation / Capitulation',
  },
  EARLY_BULL_EXPANSION: {
    color: '#2563EB',
    bg: 'rgba(37, 99, 235, 0.12)',
    labelVi: 'Khởi Sóng Tăng',
    labelEn: 'Early Bull Expansion',
  },
  EUPHORIA_PARABOLIC: {
    color: '#D97706',
    bg: 'rgba(217, 119, 6, 0.14)',
    labelVi: 'Hưng Phấn / Quá Nóng',
    labelEn: 'Parabolic Euphoria',
  },
  DISTRIBUTION_BEAR: {
    color: '#DC5757',
    bg: 'rgba(220, 87, 87, 0.14)',
    labelVi: 'Phân Phối / Gấu',
    labelEn: 'Distribution / Bear',
  },
};

/**
 * Pure causal 4-state regime classifier over trailing `lookbackDays` candles.
 * Never looks ahead beyond index `i`.
 */
export function computeCausalMarkovHistory(
  candles: CandlestickData[],
  lookbackDays = 180
): CausalMarkovPoint[] {
  const valid = [...(candles || [])]
    .filter((c) => c?.time && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time.localeCompare(b.time));
  if (valid.length < 30) return [];

  const startIdx = Math.max(0, valid.length - lookbackDays);
  const out: CausalMarkovPoint[] = [];

  for (let i = startIdx; i < valid.length; i++) {
    const win200Start = Math.max(0, i - 199);
    const slice200 = valid.slice(win200Start, i + 1);
    const sma200 = slice200.reduce((s, c) => s + c.close, 0) / slice200.length;
    const ratio200 = valid[i].close / Math.max(1, sma200);

    // Causal 14-day RSI
    const rsiStart = Math.max(1, i - 13);
    let gains = 0;
    let losses = 0;
    for (let j = rsiStart; j <= i; j++) {
      const diff = valid[j].close - valid[j - 1].close;
      if (diff >= 0) gains += diff;
      else losses += Math.abs(diff);
    }
    const rs = losses === 0 ? 100 : gains / losses;
    const rsi14 = losses === 0 ? 100 : 100 - 100 / (1 + rs);

    // Causal 30-day momentum
    const c30 = valid[Math.max(0, i - 30)].close;
    const ret30 = (valid[i].close - c30) / Math.max(1, c30);

    let regime: MarketRegime = 'EARLY_BULL_EXPANSION';
    if (ratio200 < 0.85 || (ratio200 < 0.96 && rsi14 < 38)) {
      regime = 'ACCUMULATION_CAPITULATION';
    } else if (ratio200 > 1.38 && rsi14 > 68) {
      regime = 'EUPHORIA_PARABOLIC';
    } else if (ret30 < -0.08 && ratio200 < 1.05) {
      regime = 'DISTRIBUTION_BEAR';
    }

    out.push({
      date: valid[i].time.slice(0, 10),
      close: Math.round(valid[i].close),
      regime,
    });
  }
  return out;
}

interface MarkovRegimeChartProps {
  candles: CandlestickData[];
  currentRegime: MarkovRegimeResult;
  isVi: boolean;
}

export const MarkovRegimeChart: React.FC<MarkovRegimeChartProps> = ({
  candles,
  currentRegime,
  isVi,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const points = useMemo(() => computeCausalMarkovHistory(candles, 180), [candles]);

  const W = 900;
  const H = 225;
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

    // Group contiguous regime bands for clean background rectangles
    const bands: Array<{ x1: number; width: number; regime: MarketRegime }> = [];
    let bandStart = 0;
    for (let i = 1; i <= points.length; i++) {
      if (i === points.length || points[i].regime !== points[bandStart].regime) {
        const x1 = bandStart === 0 ? PAD_L : (toX(bandStart - 1) + toX(bandStart)) / 2;
        const x2 = i === points.length ? PAD_L + chartW : (toX(i - 1) + toX(i)) / 2;
        bands.push({ x1, width: Math.max(1, x2 - x1), regime: points[bandStart].regime });
        bandStart = i;
      }
    }

    const linePath = points
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(idx).toFixed(1)},${toY(p.close).toFixed(1)}`)
      .join(' ');
    const yTicks = [0, 0.33, 0.66, 1].map((f) => {
      const v = minP + f * span;
      return { v, y: toY(v) };
    });
    const xTicks = [0, Math.floor(points.length / 2), points.length - 1];

    return { toX, toY, bands, linePath, yTicks, xTicks };
  }, [points, chartW, chartH]);

  const activeIdx = hoverIdx !== null && points[hoverIdx] ? hoverIdx : points.length - 1;
  const activePt = points[activeIdx] ?? null;

  return (
    <div
      data-testid="quant-markov-regime-chart"
      className="mt-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 sm:p-4 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-[var(--text-primary)]">
          {isVi
            ? 'Bản Đồ Chế Độ Markov 4 Pha Trên Đường Giá BTC (180 Ngày)'
            : '4-State Markov Regime Overlay on BTC Spot (180D)'}
        </span>

        {activePt && (
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="text-[var(--text-muted)]">{activePt.date}</span>
            <span className="font-bold text-[var(--text-primary)]">
              ${activePt.close.toLocaleString('en-US')}
            </span>
            <span
              className="px-2 py-0.5 rounded-full font-bold text-[10px]"
              style={{
                backgroundColor: REGIME_STYLE[activePt.regime].bg,
                color: REGIME_STYLE[activePt.regime].color,
              }}
            >
              {isVi ? REGIME_STYLE[activePt.regime].labelVi : REGIME_STYLE[activePt.regime].labelEn}
            </span>
          </div>
        )}
      </div>

      {/* 4-State Posterior Probability Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px] font-mono">
        {(Object.keys(REGIME_STYLE) as MarketRegime[]).map((rk) => {
          const prob = currentRegime.probabilities[rk] ?? 0;
          const meta = REGIME_STYLE[rk];
          return (
            <div
              key={rk}
              className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-2.5 py-1.5 flex items-center justify-between gap-1.5"
            >
              <span className="inline-flex items-center gap-1.5 truncate text-[var(--text-secondary)]">
                <span
                  className="w-2 h-2 rounded-sm shrink-0"
                  style={{ backgroundColor: meta.color }}
                  aria-hidden="true"
                />
                <span className="truncate">{isVi ? meta.labelVi : meta.labelEn}</span>
              </span>
              <strong className="tabular-nums text-[var(--text-primary)] shrink-0">
                {prob.toFixed(0)}%
              </strong>
            </div>
          );
        })}
      </div>

      {geometry && (() => {
        const hoverPt = hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : null;
        const pctX = hoverPt && hoverIdx !== null ? (geometry.toX(hoverIdx) / W) * 100 : 50;
        const translateX = pctX > 72 ? '-92%' : pctX < 28 ? '-8%' : '-50%';
        return (
          <div className="relative" onMouseLeave={() => setHoverIdx(null)}>
            {hoverPt && (
              <div
                data-testid="markov-floating-tooltip"
                role="status"
                style={{ left: `${pctX.toFixed(1)}%`, transform: `translateX(${translateX})` }}
                className="pointer-events-none absolute top-2 z-20 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 backdrop-blur-sm shadow-lg px-2.5 py-1.5 text-[10.5px] font-mono whitespace-nowrap space-y-0.5"
              >
                <div className="font-bold text-[var(--text-primary)]">{hoverPt.date}</div>
                <div className="text-[var(--text-secondary)] tabular-nums">
                  Spot: <strong className="text-[var(--text-primary)]">${hoverPt.close.toLocaleString('en-US')}</strong>
                </div>
                <div
                  className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded font-sans font-bold text-[10px]"
                  style={{
                    backgroundColor: REGIME_STYLE[hoverPt.regime].bg,
                    color: REGIME_STYLE[hoverPt.regime].color,
                  }}
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: REGIME_STYLE[hoverPt.regime].color }}
                  />
                  <span>
                    {isVi ? REGIME_STYLE[hoverPt.regime].labelVi : REGIME_STYLE[hoverPt.regime].labelEn}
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
              aria-label={isVi ? 'Biểu đồ chế độ Markov 4 pha 180 ngày' : '180D Markov 4-Regime Overlay Chart'}
            >
              {geometry.bands.map((b, i) => (
                <rect
                  key={i}
                  x={b.x1}
                  y={PAD_T}
                  width={b.width}
                  height={chartH}
                  fill={REGIME_STYLE[b.regime].bg}
                />
              ))}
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
                d={geometry.linePath}
                fill="none"
                stroke="var(--text-primary)"
                strokeWidth="2"
                strokeLinejoin="round"
              />
              {activePt && (
                <g>
                  <line
                    x1={geometry.toX(activeIdx)}
                    y1={PAD_T}
                    x2={geometry.toX(activeIdx)}
                    y2={PAD_T + chartH}
                    stroke={REGIME_STYLE[activePt.regime].color}
                    strokeDasharray="2 2"
                    strokeWidth="1.2"
                  />
                  <circle
                    cx={geometry.toX(activeIdx)}
                    cy={geometry.toY(activePt.close)}
                    r="4"
                    fill={REGIME_STYLE[activePt.regime].color}
                    stroke="#FFFFFF"
                    strokeWidth="1.8"
                  />
                </g>
              )}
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

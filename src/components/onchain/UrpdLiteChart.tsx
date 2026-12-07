import React, { useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import {
  URPD_BIN_COUNT,
  URPD_MAX_USD,
  type UrpdLiteBin,
  type UrpdLiteResult,
} from '../../domain/quant/urpdLiteEngine';
import { SectionCard, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';

interface UrpdLiteChartProps {
  isVi: boolean;
  urpd: UrpdLiteResult;
  utxoSupplyInProfitPct?: number | null;
  onAskAi?: (summaryPrompt: string) => void;
}

export const UrpdLiteChart: React.FC<UrpdLiteChartProps> = ({
  isVi,
  urpd,
  utxoSupplyInProfitPct,
  onAskAi,
}) => {
  const [hoveredBin, setHoveredBin] = useState<UrpdLiteBin | null>(null);

  const chartStats = useMemo(() => {
    const maxPct = Math.max(1, ...urpd.bins.map((b) => b.supplyPct));
    const W = 920;
    const H = 250;
    const PAD_L = 42;
    const PAD_R = 20;
    const PAD_T = 28;
    const PAD_B = 30;
    const plotW = W - PAD_L - PAD_R;
    const plotH = H - PAD_T - PAD_B;
    const barSlot = plotW / URPD_BIN_COUNT;
    const barW = Math.max(4, barSlot - 2.2);
    const spotFrac = Math.max(0, Math.min(1, urpd.spotPriceUsd / URPD_MAX_USD));
    const spotX = PAD_L + spotFrac * plotW;

    return { W, H, PAD_L, PAD_R, PAD_T, PAD_B, plotW, plotH, barSlot, barW, maxPct, spotX };
  }, [urpd]);

  const support = urpd.strongestSupportWall;
  const resistance = urpd.strongestResistanceWall;

  const askPrompt = isVi
    ? `Phân tích bản đồ phân bố giá vốn URPD Lite hiện tại: Spot $${urpd.spotPriceUsd.toLocaleString()}, tường hỗ trợ dày nhất tại ${support?.label ?? 'N/A'} (${support?.supplyPct ?? 0}% cung ~ ${(support?.btcEstimate ?? 0).toLocaleString()} BTC), tường kháng cự gần nhất tại ${resistance?.label ?? 'N/A'} (${resistance?.supplyPct ?? 0}% cung ~ ${(resistance?.btcEstimate ?? 0).toLocaleString()} BTC), tỷ lệ cung có lãi ước lượng ${urpd.supplyInProfitPct}%. Nên rải lệnh Limit và quản trị rủi ro quanh hai vùng tường giá này thế nào?`
    : `Analyze current URPD Lite cost-basis supply walls: Spot $${urpd.spotPriceUsd.toLocaleString()}, strongest support wall at ${support?.label ?? 'N/A'} (${support?.supplyPct ?? 0}% supply), strongest resistance wall at ${resistance?.label ?? 'N/A'} (${resistance?.supplyPct ?? 0}% supply), modeled supply in profit ${urpd.supplyInProfitPct}%.`;

  const xTicks = [0, 20_000, 40_000, 60_000, 80_000, 100_000, 120_000];

  return (
    <SectionCard
      id="onchain-urpd-lite"
      title={
        isVi
          ? 'Phân Bố Cung Theo Giá Vốn (URPD Lite · $0 – $130K)'
          : 'Cost-Basis Supply Distribution (URPD Lite · $0 – $130K)'
      }
      subtitle={
        isVi
          ? 'Ước lượng mật độ Bitcoin đang nắm giữ tại từng khung giá $2,000 dựa trên lịch sử khối lượng Spot × biến thiên Realized Cap có suy giảm thời gian.'
          : 'Estimated BTC cost-basis supply across 65 × $2,000 bins derived from time-decayed Spot volume × Realized Cap turnover.'
      }
      action={
        <TrafficLightBadge tone="info" showDot={false}>
          <BarChart3 className="w-3 h-3" aria-hidden="true" />
          <span data-testid="urpd-methodology-tag">
            URPD Lite ({isVi ? 'Ước lượng Volume × Realized Cap' : 'Volume × Realized Cap Est.'})
          </span>
        </TrafficLightBadge>
      }
      onAskAi={onAskAi ? () => onAskAi(askPrompt) : undefined}
      askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
    >
      <div data-testid="urpd-lite-section" className="space-y-4">
        {/* 3 Summary KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              {isVi ? 'Tường Hỗ Trợ Dày Nhất' : 'Strongest Support Wall'}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono">
              <strong data-testid="urpd-support-wall" className="text-base font-extrabold text-[var(--text-primary)]">
                {support ? support.label : '—'}
              </strong>
              <span className="font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {support ? `${support.supplyPct.toFixed(2)}% cung` : '—'}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono">
              {support ? `~${support.btcEstimate.toLocaleString('en-US')} BTC` : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-rose-500/30 bg-rose-500/8 p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
              {isVi ? 'Tường Kháng Cự Dày Nhất' : 'Strongest Resistance Wall'}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono">
              <strong data-testid="urpd-resistance-wall" className="text-base font-extrabold text-[var(--text-primary)]">
                {resistance ? resistance.label : '—'}
              </strong>
              <span className="font-bold text-rose-700 dark:text-rose-300 tabular-nums">
                {resistance ? `${resistance.supplyPct.toFixed(2)}% cung` : '—'}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono">
              {resistance ? `~${resistance.btcEstimate.toLocaleString('en-US')} BTC` : '—'}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              {isVi ? 'Tỷ Lệ Cung Có Lãi (URPD)' : 'Modeled Supply in Profit'}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2 font-mono">
              <strong data-testid="urpd-profit-pct" className="text-base font-extrabold text-sky-700 dark:text-sky-300 tabular-nums">
                {urpd.supplyInProfitPct.toFixed(1)}%
              </strong>
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                Spot ${urpd.spotPriceUsd.toLocaleString('en-US')}
              </span>
            </div>
            <div className="text-[11px] text-[var(--text-muted)] mt-0.5 font-mono">
              {isVi ? `${urpd.bins.length} bins × $2,000` : `${urpd.bins.length} × $2k bins`}
            </div>
          </div>
        </div>

        <p
          data-testid="urpd-vs-utxo-note"
          className="text-[11.5px] text-[var(--text-secondary)] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-lg px-3 py-2"
        >
          {isVi
            ? `Ghi chú: Tỷ lệ có lãi URPD Lite (${urpd.supplyInProfitPct.toFixed(1)}%) là ước lượng theo Spot Volume gần đây — khác với UTXO toàn lịch sử (${(utxoSupplyInProfitPct ?? 36).toFixed(0)}%).`
            : `Note: URPD Lite Profit (${urpd.supplyInProfitPct.toFixed(1)}%) models recent Spot volume turnover — distinct from full historical UTXO supply in profit (${(utxoSupplyInProfitPct ?? 36).toFixed(0)}%).`}
        </p>

        {/* Plot Canvas (Dark Institutional Style with Crisp White Dashed Spot Line) */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-3 sm:p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 text-emerald-400">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#10b981]" aria-hidden="true" />
                {isVi ? 'Dưới Spot: Đang có lãi / Hỗ trợ' : 'Below Spot: In Profit / Support'}
              </span>
              <span className="inline-flex items-center gap-1.5 text-rose-400">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#f43f5e]" aria-hidden="true" />
                {isVi ? 'Trên Spot: Đang lỗ / Kháng cự' : 'Above Spot: In Loss / Resistance'}
              </span>
            </div>
            <div data-testid="urpd-hover-readout" className="text-slate-300 tabular-nums">
              {hoveredBin ? (
                <span>
                  <strong className="text-white">{hoveredBin.label}</strong> ·{' '}
                  <span className={hoveredBin.isSupport ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}>
                    {hoveredBin.supplyPct.toFixed(2)}%
                  </span>{' '}
                  (~{hoveredBin.btcEstimate.toLocaleString('en-US')} BTC)
                </span>
              ) : (
                <span className="text-slate-400">
                  {isVi ? 'Di chuột qua từng cột giá $2,000 để soi tỷ trọng cung' : 'Hover any $2k bar to inspect supply share'}
                </span>
              )}
            </div>
          </div>

          <svg
            data-testid="urpd-lite-svg"
            viewBox={`0 0 ${chartStats.W} ${chartStats.H}`}
            className="w-full h-auto max-h-[270px] select-none overflow-visible"
            role="img"
            aria-label={isVi ? 'Biểu đồ phân bố cung theo giá vốn URPD Lite' : 'URPD Lite supply distribution histogram'}
          >
            {/* Horizontal grid lines */}
            {[0, 0.25, 0.5, 0.75, 1].map((frac, idx) => {
              const y = chartStats.PAD_T + chartStats.plotH * (1 - frac);
              const valPct = chartStats.maxPct * frac;
              return (
                <g key={idx}>
                  <line
                    x1={chartStats.PAD_L}
                    y1={y}
                    x2={chartStats.PAD_L + chartStats.plotW}
                    y2={y}
                    stroke="rgba(148,163,184,0.16)"
                    strokeDasharray="3 3"
                  />
                  <text
                    x={chartStats.PAD_L - 6}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize="10"
                    fontFamily="monospace"
                    fill="#94A3B8"
                  >
                    {valPct.toFixed(1)}%
                  </text>
                </g>
              );
            })}

            {/* 65 Histogram Bars */}
            {urpd.bins.map((bin, idx) => {
              const barH = Math.max(1.5, (bin.supplyPct / chartStats.maxPct) * chartStats.plotH);
              const x = chartStats.PAD_L + idx * chartStats.barSlot + (chartStats.barSlot - chartStats.barW) / 2;
              const y = chartStats.PAD_T + chartStats.plotH - barH;
              const isHovered = hoveredBin?.index === bin.index;
              const fill = bin.isSupport ? '#10b981' : '#f43f5e';
              return (
                <rect
                  key={bin.index}
                  data-testid="urpd-bin-bar"
                  x={x}
                  y={y}
                  width={chartStats.barW}
                  height={barH}
                  rx="1.5"
                  fill={fill}
                  fillOpacity={isHovered ? 1 : 0.84}
                  stroke={isHovered ? '#FFFFFF' : 'none'}
                  strokeWidth={isHovered ? 1.2 : 0}
                  className="cursor-pointer transition-opacity"
                  onMouseEnter={() => setHoveredBin(bin)}
                  onMouseLeave={() => setHoveredBin(null)}
                >
                  <title>{`${bin.label}: ${bin.supplyPct.toFixed(2)}% (~${bin.btcEstimate.toLocaleString('en-US')} BTC)`}</title>
                </rect>
              );
            })}

            {/* Vertical White Dashed Spot Price Marker */}
            <g data-testid="urpd-spot-line">
              <line
                x1={chartStats.spotX}
                y1={chartStats.PAD_T - 6}
                x2={chartStats.spotX}
                y2={chartStats.PAD_T + chartStats.plotH}
                stroke="#FFFFFF"
                strokeWidth="1.8"
                strokeDasharray="4 3"
              />
              <rect
                x={Math.min(chartStats.W - 108, Math.max(chartStats.PAD_L, chartStats.spotX - 48))}
                y={4}
                width="96"
                height="18"
                rx="4"
                fill="#0F172A"
                stroke="#FFFFFF"
                strokeWidth="0.9"
              />
              <text
                x={Math.min(chartStats.W - 60, Math.max(chartStats.PAD_L + 48, chartStats.spotX))}
                y={16}
                textAnchor="middle"
                fontSize="10"
                fontWeight="bold"
                fontFamily="monospace"
                fill="#FFFFFF"
              >
                Spot ${(urpd.spotPriceUsd / 1000).toFixed(1)}k
              </text>
            </g>

            {/* X-axis Price Labels */}
            {xTicks.map((usd) => {
              const x = chartStats.PAD_L + (usd / URPD_MAX_USD) * chartStats.plotW;
              return (
                <text
                  key={usd}
                  x={x}
                  y={chartStats.H - 8}
                  textAnchor="middle"
                  fontSize="10"
                  fontFamily="monospace"
                  fill="#94A3B8"
                >
                  ${Math.round(usd / 1000)}k
                </text>
              );
            })}
          </svg>
        </div>
      </div>
    </SectionCard>
  );
};

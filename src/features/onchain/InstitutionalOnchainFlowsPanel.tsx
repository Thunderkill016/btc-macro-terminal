import React, { useState } from 'react';
import { Coins, Globe2, RefreshCw } from 'lucide-react';
import type { InstitutionalOnchainFlowsResponse } from '../../infrastructure/api/institutionalQuantClient';
import { SectionCard, SignalTone, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';

interface InstitutionalOnchainFlowsPanelProps {
  isVi: boolean;
  flows: InstitutionalOnchainFlowsResponse | null;
  loading: boolean;
  onRefresh: () => void;
}

export const InstitutionalOnchainFlowsPanel: React.FC<InstitutionalOnchainFlowsPanelProps> = ({
  isVi,
  flows,
  loading,
  onRefresh,
}) => {
  const [hoveredHourIdx, setHoveredHourIdx] = useState<number | null>(null);
  const [hoveredSsrIdx, setHoveredSsrIdx] = useState<number | null>(null);

  const cb = flows?.coinbasePremium;
  const ssr = flows?.stablecoinSsr;

  const cbTone: SignalTone = 'neutral';
  const cbBadgeText = (cb?.hourly168.length ?? 0)+'/168h';
  const ssrTone: SignalTone = 'neutral';
  const ssrBadgeText = ssr?.ssr != null ? ssr.observedDateUtc + ' UTC' : isVi ? 'Thiếu ngày chung' : 'No common date';
  const hourly = cb?.hourly168 || [];
  const activeHour =
    hoveredHourIdx !== null && hourly[hoveredHourIdx]
      ? hourly[hoveredHourIdx]
      : hourly.length > 0
      ? hourly[hourly.length - 1]
      : null;

  const maxAbsPrem = Math.max(0.08, ...hourly.map((h) => Math.abs(h.premiumPct)));

  const stableHist = ssr?.history180d || [];
  const activeStable =
    hoveredSsrIdx !== null && stableHist[hoveredSsrIdx]
      ? stableHist[hoveredSsrIdx]
      : stableHist.length > 0
      ? stableHist[stableHist.length - 1]
      : null;

  const renderStablecoinSvg = () => {
    if (stableHist.length < 2) return null;
    const W = 520;
    const H = 148;
    const padL = 44;
    const padR = 12;
    const padT = 12;
    const padB = 22;
    const cw = W - padL - padR;
    const ch = H - padT - padB;
    const vals = stableHist.map((d) => d.billionsUsd);
    const minV = Math.min(...vals) * 0.985;
    const maxV = Math.max(...vals) * 1.015;
    const range = Math.max(0.1, maxV - minV);
    const toX = (i: number) => padL + (i / (stableHist.length - 1)) * cw;
    const toY = (v: number) => padT + ch - ((v - minV) / range) * ch;
    const path = stableHist
      .map((d, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)},${toY(d.billionsUsd).toFixed(1)}`)
      .join(' ');
    const area = `${path} L ${toX(stableHist.length - 1).toFixed(1)},${(padT + ch).toFixed(1)} L ${padL.toFixed(
      1
    )},${(padT + ch).toFixed(1)} Z`;
    const activeIdx = hoveredSsrIdx !== null && stableHist[hoveredSsrIdx] ? hoveredSsrIdx : stableHist.length - 1;

    return (
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto select-none"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const relX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
          const clamped = Math.max(padL, Math.min(padL + cw, relX));
          setHoveredSsrIdx(Math.round(((clamped - padL) / cw) * (stableHist.length - 1)));
        }}
        onMouseLeave={() => setHoveredSsrIdx(null)}
        role="img"
        aria-label={isVi ? 'Biểu đồ cung Stablecoin 180 ngày' : '180-Day Global Stablecoin Supply Chart'}
      >
        <defs>
          <linearGradient id="ssrAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#16865C" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#16865C" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {[0, 0.5, 1].map((f, idx) => {
          const v = minV + f * range;
          const y = toY(v);
          return (
            <g key={idx}>
              <line x1={padL} y1={y} x2={padL + cw} y2={y} stroke="var(--border-card)" strokeDasharray="3 3" />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fontSize="9.5"
                fontFamily="ui-monospace, monospace"
                fill="var(--text-muted)"
              >
                ${Math.round(v)}B
              </text>
            </g>
          );
        })}
        <path d={area} fill="url(#ssrAreaGrad)" />
        <path d={path} fill="none" stroke="#16865C" strokeWidth="2" strokeLinejoin="round" />
        <circle
          cx={toX(activeIdx)}
          cy={toY(stableHist[activeIdx].billionsUsd)}
          r="4"
          fill="#16865C"
          stroke="#FFFFFF"
          strokeWidth="1.8"
        />
        <text x={padL} y={H - 4} fontSize="9.5" fontFamily="ui-monospace, monospace" fill="var(--text-muted)">
          {stableHist[0].date}
        </text>
        <text
          x={padL + cw}
          y={H - 4}
          textAnchor="end"
          fontSize="9.5"
          fontFamily="ui-monospace, monospace"
          fill="var(--text-muted)"
        >
          {stableHist[stableHist.length - 1].date}
        </text>
      </svg>
    );
  };

  return (
    <SectionCard
      title={
        isVi
          ? 'Chênh lệch giá & cung stablecoin' : 'Price spread and stablecoin supply'
      }
      subtitle={
        isVi
          ? 'Chỉ ghép nến giờ đã đóng. USD và USDT có thể lệch giá. Chưa xác định dòng vốn tổ chức.'
          : 'Matched closed hours only. USD and USDT may diverge. Participant identity is unknown.'
      }
      action={
        <button
          type="button"
          onClick={onRefresh}
          aria-label={isVi ? 'Làm mới dòng tiền tổ chức' : 'Refresh institutional flows'}
          className="px-2.5 py-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>{isVi ? 'Làm mới' : 'Refresh'}</span>
        </button>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="col-span-full text-xs text-[var(--text-secondary)]">
          {isVi ? 'Nhận' : 'Fetched'} · {flows?.fetchedAtUtc.slice(0,16) ?? '—'} UTC · {cb?.benchmarkVenue ?? '—'}
          {cb && cb.avg7dPct == null && (isVi ? ' · Chưa đủ 168 giờ đã đóng' : ' · Fewer than 168 closed hours')}
        </div>
        {/* Left: Coinbase Premium 168H */}
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <Globe2 className="w-4 h-4 text-[#2563EB]" />
              <span>
                {cb?.source === 'kraken_usd_vs_global' ? 'Kraken USD' :
                  cb?.source === 'bitstamp_usd_vs_global' ? 'Bitstamp USD' :
                  cb?.source?.startsWith('coinbase_vs_') ? 'Coinbase Premium' : 'USD / USDT'}
              </span>
            </div>
            <TrafficLightBadge tone={cbTone} showDot={false}>
              {cbBadgeText}
            </TrafficLightBadge>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                {isVi ? 'Giờ đã đóng' : 'Latest 1H'}
              </div>
              <div
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  (cb?.currentPct ?? 0) >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
                }`}
              >
                {cb?.currentPct != null
                  ? `${cb.currentPct >= 0 ? '+' : ''}${cb.currentPct.toFixed(3)}%`
                  : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                {cb?.currentSpreadUsd != null
                  ? `${cb.currentSpreadUsd >= 0 ? '+' : '-'}$${Math.abs(cb.currentSpreadUsd).toFixed(1)}`
                  : '--'}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                {isVi ? 'TB 24 Giờ' : '24H Avg'}
              </div>
              <div
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  (cb?.avg24hPct ?? 0) >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
                }`}
              >
                {cb?.avg24hPct != null
                  ? `${cb.avg24hPct >= 0 ? '+' : ''}${cb.avg24hPct.toFixed(3)}%`
                  : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                {cb ? `${cb.positiveHours24h}/${cb.totalHours24h}h ${isVi ? 'dương' : 'pos'}` : '--'}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                {isVi ? 'TB 7 Ngày' : '7D Avg'}
              </div>
              <div
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  (cb?.avg7dPct ?? 0) >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
                }`}
              >
                {cb?.avg7dPct != null
                  ? `${cb.avg7dPct >= 0 ? '+' : ''}${cb.avg7dPct.toFixed(3)}%`
                  : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                {cb?.benchmarkVenue
                  ? `vs ${cb.benchmarkVenue}`
                  : 'vs Global Spot'}
              </div>
            </div>
          </div>

          {hourly.length >= 12 ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--text-muted)]">
                <span>
                  {activeHour ? `${activeHour.tsIso.slice(5, 16).replace('T', ' ')} UTC` : ''}
                </span>
                {activeHour && (
                  <span
                    className={
                      activeHour.premiumPct >= 0 ? 'text-[#16865C] font-bold' : 'text-[#DC5757] font-bold'
                    }
                  >
                    {activeHour.premiumPct >= 0 ? '+' : ''}
                    {activeHour.premiumPct.toFixed(3)}% ({activeHour.spreadUsd >= 0 ? '+' : '-'}$
                    {Math.abs(activeHour.spreadUsd).toFixed(1)})
                  </span>
                )}
              </div>

              <div
                className="relative h-28 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 px-1.5 py-2 flex items-center gap-[1px]"
                onMouseLeave={() => setHoveredHourIdx(null)}
              >
                <div className="absolute left-0 right-0 top-1/2 border-t border-dashed border-[var(--border-subtle)] pointer-events-none" />
                {hourly.map((pt, realIdx) => {
                  const pctH = Math.min(48, Math.max(4, (Math.abs(pt.premiumPct) / maxAbsPrem) * 46));
                  const isPos = pt.premiumPct >= 0;
                  const isHovered = hoveredHourIdx === realIdx;
                  return (
                    <div
                      key={pt.tsIso}
                      onMouseEnter={() => setHoveredHourIdx(realIdx)}
                      className="flex-1 h-full relative cursor-crosshair"
                      title={`${pt.tsIso.slice(0, 16)} UTC: ${pt.premiumPct >= 0 ? '+' : ''}${pt.premiumPct.toFixed(3)}%`}
                    >
                      <div
                        className={`absolute left-0 right-0 rounded-[1px] transition-opacity ${
                          isPos ? 'bg-[#16865C]' : 'bg-[#DC5757]'
                        } ${isHovered ? 'opacity-100 ring-1 ring-[var(--text-primary)]' : 'opacity-80'}`}
                        style={
                          isPos
                            ? { bottom: '50%', height: `${pctH}%` }
                            : { top: '50%', height: `${pctH}%` }
                        }
                      />
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                <span>{hourly[0]?.tsIso.slice(5,10)}</span>
                <span>{isVi ? 'Chênh lệch dương / âm · UTC' : 'Positive / negative spread · UTC'}</span>
                <span>{hourly[hourly.length - 1]?.tsIso.slice(5, 10)}</span>
              </div>
            </div>
          ) : (
            <div className="h-28 flex items-center justify-center rounded-lg border border-dashed border-[var(--border-card)] text-xs text-[var(--text-muted)]">
              {isVi ? 'Chưa có nến giờ hợp lệ' : 'No valid hourly observations'}
            </div>
          )}
        </div>

        {/* Right: Stablecoin Supply Ratio (SSR) & 180D Dry Powder */}
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <Coins className="w-4 h-4 text-[#16865C]" />
              <span>SSR · Coin Metrics / DefiLlama</span>
            </div>
            <TrafficLightBadge tone={ssrTone} showDot={false}>
              {ssrBadgeText}
            </TrafficLightBadge>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                SSR (BTC / Stable)
              </div>
              <div className="text-sm font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {ssr?.ssr != null ? `${ssr.ssr.toFixed(2)}×` : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                {isVi ? 'Cùng ngày UTC' : 'Matched UTC day'}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                {isVi ? 'Tổng Cung Stablecoin' : 'Stablecoin Supply'}
              </div>
              <div className="text-sm font-extrabold font-mono text-[#16865C] tabular-nums">
                {ssr && ssr.totalSupplyBillionsUsd > 0 ? `$${ssr.totalSupplyBillionsUsd.toFixed(1)}B` : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                {ssr?.observedDateUtc || '--'}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                {isVi ? 'Tăng Trưởng 30D / 90D' : '30D / 90D Growth'}
              </div>
              <div
                className={`text-sm font-extrabold font-mono tabular-nums ${
                  (ssr?.change30dPct ?? 0) >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
                }`}
              >
                {ssr && Number.isFinite(ssr.change30dPct) ? `${ssr.change30dPct >= 0 ? '+' : ''}${ssr.change30dPct.toFixed(2)}%` : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                90D: {ssr && Number.isFinite(ssr.change90dPct) ? `${ssr.change90dPct >= 0 ? '+' : ''}${ssr.change90dPct.toFixed(2)}%` : '--'}
              </div>
            </div>
          </div>

          {stableHist.length >= 2 ? (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[10.5px] font-mono text-[var(--text-muted)]">
                <span>{activeStable?.date}</span>
                {activeStable && (
                  <span className="font-bold text-[#16865C]">
                    ${activeStable.billionsUsd.toFixed(2)}B Global Stablecoins
                  </span>
                )}
              </div>
              <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-1.5">
                {renderStablecoinSvg()}
              </div>
            </div>
          ) : (
            <div className="h-28 flex items-center justify-center rounded-lg border border-dashed border-[var(--border-card)] text-xs text-[var(--text-muted)]">
              {isVi ? 'Chưa đủ dữ liệu stablecoin' : 'Stablecoin history unavailable'}
            </div>
          )}
        </div>
      </div>
    </SectionCard>
  );
};

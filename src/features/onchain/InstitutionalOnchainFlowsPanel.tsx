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

  const cbTone: SignalTone =
    cb?.regime === 'US_INSTITUTIONAL_BID'
      ? 'positive'
      : cb?.regime === 'US_SPOT_DISCOUNT'
      ? 'negative'
      : 'info';

  const cbBadgeText =
    cb?.regime === 'US_INSTITUTIONAL_BID'
      ? isVi
        ? 'Lực Cầu Tổ Chức Mỹ (Premium)'
        : 'US Institutional Bid'
      : cb?.regime === 'US_SPOT_DISCOUNT'
      ? isVi
        ? 'Áp Lực Bán Mỹ (Discount)'
        : 'US Spot Discount'
      : isVi
      ? 'Cân Bằng Liên Sàn'
      : 'Neutral Spread';

  const ssrTone: SignalTone =
    ssr?.dryPowderVerdict === 'HIGH_DRY_POWDER'
      ? 'positive'
      : ssr?.dryPowderVerdict === 'STRETCHED'
      ? 'warning'
      : 'info';

  const ssrBadgeText =
    ssr?.dryPowderVerdict === 'HIGH_DRY_POWDER'
      ? isVi
        ? 'Đạn Dược Dồi Dào'
        : 'High Dry Powder'
      : ssr?.dryPowderVerdict === 'STRETCHED'
      ? isVi
        ? 'Thanh Khoản Căng'
        : 'Stretched SSR'
      : isVi
      ? 'Cân Bằng'
      : 'Balanced';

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
          ? 'Dòng Tiền Tổ Chức Mỹ (Coinbase Premium 7D) & Đạn Dược Stablecoin (SSR 180D)'
          : 'US Institutional Flows (7D Coinbase Premium) & Stablecoin Dry Powder (180D SSR)'
      }
      subtitle={
        isVi
          ? 'Dữ liệu công khai miễn phí ($0/tháng): So sánh giá nến giờ Coinbase USD với sàn quốc tế (168 giờ) và tỷ lệ vốn hóa BTC trên tổng cung Stablecoin toàn cầu (DefiLlama).'
          : '100% free institutional telemetry: 168-hour Coinbase BTC-USD vs global USDT spread and DefiLlama global stablecoin supply ratio (SSR).'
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
        {/* Left: Coinbase Premium 168H */}
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <Globe2 className="w-4 h-4 text-[#2563EB]" />
              <span>
                {cb?.source === 'kraken_usd_vs_global'
                  ? isVi
                    ? 'US Spot Premium — Kraken USD (168 Giờ)'
                    : 'US Spot Premium — Kraken USD (168H)'
                  : cb?.source === 'bitstamp_usd_vs_global'
                  ? isVi
                    ? 'Western Spot Premium — Bitstamp USD (168 Giờ)'
                    : 'Western Spot Premium — Bitstamp USD (168H)'
                  : isVi
                  ? 'Coinbase Premium Index (168 Giờ)'
                  : 'Coinbase Premium Index (168H)'}
              </span>
            </div>
            <TrafficLightBadge tone={cbTone} showDot={false}>
              {cbBadgeText}
            </TrafficLightBadge>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-[var(--bg-elevated)] px-2.5 py-2 border border-[var(--border-card)]">
              <div className="text-[10px] text-[var(--text-muted)] uppercase font-semibold">
                {isVi ? 'Hiện tại' : 'Latest 1H'}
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
                  ? `vs ${cb.benchmarkVenue.replace(/\s*\([^)]*\)/, '')}`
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
                {hourly.slice(-84).map((pt, idx) => {
                  const realIdx = hourly.length - Math.min(84, hourly.length) + idx;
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
                <span>{hourly[Math.max(0, hourly.length - 84)]?.tsIso.slice(5, 10)}</span>
                <span>{isVi ? 'Xanh = Cầu Mỹ mua cao hơn · Đỏ = Bán chiết khấu' : 'Green = US Bid · Red = US Discount'}</span>
                <span>{hourly[hourly.length - 1]?.tsIso.slice(5, 10)}</span>
              </div>
            </div>
          ) : (
            <div className="h-28 flex items-center justify-center rounded-lg border border-dashed border-[var(--border-card)] text-xs text-[var(--text-muted)]">
              {isVi ? 'Đang nạp chuỗi Coinbase Premium 168 giờ...' : 'Loading 168H Coinbase Premium...'}
            </div>
          )}
        </div>

        {/* Right: Stablecoin Supply Ratio (SSR) & 180D Dry Powder */}
        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <Coins className="w-4 h-4 text-[#16865C]" />
              <span>{isVi ? 'Tỷ Số Stablecoin (SSR) & Đạn Dược 180D' : 'Stablecoin Supply Ratio (SSR) & 180D Supply'}</span>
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
                {isVi ? 'Thấp = Nhiều tiền chờ mua' : 'Lower = More dry powder'}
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
                {ssr ? `${ssr.change30dPct >= 0 ? '+' : ''}${ssr.change30dPct.toFixed(2)}%` : '—'}
              </div>
              <div className="text-[10px] font-mono text-[var(--text-muted)]">
                90D: {ssr ? `${ssr.change90dPct >= 0 ? '+' : ''}${ssr.change90dPct.toFixed(2)}%` : '--'}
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
              {isVi ? 'Đang nạp chuỗi thanh khoản Stablecoin 180 ngày...' : 'Loading 180D stablecoin liquidity...'}
            </div>
          )}
        </div>
      </div>
    </SectionCard>
  );
};

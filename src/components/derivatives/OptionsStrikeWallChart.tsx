import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Layers, RefreshCw } from 'lucide-react';
import {
  fetchDeribitStrikeWalls,
  type OptionsStrikeSummary,
  type OptionsStrikeView,
} from '../../infrastructure/api/institutionalQuantClient';
import { formatRelativeLatestTag } from '../../lib/formatters';
import type { ActiveChartContext } from '../../lib/ssotSnapshot';
import { SectionCard, TrafficLightBadge } from '../../shared/ui/InstitutionalPrimitives';

export interface OptionsStrikeWallChartProps {
  isVi: boolean;
  liveSpotUsd: number;
  onAskAi?: (
    title: string,
    prompt: string,
    suggestions: string[],
    chartContext: ActiveChartContext
  ) => void;
}

function formatStrikeShort(strike: number): string {
  if (strike >= 1000) {
    const k = strike / 1000;
    return Number.isInteger(k) ? `$${k}k` : `$${k.toFixed(1)}k`;
  }
  return `$${strike}`;
}

export const OptionsStrikeWallChart: React.FC<OptionsStrikeWallChartProps> = ({
  isVi,
  liveSpotUsd,
  onAskAi,
}) => {
  const [rootData, setRootData] = useState<OptionsStrikeSummary | null>(null);
  const [selectedExpiry, setSelectedExpiry] = useState<string>('ALL');
  const [expiryCache, setExpiryCache] = useState<Record<string, OptionsStrikeView>>({});
  const [loading, setLoading] = useState<boolean>(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const loadStrikeWalls = async (expiry = selectedExpiry, forceRefresh = false) => {
    setLoading(true);
    const res = await fetchDeribitStrikeWalls(expiry, forceRefresh);
    if (res) {
      if (expiry === 'ALL') {
        setRootData(res);
        setExpiryCache((prev) => ({
          ...prev,
          ALL: {
            selectedExpiry: 'ALL',
            callWall: res.callWall,
            putWall: res.putWall,
            maxPainStrike: res.maxPainStrike,
            totalCallOiBtc: res.totalCallOiBtc,
            totalPutOiBtc: res.totalPutOiBtc,
            putCallOiRatio: res.putCallOiRatio,
            buckets: res.buckets,
          },
          ...(res.byExpiry ?? {}),
        }));
      } else {
        setExpiryCache((prev) => ({
          ...prev,
          [expiry]: {
            selectedExpiry: res.selectedExpiry,
            callWall: res.callWall,
            putWall: res.putWall,
            maxPainStrike: res.maxPainStrike,
            totalCallOiBtc: res.totalCallOiBtc,
            totalPutOiBtc: res.totalPutOiBtc,
            putCallOiRatio: res.putCallOiRatio,
            buckets: res.buckets,
          },
        }));
        if (!rootData) setRootData(res);
      }
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadStrikeWalls('ALL', false);
  }, []);

  const handleSelectExpiry = (exp: string) => {
    setSelectedExpiry(exp);
    setHoverIdx(null);
    if (!expiryCache[exp]) {
      void loadStrikeWalls(exp, false);
    }
  };

  const activeView: OptionsStrikeView | null = useMemo(() => {
    if (expiryCache[selectedExpiry]) return expiryCache[selectedExpiry];
    if (rootData) {
      return {
        selectedExpiry: rootData.selectedExpiry,
        callWall: rootData.callWall,
        putWall: rootData.putWall,
        maxPainStrike: rootData.maxPainStrike,
        totalCallOiBtc: rootData.totalCallOiBtc,
        totalPutOiBtc: rootData.totalPutOiBtc,
        putCallOiRatio: rootData.putCallOiRatio,
        buckets: rootData.buckets,
      };
    }
    return null;
  }, [expiryCache, rootData, selectedExpiry]);

  const spotUsd =
    liveSpotUsd > 1000 ? Math.round(liveSpotUsd) : Math.round(rootData?.spotUsd || 0);
  const topExpiries = (rootData?.expiries ?? []).slice(0, 4);
  const latestTag = formatRelativeLatestTag(rootData?.updatedAtUtc ?? null, isVi);

  const chartModel = useMemo(() => {
    const buckets = activeView?.buckets ?? [];
    if (buckets.length === 0) return null;

    const maxOi = Math.max(
      10,
      ...buckets.map((b) => Math.max(b.callOiBtc, b.putOiBtc))
    );
    // Round up nicely to readable ceiling
    const magnitude = Math.pow(10, Math.floor(Math.log10(maxOi)));
    const yMax = Math.ceil((maxOi * 1.12) / (magnitude / 2)) * (magnitude / 2);

    const W = 920;
    const H = 264;
    const PAD_L = 56;
    const PAD_R = 20;
    const PAD_T = 24;
    const PAD_B = 34;
    const plotW = W - PAD_L - PAD_R;
    const plotH = H - PAD_T - PAD_B;
    const slotW = plotW / Math.max(1, buckets.length);
    const barW = Math.max(4, Math.min(18, slotW * 0.34));
    const pairGap = Math.max(1.5, Math.min(4, slotW * 0.06));

    // Compute exact fractional X position of Spot across discrete strike buckets
    let spotX: number | null = null;
    if (spotUsd > 0 && buckets.length > 0) {
      if (spotUsd <= buckets[0].strike) {
        spotX = PAD_L + slotW * 0.15;
      } else if (spotUsd >= buckets[buckets.length - 1].strike) {
        spotX = PAD_L + (buckets.length - 0.15) * slotW;
      } else {
        for (let i = 0; i < buckets.length - 1; i++) {
          const s0 = buckets[i].strike;
          const s1 = buckets[i + 1].strike;
          if (spotUsd >= s0 && spotUsd <= s1) {
            const frac = (spotUsd - s0) / Math.max(1, s1 - s0);
            spotX = PAD_L + (i + 0.5 + frac) * slotW;
            break;
          }
        }
      }
    }

    return {
      W,
      H,
      PAD_L,
      PAD_R,
      PAD_T,
      PAD_B,
      plotW,
      plotH,
      slotW,
      barW,
      pairGap,
      yMax,
      spotX,
      yTicks: [0, 0.25, 0.5, 0.75, 1].map((f) => ({
        val: Math.round(yMax * f),
        y: PAD_T + plotH - f * plotH,
      })),
      buckets,
    };
  }, [activeView, spotUsd]);

  const hoveredBucket =
    hoverIdx !== null && activeView?.buckets?.[hoverIdx]
      ? activeView.buckets[hoverIdx]
      : null;

  const pctVsSpot = (px: number | null | undefined) => {
    if (!px || spotUsd <= 0) return null;
    return Number((((px - spotUsd) / spotUsd) * 100).toFixed(1));
  };

  const putWallDist = pctVsSpot(activeView?.putWall?.strike);
  const maxPainDist = pctVsSpot(activeView?.maxPainStrike);
  const callWallDist = pctVsSpot(activeView?.callWall?.strike);

  const handleAskAi = () => {
    if (!onAskAi || !activeView) return;
    const putStr = activeView.putWall
      ? `$${activeView.putWall.strike.toLocaleString('en-US')} (${activeView.putWall.oiBtc.toLocaleString('en-US')} BTC)`
      : '--';
    const mpStr = activeView.maxPainStrike
      ? `$${activeView.maxPainStrike.toLocaleString('en-US')}`
      : '--';
    const callStr = activeView.callWall
      ? `$${activeView.callWall.strike.toLocaleString('en-US')} (${activeView.callWall.oiBtc.toLocaleString('en-US')} BTC)`
      : '--';
    const expLabel =
      selectedExpiry === 'ALL' ? (isVi ? 'Tất cả kỳ hạn' : 'All Expiries') : selectedExpiry;

    onAskAi(
      isVi ? 'Tường Quyền Chọn Deribit (Strike Walls)' : 'Deribit Options Strike Walls',
      isVi
        ? `Phân tích Tường Quyền Chọn Deribit (${expLabel}) quanh Spot $${spotUsd.toLocaleString('en-US')}: Put Wall ${putStr}, Max Pain ${mpStr}, Call Wall ${callStr}, Put/Call OI Ratio ${activeView.putCallOiRatio.toFixed(2)}. Các tường OI này đóng vai trò hỗ trợ / kháng cự và nam châm hút giá thế nào trước đáo hạn?`
        : `Analyze Deribit Options Strike Walls (${expLabel}) around Spot $${spotUsd.toLocaleString('en-US')}: Put Wall ${putStr}, Max Pain ${mpStr}, Call Wall ${callStr}, P/C OI Ratio ${activeView.putCallOiRatio.toFixed(2)}. How do these gamma/OI walls act as floor support, overhead pinning, or expiration magnets?`,
      isVi
        ? [
            `Với Put Wall ${putStr} & Call Wall ${callStr}, vùng giá nào dễ giữ biên trước đáo hạn?`,
            `Mốc Max Pain ${mpStr} cách Spot ${maxPainDist != null ? `${maxPainDist >= 0 ? '+' : ''}${maxPainDist}%` : '--'} ảnh hưởng ra sao?`,
            'Cách kết hợp Put Wall với Tầng 2/Tầng 3 đặt lệnh Limit DCA an toàn',
          ]
        : [
            `Given Put Wall ${putStr} and Call Wall ${callStr}, where are dealer pinning ranges?`,
            `How strongly does Max Pain ${mpStr} act as a settlement magnet into expiry?`,
            'How to align DCA Limit bids with Put Wall support floors?',
          ],
      {
        route: '/derivatives',
        chartTitle: isVi
          ? 'Tường Quyền Chọn Theo Mức Giá (Deribit)'
          : 'Deribit Options OI Strike Walls',
        metricName: 'Put Wall / Max Pain / Call Wall',
        metricValue: `Put ${putStr} · Max Pain ${mpStr} · Call ${callStr}`,
        timeframe: selectedExpiry,
      }
    );
  };

  return (
    <SectionCard
      data-testid="options-strike-wall-section"
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          <Layers className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
          <span>
            {isVi
              ? 'Tường Quyền Chọn Theo Mức Giá (Deribit Options OI by Strike)'
              : 'Options Strike Walls (Deribit Options OI by Strike)'}
          </span>
          {latestTag && (
            <span
              data-testid="options-wall-latest-tag"
              title={latestTag.utcTooltip}
              className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-[var(--text-secondary)] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-md px-1.5 py-0.5 cursor-help whitespace-nowrap"
            >
              <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span>{latestTag.label}</span>
            </span>
          )}
        </span>
      }
      subtitle={
        isVi
          ? 'Theo dõi khối lượng hợp đồng Call & Put đang mở theo từng mức Strike trên Deribit để xác định vùng đỡ sàn (Put Wall), chặn trần (Call Wall) và điểm Max Pain đáo hạn.'
          : 'Inspect open Call & Put contract clustering by Strike on Deribit to locate Put support walls, Call ceiling resistance, and Max Pain settlement.'
      }
      onAskAi={onAskAi && activeView ? handleAskAi : undefined}
      askAiLabel={isVi ? 'Hỏi AI' : 'Ask AI'}
      action={
        <div className="flex flex-wrap items-center gap-1.5">
          {rootData?.source && (
            <TrafficLightBadge tone="info" showDot={false}>
              {rootData.source === 'okx_options_v5' ? 'OKX Options Live' : 'Deribit v2 Live'}
            </TrafficLightBadge>
          )}
          <button
            type="button"
            onClick={() => void loadStrikeWalls(selectedExpiry, true)}
            className="px-2 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
            <span>{isVi ? 'Làm mới' : 'Refresh'}</span>
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Expiry Pill Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            data-testid="options-expiry-pills"
            role="group"
            aria-label={isVi ? 'Bộ lọc kỳ hạn đáo hạn quyền chọn' : 'Options expiry filter'}
            className="inline-flex flex-wrap items-center gap-1.5"
          >
            <button
              type="button"
              data-testid="expiry-pill-ALL"
              aria-pressed={selectedExpiry === 'ALL'}
              onClick={() => handleSelectExpiry('ALL')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                selectedExpiry === 'ALL'
                  ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-xs'
                  : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isVi ? 'Tất cả' : 'All Expiries'}
            </button>
            {topExpiries.map((exp) => (
              <button
                key={exp.expiry}
                type="button"
                data-testid={`expiry-pill-${exp.expiry}`}
                aria-pressed={selectedExpiry === exp.expiry}
                onClick={() => handleSelectExpiry(exp.expiry)}
                title={`${exp.expiry}: ${exp.totalOiBtc.toLocaleString('en-US')} BTC Open Interest`}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border transition-colors cursor-pointer ${
                  selectedExpiry === exp.expiry
                    ? 'bg-[#2563EB] border-[#2563EB] text-white shadow-xs'
                    : 'bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {exp.expiry}{' '}
                <span className="opacity-75 font-normal">
                  ({exp.totalOiBtc.toLocaleString('en-US')})
                </span>
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-3 text-[10.5px] font-mono text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#f43f5e]" />
              Put OI
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-xs bg-[#10b981]" />
              Call OI
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#f5b800]" />
              Max Pain
            </span>
          </div>
        </div>

        {/* 3 Summary Institutional KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div
            data-testid="kpi-put-wall"
            className="rounded-xl border border-[#f43f5e]/35 bg-[#f43f5e]/[0.06] p-3.5"
          >
            <div className="text-[11px] font-bold text-[#e11d48] dark:text-[#fb7185]">
              {isVi ? 'Tường Put Đỡ Sàn (< Spot)' : 'Put Support Wall (< Spot)'}
            </div>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {activeView?.putWall
                  ? `$${activeView.putWall.strike.toLocaleString('en-US')}`
                  : '--'}
              </span>
              <span className="text-[11px] font-mono font-semibold text-[#e11d48] dark:text-[#fb7185] tabular-nums">
                {putWallDist != null ? `${putWallDist >= 0 ? '+' : ''}${putWallDist.toFixed(1)}%` : '--'}
              </span>
            </div>
            <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-1 tabular-nums">
              {activeView?.putWall
                ? `${activeView.putWall.oiBtc.toLocaleString('en-US')} BTC OI`
                : isVi
                  ? 'Đang tải dữ liệu Deribit...'
                  : 'Syncing Deribit OI...'}
            </div>
          </div>

          <div
            data-testid="kpi-max-pain"
            className="rounded-xl border border-[#f5b800]/40 bg-[#f5b800]/[0.07] p-3.5"
          >
            <div className="text-[11px] font-bold text-[#b45309] dark:text-[#f5b800]">
              {isVi ? 'Mốc Max Pain (Đáo Hạn)' : 'Max Pain Settlement'}
            </div>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {activeView?.maxPainStrike
                  ? `$${activeView.maxPainStrike.toLocaleString('en-US')}`
                  : '--'}
              </span>
              <span className="text-[11px] font-mono font-semibold text-[#b45309] dark:text-[#f5b800] tabular-nums">
                {maxPainDist != null ? `${maxPainDist >= 0 ? '+' : ''}${maxPainDist.toFixed(1)}%` : '--'}
              </span>
            </div>
            <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-1 tabular-nums">
              Put/Call OI: {activeView ? activeView.putCallOiRatio.toFixed(2) : '--'} ·{' '}
              {(
                (activeView?.totalCallOiBtc ?? 0) + (activeView?.totalPutOiBtc ?? 0)
              ).toLocaleString('en-US')}{' '}
              BTC
            </div>
          </div>

          <div
            data-testid="kpi-call-wall"
            className="rounded-xl border border-[#10b981]/35 bg-[#10b981]/[0.06] p-3.5"
          >
            <div className="text-[11px] font-bold text-[#059669] dark:text-[#10b981]">
              {isVi ? 'Tường Call Chặn Trần (> Spot)' : 'Call Resistance Wall (> Spot)'}
            </div>
            <div className="flex items-baseline justify-between gap-2 mt-1">
              <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                {activeView?.callWall
                  ? `$${activeView.callWall.strike.toLocaleString('en-US')}`
                  : '--'}
              </span>
              <span className="text-[11px] font-mono font-semibold text-[#059669] dark:text-[#10b981] tabular-nums">
                {callWallDist != null ? `${callWallDist >= 0 ? '+' : ''}${callWallDist.toFixed(1)}%` : '--'}
              </span>
            </div>
            <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-1 tabular-nums">
              {activeView?.callWall
                ? `${activeView.callWall.oiBtc.toLocaleString('en-US')} BTC OI`
                : isVi
                  ? 'Đang tải dữ liệu Deribit...'
                  : 'Syncing Deribit OI...'}
            </div>
          </div>
        </div>

        {/* Grouped Bar Chart with Spot Vertical Marker & Floating Cursor Tooltip */}
        {!chartModel ? (
          <div className="h-56 rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] flex items-center justify-center text-xs text-[var(--text-muted)]">
            {loading
              ? isVi
                ? 'Đang tải biểu đồ Tường Quyền Chọn Deribit...'
                : 'Loading Deribit Options Strike Walls...'
              : isVi
                ? 'Tạm thời chưa có dữ liệu OI theo Strike cho kỳ hạn này.'
                : 'Strike OI data temporarily unavailable for this expiry.'}
          </div>
        ) : (
          <div
            data-testid="options-strike-chart-container"
            className="relative rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {/* Floating Cursor-Tracking Tooltip */}
            {hoverIdx !== null && hoveredBucket && (() => {
              const pctX = ((hoverIdx + 0.5) / chartModel.buckets.length) * 100;
              const translateX = pctX > 72 ? '-92%' : pctX < 28 ? '-8%' : '-50%';
              const callPct = hoveredBucket.callOiBtc;
              const putPct = hoveredBucket.putOiBtc;
              const biasLabel =
                callPct > putPct * 1.15
                  ? isVi
                    ? 'Thiên Call (Kháng cự)'
                    : 'Call-Heavy (Resistance)'
                  : putPct > callPct * 1.15
                    ? isVi
                      ? 'Thiên Put (Hỗ trợ)'
                      : 'Put-Heavy (Support)'
                    : isVi
                      ? 'Cân bằng Call / Put'
                      : 'Balanced Put / Call';
              return (
                <div
                  data-testid="options-strike-tooltip"
                  role="status"
                  className="pointer-events-none absolute top-8 z-30 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2 shadow-xl text-[11px] font-mono tabular-nums whitespace-nowrap"
                  style={{
                    left: `${Math.max(8, Math.min(92, pctX))}%`,
                    transform: `translateX(${translateX})`,
                  }}
                >
                  <div className="font-bold text-[var(--text-primary)] mb-1">
                    Strike ${hoveredBucket.strike.toLocaleString('en-US')} (
                    {hoveredBucket.distFromSpotPct >= 0 ? '+' : ''}
                    {hoveredBucket.distFromSpotPct.toFixed(1)}%)
                  </div>
                  <div className="text-[#059669] dark:text-[#10b981]">
                    Call OI: <strong>{hoveredBucket.callOiBtc.toLocaleString('en-US')} BTC</strong>
                  </div>
                  <div className="text-[#e11d48] dark:text-[#fb7185]">
                    Put OI: <strong>{hoveredBucket.putOiBtc.toLocaleString('en-US')} BTC</strong>
                  </div>
                  <div className="text-[10.5px] font-sans font-semibold text-[var(--text-secondary)] mt-1 pt-1 border-t border-[var(--border-subtle)]">
                    {isVi ? 'Chênh lệch' : 'Skew'}: {biasLabel}
                  </div>
                </div>
              );
            })()}

            <svg
              viewBox={`0 0 ${chartModel.W} ${chartModel.H}`}
              className="w-full h-auto overflow-visible select-none"
              role="img"
              aria-label={
                isVi
                  ? 'Biểu đồ cột nhóm Call và Put OI theo mức Strike Deribit'
                  : 'Deribit grouped bar chart of Call vs Put Open Interest by strike'
              }
            >
              {/* Horizontal dashed gridlines + Y-axis labels */}
              {chartModel.yTicks.map((t, i) => (
                <g key={i}>
                  <line
                    x1={chartModel.PAD_L}
                    x2={chartModel.W - chartModel.PAD_R}
                    y1={t.y}
                    y2={t.y}
                    stroke="var(--border-card)"
                    strokeDasharray="3 4"
                    strokeWidth={1}
                  />
                  <text
                    x={chartModel.PAD_L - 8}
                    y={t.y + 3.5}
                    textAnchor="end"
                    className="fill-[var(--text-muted)] text-[10px] font-mono"
                  >
                    {t.val.toLocaleString('en-US')}
                  </text>
                </g>
              ))}

              {/* Spot vertical dashed marker */}
              {chartModel.spotX !== null && (
                <g>
                  <line
                    x1={chartModel.spotX}
                    x2={chartModel.spotX}
                    y1={chartModel.PAD_T - 4}
                    y2={chartModel.PAD_T + chartModel.plotH}
                    stroke="#FFFFFF"
                    strokeDasharray="4 3"
                    strokeWidth={2}
                    opacity={0.9}
                  />
                  <line
                    x1={chartModel.spotX}
                    x2={chartModel.spotX}
                    y1={chartModel.PAD_T - 4}
                    y2={chartModel.PAD_T + chartModel.plotH}
                    stroke="#2563EB"
                    strokeDasharray="4 3"
                    strokeWidth={1.2}
                    opacity={0.65}
                  />
                  <rect
                    x={Math.max(
                      chartModel.PAD_L,
                      Math.min(chartModel.W - chartModel.PAD_R - 92, chartModel.spotX - 46)
                    )}
                    y={4}
                    width={92}
                    height={17}
                    rx={5}
                    fill="#1e293b"
                    stroke="#94a3b8"
                    strokeWidth={0.8}
                  />
                  <text
                    x={Math.max(
                      chartModel.PAD_L + 46,
                      Math.min(chartModel.W - chartModel.PAD_R - 46, chartModel.spotX)
                    )}
                    y={15.5}
                    textAnchor="middle"
                    fill="#ffffff"
                    className="text-[9.5px] font-mono font-bold"
                  >
                    Spot ${spotUsd.toLocaleString('en-US')}
                  </text>
                </g>
              )}

              {/* Grouped Put & Call Bars per Strike */}
              {chartModel.buckets.map((b, idx) => {
                const centerX = chartModel.PAD_L + (idx + 0.5) * chartModel.slotW;
                const putH = Math.max(
                  b.putOiBtc > 0 ? 2 : 0,
                  (b.putOiBtc / chartModel.yMax) * chartModel.plotH
                );
                const callH = Math.max(
                  b.callOiBtc > 0 ? 2 : 0,
                  (b.callOiBtc / chartModel.yMax) * chartModel.plotH
                );
                const baseY = chartModel.PAD_T + chartModel.plotH;
                const isMaxPain = activeView?.maxPainStrike === b.strike;
                const isHovered = hoverIdx === idx;
                const labelStep = chartModel.buckets.length > 14 ? 2 : 1;
                const showXLabel = idx % labelStep === 0 || isMaxPain || idx === chartModel.buckets.length - 1;

                return (
                  <g
                    key={b.strike}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onClick={() => setHoverIdx(idx)}
                  >
                    {/* Invisible wider hover target */}
                    <rect
                      x={centerX - chartModel.slotW / 2}
                      y={chartModel.PAD_T}
                      width={chartModel.slotW}
                      height={chartModel.plotH + 22}
                      fill={isHovered ? 'var(--bg-subtle)' : 'transparent'}
                      opacity={isHovered ? 0.45 : 1}
                    />
                    {/* Put OI Bar (Left - Rose #f43f5e) */}
                    <rect
                      x={centerX - chartModel.pairGap / 2 - chartModel.barW}
                      y={baseY - putH}
                      width={chartModel.barW}
                      height={putH}
                      rx={2}
                      fill="#f43f5e"
                      opacity={isHovered ? 1 : 0.88}
                    />
                    {/* Call OI Bar (Right - Emerald #10b981) */}
                    <rect
                      x={centerX + chartModel.pairGap / 2}
                      y={baseY - callH}
                      width={chartModel.barW}
                      height={callH}
                      rx={2}
                      fill="#10b981"
                      opacity={isHovered ? 1 : 0.88}
                    />
                    {isMaxPain && (
                      <circle
                        cx={centerX}
                        cy={baseY + 4}
                        r={3}
                        fill="#f5b800"
                      />
                    )}
                    {showXLabel && (
                      <text
                        x={centerX}
                        y={baseY + 18}
                        textAnchor="middle"
                        className={`text-[10px] font-mono ${
                          isMaxPain
                            ? 'fill-[#b45309] dark:fill-[#f5b800] font-bold'
                            : 'fill-[var(--text-muted)]'
                        }`}
                      >
                        {formatStrikeShort(b.strike)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>
    </SectionCard>
  );
};

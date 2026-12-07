import React, { useMemo, useState } from 'react';
import {
  Activity,
  Award,
  CalendarClock,
  CheckCircle2,
  ShieldAlert,
  Target,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  LiveTrackRecordBundle,
  SettledTrackRecordRow,
  TrackRecordSignalTier,
} from '../../infrastructure/api/edgeQuantClient';
import {
  FormulaDisclosure,
  MetricKpiCard,
  SectionCard,
  TrafficLightBadge,
  type SignalTone,
} from '../../shared/ui/InstitutionalPrimitives';

interface LiveTrackRecordPanelProps {
  isVi: boolean;
  trackRecord: LiveTrackRecordBundle | null | undefined;
  loading: boolean;
  onSelectDate?: (dateUtc: string) => void;
}

type TrackFilterTab = 'all' | 'settled_7d' | 'accumulation' | 'bear_trap';

function fmtUsd(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

function fmtPct(n: number | null | undefined, digits = 2): string {
  if (n == null || !Number.isFinite(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

function tierMeta(tier: TrackRecordSignalTier, isVi: boolean): { label: string; tone: SignalTone } {
  switch (tier) {
    case 'STRONG_BUY':
      return { label: isVi ? 'Tích Lũy Mạnh' : 'Strong Buy', tone: 'positive' };
    case 'VALUE_DCA':
      return { label: isVi ? 'Mua Gom Giá Trị' : 'Value DCA', tone: 'info' };
    case 'STANDARD_DCA':
      return { label: isVi ? 'DCA Chuẩn' : 'Standard DCA', tone: 'neutral' };
    default:
      return { label: isVi ? 'Quan Sát / Hạ Tỷ Trọng' : 'Caution / Trim', tone: 'warning' };
  }
}

function mtmBadgeMeta(
  status: SettledTrackRecordRow['mtmStatus'],
  isVi: boolean
): { label: string; tone: SignalTone } {
  if (status === 'IN_CORE_BAND') {
    return { label: isVi ? 'TRONG DẢI [P15–P85]' : 'IN [P15–P85]', tone: 'positive' };
  }
  if (status === 'IN_TAIL_BAND') {
    return { label: isVi ? 'TRONG DẢI [P5–P95]' : 'IN [P5–P95]', tone: 'warning' };
  }
  return { label: isVi ? 'NGOÀI DẢI 90%' : 'OUTSIDE 90%', tone: 'negative' };
}

export const LiveTrackRecordPanel: React.FC<LiveTrackRecordPanelProps> = ({
  isVi,
  trackRecord,
  loading,
  onSelectDate,
}) => {
  const [filterTab, setFilterTab] = useState<TrackFilterTab>('all');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const summary = trackRecord?.summary ?? null;
  const rowsDesc = trackRecord?.rows ?? [];
  const bearTraps = trackRecord?.bearTrapEvents ?? [];
  const signalPerformance = trackRecord?.signalPerformance ?? [];

  // Ascending chronological series for SVG probability-cone chart (cap at latest 45 sessions)
  const chartRows = useMemo(() => {
    const asc = [...rowsDesc].sort((a, b) => a.index - b.index);
    return asc.slice(-45);
  }, [rowsDesc]);

  const activeChartIdx = hoverIdx !== null && hoverIdx < chartRows.length
    ? hoverIdx
    : chartRows.length > 0
    ? chartRows.length - 1
    : null;
  const activeChartRow = activeChartIdx !== null ? chartRows[activeChartIdx] : null;

  const filteredRows = useMemo(() => {
    if (filterTab === 'settled_7d') {
      return rowsDesc.filter((r) => r.return7dPct !== null);
    }
    if (filterTab === 'accumulation') {
      return rowsDesc.filter((r) => r.confluenceScore >= 60);
    }
    return rowsDesc;
  }, [rowsDesc, filterTab]);

  // SVG chart geometry
  const chartGeom = useMemo(() => {
    if (chartRows.length === 0) return null;
    const width = 880;
    const height = 290;
    const padL = 66;
    const padR = 24;
    const padT = 22;
    const padB = 34;
    const innerW = width - padL - padR;
    const innerH = height - padT - padB;

    const allPrices: number[] = [];
    if (summary?.liveSpotUsd && summary.liveSpotUsd > 1000) {
      allPrices.push(summary.liveSpotUsd);
    }
    for (const r of chartRows) {
      allPrices.push(r.entryPrice, r.quantiles30D.p5, r.quantiles30D.p95);
      if (r.settled7dPrice) allPrices.push(r.settled7dPrice);
      if (r.settled30dPrice) allPrices.push(r.settled30dPrice);
    }
    const rawMin = Math.min(...allPrices);
    const rawMax = Math.max(...allPrices);
    const span = Math.max(1000, rawMax - rawMin);
    const minY = rawMin - span * 0.06;
    const maxY = rawMax + span * 0.06;

    const xAt = (i: number) => {
      if (chartRows.length === 1) return padL + innerW / 2;
      return padL + (i / (chartRows.length - 1)) * innerW;
    };
    const yAt = (price: number) =>
      padT + ((maxY - price) / Math.max(1, maxY - minY)) * innerH;

    const buildBandPolygon = (
      upper: (r: SettledTrackRecordRow) => number,
      lower: (r: SettledTrackRecordRow) => number
    ) => {
      if (chartRows.length === 1) {
        const cx = xAt(0);
        const half = 48;
        const r = chartRows[0];
        const yTop = yAt(upper(r));
        const yBot = yAt(lower(r));
        return `${cx - half},${yTop} ${cx + half},${yTop} ${cx + half},${yBot} ${cx - half},${yBot}`;
      }
      const topPts = chartRows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(upper(r)).toFixed(1)}`);
      const botPts = [...chartRows]
        .reverse()
        .map((r, revI) => {
          const i = chartRows.length - 1 - revI;
          return `${xAt(i).toFixed(1)},${yAt(lower(r)).toFixed(1)}`;
        });
      return [...topPts, ...botPts].join(' ');
    };

    const p5p95Poly = buildBandPolygon((r) => r.quantiles30D.p95, (r) => r.quantiles30D.p5);
    const p15p85Poly = buildBandPolygon((r) => r.quantiles30D.p85, (r) => r.quantiles30D.p15);
    const entryLine = chartRows
      .map((r, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(r.entryPrice).toFixed(1)}`)
      .join(' ');

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((frac) => {
      const val = maxY - frac * (maxY - minY);
      return { y: padT + frac * innerH, val };
    });

    const xTickStep = Math.max(1, Math.ceil(chartRows.length / 6));
    const xTicks = chartRows
      .map((r, i) => ({ i, x: xAt(i), label: r.dateUtc.slice(5) }))
      .filter((_, idx) => idx === 0 || idx === chartRows.length - 1 || idx % xTickStep === 0);

    const liveSpotY = summary?.liveSpotUsd ? yAt(summary.liveSpotUsd) : null;

    return {
      width,
      height,
      padL,
      padR,
      padT,
      padB,
      innerW,
      innerH,
      xAt,
      yAt,
      p5p95Poly,
      p15p85Poly,
      entryLine,
      yTicks,
      xTicks,
      liveSpotY,
    };
  }, [chartRows, summary?.liveSpotUsd]);

  const accumPerf = signalPerformance.find((p) => p.tierId === 'ALL_ACCUMULATION') ?? null;

  return (
    <div className="space-y-5" data-testid="live-track-record-panel">
      {/* Section Header + 4-Card Live Proof-of-Alpha Scorecard */}
      <SectionCard
        title={
          <span className="inline-flex items-center gap-2">
            <Award className="w-4 h-4 text-[#16865C]" aria-hidden="true" />
            <span>
              {isVi
                ? 'Bảng Thành Tích Thực Chiến Minh Bạch (Live Proof-of-Alpha)'
                : 'Live Proof-of-Alpha Track Record (Realized Out-of-Sample Settlements)'}
            </span>
          </span>
        }
        subtitle={
          isVi
            ? 'Tự động đối chiếu toàn bộ các dự báo đã niêm phong SHA-256 trên Cloudflare D1 với giá thị trường thực tế tại T+7D, T+30D, T+90D và thời gian thực (Live MTM) — tuyệt đối không sửa lịch sử, không nội suy kết quả chưa đáo hạn.'
            : 'Automatically settles every SHA-256 sealed D1 forecast against actual market closes at T+7D, T+30D, T+90D, and real-time Mark-to-Market (MTM) — zero retroactive edits, zero fabricated immature windows.'
        }
        action={
          summary ? (
            <TrafficLightBadge tone="positive">
              {isVi
                ? `Spot MTM ${fmtUsd(summary.liveSpotUsd)} · ${summary.asOfDateUtc}`
                : `MTM Spot ${fmtUsd(summary.liveSpotUsd)} · ${summary.asOfDateUtc}`}
            </TrafficLightBadge>
          ) : undefined
        }
      >
        {!summary ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            {loading
              ? isVi
                ? 'Đang tính toán đối soát thực chiến từ sổ cái Cloudflare D1...'
                : 'Computing live out-of-sample settlements from Cloudflare D1...'
              : isVi
              ? 'Chưa có dữ liệu đối soát thực chiến từ API.'
              : 'Live track record payload unavailable.'}
          </div>
        ) : (
          <div className="space-y-5">
            {/* 4 Scorecard KPI Tiles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              <MetricKpiCard
                label={isVi ? 'Đã Tất Toán Thực Tế T+7D' : 'Matured T+7D Settlements'}
                value={
                  summary.settled7dCount > 0
                    ? `${summary.settled7dCount} / ${summary.totalSealedEntries}`
                    : `0 / ${summary.totalSealedEntries}`
                }
                delta={
                  summary.settled7dCount > 0
                    ? `${isVi ? 'Lãi TB 7D' : 'Avg 7D'}: ${fmtPct(summary.avgReturn7dPct)} · ${isVi ? 'Dải 90%' : 'P5–P95'}: ${summary.hitRate7dInP5P95Pct ?? 0}%`
                    : isVi
                    ? 'Đang chờ tròn 7 ngày'
                    : 'Awaiting 7D maturity'
                }
                tone={
                  summary.settled7dCount > 0 && (summary.hitRate7dInP5P95Pct ?? 0) >= 80
                    ? 'positive'
                    : 'info'
                }
                badgeText={
                  summary.settled7dCount > 0
                    ? isVi
                      ? `Trúng P15–P85: ${summary.hitRate7dInP15P85Pct ?? 0}%`
                      : `P15–P85 Hit: ${summary.hitRate7dInP15P85Pct ?? 0}%`
                    : isVi
                    ? 'Chưa đáo hạn 7D'
                    : 'Pending 7D'
                }
                plainExplanation={
                  isVi
                    ? 'Số phiên đã khóa SHA-256 trôi qua đủ 7 ngày và được đối soát với giá đóng cửa thực tế trên D1.'
                    : 'Sealed SHA-256 sessions matured past 7 days and settled against realized D1 close prices.'
                }
              />

              <MetricKpiCard
                label={isVi ? 'Tất Toán Chuẩn T+30D' : 'Official T+30D Maturity'}
                value={
                  summary.settled30dCount > 0
                    ? `${summary.settled30dCount} ${isVi ? 'phiên' : 'settled'}`
                    : summary.daysUntilNext30dSettlement !== null
                    ? isVi
                      ? `Còn ${summary.daysUntilNext30dSettlement} ngày`
                      : `${summary.daysUntilNext30dSettlement}d left`
                    : '0'
                }
                delta={
                  summary.settled30dCount > 0
                    ? `${isVi ? 'Lãi TB 30D' : 'Avg 30D'}: ${fmtPct(summary.avgReturn30dPct)} · P15–P85: ${summary.hitRate30dInP15P85Pct ?? 0}%`
                    : summary.next30dSettlementDateUtc
                    ? `${isVi ? 'Mở khóa đầu tiên' : 'First maturity'}: ${summary.next30dSettlementDateUtc}`
                    : undefined
                }
                tone={summary.settled30dCount > 0 ? 'positive' : 'info'}
                badgeText={
                  summary.settled30dCount > 0
                    ? isVi
                      ? 'Đã có dữ liệu OOS 30D'
                      : '30D OOS Live'
                    : isVi
                    ? 'Trung thực chờ 30D'
                    : 'Zero Look-Ahead'
                }
                plainExplanation={
                  isVi
                    ? summary.settled30dCount > 0
                      ? 'Phiên đầu tiên đã tròn 30 ngày kể từ lúc niêm phong và được chấm điểm dải dự báo.'
                      : `Phiên #1 niêm phong ngày ${summary.firstSealedDateUtc ?? '—'} sẽ tự động tất toán chuẩn 30 ngày vào ${summary.next30dSettlementDateUtc ?? '—'}.`
                    : summary.settled30dCount > 0
                    ? 'Sealed sessions have officially matured past 30 calendar days.'
                    : `Entry #1 sealed on ${summary.firstSealedDateUtc ?? '—'} officially matures on ${summary.next30dSettlementDateUtc ?? '—'}.`
                }
              />

              <MetricKpiCard
                label={isVi ? 'Độ Phủ Nón Xác Suất (Live MTM)' : 'Live MTM Cone Coverage'}
                value={
                  summary.mtmInP15P85Pct !== null ? `${summary.mtmInP15P85Pct.toFixed(1)}%` : '—'
                }
                delta={
                  summary.mtmInP5P95Pct !== null
                    ? `[P5–P95]: ${summary.mtmInP5P95Pct.toFixed(1)}% · MTM TB: ${fmtPct(summary.avgMtmReturnPct)}`
                    : undefined
                }
                tone={
                  (summary.mtmInP15P85Pct ?? 0) >= 65
                    ? 'positive'
                    : (summary.mtmInP5P95Pct ?? 0) >= 85
                    ? 'warning'
                    : 'negative'
                }
                badgeText={
                  isVi
                    ? `${summary.mtmEvaluatedCount} phiên đang theo dõi`
                    : `${summary.mtmEvaluatedCount} tracked`
                }
                plainExplanation={
                  isVi
                    ? 'Tỷ lệ các phiên đã khóa mà giá BTC hiện tại đang nằm gọn trong dải lõi 30D [P15–P85] và dải rộng [P5–P95].'
                    : 'Share of sealed sessions whose pre-committed 30D [P15–P85] core band currently contains live BTC Spot.'
                }
              />

              <MetricKpiCard
                label={isVi ? 'Hiệu Suất Tín Hiệu Mua Gom (≥ 60)' : 'Accumulation Signal Perf (≥ 60)'}
                value={
                  accumPerf
                    ? accumPerf.avgReturn7dPct !== null
                      ? fmtPct(accumPerf.avgReturn7dPct)
                      : fmtPct(accumPerf.avgMtmReturnPct)
                    : '—'
                }
                delta={
                  accumPerf
                    ? `${accumPerf.totalSignals} ${isVi ? 'tín hiệu' : 'signals'} · ${
                        accumPerf.settled7dCount > 0
                          ? `Win 7D: ${accumPerf.winRate7dPct ?? 0}% (${accumPerf.settled7dCount})`
                          : `MTM Win: ${accumPerf.mtmWinRatePct ?? 0}%`
                      }`
                    : undefined
                }
                tone={
                  accumPerf &&
                  ((accumPerf.avgReturn7dPct ?? accumPerf.avgMtmReturnPct ?? 0) >= 0)
                    ? 'positive'
                    : 'warning'
                }
                badgeText={
                  accumPerf && accumPerf.settled7dCount > 0
                    ? isVi
                      ? 'Thực tế T+7D'
                      : 'Realized T+7D'
                    : 'Live MTM'
                }
                plainExplanation={
                  isVi
                    ? 'Lợi nhuận thực tế trung bình khi hành động theo các phiên có Điểm Hội Tụ ≥ 60 (Mua Gom Giá Trị & Tích Lũy Mạnh).'
                    : 'Realized average return across sealed sessions with Confluence Score ≥ 60 (Value DCA & Strong Buy).'
                }
              />
            </div>

            {/* Signal Tier Breakdown Strip */}
            {signalPerformance.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {signalPerformance.map((tier) => {
                  const primaryRet = tier.avgReturn30dPct ?? tier.avgReturn7dPct ?? tier.avgMtmReturnPct;
                  const primaryHorizon =
                    tier.avgReturn30dPct !== null
                      ? 'T+30D'
                      : tier.avgReturn7dPct !== null
                      ? 'T+7D'
                      : 'MTM';
                  const isPos = primaryRet !== null && primaryRet >= 0;
                  return (
                    <div
                      key={tier.tierId}
                      className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3 flex flex-col justify-between gap-2"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-1.5">
                        <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                          {isVi ? tier.labelVi : tier.labelEn}
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--bg-subtle)] text-[var(--text-muted)] whitespace-nowrap shrink-0">
                          {tier.ruleLabel}
                        </span>
                      </div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span
                          className={`text-base font-mono font-bold tabular-nums ${
                            primaryRet === null
                              ? 'text-[var(--text-muted)]'
                              : isPos
                              ? 'text-[#16865C] dark:text-emerald-400'
                              : 'text-[#DC5757] dark:text-rose-400'
                          }`}
                        >
                          {primaryRet !== null ? fmtPct(primaryRet) : '—'}
                        </span>
                        <span className="text-[11px] font-mono text-[var(--text-muted)]">
                          {tier.totalSignals} {isVi ? 'phiên' : 'sigs'} · {primaryHorizon}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] flex items-center justify-between gap-2 border-t border-[var(--border-card)] pt-1.5">
                        <span>
                          7D: <strong className="font-mono">{fmtPct(tier.avgReturn7dPct, 1)}</strong>{' '}
                          ({tier.settled7dCount})
                        </span>
                        <span>
                          MTM: <strong className="font-mono">{fmtPct(tier.avgMtmReturnPct, 1)}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Interactive SVG Chart: Pre-Committed SHA-256 Probability Cone vs Realized Prices */}
            {chartGeom && (
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                      <Target className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                      <span>
                        {isVi
                          ? 'Nón Xác Suất Đã Khóa (SHA-256) vs Giá Thực Tế T+7D / Live Spot'
                          : 'Pre-Committed SHA-256 30D Probability Cone vs Realized Prices'}
                      </span>
                    </h3>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {isVi
                        ? 'Di chuột hoặc chạm vào từng phiên để đối chiếu dải dự báo đã niêm phong với giá thị trường thực tế.'
                        : 'Hover or tap any sealed session to compare its pre-committed Student-t quantile cone against realized prices.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-3 h-2 rounded-xs bg-[#2563EB]/15 border border-[#2563EB]/30" />
                      <span>30D [P5–P95]</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-3 h-2 rounded-xs bg-[#2563EB]/30 border border-[#2563EB]/50" />
                      <span>30D [P15–P85]</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" />
                      <span>{isVi ? 'Giá khóa' : 'Sealed Spot'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#16865C] ring-2 ring-[#16865C]/25" />
                      <span>{isVi ? 'Thực tế T+7D' : 'Settled T+7D'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-4 border-t-2 border-dashed border-[#D97706]" />
                      <span>{isVi ? 'Spot hiện tại' : 'Live Spot'}</span>
                    </span>
                  </div>
                </div>

                {/* Live Hover Inspector Strip */}
                {activeChartRow && (
                  <div className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] px-3 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 font-mono">
                      <span className="font-bold text-[#2563EB]">#{activeChartRow.index}</span>
                      <span className="font-bold text-[var(--text-primary)]">{activeChartRow.dateUtc}</span>
                      <span className="text-[var(--text-muted)]">
                        {isVi ? 'Điểm' : 'Score'}:{' '}
                        <strong className="text-[var(--text-primary)]">
                          {activeChartRow.confluenceScore.toFixed(1)}
                        </strong>
                      </span>
                      <span className="text-[var(--text-muted)]">
                        {isVi ? 'Giá khóa' : 'Entry'}:{' '}
                        <strong className="text-[var(--text-primary)]">
                          {fmtUsd(activeChartRow.entryPrice)}
                        </strong>
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono">
                      <span className="text-[var(--text-secondary)]">
                        30D [P15–P85]:{' '}
                        <strong>
                          {fmtUsd(activeChartRow.quantiles30D.p15)}–{fmtUsd(activeChartRow.quantiles30D.p85)}
                        </strong>
                      </span>
                      {activeChartRow.settled7dPrice !== null ? (
                        <span
                          className={
                            (activeChartRow.return7dPct ?? 0) >= 0
                              ? 'text-[#16865C] dark:text-emerald-400 font-bold'
                              : 'text-[#DC5757] dark:text-rose-400 font-bold'
                          }
                        >
                          T+7D: {fmtUsd(activeChartRow.settled7dPrice)} ({fmtPct(activeChartRow.return7dPct)})
                        </span>
                      ) : (
                        <span className="text-[var(--text-muted)]">
                          T+7D: {isVi ? `còn ${activeChartRow.daysRemaining7d}d` : `${activeChartRow.daysRemaining7d}d left`}
                        </span>
                      )}
                      <span
                        className={
                          activeChartRow.mtmReturnPct >= 0
                            ? 'text-[#16865C] dark:text-emerald-400 font-bold'
                            : 'text-[#DC5757] dark:text-rose-400 font-bold'
                        }
                      >
                        MTM: {fmtPct(activeChartRow.mtmReturnPct)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="w-full overflow-hidden">
                  <svg
                    viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                    role="img"
                    aria-label={
                      isVi
                        ? 'Biểu đồ đối chiếu dải dự báo 30 ngày đã khóa SHA-256 với giá thực tế T+7D và Spot hiện tại'
                        : 'SHA-256 sealed 30D forecast quantile cone compared with T+7D settled and live BTC Spot prices'
                    }
                    className="w-full h-auto block select-none"
                    onMouseLeave={() => setHoverIdx(null)}
                  >
                    {/* Horizontal grid lines + Y-axis labels */}
                    {chartGeom.yTicks.map((t, idx) => (
                      <g key={idx}>
                        <line
                          x1={chartGeom.padL}
                          x2={chartGeom.width - chartGeom.padR}
                          y1={t.y}
                          y2={t.y}
                          stroke="currentColor"
                          strokeOpacity={0.09}
                          strokeDasharray="3 3"
                        />
                        <text
                          x={chartGeom.padL - 8}
                          y={t.y + 4}
                          textAnchor="end"
                          fontSize="10"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                          fill="var(--text-muted)"
                        >
                          ${Math.round(t.val / 1000)}k
                        </text>
                      </g>
                    ))}

                    {/* Outer 90% [P5-P95] Student-t envelope */}
                    <polygon
                      points={chartGeom.p5p95Poly}
                      fill="#2563EB"
                      fillOpacity={0.1}
                      stroke="#2563EB"
                      strokeOpacity={0.22}
                      strokeWidth={1}
                    />

                    {/* Inner 70% [P15-P85] core envelope */}
                    <polygon
                      points={chartGeom.p15p85Poly}
                      fill="#2563EB"
                      fillOpacity={0.18}
                      stroke="#2563EB"
                      strokeOpacity={0.42}
                      strokeWidth={1}
                    />

                    {/* Live Spot horizontal reference line */}
                    {chartGeom.liveSpotY !== null && (
                      <g>
                        <line
                          x1={chartGeom.padL}
                          x2={chartGeom.width - chartGeom.padR}
                          y1={chartGeom.liveSpotY}
                          y2={chartGeom.liveSpotY}
                          stroke="#D97706"
                          strokeWidth={1.5}
                          strokeDasharray="6 4"
                        />
                        <rect
                          x={chartGeom.width - chartGeom.padR - 108}
                          y={Math.max(chartGeom.padT, chartGeom.liveSpotY - 19)}
                          width={106}
                          height={16}
                          rx={4}
                          fill="#D97706"
                        />
                        <text
                          x={chartGeom.width - chartGeom.padR - 55}
                          y={Math.max(chartGeom.padT + 11, chartGeom.liveSpotY - 8)}
                          textAnchor="middle"
                          fontSize="9.5"
                          fontWeight="700"
                          fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                          fill="#FFFFFF"
                        >
                          LIVE {fmtUsd(summary.liveSpotUsd)}
                        </text>
                      </g>
                    )}

                    {/* Sealed Entry Spot Polyline */}
                    <path
                      d={chartGeom.entryLine}
                      fill="none"
                      stroke="#2563EB"
                      strokeWidth={2.2}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                    />

                    {/* Active vertical hover crosshair */}
                    {activeChartIdx !== null && (
                      <line
                        x1={chartGeom.xAt(activeChartIdx)}
                        x2={chartGeom.xAt(activeChartIdx)}
                        y1={chartGeom.padT}
                        y2={chartGeom.height - chartGeom.padB}
                        stroke="#2563EB"
                        strokeOpacity={0.35}
                        strokeDasharray="3 3"
                      />
                    )}

                    {/* Per-session markers: Entry spot, T+7D settled dot, T+30D settled ring */}
                    {chartRows.map((row, i) => {
                      const cx = chartGeom.xAt(i);
                      const cyEntry = chartGeom.yAt(row.entryPrice);
                      const isActive = activeChartIdx === i;
                      const cy7d = row.settled7dPrice !== null ? chartGeom.yAt(row.settled7dPrice) : null;
                      const cy30d = row.settled30dPrice !== null ? chartGeom.yAt(row.settled30dPrice) : null;
                      const dot7Color = row.in30dP15P85At7d
                        ? '#16865C'
                        : row.in30dP5P95At7d
                        ? '#D97706'
                        : '#DC5757';

                      return (
                        <g key={row.index}>
                          {/* Connector from entry to realized T+7D */}
                          {cy7d !== null && (
                            <line
                              x1={cx}
                              x2={cx}
                              y1={cyEntry}
                              y2={cy7d}
                              stroke={dot7Color}
                              strokeOpacity={0.45}
                              strokeWidth={1.4}
                            />
                          )}
                          {/* Entry spot dot */}
                          <circle
                            cx={cx}
                            cy={cyEntry}
                            r={isActive ? 5 : 3.5}
                            fill="#2563EB"
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                          {/* Realized T+7D settled dot */}
                          {cy7d !== null && (
                            <circle
                              cx={cx}
                              cy={cy7d}
                              r={isActive ? 5.5 : 4}
                              fill={dot7Color}
                              stroke="#FFFFFF"
                              strokeWidth={1.5}
                            />
                          )}
                          {/* Realized T+30D settled outer halo */}
                          {cy30d !== null && (
                            <circle
                              cx={cx}
                              cy={cy30d}
                              r={6.5}
                              fill="none"
                              stroke="#16865C"
                              strokeWidth={2}
                            />
                          )}
                          {/* Invisible wide hover/click hit zone */}
                          <rect
                            x={cx - Math.max(12, chartGeom.innerW / Math.max(2, chartRows.length * 2))}
                            y={chartGeom.padT}
                            width={Math.max(24, chartGeom.innerW / Math.max(1, chartRows.length))}
                            height={chartGeom.innerH}
                            fill="transparent"
                            className="cursor-pointer"
                            onMouseEnter={() => setHoverIdx(i)}
                            onClick={() => {
                              setHoverIdx(i);
                              onSelectDate?.(row.dateUtc);
                            }}
                          />
                        </g>
                      );
                    })}

                    {/* X-axis UTC date ticks */}
                    {chartGeom.xTicks.map((t) => (
                      <text
                        key={t.i}
                        x={t.x}
                        y={chartGeom.height - 10}
                        textAnchor="middle"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                        fill="var(--text-muted)"
                      >
                        {t.label}
                      </text>
                    ))}
                  </svg>
                </div>
              </div>
            )}

            {/* Filterable Signal Track Record Table */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={isVi ? 'Bộ lọc bảng thành tích' : 'Track record filters'}>
                  {(
                    [
                      {
                        id: 'all' as TrackFilterTab,
                        label: isVi ? `Tất cả phiên (${rowsDesc.length})` : `All Sealed (${rowsDesc.length})`,
                      },
                      {
                        id: 'settled_7d' as TrackFilterTab,
                        label: isVi
                          ? `Đã tất toán T+7D (${summary.settled7dCount})`
                          : `Settled T+7D (${summary.settled7dCount})`,
                      },
                      {
                        id: 'accumulation' as TrackFilterTab,
                        label: isVi
                          ? `Tín hiệu Mua Gom ≥ 60 (${accumPerf?.totalSignals ?? 0})`
                          : `Accumulation ≥ 60 (${accumPerf?.totalSignals ?? 0})`,
                      },
                      {
                        id: 'bear_trap' as TrackFilterTab,
                        label: isVi
                          ? `Bẫy Giảm Bear-Trap (${bearTraps.length})`
                          : `Bear-Trap Alerts (${bearTraps.length})`,
                      },
                    ] as const
                  ).map((tab) => {
                    const active = filterTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setFilterTab(tab.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#2563EB] text-white shadow-xs'
                            : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-card)] hover:border-[#2563EB]/40'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                {summary.next30dSettlementDateUtc && summary.settled30dCount === 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                    <CalendarClock className="w-3.5 h-3.5 text-[#2563EB]" aria-hidden="true" />
                    <span>
                      {isVi
                        ? `Mốc tất toán 30D đầu tiên: ${summary.next30dSettlementDateUtc} (còn ${summary.daysUntilNext30dSettlement} ngày)`
                        : `First 30D maturity: ${summary.next30dSettlementDateUtc} (${summary.daysUntilNext30dSettlement}d remaining)`}
                    </span>
                  </span>
                )}
              </div>

              {filterTab === 'bear_trap' ? (
                bearTraps.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-card)] bg-[var(--bg-elevated)]/50 p-6 text-center space-y-1.5">
                    <ShieldAlert className="w-5 h-5 mx-auto text-[#2563EB]" aria-hidden="true" />
                    <div className="text-xs font-bold text-[var(--text-primary)]">
                      {isVi
                        ? 'Chưa có sự kiện Bẫy Giảm (Bear-Trap) nào kích hoạt trong sổ cái D1'
                        : 'No Bear-Trap Shock Events Logged in D1 Yet'}
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)] max-w-xl mx-auto">
                      {isVi
                        ? 'Bộ lọc Bear-Trap chỉ tự động ghi nhận khi BTC giảm sốc ≥ 3% trong 1 giờ kèm Funding Rate âm sâu trong lúc cấu trúc chu kỳ vẫn an toàn. Không tạo dữ liệu giả lập.'
                        : 'Bear-Trap alerts only fire automatically on genuine ≥ 3% 1H flushes paired with negative funding while macro fundamentals hold intact. Zero synthetic events are injected.'}
                    </p>
                  </div>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label={isVi ? 'Bảng đối soát sự kiện Bear-Trap' : 'Bear-Trap settlement table'}
                    className="quant-table-wrapper"
                  >
                    <table className="text-xs text-left">
                      <thead>
                        <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                          <th className="py-2.5 px-3">{isVi ? 'Ngày UTC' : 'UTC Date'}</th>
                          <th className="py-2.5 px-3">{isVi ? 'Nhóm' : 'Category'}</th>
                          <th className="py-2.5 px-3">{isVi ? 'Sự Kiện' : 'Event Headline'}</th>
                          <th className="py-2.5 px-3 text-right">{isVi ? 'Giá Lúc Sốc' : 'Event Spot'}</th>
                          <th className="py-2.5 px-3 text-right">1H Drop</th>
                          <th className="py-2.5 px-3 text-right">T+7D</th>
                          <th className="py-2.5 px-3 text-right">T+30D</th>
                          <th className="py-2.5 px-3 text-right">Live MTM</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-card)]">
                        {bearTraps.map((ev) => (
                          <tr key={ev.id} className="hover:bg-[var(--bg-elevated)]/70">
                            <td className="py-2.5 px-3 font-mono font-bold whitespace-nowrap">{ev.dateUtc}</td>
                            <td className="py-2.5 px-3">
                              <TrafficLightBadge tone="warning" showDot={false}>
                                {ev.category}
                              </TrafficLightBadge>
                            </td>
                            <td className="py-2.5 px-3 max-w-[260px] truncate text-[var(--text-primary)]" title={ev.headline}>
                              {ev.headline}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                              {fmtUsd(ev.entryPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#DC5757]">
                              {fmtPct(ev.pctChange1h, 1)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                              {ev.return7dPct !== null ? (
                                <span className={ev.return7dPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}>
                                  {fmtPct(ev.return7dPct)}
                                </span>
                              ) : (
                                <span className="text-[var(--text-muted)]">
                                  {isVi ? 'Chờ 7D' : 'Pending'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                              {ev.return30dPct !== null ? (
                                <span className={ev.return30dPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}>
                                  {fmtPct(ev.return30dPct)}
                                </span>
                              ) : (
                                <span className="text-[var(--text-muted)]">
                                  {isVi ? 'Chờ 30D' : 'Pending'}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                              <span className={ev.mtmReturnPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}>
                                {fmtPct(ev.mtmReturnPct)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label={isVi ? 'Bảng thành tích đối soát thực chiến' : 'Live track record settlement table'}
                  className="quant-table-wrapper"
                >
                  <table className="text-xs text-left">
                    <thead>
                      <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                        <th className="py-2.5 px-3">#</th>
                        <th className="py-2.5 px-3">{isVi ? 'Ngày Khóa' : 'Sealed Date'}</th>
                        <th className="py-2.5 px-3">{isVi ? 'Điểm & Tín Hiệu' : 'Signal & Score'}</th>
                        <th className="py-2.5 px-3 text-right">{isVi ? 'Giá Khóa' : 'Entry Spot'}</th>
                        <th className="py-2.5 px-3 text-right">30D [P15–P85]</th>
                        <th className="py-2.5 px-3 text-right">{isVi ? 'Thực Tế T+7D' : 'Realized T+7D'}</th>
                        <th className="py-2.5 px-3 text-right">{isVi ? 'Thực Tế T+30D' : 'Realized T+30D'}</th>
                        <th className="py-2.5 px-3 text-right">Live MTM</th>
                        <th className="py-2.5 px-3 text-center">{isVi ? 'Kiểm Định Dải' : 'Cone Audit'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-card)]">
                      {filteredRows.map((row) => {
                        const tMeta = tierMeta(row.signalTier, isVi);
                        const bandMeta = mtmBadgeMeta(row.mtmStatus, isVi);
                        return (
                          <tr
                            key={row.index}
                            onClick={() => onSelectDate?.(row.dateUtc)}
                            className="cursor-pointer hover:bg-[var(--bg-elevated)]/70 transition-colors"
                          >
                            <th className="py-2.5 px-3 font-mono text-[var(--text-muted)]">#{row.index}</th>
                            <td className="py-2.5 px-3 font-mono font-bold text-[var(--text-primary)] whitespace-nowrap">
                              <div>{row.dateUtc}</div>
                              <div className="text-[10px] font-normal text-[var(--text-muted)]">
                                {isVi ? `Đã qua ${row.daysElapsed}d` : `T+${row.daysElapsed}d`}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <span className="font-mono font-bold text-[#2563EB] tabular-nums">
                                  {row.confluenceScore.toFixed(1)}
                                </span>
                                <TrafficLightBadge tone={tMeta.tone} showDot={false}>
                                  {tMeta.label}
                                </TrafficLightBadge>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                              {fmtUsd(row.entryPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                              {fmtUsd(row.quantiles30D.p15)}–{fmtUsd(row.quantiles30D.p85)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {row.settled7dPrice !== null && row.return7dPct !== null ? (
                                <div>
                                  <span
                                    className={`font-bold inline-flex items-center gap-0.5 ${
                                      row.return7dPct >= 0
                                        ? 'text-[#16865C] dark:text-emerald-400'
                                        : 'text-[#DC5757] dark:text-rose-400'
                                    }`}
                                  >
                                    {row.return7dPct >= 0 ? (
                                      <TrendingUp className="w-3 h-3" aria-hidden="true" />
                                    ) : (
                                      <TrendingDown className="w-3 h-3" aria-hidden="true" />
                                    )}
                                    {fmtPct(row.return7dPct)}
                                  </span>
                                  <div className="text-[10px] text-[var(--text-muted)]">
                                    {fmtUsd(row.settled7dPrice)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  {isVi ? `Còn ${row.daysRemaining7d}d` : `${row.daysRemaining7d}d left`}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {row.settled30dPrice !== null && row.return30dPct !== null ? (
                                <div>
                                  <span
                                    className={`font-bold ${
                                      row.return30dPct >= 0
                                        ? 'text-[#16865C] dark:text-emerald-400'
                                        : 'text-[#DC5757] dark:text-rose-400'
                                    }`}
                                  >
                                    {fmtPct(row.return30dPct)}
                                  </span>
                                  <div className="text-[10px] text-[var(--text-muted)]">
                                    {fmtUsd(row.settled30dPrice)}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-[var(--text-muted)]">
                                  {isVi ? `Còn ${row.daysRemaining30d}d` : `${row.daysRemaining30d}d left`}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                              <span
                                className={
                                  row.mtmReturnPct >= 0
                                    ? 'text-[#16865C] dark:text-emerald-400'
                                    : 'text-[#DC5757] dark:text-rose-400'
                                }
                              >
                                {fmtPct(row.mtmReturnPct)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <TrafficLightBadge tone={bandMeta.tone} showDot={false}>
                                {row.mtmStatus === 'IN_CORE_BAND' && (
                                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                )}
                                {bandMeta.label}
                              </TrafficLightBadge>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <FormulaDisclosure
              summary={
                isVi
                  ? 'Quy tắc đối soát công bằng & bảo toàn toàn vẹn SHA-256 (Zero-Mutation Settlement)'
                  : 'Fair settlement methodology & SHA-256 zero-mutation guarantee'
              }
            >
              <div className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                <p>
                  <Activity className="w-3.5 h-3.5 inline mr-1 text-[#2563EB]" aria-hidden="true" />
                  {isVi
                    ? '1. Mọi điểm vào (Entry Spot), Điểm Hội Tụ (Confluence Score) và Nón Xác Suất [P5–P95] đều được lấy nguyên bản từ bản ghi đã niêm phong SHA-256 vào 00:05 UTC trên Cloudflare D1 — hệ thống không bao giờ ghi đè cột dữ liệu quá khứ.'
                    : '1. Entry Spot, Confluence Score, and Student-t [P5–P95] quantile bands are read untouched from SHA-256 sealed D1 rows; historical rows are never mutated.'}
                </p>
                <p>
                  {isVi
                    ? '2. Đối soát T+7D / T+30D / T+90D chỉ kích hoạt khi ngày mục tiêu đã qua trong thực tế UTC (Zero Look-Ahead) và đối chiếu trực tiếp với giá đóng cửa thực tế trong bảng daily_metrics / forecast_ledger.'
                    : '2. T+7D, T+30D, and T+90D outcomes settle strictly once the target UTC calendar date arrives (Zero Look-Ahead), matched against realized D1 close prices.'}
                </p>
                <p>
                  {isVi
                    ? '3. Live MTM (Mark-to-Market) phản ánh hiệu suất tạm tính so với giá Spot hiện tại để minh bạch hoàn toàn ngay cả trong giai đoạn chờ tròn 30 ngày đầu tiên.'
                    : '3. Live Mark-to-Market (MTM) continuously tracks interim performance against live Spot while early entries accumulate toward 30D and 90D maturity.'}
                </p>
              </div>
            </FormulaDisclosure>
          </div>
        )}
      </SectionCard>
    </div>
  );
};

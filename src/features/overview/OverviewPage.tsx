import { useSourceSummary } from '../../shared/ui/SourceSummary';
import { OverviewMarket } from './OverviewMarket';
import { getTrancheWeightPcts } from '../../domain/quant/v3/sharedAllocationKernel';
import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  PlusCircle,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import {
  describeCycleScore,
} from '../../lib/plainQuantCopy';
import { navigateToTab } from '../../lib/router';
import { openCatalystDossier } from '../../lib/catalystEvents';
import { buildDualHorizonSynthesis } from '../../domain/quant/dualHorizonSynthesis';
import { InvalidationBox } from '../../components/shared/InvalidationBox';
import { MacroCatalystStrip } from '../../components/shared/MacroCatalystStrip';
import {
  FormulaDisclosure,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const OverviewPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const macro = useTerminalStore((s) => s.macro);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const realNews = useTerminalStore((s) => s.realNews);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setBudgetModalOpen = useTerminalStore((s) => s.setBudgetModalOpen);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);

  const isVi = locale === 'vi';
  const sources = useSourceSummary(isVi);
  const isPro = experienceMode === 'pro';
  const {
    userBaseBudget,
    dcaFrequency,
    periodBaseBudget,
    livePrice,
    p2pRate,
    quantData,
    unified,
    instDesk,
    v3Allocation,
    v61HardGate,
    isAllocationHydrated,
  } = useLiveV3Allocation();
  const showKernelSkeleton = !isAllocationHydrated;
  const [copiedBrief, setCopiedBrief] = useState(false);
  const score = Math.round(quantData.masterScore);
  const dualSynthesis = buildDualHorizonSynthesis({
    cycleScore: score,
    dcaMultiplier: v3Allocation.valuationMultiplier,
    bmaProbUpPct: modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null,
    bmaBias: modernForecastSuite?.bmaConsensus?.consensusBias ?? null,
    headwindIndex: v3Allocation.headwindIndex,
    markovRegimeLabelVi: instDesk.regimeResult.labelVi,
    markovRegimeLabelEn: instDesk.regimeResult.labelEn,
    hardGateDecision: v61HardGate,
    isVi,
    isPro,
  });

  const periodLabelVi =
    dcaFrequency === 'daily'
      ? 'hôm nay'
      : dcaFrequency === 'weekly'
      ? 'tuần này'
      : 'tháng này';
  const periodLabelEn =
    dcaFrequency === 'daily'
      ? 'Today'
      : dcaFrequency === 'weekly'
      ? 'This Week'
      : 'This Month';

  const mult = v3Allocation.valuationMultiplier;
  const multPct = Math.round(mult * 100);
  const suggestedUsd = Math.round(v3Allocation.totalBudgetUsd);
  const suggestedVnd = Math.round(suggestedUsd * p2pRate);
  const suggestedBtc = livePrice > 0 ? suggestedUsd / livePrice : 0;

  const scoreCopy = describeCycleScore(score, isVi);
  const dist200wPct = unified.floorSma200w > 0 ? 100 * (livePrice / unified.floorSma200w - 1) : 0;
  const daysSinceAth = quantData.daysSinceCyclePeak;

  const formatSpot = (price: number) => new Intl.NumberFormat(isVi ? 'vi-VN' : 'en-US').format(price);
  const formatMoney = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  return (
    <div className="space-y-6" data-testid="overview-page">
      <OverviewMarket vi={isVi} sources={sources} />
      <div>
        <SectionCard
          title={
            <span className="text-balance">
              {isVi ? 'Mô phỏng phân bổ' : 'Allocation scenario'}
            </span>
          }
          subtitle={
            isVi
              ? 'Thử ngân sách và kiểm tra điều kiện của mô hình.'
              : 'Explore a budget and inspect the model conditions.'
          }
        >
          <div className="space-y-4">
            {!sources.ready && <div data-testid="overview-hold" className="audit-note">
              <strong>{isVi ? 'Chưa đủ dữ liệu để đề xuất giải ngân' : 'Insufficient evidence for an allocation'}</strong>
              <p>{isVi ? 'Trang này chưa có mốc quan sát riêng của ETF 7 ngày. Số liệu trong phần mô phỏng chỉ dùng để tham khảo.' : 'The overview has no observation time for 7-day ETF flows. Allocation figures are scenarios.'}</p>
            </div>}
            <details className="scenario" open={sources.ready}>
              <summary>{isVi ? 'Xem mô phỏng ngân sách và các điều kiện' : 'Explore budget scenario and conditions'}</summary>
            <div className="space-y-4 mt-3">
            {/* 1. TRẠNG THÁI (Status: 5-Second Plain-Language Synthesis) */}
            {showKernelSkeleton ? (
              <div
                data-testid="overview-dual-horizon-skeleton"
                className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-2.5"
              >
                <div className="h-5 w-3/4 rounded bg-[var(--bg-subtle)] animate-pulse" />
                <div className="h-4 w-full rounded bg-[var(--bg-subtle)] animate-pulse" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                  <div className="h-16 rounded-lg bg-[var(--bg-subtle)] animate-pulse" />
                  <div className="h-16 rounded-lg bg-[var(--bg-subtle)] animate-pulse" />
                </div>
              </div>
            ) : (
              <div
                data-testid="dual-horizon-synthesis-card"
                className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-3"
              >
                {/* P1-4: Single Clear Action Headline (Hard Gate is the sole decision; score 88/100 is valuation context only) */}
                <div
                  data-testid="overview-single-action-headline"
                  className="rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/8 dark:bg-[#2563EB]/12 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] leading-snug">
                      {isVi
                        ? `Hệ số mô phỏng ${v61HardGate.appliedMultiplier.toFixed(2)}× (${v61HardGate.isHardGateLocked ? 'Đang khóa an toàn' : 'Đã mở xác nhận'})`
                        : `Scenario multiplier ${v61HardGate.appliedMultiplier.toFixed(2)}× (${v61HardGate.isHardGateLocked ? 'Hard Gate Locked' : 'Confirmed'})`}
                    </div>
                    <div className="text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">
                      {isVi
                        ? `Điều kiện mở khoá: dòng tiền ETF 7D quay lại dương bền vững + Coinbase Premium không âm. (Điểm ${score}/100 chỉ là ngữ cảnh định giá, không dùng đặt lệnh trực tiếp.)`
                        : `Unlock condition: sustained positive ETF 7D flows + non-negative Coinbase Premium. (Score ${score}/100 is valuation context only.)`}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#2563EB] text-white font-mono text-xs font-extrabold tabular-nums shrink-0">
                    {v61HardGate.appliedMultiplier.toFixed(2)}×
                  </span>
                </div>

                {!isPro && (
                  <div
                    data-testid="overview-long-term-vs-short-term-badge"
                    className="text-sm sm:text-[15px] font-extrabold text-[var(--text-primary)] leading-snug"
                  >
                    {isVi
                      ? score >= 60 && v61HardGate.isHardGateLocked
                        ? `Rẻ về dài hạn (${
                            dist200wPct < 0
                              ? `thấp hơn TB 200 tuần ${Math.abs(dist200wPct).toFixed(0)}%`
                              : `định giá hấp dẫn ${score}/100`
                          }) — Nhưng ngắn hạn đang giảm, chưa xác nhận đáy.`
                        : scoreCopy.verdict
                      : dualSynthesis.synthesizedVerdict}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="min-w-0 overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2.5 space-y-1.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      {dualSynthesis.cycleTier.horizonLabel}
                    </div>
                    <TrafficLightBadge tone={dualSynthesis.cycleTier.tone} wrap className="flex-wrap max-w-full">
                      {isPro ? dualSynthesis.cycleTier.badgeText : dualSynthesis.cycleTier.shortBadgeText}
                    </TrafficLightBadge>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {dualSynthesis.cycleTier.purpose}
                    </div>
                  </div>
                  <div className="min-w-0 overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2.5 space-y-1.5">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      {dualSynthesis.momentumTier.horizonLabel}
                    </div>
                    <TrafficLightBadge tone={dualSynthesis.momentumTier.tone} wrap className="flex-wrap max-w-full">
                      {isPro ? dualSynthesis.momentumTier.badgeText : dualSynthesis.momentumTier.shortBadgeText}
                    </TrafficLightBadge>
                    <div className="text-[11px] text-[var(--text-secondary)]">
                      {dualSynthesis.momentumTier.purpose}
                    </div>
                  </div>
                </div>

                <div className="space-y-1 pt-0.5">
                  {isPro && (
                    <div className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight">
                      {dualSynthesis.synthesizedVerdict}
                    </div>
                  )}
                  <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    <strong className="text-[#2563EB] dark:text-blue-400">
                      {isVi ? 'Kịch bản:' : 'Scenario:'}
                    </strong>{' '}
                    {dualSynthesis.executionDirective}
                  </p>
                </div>
              </div>
            )}

            {/* 2. HÀNH ĐỘNG (Action Focal Point + Safety Brake / Hard Gate + Compact 3-Tier Split) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="min-w-0 overflow-hidden rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/[0.04] dark:bg-blue-500/10 p-4">
                <div className="text-[11px] font-bold uppercase tracking-wide text-[#2563EB] dark:text-blue-300">
                  {isVi
                    ? v61HardGate.isHardGateLocked
                      ? `Mua tích lũy chậm (${periodLabelVi})`
                      : `Số tiền gợi ý mua ${periodLabelVi}`
                    : `Suggested Buy (${periodLabelEn})`}
                </div>
                {showKernelSkeleton ? (
                  <div className="space-y-2 mt-2" data-testid="overview-buy-skeleton">
                    <div className="h-8 w-36 rounded bg-[var(--bg-subtle)] animate-pulse" />
                    <div className="h-3.5 w-44 rounded bg-[var(--bg-subtle)] animate-pulse" />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-wrap items-baseline gap-2 mt-1">
                      <span className="text-3xl sm:text-4xl font-extrabold text-[#172B45] dark:text-white tabular-nums tracking-tight">
                        {formatMoney(suggestedUsd)}
                      </span>
                      <span className="text-xs font-semibold text-[var(--text-secondary)]">
                        {isVi
                          ? v61HardGate.isHardGateLocked
                            ? `(giảm còn ${multPct}% mức chuẩn để giữ phanh)`
                            : `(${multPct}% mức chuẩn)`
                          : `(${multPct}% of baseline)`}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-secondary)] mt-1 tabular-nums">
                      {currency === 'USD'
                        ? `≈ ${suggestedVnd.toLocaleString('vi-VN')} ₫`
                        : `≈ $${suggestedUsd.toLocaleString('en-US')}`}{' '}
                      · ~{suggestedBtc.toFixed(5)} BTC{' '}
                      <span
                        className="font-sans text-[10px] text-[var(--text-muted)]"
                        title={
                          isVi
                            ? 'Tính theo giá Spot; tổng 3 tầng Limit sẽ cao hơn vì đặt giá mua thấp hơn Spot.'
                            : 'Calculated at live Spot; 3-tier Limit sum is higher due to bids placed below Spot.'
                        }
                      >
                        ({isVi ? 'theo Spot' : 'at Spot'} · 3T Limit ≈{' '}
                        {v3Allocation.tranches
                          .reduce(
                            (sum, tr) => sum + (tr.limitPriceUsd > 0 ? tr.amountUsd / tr.limitPriceUsd : 0),
                            0
                          )
                          .toFixed(5)}{' '}
                        BTC)
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div
                className="min-w-0 overflow-hidden rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between"
                title={
                  showKernelSkeleton
                    ? undefined
                    : isPro
                      ? [v3Allocation.formulaBreakdown, v61HardGate.indicatorHealth.alertTextVi].filter(Boolean).join(' · ')
                      : v61HardGate.reasonVi
                }
              >
                <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                  {isPro
                    ? isVi
                      ? 'Hệ số áp dụng sau Khóa an toàn (Hard Gate)'
                      : 'Hard Gate Applied Multiplier'
                    : isVi
                    ? 'Bộ phanh tự động (giảm tốc độ mua)'
                    : 'Safety Brake (Auto-Throttled Sizing)'}
                </div>
                {showKernelSkeleton ? (
                  <div className="space-y-2 mt-2" data-testid="overview-hardgate-skeleton">
                    <div className="h-7 w-20 rounded bg-[var(--bg-subtle)] animate-pulse" />
                    <div className="h-3.5 w-32 rounded bg-[var(--bg-subtle)] animate-pulse" />
                  </div>
                ) : (
                  <div className="mt-1 space-y-1">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span
                        data-testid="hard-gate-applied-mult"
                        className="text-2xl font-extrabold text-[#2563EB] dark:text-blue-400 tabular-nums shrink-0"
                      >
                        {mult.toFixed(2)}×
                      </span>
                      {isPro && (
                        <span
                          data-testid="hard-gate-optimal-kelly"
                          className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums whitespace-normal break-words"
                        >
                          Optimal Kelly: {v61HardGate.rawOptimalKelly.toFixed(2)}×
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                      {isPro
                        ? isVi
                          ? `Trần an toàn [${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}×] · Hồi quy cũ ${v61HardGate.legacyRegressionWeightPct}% (<20%)`
                          : `Gate band [${v61HardGate.minMultiplier.toFixed(1)}x–${v61HardGate.maxMultiplier.toFixed(1)}x] · Legacy Reg ${v61HardGate.legacyRegressionWeightPct}%`
                        : isVi
                        ? v61HardGate.isHardGateLocked
                          ? `Giữ phanh trong vùng ${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}× vì dòng tiền lớn chưa xác nhận quay lại.`
                          : `Tốc độ giải ngân đang ổn định ở ${mult.toFixed(2)}× mức chuẩn.`
                        : v61HardGate.reasonEn}
                    </div>
                    {(isPro
                      ? Boolean(v61HardGate.indicatorHealth.alertTextVi)
                      : (v61HardGate.excludedStaleMetrics?.length ?? 0) > 0) && (
                      <div
                        data-testid="indicator-health-banner"
                        className="mt-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10.5px] text-amber-800 dark:text-amber-300 leading-snug"
                      >
                        <strong>
                          {isVi
                            ? isPro
                              ? 'Sức khỏe chỉ báo v6.1:'
                              : 'Cảnh báo dữ liệu trễ:'
                            : 'Indicator Health v6.1:'}
                        </strong>{' '}
                        {isPro
                          ? isVi
                            ? v61HardGate.indicatorHealth.alertTextVi
                            : v61HardGate.indicatorHealth.alertTextEn
                          : isVi
                          ? v61HardGate.excludedStaleMetrics?.includes('oi_aggregated')
                            ? 'Dữ liệu Open Interest (OI) đã quá 30 phút nên tạm loại khỏi bộ phanh Gate.'
                            : 'Một số chỉ báo on-chain trễ (STH >3 ngày) đã tự loại khỏi bộ phanh Gate.'
                          : 'Stale feeds excluded from Hard Gate sizing.'}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 3-Tier Execution Plan (Plain language in Simple Mode, full Kernel v3.0 telemetry in Pro Mode) */}
            <div
              data-testid="overview-3tier-plan-card"
              className="rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.03] dark:bg-blue-500/10 p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-extrabold text-[var(--text-primary)]">
                  {isPro
                    ? isVi
                      ? 'Kế Hoạch Chia Lệnh 3 Tầng (Shared Allocation Kernel v3.0)'
                      : '3-Tier Execution Plan (Shared Allocation Kernel v3.0)'
                    : isVi
                    ? 'Cách Chia 3 Bước Mua An Toàn (Không Mua Đuổi Một Lần)'
                    : '3-Step Safe Buy Plan (Avoid Buying All at Once)'}
                </div>
                {showKernelSkeleton ? (
                  <span
                    data-testid="overview-headwind-skeleton"
                    className="inline-block h-5 w-44 rounded-full bg-[var(--bg-subtle)] animate-pulse"
                  />
                ) : isPro ? (
                  <span
                    data-testid="overview-headwind-badge"
                    className="text-[10.5px] font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-card)] text-[#2563EB] dark:text-blue-300"
                  >
                    {isVi ? 'Gió ngược ngắn hạn H(t):' : 'Headwind H(t):'}{' '}
                    {(v3Allocation.headwindIndex * 100).toFixed(0)}%
                    {v3Allocation.activeHeadwindSignals.length > 0
                      ? ` (${v3Allocation.activeFactorCount} ${isVi ? 'biến' : 'factors'})`
                      : ''}
                  </span>
                ) : (
                  <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-card)] text-[var(--text-secondary)]">
                    {v3Allocation.headwindIndex >= 0.5
                      ? isVi
                        ? 'Thị trường đang rung lắc — ưu tiên chờ giá tốt'
                        : 'Choppy market — lean on patient limit bids'
                      : isVi
                      ? 'Xu hướng ổn định — mua đều kỷ luật'
                      : 'Balanced conditions — steady execution'}
                  </span>
                )}
              </div>
              {showKernelSkeleton ? (
                <div
                  data-testid="overview-3tier-skeleton"
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2.5"
                >
                  {[0, 1, 2].map((idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5 space-y-2 h-[78px]"
                    >
                      <div className="h-3 w-3/4 rounded bg-[var(--bg-subtle)] animate-pulse" />
                      <div className="h-4 w-2/3 rounded bg-[var(--bg-subtle)] animate-pulse" />
                      <div className="h-2.5 w-1/2 rounded bg-[var(--bg-subtle)] animate-pulse" />
                    </div>
                  ))}
                </div>
              ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {v3Allocation.tranches.map((tr, trIdx) => {
                  const trVnd = Math.round(tr.amountUsd * p2pRate);
                  const trBtc = tr.limitPriceUsd > 0 ? tr.amountUsd / tr.limitPriceUsd : 0;
                  const titleLabel =
                    tr.tier === 'MARKET_SPOT'
                      ? isVi
                        ? isPro
                          ? 'Tầng 1: Spot Khớp Ngay'
                          : 'Mua ngay'
                        : isPro
                        ? 'Tier 1: Market Spot'
                        : 'Buy Now'
                      : tr.tier === 'LIMIT_LIQUIDATION'
                      ? isVi
                        ? isPro
                          ? 'Tầng 2: Limit Nhịp Rũ (14D)'
                          : 'Chờ giảm nhẹ'
                        : isPro
                        ? 'Tier 2: Tactical Limit (14D)'
                        : 'Dip Limit'
                      : isVi
                      ? isPro
                        ? 'Tầng 3: Limit Sàn On-Chain (14D)'
                        : 'Dự phòng sâu'
                      : isPro
                      ? 'Tier 3: Floor Limit (14D)'
                      : 'Deep Reserve';
                  return (
                    <div
                      key={tr.tier}
                      className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-1.5 text-[10.5px] font-bold text-[var(--text-secondary)] leading-snug">
                        <span>{titleLabel}</span>
                        <span className="font-mono text-[#2563EB] dark:text-blue-300 shrink-0">
                          {getTrancheWeightPcts(v3Allocation.tranches)[trIdx]}%
                        </span>
                      </div>
                      <div className="text-sm font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                        {formatMoney(tr.amountUsd)}{' '}
                        <span className="text-[10.5px] font-normal text-[var(--text-muted)]">
                          @ ${tr.limitPriceUsd.toLocaleString('en-US')}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums">
                        {currency === 'USD'
                          ? `≈ ${trVnd.toLocaleString('vi-VN')} ₫`
                          : `≈ $${Math.round(tr.amountUsd).toLocaleString('en-US')}`}{' '}
                        · {trBtc.toFixed(5)} BTC
                      </div>
                    </div>
                  );
                })}
              </div>
              )}
            </div>

            {/* 3. RỦI RO (Risk Guard & Invalidation Conditions) */}
            <InvalidationBox
              isVi={isVi}
              isPro={isPro}
              spotPrice={livePrice}
              realizedPrice={unified.realizedPrice}
              sma200w={unified.floorSma200w}
              dvolPct={unified.institutionalInput.impliedVolDvol}
              us10yYieldPct={fredMacro?.us10yYieldPct ?? macro?.us10y ?? null}
              etfFlow7dUsdM={null}
              headwindIndex={v3Allocation.headwindIndex}
              daysSinceAth={daysSinceAth}
              sthDiscountPct={unified.sthDiscountPct}
            />

            </div>
            </details>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setAddTransactionModalOpen(true)}
                className="px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Ghi vào sổ giao dịch' : 'Log a transaction'}</span>
              </button>
              <button
                type="button"
                onClick={() => setBudgetModalOpen(true)}
                className="px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                <span>{isVi ? 'Đổi ngân sách' : 'Edit Budget'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(
                    isVi
                      ? 'Tóm tắt các nguồn, thời điểm quan sát và đầu vào còn thiếu cho mô hình phân bổ Bitcoin.'
                      : 'Summarize data sources, observation times, and missing inputs for the Bitcoin allocation model.'
                  )
                }
                className="px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Hỏi AI giải thích' : 'Ask AI Summary'}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const quote = sources.spot.price == null
                    ? (isVi ? 'Chưa có giá' : 'Price unavailable')
                    : formatSpot(sources.spot.price);
                  const brief = [
                    'BTC QUANT · ' + new Date().toISOString(),
                    quote + ' · ' + sources.spot.source,
                    ...sources.rows.map(([source, detail]) => source + ' · ' + detail),
                    isVi ? 'Chi tiết và giới hạn: ' + location.origin + '/methodology'
                         : 'Methods and limits: ' + location.origin + '/methodology',
                  ].join('\n');
                  try {
                    await navigator.clipboard.writeText(brief);
                    setCopiedBrief(true);
                    window.setTimeout(() => setCopiedBrief(false), 2000);
                  } catch {
                    setCopiedBrief(false);
                  }
                }}
                className="px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{copiedBrief ? (isVi ? 'Đã sao chép' : 'Copied') : isVi ? 'Sao chép trạng thái dữ liệu' : 'Copy data status'}</span>
              </button>
            </div>

            <p className="text-sm text-[var(--text-secondary)]">
              {isVi
                ? 'Xem điểm ngoài mẫu, mô hình cơ sở và cỡ mẫu trong '
                : 'See out-of-sample scores, baselines, and sample counts in '}
              <a className="overview-text-link" href="/market">{isVi ? 'kiểm định thị trường' : 'the market audit'}</a>.
            </p>
          </div>
        </SectionCard>

      </div>

      <details className="scenario">
        <summary>{isVi ? 'Lịch sự kiện vĩ mô' : 'Macro calendar'}</summary>
        <MacroCatalystStrip isVi={isVi} />
      </details>

      {/* ROW 4: 6-PILLAR TRANSPARENCY AUDIT TABLE (Collapsible in Simple, Open in Pro) */}
      <FormulaDisclosure
        defaultOpen={isPro}
        summary={
          isVi
            ? `Chi tiết 6 trụ cột của mô hình (${score}/100)`
            : `6-Pillar Confluence Audit (${score}/100) — Inspect exact scoring weights & triggers`
        }
      >
        <div
          tabIndex={0}
          role="region"
          aria-label={isVi ? 'Bảng chấm điểm 6 trụ cột định lượng' : '6-Pillar Quant Score Table'}
          className="quant-table-wrapper mt-1"
        >
          <table className="text-xs text-left">
            <thead>
              <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                <th className="py-2.5 px-3">{isVi ? 'Trụ cột đánh giá' : 'Pillar'}</th>
                <th className="py-2.5 px-3">{isVi ? 'Đầu vào mô hình' : 'Model inputs'}</th>
                <th className="py-2.5 px-3 text-right">{isVi ? 'Điểm (0–100)' : 'Score'}</th>
                <th className="py-2.5 px-3">{isVi ? 'Ý nghĩa ngắn gọn' : 'Plain Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-card)]">
              {(quantData.recentSignals || []).map((sig, idx) => (
                <tr key={sig.pillarId || idx} className="hover:bg-[var(--bg-elevated)]/60">
                  <th className="py-2.5 px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                    {sig.indicator}
                    <span className="ml-1.5 text-[10px] font-mono text-[var(--text-muted)]">
                      ({sig.weightPct ?? 0}%)
                    </span>
                  </th>
                  <td className="py-2.5 px-3 font-mono text-[var(--text-secondary)] tabular-nums">
                    {(sig.value || '--')
                      .replace(/(\d)x\b/g, '$1×')
                      .replace(/\$(\d{4,})(\.\d+)?M\b/g, (_m, n: string, d?: string) => `$${Number(n).toLocaleString('en-US')}${d || ''}M`)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                    {sig.score == null ? '—' : Math.round(sig.score) + '/100'}
                  </td>
                  <td className="py-2.5 px-3 text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          (sig.score ?? 50) >= 65
                            ? 'text-[#16865C]'
                            : (sig.score ?? 50) >= 40
                            ? 'text-[#2563EB]'
                            : 'text-[#D97706]'
                        }`}
                      />
                      <span>{(sig.action || '').replace(/(\d)x\b/g, '$1×')}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FormulaDisclosure>

      {/* Live Catalyst Wire: Top 4 BTC & ThunderFeed Macro Headlines */}
      {realNews.length > 0 && (
        <SectionCard
          title={
            isVi
              ? 'Tin Bitcoin và vĩ mô'
              : 'Bitcoin and macro news'
          }
          subtitle={
            isVi
              ? 'Tổng hợp đa nguồn từ CoinDesk, The Block, Cointelegraph, Fed/SEC và ThunderFeed'
              : 'Multi-source wire from CoinDesk, The Block, Cointelegraph, Fed/SEC & ThunderFeed'
          }
          action={
            <div className="flex items-center gap-2 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => navigateToTab('research')}
                className="text-[#2563EB] hover:underline cursor-pointer"
              >
                {isVi ? 'Xem toàn bộ →' : 'View all →'}
              </button>
              <a
                href="https://thunderfeed.thunderkill016.workers.dev"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
              >
                ThunderFeed ↗
              </a>
            </div>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {realNews.slice(0, 4).map((item, idx) => (
              <div
                key={item.id || idx}
                role="button"
                tabIndex={0}
                onClick={() => openCatalystDossier(item)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openCatalystDossier(item);
                  }
                }}
                className="block rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 p-3 transition-colors cursor-pointer"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono text-[var(--text-muted)] mb-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-[var(--text-primary)]">
                      {item.source || 'Wire'}
                    </span>
                    {item.impactLevel === 'HIGH' && (
                      <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 font-bold">
                        HIGH
                      </span>
                    )}
                    {item.sentiment === 'BULLISH' && (
                      <span className="text-[#16865C] dark:text-emerald-400 font-bold">
                        {isVi ? 'TÍCH CỰC' : 'BULL'}
                      </span>
                    )}
                    {item.sentiment === 'BEARISH' && (
                      <span className="text-[#DC5757] dark:text-rose-400 font-bold">
                        {isVi ? 'RỦI RO' : 'BEAR'}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-semibold text-[#2563EB]">
                    {isVi ? 'Phân tích →' : 'Analyze →'}
                  </span>
                </div>
                <div className="font-semibold text-[var(--text-primary)] leading-snug line-clamp-2">
                  {isVi && item.titleVi ? item.titleVi : item.title}
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {/* Clean Footer Audit Bar: SHA-256 Proof Anchor Link */}
      <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
        <button
          type="button"
          onClick={() => navigateToTab('verify')}
          data-testid="overview-sha256-badge"
          className="inline-flex items-center gap-2 font-bold text-[#16865C] dark:text-emerald-400 hover:underline cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            {isVi ? 'Xem sổ dự báo và kiểm tra SHA-256' : 'Inspect the forecast ledger and verify hashes'}
          </span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>
        <a href="/methodology" className="overview-text-link">
          {isVi ? 'Phương pháp luận' : 'Methodology'}
        </a>
      </footer>
    </div>
  );
};

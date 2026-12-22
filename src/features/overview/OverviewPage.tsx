import React, { Suspense, lazy, useState } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Copy,
  PlusCircle,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { EdgeValuationPanel, useEdgeValuation } from './EdgeValuationPanel';
import {
  OverviewSnapshot,
  PendingAction,
  openOverviewSourcesPanel,
  withOverviewQuote,
} from './OverviewSnapshot';
import { useSourceSummary } from '../../shared/ui/SourceSummary';
import { quoteText } from '../../lib/spotStatus';
import { getTrancheWeightPcts } from '../../domain/quant/v3/sharedAllocationKernel';
import { ModuleBoundary } from '../../shared/ui/ModuleBoundary';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { describeCycleScore } from '../../lib/plainQuantCopy';
import { navigateToTab } from '../../lib/router';
import { openCatalystDossier } from '../../lib/catalystEvents';
import { buildDualHorizonSynthesis } from '../../domain/quant/dualHorizonSynthesis';
import { MacroCatalystStrip } from '../../components/shared/MacroCatalystStrip';
import {
  SectionCard,
  SignalTone,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

const InvalidationBox = lazy(() =>
  import('../../components/shared/InvalidationBox').then((m) => ({
    default: m.InvalidationBox,
  }))
);

const OverviewSecondaryDetails = lazy(() =>
  import('./OverviewSecondaryDetails').then((m) => ({
    default: m.OverviewSecondaryDetails,
  }))
);

export const OverviewPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const ticker = useTerminalStore((s) => s.ticker);
  const macro = useTerminalStore((s) => s.macro);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const realNews = useTerminalStore((s) => s.realNews);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const isSpotHydrated = useTerminalStore((s) => s.isSpotHydrated);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
  const isQuantPipelineInitialized = useTerminalStore((s) => s.isQuantPipelineInitialized);
  const mempool = useTerminalStore((s) => s.mempool);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setBudgetModalOpen = useTerminalStore((s) => s.setBudgetModalOpen);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);
  const surface = useTerminalStore((s) => s.institutionalDerivatives?.options_surface);

  const [aiRailOpen, setAiRailOpen] = useState(true);
  const [showSecondaryDetails, setShowSecondaryDetails] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const valuation = useEdgeValuation();
  const inputs = useSourceSummary(isVi, valuation);
  const sources = withOverviewQuote(inputs, valuation, isVi);
  const { spot } = sources;

  const {
    dcaFrequency,
    livePrice,
    p2pRate,
    quantData,
    unified,
    instDesk,
    v3Allocation,
    v61HardGate,
    isAllocationHydrated,
    isSwrRevalidating,
  } = useLiveV3Allocation();

  const formatStaleMetricLabel = (key: string) =>
    (
      {
        sth_realized_price: isVi ? 'Giá vốn STH' : 'STH Cost Basis',
        etf_flows_7d: isVi ? 'Dòng tiền ETF 7D' : 'ETF 7D Flows',
        oi_aggregated: isVi ? 'OI phái sinh' : 'Derivatives OI',
        coinbase_premium: 'Coinbase Premium',
        fed_net_liquidity: isVi ? 'Thanh khoản Fed' : 'Fed Net Liquidity',
        true_market_mean: isVi ? 'True Market Mean' : 'True Market Mean',
      } as Record<string, string>
    )[key] ?? key;

  const hasUsableQuote = isSpotHydrated && spot.price != null && spot.price > 0 && livePrice > 0;
  // Show real model & allocation views whenever we have a genuine quote and hydrated kernel.
  // Stale secondary feeds (e.g. weekend ETF, free-tier STH lag) degrade gracefully via Hard Gate
  // indicator health warnings instead of blanking out the whole screen.
  const canRenderModel = hasUsableQuote && isAllocationHydrated;
  const allFresh = inputs.ready && inputs.spot.fresh && !unified.sthCostBasisIsEstimate;
  const delayedSourceLabels = inputs.rows.filter((r) => !r[2]).map((r) => r[0].split(' · ')[0]);

  const measuredDvol =
    surface?.freshness_status === 'live' && surface.dvol_observed ? surface.dvol_index : null;
  const score = Math.round(quantData.masterScore);
  const displayedScore = canRenderModel ? score : valuation?.score ?? null;
  const scoreSourceLabel = canRenderModel
    ? allFresh
      ? isVi ? 'Mô hình trực tiếp' : 'Live model'
      : isVi ? 'Mô hình · có nguồn trễ' : 'Model · partial feeds'
    : 'Edge snapshot';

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
    dcaFrequency === 'daily' ? 'hôm nay' : dcaFrequency === 'weekly' ? 'tuần này' : 'tháng này';
  const periodLabelEn =
    dcaFrequency === 'daily' ? 'Today' : dcaFrequency === 'weekly' ? 'This Week' : 'This Month';

  const mult = v3Allocation.valuationMultiplier;
  const multPct = Math.round(mult * 100);
  const suggestedUsd = Math.round(v3Allocation.totalBudgetUsd);
  const suggestedVnd = Math.round(suggestedUsd * p2pRate);
  const suggestedBtc = livePrice > 0 ? suggestedUsd / livePrice : 0;

  const scoreCopy = describeCycleScore(score, isVi);
  const fngVal = quantMaster?.axes?.sentimentAndFlow?.fngValue ?? macro?.fearGreedIndex ?? 28;

  const scoreTone: SignalTone = v61HardGate.isHardGateLocked
    ? 'warning'
    : score >= 70
    ? 'positive'
    : score >= 45
    ? 'info'
    : score >= 30
    ? 'warning'
    : 'negative';

  const showValueVsShortTermDivergence =
    canRenderModel &&
    score >= 70 &&
    ((modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? 50) < 45 ||
      v3Allocation.headwindIndex >= 0.4);

  const dist200wPct =
    unified.floorSma200w > 0
      ? ((livePrice - unified.floorSma200w) / unified.floorSma200w) * 100
      : 0;
  const daysSinceAth = quantData.daysSinceCyclePeak ?? 409;

  const formatMoney = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  const sjcGoldTaelVnd = VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldPriceTrieuVndPerLuong * 1_000_000;
  const btcInSjcGoldTaels =
    livePrice > 1000 && p2pRate > 1000 ? (livePrice * p2pRate) / sjcGoldTaelVnd : 0;
  const fxLabel =
    (
      {
        thunderfeed: 'ThunderFeed',
        okx_p2p_live: 'OKX P2P',
        binance_p2p_live: 'Binance P2P',
        coingecko_vnd_live: 'CoinGecko',
        local_cache: isVi ? 'bộ nhớ máy' : 'local cache',
        snapshot: isVi ? 'snapshot' : 'snapshot',
      } as Record<string, string>
    )[ticker.p2pSource ?? ''] ?? (isVi ? 'ước tính' : 'estimated');
  const p2pPremiumPct = Number.isFinite(ticker.p2pPremiumPercent) ? ticker.p2pPremiumPercent : 0;

  return (
    <div className="space-y-4" data-testid="overview-page">
      <OverviewSnapshot
        vi={isVi}
        sources={sources}
        valuation={valuation}
        displayScore={displayedScore}
        scoreSourceLabel={scoreSourceLabel}
        fxLabel={fxLabel}
        refreshing={isSwrRevalidating || (isLoadingRealData && !isQuantPipelineInitialized)}
      />

      {/* ROW 1: HERO ACTION + COLLAPSIBLE STICKY AI SIDEBAR */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <SectionCard
          bodyClassName="p-4 sm:p-5"
          className={aiRailOpen ? 'xl:col-span-8' : 'xl:col-span-12'}
          title={
            <span className="text-balance">
              {isVi ? 'Kế hoạch tích lũy & định giá' : 'Valuation & DCA Plan'}
            </span>
          }
          subtitle={
            canRenderModel ? (
              allFresh ? (
                isVi ? 'Dữ liệu chính và phụ đã đồng bộ.' : 'Primary and secondary feeds synchronized.'
              ) : (
                <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[#B45309] dark:text-amber-300">
                  <span>
                    {isVi
                      ? `Đang dùng ${spot.fresh ? 'giá trực tiếp' : 'giá lưu/snapshot'} · Nguồn trễ: ${delayedSourceLabels.join(', ') || 'STH ước tính'}`
                      : `Using ${spot.fresh ? 'live quote' : 'snapshot quote'} · Delayed: ${delayedSourceLabels.join(', ') || 'STH estimate'}`}
                  </span>
                  <button
                    type="button"
                    onClick={openOverviewSourcesPanel}
                    className="underline underline-offset-2 font-semibold cursor-pointer"
                  >
                    {isVi ? 'Xem nguồn' : 'Sources'}
                  </button>
                </span>
              )
            ) : hasUsableQuote ? (
              <span className="text-[#B45309] dark:text-amber-300 font-medium">
                {isVi ? 'Đang đồng bộ dữ liệu mô hình…' : 'Synchronizing model inputs…'}
              </span>
            ) : (
              <span className="text-[#B45309] dark:text-amber-300 font-medium">
                {isVi ? 'Chưa có báo giá hợp lệ để mô phỏng' : 'Waiting for a valid quote to simulate'}
              </span>
            )
          }
          action={
            <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
              {canRenderModel && (
                <TrafficLightBadge tone={scoreTone} wrap>
                  <span data-testid="overview-local-score">
                    {isPro
                      ? isVi ? 'Điểm định giá (Contrarian)' : 'Contrarian Valuation'
                      : isVi ? 'Điểm định giá' : 'Valuation'}{' '}
                    · {score}/100
                  </span>
                </TrafficLightBadge>
              )}
              {canRenderModel && isPro && showValueVsShortTermDivergence && (
                <TrafficLightBadge tone="warning" showDot={false} wrap className="font-bold">
                  <span data-testid="overview-long-term-vs-short-term-badge">
                    {isVi
                      ? 'Rẻ dài hạn — Chưa xác nhận đáy ngắn hạn'
                      : 'Long-Term Value — Short-Term Bottom Unconfirmed'}
                  </span>
                </TrafficLightBadge>
              )}
              {!aiRailOpen && (
                <button
                  type="button"
                  data-testid="overview-ai-expand-btn"
                  onClick={() => setAiRailOpen(true)}
                  className="px-2.5 py-1 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 text-[11px] font-bold text-[#2563EB] dark:text-blue-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" aria-hidden="true" />
                  <span>{isVi ? 'Mở AI ←' : 'Open AI ←'}</span>
                </button>
              )}
            </div>
          }
        >
          <div className="space-y-4">
            {!canRenderModel ? (
              <div data-testid="dual-horizon-synthesis-card" className="space-y-4">
                {valuation ? (
                  <EdgeValuationPanel data={valuation} vi={isVi} now={sources.now} />
                ) : (
                  <p className="text-sm text-[var(--text-secondary)]">
                    {isVi
                      ? 'Chưa có bản định giá kèm thời điểm. Các chỉ số sẽ hiện khi nhận được dữ liệu.'
                      : 'No dated valuation available yet. Metrics appear once data arrives.'}
                  </p>
                )}
                <PendingAction sources={sources} vi={isVi} />
                <div
                  data-testid="overview-3tier-plan-card"
                  className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-3 text-xs text-[var(--text-secondary)] space-y-0.5"
                >
                  <strong className="text-[var(--text-primary)] font-bold">
                    {isVi ? 'Mô phỏng ngân sách' : 'Budget simulation'}
                  </strong>
                  <p>
                    {isVi
                      ? 'Bạn vẫn có thể đặt ngân sách hoặc ghi lại lệnh đã khớp. Kế hoạch 3 tầng sẽ hiện khi nhận được báo giá hợp lệ.'
                      : 'You can still set a budget or log a filled trade. The 3-tier plan appears once a valid quote arrives.'}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div
                  data-testid="dual-horizon-synthesis-card"
                  className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-3"
                >
                  <div
                    data-testid="overview-single-action-headline"
                    className="rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/8 dark:bg-[#2563EB]/12 px-3.5 py-2.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] leading-snug">
                        {isVi
                          ? `Hệ số kỳ này: ${v61HardGate.appliedMultiplier.toFixed(2)}× (${v61HardGate.isHardGateLocked ? 'Khóa an toàn đang bật' : 'Mở'})`
                          : `Period multiplier: ${v61HardGate.appliedMultiplier.toFixed(2)}× (${v61HardGate.isHardGateLocked ? 'Safety gate active' : 'Open'})`}
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] mt-0.5 leading-snug">
                        {isVi ? v61HardGate.reasonVi : v61HardGate.reasonEn}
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
                                : `điểm định giá ${score}/100`
                            }) — Ngắn hạn đang yếu, chia nhỏ lệnh.`
                          : scoreCopy.verdict
                        : dualSynthesis.synthesizedVerdict}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="min-w-0 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2.5 space-y-1.5">
                      <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        {dualSynthesis.cycleTier.horizonLabel}
                      </div>
                      <TrafficLightBadge tone={dualSynthesis.cycleTier.tone} wrap className="max-w-full">
                        {isPro ? dualSynthesis.cycleTier.badgeText : dualSynthesis.cycleTier.shortBadgeText}
                      </TrafficLightBadge>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {dualSynthesis.cycleTier.purpose}
                      </div>
                    </div>
                    <div className="min-w-0 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] px-3 py-2.5 space-y-1.5">
                      <div className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        {dualSynthesis.momentumTier.horizonLabel}
                      </div>
                      <TrafficLightBadge tone={dualSynthesis.momentumTier.tone} wrap className="max-w-full">
                        {isPro ? dualSynthesis.momentumTier.badgeText : dualSynthesis.momentumTier.shortBadgeText}
                      </TrafficLightBadge>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {dualSynthesis.momentumTier.purpose}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    {isPro && (
                      <div className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight">
                        {dualSynthesis.synthesizedVerdict}
                      </div>
                    )}
                    <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                      <strong className="text-[#2563EB] dark:text-blue-400">
                        {isVi ? 'Gợi ý thực thi:' : 'Execution:'}
                      </strong>{' '}
                      {dualSynthesis.executionDirective}
                    </p>
                  </div>
                </div>

                {/* Budget & Safety Brake Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="min-w-0 rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/[0.04] dark:bg-blue-500/10 p-4">
                    <div className="text-[11px] font-bold uppercase tracking-wide text-[#2563EB] dark:text-blue-300">
                      {isVi
                        ? `Ngân sách gợi ý ${periodLabelVi}`
                        : `Suggested budget (${periodLabelEn})`}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-2 mt-1">
                      <span className="text-3xl sm:text-4xl font-extrabold text-[#172B45] dark:text-white tabular-nums tracking-tight">
                        {formatMoney(suggestedUsd)}
                      </span>
                      <span className="text-xs font-semibold text-[var(--text-secondary)]">
                        ({multPct}% {isVi ? 'mức chuẩn' : 'of base'})
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-secondary)] mt-1 tabular-nums">
                      {currency === 'USD'
                        ? `≈ ${suggestedVnd.toLocaleString('vi-VN')} ₫`
                        : `≈ $${suggestedUsd.toLocaleString('en-US')}`}{' '}
                      · ~{suggestedBtc.toFixed(5)} BTC{' '}
                      <span className="font-sans text-[10px] text-[var(--text-muted)]">
                        (3T Limit ≈{' '}
                        {v3Allocation.tranches
                          .reduce(
                            (sum, tr) =>
                              sum + (tr.limitPriceUsd > 0 ? tr.amountUsd / tr.limitPriceUsd : 0),
                            0
                          )
                          .toFixed(5)}{' '}
                        BTC)
                      </span>
                    </div>
                  </div>

                  <div
                    className="min-w-0 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 flex flex-col justify-between"
                    title={
                      isPro
                        ? [v3Allocation.formulaBreakdown, v61HardGate.indicatorHealth.alertTextVi]
                            .filter(Boolean)
                            .join(' · ')
                        : v61HardGate.reasonVi
                    }
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wide text-[var(--text-muted)]">
                      {isPro
                        ? isVi ? 'Hệ số Hard Gate v6.1' : 'Hard Gate v6.1 Multiplier'
                        : isVi ? 'Bộ phanh tự động' : 'Safety Brake'}
                    </div>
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
                            className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums"
                          >
                            Kelly: {v61HardGate.rawOptimalKelly.toFixed(2)}×
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] leading-snug">
                        {isPro
                          ? isVi
                            ? `Biên [${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}×] · Hồi quy ${v61HardGate.legacyRegressionWeightPct}%`
                            : `Band [${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}×] · Reg ${v61HardGate.legacyRegressionWeightPct}%`
                          : isVi
                          ? v61HardGate.isHardGateLocked
                            ? `Giữ phanh ${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}× khi dòng tiền lớn chưa xác nhận.`
                            : `Tốc độ giải ngân ổn định ở ${mult.toFixed(2)}× mức chuẩn.`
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
                            {isPro
                              ? isVi ? 'Sức khỏe chỉ báo v6.1:' : 'Indicator Health v6.1:'
                              : isVi ? 'Loại nguồn trễ:' : 'Excluded stale:'}
                          </strong>{' '}
                          {isPro
                            ? isVi
                              ? v61HardGate.indicatorHealth.alertTextVi
                              : v61HardGate.indicatorHealth.alertTextEn
                            : (v61HardGate.excludedStaleMetrics ?? []).map(formatStaleMetricLabel).join(', ')}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 3-Tier Execution Plan */}
                <div
                  data-testid="overview-3tier-plan-card"
                  className="rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.03] dark:bg-blue-500/10 p-3.5 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-extrabold text-[var(--text-primary)]">
                      {isPro
                        ? isVi
                          ? 'Kế Hoạch Chia Lệnh 3 Tầng (Kernel v3.0)'
                          : '3-Tier Execution Plan (Kernel v3.0)'
                        : isVi
                        ? 'Chia ngân sách thành 3 phần'
                        : 'Three-part budget plan'}
                    </div>
                    {isPro ? (
                      <span
                        data-testid="overview-headwind-badge"
                        className="text-[10.5px] font-mono font-bold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-card)] text-[#2563EB] dark:text-blue-300"
                      >
                        H(t): {(v3Allocation.headwindIndex * 100).toFixed(0)}%
                        {v3Allocation.activeHeadwindSignals.length > 0
                          ? ` (${v3Allocation.activeFactorCount} ${isVi ? 'biến' : 'factors'})`
                          : ''}
                      </span>
                    ) : (
                      <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-surface)] border border-[var(--border-card)] text-[var(--text-secondary)]">
                        {v3Allocation.headwindIndex >= 0.5
                          ? isVi ? 'Rung lắc — ưu tiên Limit' : 'Choppy — favor limits'
                          : isVi ? 'Ổn định — mua đều' : 'Balanced — steady DCA'}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {v3Allocation.tranches.map((tr, trIdx) => {
                      const trVnd = Math.round(tr.amountUsd * p2pRate);
                      const trBtc = tr.limitPriceUsd > 0 ? tr.amountUsd / tr.limitPriceUsd : 0;
                      const titleLabel =
                        tr.tier === 'MARKET_SPOT'
                          ? isVi ? (isPro ? 'Tầng 1: Mua Spot' : 'Mua Spot') : isPro ? 'Tier 1: Market Spot' : 'Market Spot'
                          : tr.tier === 'LIMIT_LIQUIDATION'
                          ? isVi ? (isPro ? 'Tầng 2: Limit Nhịp Rũ (14D)' : 'Chờ giảm nhẹ') : isPro ? 'Tier 2: Tactical Limit (14D)' : 'Dip Limit'
                          : isVi ? (isPro ? 'Tầng 3: Limit Sàn (14D)' : 'Dự phòng sâu') : isPro ? 'Tier 3: Floor Limit (14D)' : 'Deep Reserve';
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
                </div>
              </>
            )}

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setAddTransactionModalOpen(true)}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Ghi nhận lệnh' : 'Log DCA Purchase'}</span>
              </button>
              <button
                type="button"
                onClick={() => setBudgetModalOpen(true)}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                <span>{isVi ? 'Đổi ngân sách' : 'Edit Budget'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(
                    isVi
                      ? 'Giải thích dễ hiểu kế hoạch tích lũy Bitcoin hiện tại, các mốc giá vốn và nguồn dữ liệu.'
                      : 'Explain the current BTC accumulation plan, cost anchors, and data sources.'
                  )
                }
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Hỏi AI giải thích' : 'Ask AI Summary'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const brief = [
                    'BTC Quant · ' + new Date().toISOString(),
                    quoteText(spot) + (spot.fresh ? ' (live)' : ' (snapshot)'),
                    ...(displayedScore != null
                      ? [`${isVi ? 'Điểm chu kỳ' : 'Cycle score'}: ${displayedScore}/100`]
                      : []),
                    canRenderModel
                      ? `Hard Gate: ${v61HardGate.appliedMultiplier.toFixed(2)}× · Budget: $${suggestedUsd}`
                      : 'No confirmed action',
                  ].join('\n');
                  void navigator.clipboard
                    ?.writeText(brief)
                    .then(() => {
                      setCopiedBrief(true);
                      setTimeout(() => setCopiedBrief(false), 2000);
                    })
                    .catch(() => setCopiedBrief(false));
                }}
                className="min-h-[40px] px-3 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {copiedBrief ? (isVi ? 'Đã sao chép' : 'Copied!') : isVi ? 'Sao chép tóm tắt' : 'Copy brief'}
                </span>
              </button>
            </div>

            {/* Risk Guard & Invalidation Conditions */}
            {canRenderModel && measuredDvol != null && (
              <Suspense fallback={null}>
                <InvalidationBox
                  isVi={isVi}
                  isPro={isPro}
                  spotPrice={livePrice}
                  realizedPrice={unified.realizedPrice}
                  sma200w={unified.floorSma200w}
                  dvolPct={measuredDvol}
                  us10yYieldPct={fredMacro?.us10yYieldPct ?? macro?.us10y ?? null}
                  etfFlow7dUsdM={sources.etf.flow7d}
                  headwindIndex={v3Allocation.headwindIndex}
                  daysSinceAth={daysSinceAth}
                  sthDiscountPct={unified.sthDiscountPct}
                />
              </Suspense>
            )}

            <div className="border-t border-[var(--border-card)] pt-3 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="text-[var(--text-secondary)]">
                <a className="underline hover:text-[var(--text-primary)]" href="/market">
                  {isVi ? 'Kiểm định lịch sử 30D & 90D' : 'Historical 30D & 90D evaluation'}
                </a>
              </div>
              <div className="inline-flex items-center gap-3 shrink-0">
                <a
                  href="/methodology"
                  className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  {isVi ? 'Phương pháp luận →' : 'Methodology →'}
                </a>
                <a
                  href="/status"
                  className="font-semibold text-[#2563EB] dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  {isVi ? 'Trạng thái hệ thống →' : 'System status →'}
                </a>
              </div>
            </div>
          </div>
        </SectionCard>

        {/* Collapsible Sticky Right AI Column (non-duplicative context) */}
        {aiRailOpen && (
          <section
            data-testid="overview-ai-sidebar"
            className="xl:col-span-4 xl:sticky xl:top-[calc(var(--terminal-header-h,96px)+12px)] h-fit self-start rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] flex flex-col justify-between"
          >
            <div>
              <div className="px-4 py-3 border-b border-[var(--border-card)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#2563EB] shrink-0" aria-hidden="true" />
                  <h2 className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                    {isVi ? 'Trợ lý phân tích' : 'Analysis assistant'}
                  </h2>
                </div>
                <button
                  type="button"
                  data-testid="overview-ai-collapse-btn"
                  onClick={() => setAiRailOpen(false)}
                  className="px-2 py-0.5 rounded-md border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[10.5px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-0.5 cursor-pointer shrink-0"
                >
                  <span>{isVi ? 'Thu gọn' : 'Collapse'}</span>
                  <ChevronRight className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>

              <div className="p-4 space-y-3 text-xs">
                <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-2.5 space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between gap-2 text-[var(--text-secondary)]">
                    <span>{isVi ? 'Pha Markov' : 'Regime'}</span>
                    <strong className="text-[var(--text-primary)] text-right truncate">
                      {canRenderModel
                        ? isVi ? instDesk.regimeResult.labelVi : instDesk.regimeResult.labelEn
                        : '—'}
                    </strong>
                  </div>
                  <div className="flex justify-between gap-2 text-[var(--text-secondary)]">
                    <span>Realized / STH</span>
                    <strong className="text-[var(--text-primary)] tabular-nums">
                      {canRenderModel
                        ? `$${Math.round(unified.realizedPrice / 1000)}k / $${Math.round(unified.sthCostBasis / 1000)}k`
                        : '—'}
                    </strong>
                  </div>
                  <div className="flex justify-between gap-2 text-[var(--text-secondary)]">
                    <span>{isVi ? 'Tâm lý (F&G)' : 'Sentiment (F&G)'}</span>
                    <strong className="text-[#2563EB] dark:text-blue-400 tabular-nums">
                      {Math.round(fngVal)}/100
                    </strong>
                  </div>
                </div>

                <div className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  {isVi ? 'Câu hỏi gợi ý' : 'Suggested questions'}
                </div>
                <div className="space-y-1.5">
                  {[
                    isVi
                      ? 'Mô hình điều chỉnh ngân sách hôm nay thế nào?'
                      : 'How does the model adjust today’s budget?',
                    isVi
                      ? 'Rủi ro chính nào đang kìm hãm đà tăng ngắn hạn?'
                      : 'What key risks are capping short-term momentum?',
                    isVi
                      ? 'So sánh tích sản Bitcoin với Vàng SJC & tiết kiệm VND hiện tại'
                      : 'Compare BTC accumulation vs SJC Gold & VND savings today',
                  ].map((promptText, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => openAiWithPrompt(promptText)}
                      className="w-full text-left px-2.5 py-2 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] hover:border-[#2563EB]/40 hover:bg-[#2563EB]/[0.04] text-[11px] font-medium text-[var(--text-primary)] leading-snug transition-colors cursor-pointer"
                    >
                      {promptText}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-4 py-2.5 border-t border-[var(--border-card)] bg-[var(--bg-elevated)]/50 rounded-b-xl">
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(
                    isVi
                      ? 'Tóm tắt nhanh trạng thái thị trường hôm nay từ dữ liệu D1 hiện tại'
                      : 'Summarize current live D1 market regime and action plan'
                  )
                }
                className="w-full py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-bold text-center cursor-pointer"
              >
                {isVi ? 'Mở trợ lý AI →' : 'Open Full AI Copilot →'}
              </button>
            </div>
          </section>
        )}
      </div>

      <MacroCatalystStrip isVi={isVi} />

      {/* Unified FX, SJC Gold & Macro Plumbing Strip */}
      <details
        data-testid="overview-macro-strip"
        className="group rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)]"
      >
        <summary className="list-none flex items-center justify-between gap-2 px-4 py-2.5 text-xs font-semibold text-[var(--text-secondary)] cursor-pointer select-none">
          <span>
            {isVi ? 'Tỷ giá, vàng & dữ liệu vĩ mô' : 'USDT/VND FX, SJC Gold & Macro Metrics'}
          </span>
          <ChevronDown
            className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>
        <div className="px-4 pb-3 pt-2 border-t border-[var(--border-card)] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigateToTab('portfolio')}
              className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer tabular-nums"
            >
              {hasUsableQuote ? (
                <>
                  1 BTC ≈{' '}
                  <strong className="text-[#D97706] dark:text-amber-400">
                    {btcInSjcGoldTaels.toFixed(1)}
                  </strong>{' '}
                  {isVi ? 'lượng SJC' : 'SJC taels'}
                </>
              ) : (
                <span>{isVi ? 'SJC · cần báo giá' : 'SJC · quote required'}</span>
              )}
            </button>
            <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
              USDT/VND ({fxLabel}):{' '}
              <strong className="text-[var(--text-primary)]">
                {Math.round(p2pRate).toLocaleString('vi-VN')} ₫
              </strong>{' '}
              <span className={p2pPremiumPct > 2.5 ? 'text-[#D97706]' : 'text-[#16865C]'}>
                ({p2pPremiumPct >= 0 ? '+' : ''}
                {p2pPremiumPct.toFixed(2)}%)
              </span>
            </span>
            {fredMacro?.fedNetLiquidityTrillions != null && (
              <button
                type="button"
                onClick={() => navigateToTab('research')}
                className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] hover:border-[#2563EB]/40 cursor-pointer tabular-nums"
              >
                Net Liq:{' '}
                <strong className="text-[var(--text-primary)]">
                  ${fredMacro.fedNetLiquidityTrillions.toFixed(2)}T
                </strong>
                {fredMacro.fedNetLiquidity4wRocPct != null && (
                  <span
                    className={
                      fredMacro.fedNetLiquidity4wRocPct >= 0
                        ? 'text-[#16865C] dark:text-emerald-400'
                        : 'text-[#DC5757] dark:text-rose-400'
                    }
                  >
                    {' '}
                    ({fredMacro.fedNetLiquidity4wRocPct >= 0 ? '+' : ''}
                    {fredMacro.fedNetLiquidity4wRocPct.toFixed(1)}% 4W)
                  </span>
                )}
              </button>
            )}
            {fredMacro?.yieldCurve10y2yBps != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                10Y−2Y:{' '}
                <strong className="text-[var(--text-primary)]">
                  {fredMacro.yieldCurve10y2yBps >= 0 ? '+' : ''}
                  {fredMacro.yieldCurve10y2yBps}bp
                </strong>
              </span>
            )}
            {fredMacro?.us10yYieldPct != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                US10Y: <strong className="text-[var(--text-primary)]">{fredMacro.us10yYieldPct.toFixed(2)}%</strong>
              </span>
            )}
            {fredMacro?.vixIndex != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                VIX:{' '}
                <strong
                  className={
                    fredMacro.vixIndex >= 25
                      ? 'text-[#DC5757] dark:text-rose-400'
                      : fredMacro.vixIndex >= 20
                      ? 'text-[#D97706] dark:text-amber-400'
                      : 'text-[#16865C] dark:text-emerald-400'
                  }
                >
                  {fredMacro.vixIndex.toFixed(2)}
                </strong>
              </span>
            )}
            {fredMacro?.iceDxyIndex != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                DXY: <strong className="text-[var(--text-primary)]">{fredMacro.iceDxyIndex.toFixed(2)}</strong>
              </span>
            )}
            {fredMacro?.xauUsd != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                XAU: <strong className="text-[var(--text-primary)]">${Math.round(fredMacro.xauUsd).toLocaleString('en-US')}</strong>
              </span>
            )}
            {fredMacro?.brentUsd != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                Brent: <strong className="text-[var(--text-primary)]">${fredMacro.brentUsd.toFixed(2)}</strong>
              </span>
            )}
            {fredMacro?.vnIndex != null && (
              <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
                VN-Index:{' '}
                <strong className="text-[var(--text-primary)]">
                  {fredMacro.vnIndex.toLocaleString('en-US', {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}
                </strong>
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigateToTab('research')}
            className="font-sans font-semibold text-[#2563EB] dark:text-blue-400 hover:underline cursor-pointer shrink-0"
          >
            {isVi ? 'Xem trang Vĩ mô →' : 'Open Macro →'}
          </button>
        </div>
      </details>

      {/* Simple Mode Toggle for Secondary Technical Sections */}
      {!isPro && (
        <div className="flex justify-center">
          <button
            type="button"
            data-testid="overview-secondary-toggle"
            aria-expanded={showSecondaryDetails}
            onClick={() => setShowSecondaryDetails((prev) => !prev)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-xs font-bold text-[var(--text-primary)] shadow-card transition-colors cursor-pointer"
          >
            <span>
              {showSecondaryDetails
                ? isVi
                  ? 'Thu gọn chi tiết chu kỳ & câu hỏi nhanh'
                  : 'Hide Secondary Cycle & Q&A Details'
                : isVi
                ? 'Xem thêm chi tiết chu kỳ, biểu đồ & 5 câu hỏi nhanh'
                : 'Show Secondary Cycle Chart, KPIs & 5 Quick Questions'}
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[var(--text-muted)] transition-transform ${
                showSecondaryDetails ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
      )}

      {(isPro || showSecondaryDetails) && (
        <ModuleBoundary vi={isVi}>
          <Suspense
            fallback={
              <div className="h-[240px] w-full animate-pulse rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
            }
          >
            <OverviewSecondaryDetails
              isVi={isVi}
              isPro={isPro}
              currency={currency}
              hasUsableQuote={hasUsableQuote}
              canRenderModel={canRenderModel}
              nowMs={sources.now}
              sthDate={sources.sthDate}
              ticker={ticker}
              mempool={mempool}
              fngVal={fngVal}
              score={score}
              p2pPremiumPct={p2pPremiumPct}
              quantData={quantData}
              unified={unified}
              instDesk={instDesk}
              livePrice={livePrice}
              p2pRate={p2pRate}
            />
          </Suspense>
        </ModuleBoundary>
      )}

      {/* Live Catalyst Wire */}
      {realNews.length > 0 && (
        <SectionCard
          title={isVi ? 'Tin Nóng BTC & Vĩ Mô (Live Wire)' : 'Live BTC & Macro Wire'}
          subtitle={
            isVi
              ? 'CoinDesk, The Block, Cointelegraph, Fed/SEC & ThunderFeed'
              : 'CoinDesk, The Block, Cointelegraph, Fed/SEC & ThunderFeed'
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

      {/* Footer Audit Bar */}
      <footer className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs">
        <button
          type="button"
          onClick={() => navigateToTab('verify')}
          data-testid="overview-sha256-badge"
          className="inline-flex items-center gap-2 font-bold text-[#16865C] dark:text-emerald-400 hover:underline cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            {isVi ? 'Kiểm tra sổ SHA-256 và bằng chứng thời gian' : 'Verify SHA-256 & timestamp evidence'}
          </span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>
        <span className="text-[11px] font-mono text-[var(--text-muted)]">
          {scoreSourceLabel}
        </span>
      </footer>
    </div>
  );
};

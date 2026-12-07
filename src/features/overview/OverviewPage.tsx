import React, { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  PlusCircle,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import { useTerminalStore } from '../../store/useTerminalStore';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { formatSignedPct } from '../../lib/formatters';
import {
  describeCycleScore,
  describeFearGreed,
  describeMempoolPlain,
  describeMvrvPlain,
  describeValuationVsFair,
} from '../../lib/plainQuantCopy';
import { navigateToTab } from '../../lib/router';
import { buildDualHorizonSynthesis } from '../../domain/quant/dualHorizonSynthesis';
import { TradingViewAccumulationSplineChart } from './TradingViewAccumulationSplineChart';
import {
  FormulaDisclosure,
  MetricKpiCard,
  SectionCard,
  SignalTone,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const OverviewPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const ticker = useTerminalStore((s) => s.ticker);
  const realFutures = useTerminalStore((s) => s.realFutures);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const macro = useTerminalStore((s) => s.macro);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const isSpotHydrated = useTerminalStore((s) => s.isSpotHydrated);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
  const isQuantPipelineInitialized = useTerminalStore((s) => s.isQuantPipelineInitialized);
  const mempool = useTerminalStore((s) => s.mempool);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setBudgetModalOpen = useTerminalStore((s) => s.setBudgetModalOpen);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);
  const [aiRailOpen, setAiRailOpen] = useState(true);

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const isColdLoading = !isSpotHydrated;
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
    isSwrRevalidating,
  } = useLiveV3Allocation();
  const showKernelSkeleton = !isAllocationHydrated;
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
  const suggestedUsd = Math.round(v3Allocation.totalBudgetUsd);
  const suggestedVnd = Math.round(suggestedUsd * p2pRate);
  const suggestedBtc = livePrice > 0 ? suggestedUsd / livePrice : 0;

  const scoreCopy = describeCycleScore(score, isVi);
  const valCopy = describeValuationVsFair(livePrice, unified.powerLawFairValue, isVi);
  const mvrvCopy = describeMvrvPlain(unified.mvrv, isVi);
  const fngVal = quantMaster?.axes?.sentimentAndFlow?.fngValue ?? macro?.fearGreedIndex ?? 28;
  const fngCopy = describeFearGreed(fngVal, isVi);
  const feeSat = mempool?.halfHourFee ?? 2;
  const feeCopy = describeMempoolPlain(feeSat, livePrice, isVi);

  const scoreTone: SignalTone =
    score >= 70 ? 'positive' : score >= 45 ? 'info' : score >= 30 ? 'warning' : 'negative';
  const valPct =
    unified.powerLawFairValue > 0
      ? ((livePrice - unified.powerLawFairValue) / unified.powerLawFairValue) * 100
      : 0;
  const mvrvGainPct = Math.round((unified.mvrv - 1) * 100);
  const nuplPct = Math.round((1 - 1 / Math.max(0.1, unified.mvrv)) * 100);
  const sthUnderWater = livePrice < unified.sthCostBasis;
  const dist200wPct =
    unified.floorSma200w > 0
      ? ((livePrice - unified.floorSma200w) / unified.floorSma200w) * 100
      : 0;
  const coneMedianDriftPct =
    livePrice > 0 ? ((instDesk.cone90d.p50 - livePrice) / livePrice) * 100 : 0;
  const fundingPct = (realFutures?.fundingRate ?? derivatives?.fundingRate ?? 0) * 100;
  const daysSinceGenesis = Math.floor((Date.now() - Date.UTC(2009, 0, 3)) / 86400_000);
  const daysSinceAth = quantData.daysSinceCyclePeak ?? 409;

  const formatMoney = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  // 5 Core Institutional Research Questions rendered as a spacious 1-column Accordion
  const coreQuestions = [
    {
      num: '01',
      qVi: 'Bitcoin hiện đang đắt hay rẻ?',
      qEn: 'Is Bitcoin cheap or expensive today?',
      aVi: valCopy.headline,
      aEn: valCopy.headline,
      detailVi: `Giá hiện tại đang chênh ${formatSignedPct(valPct, 1)} so với mô hình Power Law ($${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}). Bạn có thể kiểm tra chi tiết nến ngày/tuần và các dải định giá lịch sử trên trang Thị Trường.`,
      detailEn: `Spot trades ${formatSignedPct(valPct, 1)} relative to Power Law fair value ($${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}). Inspect full historical bands on Market.`,
      tone: (valPct <= -10 ? 'positive' : valPct <= 20 ? 'info' : 'warning') as SignalTone,
      targetTab: 'candles' as const,
    },
    {
      num: '02',
      qVi: 'Dữ liệu On-Chain & Chu kỳ nói gì?',
      qEn: 'What do On-Chain & Cycles indicate?',
      aVi: isPro
        ? `MVRV − 1: ${formatSignedPct(mvrvGainPct, 0)} · NUPL: ${formatSignedPct(nuplPct, 0)}`
        : mvrvCopy.headline,
      aEn: isPro
        ? `MVRV − 1: ${formatSignedPct(mvrvGainPct, 0)} · NUPL: ${formatSignedPct(nuplPct, 0)}`
        : mvrvCopy.headline,
      detailVi: `Chỉ số MVRV hiện ở ${unified.mvrv.toFixed(2)}× (Realized Price ~$${Math.round(unified.realizedPrice).toLocaleString('en-US')}), giá vốn nhóm ngắn hạn STH ~$${Math.round(unified.sthCostBasis).toLocaleString('en-US')}. Xem 7 đồng hồ nhiệt Bitbo và đồ thị 365D trên Chu Kỳ & On-Chain.`,
      detailEn: `MVRV sits at ${unified.mvrv.toFixed(2)}x (Realized Price ~$${Math.round(unified.realizedPrice).toLocaleString('en-US')}) with STH cost basis near $${Math.round(unified.sthCostBasis).toLocaleString('en-US')}.`,
      tone: (sthUnderWater ? 'warning' : unified.mvrv <= 1.5 ? 'positive' : 'warning') as SignalTone,
      targetTab: 'models' as const,
    },
    {
      num: '03',
      qVi: 'Đòn bẩy phái sinh có quá nóng?',
      qEn: 'Is derivatives leverage overheated?',
      aVi:
        fundingPct > 0.03
          ? isVi
            ? 'Nóng (cẩn thận quét Long)'
            : 'Heated Longs'
          : isVi
          ? 'Lành mạnh / Không quá nóng'
          : 'Healthy leverage',
      aEn: fundingPct > 0.03 ? 'Heated Longs' : 'Healthy leverage',
      detailVi: `Funding Rate trung bình 8h hiện ở ${fundingPct >= 0 ? '+' : ''}${fundingPct.toFixed(4)}%. Theo dõi tổng Open Interest toàn cầu (Binance + CME + Hyperliquid), tỷ lệ Put/Call và bản đồ cụm thanh lý ở trang Phái Sinh.`,
      detailEn: `Average 8H Funding sits at ${fundingPct >= 0 ? '+' : ''}${fundingPct.toFixed(4)}%. Inspect global Open Interest and liquidation magnets on Derivatives.`,
      tone: (fundingPct > 0.03 ? 'warning' : 'positive') as SignalTone,
      targetTab: 'derivatives' as const,
    },
    {
      num: '04',
      qVi: isPro
        ? 'Mô hình OU 90D (Tin cậy 80%: P10–P90)?'
        : 'Vùng giá ước tính 3 tháng tới?',
      qEn: isPro
        ? '90D OU Cone (80% CI: P10–P90)?'
        : 'Estimated 3-Month Price Range?',
      aVi: isPro
        ? `$${Math.round(instDesk.cone90d.p10).toLocaleString()}–$${Math.round(
            instDesk.cone90d.p90
          ).toLocaleString()} (P50 ${formatSignedPct(coneMedianDriftPct, 1)})`
        : `${formatMoney(instDesk.cone90d.p10)}–${formatMoney(instDesk.cone90d.p90)}`,
      aEn: isPro
        ? `$${Math.round(instDesk.cone90d.p10).toLocaleString()}–$${Math.round(
            instDesk.cone90d.p90
          ).toLocaleString()} (P50 ${formatSignedPct(coneMedianDriftPct, 1)})`
        : `${formatMoney(instDesk.cone90d.p10)}–${formatMoney(instDesk.cone90d.p90)}`,
      detailVi: `Biên độ tin cậy 80% theo Ornstein-Uhlenbeck & Student-t Monte Carlo tại kỳ hạn 90 ngày (chỉ mang tính tham chiếu kịch bản định lượng, trọng số hồi quy < 20% theo chuẩn v6.2).`,
      detailEn: `80% confidence interval across 90-day Ornstein-Uhlenbeck & Student-t simulations (kept strictly < 20% weight in v6.2 Hard Gate sizing).`,
      tone: 'info' as SignalTone,
      targetTab: 'quant' as const,
    },
    {
      num: '05',
      qVi: 'Kiểm chứng lịch sử & thành tích SHA-256?',
      qEn: 'Is live SHA-256 Proof-of-Alpha verified?',
      aVi: isVi ? 'Xem Proof-of-Alpha & D1' : 'View Live Proof-of-Alpha',
      aEn: 'View Live Proof-of-Alpha',
      detailVi: `Toàn bộ dự báo hằng ngày và lịch sử chuyển trạng thái Hard Gate được niêm phong bằng chuỗi SHA-256 + Merkle Root và neo lên Bitcoin Mainnet (OpenTimestamps).`,
      detailEn: `Daily out-of-sample forecasts and Hard Gate transitions are sealed via SHA-256 + Merkle Root and anchored via OpenTimestamps.`,
      tone: 'positive' as SignalTone,
      targetTab: 'verify' as const,
    },
  ];

  const sjcGoldTaelVnd = VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldPriceTrieuVndPerLuong * 1_000_000;
  const btcInSjcGoldTaels =
    livePrice > 1000 && p2pRate > 1000 ? (livePrice * p2pRate) / sjcGoldTaelVnd : 0;
  const p2pPremiumPct = Number.isFinite(ticker.p2pPremiumPercent) ? ticker.p2pPremiumPercent : 0;

  return (
    <div className="space-y-6" data-testid="overview-page">
      {/* P0.1 Trust Bar: SHA-256 Bitcoin Block Verification + BTC vs Vàng SJC / USDT P2P */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] px-4 py-2.5 shadow-card">
        <button
          type="button"
          onClick={() => navigateToTab('verify')}
          data-testid="overview-sha256-badge"
          className="inline-flex items-center gap-2 text-xs font-bold text-[#16865C] dark:text-emerald-400 hover:underline cursor-pointer"
        >
          <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>
            {isVi
              ? 'Xác minh SHA-256 + Bitcoin Block (OpenTimestamps · Read-only)'
              : 'SHA-256 + Bitcoin Block Verified (OpenTimestamps · Read-only)'}
          </span>
          <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        </button>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
          <button
            type="button"
            onClick={() => navigateToTab('portfolio')}
            className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer tabular-nums"
          >
            {isColdLoading ? (
              <span className="inline-block h-3 w-28 rounded bg-[var(--bg-subtle)] animate-pulse align-middle" />
            ) : (
              <>
                {isVi ? '1 BTC ≈ ' : '1 BTC ≈ '}
                <strong className="text-[#D97706] dark:text-amber-400">
                  {btcInSjcGoldTaels.toFixed(1)}
                </strong>{' '}
                {isVi ? 'lượng SJC' : 'SJC Gold taels'}
              </>
            )}
          </button>
          <span className="px-2.5 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-card)] text-[var(--text-secondary)] tabular-nums">
            USDT/VND P2P:{' '}
            <strong className="text-[var(--text-primary)]">
              {Math.round(p2pRate).toLocaleString('vi-VN')}₫
            </strong>{' '}
            <span className={p2pPremiumPct > 2.5 ? 'text-[#D97706]' : 'text-[#16865C]'}>
              ({p2pPremiumPct >= 0 ? '+' : ''}
              {p2pPremiumPct.toFixed(2)}%)
            </span>
          </span>
        </div>
      </div>

      {/* Indicator Health Banner (Spec v6.1 Section 3.3) */}
      {isAllocationHydrated && v61HardGate.indicatorHealth.alertTextVi && (
        <div
          data-testid="indicator-health-banner"
          className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-[var(--text-primary)]"
        >
          <ShieldAlert className="w-4 h-4 text-[#D97706] dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <div className="font-bold text-[#B45309] dark:text-amber-300">
              {isVi ? 'Cảnh báo Sức Khỏe Chỉ Báo (Indicator Health v6.1)' : 'Indicator Health Warning (v6.1)'}
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              {isVi ? v61HardGate.indicatorHealth.alertTextVi : v61HardGate.indicatorHealth.alertTextEn}
            </p>
          </div>
        </div>
      )}

      {/* ROW 1: HERO DAILY ACTION + COLLAPSIBLE AI SIDEBAR */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        {/* Hero Verdict & DCA Sizing Card */}
        <SectionCard
          className={aiRailOpen ? 'xl:col-span-8' : 'xl:col-span-12'}
          title={
            <span className="text-balance">
              {isVi ? 'Hôm Nay Nên Làm Gì Với Bitcoin?' : 'What Should You Do With Bitcoin Today?'}
            </span>
          }
          subtitle={
            isVi
              ? 'Kết luận tự động tổng hợp từ 6 trụ cột định giá, dòng tiền và tâm lý thị trường.'
              : 'Live synthesis across valuation floors, on-chain profit/loss, and market sentiment.'
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              {showKernelSkeleton ? (
                <div
                  data-testid="overview-score-skeleton"
                  aria-label={isVi ? 'Đang đồng bộ điểm định giá tích sản' : 'Syncing contrarian valuation score'}
                  className="h-7 w-56 rounded-full bg-[var(--bg-subtle)] animate-pulse"
                />
              ) : (
                <TrafficLightBadge tone={scoreTone} wrap>
                  <span data-testid="overview-valuation-score-badge">
                    {isPro
                      ? isVi
                        ? 'Điểm Định Giá Tích Sản (Contrarian)'
                        : 'Contrarian Valuation'
                      : isVi
                      ? 'Điểm Cơ Hội Mua'
                      : 'Buy Opportunity Score'}{' '}
                    · {score}/100
                    {(isSwrRevalidating || (isLoadingRealData && !isQuantPipelineInitialized)) && (
                      <span
                        data-testid="overview-swr-refreshing-badge"
                        className="ml-1 opacity-80 font-normal"
                      >
                        · {isVi ? 'Đang làm mới...' : 'Refreshing...'}
                      </span>
                    )}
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
          <div className="space-y-5">
            {/* Dual-Horizon Synthesis Card (1-3Y Cycle Value vs 30D Momentum) */}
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
                className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 space-y-3"
              >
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
                  <div className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] tracking-tight">
                    {dualSynthesis.synthesizedVerdict}
                  </div>
                  <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    <strong className="text-[#2563EB] dark:text-blue-400">
                      {isVi ? 'Hành động:' : 'Action:'}
                    </strong>{' '}
                    {dualSynthesis.executionDirective}
                  </p>
                </div>
              </div>
            )}

            {/* Suggested Periodic Buy Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="min-w-0 overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi ? `Số tiền gợi ý mua ${periodLabelVi}` : `Suggested Buy ${periodLabelEn}`}
                </div>
                {showKernelSkeleton ? (
                  <div className="space-y-2 mt-2" data-testid="overview-buy-skeleton">
                    <div className="h-7 w-28 rounded bg-[var(--bg-subtle)] animate-pulse" />
                    <div className="h-3.5 w-36 rounded bg-[var(--bg-subtle)] animate-pulse" />
                  </div>
                ) : (
                  <>
                    <div className="text-2xl font-extrabold text-[#172B45] dark:text-white tabular-nums mt-1">
                      {formatMoney(suggestedUsd)}
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5 tabular-nums">
                      {currency === 'USD'
                        ? `≈ ${suggestedVnd.toLocaleString('vi-VN')} ₫`
                        : `≈ $${suggestedUsd.toLocaleString('en-US')}`}{' '}
                      · ~{suggestedBtc.toFixed(5)} BTC
                    </div>
                  </>
                )}
              </div>

              <div
                className="min-w-0 overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-3.5"
                title={showKernelSkeleton ? undefined : v3Allocation.formulaBreakdown}
              >
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi
                    ? 'Hệ số áp dụng sau Khóa an toàn (Hard Gate)'
                    : 'Hard Gate Applied Multiplier'}
                </div>
                {showKernelSkeleton ? (
                  <div className="space-y-2 mt-2" data-testid="overview-hardgate-skeleton">
                    <div className="h-7 w-20 rounded bg-[var(--bg-subtle)] animate-pulse" />
                    <div className="h-3.5 w-32 rounded bg-[var(--bg-subtle)] animate-pulse" />
                    <div className="h-3 w-40 rounded bg-[var(--bg-subtle)] animate-pulse" />
                  </div>
                ) : (
                  <>
                    <div className="flex flex-col gap-0.5 mt-1 min-w-0">
                      <span
                        data-testid="hard-gate-applied-mult"
                        className="text-2xl font-extrabold text-[#2563EB] dark:text-blue-400 tabular-nums shrink-0"
                      >
                        {mult.toFixed(2)}×
                      </span>
                      <span
                        data-testid="hard-gate-optimal-kelly"
                        className="text-[11px] font-mono text-[var(--text-muted)] tabular-nums whitespace-normal break-words"
                      >
                        {isVi ? 'Optimal Kelly:' : 'Optimal Kelly:'} {v61HardGate.rawOptimalKelly.toFixed(2)}×
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5 leading-snug">
                      {isVi
                        ? `Trần an toàn [${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}×] · Hồi quy cũ ${v61HardGate.legacyRegressionWeightPct}% (<20%)`
                        : `Gate band [${v61HardGate.minMultiplier.toFixed(1)}×–${v61HardGate.maxMultiplier.toFixed(1)}×] · Legacy Reg ${v61HardGate.legacyRegressionWeightPct}%`}
                    </div>
                  </>
                )}
              </div>

              <div className="min-w-0 overflow-hidden rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-3.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi ? '200W MA (Tham chiếu dài hạn)' : '200W MA (Long-Term Reference)'}
                </div>
                <div
                  className={`text-2xl font-extrabold tabular-nums mt-1 ${
                    livePrice < unified.floorSma200w
                      ? 'text-[#D97706] dark:text-amber-400'
                      : 'text-[#16865C] dark:text-emerald-400'
                  }`}
                >
                  ${Math.round(unified.floorSma200w).toLocaleString('en-US')}
                </div>
                <div className="text-[10.5px] text-[var(--text-muted)] mt-0.5 leading-snug">
                  {isColdLoading ? (
                    <span className="inline-block h-3.5 w-32 rounded bg-[var(--bg-subtle)] animate-pulse" />
                  ) : livePrice < unified.floorSma200w ? (
                    isVi ? (
                      `Thấp hơn 200W ${Math.abs(dist200wPct).toFixed(1)}% · Hỗ trợ kế: Realized $${(unified.realizedPrice / 1000).toFixed(1)}k`
                    ) : (
                      `${Math.abs(dist200wPct).toFixed(1)}% below 200W · Support: Realized $${(unified.realizedPrice / 1000).toFixed(1)}k`
                    )
                  ) : isVi ? (
                    `Cao hơn 200W ${formatSignedPct(dist200wPct, 1)}`
                  ) : (
                    `${formatSignedPct(dist200wPct, 1)} above 200W MA`
                  )}
                </div>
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
                {v3Allocation.tranches.map((tr) => {
                  const trVnd = Math.round(tr.amountUsd * p2pRate);
                  const trBtc = tr.limitPriceUsd > 0 ? tr.amountUsd / tr.limitPriceUsd : 0;
                  const titleLabel =
                    tr.tier === 'MARKET_SPOT'
                      ? isVi
                        ? isPro
                          ? 'Tầng 1: Spot Khớp Ngay'
                          : 'Bước 1: Mua Ngay Giá Hiện Tại'
                        : isPro
                        ? 'Tier 1: Market Spot'
                        : 'Step 1: Buy Now'
                      : tr.tier === 'LIMIT_LIQUIDATION'
                      ? isVi
                        ? isPro
                          ? 'Tầng 2: Limit Nhịp Rũ (14D)'
                          : 'Bước 2: Đặt Chờ Giảm Nhẹ'
                        : isPro
                        ? 'Tier 2: Tactical Limit (14D)'
                        : 'Step 2: Dip Limit Order'
                      : isVi
                      ? isPro
                        ? 'Tầng 3: Limit Sàn On-Chain (14D)'
                        : 'Bước 3: Dự Phòng Giá Rẻ Sâu'
                      : isPro
                      ? 'Tier 3: Floor Limit (14D)'
                      : 'Step 3: Deep Value Reserve';
                  return (
                    <div
                      key={tr.tier}
                      className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5 space-y-1"
                    >
                      <div className="flex items-start justify-between gap-1.5 text-[10.5px] font-bold text-[var(--text-secondary)] leading-snug">
                        <span>{titleLabel}</span>
                        <span className="font-mono text-[#2563EB] dark:text-blue-300 shrink-0">
                          {Math.round(tr.weight * 100)}%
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

            {/* Model Output Disclaimer + Two-Sided Downside Risk & Invalidation Box */}
            <div className="rounded-lg border border-[#D97706]/30 bg-[#D97706]/[0.06] dark:bg-amber-500/10 px-3.5 py-2.5 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-[#B45309] dark:text-amber-300">
                <span>
                  {isVi
                    ? '⚠️ Rủi ro ngược chiều & Điều gì có thể làm mô hình sai?'
                    : '⚠️ Downside Risks & What Could Invalidate the Model?'}
                </span>
                <span className="font-mono text-[10px]">
                  {isVi
                    ? `Đỉnh→Hiện tại: ${daysSinceAth} ngày · STH: ${unified.sthDiscountPct.toFixed(1)}%`
                    : `Peak→Now: ${daysSinceAth}d · STH: ${unified.sthDiscountPct.toFixed(1)}%`}
                </span>
              </div>
              <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                {livePrice < unified.realizedPrice
                  ? isVi
                    ? `Giá hiện nằm dưới cả 200W MA (${dist200wPct.toFixed(1)}%) và Realized Price ($${Math.round(unified.realizedPrice).toLocaleString()}) — vùng chiết khấu sâu hiếm gặp trong lịch sử; hỗ trợ dài hạn kế tiếp tại Đáy Power-Law ($${Math.round(unified.powerLawFloorSupport).toLocaleString()}).`
                    : `Spot trades below both the 200W MA (${dist200wPct.toFixed(1)}%) and Realized Price ($${Math.round(unified.realizedPrice).toLocaleString()}) — a rare deep-value regime with structural Power-Law support near $${Math.round(unified.powerLawFloorSupport).toLocaleString()}.`
                  : livePrice < unified.floorSma200w
                  ? isVi
                    ? `Giá hiện nằm dưới 200W MA (${dist200wPct.toFixed(1)}%) và nhóm mua ngắn hạn STH (~$${Math.round(unified.sthCostBasis).toLocaleString()}) đang ${unified.sthDiscountPct < 0 ? `lỗ ${Math.abs(unified.sthDiscountPct).toFixed(1)}%` : `lãi +${unified.sthDiscountPct.toFixed(1)}%`}. Nếu áp lực bán tiếp diễn, vùng hỗ trợ cấu trúc kế tiếp nằm tại Realized Price ($${Math.round(unified.realizedPrice).toLocaleString()}) và đáy chu kỳ Power-Law ($${Math.round(unified.powerLawFloorSupport).toLocaleString()}).`
                    : `Spot trades below the 200W MA (${dist200wPct.toFixed(1)}%) while Short-Term Holders (~$${Math.round(unified.sthCostBasis).toLocaleString()}) sit at ${unified.sthDiscountPct.toFixed(1)}%. Continued ETF outflows put focus on Realized Price ($${Math.round(unified.realizedPrice).toLocaleString()}) and Power-Law Floor ($${Math.round(unified.powerLawFloorSupport).toLocaleString()}).`
                  : isVi
                  ? `Giá đang cao hơn 200W MA (+${dist200wPct.toFixed(1)}%) với mốc giá vốn ngắn hạn STH tại ~$${Math.round(unified.sthCostBasis).toLocaleString()} (${unified.sthDiscountPct >= 0 ? '+' : ''}${unified.sthDiscountPct.toFixed(1)}%). Nếu dòng tiền ETF đảo chiều rút ròng hoặc vĩ mô thắt chặt, giá luôn có thể kiểm định lại 200W MA ($${Math.round(unified.floorSma200w).toLocaleString()}) và Realized Price ($${Math.round(unified.realizedPrice).toLocaleString()}).`
                  : `Spot trades +${dist200wPct.toFixed(1)}% above the 200W MA with STH cost basis at ~$${Math.round(unified.sthCostBasis).toLocaleString()} (${unified.sthDiscountPct >= 0 ? '+' : ''}${unified.sthDiscountPct.toFixed(1)}%). ETF outflow reversals or macro tightening can trigger retests of the 200W MA ($${Math.round(unified.floorSma200w).toLocaleString()}) and Realized Price ($${Math.round(unified.realizedPrice).toLocaleString()}).`}
              </p>
              <div className="text-[10.5px] font-semibold text-[var(--text-muted)] pt-0.5">
                {isVi
                  ? '⚖️ Kết quả tính toán tự động từ mô hình định lượng, không phải khuyến nghị đầu tư tài chính.'
                  : '⚖️ Automated quantitative model output — not financial or investment advice.'}
              </div>
            </div>

            {/* Primary Action Buttons */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setAddTransactionModalOpen(true)}
                className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Ghi nhận lệnh mua DCA' : 'Log DCA Purchase'}</span>
              </button>
              <button
                type="button"
                onClick={() => setBudgetModalOpen(true)}
                className="px-3.5 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                <span>{isVi ? 'Đổi ngân sách mỗi kỳ' : 'Edit Periodic Budget'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(
                    isVi
                      ? 'Giải thích ngắn gọn dễ hiểu hôm nay có nên mua Bitcoin không và nên chia vốn thế nào?'
                      : 'Explain in plain English whether today is a good zone to accumulate Bitcoin and how to size it.'
                  )
                }
                className="px-3.5 py-2 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isVi ? 'Hỏi AI giải thích dễ hiểu' : 'Ask AI Plain Summary'}</span>
              </button>
            </div>
          </div>
        </SectionCard>

        {/* Collapsible Right AI Column (reads live D1 snapshot + 3 suggested 1-tap prompts) */}
        {aiRailOpen && (
          <section
            data-testid="overview-ai-sidebar"
            className="xl:col-span-4 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] flex flex-col justify-between"
          >
            <div>
              <div className="px-4 py-3 border-b border-[var(--border-card)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-4 h-4 text-[#2563EB] shrink-0" aria-hidden="true" />
                  <h2 className="text-xs font-extrabold text-[var(--text-primary)] truncate">
                    {isVi ? 'Trợ Lý AI (Snapshot D1)' : 'AI Analyst (D1 Live)'}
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
                <div className="rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)] p-2.5 space-y-1 font-mono text-[11px]">
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Spot / MVRV:</span>
                    <strong className="text-[var(--text-primary)]">
                      {isColdLoading ? '—' : `$${Math.round(livePrice).toLocaleString('en-US')} (${unified.mvrv.toFixed(2)}×)`}
                    </strong>
                  </div>
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Hard Gate / BMA:</span>
                    <strong className="text-[#2563EB] dark:text-blue-400">
                      {showKernelSkeleton
                        ? '—'
                        : `${v61HardGate.appliedMultiplier.toFixed(2)}× · ${dualSynthesis.momentumTier.probUpPct.toFixed(0)}%`}
                    </strong>
                  </div>
                </div>

                <div className="text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                  {isVi ? '3 Câu Hỏi Nhanh 1 Chạm' : '3 One-Tap Prompts'}
                </div>
                <div className="space-y-1.5">
                  {[
                    isVi
                      ? `Tại sao Hard Gate đang giữ mức ${v61HardGate.appliedMultiplier.toFixed(2)}× dù MVRV = ${unified.mvrv.toFixed(2)}×?`
                      : `Why does Hard Gate cap sizing at ${v61HardGate.appliedMultiplier.toFixed(2)}x with MVRV ${unified.mvrv.toFixed(2)}x?`,
                    isVi
                      ? 'Điều kiện nào để dòng tiền ETF & Coinbase xác nhận mở khóa 1.25×–1.85×?'
                      : 'What triggers unlock 1.25x–1.85x accumulation?',
                    isVi
                      ? 'So sánh tích sản Bitcoin với Vàng SJC & gửi tiết kiệm VND hiện tại'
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
                {isVi ? 'Mở Hộp Thoại AI Đầy Đủ →' : 'Open Full AI Copilot →'}
              </button>
            </div>
          </section>
        )}
      </div>

      {/* ROW 1.5: 5 CORE MARKET QUESTIONS (WIDE 1-COLUMN ACCORDION — SPEC v6.2) */}
      <SectionCard
        title={isVi ? '5 Câu Hỏi Cốt Lõi Về Thị Trường' : '5 Core Market Research Questions'}
        subtitle={
          isVi
            ? 'Bấm vào từng dòng để mở giải thích nhanh hoặc đi thẳng tới trang phân tích chuyên sâu.'
            : 'Expand any row for a concise explanation or jump directly to its analytical workspace.'
        }
      >
        <div data-testid="core-questions-accordion" className="space-y-2">
          {coreQuestions.map((item) => (
            <details
              key={item.num}
              data-testid={`core-question-${item.num}`}
              className="group rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)]/40 open:bg-[var(--bg-elevated)] transition-colors"
            >
              <summary className="list-none cursor-pointer px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 select-none">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--bg-surface)] border border-[var(--border-card)] text-[10px] font-mono font-bold text-[var(--text-muted)] shrink-0">
                    {item.num}
                  </span>
                  <span className="text-xs sm:text-[13px] font-semibold text-[var(--text-primary)] leading-snug">
                    {isVi ? item.qVi : item.qEn}
                  </span>
                </div>
                <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 pl-8 sm:pl-0">
                  <TrafficLightBadge tone={item.tone} showDot={false} wrap>
                    {isVi ? item.aVi : item.aEn}
                  </TrafficLightBadge>
                  <ChevronDown
                    className="w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform group-open:rotate-180"
                    aria-hidden="true"
                  />
                </div>
              </summary>
              <div className="px-3.5 pb-3 pt-2 border-t border-[var(--border-card)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-[var(--text-secondary)] leading-relaxed">
                <p className="min-w-0 flex-1">{isVi ? item.detailVi : item.detailEn}</p>
                <button
                  type="button"
                  onClick={() => navigateToTab(item.targetTab)}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 hover:bg-[#2563EB]/15 text-[11px] font-bold text-[#2563EB] dark:text-blue-300 transition-colors cursor-pointer self-start sm:self-center"
                >
                  <span>{isVi ? 'Mở trang phân tích' : 'Open Workspace'}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            </details>
          ))}
        </div>
      </SectionCard>

      {/* COMPACT LIVE MACRO PLUMBING & PROOF-OF-ALPHA STRIP (v5.4.0) */}
      {fredMacro && (
        <div
          data-testid="overview-macro-strip"
          className="rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono">
            <button
              type="button"
              onClick={() => navigateToTab('research')}
              className="inline-flex items-center gap-1.5 text-left hover:text-[#2563EB] transition-colors cursor-pointer"
            >
              <span className="font-sans text-[11px] text-[var(--text-muted)]">Fed Net Liq:</span>
              <strong className="text-[var(--text-primary)] tabular-nums">
                {fredMacro.fedNetLiquidityTrillions != null
                  ? `$${fredMacro.fedNetLiquidityTrillions.toFixed(2)}T`
                  : `$${fredMacro.fedWalclTrillions.toFixed(2)}T`}
              </strong>
              {fredMacro.fedNetLiquidity4wRocPct != null && (
                <span
                  className={
                    fredMacro.fedNetLiquidity4wRocPct >= 0
                      ? 'text-[#16865C] dark:text-emerald-400'
                      : 'text-[#DC5757] dark:text-rose-400'
                  }
                >
                  ({fredMacro.fedNetLiquidity4wRocPct >= 0 ? '+' : ''}
                  {fredMacro.fedNetLiquidity4wRocPct.toFixed(1)}% 4W)
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateToTab('research')}
              className="inline-flex items-center gap-1.5 text-left hover:text-[#2563EB] transition-colors cursor-pointer"
            >
              <span className="font-sans text-[11px] text-[var(--text-muted)]">
                {fredMacro.yieldCurve10y2yBps != null ? 'Yield Curve (10Y−2Y):' : 'US10Y:'}
              </span>
              <strong className="text-[var(--text-primary)] tabular-nums">
                {fredMacro.yieldCurve10y2yBps != null
                  ? `${fredMacro.yieldCurve10y2yBps >= 0 ? '+' : ''}${fredMacro.yieldCurve10y2yBps}bp`
                  : `${fredMacro.us10yYieldPct.toFixed(2)}%`}
              </strong>
              {fredMacro.yieldCurve10y2yBps != null && (
                <span className="text-[var(--text-muted)]">
                  (10Y {fredMacro.us10yYieldPct.toFixed(2)}%)
                </span>
              )}
            </button>

            {fredMacro.vixIndex != null && (
              <button
                type="button"
                onClick={() => navigateToTab('research')}
                className="inline-flex items-center gap-1.5 text-left hover:text-[#2563EB] transition-colors cursor-pointer"
              >
                <span className="font-sans text-[11px] text-[var(--text-muted)]">CBOE VIX:</span>
                <strong
                  className={`tabular-nums ${
                    fredMacro.vixIndex >= 25
                      ? 'text-[#DC5757] dark:text-rose-400'
                      : fredMacro.vixIndex >= 20
                      ? 'text-[#D97706] dark:text-amber-400'
                      : 'text-[#16865C] dark:text-emerald-400'
                  }`}
                >
                  {fredMacro.vixIndex.toFixed(1)}
                </strong>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => navigateToTab('verify')}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#16865C]/10 hover:bg-[#16865C]/15 border border-[#16865C]/25 text-[#16865C] dark:text-emerald-300 font-semibold text-[11px] transition-colors cursor-pointer shrink-0"
          >
            <span>{isVi ? 'Xem Bảng Thành Tích SHA-256 →' : 'View SHA-256 Track Record →'}</span>
          </button>
        </div>
      )}

      {/* ROW 2: 4 PLAIN-LANGUAGE MARKET HEALTH KPI CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricKpiCard
          label={isVi ? '1. Giá So Với Dài Hạn' : '1. Valuation vs Fair Value'}
          value={`${valPct >= 0 ? '+' : ''}${valPct.toFixed(1)}%`}
          delta={`Fair $${Math.round(unified.powerLawFairValue).toLocaleString()}`}
          tone={valPct <= -10 ? 'positive' : valPct <= 25 ? 'info' : 'warning'}
          badgeText={valCopy.headline}
          plainExplanation={valCopy.detail}
          gaugePct={Math.max(5, Math.min(95, Math.round(50 - valPct * 0.8)))}
          chartCta={{
            label: isVi ? 'Xem biểu đồ' : 'View chart',
            onClick: () => navigateToTab('candles'),
          }}
          alertPreset={{
            id: 'valuation_discount',
            metricKey: 'valuation_discount',
            labelVi: 'Chiết Khấu Giá Trị Sâu',
            labelEn: 'Deep Valuation Discount',
            conditionVi: 'Chiết khấu vs Power Law < -20% & MVRV <= 1.0',
            conditionEn: 'Discount vs Power Law < -20% & MVRV <= 1.0',
            botCommand: '/radar',
          }}
          defaultOpenTechnical={isPro}
          technicalLabel={isVi ? 'Xem công thức Power Law & AHR999' : 'Power Law & AHR999 Details'}
          technicalDetails={
            <>
              <div>Power Law: 10^(5.65×log10({daysSinceGenesis}d) − 16.603) = ${Math.round(unified.powerLawFairValue).toLocaleString()}</div>
              <div>Mod-AHR999: {unified.ahr999.toFixed(2)} · Mayer: {unified.mayerMultiple.toFixed(2)}×</div>
              <div>200D SMA: ${Math.round(unified.sma200d).toLocaleString()} · Đỉnh→Nay: {daysSinceAth} ngày</div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? '2. Lãi / Lỗ Thị Trường' : '2. Market Profit & NUPL'}
          value={`${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}%`}
          delta={`MVRV ${unified.mvrv.toFixed(2)}× · NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`}
          tone={sthUnderWater ? 'warning' : unified.mvrv <= 1.4 ? 'positive' : 'info'}
          badgeText={
            sthUnderWater
              ? isVi
                ? `Mạng lưới ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}% · STH lỗ ${Math.abs(unified.sthDiscountPct).toFixed(0)}%`
                : `Net ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}% · STH ${unified.sthDiscountPct.toFixed(0)}%`
              : mvrvCopy.headline
          }
          plainExplanation={
            isVi
              ? `MVRV − 1 = ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}% (NUPL = ${nuplPct >= 0 ? '+' : ''}${nuplPct}%). ${
                  mvrvGainPct >= 0 ? 'Tổng mạng lưới đang có lãi' : 'Tổng mạng lưới đang dưới giá vốn'
                }, và nhóm mua ngắn hạn 155D (~$${Math.round(unified.sthCostBasis).toLocaleString()}) đang ${
                  sthUnderWater
                    ? `tạm lỗ ${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
                    : `có lãi +${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
                }.`
              : `MVRV − 1 = ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}% (NUPL = ${nuplPct >= 0 ? '+' : ''}${nuplPct}%). ${
                  mvrvGainPct >= 0 ? 'Aggregate holders sit in profit' : 'Aggregate holders sit below cost basis'
                }, while 155D Short-Term Holders (~$${Math.round(unified.sthCostBasis).toLocaleString()}) sit ${
                  sthUnderWater
                    ? `${Math.abs(unified.sthDiscountPct).toFixed(1)}% underwater`
                    : `+${Math.abs(unified.sthDiscountPct).toFixed(1)}% in profit`
                }.`
          }
          defaultOpenTechnical={isPro}
          gaugePct={Math.max(5, Math.min(95, Math.round(((unified.mvrv - 0.6) / 2.2) * 100)))}
          chartCta={{
            label: isVi ? 'Xem biểu đồ' : 'View chart',
            onClick: () => navigateToTab('models'),
          }}
          alertPreset={{
            id: 'mvrv_below_1',
            metricKey: 'mvrv',
            labelVi: 'Cảnh báo MVRV < 1.0',
            labelEn: 'MVRV < 1.0 Capitulation Alert',
            conditionVi: 'MVRV < 1.0 (Toàn mạng lưới chạm giá vốn thực)',
            conditionEn: 'MVRV < 1.0 (Network cost-basis entry zone)',
            botCommand: '/caidat',
          }}
          technicalLabel={isVi ? 'Xem Realized & Giá vốn cung hoạt động' : 'Cost-Basis Anchors'}
          technicalDetails={
            <>
              <div>Realized Price: ${Math.round(unified.realizedPrice).toLocaleString()} (NUPL = 1 − 1/MVRV = {nuplPct >= 0 ? '+' : ''}{nuplPct}%)</div>
              <div>
                {!unified.sthCostBasisIsEstimate
                  ? isVi
                    ? 'True Market Mean (Cointime UTXO):'
                    : 'True Market Mean (Cointime UTXO):'
                  : isVi
                  ? 'Giá vốn cung hoạt động (Ước tính):'
                  : 'Active Supply Cost (Est.):'}{' '}
                ${Math.round(unified.institutionalInput.trueMarketMeanPrice).toLocaleString()} (AVIV {unified.avivRatio.toFixed(2)}×)
              </div>
              <div>
                {!unified.sthCostBasisIsEstimate ? 'STH Cost Basis (UTXO):' : 'STH 155D Cost Basis:'} ${Math.round(unified.sthCostBasis).toLocaleString()} ({unified.sthDiscountPct >= 0 ? '+' : ''}{unified.sthDiscountPct.toFixed(1)}%)
              </div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? '3. Tâm Lý Đám Đông' : '3. Market Sentiment'}
          value={`${Math.round(fngVal)} / 100`}
          tone={fngVal <= 30 ? 'positive' : fngVal <= 60 ? 'info' : 'warning'}
          badgeText={fngCopy.headline}
          plainExplanation={fngCopy.detail}
          defaultOpenTechnical={isPro}
          gaugePct={Math.max(0, Math.min(100, Math.round(fngVal)))}
          chartCta={{
            label: isVi ? 'Xem biểu đồ' : 'View chart',
            onClick: () => navigateToTab('derivatives'),
          }}
          alertPreset={{
            id: 'coinbase_premium_flip',
            metricKey: 'coinbase_premium',
            labelVi: 'Coinbase Premium >= 0%',
            labelEn: 'Coinbase Premium >= 0%',
            conditionVi: 'Coinbase Premium >= 0% (Dòng tiền Mỹ dương trở lại)',
            conditionEn: 'Coinbase Premium >= 0% (US institutional inflow)',
            botCommand: '/radar',
          }}
          technicalLabel={isVi ? 'Xem trạng thái Markov & Biến động' : 'Markov & Volatility'}
          technicalDetails={
            <>
              <div>Markov Regime: {isVi ? instDesk.regimeResult.labelVi : instDesk.regimeResult.labelEn} ({instDesk.regimeResult.probabilityPct}%)</div>
              <div>
                DVOL / Realized Vol:{' '}
                {(unified.institutionalInput.impliedVolDvol <= 2.5
                  ? unified.institutionalInput.impliedVolDvol * 100
                  : unified.institutionalInput.impliedVolDvol
                ).toFixed(1)}
                % /{' '}
                {(unified.institutionalInput.annualizedVol <= 2.5
                  ? unified.institutionalInput.annualizedVol * 100
                  : unified.institutionalInput.annualizedVol
                ).toFixed(1)}
                %
              </div>
              <div>Optimal Kelly: {instDesk.kellyMultiplier.toFixed(2)}× (Payoff {instDesk.payoffRatio.toFixed(2)}×)</div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? '4. Phí Mạng & Tỷ Giá P2P' : '4. Network Fee & VN P2P Rate'}
          value={`${feeSat} sat/vB`}
          delta={`${Math.round(p2pRate).toLocaleString('vi-VN')} ₫`}
          tone={feeSat <= 10 ? 'positive' : feeSat <= 30 ? 'warning' : 'negative'}
          badgeText={feeCopy.status}
          plainExplanation={feeCopy.detail}
          defaultOpenTechnical={isPro}
          gaugePct={Math.max(10, Math.min(95, Math.round(100 - Math.min(90, feeSat * 2.2))))}
          chartCta={{
            label: isVi ? 'Xem biểu đồ' : 'View chart',
            onClick: () => navigateToTab('portfolio'),
          }}
          alertPreset={{
            id: 'mempool_and_p2p',
            metricKey: 'mempool_fee',
            labelVi: 'Phí Mempool < 3 sat/vB · P2P > 2%',
            labelEn: 'Mempool < 3 sat/vB · P2P > 2%',
            conditionVi: 'Phí Mempool < 3 sat/vB (Rút ví lạnh) hoặc USDT P2P > 2%',
            conditionEn: 'Mempool Fee < 3 sat/vB or USDT P2P > 2%',
            botCommand: '/caidat',
          }}
          technicalLabel={isVi ? 'Chi tiết phí giao dịch & tỷ giá' : 'Mempool & FX Details'}
          technicalDetails={
            <>
              <div>Fast / 30m / Eco: {mempool?.fastestFee ?? 3} / {feeSat} / {mempool?.economyFee ?? 1} sat/vB (mempool.space live)</div>
              <div>Official USD/VND: {Math.round(ticker.officialUsdVndRate || 25450).toLocaleString('vi-VN')} ₫</div>
              <div>P2P Premium: {(ticker.p2pPremiumPercent ?? 0).toFixed(2)}%</div>
            </>
          }
        />
      </div>

      {/* ROW 3: INTERACTIVE VALUATION FLOORS CHART */}
      <SectionCard
        title={
          isVi
            ? 'Giá Bitcoin So Với 4 Mốc Hỗ Trợ & Giá Vốn Dài Hạn'
            : 'Bitcoin Spot Price vs 4 Long-Term Support & Cost-Basis Levels'
        }
        subtitle={
          !unified.sthCostBasisIsEstimate
            ? isVi
              ? `Đường Tím: Giá Spot BTC · Hồng đứt: True Market Mean (Cointime UTXO: $${Math.round(unified.trueMarketMeanPrice).toLocaleString()}) · Cam đứt: Trung bình DCA 200 ngày · Xanh lá: Hỗ trợ lịch sử 200 Tuần (200W MA) · Xanh lam chấm: Realized Price.`
              : `Purple: Spot BTC · Pink dashed: True Market Mean (Cointime UTXO: $${Math.round(unified.trueMarketMeanPrice).toLocaleString()}) · Amber dashed: 200D DCA · Green: Historical 200W MA Support · Cyan dotted: Realized Price.`
            : isVi
            ? 'Đường Tím: Giá Spot BTC · Hồng đứt: Giá vốn cung hoạt động (Ước tính) · Cam đứt: Trung bình DCA 200 ngày · Xanh lá: Hỗ trợ lịch sử 200 Tuần (200W MA) · Xanh lam chấm: Realized Price.'
            : 'Purple: Spot BTC · Pink dashed: Active Supply Cost Basis (Est.) · Amber dashed: 200D DCA · Green: Historical 200W MA Support · Cyan dotted: Realized Price.'
        }
        action={
          <button
            type="button"
            onClick={() => navigateToTab('candles')}
            className="text-xs font-semibold text-[#2563EB] hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>{isVi ? 'Mở Biểu Đồ Đầy Đủ' : 'Open Full Chart Studio'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        }
        bodyClassName="p-3 sm:p-5"
      >
        <TradingViewAccumulationSplineChart
          points={quantData.allSplineChartPoints || quantData.splineChartPoints}
          livePrice={livePrice}
          isVi={isVi}
          realizedPrice={unified.realizedPrice}
          ma200wFloor={unified.floorSma200w}
          trueMarketMean={unified.institutionalInput.trueMarketMeanPrice}
        />
      </SectionCard>

      {/* ROW 4: 6-PILLAR TRANSPARENCY AUDIT TABLE (Collapsible in Simple, Open in Pro) */}
      <FormulaDisclosure
        defaultOpen={isPro}
        summary={
          isVi
            ? `Chi tiết 6 trụ cột chấm điểm (${score}/100) — Xem vì sao hệ thống đưa ra khuyến nghị hôm nay`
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
                <th className="py-2.5 px-3">{isVi ? 'Chỉ số thực tế' : 'Live Reading'}</th>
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
                    {sig.value || '--'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-bold text-[var(--text-primary)] tabular-nums">
                    {Math.round(sig.score ?? 50)}/100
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
                      <span>{sig.action}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </FormulaDisclosure>
    </div>
  );
};

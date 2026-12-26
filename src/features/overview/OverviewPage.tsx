import {publicLabel} from '../../domain/quant/publicLabels';
import {CanonicalMarket} from '../../shared/ui/CanonicalMarket';
import React, { Suspense, lazy, useState } from 'react';
import {
  ArrowRight,
  Copy,
  PlusCircle,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { CyclePanel } from './CyclePanel';
import { MarketCompass, OverviewEvidence, OverviewRatios } from './MarketCompass';
import { buildSpotBrief, marketStance } from './spotBitcoinBrief';
import { EdgeValuationPanel, useEdgeValuation } from './EdgeValuationPanel';
import {
  PendingAction,
  SourcesAccordion,
  withOverviewQuote,
} from './OverviewSnapshot';
import { useSourceSummary } from '../../shared/ui/SourceSummary';
import { quoteText } from '../../lib/spotStatus';
import { getTrancheWeightPcts } from '../../domain/quant/v3/sharedAllocationKernel';
import { ModuleBoundary } from '../../shared/ui/ModuleBoundary';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import { useTerminalStore } from '../../store/useTerminalStore';
import { DisplayedGate } from '../../shared/ui/CanonicalLevels';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { freshLevel, isStale } from '../../domain/quant/canonicalSnapshot';
import { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import { navigateToTab } from '../../lib/router';
import { buildDualHorizonSynthesis } from '../../domain/quant/dualHorizonSynthesis';
import {
  SectionCard,
  SignalTone,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

const TradingViewAccumulationSplineChart = lazy(() =>
  import('./TradingViewAccumulationSplineChart').then((m) => ({
    default: m.TradingViewAccumulationSplineChart,
  }))
);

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
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const isSpotHydrated = useTerminalStore((s) => s.isSpotHydrated);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
  const isQuantPipelineInitialized = useTerminalStore((s) => s.isQuantPipelineInitialized);
  const mempool = useTerminalStore((s) => s.mempool);
  const setAddTransactionModalOpen = useTerminalStore((s) => s.setAddTransactionModalOpen);
  const setBudgetModalOpen = useTerminalStore((s) => s.setBudgetModalOpen);
  const openAiWithPrompt = useTerminalStore((s) => s.openAiWithPrompt);
  const surface = useTerminalStore((s) => s.institutionalDerivatives?.options_surface);

  const candles = useTerminalStore(s => s.candles);
  const [copyStatus, setCopyStatus] = useState<'idle'|'copied'|'failed'>('idle');

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const canonical = useCanonicalSnapshot();
  const valuation = useEdgeValuation();
  const inputs = useSourceSummary(isVi, valuation);
  const sources = withOverviewQuote(inputs, valuation, isVi);
  const { spot, etf, etfLabel } = sources;

  const {
    dcaFrequency,
    livePrice,
    strategy,
    quantData,
    unified,
    instDesk,
    v3Allocation, limits,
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
        true_market_mean: 'True Market Mean',
      } as Record<string, string>
    )[key] ?? publicLabel(key);
  const fx = canonical?.lenses?.standalone.vietnamCrossAsset.observation;
  const p2pRate = fx?.value ?? 0;
  const investor = canonical?.lenses?.leading.investorBehaviour.primary.observation;
  const fallback = !strategy || strategy.regimeFallback;

  const hasUsableQuote = isSpotHydrated && spot.price != null && spot.price > 0 && livePrice > 0;
  const canRenderModel = hasUsableQuote && !!v61HardGate && isAllocationHydrated;
  const primarySth = canonical?.sth;
  const showPrimarySth = !!primarySth && !isStale(primarySth,'sth',sources.now);
  const sthGap = canonical?.spot && primarySth ? 100*(canonical.spot.value/primarySth.value-1) : null;
  const referenceRp = freshLevel(canonical,'realized',sources.now,spot.unit);
  const referenceMa = freshLevel(canonical,'ma200w',sources.now,spot.unit);
  const measuredDvol =
    surface?.freshness_status === 'live' && surface.dvol_observed ? surface.dvol_index : null;

  const score = Math.round(quantData.masterScore);
  const displayedScore = canRenderModel ? score : valuation?.score ?? null;

  const periodLabelVi =
    dcaFrequency === 'daily' ? 'ngày' : dcaFrequency === 'weekly' ? 'tuần' : 'tháng';
  const periodLabelEn =
    dcaFrequency === 'daily' ? 'day' : dcaFrequency === 'weekly' ? 'week' : 'month';

  const mult = v3Allocation.valuationMultiplier;
  const multPct = Math.round(mult * 100);
  const suggestedUsd = Math.round(v3Allocation.totalBudgetUsd);
  const suggestedVnd = Math.round(suggestedUsd * p2pRate);
  const weightPcts = getTrancheWeightPcts(v3Allocation.tranches);

  const fg = canonical?.market?.fearGreed;
  const fngVal = fg?.value;
  const bmaProbUp = modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null;
  const feeSat = mempool?.halfHourFee ?? 2;
  const valPct =
    unified.powerLawFairValue > 0
      ? ((livePrice - unified.powerLawFairValue) / unified.powerLawFairValue) * 100
      : 0;
  const displayedMvrv = investor?.value ?? null;
  const mvrvGainPct = displayedMvrv == null ? null : Math.round((displayedMvrv - 1) * 100);
  const daysSinceAth = quantData.daysSinceCyclePeak;

  const formatMoney = (usd: number) =>
    currency === 'VND'
      ? !p2pRate ? "—" : `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  const time = spot.event ?? spot.received;
  const missingPrice = spot.price == null;
  const quoteStatusLabel = missingPrice
    ? isVi ? 'Thiếu giá' : 'No quote'
    : spot.fresh
    ? isVi ? 'Trực tiếp' : 'Live'
    : !time
    ? isVi ? 'Thiếu giờ' : 'Undated'
    : time.stale
    ? isVi ? 'Giá cũ' : 'Stale'
    : spot.feed
    ? isVi ? 'Chưa rõ giờ' : 'Unconfirmed'
    : 'Snapshot';
  const quoteStatusTone: SignalTone = spot.fresh
    ? 'positive'
    : missingPrice || time?.stale
    ? 'warning'
    : 'neutral';

  const dualSynthesis = buildDualHorizonSynthesis({
    cycleScore: score,
    dcaMultiplier: v3Allocation.valuationMultiplier,
    bmaProbUpPct: bmaProbUp,
    bmaBias: modernForecastSuite?.bmaConsensus?.consensusBias ?? null,
    headwindIndex: v3Allocation.headwindIndex,
    markovRegimeLabelVi: fallback ? "Dự phòng" : instDesk.regimeResult.labelVi,
    markovRegimeLabelEn: fallback ? "Fallback" : instDesk.regimeResult.labelEn,
    hardGateDecision: v61HardGate,
    isVi,
    isPro,
  });

  const sjcGoldTaelVnd = VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldPriceTrieuVndPerLuong * 1_000_000;
  const btcInSjcGoldTaels =
    livePrice > 1000 && p2pRate > 1000 ? (livePrice * p2pRate) / sjcGoldTaelVnd : 0;
  const fxLabel = fx ? publicLabel(fx.source) : '—';
  const p2pPremiumPct = Number.isFinite(ticker.p2pPremiumPercent) ? ticker.p2pPremiumPercent : 0;

  return (
    <div className="space-y-4" data-testid="overview-page">
      <MarketCompass snapshot={canonical} now={sources.now} vi={isVi} />
      <CanonicalMarket />
      <div className="overview-workbench grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Cycle evidence and the separate allocation plan */}
        <aside
          data-testid="overview-decision-rail"
          className="xl:col-span-4 xl:col-start-9 xl:row-start-1 xl:sticky xl:top-[calc(var(--terminal-header-h,96px)+12px)] rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] p-4 space-y-4 min-w-0"
        >
          <div>
            <h2 className="text-sm font-extrabold">The Read · {isVi ? 'Hành động' : 'Action'}</h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {marketStance(canonical,sources.now,isVi)?.reason ??
                (isVi ? 'Cần dữ liệu dòng vốn và xu hướng còn hạn để tổng hợp.' : 'Current flow and trend data are required.')}
            </p>
          </div>
          <div className="capture-hide"><CyclePanel vi={isVi} sources={sources} score={displayedScore}
            fromModel={canRenderModel} valuation={valuation} /></div>

          {/* 2. Hard Gate Allocation Plan */}
          <div
            data-testid="overview-3tier-plan-card"
            className="rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/[0.05] dark:bg-blue-500/10 p-3.5 space-y-2.5"
          >
            {canRenderModel ? (
              <>
                <div
                  data-testid="overview-single-action-headline"
                  className="flex items-start justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#2563EB] dark:text-blue-300">
                      {isVi ? `Phân bổ Hard Gate / ${periodLabelVi}` : `Hard Gate / ${periodLabelEn}`}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5 tabular-nums">
                      <span className="text-2xl font-extrabold font-mono text-[var(--text-primary)]">
                        {formatMoney(suggestedUsd)}
                      </span>
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        ({multPct}%)
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-secondary)] tabular-nums">
                      {currency === 'USD'
                        ? !p2pRate ? "—" : `≈ ${suggestedVnd.toLocaleString('vi-VN')} ₫`
                        : `≈ $${suggestedUsd.toLocaleString('en-US')}`}
                      {isPro && !fallback && ` · HMM / Kelly Edge ${v61HardGate.rawOptimalKelly.toFixed(2)}×`}
                    </div>
                  </div>
                  <span
                    data-testid="hard-gate-applied-mult"
                    className="px-2.5 py-1 rounded-full bg-[#2563EB] text-white font-mono text-xs font-extrabold tabular-nums shrink-0"
                  >
                    <DisplayedGate route="overview" value={mult} />
                  </span>
                </div>

                {strategy?.effective.frozenByMissingData && <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">
                  {isVi ? 'Đang khóa do thiếu hoặc trễ dữ liệu' : 'Frozen due to missing or delayed inputs'}
                  {' · '}{strategy.effective.excludedStaleMetrics.map(formatStaleMetricLabel).join(', ')}
                </p>}
                {/* 3-segment visual bar */}
                <div className="flex h-2 rounded-full overflow-hidden gap-0.5" aria-hidden="true">
                  <span className="bg-[#2563EB]" style={{ flex: Math.max(1, weightPcts[0]) }} />
                  <span className="bg-sky-500" style={{ flex: Math.max(1, weightPcts[1]) }} />
                  <span className="bg-slate-400 dark:bg-slate-500" style={{ flex: Math.max(1, weightPcts[2]) }} />
                </div>

                {/* Compact 3-tier breakdown */}
                <div className="space-y-1 text-[11px] font-mono tabular-nums">
                  {v3Allocation.tranches.map((tr, idx) => {
                    const label =
                      tr.tier === 'MARKET_SPOT'
                        ? isVi ? 'Spot' : 'Spot'
                        : tr.tier === 'LIMIT_LIQUIDATION'
                        ? isVi ? 'Limit rũ' : 'Dip limit'
                        : isVi ? 'Limit sàn' : 'Floor limit';
                    const dotColor =
                      idx === 0 ? 'bg-[#2563EB]' : idx === 1 ? 'bg-sky-500' : 'bg-slate-400 dark:bg-slate-500';
                    return (
                      <div key={tr.tier} className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1.5 font-sans font-semibold text-[var(--text-primary)]">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
                          {label} ({weightPcts[idx]}%)
                        </span>
                        <span>
                          {formatMoney(tr.amountUsd)} @ {Number.isFinite(tr.limitPriceUsd) ? '$'+tr.limitPriceUsd.toLocaleString('en-US') : '—'}
                        </span>
                      </div>
                    );
                  })}
                  <span className="block text-[var(--text-muted)]">
                    {limits ? (isVi?'Neo Limit · Đóng ngày ':'Limit basis · Close ')+limits.basis.date+' UTC · '+
                      limits.basis.venue+' '+limits.basis.close.toLocaleString('en-US')+' '+limits.basis.unit+
                      (limits.basis.unit==='USDT'?' ≈ USD':'') : isVi?'Limit · Chưa có nến đóng ngày UTC':'Limits · Awaiting UTC close'}
                  </span>
                </div>

                {(isPro
                  ? Boolean(v61HardGate.indicatorHealth.alertTextVi)
                  : (v61HardGate.excludedStaleMetrics?.length ?? 0) > 0) && (
                  <div
                    data-testid="indicator-health-banner"
                    className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[10.5px] text-amber-800 dark:text-amber-300 leading-snug"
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
              </>
            ) : (
              <div className="space-y-1 text-xs text-[var(--text-secondary)]">
                <strong className="text-[var(--text-primary)] font-bold">
                  {isVi ? 'Mô phỏng ngân sách' : 'Budget simulation'}
                </strong>
                <p>
                  {hasUsableQuote
                    ? isVi
                      ? 'Đã có giá trực tiếp. Đang chờ đồng bộ xong dữ liệu mô hình để hiển thị kế hoạch 3 tầng.'
                      : 'Live quote ready. Waiting for model sync to display the 3-tier plan.'
                    : isVi
                    ? 'Đặt ngân sách hoặc ghi lại lệnh đã khớp. Kế hoạch 3 tầng sẽ hiện khi nhận được báo giá và đồng bộ xong mô hình.'
                    : 'Set a budget or log a trade. The 3-tier plan appears once a valid quote and model sync complete.'}
                </p>
              </div>
            )}
          </div>

          {/* 3. Key Signal Rows */}
          <dl className="divide-y divide-[var(--border-card)] text-xs font-mono tabular-nums">
            <div className="flex items-center justify-between gap-2 py-2">
              <dt className="font-sans text-[var(--text-secondary)]">MVRV · {investor?.asOf.slice(0,10) ?? "—"}</dt>
              <dd className="font-bold text-[var(--text-primary)]">
                {displayedMvrv != null ? `${displayedMvrv.toFixed(2)}×` : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2">
              <dt className="font-sans text-[var(--text-secondary)]">
                ETF 7D · {etfLabel === 'unknown' ? '?' : etfLabel}
              </dt>
              <dd
                data-testid="overview-etf"
                className={`font-bold ${
                  etf.flow7d == null
                    ? 'text-[var(--text-secondary)] font-sans font-semibold'
                    : etf.flow7d < 0
                    ? 'text-[#DC5757] dark:text-rose-400'
                    : etf.flow7d > 0
                    ? 'text-[#16865C] dark:text-emerald-400'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                {etf.flow7d == null
                  ? etf.freshness.age_ms != null && etf.freshness.stale
                    ? isVi ? 'Dữ liệu cũ' : 'Stale'
                    : isVi ? 'Chưa xác nhận' : 'Unconfirmed'
                  : `${etf.flow7d > 0 ? '+' : ''}${etf.flow7d.toLocaleString('en-US', {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}M`}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2">
              <dt className="font-sans text-[var(--text-secondary)]">BMA 30D P(Up) · {isVi ? 'Tham khảo' : 'Reference'}</dt>
              <dd className="font-bold text-[var(--text-primary)]">
                {bmaProbUp != null ? `${bmaProbUp.toFixed(1)}%` : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 py-2">
              <dt className="font-sans text-[var(--text-secondary)]">{isVi ? 'Tâm lý (F&G)' : 'Fear & Greed'}{fg && ' · Alternative.me · '+fg.date}</dt>
              <dd data-testid="cycle-fear-greed" className="font-bold text-[var(--text-primary)]">
                {fngVal != null ? `${Math.round(fngVal)}/100` : '—'}
              </dd>
            </div>
          </dl>

          {/* 4. Actions */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => setAddTransactionModalOpen(true)}
              className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <PlusCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isVi ? 'Ghi nhận lệnh' : 'Log DCA Purchase'}</span>
            </button>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setBudgetModalOpen(true)}
                className="min-h-[36px] px-2 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-[11px] font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <SlidersHorizontal className="w-3 h-3 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                <span>{isVi ? 'Ngân sách' : 'Budget'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openAiWithPrompt(
                    isVi
                      ? 'Giải thích kế hoạch tích lũy Bitcoin hôm nay, các mốc giá vốn và nguồn dữ liệu.'
                      : 'Explain today’s BTC accumulation plan, cost anchors, and sources.'
                  )
                }
                className="min-h-[36px] px-2 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-[11px] font-semibold text-[#2563EB] dark:text-blue-300 inline-flex items-center justify-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>{isVi ? 'Hỏi AI' : 'Ask AI'}</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(buildSpotBrief({
                      snapshot:canonical,spot,change24h:ticker.change24h,candles,surface,
                      now:sources.now,vi:isVi,
                    }));
                    setCopyStatus('copied');
                  } catch {
                    setCopyStatus('failed');
                  }
                }}
                className="col-span-2 min-h-[36px] px-2 py-1.5 rounded-lg bg-[var(--bg-elevated)] hover:bg-[var(--bg-subtle)] border border-[var(--border-card)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Copy className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Copy Brief 1-Click</span>
              </button>
              <span className="col-span-2 text-xs text-[var(--text-secondary)]" role="status">
                {copyStatus==='copied' ? (isVi?'Đã sao chép Markdown.':'Markdown copied.')
                  : copyStatus==='failed' ? (isVi?'Trình duyệt từ chối truy cập clipboard.':'Clipboard access failed.') : ''}
              </span>
            </div>
          </div>
        </aside>

        {/* Left ~68%: Spot Header + Live Interactive Cost-Basis Chart */}
        <section
          className="xl:col-span-8 xl:col-start-1 xl:row-start-1 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-[var(--shadow-card)] overflow-hidden min-w-0"
          aria-label={isVi ? 'Biểu đồ giá và mốc giá vốn Bitcoin' : 'Bitcoin Spot vs Cost Basis Chart'}
        >
          <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-card)] flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--text-secondary)]">
                <span>Bitcoin · Spot vs Cost Basis</span>
                <TrafficLightBadge tone={quoteStatusTone} showDot={spot.fresh}>
                  {quoteStatusLabel}
                </TrafficLightBadge>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 tabular-nums">
                <strong
                  data-testid="overview-quote"
                  className="text-2xl sm:text-[30px] font-extrabold tracking-tight leading-tight text-[var(--text-primary)]"
                >
                  {missingPrice ? (isVi ? 'Chưa có giá' : 'Unavailable') : quoteText(spot)}
                </strong>
                {spot.feed && Number.isFinite(ticker.change24h) && (
                  <span
                    className={`text-xs font-mono font-bold ${
                      ticker.change24h >= 0
                        ? 'text-[#16865C] dark:text-emerald-400'
                        : 'text-[#DC5757] dark:text-rose-400'
                    }`}
                  >
                    {ticker.change24h >= 0 ? '+' : ''}
                    {ticker.change24h.toFixed(2)}%
                  </span>
                )}
              </div>
              <div className="text-xs text-[var(--text-secondary)] leading-snug break-words">
                {missingPrice
                  ? isVi ? 'Chưa nhận báo giá' : 'No quote received'
                  : spot.source.replace('Edge SSR · snapshot · ', '')}
                {time && (
                  <>
                    {' '}· {time.utc.slice(11)} · {time.seconds}s {isVi ? 'trước' : 'ago'}
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigateToTab('candles')}
              className="shrink-0 text-xs font-semibold text-[#2563EB] dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>{isVi ? 'Mở Studio' : 'Open Studio'}</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="p-3 sm:p-4 space-y-4">
            <ModuleBoundary vi={isVi}>
              <Suspense
                fallback={
                  <div className="h-[340px] w-full animate-pulse rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
                }
              >
                <TradingViewAccumulationSplineChart isVi={isVi} />
              </Suspense>
            </ModuleBoundary>

            {!canRenderModel && (
              <div className="space-y-3 pt-2 border-t border-[var(--border-card)]">
                {valuation && (
                  <EdgeValuationPanel data={valuation} vi={isVi} now={sources.now} />
                )}
                {strategy && <p>Hard Gate · <DisplayedGate route="overview" value={strategy.effective.appliedMultiplier} /> · {isVi ? strategy.effective.labelVi : strategy.effective.labelEn}</p>}
                <PendingAction sources={sources} vi={isVi} />
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ROW 2: 4-COLUMN COMPACT KPI STRIP */}
      <div className="capture-hide grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => navigateToTab('candles')}
          className="text-left rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 shadow-[var(--shadow-card)] p-3.5 transition-colors cursor-pointer min-w-0"
        >
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            {isVi ? '1. Định giá vs Power Law' : '1. vs Power Law'}
          </div>
          <div className="mt-1 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-[var(--text-primary)]">
            {hasUsableQuote ? `${valPct >= 0 ? '+' : ''}${valPct.toFixed(1)}%` : '—'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] truncate">
            {hasUsableQuote ? `Fair $${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}` : '—'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateToTab('models')}
          className="text-left rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 shadow-[var(--shadow-card)] p-3.5 transition-colors cursor-pointer min-w-0"
        >
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            {isVi ? '2. Lãi / Lỗ toàn mạng' : '2. Network P/L'}
          </div>
          <div className="mt-1 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-[var(--text-primary)]">
            {mvrvGainPct != null ? `${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}%` : '—'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] truncate">
            {showPrimarySth && sthGap != null
              ? `STH ${sthGap >= 0 ? '+' : ''}${sthGap.toFixed(1)}%`
              : isVi ? 'STH chưa xác nhận' : 'STH unconfirmed'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateToTab('quant')}
          className="text-left rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 shadow-[var(--shadow-card)] p-3.5 transition-colors cursor-pointer min-w-0"
        >
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            {isVi ? '3. Pha thị trường' : '3. Market Regime'}
          </div>
          <div className="mt-1 text-sm font-extrabold text-[var(--text-primary)] leading-snug line-clamp-2">
            {fallback ? (isVi ? 'Dự phòng · Chưa xác nhận' : 'Fallback · Unconfirmed') :
              canRenderModel ? (isVi ? instDesk.regimeResult.labelVi : instDesk.regimeResult.labelEn) : '—'}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] truncate">
            {canRenderModel && !fallback ? `${isVi ? 'Tin cậy' : 'Conf.'} ${instDesk.regimeResult.probabilityPct}%` : '—'}
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigateToTab('portfolio')}
          className="text-left rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] hover:border-[#2563EB]/40 shadow-[var(--shadow-card)] p-3.5 transition-colors cursor-pointer min-w-0"
        >
          <div className="text-[11px] font-semibold text-[var(--text-muted)]">
            {isVi ? '4. Phí mạng & P2P VN' : '4. Fee & VN P2P'}
          </div>
          <div className="mt-1 text-lg sm:text-xl font-extrabold font-mono tabular-nums text-[var(--text-primary)]">
            {feeSat} sat/vB
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] truncate">
            {p2pRate ? Math.round(p2pRate).toLocaleString('vi-VN')+' ₫ ('+fxLabel+')' : '—'}
          </div>
        </button>
      </div>

      {/* ROW 3: COLLAPSIBLE SOURCES ACCORDION */}
      <div className="capture-hide"><SourcesAccordion
        vi={isVi}
        sources={sources}
        fxLabel={fxLabel}
        refreshing={isSwrRevalidating || (isLoadingRealData && !isQuantPipelineInitialized)}
      /></div>

      <OverviewEvidence snapshot={canonical} now={sources.now} vi={isVi} />

      <Suspense fallback={null}>
        <InvalidationBox
          isVi={isVi}
          isPro={isPro}
          referenceRatios={<OverviewRatios snapshot={canonical} now={sources.now} vi={isVi} />}
          spotPrice={canRenderModel && spot.received?.stale === false ? livePrice : NaN}
          realizedPrice={referenceRp ?? NaN}
          sma200w={referenceMa ?? NaN}
          dvolPct={measuredDvol ?? NaN}
          us10yYieldPct={fredMacro?.us10yYieldPct ?? null}
          etfFlow7dUsdM={etf.flow7d}
          headwindIndex={v3Allocation.headwindIndex}
          daysSinceAth={daysSinceAth}
          sthDiscountPct={showPrimarySth ? sthGap ?? undefined : undefined}
        />
      </Suspense>

      {/* ROW 4: DUAL-HORIZON VERDICT & RISK GUARD */}
      {canRenderModel && (
        <SectionCard
          bodyClassName="p-4 space-y-3"
          title={dualSynthesis.synthesizedVerdict}
          subtitle={
            <>
              <strong className="text-[#2563EB] dark:text-blue-400">
                {isVi ? 'Gợi ý thực thi:' : 'Execution:'}
              </strong>{' '}
              {dualSynthesis.executionDirective}
            </>
          }
          action={
            <div className="flex flex-wrap gap-1.5">
              <TrafficLightBadge tone={dualSynthesis.cycleTier.tone} wrap>
                {isPro ? dualSynthesis.cycleTier.badgeText : dualSynthesis.cycleTier.shortBadgeText}
              </TrafficLightBadge>
              <TrafficLightBadge tone={dualSynthesis.momentumTier.tone} wrap>
                {isPro ? dualSynthesis.momentumTier.badgeText : dualSynthesis.momentumTier.shortBadgeText}
              </TrafficLightBadge>
            </div>
          }
        >
          <div className="text-xs text-[var(--text-secondary)]">
            {isVi ? 'Mô phỏng theo Hard Gate v6.1. Kiểm tra tuổi dữ liệu và phản biện trước khi quyết định.'
              : 'Hard Gate v6.1 simulation. Review source ages and counter-evidence before acting.'}
          </div>
        </SectionCard>
      )}

      {/* ROW 5: TABBED SECONDARY WORKSPACE (6 Pillars | 5 FAQ | Macro & FX | Live Wire) */}
      <ModuleBoundary vi={isVi}>
        <Suspense
          fallback={
            <div className="h-[180px] w-full animate-pulse rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
          }
        >
          <OverviewSecondaryDetails
            isVi={isVi}
            isPro={isPro}
            currency={currency}
            hasUsableQuote={hasUsableQuote}
            canRenderModel={canRenderModel}
            showPrimarySth={showPrimarySth}
            score={score}
            fxLabel={fxLabel}
            p2pPremiumPct={p2pPremiumPct}
            btcInSjcGoldTaels={btcInSjcGoldTaels}
            fredMacro={fredMacro}
            realNews={realNews}
            quantData={quantData}
            unified={unified}
            instDesk={instDesk}
            livePrice={livePrice}
            p2pRate={p2pRate}
          />
        </Suspense>
      </ModuleBoundary>

      {/* ROW 6: FOOTER AUDIT BAR */}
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
        <div className="inline-flex items-center gap-3 text-[11.5px] font-semibold">
          <a href="/methodology" className="text-[#2563EB] dark:text-blue-400 hover:underline">
            {isVi ? 'Phương pháp luận' : 'Methodology'}
          </a>
          <a href="/status" className="text-[#2563EB] dark:text-blue-400 hover:underline">
            {isVi ? 'Trạng thái hệ thống' : 'Status'}
          </a>
        </div>
      </footer>
    </div>
  );
};

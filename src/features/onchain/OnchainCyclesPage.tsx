import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Database, Info, Layers, RefreshCw } from 'lucide-react';
import { useObservationClock } from '../../shared/ui/SourceSummary';
import { staleSthBasis } from '../../domain/quant/dataContractGuards';
import { soprStatus, sthStatus, dailyMetric, matrixEligibility, utcAge } from './observation';
import { spotStatus } from '../../lib/spotStatus';
import { useTerminalStore } from '../../store/useTerminalStore';
import { selectUnifiedMetrics } from '../../lib/metricsSelector';
import { describeCycleStagePlain } from '../../lib/plainQuantCopy';
import { computeUsSpotEtfCostBasis } from '../../domain/quant/etfAndTreasuryMetrics';
import { computeUrpdLiteDistribution, type UrpdLiteResult } from '../../domain/quant/urpdLiteEngine';
import { HISTORICAL_DAILY_CANDLES } from '../../data/historicalMultiCycleCandles';
import {
  fetchHybridOnchain,
  fetchInstitutionalOnchainFlows,
  fetchUrpdLite,
  HybridOnchainResponse,
  InstitutionalOnchainFlowsResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import { OnchainHistoryChartStudio } from './OnchainHistoryChartStudio';
import { InstitutionalOnchainFlowsPanel } from './InstitutionalOnchainFlowsPanel';
import { OnchainSignalMatrix } from './OnchainSignalMatrix';
import { UrpdLiteChart } from '../../components/onchain/UrpdLiteChart';
import {
  MetricKpiCard,
  SectionCard,
  SignalTone,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

const HALVING_4_EPOCH_MS = Date.UTC(2024, 3, 20);
const CYCLE_LENGTH_DAYS = 1460;

type OnchainTab = 'cohorts' | 'flows' | 'matrix' | 'raw';

function formatCompactOnchainSource(rawSource: string): string {
  const s = rawSource.toLowerCase();
  if (s.includes('coinmetrics')) return 'CoinMetrics';
  if (s.includes('bgeometrics')) return 'BGeometrics';
  return rawSource;
}

export const OnchainCyclesPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const experienceMode = useTerminalStore((s) => s.experienceMode);
  const ticker = useTerminalStore((s) => s.ticker);
  const realCyclePoints = useTerminalStore((s) => s.realCyclePoints);
  const liveCoinMetrics = useTerminalStore((s) => s.liveCoinMetrics);
  const confluenceResult = useTerminalStore((s) => s.confluenceResult);
  const realFutures = useTerminalStore((s) => s.realFutures);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const macro = useTerminalStore((s) => s.macro);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const deribitOptions = useTerminalStore((s) => s.deribitOptions);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const mempool = useTerminalStore((s) => s.mempool);
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';

  const [dataMode, setDataMode] = useState<'live' | 'simulated'>('live');
  const [showInfo, setShowInfo] = useState(false);
  const [activeTab, setActiveTab] = useState<OnchainTab>('cohorts');
  const [onchainData, setOnchainData] = useState<HybridOnchainResponse | null>(null);
  const [flowsData, setFlowsData] = useState<InstitutionalOnchainFlowsResponse | null>(null);
  const [urpdRemote, setUrpdRemote] = useState<UrpdLiteResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingFlows, setLoadingFlows] = useState(false);

  const loadOnchain = async (mode: 'live' | 'simulated', force = false) => {
    setLoading(true);
    const res = await fetchHybridOnchain(mode, force);
    if (res) setOnchainData(res);
    setLoading(false);
  };

  const loadFlows = async (force = false) => {
    setLoadingFlows(true);
    const res = await fetchInstitutionalOnchainFlows(force);
    if (res) {
      setFlowsData(res);
      useTerminalStore.getState().setOnchainFlows(res);
    }
    setLoadingFlows(false);
  };

  useEffect(() => {
    if (onchainData && onchainData.mode === dataMode) return;
    void loadOnchain(dataMode, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataMode]);

  useEffect(() => {
    void loadFlows(false);
    void fetchUrpdLite(false).then((res) => {
      if (res && Array.isArray(res.bins) && res.bins.length === 65) {
        setUrpdRemote(res);
      }
    });
  }, []);

  const unified = useMemo(
    () =>
      selectUnifiedMetrics({
        ticker,
        realCyclePoints,
        liveCoinMetrics,
        confluenceResult,
        realFutures,
        derivatives,
        macro,
        quantMaster,
        deribitOptions,
        modernForecastSuite,
      }),
    [
      ticker,
      realCyclePoints,
      liveCoinMetrics,
      confluenceResult,
      realFutures,
      derivatives,
      macro,
      quantMaster,
      deribitOptions,
      modernForecastSuite,
    ]
  );

  const urpdData = useMemo<UrpdLiteResult>(() => {
    const byDate = new Map<
      string,
      { date: string; priceUsd: number; volumeQuoteUsd?: number | null; realizedCapUsd?: number | null }
    >();
    for (const c of HISTORICAL_DAILY_CANDLES) {
      byDate.set(c.time, {
        date: c.time,
        priceUsd: c.close,
        volumeQuoteUsd: (c.volume ?? 0) * c.close,
      });
    }
    for (const h of onchainData?.history || []) {
      if (typeof h.price_usd === 'number' && h.price_usd > 500) {
        const existing = byDate.get(h.date);
        byDate.set(h.date, {
          date: h.date,
          priceUsd: h.price_usd,
          volumeQuoteUsd: existing?.volumeQuoteUsd ?? null,
          realizedCapUsd:
            typeof h.realized_price_usd === 'number' ? h.realized_price_usd * 19_800_000 : null,
        });
      }
    }
    const mergedPoints = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    if (mergedPoints.length >= 90) {
      return computeUrpdLiteDistribution(unified.livePrice, mergedPoints);
    }
    return urpdRemote ?? computeUrpdLiteDistribution(unified.livePrice, mergedPoints);
  }, [onchainData?.history, unified.livePrice, urpdRemote]);

  const etfCostBasis = useMemo(
    () =>
      computeUsSpotEtfCostBasis({
        liveSpotUsd: unified.livePrice,
        flow7dUsdM: macro?.etfNetInflow7dUsd ?? null,
      }),
    [unified.livePrice, macro?.etfNetInflow7dUsd]
  );

  const at = useObservationClock();
  const daysSinceHalving = Math.max(1, Math.floor((at - HALVING_4_EPOCH_MS) / 86_400_000));
  const daysSinceAth =
    quantMaster?.daysSinceCyclePeak ??
    Math.max(1, Math.floor((at - Date.UTC(2025, 9, 6)) / 86_400_000));
  const cycleProgressPct = Math.min(100, Math.round((daysSinceHalving / CYCLE_LENGTH_DAYS) * 100));
  const stageInfo = describeCycleStagePlain(daysSinceHalving, isVi);

  const weeklyRsi = quantMaster?.axes?.weeklyRsi?.rawValue ?? 46;
  const fng = quantMaster?.axes?.sentimentAndFlow?.fngValue ?? macro?.fearGreedIndex ?? 12;
  const mvrvGainPct = Math.round((unified.mvrv - 1) * 100);
  const mvrvGainText = `${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}%`;
  const nuplPct = Math.round((1 - 1 / Math.max(0.1, unified.mvrv)) * 100);
  const dynPiTop = Math.round(unified.sma350d * 1.555);
  const piGapPct = dynPiTop > 0 ? ((dynPiTop - unified.livePrice) / dynPiTop) * 100 : 45;

  const freshSpot = spotStatus(ticker, at, isVi).fresh;
  const sopr = soprStatus(onchainData, at, isVi);
  const sth = sthStatus(onchainData, at, isVi);
  const eligibleRows = matrixEligibility(onchainData, flowsData, at, freshSpot);
  const ctPoint = onchainData?.cointime_utxo;
  const liveSupplyProfitDate = ctPoint?.supplyInProfitDate;
  const supplyValue = ctPoint?.supplyInProfitPct;
  const liveSupplyProfitPct =
    liveSupplyProfitDate === new Date(at).toISOString().slice(0, 10) &&
    !ctPoint?.supplyInProfitIsLkg &&
    !onchainData?.local_cache &&
    onchainData?.mode === 'live'
      ? supplyValue ?? null
      : null;

  const supplyAgeMs = utcAge(liveSupplyProfitDate, at);
  const isSupplyT7 = supplyAgeMs != null && supplyAgeMs > 3 * 86_400_000;
  const liveAvivRatio =
    ctPoint?.avivRatio ??
    (unified.livePrice > 0 && unified.trueMarketMeanPrice > 0
      ? Number((unified.livePrice / unified.trueMarketMeanPrice).toFixed(2))
      : null);

  // 8 Bitbo-style gauges with honest vintage tags (never blanking real context to copy-pasted text).
  const gauges: Array<{
    id: string;
    label: string;
    value: string;
    observedAtUtc?: string | number | null;
    tone: SignalTone;
    badge: string;
    gaugePct?: number;
    plain: string;
    tech: string;
  }> = [
    {
      id: 'mvrv',
      observedAtUtc: ctPoint?.realizedPriceDate ?? null,
      label: isVi ? 'Độ Lãi Toàn Mạng (MVRV & NUPL)' : 'Market Profit Ratio (MVRV & NUPL)',
      value: `${unified.mvrv.toFixed(2)}×`,
      tone: unified.mvrv < 1.0 ? 'positive' : unified.mvrv < 1.5 ? 'info' : 'warning',
      badge: ctPoint?.realizedPriceDate
        ? `UTXO ${ctPoint.realizedPriceDate.slice(5)}`
        : `NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`,
      gaugePct: Math.max(0, Math.min(100, ((unified.mvrv - 0.5) / 3.0) * 100)),
      plain: isVi
        ? `Toàn mạng đang ${mvrvGainText} so với giá vốn (NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct}%). Nhóm ngắn hạn STH (~$${Math.round(unified.sthCostBasis).toLocaleString('en-US')}) ${
            unified.sthDiscountPct < 0
              ? `lỗ ${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
              : `lãi +${unified.sthDiscountPct.toFixed(1)}%`
          }.`
        : `Network sits ${mvrvGainText} vs realized price (NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct}%). STH (~$${Math.round(unified.sthCostBasis).toLocaleString('en-US')}) ${
            unified.sthDiscountPct < 0
              ? `${Math.abs(unified.sthDiscountPct).toFixed(1)}% underwater`
              : `+${unified.sthDiscountPct.toFixed(1)}% in profit`
          }.`,
      tech: `Spot $${Math.round(unified.livePrice).toLocaleString('en-US')} / Realized $${Math.round(unified.realizedPrice).toLocaleString('en-US')}`,
    },
    {
      id: 'mayer',
      observedAtUtc: null,
      label: isVi ? 'Độ Giãn 200 Ngày (Mayer)' : '200-Day Stretch (Mayer)',
      value: `${unified.mayerMultiple.toFixed(2)}×`,
      tone: unified.mayerMultiple <= 1.1 ? 'positive' : unified.mayerMultiple <= 1.8 ? 'info' : 'negative',
      badge:
        unified.mayerMultiple <= 1.1
          ? isVi ? 'Đang rẻ' : 'Discounted'
          : unified.mayerMultiple <= 1.8
          ? isVi ? 'Ổn định' : 'Healthy'
          : isVi ? 'Quá nóng' : 'Stretched',
      gaugePct: Math.max(0, Math.min(100, ((unified.mayerMultiple - 0.4) / 2.2) * 100)),
      plain: isVi
        ? unified.mayerMultiple <= 1.1
          ? `Thấp hơn trung bình 200 ngày ($${Math.round(unified.sma200d).toLocaleString('en-US')}) — không mua đuổi.`
          : `Trên trung bình 200 ngày ($${Math.round(unified.sma200d).toLocaleString('en-US')}) — nên chia nhỏ lệnh.`
        : `Spot vs 200D SMA ($${Math.round(unified.sma200d).toLocaleString('en-US')}). Historic peak > 2.4×.`,
      tech: `Spot / SMA200D ($${Math.round(unified.sma200d).toLocaleString('en-US')}) · Peak > 2.4×`,
    },
    {
      id: 'wrsi',
      observedAtUtc: null,
      label: isVi ? 'Động Lượng Tuần (RSI 14W)' : 'Weekly Momentum (RSI 14W)',
      value: weeklyRsi.toFixed(1),
      tone: weeklyRsi <= 55 ? 'positive' : weeklyRsi <= 72 ? 'info' : 'negative',
      badge:
        weeklyRsi <= 40
          ? isVi ? 'Quá bán sâu' : 'Oversold'
          : weeklyRsi <= 55
          ? isVi ? 'Mát mẻ' : 'Cool'
          : weeklyRsi <= 72
          ? isVi ? 'Tăng khỏe' : 'Bullish'
          : isVi ? 'Quá mua' : 'Overbought',
      gaugePct: Math.max(0, Math.min(100, weeklyRsi)),
      plain: isVi
        ? weeklyRsi <= 40
          ? 'Thường trùng vùng rũ đòn bẩy và tạo đáy dài hạn.'
          : weeklyRsi <= 55
          ? 'Đà tăng đang nghỉ, chưa có tín hiệu quá mua.'
          : 'Động lượng cao — để ý rủi ro hưng phấn khi vượt 72.'
        : 'Wilder RSI(14) on weekly closes (Oversold ≤ 40, Overbought > 72).',
      tech: 'Wilder RSI(14) · Weekly Closes',
    },
    {
      id: 'picycle',
      observedAtUtc: null,
      label: isVi ? 'Cách Đỉnh Pi Cycle' : 'Distance to Pi Cycle Top',
      value: `${piGapPct.toFixed(0)}%`,
      tone: piGapPct > 25 ? 'positive' : piGapPct > 10 ? 'warning' : 'negative',
      badge: piGapPct > 25 ? (isVi ? 'Xa vùng đỉnh' : 'Far from Top') : isVi ? 'Sát vùng đỉnh' : 'Near Top',
      gaugePct: Math.max(0, Math.min(100, 100 - piGapPct)),
      plain: isVi
        ? `Còn cách ngưỡng đỉnh động ~$${dynPiTop.toLocaleString('en-US')} khá xa.`
        : `Well below dynamic Epoch-4 top (~$${dynPiTop.toLocaleString('en-US')}).`,
      tech: `1.555×350DMA ≈ $${dynPiTop.toLocaleString('en-US')} · 111DMA = $${Math.round(unified.sma111d).toLocaleString('en-US')}`,
    },
    {
      id: 'fng',
      observedAtUtc: null,
      label: isVi ? 'Sợ Hãi & Tham Lam' : 'Fear & Greed Index',
      value: `${Math.round(fng)}/100`,
      tone: fng <= 35 ? 'positive' : fng <= 65 ? 'info' : 'negative',
      badge: fng <= 35 ? (isVi ? 'Sợ hãi' : 'Fear') : fng <= 65 ? (isVi ? 'Trung lập' : 'Neutral') : isVi ? 'Tham lam' : 'Greed',
      gaugePct: Math.max(0, Math.min(100, fng)),
      plain: isVi
        ? fng <= 35
          ? 'Tâm lý đám đông bi quan — lịch sử thuận lợi cho gom dài hạn.'
          : 'Tâm lý lạc quan hơn — giữ kỷ luật, tránh FOMO.'
        : 'Alternative.me daily sentiment (0 = Extreme Fear, 100 = Extreme Greed).',
      tech: 'Alternative.me Daily Sentiment Index',
    },
    {
      id: 'sopr',
      observedAtUtc: sopr.date,
      label: sopr.proxy ? (isVi ? 'Proxy Δ Vốn Thực Hiện' : 'Realized Cap Δ Proxy') : 'SOPR',
      value: sopr.value?.toFixed(4) ?? '—',
      tone: !sopr.eligible ? 'neutral' : sopr.status === 'VALUE' ? 'positive' : sopr.status === 'OVERHEAT' ? 'negative' : 'info',
      badge: sopr.proxy ? (isVi ? 'Proxy · Tham khảo' : 'Proxy · Ref') : sopr.reason,
      plain: sopr.detail,
      tech: sopr.proxy
        ? 'Δ(CapMrktCurUSD / CapMVRVCur) proxy · ≠ UTXO SOPR'
        : 'BGeometrics · Daily UTC · SOPR ≠ STH-SOPR',
    },
    {
      id: 'supply_profit',
      observedAtUtc: liveSupplyProfitDate,
      label: isVi ? 'Nguồn Cung Có Lãi' : 'Supply in Profit',
      value: supplyValue != null ? `${supplyValue.toFixed(1)}%` : '—',
      badge: isSupplyT7 ? (isVi ? 'Free · Trễ 7 ngày' : 'Free · T-7 lag') : liveSupplyProfitPct != null ? 'UTC Live' : isVi ? 'Tham khảo' : 'Reference',
      tone: isSupplyT7 ? 'warning' : 'neutral',
      plain: isVi
        ? `BGeometrics${liveSupplyProfitDate ? ` · ${liveSupplyProfitDate}` : ''}${isSupplyT7 ? ' (gói free trễ cố định 7 ngày)' : ''}.`
        : `BGeometrics${liveSupplyProfitDate ? ` · ${liveSupplyProfitDate}` : ''}${isSupplyT7 ? ' (free tier fixed 7-day lag)' : ''}.`,
      tech: 'UTXO Supply in Profit (%)',
    },
    {
      id: 'aviv',
      observedAtUtc: ctPoint?.trueMarketMeanUtxoDate ?? null,
      label: isVi ? 'Cung Hoạt Động (AVIV)' : 'Active Supply (AVIV)',
      value: liveAvivRatio != null ? `${liveAvivRatio.toFixed(2)}×` : '—',
      tone:
        liveAvivRatio == null
          ? 'neutral'
          : liveAvivRatio <= 0.95
          ? 'positive'
          : liveAvivRatio <= 1.6
          ? 'info'
          : 'negative',
      badge:
        liveAvivRatio == null
          ? isVi ? 'Đang tải' : 'Syncing'
          : liveAvivRatio <= 0.95
          ? isVi ? 'Chiết khấu' : 'Discount'
          : liveAvivRatio <= 1.6
          ? isVi ? 'Trung tính' : 'Fair'
          : isVi ? 'Quá nóng' : 'Stretched',
      gaugePct: liveAvivRatio != null ? Math.max(5, Math.min(100, ((liveAvivRatio - 0.4) / 2.1) * 100)) : undefined,
      plain: isVi
        ? `So sánh Spot với True Market Mean ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}) — đã loại coin thất lạc.`
        : `Spot vs True Market Mean ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}), excluding dormant coins.`,
      tech: `AVIV = Spot / TMM ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}) · Value ≤ 0.95×`,
    },
  ];

  const hotWarnings = gauges.filter((g) => g.tone === 'negative').length;
  const ct = onchainData?.cointime_utxo;
  const be = onchainData?.bottom_exhaustion;
  const daysToRetarget = mempool?.estimatedRetargetDate
    ? Math.max(0, Math.round((mempool.estimatedRetargetDate - at) / 86_400_000))
    : null;
  const hashrateDisplay =
    typeof mempool?.hashrateEh === 'number' && mempool.hashrateEh > 0
      ? `${mempool.hashrateEh.toFixed(0)} EH/s`
      : null;

  const detailTabs: Array<{ key: OnchainTab; label: string }> = [
    { key: 'cohorts', label: isVi ? 'Giá vốn & Thợ đào' : 'Cohorts & Miners' },
    { key: 'flows', label: isVi ? 'Dòng tiền Mỹ & SSR' : 'US Flows & SSR' },
    { key: 'matrix', label: isVi ? 'Ma trận & URPD' : 'Matrix & URPD' },
    { key: 'raw', label: isVi ? 'Nguồn thô (8/8)' : 'Raw Feeds (8/8)' },
  ];

  return (
    <div className="space-y-4" data-testid="onchain-cycles-page">
      {/* Row 1: Compact 4-Year Halving Cycle Clock */}
      <SectionCard
        bodyClassName="p-4 space-y-3"
        title={isVi ? 'Chu Kỳ 4 Năm Bitcoin (Halving Epoch 5)' : 'Bitcoin 4-Year Halving Cycle'}
        subtitle={stageInfo.summary}
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="onchain-info-toggle"
              aria-expanded={showInfo}
              onClick={() => setShowInfo((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                showInfo
                  ? 'bg-[#2563EB]/10 text-[#2563EB] dark:text-blue-300 border-[#2563EB]/30'
                  : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)]'
              }`}
            >
              <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{showInfo ? (isVi ? 'Ẩn giải thích ▴' : 'Hide guide ▴') : isVi ? 'Giải thích ▾' : 'Guide ▾'}</span>
            </button>
            <TrafficLightBadge tone="info" showDot={false}>
              <Clock className="w-3 h-3 shrink-0" />
              {isVi ? `Ngày ${daysSinceHalving}/${CYCLE_LENGTH_DAYS}` : `Day ${daysSinceHalving}/${CYCLE_LENGTH_DAYS}`}
            </TrafficLightBadge>
            <TrafficLightBadge tone="warning" showDot={false}>
              {isVi ? `Sau đỉnh 10/2025: ${daysSinceAth}d` : `Post-ATH: ${daysSinceAth}d`}
            </TrafficLightBadge>
          </div>
        }
      >
        {showInfo && (
          <div
            data-testid="onchain-academic-info-panel"
            className="rounded-lg border border-[#2563EB]/25 bg-[#2563EB]/[0.04] px-3.5 py-2.5 text-xs text-[var(--text-secondary)] leading-relaxed space-y-1"
          >
            <div>
              <strong className="text-[var(--text-primary)]">MVRV & Realized Price:</strong>{' '}
              {isVi
                ? 'So sánh giá thị trường với giá vốn trung bình thực tế của toàn bộ BTC di chuyển lần cuối trên chuỗi.'
                : 'Compares spot price against aggregate on-chain cost basis across all UTXOs.'}
            </div>
            <div>
              <strong className="text-[var(--text-primary)]">Cointime (TMM & AVIV):</strong>{' '}
              {isVi
                ? 'Loại coin ngủ đông/thất lạc để đo chuẩn hơn giá vốn nhóm cung đang hoạt động.'
                : 'Strips dormant/lost coins to measure active economic investor cost basis.'}
            </div>
            <div>
              <strong className="text-[var(--text-primary)]">BGeometrics Free Tier:</strong>{' '}
              {isVi
                ? 'STH Realized Price, STH-SOPR và Supply in Profit trễ cố định 7 ngày ở gói free nên tự động gắn cảnh báo và loại khỏi Hard Gate.'
                : 'STH Realized Price, STH-SOPR, and Supply in Profit lag 7 days on the free tier and are excluded from Hard Gate.'}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <strong className="text-sm sm:text-base font-extrabold text-[var(--text-primary)]">
              {stageInfo.stageLabel}
            </strong>
            <span className="text-xl font-extrabold font-mono text-[#2563EB] tabular-nums">
              {cycleProgressPct}%
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
            <div className="h-full rounded-full bg-[#2563EB]" style={{ width: `${cycleProgressPct}%` }} />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            {[
              { idx: 0, n: '1', t: isVi ? 'Tích lũy sơ khởi' : 'Warmup', r: '0–25%' },
              { idx: 1, n: '2', t: isVi ? 'Tăng trưởng & Đỉnh' : 'Expansion', r: '25–55%' },
              { idx: 2, n: '3', t: isVi ? 'Điều chỉnh & Gom' : 'Re-Accumulate', r: '55–80%' },
              { idx: 3, n: '4', t: isVi ? 'Tiền Halving' : 'Pre-Halving', r: '80–100%' },
            ].map((st) => {
              const isActive = st.idx === stageInfo.stageIndex;
              return (
                <div
                  key={st.n}
                  aria-current={isActive ? 'step' : undefined}
                  className={`rounded-lg border px-2.5 py-1.5 flex items-center justify-between gap-1 ${
                    isActive
                      ? 'border-[#2563EB] bg-[#2563EB]/10'
                      : 'border-[var(--border-card)] bg-[var(--bg-elevated)] opacity-75'
                  }`}
                >
                  <span className="font-semibold text-[var(--text-primary)] truncate">
                    {st.n}. {st.t}
                  </span>
                  <span className="font-mono text-[10px] text-[var(--text-muted)] shrink-0">{st.r}</span>
                </div>
              );
            })}
          </div>
        </div>
      </SectionCard>

      {/* Row 2: 8 Bitbo-Style Temperature Gauges (4x2 Grid) */}
      <SectionCard
        bodyClassName="p-4"
        title={isVi ? '8 Đồng Hồ Nhiệt On-Chain' : '8 On-Chain Temperature Gauges'}
        subtitle={
          isVi
            ? 'Tổng hợp nhiệt độ chu kỳ; mỗi thẻ ghi rõ nguồn và độ trễ riêng.'
            : 'Cycle heat overview with explicit source and vintage labels.'
        }
        action={
          <TrafficLightBadge tone={hotWarnings >= 3 ? 'negative' : hotWarnings >= 1 ? 'warning' : 'positive'}>
            {hotWarnings}/8 {isVi ? 'cảnh báo nóng' : 'overheat alerts'}
          </TrafficLightBadge>
        }
      >
        <div data-testid="onchain-heat-gauges" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {gauges.map((g) => (
            <MetricKpiCard
              key={g.id}
              label={g.label}
              value={g.value}
              observedAtUtc={g.observedAtUtc}
              tone={g.tone}
              badgeText={g.badge}
              gaugePct={g.gaugePct}
              plainExplanation={g.plain}
              alertPreset={
                g.id === 'mvrv'
                  ? {
                      id: 'onchain_mvrv_below_1',
                      metricKey: 'mvrv',
                      labelVi: 'Cảnh báo MVRV < 1.0',
                      labelEn: 'MVRV < 1.0 Alert',
                      conditionVi: 'MVRV < 1.0 (Vùng giá vốn On-Chain)',
                      conditionEn: 'MVRV < 1.0 (On-Chain Cost Basis)',
                      botCommand: '/caidat',
                    }
                  : undefined
              }
              defaultOpenTechnical={isPro}
              technicalDetails={<div>{g.tech}</div>}
            />
          ))}
        </div>
      </SectionCard>

      {/* Row 3: Interactive 365D On-Chain Chart Studio (Chart-First) */}
      <OnchainHistoryChartStudio
        isVi={isVi}
        isPro={isPro}
        history={onchainData?.history || []}
        livePrice={unified.livePrice}
        floorSma200w={unified.floorSma200w}
        trueMarketMean={unified.trueMarketMeanPrice}
        sthCostBasis={unified.sthCostBasis}
        realizedPrice={unified.realizedPrice}
        onAskAi={(chartCtx) =>
          openAiWithContext(
            `${chartCtx.metricName} (${chartCtx.metricValue})`,
            isVi
              ? `Phân tích chỉ số ${chartCtx.metricName} hiện tại ở mức ${chartCtx.metricValue} (khung ${chartCtx.timeframe}) cùng MVRV (${unified.mvrv.toFixed(2)}×) và Realized Price ($${Math.round(unified.realizedPrice).toLocaleString('en-US')}).`
              : `Analyze ${chartCtx.metricName} at ${chartCtx.metricValue} (${chartCtx.timeframe}) alongside MVRV (${unified.mvrv.toFixed(2)}×) and Realized Price ($${Math.round(unified.realizedPrice).toLocaleString('en-US')}).`,
            isVi
              ? [
                  `${chartCtx.metricName} = ${chartCtx.metricValue} đang ở vùng đáy hay trung tính?`,
                  'Ý nghĩa khi Spot cắt xuống dưới Realized Price & STH Cost Basis?',
                  'So sánh pha hiện tại với giai đoạn 2020 và 2022',
                ]
              : [
                  `Is ${chartCtx.metricName} signaling accumulation or neutral?`,
                  'What happens when Spot trades below Realized Price?',
                  'Compare current drawdown to 2020 & 2022 floors',
                ],
            chartCtx
          )
        }
      />

      {/* Row 4: Clean 4-Tab Analytical Workspace */}
      <section
        className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] overflow-hidden"
        aria-label={isVi ? 'Phân tích on-chain chi tiết' : 'Detailed on-chain workspace'}
      >
        <div
          role="tablist"
          aria-label={isVi ? 'Nhóm dữ liệu On-Chain' : 'On-Chain analysis tabs'}
          className="flex items-center gap-1 px-3 pt-2.5 pb-2 border-b border-[var(--border-card)] overflow-x-auto"
        >
          {detailTabs.map((t) => {
            const active = activeTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div role="tabpanel" className="p-4 space-y-4">
          {/* TAB 1: Holder Cost Basis Cohorts + Miners + ETF Basis */}
          {activeTab === 'cohorts' && (
            <div className="space-y-4">
              {ct && ct.trueMarketMeanUtxoUsd != null && (() => {
                const spot = unified.livePrice;
                const tmmNowcast = ct.trueMarketMeanNowcastUsd ?? ct.trueMarketMeanUtxoUsd!;
                const tmmDiffPct = eligibleRows[4] && spot > 0 && tmmNowcast > 0 ? ((spot - tmmNowcast) / tmmNowcast) * 100 : null;
                const sthDiffPct = eligibleRows[5] && spot > 0 && ct.sthRealizedPriceUtxoUsd ? ((spot - ct.sthRealizedPriceUtxoUsd) / ct.sthRealizedPriceUtxoUsd) * 100 : null;
                const lthDiffPct =
                  freshSpot && (utcAge(ct.lthRealizedPriceDate, at) ?? -1) >= 0 && (utcAge(ct.lthRealizedPriceDate, at) ?? Infinity) <= 4 * 86_400_000 && spot > 0 && ct.lthRealizedPriceUtxoUsd
                    ? ((spot - ct.lthRealizedPriceUtxoUsd) / ct.lthRealizedPriceUtxoUsd) * 100
                    : null;
                const sthIsStale = staleSthBasis(
                  { sthRealizedPriceDate: ct.sthRealizedPriceDate, sthStale: (ct as { sthStale?: boolean }).sthStale },
                  at
                );

                return (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[var(--text-primary)]">
                          {isVi ? 'Giá vốn theo nhóm nắm giữ (UTXO)' : 'Holder Cost Basis (UTXO)'}
                        </h3>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {isVi
                            ? 'BGeometrics · TMM/LTH/RP cập nhật T-1; STH bị trễ 7 ngày ở gói free.'
                            : 'BGeometrics · TMM/LTH/RP are T-1; STH lags 7 days on the free tier.'}
                        </p>
                      </div>
                      <TrafficLightBadge tone="info" showDot={false}>
                        <Layers className="w-3 h-3" /> BGeometrics
                      </TrafficLightBadge>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                      <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">True Market Mean</span>
                          <TrafficLightBadge tone="positive" showDot={false}>
                            {ct.avivRatio != null ? `AVIV ${ct.avivRatio.toFixed(2)}×` : 'T-1'}
                          </TrafficLightBadge>
                        </div>
                        <div className="flex items-baseline gap-2 font-mono tabular-nums">
                          <strong className="text-xl font-extrabold text-[var(--text-primary)]">
                            ${tmmNowcast.toLocaleString('en-US')}
                          </strong>
                          {tmmDiffPct != null && (
                            <span className={`text-xs font-bold ${tmmDiffPct < 0 ? 'text-[#16865C]' : 'text-[#D97706]'}`}>
                              {tmmDiffPct >= 0 ? '+' : ''}{tmmDiffPct.toFixed(1)}%
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {isVi ? 'Giá vốn nhóm cung đang hoạt động.' : 'Active economic investor cost basis.'}
                        </p>
                        <div className="text-[10.5px] font-mono text-[var(--text-muted)]">{ct.trueMarketMeanUtxoDate || '—'}</div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {isVi ? 'Nhóm ngắn hạn (STH)' : 'Short-Term (STH)'}
                          </span>
                          <TrafficLightBadge tone={sthIsStale ? 'warning' : 'positive'} showDot={false}>
                            {sthIsStale ? (isVi ? 'Free · Trễ 7d' : 'Free · T-7') : 'Live'}
                          </TrafficLightBadge>
                        </div>
                        <div className="flex items-baseline gap-2 font-mono tabular-nums">
                          <strong className="text-xl font-extrabold text-[var(--text-primary)]">
                            {ct.sthRealizedPriceUtxoUsd ? `$${ct.sthRealizedPriceUtxoUsd.toLocaleString('en-US')}` : '—'}
                          </strong>
                          {sthDiffPct != null && (
                            <span className={`text-xs font-bold ${sthDiffPct < 0 ? 'text-[#DC5757]' : 'text-[#16865C]'}`}>
                              {sthDiffPct >= 0 ? '+' : ''}{sthDiffPct.toFixed(1)}%
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {isVi ? 'Nhóm nắm giữ < 155 ngày. Tự loại khỏi Hard Gate khi trễ.' : 'Holders < 155d. Excluded from Hard Gate when stale.'}
                        </p>
                        <div className="text-[10.5px] font-mono text-[var(--text-muted)]">{ct.sthRealizedPriceDate || '—'}</div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {isVi ? 'Nhóm dài hạn (LTH)' : 'Long-Term (LTH)'}
                          </span>
                          <TrafficLightBadge tone="positive" showDot={false}>T-1/T-2</TrafficLightBadge>
                        </div>
                        <div className="flex items-baseline gap-2 font-mono tabular-nums">
                          <strong className="text-xl font-extrabold text-[var(--text-primary)]">
                            {ct.lthRealizedPriceUtxoUsd ? `$${ct.lthRealizedPriceUtxoUsd.toLocaleString('en-US')}` : '—'}
                          </strong>
                          {lthDiffPct != null && (
                            <span className={`text-xs font-bold ${lthDiffPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'}`}>
                              {lthDiffPct >= 0 ? '+' : ''}{lthDiffPct.toFixed(1)}%
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {isVi ? 'Giá vốn nhóm ≥ 155 ngày — sàn cấu trúc chu kỳ.' : 'Holders ≥ 155d — structural floor.'}
                        </p>
                        <div className="text-[10.5px] font-mono text-[var(--text-muted)]">{ct.lthRealizedPriceDate || '—'}</div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {isVi ? 'Giá vốn toàn mạng (RP)' : 'Realized Price (RP)'}
                          </span>
                          <TrafficLightBadge tone="positive" showDot={false}>T-1</TrafficLightBadge>
                        </div>
                        <div className="flex items-baseline gap-2 font-mono tabular-nums">
                          <strong className="text-xl font-extrabold text-[var(--text-primary)]">
                            {ct.realizedPriceUtxoUsd ? `$${ct.realizedPriceUtxoUsd.toLocaleString('en-US')}` : '—'}
                          </strong>
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {isVi ? 'Giá vốn UTXO trung bình của toàn bộ mạng lưới.' : 'Aggregate UTXO realized price across Bitcoin.'}
                        </p>
                        <div className="text-[10.5px] font-mono text-[var(--text-muted)]">{ct.realizedPriceDate || '—'}</div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* STH-SOPR, Sell-Side Risk, Difficulty & Hashrate */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2 border-t border-[var(--border-card)]">
                <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold text-[var(--text-muted)]">STH-SOPR</span>
                  <span className="font-mono text-lg font-extrabold text-[var(--text-primary)] tabular-nums">
                    {sth.value?.toFixed(4) ?? '—'}
                  </span>
                  <span data-testid="sth-status" className="block text-[11px] text-[var(--text-secondary)] leading-snug">
                    {sth.detail}
                  </span>
                </div>

                <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold text-[var(--text-muted)]">Sell-Side Risk Ratio</span>
                  <span className="font-mono text-lg font-extrabold tabular-nums text-[var(--text-primary)]">
                    {be?.sell_side_risk_ratio?.value != null ? be.sell_side_risk_ratio.value.toFixed(5) : '—'}
                  </span>
                  <span className="block text-[11px] text-[var(--text-secondary)]">
                    {be?.sell_side_risk_ratio?.date || '—'} · {isVi ? 'Chỉ tham khảo' : 'Reference only'}
                  </span>
                </div>

                <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold text-[var(--text-muted)]">
                    {isVi ? 'Điều chỉnh độ khó & Hashrate' : 'Difficulty & Hashrate'}
                  </span>
                  <span
                    className={`font-mono text-lg font-extrabold tabular-nums ${
                      typeof mempool?.difficultyChange === 'number'
                        ? mempool.difficultyChange < 0
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {typeof mempool?.difficultyChange === 'number'
                      ? `${mempool.difficultyChange >= 0 ? '+' : ''}${mempool.difficultyChange.toFixed(2)}%`
                      : '—'}
                  </span>
                  <span className="block text-[11px] text-[var(--text-secondary)] font-mono tabular-nums">
                    {daysToRetarget != null ? (isVi ? `Còn ~${daysToRetarget} ngày` : `~${daysToRetarget}d left`) : '—'}
                    {hashrateDisplay ? ` · ${hashrateDisplay}` : ''}
                  </span>
                </div>
              </div>

              {/* Compact US Spot ETF Cost Basis Simulation Note */}
              <div
                data-testid="us-spot-etf-cost-basis-card"
                className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/60 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-[var(--text-primary)]">
                      {isVi ? 'Giá vốn US Spot ETF (Mô phỏng nội bộ)' : 'US Spot ETF Cost Basis (Simulated)'}
                    </strong>
                    <TrafficLightBadge tone="neutral" showDot={false}>{isVi ? 'Mô phỏng' : 'Simulation'}</TrafficLightBadge>
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {isVi
                      ? 'Dựa trên mốc giả định $62,400 / vốn $41.5B, chưa có ngày quan sát gốc.'
                      : 'Assumes $62,400 / $41.5B baseline; no source observation date.'}
                  </p>
                </div>
                <div className="flex items-baseline gap-3 font-mono tabular-nums shrink-0">
                  <strong className="text-lg font-extrabold text-[var(--text-primary)]">
                    ${etfCostBasis.avgCostBasisUsd.toLocaleString('en-US')}
                  </strong>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {freshSpot ? `${etfCostBasis.spotVsEtfCostPct.toFixed(1)}%` : '—'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: US Institutional Flows + SSR + 30D Exchange Netflow */}
          {activeTab === 'flows' && (
            <div className="space-y-4">
              <InstitutionalOnchainFlowsPanel
                isVi={isVi}
                flows={flowsData}
                loading={loadingFlows}
                onRefresh={() => void loadFlows(true)}
              />

              {onchainData?.history && onchainData.history.some((h) => h.exchange_netflow_btc != null) && (() => {
                const recent30 = onchainData.history
                  .filter((h) => h.exchange_netflow_btc != null)
                  .slice(-30);
                if (recent30.length < 5) return null;
                const maxAbs = Math.max(500, ...recent30.map((h) => Math.abs(h.exchange_netflow_btc ?? 0)));
                const cum30dBtc = Math.round(recent30.reduce((s, h) => s + (h.exchange_netflow_btc ?? 0), 0));
                const outflowDays = recent30.filter((h) => (h.exchange_netflow_btc ?? 0) < 0).length;

                return (
                  <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[var(--text-primary)]">
                          {isVi ? 'Nạp / Rút sàn 30 ngày (CoinMetrics Netflow)' : '30-Day Exchange Netflow (CoinMetrics)'}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {isVi
                            ? `${outflowDays}/${recent30.length} ngày rút ròng · Lũy kế: ${cum30dBtc >= 0 ? '+' : ''}${cum30dBtc.toLocaleString('en-US')} BTC`
                            : `${outflowDays}/${recent30.length} outflow days · 30D net: ${cum30dBtc >= 0 ? '+' : ''}${cum30dBtc.toLocaleString('en-US')} BTC`}
                        </p>
                      </div>
                      <TrafficLightBadge tone={cum30dBtc <= 0 ? 'positive' : 'warning'} showDot={false}>
                        {cum30dBtc <= 0
                          ? isVi ? `Rút ròng: ${cum30dBtc.toLocaleString('en-US')} BTC` : `Outflow: ${cum30dBtc.toLocaleString('en-US')} BTC`
                          : isVi ? `Nạp ròng: +${cum30dBtc.toLocaleString('en-US')} BTC` : `Inflow: +${cum30dBtc.toLocaleString('en-US')} BTC`}
                      </TrafficLightBadge>
                    </div>
                    <div
                      data-testid="onchain-netflow-30d-bars"
                      className="flex items-end gap-1 h-16 px-2 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)]"
                    >
                      {recent30.map((pt) => {
                        const val = pt.exchange_netflow_btc ?? 0;
                        const pct = Math.max(16, Math.min(100, Math.round((Math.sqrt(Math.abs(val)) / Math.sqrt(maxAbs)) * 100)));
                        return (
                          <div
                            key={pt.date}
                            title={`${pt.date}: ${val >= 0 ? '+' : ''}${Math.round(val).toLocaleString('en-US')} BTC/day`}
                            className="flex-1 min-w-0 flex flex-col items-center justify-end h-full"
                          >
                            <div
                              className={`w-full rounded-sm ${val < 0 ? 'bg-[#16865C]' : 'bg-[#DC5757]'}`}
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                      <span>{recent30[0]?.date}</span>
                      <span className="inline-flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-[#16865C]" />
                          {isVi ? 'Rút về ví lạnh' : 'Outflow'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-[#DC5757]" />
                          {isVi ? 'Nạp lên sàn' : 'Inflow'}
                        </span>
                      </span>
                      <span>{recent30[recent30.length - 1]?.date}</span>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* TAB 3: Signal Matrix & URPD Lite */}
          {activeTab === 'matrix' && (
            <div className="space-y-4">
              <OnchainSignalMatrix
                isVi={isVi}
                onchainData={onchainData}
                flows={flowsData}
                now={at}
                freshSpot={freshSpot}
                livePrice={unified.livePrice}
                liveNuplPct={nuplPct}
                trueMarketMean={unified.trueMarketMeanPrice}
                sthCostBasis={unified.sthCostBasis}
                onAskAi={() =>
                  openAiWithContext(
                    isVi ? 'Lưới 8 Tín Hiệu On-Chain 30D' : '8-Indicator On-Chain 30D Matrix',
                    isVi
                      ? 'Phân tích tổng hợp 8 tín hiệu On-Chain & Sparkline 30D hiện tại.'
                      : 'Synthesize the 8 On-Chain indicators & 30D sparklines.',
                    isVi
                      ? [
                          'Tín hiệu nào đang bật Vùng Giá Trị rõ nhất?',
                          'Coinbase Premium tác động thế nào tới giá ngắn hạn?',
                          'Khi nào đủ đồng thuận on-chain để nâng hệ số DCA?',
                        ]
                      : [
                          'Which metrics sit deepest in Value Zone?',
                          'How does Coinbase Premium affect near-term support?',
                          'What confirms a DCA multiplier upgrade?',
                        ],
                    {
                      route: '/onchain',
                      chartTitle: isVi ? 'Lưới 8 Tín Hiệu On-Chain' : '8-Indicator On-Chain Matrix',
                      metricName: 'NUPL / MVRV / STH',
                      metricValue: `NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct.toFixed(1)}%`,
                      timeframe: '30D',
                    }
                  )
                }
              />

              <UrpdLiteChart
                isVi={isVi}
                urpd={urpdData}
                utxoSupplyInProfitPct={liveSupplyProfitPct}
                onAskAi={(promptText) =>
                  openAiWithContext(
                    isVi ? 'Phân Bố Cung Theo Giá Vốn (URPD Lite)' : 'URPD Lite Supply Distribution',
                    promptText,
                    isVi
                      ? [
                          'Vùng tường hỗ trợ dưới Spot có ý nghĩa gì cho Limit DCA?',
                          'Cách phân biệt kháng cự kẹt hàng và nhiễu ngắn hạn?',
                        ]
                      : [
                          'Why does the support wall below Spot matter?',
                          'Weigh overhead supply vs ETF inflows',
                        ],
                    {
                      route: '/onchain',
                      chartTitle: 'URPD Lite',
                      metricName: isVi ? 'Cung Có Lãi UTXO' : 'UTXO Supply in Profit',
                      metricValue: liveSupplyProfitPct != null ? `${liveSupplyProfitPct.toFixed(1)}%` : '--',
                      timeframe: 'Spot Bins',
                    }
                  )
                }
              />
            </div>
          )}

          {/* TAB 4: Raw 8/8 Telemetry */}
          {activeTab === 'raw' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--text-secondary)]">
                  {isVi
                    ? 'Nguồn công khai từ CoinMetrics (Free) và BGeometrics (Free).'
                    : 'Public feeds from CoinMetrics (Free) and BGeometrics (Free).'}
                </p>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setDataMode('live')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        dataMode === 'live' ? 'bg-[#16865C] text-white' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isVi ? 'Live' : 'Live'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDataMode('simulated')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        dataMode === 'simulated' ? 'bg-[#D97706] text-white' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isVi ? 'Mô phỏng' : 'Simulated'}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadOnchain(dataMode, true)}
                    aria-label="Refresh On-Chain"
                    className="p-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {!onchainData ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  {isVi ? 'Đang tải dữ liệu On-Chain...' : 'Loading On-Chain telemetry...'}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  {onchainData.metrics.map((m) => {
                    if (m.key === 'sopr') {
                      return (
                        <div key={m.key} className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 text-xs space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-[var(--text-primary)]">{sopr.proxy ? (isVi ? 'Proxy Δ vốn thực hiện' : 'Cap Δ proxy') : 'SOPR'}</span>
                            <TrafficLightBadge tone="neutral" showDot={false}>{sopr.proxy ? 'PROXY' : 'SOPR'}</TrafficLightBadge>
                          </div>
                          <div className="text-xl font-extrabold font-mono text-[var(--text-primary)]">{sopr.value?.toFixed(4) ?? '—'}</div>
                          <p className="text-[11px] text-[var(--text-secondary)] leading-snug">{sopr.detail}</p>
                        </div>
                      );
                    }
                    const isUnavailable = m.freshness_status === 'unavailable' || m.value === null;
                    const badgeTone: SignalTone =
                      dailyMetric(onchainData, m.key, at) != null
                        ? 'positive'
                        : m.freshness_status === 'simulated'
                        ? 'warning'
                        : 'neutral';
                    const badgeText =
                      dailyMetric(onchainData, m.key, at) != null
                        ? 'LIVE'
                        : m.freshness_status === 'delayed'
                        ? 'DELAYED'
                        : m.freshness_status === 'simulated'
                        ? 'SIMULATED'
                        : isVi ? 'N/A' : 'N/A';

                    const formattedVal = isUnavailable
                      ? '—'
                      : m.unit === 'B USD' || m.unit === 'USD B'
                      ? `$${m.value!.toFixed(1)}B`
                      : m.unit === 'addresses'
                      ? Math.round(m.value!).toLocaleString('en-US')
                      : m.unit === 'BTC'
                      ? `${Math.round(m.value!).toLocaleString('en-US')} BTC`
                      : m.unit === '× Puell'
                      ? `${m.value!.toFixed(2)}×`
                      : m.unit === 'BTC/day'
                      ? `${m.value! >= 0 ? '+' : ''}${Math.round(m.value!).toLocaleString('en-US')} BTC/d`
                      : m.unit === '%'
                      ? `${m.value!.toFixed(2)}%`
                      : m.key === 'nupl'
                      ? `${m.value! >= 0 ? '+' : ''}${(m.value! * 100).toFixed(2)}%`
                      : `${m.value!.toFixed(2)} ${m.unit}`.trim();

                    return (
                      <div
                        key={m.key}
                        className={`rounded-xl border p-3.5 space-y-1.5 ${
                          isUnavailable
                            ? 'border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60'
                            : 'border-[var(--border-card)] bg-[var(--bg-elevated)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                            {isVi ? m.label_vi : m.label_en}
                          </span>
                          <TrafficLightBadge tone={badgeTone} showDot={false} className="shrink-0">
                            {badgeText}
                          </TrafficLightBadge>
                        </div>
                        <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                          {formattedVal}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                          {isVi ? m.interpretation_vi : m.interpretation_en}
                        </p>
                        <div className="pt-1.5 border-t border-[var(--border-card)] flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                          <span className="inline-flex items-center gap-1 truncate min-w-0">
                            <Database className="w-3 h-3 shrink-0" />
                            <span className="truncate">{formatCompactOnchainSource(m.source)}</span>
                          </span>
                          {m.observed_at && <span className="shrink-0">{m.observed_at.slice(0, 10)}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Database, Info, Layers, RefreshCw } from 'lucide-react';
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
  PlainGuideBanner,
  SectionCard,
  SignalTone,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

const HALVING_4_EPOCH_MS = Date.UTC(2024, 3, 20); // April 20, 2024
const CYCLE_LENGTH_DAYS = 1460;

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

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);

  const [dataMode, setDataMode] = useState<'live' | 'simulated'>('live');
  const [showInfo, setShowInfo] = useState(false);
  const [showRawSources, setShowRawSources] = useState(false);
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

  const daysSinceHalving = Math.max(
    1,
    Math.floor((Date.now() - HALVING_4_EPOCH_MS) / 86400_000)
  );
  const daysSinceAth =
    quantMaster?.daysSinceCyclePeak ??
    Math.max(1, Math.floor((Date.now() - Date.UTC(2025, 9, 6)) / 86400_000));
  const cycleProgressPct = Math.min(100, Math.round((daysSinceHalving / CYCLE_LENGTH_DAYS) * 100));
  const stageInfo = describeCycleStagePlain(daysSinceHalving, isVi);

  const weeklyRsi = quantMaster?.axes?.weeklyRsi?.rawValue ?? 46;
  const fng = quantMaster?.axes?.sentimentAndFlow?.fngValue ?? macro?.fearGreedIndex ?? 12;
  const mvrvGainPct = Math.round((unified.mvrv - 1) * 100);
  const mvrvGainText = `${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}%`;
  const nuplPct = Math.round((1 - 1 / Math.max(0.1, unified.mvrv)) * 100);
  const dynPiTop = Math.round(unified.sma350d * 1.555);
  const piGapPct =
    dynPiTop > 0
      ? ((dynPiTop - unified.livePrice) / dynPiTop) * 100
      : 45;

  const liveSopr =
    onchainData?.metrics?.find((m) => m.key === 'sopr')?.value ??
    onchainData?.cointime_utxo?.sthSopr ??
    null;
  const liveSupplyProfitPct = onchainData?.cointime_utxo?.supplyInProfitPct ?? null;
  const liveSupplyProfitDate = onchainData?.cointime_utxo?.supplyInProfitDate ?? null;
  const liveSupplyProfitIsLkg = Boolean(onchainData?.cointime_utxo?.supplyInProfitIsLkg);

  const liveAvivRatio =
    onchainData?.cointime_utxo?.avivRatio ??
    (unified.livePrice > 0 && unified.trueMarketMeanPrice > 0
      ? Number((unified.livePrice / unified.trueMarketMeanPrice).toFixed(2))
      : null);

  // 8 Bitbo-style Traffic-Light & Gauge On-Chain Indicators (Balanced 4x2 Grid)
  const gauges: Array<{
    id: string;
    label: string;
    value: string;
    delta?: string;
    observedAtUtc?: string | number | null;
    tone: SignalTone;
    badge: string;
    gaugePct: number;
    plain: string;
    tech: string;
  }> = [
    {
      id: 'mvrv',
      observedAtUtc: onchainData?.cointime_utxo?.realizedPriceDate || onchainData?.ingested_at || null,
      label: isVi ? 'Độ Lãi Toàn Thị Trường (MVRV & NUPL)' : 'Market Profit Ratio (MVRV & NUPL)',
      value: `${unified.mvrv.toFixed(2)}×`,
      tone: unified.livePrice < unified.sthCostBasis ? 'warning' : unified.mvrv < 1.5 ? 'positive' : 'negative',
      badge:
        unified.livePrice < unified.sthCostBasis
          ? isVi
            ? `MVRV−1: ${mvrvGainText} · NUPL: ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`
            : `MVRV−1: ${mvrvGainText} · Live NUPL: ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`
          : unified.mvrv < 1.5
          ? isVi
            ? `Vùng gom · NUPL: ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`
            : `Buy Zone · NUPL: ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`
          : isVi
          ? `Nóng · NUPL: ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`
          : `Overheated · NUPL: ${nuplPct >= 0 ? '+' : ''}${nuplPct}%`,
      gaugePct: Math.max(0, Math.min(100, ((unified.mvrv - 0.5) / 3.0) * 100)),
      plain:
        unified.mvrv < 1.5
          ? isVi
            ? `Mạng lưới đang ở mức ${mvrvGainText} so với Realized Price (NUPL Tức Thời theo giá Spot ${nuplPct >= 0 ? '+' : ''}${nuplPct}%), trong khi nhóm mua ngắn hạn STH 155D (~$${Math.round(unified.sthCostBasis).toLocaleString()}) ${
                unified.sthDiscountPct < 0
                  ? `đang lỗ ${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
                  : `đang lãi +${unified.sthDiscountPct.toFixed(1)}%`
              }.`
            : `Aggregate holders sit at ${mvrvGainText} vs Realized Price (Live Spot-Implied NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct}%), while 155D Short-Term Holders (~$${Math.round(unified.sthCostBasis).toLocaleString()}) are ${
                unified.sthDiscountPct < 0
                  ? `${Math.abs(unified.sthDiscountPct).toFixed(1)}% underwater`
                  : `+${unified.sthDiscountPct.toFixed(1)}% in profit`
              }.`
          : isVi
          ? 'Đa số nhà đầu tư đã có lời đáng kể — nên theo dõi dần các mốc chốt lời từng phần.'
          : 'Average holders sit on substantial profits; monitor partial scale-out zones.',
      tech: `Spot $${Math.round(unified.livePrice).toLocaleString()} / Realized $${Math.round(unified.realizedPrice).toLocaleString()} · STH 155D $${Math.round(unified.sthCostBasis).toLocaleString()}`,
    },
    {
      id: 'mayer',
      observedAtUtc: onchainData?.ingested_at || null,
      label: isVi ? 'Độ Giãn So Với Trung Bình 200 Ngày' : '200-Day Stretch (Mayer)',
      value: `${unified.mayerMultiple.toFixed(2)}×`,
      tone: unified.mayerMultiple <= 1.1 ? 'positive' : unified.mayerMultiple <= 1.8 ? 'info' : 'negative',
      badge:
        unified.mayerMultiple <= 1.1
          ? isVi
            ? 'Đang rẻ'
            : 'Discounted'
          : unified.mayerMultiple <= 1.8
          ? isVi
            ? 'Ổn định'
            : 'Healthy'
          : isVi
          ? 'Tăng quá nóng'
          : 'Stretched',
      gaugePct: Math.max(0, Math.min(100, ((unified.mayerMultiple - 0.4) / 2.2) * 100)),
      plain:
        unified.mayerMultiple <= 1.1
          ? isVi
            ? 'Giá hiện thấp hơn hoặc sát trung bình 200 ngày — không bị mua đu đỉnh.'
            : 'Spot sits near or below the 200-day average — zero FOMO stretch.'
          : isVi
          ? 'Giá đã vượt khá xa trung bình 200 ngày — cần chia nhỏ lệnh thay vì mua dồn.'
          : 'Spot sits well above its 200-day average — avoid chasing green candles.',
      tech: `Spot / SMA200D ($${Math.round(unified.sma200d).toLocaleString()}) · Historic Peak > 2.4×`,
    },
    {
      id: 'wrsi',
      observedAtUtc: onchainData?.ingested_at || null,
      label: isVi ? 'Động Lượng Khung Tuần (Weekly RSI)' : 'Weekly Momentum (RSI 14W)',
      value: weeklyRsi.toFixed(1),
      tone: weeklyRsi <= 55 ? 'positive' : weeklyRsi <= 72 ? 'info' : 'negative',
      badge:
        weeklyRsi <= 40
          ? isVi
            ? 'Quá bán sâu (Vùng đáy)'
            : 'Oversold (Bottom Zone)'
          : weeklyRsi <= 55
          ? isVi
            ? 'Mát mẻ'
            : 'Cool'
          : weeklyRsi <= 72
          ? isVi
            ? 'Tăng khỏe'
            : 'Bullish'
          : isVi
          ? 'Quá mua'
          : 'Overbought',
      gaugePct: Math.max(0, Math.min(100, weeklyRsi)),
      plain:
        weeklyRsi <= 40
          ? isVi
            ? 'RSI khung tuần ≤ 40 thường trùng khớp lịch sử với các vùng tạo đáy vĩ mô lớn và rũ bỏ đòn bẩy mạnh.'
            : 'Weekly RSI ≤ 40 historically aligns with macro bottom zones following deep leverage flushes.'
          : weeklyRsi <= 55
          ? isVi
            ? 'Đà tăng dài hạn đang nghỉ lấy sức, chưa có dấu hiệu hưng phấn tạo đỉnh.'
            : 'Weekly momentum is cool with plenty of room before cycle exhaustion.'
          : weeklyRsi <= 72
          ? isVi
            ? 'Đà tăng đang mạnh và lành mạnh — theo dõi vùng quá mua khi vượt 72.'
            : 'Healthy bullish weekly momentum — monitor for euphoria above 72.'
          : isVi
          ? 'Đà tăng quá mua mạnh (> 72) — thường là dấu hiệu hưng phấn cuối sóng.'
          : 'Overbought weekly momentum (> 72) — historically marks late-stage euphoria.',
      tech: 'Wilder RSI(14) on Weekly Closes · Oversold ≤ 40, Overbought > 72',
    },
    {
      id: 'picycle',
      observedAtUtc: onchainData?.ingested_at || null,
      label: isVi ? 'Khoảng Cách Tới Đỉnh Pi Cycle (1.555×350DMA)' : 'Distance to Dynamic Pi Cycle Top',
      value: `${piGapPct.toFixed(0)}%`,
      tone: piGapPct > 25 ? 'positive' : piGapPct > 10 ? 'warning' : 'negative',
      badge: piGapPct > 25 ? (isVi ? 'Cách xa đỉnh' : 'Far from Top') : isVi ? 'Áp sát vùng đỉnh' : 'Near Top',
      gaugePct: Math.max(0, Math.min(100, 100 - piGapPct)),
      plain: isVi
        ? `Giá còn cách rất xa ngưỡng đỉnh động chu kỳ 4 (~$${dynPiTop.toLocaleString()} · 111DMA hiện ở $${Math.round(unified.sma111d).toLocaleString()}).`
        : `Price remains well below the Epoch-4 dynamic Pi Cycle Top (~$${dynPiTop.toLocaleString()} · 111DMA at $${Math.round(unified.sma111d).toLocaleString()}).`,
      tech: `1.555×350DMA ≈ $${dynPiTop.toLocaleString()} · Legacy 2×350DMA ≈ $${Math.round(unified.piCycleTop).toLocaleString()} · 111DMA = $${Math.round(unified.sma111d).toLocaleString()}`,
    },
    {
      id: 'fng',
      observedAtUtc: onchainData?.ingested_at || null,
      label: isVi ? 'Chỉ Số Sợ Hãi & Tham Lam' : 'Fear & Greed Index',
      value: `${Math.round(fng)}/100`,
      tone: fng <= 35 ? 'positive' : fng <= 65 ? 'info' : 'negative',
      badge:
        fng <= 35
          ? isVi
            ? 'Đám đông sợ hãi'
            : 'Fear'
          : fng <= 65
          ? isVi
            ? 'Trung lập'
            : 'Neutral'
          : isVi
          ? 'Tham lam'
          : 'Greed',
      gaugePct: Math.max(0, Math.min(100, fng)),
      plain:
        fng <= 35
          ? isVi
            ? 'Đám đông đang bi quan — lịch sử cho thấy mua tích lũy lúc này thường lợi thế hơn lúc ai cũng hào hứng.'
            : 'Crowd pessimism historically creates better long-term entry points than euphoria.'
          : isVi
          ? 'Tâm lý đang hưng phấn dần — luôn giữ kỷ luật, không dùng đòn bẩy quá mức.'
          : 'Crowd optimism is rising — maintain strict discipline and avoid chasing.',
      tech: 'Alternative.me Daily Sentiment Index (0 = Extreme Fear, 100 = Extreme Greed)',
    },
    {
      id: 'sopr',
      observedAtUtc: onchainData?.cointime_utxo?.sthSoprDate || onchainData?.metrics?.find((m) => m.key === 'sopr')?.observed_at || onchainData?.ingested_at || null,
      label: isVi ? 'Chỉ Số Chốt Lời Thực (SOPR)' : 'Spent Output Profit Ratio (SOPR)',
      value: liveSopr != null ? liveSopr.toFixed(4) : '—',
      tone: liveSopr == null ? 'info' : liveSopr < 1.0 ? 'positive' : liveSopr <= 1.04 ? 'info' : 'negative',
      badge:
        liveSopr == null
          ? isVi
            ? 'Đang đồng bộ'
            : 'Syncing'
          : liveSopr < 1.0
          ? isVi
            ? 'Cắt lỗ / Vùng đáy'
            : 'Loss / Bottom Zone'
          : liveSopr <= 1.04
          ? isVi
            ? 'Cân bằng'
            : 'Balanced'
          : isVi
          ? 'Chốt lời mạnh'
          : 'Heavy Profit',
      gaugePct: liveSopr != null ? Math.max(0, Math.min(100, ((liveSopr - 0.9) / 0.2) * 100)) : 50,
      plain:
        liveSopr != null && liveSopr < 1.0
          ? isVi
            ? `SOPR < 1.00 (${liveSopr.toFixed(4)}) cho thấy đồng BTC giao dịch trên chuỗi đang chấp nhận bán dưới giá vốn — tín hiệu xả cạn kiệt lực bán điển hình ở đáy chu kỳ.`
            : `SOPR < 1.00 (${liveSopr.toFixed(4)}) shows spent coins realizing losses on-chain — classic late-capitulation exhaustion.`
          : isVi
          ? 'Đo tỷ lệ giá bán ra so với giá mua vào của toàn bộ UTXO di chuyển trong ngày trên blockchain Bitcoin.'
          : 'Ratio of realized USD value vs creation value for daily spent Bitcoin outputs.',
      tech: 'BGeometrics UTXO SOPR / STH-SOPR · Break-even pivot = 1.0000',
    },
    {
      id: 'supply_profit',
      observedAtUtc: liveSupplyProfitDate || onchainData?.ingested_at || null,
      label: isVi ? 'Nguồn Cung Đang Có Lãi (%)' : 'Percent Supply in Profit (%)',
      value: liveSupplyProfitPct != null ? `${liveSupplyProfitPct.toFixed(1)}%` : '—',
      delta: liveSupplyProfitDate
        ? liveSupplyProfitIsLkg
          ? `${isVi ? 'LKG' : 'LKG'} · ${liveSupplyProfitDate}`
          : liveSupplyProfitDate
        : undefined,
      tone:
        liveSupplyProfitPct == null
          ? 'info'
          : liveSupplyProfitPct < 55
          ? 'positive'
          : liveSupplyProfitPct <= 85
          ? 'info'
          : 'negative',
      badge:
        liveSupplyProfitPct == null
          ? isVi
            ? 'Đang đồng bộ'
            : 'Syncing'
          : liveSupplyProfitIsLkg
          ? isVi
            ? `Dữ liệu gần nhất`
            : 'Last-Known-Good'
          : liveSupplyProfitPct < 55
          ? isVi
            ? 'Chiết khấu sâu'
            : 'Deep Value'
          : liveSupplyProfitPct <= 85
          ? isVi
            ? 'Cân bằng'
            : 'Balanced'
          : isVi
          ? 'Hưng phấn cao'
          : 'High Euphoria',
      gaugePct: liveSupplyProfitPct != null ? Math.max(0, Math.min(100, liveSupplyProfitPct)) : 50,
      plain:
        liveSupplyProfitPct != null && liveSupplyProfitPct < 55
          ? isVi
            ? `Chỉ còn ${liveSupplyProfitPct.toFixed(1)}% tổng nguồn cung Bitcoin đang có lời${liveSupplyProfitDate ? ` (cập nhật ${liveSupplyProfitDate})` : ''} — vùng tích lũy giá trị lịch sử.`
            : `Only ${liveSupplyProfitPct.toFixed(1)}% of circulating supply sits in unrealized profit${liveSupplyProfitDate ? ` (as of ${liveSupplyProfitDate})` : ''} — historically a deep cycle value band.`
          : isVi
          ? `Tỷ lệ nguồn cung BTC lưu hành có giá vốn UTXO thấp hơn giá hiện tại${liveSupplyProfitDate ? ` (cập nhật ${liveSupplyProfitDate})` : ''} (chuẩn Bitbo Panels).`
          : `Share of circulating UTXOs with cost basis below current spot price${liveSupplyProfitDate ? ` (as of ${liveSupplyProfitDate})` : ''}.`,
      tech: `BGeometrics Real UTXO Supply in Profit (${liveSupplyProfitDate || 'Live UTXO'}${liveSupplyProfitIsLkg ? ' · D1 Last-Known-Good' : ''})`,
    },
    {
      id: 'aviv',
      observedAtUtc: onchainData?.cointime_utxo?.trueMarketMeanUtxoDate || onchainData?.ingested_at || null,
      label: isVi ? 'Định Giá Cung Hoạt Động (AVIV)' : 'Active Investor Valuation (AVIV)',
      value: liveAvivRatio != null ? `${liveAvivRatio.toFixed(2)}×` : '—',
      tone:
        liveAvivRatio == null
          ? 'info'
          : liveAvivRatio <= 0.95
          ? 'positive'
          : liveAvivRatio <= 1.6
          ? 'info'
          : 'negative',
      badge:
        liveAvivRatio == null
          ? isVi
            ? 'Đang đồng bộ'
            : 'Syncing'
          : liveAvivRatio <= 0.95
          ? isVi
            ? 'Chiết khấu Cointime'
            : 'Cointime Discount'
          : liveAvivRatio <= 1.6
          ? isVi
            ? 'Trung tính'
            : 'Fair Zone'
          : isVi
          ? 'Quá nóng'
          : 'Stretched',
      gaugePct: liveAvivRatio != null ? Math.max(5, Math.min(100, ((liveAvivRatio - 0.4) / 2.1) * 100)) : 50,
      plain:
        liveAvivRatio != null && liveAvivRatio <= 0.95
          ? isVi
            ? `Spot đang thấp hơn True Market Mean ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}) — nhà đầu tư hoạt động đang ở vùng chiết khấu Cointime.`
            : `Spot trades below True Market Mean ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}) — active economic supply sits at a discount.`
          : isVi
          ? `So sánh Spot với True Market Mean ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}) đã loại bỏ coin thất lạc lâu năm.`
          : `Compares Spot against active-investor cost basis ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}), stripping lost coins.`,
      tech: `AVIV = Spot / True Market Mean ($${Math.round(unified.trueMarketMeanPrice).toLocaleString('en-US')}) · Value ≤ 0.95×, Euphoria > 1.80×`,
    },
  ];

  const hotWarnings = gauges.filter((g) => g.tone === 'negative').length;

  return (
    <div className="space-y-6" data-testid="onchain-cycles-page">
      <PlainGuideBanner
        title={isVi ? 'Hiểu nhanh về Chu Kỳ 4 Năm & On-Chain' : 'Plain Guide to 4-Year Cycles & On-Chain'}
        description={
          isVi
            ? 'Dữ liệu On-Chain đọc trực tiếp từ sổ cái Blockchain Bitcoin để biết dòng tiền thật đang lời hay lỗ — tách biệt hoàn toàn khỏi tin đồn trên mạng xã hội.'
            : 'On-chain metrics read directly from the Bitcoin ledger to measure real holder profitability and network demand.'
        }
      />

      {/* Block 1: 4-Year Halving Cycle Clock */}
      <SectionCard
        title={isVi ? 'Đồng Hồ Chu Kỳ 4 Năm Bitcoin (Halving Epoch 5)' : 'Bitcoin 4-Year Halving Cycle Clock'}
        subtitle={
          isVi
            ? 'Mỗi ~4 năm nguồn cung Bitcoin mới giảm một nửa (Halving). Lịch sử thị trường thường vận động qua 4 giai đoạn chính.'
            : 'Every ~4 years new Bitcoin issuance cuts in half, anchoring recurring multi-year supply cycles.'
        }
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
              <span>{showInfo ? 'Info On ▼' : 'Info Off ▲'}</span>
            </button>
            <TrafficLightBadge tone="info" showDot={false} className="whitespace-nowrap">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Clock className="w-3 h-3 shrink-0" />
                {isVi ? `Halving: Ngày ${daysSinceHalving} / ${CYCLE_LENGTH_DAYS}` : `Halving: Day ${daysSinceHalving} / ${CYCLE_LENGTH_DAYS}`}
              </span>
            </TrafficLightBadge>
            <TrafficLightBadge tone="warning" showDot={false} className="whitespace-nowrap">
              {isVi ? `Từ Đỉnh 10/2025 ($126k): ${daysSinceAth} ngày` : `Since Oct 2025 ATH ($126k): ${daysSinceAth}d`}
            </TrafficLightBadge>
          </div>
        }
      >
        {showInfo && (
          <div
            data-testid="onchain-academic-info-panel"
            className="mb-4 rounded-xl border border-[#2563EB]/25 bg-[#2563EB]/[0.04] px-4 py-3 text-xs text-[var(--text-secondary)] leading-relaxed space-y-1.5"
          >
            <div>
              <strong className="text-[var(--text-primary)]">MVRV & Realized Price:</strong>{' '}
              {isVi
                ? 'So sánh giá thị trường hiện tại với giá vốn trung bình thực tế của toàn bộ BTC di chuyển lần cuối trên chuỗi.'
                : 'Compares current market price against aggregate on-chain cost basis across all UTXOs.'}
            </div>
            <div>
              <strong className="text-[var(--text-primary)]">Cointime Economics (True Market Mean & AVIV):</strong>{' '}
              {isVi
                ? 'Loại bỏ coin ngủ đông dài hạn/thất lạc để đo chuẩn xác giá vốn của nhóm cung đang lưu thông hoạt động.'
                : 'Weights UTXO supply by coinblocks destroyed to strip lost coins and capture active economic cost basis.'}
            </div>
            <div>
              <strong className="text-[var(--text-primary)]">US Spot ETF Cost Basis:</strong>{' '}
              {isVi
                ? 'Giá vốn bình quân theo dòng tiền vào 11 quỹ ETF Bitcoin Spot Mỹ từ 01/2024 — mốc tâm lý quan trọng của Phố Wall.'
                : 'Flow-weighted entry price across the 11 US Spot Bitcoin ETFs since launch — institutional breakeven benchmark.'}
            </div>
          </div>
        )}
        <div className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <div className="text-base font-extrabold text-[var(--text-primary)]">
                {stageInfo.stageLabel}
              </div>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5 max-w-3xl">
                {stageInfo.summary}
              </p>
            </div>
            <div className="text-2xl font-extrabold font-mono text-[#2563EB] tabular-nums">
              {cycleProgressPct}%
            </div>
          </div>

          <div className="h-2.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#2563EB] transition-all duration-500"
              style={{ width: `${cycleProgressPct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            {[
              { idx: 0, n: '1', t: isVi ? 'Hậu Halving & Tích lũy sơ khởi' : 'Post-Halving Warmup', r: '0–25%' },
              { idx: 1, n: '2', t: isVi ? 'Tăng trưởng mạnh & Vùng Đỉnh' : 'Main Expansion & Peak', r: '25–55%' },
              { idx: 2, n: '3', t: isVi ? 'Điều chỉnh & Tái tích lũy' : 'Cooldown & Re-Accumulation', r: '55–80%' },
              { idx: 3, n: '4', t: isVi ? 'Tiền Halving' : 'Pre-Next-Halving Base', r: '80–100%' },
            ].map((st) => {
              const isActive = st.idx === stageInfo.stageIndex;
              return (
                <div
                  key={st.n}
                  aria-current={isActive ? 'step' : undefined}
                  className={`rounded-lg border px-3 py-2 transition-colors ${
                    isActive
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] shadow-xs'
                      : 'border-[var(--border-card)] bg-[var(--bg-elevated)] opacity-80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-bold text-[var(--text-primary)]">
                    <span>{st.n}. {st.t}</span>
                    {isActive && (
                      <span className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[9px] font-bold uppercase text-white">
                        {isVi ? 'Hiện tại' : 'Now'}
                      </span>
                    )}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--text-muted)] mt-0.5">{st.r}</div>
                </div>
              );
            })}
          </div>
        </div>
      </SectionCard>

      {/* Block 2: 8 Bitbo-style Traffic-Light & Gauge On-Chain Indicators (4x2 Grid) */}
      <SectionCard
        title={isVi ? '8 Đèn Giao Thông & Đồng Hồ On-Chain (Chuẩn Bitbo)' : '8 On-Chain Temperature Gauges (Bitbo Style)'}
        subtitle={
          isVi
            ? 'Chỉ khi nhiều đèn đồng thời chuyển Đỏ, thị trường mới thực sự vào vùng bong bóng rủi ro cao.'
            : 'Cycle euphoria peaks occur when multiple on-chain temperature gauges flash Red simultaneously.'
        }
        action={
          <TrafficLightBadge tone={hotWarnings >= 3 ? 'negative' : hotWarnings >= 1 ? 'warning' : 'positive'}>
            {hotWarnings}/8 {isVi ? 'đèn cảnh báo nóng' : 'overheat alerts'}
          </TrafficLightBadge>
        }
      >
        <div data-testid="onchain-heat-gauges" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {gauges.map((g) => (
            <MetricKpiCard
              key={g.id}
              label={g.label}
              value={g.value}
              delta={g.delta}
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

      {/* Block 2.15 (V3 Sprint 3.2): Bottom Exhaustion (STH-SOPR + Sell-Side Risk) & Mempool Difficulty */}
      {(() => {
        const be = (onchainData as any)?.bottom_exhaustion;
        const sthSoprValue =
          be?.sth_sopr?.value != null
            ? Number(be.sth_sopr.value)
            : onchainData?.cointime_utxo?.sthSopr != null
            ? Number(onchainData.cointime_utxo.sthSopr)
            : null;
        const sthSoprStatus =
          be?.sth_sopr?.status_vi ||
          (sthSoprValue != null
            ? sthSoprValue < 1
              ? 'Đang cắt lỗ / Rũ bỏ tay yếu (< 1.0)'
              : 'Có lãi ngắn hạn (≥ 1.0)'
            : isVi
            ? 'Đang chờ đồng bộ BGeometrics'
            : 'Awaiting BGeometrics');
        const daysToRetarget = mempool?.estimatedRetargetDate
          ? Math.max(0, Math.round((mempool.estimatedRetargetDate - Date.now()) / 86400_000))
          : null;
        const hashrateDisplay =
          typeof mempool?.hashrateEh === 'number' && mempool.hashrateEh > 0
            ? `${mempool.hashrateEh.toFixed(0)} EH/s`
            : null;
        return (
          <SectionCard
            title={
              isVi
                ? 'Xác Nhận Cạn Lực Bán Đáy & Áp Lực Thợ Đào (V3)'
                : 'Bottom-Exhaustion Signals & Miner Difficulty (V3)'
            }
            subtitle={
              isVi
                ? 'STH-SOPR, Sell-Side Risk Ratio (BGeometrics công khai) và dự báo điều chỉnh độ khó + Hashrate từ Mempool.space.'
                : 'STH-SOPR, Sell-Side Risk Ratio, and live Mempool.space difficulty retarget & Hashrate.'
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <span className="block text-[11px] text-[var(--text-muted)]">STH-SOPR</span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
                    sthSoprValue != null
                      ? sthSoprValue < 1
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {sthSoprValue != null ? sthSoprValue.toFixed(4) : '—'}
                </span>
                <span className="block text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {sthSoprStatus}
                </span>
              </div>

              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <span className="block text-[11px] text-[var(--text-muted)]">Sell-Side Risk Ratio</span>
                <span className="font-mono text-lg font-bold tabular-nums text-[var(--text-primary)]">
                  {be?.sell_side_risk_ratio?.value != null
                    ? be.sell_side_risk_ratio.value.toFixed(5)
                    : '—'}
                </span>
                <span className="block text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {be?.sell_side_risk_ratio?.status_vi || (isVi ? 'Đang chờ đồng bộ BGeometrics' : 'Awaiting BGeometrics')}
                </span>
              </div>

              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <span className="block text-[11px] text-[var(--text-muted)]">
                  {isVi ? 'Điều chỉnh độ khó & Hashrate (Mempool)' : 'Difficulty & Hashrate (Mempool)'}
                </span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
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
                <span className="block text-[11px] text-[var(--text-secondary)] mt-0.5 font-mono tabular-nums">
                  {daysToRetarget != null ? `Còn ~${daysToRetarget} ngày` : '—'}
                  {hashrateDisplay ? ` · Hashrate ${hashrateDisplay}` : ''}
                </span>
              </div>
            </div>
          </SectionCard>
        );
      })()}

      {/* Block 2.2: Interactive 365D On-Chain Historical Chart Studio (v5.2) */}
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
              ? `Phân tích chỉ số ${chartCtx.metricName} hiện tại ở mức ${chartCtx.metricValue} (khung ${chartCtx.timeframe}${chartCtx.statusLabel ? `, trạng thái ${chartCtx.statusLabel}` : ''}) trên biểu đồ On-Chain /onchain và so sánh với MVRV (${unified.mvrv.toFixed(2)}×), Realized Price ($${Math.round(unified.realizedPrice).toLocaleString('en-US')}).`
              : `Analyze active chart ${chartCtx.metricName} at ${chartCtx.metricValue} (${chartCtx.timeframe}${chartCtx.statusLabel ? `, ${chartCtx.statusLabel}` : ''}) alongside MVRV (${unified.mvrv.toFixed(2)}x) and Realized Price ($${Math.round(unified.realizedPrice).toLocaleString('en-US')}).`,
            isVi
              ? [
                  `${chartCtx.metricName} = ${chartCtx.metricValue} trên khung ${chartCtx.timeframe} đang ở vùng đáy hay trung tính?`,
                  'Ý nghĩa khi Spot cắt xuống dưới Realized Price & STH Cost Basis?',
                  'So sánh pha hiện tại với giai đoạn sau Halving 2020 và 2022',
                ]
              : [
                  `Is ${chartCtx.metricName} (${chartCtx.metricValue} on ${chartCtx.timeframe}) signaling accumulation or neutral?`,
                  'What happens historically when Spot trades below Realized Price?',
                  'Compare current drawdown to post-Halving 2020 & 2022 floors',
                ],
            chartCtx
          )
        }
      />

      {/* Block 2.4: US Institutional Flows (168H Coinbase Premium) & Stablecoin Dry Powder (180D SSR) (v5.2) */}
      <InstitutionalOnchainFlowsPanel
        isVi={isVi}
        flows={flowsData}
        loading={loadingFlows}
        onRefresh={() => void loadFlows(true)}
      />

      {/* Block 2.45: US Spot Bitcoin ETF Cost Basis Anchor (v6.1 Task D1) */}
      <SectionCard
        title={
          <span data-testid="us-spot-etf-cost-basis-card">
            {isVi
              ? 'Giá Vốn Trung Bình US Spot ETF Mỹ (Wall Street Entry Cost Basis)'
              : 'US Spot Bitcoin ETF Aggregate Cost Basis'}
          </span>
        }
        subtitle={
          isVi
            ? 'Theo dõi mức giá hòa vốn bình quân của dòng tiền ETF Spot Mỹ (IBIT, FBTC, ARKB, BITB...) so với Spot hiện tại.'
            : 'Tracks cumulative flow-weighted US Spot ETF entry price vs live BTC spot.'
        }
        action={
          <TrafficLightBadge tone={etfCostBasis.isEtfUnderwater ? 'warning' : 'positive'}>
            {isVi ? etfCostBasis.statusLabelVi : etfCostBasis.statusLabelEn}
          </TrafficLightBadge>
        }
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-center">
          <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Giá Vốn ETF Spot Mỹ (VWAP)' : 'US Spot ETF Avg Cost Basis'}
            </div>
            <div className="text-2xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
              ${etfCostBasis.avgCostBasisUsd.toLocaleString('en-US')}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
            <div className="text-[11px] font-semibold text-[var(--text-muted)]">
              {isVi ? 'Chênh Lệch Spot vs Giá Vốn ETF' : 'Spot vs ETF Cost Basis'}
            </div>
            <div
              className={`text-2xl font-extrabold font-mono tabular-nums mt-1 ${
                etfCostBasis.isEtfUnderwater
                  ? 'text-[#DC5757] dark:text-rose-400'
                  : 'text-[#16865C] dark:text-emerald-400'
              }`}
            >
              {etfCostBasis.spotVsEtfCostPct >= 0 ? '+' : ''}
              {etfCostBasis.spotVsEtfCostPct.toFixed(1)}%
            </div>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            {isVi ? etfCostBasis.noteVi : etfCostBasis.noteEn}
          </p>
        </div>
      </SectionCard>

      {/* Block 2.5: Free Real UTXO Cointime Economics (BGeometrics T-7 Anchor + T-1 Live Liveliness & CoinMetrics) */}
      {onchainData?.cointime_utxo && onchainData.cointime_utxo.trueMarketMeanUtxoUsd != null && (() => {
        const ct = onchainData.cointime_utxo!;
        const spot = unified.livePrice;
        const tmmAnchor = ct.trueMarketMeanUtxoUsd!;
        const tmmNowcast = ct.trueMarketMeanNowcastUsd ?? tmmAnchor;
        const tmmDiffPct = spot > 0 && tmmNowcast > 0 ? ((spot - tmmNowcast) / tmmNowcast) * 100 : null;
        const sthDiffPct =
          spot > 0 && ct.sthRealizedPriceUtxoUsd
            ? ((spot - ct.sthRealizedPriceUtxoUsd) / ct.sthRealizedPriceUtxoUsd) * 100
            : null;
        const lthDiffPct =
          spot > 0 && ct.lthRealizedPriceUtxoUsd
            ? ((spot - ct.lthRealizedPriceUtxoUsd) / ct.lthRealizedPriceUtxoUsd) * 100
            : null;

        return (
          <SectionCard
            title={
              isVi
                ? 'Cointime Economics & Giá Vốn Nhóm Ví UTXO Thật (Thay Thế Glassnode — $0/Tháng)'
                : 'Real UTXO Cointime Economics & Holder Cost Basis (Free Glassnode Alternative)'
            }
            subtitle={
              isVi
                ? 'Dữ liệu UTXO thực đo từ sổ cái Bitcoin qua BGeometrics Open CDN (0 USD/tháng, cache D1 6 giờ): True Market Mean T-1 Live, LTH T-2 Live, STH Realized Price, STH-SOPR & Supply in Profit.'
                : 'True Bitcoin UTXO cohorts via BGeometrics Open CDN ($0/mo, 6h D1 cache): T-1 Live True Market Mean, T-2 Live LTH Cost Basis, STH Cost Basis, STH-SOPR & Supply in Profit.'
            }
            action={
              <TrafficLightBadge tone="positive" showDot={false}>
                <Layers className="w-3 h-3" />{' '}
                {isVi ? 'UTXO Thật · BGeometrics + CoinMetrics' : 'Real UTXO · BGeometrics + CoinMetrics'}
              </TrafficLightBadge>
            }
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* True Market Mean & AVIV */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                    {isVi ? 'True Market Mean (Cointime UTXO)' : 'True Market Mean (Cointime UTXO)'}
                  </span>
                  <TrafficLightBadge tone="info" showDot={false}>
                    {ct.avivRatio != null ? `AVIV ${ct.avivRatio.toFixed(2)}×` : 'T-7 UTXO'}
                  </TrafficLightBadge>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                    ${tmmNowcast.toLocaleString('en-US')}
                  </span>
                  {tmmDiffPct != null && (
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        tmmDiffPct < 0 ? 'text-[#16865C]' : 'text-[#D97706]'
                      }`}
                    >
                      {tmmDiffPct >= 0 ? '+' : ''}
                      {tmmDiffPct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  {isVi
                    ? `Giá vốn trung bình thật theo Cointime Economics của nhà đầu tư hoạt động (loại bỏ coin ngủ đông). Cập nhật T-1 Live trực tiếp từ sổ cái UTXO.`
                    : `True Cointime Economics active-investor cost basis excluding dormant coins. Updated T-1 Live directly from Bitcoin UTXO records.`}
                </p>
                <div className="pt-2 border-t border-[var(--border-card)] flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                  <span>BGeometrics T-1 LIVE</span>
                  <span>{ct.trueMarketMeanUtxoDate || 'T-1'}</span>
                </div>
              </div>

              {/* STH Realized Price (UTXO) */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                    {isVi ? 'Giá Vốn Nhóm Ngắn Hạn (STH UTXO)' : 'Short-Term Holder Cost Basis (STH)'}
                  </span>
                  <TrafficLightBadge
                    tone={sthDiffPct != null && sthDiffPct < 0 ? 'warning' : 'positive'}
                    showDot={false}
                  >
                    {ct.sthSopr != null ? `SOPR ${ct.sthSopr.toFixed(3)}` : 'T-7 UTXO'}
                  </TrafficLightBadge>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                    {ct.sthRealizedPriceUtxoUsd
                      ? `$${ct.sthRealizedPriceUtxoUsd.toLocaleString('en-US')}`
                      : '—'}
                  </span>
                  {sthDiffPct != null && (
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        sthDiffPct < 0 ? 'text-[#DC5757]' : 'text-[#16865C]'
                      }`}
                    >
                      {sthDiffPct >= 0 ? '+' : ''}
                      {sthDiffPct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  {isVi
                    ? sthDiffPct != null && sthDiffPct < 0
                      ? `Nhóm nắm giữ < 155 ngày đang lỗ trung bình ${Math.abs(sthDiffPct).toFixed(1)}%${ct.sthSopr != null ? ` (STH-SOPR = ${ct.sthSopr.toFixed(4)})` : ''} — áp lực cắt lỗ ngắn hạn nhưng là vùng chiết khấu cho Spot dài hạn.`
                      : 'Nhóm nắm giữ ngắn hạn (< 155 ngày) đang có lãi — mốc STH đóng vai trò hỗ trợ động.'
                    : sthDiffPct != null && sthDiffPct < 0
                    ? `Short-term holders (<155d) sit ${Math.abs(sthDiffPct).toFixed(1)}% underwater${ct.sthSopr != null ? ` (STH-SOPR ${ct.sthSopr.toFixed(4)})` : ''} — near-term overhead, long-term value zone.`
                    : 'Short-term holders (<155d) are in profit — STH cost basis acts as dynamic bull support.'}
                </p>
                <div className="pt-2 border-t border-[var(--border-card)] flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                  <span>BGeometrics Free UTXO</span>
                  <span>{ct.sthRealizedPriceDate || 'T-7'}</span>
                </div>
              </div>

              {/* LTH Realized Price (UTXO) */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                    {isVi ? 'Giá Vốn Nhóm Dài Hạn (LTH UTXO)' : 'Long-Term Holder Cost Basis (LTH)'}
                  </span>
                  <TrafficLightBadge tone="positive" showDot={false}>
                    T-2 LIVE
                  </TrafficLightBadge>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                    {ct.lthRealizedPriceUtxoUsd
                      ? `$${ct.lthRealizedPriceUtxoUsd.toLocaleString('en-US')}`
                      : '—'}
                  </span>
                  {lthDiffPct != null && (
                    <span
                      className={`text-xs font-mono font-bold tabular-nums ${
                        lthDiffPct >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
                      }`}
                    >
                      {lthDiffPct >= 0 ? '+' : ''}
                      {lthDiffPct.toFixed(1)}%
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  {isVi
                    ? 'Giá vốn on-chain của nhóm nắm giữ ≥ 155 ngày — vùng sàn phòng thủ cấu trúc sâu của chu kỳ Bitcoin.'
                    : 'Aggregate on-chain cost basis of holders ≥ 155 days — deep structural cycle floor.'}
                </p>
                <div className="pt-2 border-t border-[var(--border-card)] flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                  <span>BGeometrics T-2 LIVE</span>
                  <span>{ct.lthRealizedPriceDate || 'T-2'}</span>
                </div>
              </div>

              {/* Supply in Profit % & Realized Price UTXO */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-4 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                    {isVi ? 'Tỷ Lệ Nguồn Cung Đang Có Lãi (UTXO)' : 'Percent Supply in Profit (UTXO)'}
                  </span>
                  <TrafficLightBadge
                    tone={
                      ct.supplyInProfitPct != null && ct.supplyInProfitPct < 60
                        ? 'positive'
                        : ct.supplyInProfitPct != null && ct.supplyInProfitPct > 90
                        ? 'warning'
                        : 'info'
                    }
                    showDot={false}
                  >
                    {ct.realizedPriceUtxoUsd
                      ? `RP $${Math.round(ct.realizedPriceUtxoUsd / 1000)}k`
                      : 'UTXO'}
                  </TrafficLightBadge>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                    {ct.supplyInProfitPct != null ? `${ct.supplyInProfitPct.toFixed(1)}%` : '—'}
                  </span>
                  {ct.realizedPriceUtxoUsd != null && (
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">
                      RP ${ct.realizedPriceUtxoUsd.toLocaleString('en-US')}
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                  {isVi
                    ? 'Phần trăm tổng nguồn cung BTC đang có giá vốn UTXO thấp hơn giá thị trường. Dưới 60% lịch sử thường tương ứng vùng nén tích lũy sâu.'
                    : 'Percentage of circulating BTC UTXOs currently in unrealized profit. Readings under 60% historically mark deep cycle reset zones.'}
                </p>
                <div className="pt-2 border-t border-[var(--border-card)] flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
                  <span>BGeometrics Free UTXO</span>
                  <span>{ct.supplyInProfitDate || ct.realizedPriceDate || 'T-7'}</span>
                </div>
              </div>
            </div>

            <div className="mt-3 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">
                {isVi ? 'Minh bạch nguồn dữ liệu ($0/tháng): ' : 'Free Data Provenance ($0/mo): '}
              </strong>
              {isVi ? ct.methodologyVi : ct.methodologyEn}
            </div>
          </SectionCard>
        );
      })()}

      {/* Block 2.8: Checkonchain-Style 8-Indicator On-Chain Bottom & Top Signal Matrix (v5.2) */}
      <OnchainSignalMatrix
        isVi={isVi}
        onchainData={onchainData}
        flows={flowsData}
        livePrice={unified.livePrice}
        liveNuplPct={nuplPct}
        trueMarketMean={unified.trueMarketMeanPrice}
        sthCostBasis={unified.sthCostBasis}
        onAskAi={() =>
          openAiWithContext(
            isVi ? 'Lưới 8 Tín Hiệu On-Chain 30D' : '8-Indicator On-Chain 30D Matrix',
            isVi
              ? 'Phân tích tổng hợp 8 tín hiệu On-Chain & Sparkline 30D hiện tại đang nghiêng về tích lũy hay rủi ro ngắn hạn?'
              : 'Synthesize the 8 On-Chain indicators & 30D sparklines into an actionable accumulation summary.',
            isVi
              ? [
                  'Tín hiệu nào trong 8 chỉ báo đang bật Vùng Giá Trị rõ nhất?',
                  'Coinbase Premium âm hay dương đang tác động thế nào tới giá?',
                  'Khi nào đủ đồng thuận on-chain để nâng hệ số DCA?',
                ]
              : [
                  'Which of the 8 on-chain metrics are deepest in Value Zone?',
                  'How does Coinbase Premium affect near-term spot support?',
                  'What consensus confirms an upgrade in DCA multiplier?',
                ],
            {
              route: '/onchain',
              chartTitle: isVi ? 'Lưới 8 Tín Hiệu On-Chain' : '8-Indicator On-Chain Matrix',
              metricName: 'NUPL / MVRV / STH Cost Basis',
              metricValue: `NUPL ${nuplPct >= 0 ? '+' : ''}${nuplPct.toFixed(1)}% · Spot $${Math.round(unified.livePrice).toLocaleString('en-US')}`,
              timeframe: '30D',
            }
          )
        }
      />

      {/* Block 2.6: URPD Lite Cost-Basis Supply Distribution (65 bins x $2,000) */}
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
                  'Vì sao vùng tường hỗ trợ dưới Spot lại quan trọng cho nhịp DCA?',
                  'Làm thế nào phân biệt kháng cự kẹt hàng thật và nhiễu ngắn hạn?',
                  'Tỷ lệ cung đang có lãi hiện tại nói gì về giai đoạn chu kỳ?',
                ]
              : [
                  'Why does the dense support wall below Spot matter for Limit tranches?',
                  'How should we weigh overhead resistance supply vs ETF inflows?',
                  'What does current modeled supply in profit indicate for cycle stage?',
                ],
            {
              route: '/onchain',
              chartTitle: isVi ? 'Phân Bố Cung Theo Giá Vốn (URPD Lite)' : 'URPD Lite Supply Distribution',
              metricName: isVi ? 'Tỷ Lệ Cung Có Lãi UTXO' : 'UTXO Supply in Profit',
              metricValue: `${liveSupplyProfitPct != null ? `${liveSupplyProfitPct.toFixed(1)}%` : '--'}`,
              timeframe: 'Spot Bins',
            }
          )
        }
      />

      {/* Block 3: Hybrid On-Chain Provider Data (8/8 Free Public Institutional Feeds) */}
      <SectionCard
        title={isVi ? 'Dữ Liệu On-Chain Chuẩn Tổ Chức (8/8 Nguồn Công Khai Miễn Phí)' : 'Institutional Hybrid On-Chain Telemetry (8/8 Free Public Feeds)'}
        subtitle={
          isVi
            ? 'Tất cả 8/8 chỉ số On-Chain đều lấy dữ liệu thật 100% miễn phí từ CoinMetrics (Free) và BGeometrics (Free).'
            : 'All 8/8 institutional on-chain metrics stream live from free public CoinMetrics & BGeometrics APIs with zero paid keys required.'
        }
        action={
          <div className="flex flex-wrap items-center gap-2">
            {!isPro && (
              <button
                type="button"
                data-testid="onchain-raw-sources-toggle"
                onClick={() => setShowRawSources((v) => !v)}
                className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[11px] font-bold text-[#2563EB] dark:text-blue-300 hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                {showRawSources
                  ? isVi
                    ? 'Thu gọn 8 nguồn dữ liệu thô'
                    : 'Hide 8 raw sources'
                  : isVi
                  ? 'Xem chi tiết 8 nguồn dữ liệu thô'
                  : 'View 8 raw data sources'}
              </button>
            )}
            <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setDataMode('live')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  dataMode === 'live'
                    ? 'bg-[#16865C] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isVi ? 'Dữ liệu thật (Live)' : 'Live Mode'}
              </button>
              <button
                type="button"
                onClick={() => setDataMode('simulated')}
                className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                  dataMode === 'simulated'
                    ? 'bg-[#D97706] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isVi ? 'Mô phỏng đầy đủ' : 'Simulated Demo'}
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
        }
      >
        {(isPro || showRawSources) && (!onchainData ? (
          <div className="py-8 text-center text-xs text-[var(--text-muted)]">
            {isVi ? 'Đang tải dữ liệu On-Chain từ Edge Worker...' : 'Loading On-Chain telemetry from Edge Worker...'}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {onchainData.metrics.map((m) => {
              const isUnavailable = m.freshness_status === 'unavailable' || m.value === null;
              const badgeTone: SignalTone =
                m.freshness_status === 'live' || m.freshness_status === 'delayed'
                  ? 'positive'
                  : m.freshness_status === 'simulated'
                  ? 'warning'
                  : 'neutral';
              const badgeText =
                m.freshness_status === 'live'
                  ? 'LIVE'
                  : m.freshness_status === 'delayed'
                  ? 'T-1 LIVE'
                  : m.freshness_status === 'simulated'
                  ? 'SIMULATED'
                  : isVi
                  ? 'Cần API trả phí'
                  : 'API Required';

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
                ? `${m.value! >= 0 ? '+' : ''}${(m.value! * 100).toFixed(2)}% (${m.value!.toFixed(4)} EOD)`
                : m.key === 'sopr'
                ? m.value!.toFixed(4)
                : `${m.value!.toFixed(2)} ${m.unit}`.trim();

              return (
                <div
                  key={m.key}
                  className={`rounded-xl border p-4 space-y-2 ${
                    isUnavailable
                      ? 'border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60'
                      : 'border-[var(--border-card)] bg-[var(--bg-surface)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-bold text-[var(--text-primary)] leading-snug">
                      {isVi ? m.label_vi : m.label_en}
                    </span>
                    <TrafficLightBadge tone={badgeTone} showDot={false} className="whitespace-nowrap shrink-0">
                      {badgeText}
                    </TrafficLightBadge>
                  </div>
                  <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                    {formattedVal}
                  </div>
                  <p className="text-[11.5px] text-[var(--text-secondary)] leading-relaxed">
                    {isVi ? m.interpretation_vi : m.interpretation_en}
                  </p>
                  <div className="pt-2 border-t border-[var(--border-card)] flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1 truncate min-w-0">
                      <Database className="w-3 h-3 shrink-0" />
                      <span className="truncate">{formatCompactOnchainSource(m.source)}</span>
                    </span>
                    {m.observed_at && (
                      <span className="whitespace-nowrap shrink-0">{m.observed_at.slice(0, 10)}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

        {/* 30-Day Exchange Netflow & Self-Custody Trend Strip */}
        {onchainData?.history && onchainData.history.some((h) => h.exchange_netflow_btc != null) && (() => {
          const recent30 = onchainData.history
            .filter((h) => h.exchange_netflow_btc != null)
            .slice(-30);
          if (recent30.length < 5) return null;
          const maxAbs = Math.max(
            500,
            ...recent30.map((h) => Math.abs(h.exchange_netflow_btc ?? 0))
          );
          const cum30dBtc = Math.round(
            recent30.reduce((s, h) => s + (h.exchange_netflow_btc ?? 0), 0)
          );
          const outflowDays = recent30.filter((h) => (h.exchange_netflow_btc ?? 0) < 0).length;

          return (
            <div className={`${isPro || showRawSources ? 'mt-5 pt-4 border-t border-[var(--border-card)]' : ''} space-y-3`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-[var(--text-primary)]">
                    {isVi
                      ? 'Chuỗi 30 Ngày Dòng Tiền Nạp / Rút Sàn (CoinMetrics Exchange Netflow)'
                      : '30-Day Exchange Netflow History (CoinMetrics FlowInExNtv - FlowOutExNtv)'}
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {isVi
                      ? `Trong ${recent30.length} ngày qua có ${outflowDays} ngày rút ròng về ví lạnh · Tổng lũy kế 30 ngày: ${cum30dBtc >= 0 ? '+' : ''}${cum30dBtc.toLocaleString('en-US')} BTC`
                      : `${outflowDays}/${recent30.length} net outflow days · 30D cumulative netflow: ${cum30dBtc >= 0 ? '+' : ''}${cum30dBtc.toLocaleString('en-US')} BTC`}
                  </p>
                </div>
                <TrafficLightBadge tone={cum30dBtc <= 0 ? 'positive' : 'warning'} showDot={false}>
                  {cum30dBtc <= 0
                    ? isVi
                      ? `Rút ròng 30D: ${cum30dBtc.toLocaleString('en-US')} BTC`
                      : `30D Outflow: ${cum30dBtc.toLocaleString('en-US')} BTC`
                    : isVi
                    ? `Nạp ròng 30D: +${cum30dBtc.toLocaleString('en-US')} BTC`
                    : `30D Inflow: +${cum30dBtc.toLocaleString('en-US')} BTC`}
                </TrafficLightBadge>
              </div>

              <div
                data-testid="onchain-netflow-30d-bars"
                className="flex items-end gap-1 h-16 px-2 py-1.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-card)]"
              >
                {recent30.map((pt) => {
                  const val = pt.exchange_netflow_btc ?? 0;
                  // Square-root scale prevents a single outlier exchange cold-wallet sweep from flattening 29 normal days
                  const pct = Math.max(
                    16,
                    Math.min(100, Math.round((Math.sqrt(Math.abs(val)) / Math.sqrt(maxAbs)) * 100))
                  );
                  const isOutflow = val < 0;
                  return (
                    <div
                      key={pt.date}
                      title={`${pt.date}: ${val >= 0 ? '+' : ''}${Math.round(val).toLocaleString('en-US')} BTC/day`}
                      className="flex-1 min-w-0 flex flex-col items-center justify-end h-full"
                    >
                      <div
                        className={`w-full rounded-sm ${
                          isOutflow ? 'bg-[#16865C]' : 'bg-[#DC5757]'
                        }`}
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
                    {isVi ? 'Xanh: Rút khỏi sàn về ví lạnh (< 0)' : 'Green: Exchange Outflow (< 0)'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-[#DC5757]" />
                    {isVi ? 'Đỏ: Nạp lên sàn (> 0)' : 'Red: Exchange Inflow (> 0)'}
                  </span>
                </span>
                <span>{recent30[recent30.length - 1]?.date}</span>
              </div>
            </div>
          );
        })()}
      </SectionCard>
    </div>
  );
};

import { CanonicalLevels } from '../../shared/ui/CanonicalLevels';
import { isStale } from '../../domain/quant/canonicalSnapshot';
import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Database, Info, Layers, RefreshCw } from 'lucide-react';
import { useObservationClock } from '../../shared/ui/SourceSummary';
import { DEFAULT_MAX_AGE_MS as ttl } from '../../domain/quant/dataContractGuards';
import { DAY } from '../../domain/quant/onchainDaily';
import { alignFlows, dated, mergeCohorts, positive, priceIndicators, readCoinHistory, trailingDays, type CoinSeries } from './cycleReadings';
import { useSthReference } from '../overview/useSthReference';
import { EXPLORE21_CHART } from '../overview/sthReference';
import { soprStatus, sthStatus, dailyMetric, utcAge } from './observation';
import { spotStatus } from '../../lib/spotStatus';
import { useTerminalStore } from '../../store/useTerminalStore';
import { computeUsSpotEtfCostBasis } from '../../domain/quant/etfAndTreasuryMetrics';
import { computeUrpdLiteDistribution } from '../../domain/quant/urpdLiteEngine';
import {
  fetchHybridOnchain,
  fetchInstitutionalOnchainFlows,
  fetchLiveCointimeUtxo, type CointimeUtxoPayload,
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

type Mining = { fetchedAtUtc: string; hashrateEh: number; difficultyChange: number; is_fallback?: boolean; hashrateSource?: string; hasDifficultyLive?: boolean; estimatedRetargetDate?: number };
const usd = (n: number | null | undefined) => positive(n) ? '$' + n.toLocaleString('en-US',{ maximumFractionDigits: 2 }) : '—';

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
  const macro = useTerminalStore(s => s.macro);
  const openAiWithContext = useTerminalStore(s => s.openAiWithContext);
  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';
  const at = useObservationClock();
  const canonical = useCanonicalSnapshot();
  const today = new Date(at).toISOString().slice(0,10);
  const [dataMode, setDataMode] = useState<'live' | 'simulated'>('live');
  const [showInfo, setShowInfo] = useState(false);
  const [activeTab, setActiveTab] = useState<OnchainTab>('cohorts');
  const [hybrid, setHybrid] = useState<HybridOnchainResponse | null>(null);
  const [rawFlows, setFlowsData] = useState<InstitutionalOnchainFlowsResponse | null>(null);
  const [cohorts, setCohorts] = useState<CointimeUtxoPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingFlows, setLoadingFlows] = useState(false);
  const [reload, refresh] = useState(0);
  const [historyFallback, setHistory] = useState<CoinSeries | null>(null);
  const [fngObservation, setFng] = useState<{date:string; value:number} | null>(null);
  const [network, setMining] = useState<Mining | null>(null);
  const mining = dataMode === 'live' ? network : null;

  const loadFlows = async (force = false) => {
    setLoadingFlows(true);
    const res = await fetchInstitutionalOnchainFlows(force);
    setFlowsData(res);
    if (res) useTerminalStore.getState().setOnchainFlows(res);
    setLoadingFlows(false);
  };

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setHybrid(null);
    setHistory(null);
    setCohorts(null);
    void fetchHybridOnchain(dataMode, reload > 0).then(async res => {
      if (signal.aborted) return;
      if (res?.mode === dataMode && Array.isArray(res.history) && Array.isArray(res.metrics)) {
        setHybrid(res);
        if (res.history_version !== 2 && dataMode === 'live' && !res.local_cache) {
          const start = new Date(Date.now() - 366 * DAY).toISOString().slice(0,10);
          const history = await readCoinHistory(start,signal).catch(() => null);
          if (!signal.aborted) setHistory(history);
        }
      }
    }).catch(() => {}).finally(() => { if (!signal.aborted) setLoading(false); });
    if (dataMode === 'live') {
      void fetchLiveCointimeUtxo().then(c => { if (!signal.aborted) setCohorts(c); }).catch(() => {});
    }
    return () => controller.abort();
  }, [dataMode, reload, today]);

  useEffect(() => {
    const controller = new AbortController();
    const options = { credentials: 'omit' as const, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) };
    void loadFlows();
    const get = async (url: string) => {
      const r = await fetch(url, options);
      return r.ok ? r.json() : null;
    };
    setFng(null);
    setMining(null);
    void get('https://api.alternative.me/fng/?limit=1').then(data => {
      const point = data?.data?.[0];
      const ms = Number(point?.timestamp)*1000;
      const value = Number(point?.value);
      if (!controller.signal.aborted && /^\d{1,3}$/.test(String(point?.value)) && value <= 100 &&
          ms > 0 && ms <= Date.now()) setFng({ date: new Date(ms).toISOString().slice(0,10), value });
    }).catch(() => {});
    void get('/api/v1/network/mempool').then(m => {
      if (!controller.signal.aborted && m && dated(m.fetchedAtUtc, Date.now())) setMining(m);
    }).catch(() => {});
    return () => controller.abort();
  }, [today]);

  const verifiedHistory = hybrid?.history_version === 2;
  const onchainData = useMemo(() => {
    if (!hybrid || hybrid.mode !== dataMode) return null;
    return mergeCohorts(hybrid, cohorts, at);
  }, [hybrid, cohorts, at, dataMode]);
  const historical = useMemo(() => {
    if (!onchainData || dataMode !== 'live') return [];
    if (!verifiedHistory && historyFallback?.history.length) return historyFallback.history.slice(-365);
    return onchainData.history.filter(p => (utcAge(p.date, at) ?? -1) >= DAY)
      .map(p => verifiedHistory ? p : { ...p, mvrv_zscore: null, puell_multiple: null, sopr_proxy: null });
  }, [onchainData, dataMode, historyFallback, verifiedHistory, at]);
  const flowsData = useMemo(() => dataMode === 'live' ? alignFlows(rawFlows, historical, at) : null,
    [rawFlows, historical, at, dataMode]);
  const rawCt = dataMode === 'live' ? onchainData?.cointime_utxo : null;
  // Only observed, date-matched UTXO levels enter the daily comparison.
  const anchors = dataMode === 'live' ? canonical : null;
  const ct = anchors && rawCt ? {...rawCt,
    realizedPriceUtxoUsd:anchors.levels.realized?.value ?? null, realizedPriceDate:anchors.levels.realized?.asOf ?? null,
    rpIsLkg:anchors.levels.realized?.cached,
    trueMarketMeanUtxoUsd:anchors.levels.tmm?.estimated ? null : anchors.levels.tmm?.value ?? null,
    trueMarketMeanUtxoDate:anchors.levels.tmm?.asOf ?? null,
    sthRealizedPriceUtxoUsd:anchors.sth?.value ?? null, sthRealizedPriceDate:anchors.sth?.asOf ?? null,
    sthStale:!anchors.sth || isStale(anchors.sth,'sth',at), sthIsLkg:anchors.sth?.cached,
  } : rawCt;
  const be = dataMode === 'live' ? onchainData?.bottom_exhaustion : null;
  const matrixData = onchainData && { ...onchainData, history: historical, cointime_utxo:ct };
  const risk = be?.sell_side_risk_ratio;
  const spot = spotStatus(ticker, at, isVi);
  const freshSpot = dataMode === 'live' && !onchainData?.local_cache && spot.unit === 'USD' &&
    spot.received?.stale === false && ticker.lastUpdated <= at && positive(spot.price) && !!ticker.spotVenues?.length;
  const sopr = soprStatus(onchainData, at, isVi);
  const sth = sthStatus(dataMode === 'live' ? onchainData : null, at, isVi);
  const cached = !!onchainData?.local_cache || ct?.source === 'd1_cached_cointime';
  const prices = onchainData && dataMode === 'live' ? historyFallback?.prices ?? onchainData.price_history : undefined;
  const technical = useMemo(() => priceIndicators(prices?.length ? prices.slice(-365) : historical, at), [prices, historical, at]);
  const latestDaily = historical[historical.length - 1];
  const day = latestDaily?.date;
  const close = positive(latestDaily?.price_usd) ? latestDaily.price_usd : null;
  const price = close ?? 0;
  const priceText = usd(close);
  const sameDay = (date?: string | null) => !!date && date === day && !cached && !!ct &&
    dated(ct.fetchedAtUtc, at) && ['bgeometrics_cointime_cdn','bgeometrics_cointime_hybrid'].includes(ct.source);
  const rp = sameDay(ct?.realizedPriceDate) && !ct?.rpIsLkg && positive(ct?.realizedPriceUtxoUsd) ? ct.realizedPriceUtxoUsd : null;
  const tmm = !anchors?.levels.tmm?.cached && sameDay(ct?.trueMarketMeanUtxoDate) && positive(ct?.trueMarketMeanUtxoUsd) ? ct.trueMarketMeanUtxoUsd : null;
  const mvrv = positive(latestDaily?.market_cap_usd) && positive(latestDaily.realized_cap_b)
    ? latestDaily.market_cap_usd / (latestDaily.realized_cap_b * 1e9) : null;
  const aviv = close && tmm ? close / tmm : null;
  const nuplPct = mvrv ? (1 - 1/mvrv)*100 : null;
  const supply = ct?.supplyInProfitPct;
  const supplyDate = ct?.supplyInProfitDate;
  const supplyPct = supply != null && Number.isFinite(supply) && supply >= 0 && supply <= 100 && dated(supplyDate, at) ? supply : null;
  const sthOld = !positive(ct?.sthRealizedPriceUtxoUsd) || !dated(ct?.sthRealizedPriceDate, at, ttl.sth_realized_price) ||
    !!ct?.sthStale || !!ct?.sthIsLkg || cached;
  const reference = useSthReference(dataMode === 'live' && sthOld && (!!onchainData || !loading), dated(ct?.sthRealizedPriceDate,at) ? ct?.sthRealizedPriceDate : null, at);
  const etfCostBasis = close ? computeUsSpotEtfCostBasis({
    liveSpotUsd: close, flow7dUsdM: macro?.etfNetInflow7dUsd ?? null,
  }) : null;
  const recent30 = trailingDays(historical, 30);
  const urpdData = useMemo(() => {
    if (!close || historical.length < 90 || !trailingDays(historical,historical.length).length ||
        historical.some(p => !positive(p.price_usd) || !positive(p.realized_cap_b))) return null;
    return computeUrpdLiteDistribution(close, historical.map(p => ({
      date:p.date, priceUsd:p.price_usd!, realizedCapUsd:p.realized_cap_b*1e9,
    })));
  }, [historical, close]);
  const daysSinceHalving = Math.max(0, Math.floor((at - HALVING_4_EPOCH_MS) / DAY));
  const cycleProgressPct = Math.min(100, Math.round(daysSinceHalving / CYCLE_LENGTH_DAYS * 100));
  const stageIndex = [25,55,80,101].findIndex(x => daysSinceHalving / CYCLE_LENGTH_DAYS * 100 < x);
  const t = (vi: string,en: string) => isVi ? vi : en;
  const missing = t('Chưa đủ dữ liệu', 'Insufficient data');
  const cm = 'Coin Metrics · BTC/USD';
  const bg = 'BGeometrics';
  const fng = dataMode === 'live' ? fngObservation : null;
  const gauge = (id: string, label: string, value: string | null, date: string | null | undefined,
    plain: string, tech: string, status?: string) => {
    const ok = value != null && dated(date, at);
    const days = ok ? Math.floor((utcAge(date, at) ?? 0)/DAY) : null;
    const age = days == null ? '' : [date!.slice(0,10)+' UTC', 'T−'+days].join(' · ');
    return {
      id, label, value: ok ? value : '—',
      badge: !ok ? missing : cached && id !== 'fng' ? t('Bản lưu','Cached') :
        status || (id === 'wrsi' ? t('Theo tuần','Weekly') :
          days! > 1 ? t('Trễ · Tham khảo','Delayed · Reference') : t('Theo ngày','Daily')),
      tone: 'neutral' as const,
      plain: ok ? plain + ' · ' + age : (id === 'sopr' ? sopr.detail : tech),
      scale: ok ? (id === 'wrsi' ? technical.rsi : id === 'fng' ? fng?.value : id === 'supply_profit' ? supplyPct : null) : null,
      tech: [date && dated(date,at) ? date.slice(0,10) + ' UTC' : null,tech].filter(Boolean).join(' · '),
    };
  };
  const gauges = [
    gauge('mvrv','MVRV · NUPL',mvrv ? mvrv.toFixed(2)+'×' : null,day,
      'NUPL ' + (nuplPct?.toFixed(2) ?? '—') + '% · ' + cm,
      'Coin Metrics · Market cap / Realized cap · NUPL = 1 − 1/MVRV'),
    gauge('mayer','Mayer Multiple',technical.mayer ? technical.mayer.toFixed(2)+'×' : null,technical.day,
      cm+' · SMA200 '+usd(technical.ma200), usd(technical.close)+' / SMA200 · '+cm),
    gauge('wrsi','RSI 14W',technical.rsi?.toFixed(1) ?? null,technical.week,
      cm+' · '+t('Tuần đã đóng','Closed weeks'), 'Wilder · '+technical.weeks+' '+t('giá đóng Chủ nhật UTC','Sunday UTC closes')),
    gauge('picycle','Pi Cycle Top',technical.pi ? (technical.pi*100).toFixed(1)+'%' : null,technical.day,
      cm+' · SMA111 / (2 × SMA350)',usd(technical.fast)+' / '+usd(technical.slow),
      !dated(technical.day, at, 2*DAY-1) || technical.crossed == null ? undefined : technical.crossed ? t('Vừa cắt lên','Crossed up') : t('Không cắt lên','No upward cross')),
    gauge('fng',t('Sợ hãi & Tham lam','Fear & Greed'),fng ? fng.value+'/100' : null,fng?.date,
      'Alternative.me · '+t('Tâm lý thị trường','Market sentiment'),'Alternative.me · 0–100',
      fng?.date !== today ? t('Cũ','Stale') : undefined),
    gauge('sopr',sopr.proxy ? t('Proxy Δ vốn thực hiện','Realized cap Δ proxy') : 'SOPR', sopr.value?.toFixed(4) ?? null, sopr.date,
      [sopr.proxy ? 'Coin Metrics' : dataMode === 'simulated' ? t('Mô phỏng','Simulation') : bg,
        sopr.eligible ? '' : t('Loại khỏi tổng hợp','Excluded')].filter(Boolean).join(' · '),
      sopr.proxy ? 'Coin Metrics · RC = CapMrktCurUSD / CapMVRVCur · 1 + ΔRC / max(2B USD, 10 × (FlowInExUSD + FlowOutExUSD + 8 × IssTotUSD)) · [0.975, 1.035] · ≠ SOPR' : sopr.detail,
      sopr.proxy ? 'Proxy' : sopr.reason),
    gauge('supply_profit',t('Nguồn cung có lãi','Supply in profit'),supplyPct != null ? supplyPct.toFixed(2)+'%' : null,supplyDate,
      bg+' · UTXO', 'BGeometrics · Supply in profit',
      ct?.supplyInProfitIsLkg ? 'LKG' : supplyDate !== today ? t('Trễ · Tham khảo','Delayed · Reference') : undefined),
    gauge('aviv','AVIV',aviv ? aviv.toFixed(2)+'×' : null,day, cm+' / TMM · '+bg, priceText+' / '+usd(tmm)+' · '+t('Cùng ngày UTC','Same UTC date')),
  ];
  const currentDay = technical.day && (utcAge(technical.day, at) ?? 0) < 2*DAY;
  const available = gauges.filter(g => g.value !== '—').length;

  const detailTabs: Array<{ key: OnchainTab; label: string }> = [
    { key: 'cohorts', label: isVi ? 'Giá vốn & Thợ đào' : 'Cohorts & Miners' },
    { key: 'flows', label: isVi ? 'Dòng tiền Mỹ & SSR' : 'US Flows & SSR' },
    { key: 'matrix', label: isVi ? 'Ma trận & URPD' : 'Matrix & URPD' },
    { key: 'raw', label: t('Nguồn thô','Raw data') },
  ];

  return (
    <div className="space-y-4" data-testid="onchain-cycles-page">
      {dataMode === 'simulated' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm p-3 rounded-xl border border-amber-500" role="status">
          {t('Mô phỏng · Không dùng cho quyết định hiện tại','Simulation · Excluded from current decisions')}
          <button type="button" className="underline" onClick={() => setDataMode('live')}>{t('Về dữ liệu quan sát','Return to observed data')}</button>
        </div>
      )}
      {/* Row 1: Compact 4-Year Halving Cycle Clock */}
      <SectionCard
        bodyClassName="p-4 space-y-3"
        title={isVi ? 'Chu Kỳ 4 Năm Bitcoin (Halving Epoch 5)' : 'Bitcoin 4-Year Halving Cycle'}
        subtitle={t('Ước tính theo lịch từ Halving 20/04/2024. Mốc 1.460 ngày là giả định, không dự báo đỉnh hoặc đáy.','Time since the April 2024 halving. The assumed 1,460-day cycle does not predict turning points.')}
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
              {t('T−n là số ngày lịch UTC từ ngày quan sát, không đo độ trễ truyền dữ liệu.','T−n counts UTC calendar days from the observation date, not network latency.')}
            </div>
            <div>
              {t('AVIV so sánh giá với True Market Mean. Ngày quan sát, ngày nhận và độ trễ khác nhau giữa các nguồn.','AVIV compares price with True Market Mean. Observation and retrieval dates vary by feed.')}
            </div>
            <div>{t('Tín hiệu ở ma trận dùng quy tắc riêng. Điểm theo ngày chỉ để tham khảo.','The signal matrix uses separate rules. Daily values provide historical context.')}</div>
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <strong className="text-sm sm:text-base font-extrabold text-[var(--text-primary)]">
              {t('Thời gian đã qua','Elapsed time')} · 20/04/2024 UTC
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
              { idx: 2, n: '3', t: isVi ? 'Điều chỉnh' : 'Correction', r: '55–80%' },
              { idx: 3, n: '4', t: isVi ? 'Tiền Halving' : 'Pre-Halving', r: '80–100%' },
            ].map((st) => {
              const isActive = st.idx === stageIndex;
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
        title={t('Chỉ số định giá & chu kỳ','Valuation and cycle indicators')}
        subtitle={dataMode === 'simulated' ? t('Mô phỏng · Loại khỏi mọi kết luận','Simulation · Excluded') :
          [cached ? t('Bản lưu','Cached') : '', !currentDay && technical.day ? t('Cũ','Stale') : '',cm,technical.day,usd(technical.close),t('Giá đóng UTC','UTC close'),day && day !== technical.day ? t('Định giá đến ','Valuation through ')+day : ''].filter(Boolean).join(' · ')}
        action={<TrafficLightBadge tone="neutral" showDot={false}>{available}/8 {t('có số liệu','available')}</TrafficLightBadge>}
      >
        <div data-testid="onchain-heat-gauges" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {gauges.map((g) => (
            <MetricKpiCard
              key={g.id}
              label={g.label}
              value={g.value}
              tone={g.tone}
              badgeText={g.badge}
              gaugePct={g.scale ?? undefined}
              plainExplanation={g.plain}
              alertPreset={
                g.id === 'mvrv' && mvrv != null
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

      {dataMode === 'live' && <CanonicalLevels vi={isVi} />}
      {/* Row 3: Interactive 365D On-Chain Chart Studio (Chart-First) */}
      <OnchainHistoryChartStudio
        isVi={isVi}
        isPro={isPro}
        history={historical}
        loading={loading}
        livePrice={price}
        floorSma200w={anchors?.levels.ma200w?.value ?? 0}
        weeklyReference={anchors?.levels.ma200w}
        trueMarketMean={tmm ?? 0}
        sthCostBasis={!sthOld && sameDay(ct?.sthRealizedPriceDate) ? ct?.sthRealizedPriceUtxoUsd ?? 0 : 0}
        realizedPrice={rp ?? 0}
        onAskAi={(chartCtx) =>
          openAiWithContext(
            `${chartCtx.metricName} (${chartCtx.metricValue})`,
            [chartCtx.metricName, chartCtx.metricValue, chartCtx.timeframe, cm, day, priceText].join(' · '),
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
              <div className="flex flex-wrap justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <strong>{t('Giá vốn UTXO · BGeometrics','UTXO cost basis · BGeometrics')}</strong>
                <span>{t('Nhận','Fetched')} · Hybrid · {onchainData?.ingested_at?.slice(0,16) ?? '—'} UTC · Cointime · {cohorts?.fetchedAtUtc?.slice(0,16) ?? '—'} UTC</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3" data-testid="cohort-anchors">
                {[
                  { label:anchors?.levels.tmm?.estimated ? t('TMM · Ước tính','TMM · Estimated') : 'True Market Mean',
                    value:anchors ? anchors.levels.tmm?.value : ct?.trueMarketMeanUtxoUsd,
                    stale:anchors?.levels.tmm?.estimated, lkg:anchors?.levels.tmm?.cached, date:ct?.trueMarketMeanUtxoDate, ttl:ttl.true_market_mean },
                  { label:t('Ngắn hạn · STH < 155 ngày','STH < 155 days'), value:ct?.sthRealizedPriceUtxoUsd, date:ct?.sthRealizedPriceDate, ttl:ttl.sth_realized_price, lkg:ct?.sthIsLkg, stale:sthOld },
                  { label:t('Dài hạn · LTH ≥ 155 ngày','LTH ≥ 155 days'), value:ct?.lthRealizedPriceUtxoUsd, date:ct?.lthRealizedPriceDate, ttl:ttl.lth_realized_price, lkg:ct?.lthIsLkg },
                  { label:t('Giá vốn toàn mạng','Realized price'), value:ct?.realizedPriceUtxoUsd, date:ct?.realizedPriceDate, lkg:ct?.rpIsLkg },
                ].map(item => {
                  const valid = positive(item.value) && dated(item.date,at);
                  const old = !dated(ct?.fetchedAtUtc,at) || item.stale || !dated(item.date,at,item.ttl) || (!item.ttl && !sameDay(item.date));
                  const status = !valid ? missing : cached || item.lkg ? t('Bản lưu','Cached') :
                    old ? t('Cũ · Tham khảo','Stale · Reference') : t('Theo ngày','Daily');
                  const diff = valid && !old && !item.lkg && sameDay(item.date) && close ? (close/item.value! - 1)*100 : null;
                  return <div key={item.label} className="rounded-xl border border-[var(--border-card)] p-3 space-y-1 text-xs">
                    <span>{item.label}</span>
                    <strong className="block text-lg tabular-nums">{valid ? usd(item.value) : '—'}</strong>
                    <div>{item.date ?? '—'} UTC · {status}</div>
                    {diff != null && <div>{t('Giá đóng so với vốn','Close vs basis')} {diff.toFixed(1)}%</div>}
                  </div>;
                })}
              </div>
              {dataMode === 'live' && sthOld && (
                <div data-testid="onchain-sth-reference" className="p-3 rounded-xl bg-[var(--bg-elevated)] text-xs leading-relaxed">
                  <a href={EXPLORE21_CHART} className="underline">Explore21</a> · STH &lt; 155d · {reference.ref ?
                    <><strong>{usd(reference.ref.usdPerBtc)} · {reference.ref.date} UTC</strong> · v2 · <a className="underline" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> · {t('Làm tròn, chỉ tham khảo. Phương pháp riêng, không dùng cho tín hiệu.','Rounded reference only. Separate method, excluded from signals.')}</> :
                    reference.loading ? t('Đang tải','Loading') : missing}
                </div>
              )}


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
                    {risk && dated(risk.date,at) && Number.isFinite(risk.value) && risk.value >= 0 ? risk.value.toFixed(5) : '—'}
                  </span>
                  <span className="block text-[11px] text-[var(--text-secondary)]">
                    BGeometrics · {be?.sell_side_risk_ratio?.date ?? '—'} · {be?.sell_side_risk_ratio?.is_lkg || onchainData?.local_cache ? 'LKG · ' : ''}{be?.sell_side_risk_ratio?.delayed ? t('Trễ · ','Delayed · ') : ''}{t('Chỉ tham khảo','Reference only')}
                  </span>
                </div>

                <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
                  <span className="block text-[11px] font-semibold text-[var(--text-muted)]">
                    {isVi ? 'Điều chỉnh độ khó & Hashrate' : 'Difficulty & Hashrate'}
                  </span>
                  <strong className="block text-lg">
                    {mining?.hasDifficultyLive && Number.isFinite(mining.difficultyChange) ? mining.difficultyChange.toFixed(2)+'%' : '—'}
                    {' · '}{positive(mining?.hashrateEh) ? mining.hashrateEh.toFixed(1)+' EH/s' : '—'}
                  </strong>
                  <span>{mining?.hashrateSource ?? '—'} · {mining?.is_fallback !== false ? t('Dự phòng / chưa xác nhận','Fallback / unverified') : t('Nguồn mạng','Network')}
                    {' · '}{t('Nhận','Received')} {mining?.fetchedAtUtc.slice(0,16) ?? '—'} UTC
                    {mining?.hasDifficultyLive && mining.estimatedRetargetDate && mining.estimatedRetargetDate > at ?
                      ' · ~'+Math.ceil((mining.estimatedRetargetDate-at)/DAY)+'d' : ''}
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
                    {usd(etfCostBasis?.avgCostBasisUsd)}
                  </strong>
                  <span className="text-xs text-[var(--text-secondary)]">
                    {etfCostBasis ? day+' · '+etfCostBasis.spotVsEtfCostPct.toFixed(1)+'%' : '—'}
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

              {!recent30.length || recent30.some(p => !Number.isFinite(p.exchange_netflow_btc)) ?
                <p className="text-xs">Netflow 30D · {missing}</p> : (() => {
                const maxAbs = Math.max(...recent30.map(h => Math.abs(h.exchange_netflow_btc!)));
                const cum30dBtc = recent30.reduce((s,h) => s + h.exchange_netflow_btc!, 0);
                const amount = (value: number) => value.toLocaleString('en-US',{maximumFractionDigits:8});
                const outflowDays = recent30.filter((h) => (h.exchange_netflow_btc ?? 0) < 0).length;

                return (
                  <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)]/40 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-[var(--text-primary)]">
                          {isVi ? 'Nạp / Rút sàn 30 ngày (Coin Metrics)' : '30-Day Exchange Netflow (CoinMetrics)'}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)]">
                          {isVi
                            ? `${outflowDays}/30 ngày rút ròng · Nhãn địa chỉ sàn có thể thay đổi`
                            : `${outflowDays}/30 net outflow days · Exchange labels can change`}
                        </p>
                      </div>
                      <TrafficLightBadge tone="neutral" showDot={false}>
                        {cum30dBtc === 0 ? t('Cân bằng','Balanced') : cum30dBtc < 0 ? t('Rút ròng','Outflow') : t('Nạp ròng','Inflow')}
                        {' · '}{cum30dBtc > 0 ? '+' : ''}{amount(cum30dBtc)} BTC
                    </TrafficLightBadge>
                    </div>
                    <div
                      data-testid="onchain-netflow-30d-bars"
                      className="flex items-end gap-1 h-16 px-2 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)]"
                    >
                      {recent30.map((pt) => {
                        const val = pt.exchange_netflow_btc!;
                        const pct = maxAbs ? Math.abs(val) / maxAbs * 100 : 0;
                        return (
                          <div
                            key={pt.date}
                            title={`${pt.date} · ${val > 0 ? '+' : ''}${amount(val)} BTC/day`}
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
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-[var(--text-muted)]">
                      <span>{recent30[0]?.date}</span>
                      <span className="inline-flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-xs bg-[#16865C]" />
                          {t('Rút khỏi địa chỉ gắn nhãn sàn','Out of labeled exchange addresses')}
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
              <div className="text-xs text-[var(--text-secondary)]">
                {t('Đối chiếu giá USD','USD reference')} · {spot.unit === 'USD' ? spot.source : '—'} · {spot.unit === 'USD' ? spot.received?.utc : '—'}
                {' · '}{freshSpot ? usd(spot.price) : t('Không đủ điều kiện','Excluded')}
              </div>
              <OnchainSignalMatrix
                isVi={isVi}
                onchainData={matrixData}
                flows={flowsData}
                now={at}
                freshSpot={freshSpot}
                livePrice={freshSpot ? spot.price! : 0}
                liveNuplPct={freshSpot && rp ? (1-rp/spot.price!)*100 : NaN}
                trueMarketMean={tmm ?? 0}
                sthCostBasis={!sthOld && sameDay(ct?.sthRealizedPriceDate) ? ct?.sthRealizedPriceUtxoUsd ?? 0 : 0}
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
                      metricValue: nuplPct != null ? 'NUPL '+nuplPct.toFixed(1)+'% · '+day : missing,
                      timeframe: '30D',
                    }
                  )
                }
              />

              {urpdData ? <UrpdLiteChart
                isVi={isVi}
                urpd={urpdData}
                utxoSupplyInProfitPct={supplyPct}
                utxoDate={supplyDate} asOf={day}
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
                      metricValue: supplyPct != null ? supplyPct.toFixed(2)+'% · '+supplyDate : '--',
                      timeframe: 'Spot Bins',
                    }
                  )
                }
              /> : <div className="text-xs">URPD Lite · {missing}</div>}
            </div>
          )}

          {/* TAB 4: Raw 8/8 Telemetry */}
          {activeTab === 'raw' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-[var(--text-secondary)]">
                  {isVi
                    ? 'Coin Metrics · BGeometrics · Ngày quan sát UTC.'
                    : 'Coin Metrics · BGeometrics · UTC observation dates.'}
                </p>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px]">
                    <button
                      type="button"
                      aria-pressed={dataMode === 'live'}
                      onClick={() => setDataMode('live')}
                      className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                        dataMode === 'live' ? 'bg-[#16865C] text-white' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {t('Quan sát','Observed')}
                    </button>
                    <button
                      type="button"
                      aria-pressed={dataMode === 'simulated'}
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
                    onClick={() => refresh(n => n+1)}
                    aria-label="Refresh On-Chain"
                    className="p-1.5 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {!onchainData ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  {loading ? t('Đang tải','Loading') : missing}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
                  {onchainData.metrics.map((original) => {
                    const recalculated = !verifiedHistory && dataMode === 'live' && !!historyFallback?.history.length &&
                      ['mvrv_zscore','miner_reserve_btc'].includes(original.key);
                    const m = recalculated ? { ...original, observed_at: day,
                      value: (original.key === 'mvrv_zscore' ? latestDaily?.mvrv_zscore : latestDaily?.puell_multiple) ?? null,
                      freshness_status: 'delayed', source: 'Coin Metrics · UTC' } : original;
                    if (m.key === 'sopr') {
                      return (
                        <div key={m.key} className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 text-xs space-y-1.5">
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-bold text-[var(--text-primary)]">{sopr.proxy ? (isVi ? 'Proxy Δ vốn thực hiện' : 'Cap Δ proxy') : 'SOPR'}</span>
                            <TrafficLightBadge tone="neutral" showDot={false}>{dataMode === 'simulated' ? 'SIMULATED' : sopr.proxy ? 'PROXY' : 'SOPR'}</TrafficLightBadge>
                          </div>
                          <div className="text-xl font-extrabold font-mono text-[var(--text-primary)]">{sopr.value?.toFixed(4) ?? '—'}</div>
                          <p className="text-[11px] text-[var(--text-secondary)] leading-snug">{sopr.detail}</p>
                        </div>
                      );
                    }
                    const isUnavailable = m.freshness_status === 'unavailable' || !Number.isFinite(m.value) ||
                      !dated(m.observed_at, at) || (!recalculated && !verifiedHistory && dataMode === 'live' && ['mvrv_zscore','miner_reserve_btc'].includes(m.key));
                    const badgeTone: SignalTone =
                      dailyMetric(onchainData, m.key, at) != null
                        ? 'positive'
                        : m.freshness_status === 'simulated'
                        ? 'warning'
                        : 'neutral';
                    const badgeText = dataMode === 'simulated' ? 'SIMULATED' : isUnavailable ? 'N/A' : cached ? 'CACHE' :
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
                      ? `${m.value! >= 0 ? '+' : ''}${m.value!.toLocaleString('en-US',{maximumFractionDigits:2})} BTC/d`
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
                            {m.key === 'hodl_waves_1y_plus_pct' ? t('Ngoài địa chỉ sàn đã gắn nhãn','Outside labeled exchange addresses') : isVi ? m.label_vi : m.label_en}
                          </span>
                          <TrafficLightBadge tone={badgeTone} showDot={false} className="shrink-0">
                            {badgeText}
                          </TrafficLightBadge>
                        </div>
                        <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                          {formattedVal}
                        </div>
                        <p className="text-[11px] text-[var(--text-secondary)] leading-snug">
                          {dataMode === 'simulated' ? t('Mẫu mô phỏng','Simulation') : isUnavailable ? missing :
                            m.key === 'hodl_waves_1y_plus_pct' || m.key === 'exchange_netflow_btc' ?
                              t('Nhãn sàn có thể sửa đổi. Không xác định chủ ví.','Exchange labels can change. Ownership is unknown.') :
                              m.key === 'miner_reserve_btc' ? 'IssTotUSD / MA365(IssTotUSD)' :
                              m.key === 'mvrv_zscore' ? '(Market cap − Realized cap) / σ365(Market cap)' :
                              t('Theo ngày · Chỉ tham khảo','Daily · Reference only')}
                        </p>
                        <div className="pt-1.5 border-t border-[var(--border-card)] flex items-center justify-between gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                          <span className="inline-flex items-center gap-1 truncate min-w-0">
                            <Database className="w-3 h-3 shrink-0" />
                            <span className="truncate">{formatCompactOnchainSource(m.source)}{recalculated ? t(' · Tính lại',' · Recomputed') : ''}</span>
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

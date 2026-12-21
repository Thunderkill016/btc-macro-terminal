import React, { useEffect, useId, useMemo, useState } from 'react';
import { useTerminalStore } from '../../store/useTerminalStore';
import {
  formatShortDateDdMm,
  readFedNetLiqLkg,
  resolveFedNetLiquidityMetric,
  writeFedNetLiqLkg,
} from '../../lib/macroMetricHelpers';
import {
  GLOBAL_M2_SERIES,
  CURRENT_GLOBAL_M2_STATS,
  M2_PROVENANCE_TAG,
} from '../../data/macroEtfData';
import {
  Globe,
  TrendingUp,
  Activity,
  Layers,
  ArrowUpRight,
  Info,
  Building2,
  Calendar,
  Sparkles,
  RefreshCw,
} from 'lucide-react';

export const GlobalM2LiquidityTracker: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const fetchRealData = useTerminalStore((s) => s.fetchRealData);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const stablecoinLiquidity = useTerminalStore((s) => s.stablecoinLiquidity);
  const candles = useTerminalStore((s) => s.candles);
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);
  const livePrice = useTerminalStore((s) => s.ticker.price);
  const isVi = locale === 'vi';
  const headingId = useId();
  const gradientId = useId();

  const isFredLive =
    fredMacro?.source === 'fred_live_api' ||
    fredMacro?.source === 'fed_board_live_ddp' ||
    fredMacro?.source === 'fred_live_csv';

  const initialFedNetLiqLkg = useMemo(() => readFedNetLiqLkg(), []);
  const fedNetLiqMetric = useMemo(
    () => resolveFedNetLiquidityMetric(fredMacro, initialFedNetLiqLkg),
    [fredMacro, initialFedNetLiqLkg]
  );

  useEffect(() => {
    if (
      fedNetLiqMetric.value != null &&
      !fedNetLiqMetric.isStale &&
      fredMacro?.fedNetLiquidityTrillions != null
    ) {
      writeFedNetLiqLkg(fedNetLiqMetric);
    }
  }, [fedNetLiqMetric, fredMacro?.fedNetLiquidityTrillions]);

  const fedNetLiqShortDate = formatShortDateDdMm(fedNetLiqMetric.updatedAt);

  const fredLiveM2Series = useMemo(() => {
    const hist = fredMacro?.m2History24M || [];
    if (!isFredLive || hist.length < 13) return [];
    // Compute genuine 12-month YoY growth from live FRED M2SL monthly history and align monthly BTC close
    const btcByMonth = new Map<string, number>();
    for (const c of candles || []) {
      if (c?.time && Number.isFinite(c.close) && c.close > 0) {
        btcByMonth.set(c.time.slice(0, 7), Math.round(c.close));
      }
    }
    const pts: Array<{
      date: string;
      m2TrillionsUSD: number;
      m2YoYGrowth: number;
      btcPrice: number;
      leadSignal: string;
    }> = [];
    let lastKnownBtc = livePrice > 0 ? Math.round(livePrice) : 68500;
    for (let i = 12; i < hist.length; i++) {
      const curr = hist[i];
      const prev12 = hist[i - 12];
      if (!curr || !prev12 || prev12.value <= 0) continue;
      const ym = curr.date.slice(0, 7);
      const yoy = Number((((curr.value - prev12.value) / prev12.value) * 100).toFixed(2));
      const matchedBtc = btcByMonth.get(ym) ?? lastKnownBtc;
      lastKnownBtc = matchedBtc;
      pts.push({
        date: ym,
        m2TrillionsUSD: Number((curr.value / 1000).toFixed(2)),
        m2YoYGrowth: yoy,
        btcPrice: i === hist.length - 1 && livePrice > 0 ? Math.round(livePrice) : matchedBtc,
        leadSignal:
          yoy >= 3
            ? isVi
              ? 'US M2 FRED mở rộng tích cực'
              : 'FRED US M2 expanding positively'
            : yoy >= 0
            ? isVi
              ? 'US M2 tăng chậm / trung tính'
              : 'FRED US M2 modest expansion'
            : isVi
            ? 'US M2 thu hẹp thanh khoản'
            : 'FRED US M2 contracting',
      });
    }
    return pts;
  }, [fredMacro?.m2History24M, isFredLive, candles, livePrice, isVi]);

  const [chartSeriesMode, setChartSeriesMode] = useState<'fred_us_live' | 'g4_benchmark'>(
    'fred_us_live'
  );
  const usingLiveFredChart = chartSeriesMode === 'fred_us_live' && fredLiveM2Series.length >= 6;

  const seriesWithLive = useMemo(() => {
    if (usingLiveFredChart) {
      return fredLiveM2Series;
    }
    const cloned = [...GLOBAL_M2_SERIES];
    if (cloned.length > 0) {
      const last = cloned[cloned.length - 1];
      cloned[cloned.length - 1] = {
        ...last,
        btcPrice: livePrice > 0 ? Math.round(livePrice) : last.btcPrice,
        m2YoYGrowth:
          fredMacro && fredMacro.source !== 'fallback_model' && Number.isFinite(fredMacro.usM2YoYPct)
            ? Number(fredMacro.usM2YoYPct.toFixed(1))
            : last.m2YoYGrowth,
      };
    }
    return cloned;
  }, [usingLiveFredChart, fredLiveM2Series, livePrice, fredMacro]);

  const [selectedPointIndex, setSelectedPointIndex] = useState<number>(
    GLOBAL_M2_SERIES.length - 1
  );
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const clampedIdx = Math.min(selectedPointIndex, Math.max(0, seriesWithLive.length - 1));
  const activeDisplayIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < seriesWithLive.length ? hoverIdx : clampedIdx;
  const activePoint = seriesWithLive[activeDisplayIdx] || seriesWithLive[seriesWithLive.length - 1];

  const { dynamicBreakdown, totalGlobalM2T } = useMemo(() => {
    const liveUsM2T =
      isFredLive &&
      fredMacro &&
      Number.isFinite(fredMacro.usM2Billions) &&
      fredMacro.usM2Billions > 1000
        ? Number((fredMacro.usM2Billions / 1000).toFixed(2))
        : null;
    const rows = CURRENT_GLOBAL_M2_STATS.centralBankBreakdown.map((cb) => {
      if (cb.bank.includes('US Fed') && liveUsM2T !== null) {
        return {
          ...cb,
          m2EqUSDTrillions: liveUsM2T,
          trend: fredMacro && fredMacro.usM2YoYPct >= 1.5 ? ('UP' as const) : ('FLAT' as const),
          status:
            fredMacro && fredMacro.usM2YoYPct >= 0
              ? `FRED Live: YoY +${fredMacro.usM2YoYPct.toFixed(1)}%`
              : `FRED Live: YoY ${fredMacro?.usM2YoYPct.toFixed(1) ?? '0.0'}%`,
        };
      }
      return cb;
    });
    const totalT = Number(rows.reduce((sum, cb) => sum + cb.m2EqUSDTrillions, 0).toFixed(1));
    return { dynamicBreakdown: rows, totalGlobalM2T: totalT };
  }, [isFredLive, fredMacro]);

  const svgWidth = 720;
  const svgHeight = 260;
  const paddingX = 44;
  const paddingTop = 24;
  const paddingBottom = 34;

  const chartW = svgWidth - paddingX * 2;
  const chartH = svgHeight - paddingTop - paddingBottom;

  const minYoY = -6;
  const maxYoY = 22;
  const minPrice = 5000;
  const peakObservedPrice = Math.max(
    95000,
    ...seriesWithLive.map((d) => d.btcPrice || 0)
  );
  const maxPrice = Math.ceil((peakObservedPrice * 1.06) / 5000) * 5000;

  const pointsCount = seriesWithLive.length;
  const getX = (idx: number) => paddingX + (idx / Math.max(1, pointsCount - 1)) * chartW;
  const getYoYY = (yoy: number) =>
    paddingTop + chartH - ((yoy - minYoY) / (maxYoY - minYoY)) * chartH;
  const getPriceY = (price: number) => {
    const logMin = Math.log10(minPrice);
    const logMax = Math.log10(maxPrice);
    const logVal = Math.log10(price);
    const ratio = (logVal - logMin) / (logMax - logMin);
    return paddingTop + chartH - ratio * chartH;
  };

  const yoyPoints = seriesWithLive.map((pt, i) => `${getX(i)},${getYoYY(pt.m2YoYGrowth)}`).join(
    ' '
  );
  const pricePoints = seriesWithLive.map((pt, i) => `${getX(i)},${getPriceY(pt.btcPrice)}`).join(
    ' '
  );
  const zeroYoYY = getYoYY(0);

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl bg-[var(--bg-surface)] border border-[var(--border-card)] shadow-card p-5 sm:p-6 text-[var(--text-primary)] font-sans relative overflow-hidden"
    >
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-5 border-b border-[var(--border-card)]">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-purple-500/12 border border-purple-500/25 flex items-center justify-center text-[#7C3AED] dark:text-[#C4B5FD] shrink-0">
            <Globe className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id={headingId}
                className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)]"
              >
                {isVi
                  ? 'Thanh khoản M2 toàn cầu & chu kỳ BTC'
                  : 'Global M2 Liquidity & BTC Cycle'}
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-purple-500/12 text-[#7C3AED] dark:text-[#C4B5FD] border border-purple-500/25">
                MacroMicro & FRED Benchmark
              </span>
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              {isVi
                ? 'Tổng cung tiền M2 (Fed, ECB, PBoC, BoJ) tương quan với chu kỳ Bitcoin (~60–90 ngày độ trễ quan sát).'
                : 'Aggregated M2 Money Supply of top 4 central banks correlated with Bitcoin (~60–90 day historical lead).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            data-testid="m2-ask-ai-btn"
            onClick={() =>
              openAiWithContext(
                isVi ? 'Thanh Khoản M2 & Fed Net Liq' : 'Global M2 & Fed Net Liquidity',
                isVi
                  ? 'Phân tích tác động của thanh khoản ròng Fed (WALCL − TGA − RRP), M2 và VIX hiện tại lên giá BTC 90 ngày tới.'
                  : 'Analyze how live Fed Net Liquidity, Global M2, and CBOE VIX impact BTC over the next 90 days.',
                isVi
                  ? [
                      'Fed Net Liquidity hiện đang hỗ trợ hay kìm hãm Bitcoin?',
                      'Độ trễ 60-90 ngày của M2 toàn cầu gợi ý điều gì?',
                      'US10Y và DXY cao ảnh hưởng thế nào tới nhịp DCA?',
                    ]
                  : [
                      'Is Fed Net Liquidity tailwind or headwind right now?',
                      'What does the 60-90D Global M2 lag imply?',
                      'How do US10Y yields & Broad USD shape DCA pacing?',
                    ],
                {
                  route: '/research',
                  chartTitle: isVi ? 'Thanh Khoản M2 & Fed Net Liquidity' : 'Global M2 & Fed Net Liquidity',
                  metricName: 'US M2 / Fed Net Liq / US10Y',
                  metricValue:
                    fredMacro?.usM2YoYPct != null
                      ? `M2 YoY ${fredMacro.usM2YoYPct.toFixed(1)}% · US10Y ${fredMacro.us10yYieldPct?.toFixed(2) ?? '--'}%`
                      : 'Global M2 Tracker',
                  timeframe: '60-90D Lag',
                }
              )
            }
            className="px-2.5 py-1.5 rounded-xl bg-[#2563EB]/10 hover:bg-[#2563EB]/20 border border-[#2563EB]/25 text-[#2563EB] dark:text-blue-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isVi ? 'Hỏi AI' : 'Ask AI'}</span>
          </button>
          <div className={`px-2.5 py-1 rounded-xl border flex items-center gap-1.5 text-[11px] font-mono ${
            isFredLive
              ? 'bg-emerald-500/12 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
              : 'bg-amber-500/12 border-amber-500/25 text-amber-800 dark:text-amber-300'
          }`}>
            <span>{isFredLive ? 'FRED Live:' : (isVi ? 'Khảo sát:' : 'Survey:')}</span>
            <span>{isFredLive && fredMacro ? fredMacro.usM2Date : M2_PROVENANCE_TAG.lastUpdated}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchRealData()}
            disabled={isLoadingRealData}
            className="px-3 py-1.5 rounded-xl bg-purple-500/12 hover:bg-purple-500/20 border border-purple-500/25 text-[#7C3AED] dark:text-[#C4B5FD] text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingRealData ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{isVi ? 'Cập nhật M2' : 'Refresh M2'}</span>
          </button>
          <div className="px-3 py-1.5 rounded-xl bg-emerald-500/12 border border-emerald-500/25 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
            <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              {isFredLive && fredMacro
                ? isVi
                  ? `US M2 ${(fredMacro.usM2YoYPct >= 0 ? '+' : '')}${fredMacro.usM2YoYPct.toFixed(1)}% YoY • $${(fredMacro.usM2Billions / 1000).toFixed(2)}T`
                  : `US M2 ${(fredMacro.usM2YoYPct >= 0 ? '+' : '')}${fredMacro.usM2YoYPct.toFixed(1)}% YoY • $${(fredMacro.usM2Billions / 1000).toFixed(2)}T`
                : isVi
                  ? 'Mở rộng (+1.2% YoY • 108.6T)'
                  : 'Expansion (+1.2% YoY • 108.6T)'}
            </span>
          </div>
        </div>
      </div>

      {/* Data Provenance Transparency Notice */}
      <div className={`mt-3.5 p-3 rounded-xl border flex items-start gap-2.5 text-xs text-[var(--text-secondary)] ${
        isFredLive
          ? 'bg-emerald-500/10 border-emerald-500/25'
          : 'bg-amber-500/10 border-amber-500/25'
      }`}>
        <Info className={`w-4 h-4 shrink-0 mt-0.5 ${isFredLive ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}`} aria-hidden="true" />
        <div className="leading-relaxed">
          <span className={`font-semibold font-mono ${isFredLive ? 'text-emerald-800 dark:text-emerald-300' : 'text-amber-800 dark:text-amber-300'}`}>
            {isFredLive && fredMacro
              ? `[${
                  fredMacro.source === 'fred_live_api'
                    ? 'FRED Official API Live'
                    : fredMacro.source === 'fed_board_live_ddp'
                    ? 'Federal Reserve Board Official Live (H.6/H.4.1/H.15/H.10)'
                    : 'FRED Official CSV Live'
                } • US M2SL ${fredMacro.usM2Date} / WALCL ${fredMacro.fedWalclDate}]: `
              : `[FRED Benchmark Survey • ${M2_PROVENANCE_TAG.lastUpdated}]: `}
          </span>
          <span>
            {isFredLive && fredMacro
              ? isVi
                ? `M2 Hoa Kỳ thực tế $${(fredMacro.usM2Billions / 1000).toFixed(2)}T (${fredMacro.usM2YoYPct >= 0 ? '+' : ''}${fredMacro.usM2YoYPct.toFixed(2)}% YoY, 3M Ann ${fredMacro.usM23mAnnPct >= 0 ? '+' : ''}${fredMacro.usM23mAnnPct.toFixed(1)}%), Bảng CĐKT Fed WALCL $${fredMacro.fedWalclTrillions.toFixed(2)}T (${fredMacro.fedWalcl4wDeltaBillions >= 0 ? '+' : ''}${fredMacro.fedWalcl4wDeltaBillions.toFixed(1)}B/4w), US10Y ${fredMacro.us10yYieldPct.toFixed(2)}%, Broad USD (DTWEXBGS) ${fredMacro.dxyBroadIndex.toFixed(1)}${fredMacro.vixIndex != null ? `, CBOE VIX ${fredMacro.vixIndex.toFixed(2)}` : ''}. ${usingLiveFredChart ? `Biểu đồ bên dưới đang vẽ chuỗi thực US M2SL (${seriesWithLive.length} tháng).` : 'Biểu đồ bên dưới giữ 25 mốc G4 benchmark.'}`
                : `Live US M2SL $${(fredMacro.usM2Billions / 1000).toFixed(2)}T (${fredMacro.usM2YoYPct >= 0 ? '+' : ''}${fredMacro.usM2YoYPct.toFixed(2)}% YoY, 3M Ann ${fredMacro.usM23mAnnPct >= 0 ? '+' : ''}${fredMacro.usM23mAnnPct.toFixed(1)}%), Fed WALCL $${fredMacro.fedWalclTrillions.toFixed(2)}T (${fredMacro.fedWalcl4wDeltaBillions >= 0 ? '+' : ''}${fredMacro.fedWalcl4wDeltaBillions.toFixed(1)}B/4w), US10Y ${fredMacro.us10yYieldPct.toFixed(2)}%, Broad USD (DTWEXBGS) ${fredMacro.dxyBroadIndex.toFixed(1)}${fredMacro.vixIndex != null ? `, CBOE VIX ${fredMacro.vixIndex.toFixed(2)}` : ''}. ${usingLiveFredChart ? `Chart displays live ${seriesWithLive.length}-month US M2SL YoY series.` : 'Chart displays 25-pt G4 M2 benchmark history.'}`
              : isVi
                ? 'Chuỗi M2 toàn cầu hiển thị 25 mốc khảo sát benchmark ($108.6T). Chưa nhận được xung FRED CSV trực tiếp; đang dùng chuỗi tham chiếu.'
                : 'Global M2 displays 25 benchmark survey points ($108.6T). Live FRED CSV impulse pending; showing benchmark survey telemetry.'}
          </span>
        </div>
      </div>

      {/* Live St. Louis Fed (FRED) Telemetry Strip */}
      {!fredMacro && isLoadingRealData ? (
        <div
          data-testid="fred-live-macro-skeleton"
          className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
          aria-busy="true"
        >
          {[0, 1, 2, 3, 4, 5].map((idx) => (
            <div
              key={idx}
              className="h-[88px] rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-3 animate-pulse flex flex-col justify-between"
            >
              <div className="h-3 w-28 rounded bg-[var(--border-card)]" />
              <div className="h-5 w-20 rounded bg-[var(--border-card)]" />
              <div className="h-3 w-24 rounded bg-[var(--border-card)]" />
            </div>
          ))}
        </div>
      ) : (
        <div
          data-testid="fred-live-macro-strip"
          className="mt-3.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs font-mono"
        >
          {fredMacro && (
            <div className="min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
              <span
                title="Fed US M2 (M2SL)"
                className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
              >
                Fed US M2 (M2SL)
              </span>
              <strong
                title={`$${(fredMacro.usM2Billions / 1000).toFixed(2)}T (${fredMacro.usM2YoYPct >= 0 ? '+' : ''}${fredMacro.usM2YoYPct.toFixed(1)}% YoY)`}
                className="text-lg font-semibold leading-tight text-[var(--text-primary)] tabular-nums whitespace-nowrap"
              >
                ${(fredMacro.usM2Billions / 1000).toFixed(2)}T
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`px-1.5 py-0.5 rounded font-medium whitespace-nowrap ${
                    fredMacro.usM2YoYPct >= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {fredMacro.usM2YoYPct >= 0 ? '+' : ''}
                  {fredMacro.usM2YoYPct.toFixed(1)}% YoY
                </span>
                {formatShortDateDdMm(fredMacro.usM2Date) && (
                  <span className="text-[var(--text-muted)] whitespace-nowrap">
                    {isVi ? 'Cập nhật' : 'Updated'} {formatShortDateDdMm(fredMacro.usM2Date)}
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Always render Fed Net Liq KPI Card via shared resolver + D1/localStorage LKG */}
          <div
            data-testid="kpi-fed-net-liq"
            className="min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5"
          >
            <span
              title="Fed Net Liq (WALCL − TGA − RRP)"
              className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
            >
              Fed Net Liq (WALCL − TGA − RRP)
            </span>
            <strong
              title={
                fedNetLiqMetric.value != null
                  ? `Fed Net Liq: $${fedNetLiqMetric.value.toFixed(3)}T`
                  : fredMacro
                  ? `Fed WALCL: $${fredMacro.fedWalclTrillions.toFixed(2)}T`
                  : 'Fed Net Liquidity'
              }
              className="text-lg font-semibold leading-tight text-[var(--text-primary)] tabular-nums whitespace-nowrap"
            >
              {fedNetLiqMetric.value != null
                ? `$${fedNetLiqMetric.value.toFixed(2)}T`
                : fredMacro
                ? `$${fredMacro.fedWalclTrillions.toFixed(2)}T`
                : isVi
                ? 'Đang tải...'
                : 'Syncing...'}
            </strong>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {fedNetLiqMetric.deltaPct != null ? (
                <span
                  className={`px-1.5 py-0.5 rounded font-medium whitespace-nowrap ${
                    fedNetLiqMetric.deltaPct >= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {fedNetLiqMetric.deltaPct >= 0 ? '+' : ''}
                  {fedNetLiqMetric.deltaPct.toFixed(2)}% 4W
                </span>
              ) : fredMacro ? (
                <span className="px-1.5 py-0.5 rounded font-medium bg-[var(--bg-card)] text-[var(--text-secondary)] whitespace-nowrap">
                  WALCL {fredMacro.fedWalcl4wDeltaBillions >= 0 ? '+' : ''}
                  {fredMacro.fedWalcl4wDeltaBillions.toFixed(0)}B
                </span>
              ) : null}
              <span className="text-[var(--text-muted)] whitespace-nowrap">
                {fedNetLiqShortDate
                  ? `${isVi ? 'Cập nhật' : 'Updated'} ${fedNetLiqShortDate}`
                  : isVi
                  ? 'Đồng bộ D1'
                  : 'D1 Cache'}
              </span>
            </div>
          </div>

          {fredMacro && (
            <div className="min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
              <span
                title="US10Y (DGS10)"
                className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
              >
                US10Y (DGS10)
              </span>
              <strong
                title={`US10Y: ${fredMacro.us10yYieldPct.toFixed(2)}%`}
                className="text-lg font-semibold leading-tight text-amber-700 dark:text-amber-300 tabular-nums whitespace-nowrap"
              >
                {fredMacro.us10yYieldPct.toFixed(2)}%
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {fredMacro.us10yRealYieldPct != null && (
                  <span className="px-1.5 py-0.5 rounded font-medium bg-amber-500/10 text-amber-700 dark:text-amber-300 whitespace-nowrap">
                    Real {fredMacro.us10yRealYieldPct.toFixed(2)}%
                  </span>
                )}
                {formatShortDateDdMm(fredMacro.us10yDate) && (
                  <span className="text-[var(--text-muted)] whitespace-nowrap">
                    {isVi ? 'Cập nhật' : 'Updated'} {formatShortDateDdMm(fredMacro.us10yDate)}
                  </span>
                )}
              </div>
            </div>
          )}

          {fredMacro && (
            <div
              title={
                isVi
                  ? 'Trade-Weighted Broad USD Index của St. Louis Fed (DTWEXBGS), không phải ICE DXY (~103.9)'
                  : 'St. Louis Fed Trade-Weighted Broad USD Index (DTWEXBGS), distinct from ICE DXY (~103.9)'
              }
              className="min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5"
            >
              <span
                title="Broad USD (DTWEXBGS)"
                className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
              >
                Broad USD (DTWEXBGS)
              </span>
              <strong
                title={`Broad USD DTWEXBGS: ${fredMacro.dxyBroadIndex.toFixed(2)}`}
                className="text-lg font-semibold leading-tight text-[#7C3AED] dark:text-[#C4B5FD] tabular-nums whitespace-nowrap"
              >
                {fredMacro.dxyBroadIndex.toFixed(1)}
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`px-1.5 py-0.5 rounded font-medium whitespace-nowrap ${
                    fredMacro.dxy30dChangePct <= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {fredMacro.dxy30dChangePct >= 0 ? '+' : ''}
                  {fredMacro.dxy30dChangePct.toFixed(1)}% 30D
                </span>
                {formatShortDateDdMm(fredMacro.dxyDate) && (
                  <span className="text-[var(--text-muted)] whitespace-nowrap">
                    {isVi ? 'Cập nhật' : 'Updated'} {formatShortDateDdMm(fredMacro.dxyDate)}
                  </span>
                )}
              </div>
            </div>
          )}

          {fredMacro?.nfci != null && (
            <div
              title={
                isVi
                  ? 'Chỉ số điều kiện tài chính quốc gia Chicago Fed (FRED NFCI) — công khai, thay thế ICE BofA HY OAS (giới hạn nội bộ)'
                  : 'Chicago Fed National Financial Conditions Index (FRED NFCI) — public-license replacement for internal-only ICE BofA HY OAS'
              }
              className="min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5"
            >
              <span
                title="Chicago Fed NFCI (Credit)"
                className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
              >
                Chicago Fed NFCI
              </span>
              <strong
                className={`text-lg font-semibold leading-tight tabular-nums whitespace-nowrap ${
                  fredMacro.nfci >= 0
                    ? 'text-[#DC5757] dark:text-rose-400'
                    : fredMacro.nfci >= -0.2
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-[#16865C] dark:text-emerald-400'
                }`}
              >
                {fredMacro.nfci >= 0 ? '+' : ''}
                {fredMacro.nfci.toFixed(2)}
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="px-1.5 py-0.5 rounded font-medium bg-[var(--bg-card)] text-[var(--text-secondary)] whitespace-nowrap">
                  {fredMacro.nfci >= 0
                    ? isVi
                      ? 'Thắt chặt (>0)'
                      : 'Tight (>0)'
                    : isVi
                    ? 'Nới lỏng (<0)'
                    : 'Loose (<0)'}
                </span>
                {formatShortDateDdMm(fredMacro.nfciDate) && (
                  <span className="text-[var(--text-muted)] whitespace-nowrap">
                    {isVi ? 'Cập nhật' : 'Updated'} {formatShortDateDdMm(fredMacro.nfciDate)}
                  </span>
                )}
              </div>
            </div>
          )}

          {fredMacro?.vixIndex != null && (
            <div
              title={
                isVi
                  ? 'Chỉ số biến động S&P 500 CBOE VIX (FRED VIXCLS) — biến dự báo tail-risk liên thị trường'
                  : 'CBOE S&P 500 Volatility Index (FRED VIXCLS) — cross-asset tail-risk predictor'
              }
              className="min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5"
            >
              <span
                title="CBOE VIX (VIXCLS)"
                className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
              >
                CBOE VIX (VIXCLS)
              </span>
              <strong
                className={`text-lg font-semibold leading-tight tabular-nums whitespace-nowrap ${
                  fredMacro.vixIndex >= 24
                    ? 'text-[#DC5757] dark:text-rose-400'
                    : fredMacro.vixIndex >= 19
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-[#16865C] dark:text-emerald-400'
                }`}
              >
                {fredMacro.vixIndex.toFixed(2)}
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                {fredMacro.vix30dChangePct != null && (
                  <span className="px-1.5 py-0.5 rounded font-medium bg-[var(--bg-card)] text-[var(--text-secondary)] whitespace-nowrap">
                    {fredMacro.vix30dChangePct >= 0 ? '+' : ''}
                    {fredMacro.vix30dChangePct.toFixed(1)}% 30D
                  </span>
                )}
                {formatShortDateDdMm(fredMacro.vixDate) && (
                  <span className="text-[var(--text-muted)] whitespace-nowrap">
                    {isVi ? 'Cập nhật' : 'Updated'} {formatShortDateDdMm(fredMacro.vixDate)}
                  </span>
                )}
              </div>
            </div>
          )}

          {stablecoinLiquidity && stablecoinLiquidity.source === 'defillama_live' && (() => {
            const fredCardCount =
              1 +
              (fredMacro ? 3 : 0) +
              (fredMacro?.nfci != null ? 1 : 0) +
              (fredMacro?.vixIndex != null ? 1 : 0);
            const smSpan = fredCardCount % 2 === 0 ? 'sm:col-span-2' : 'sm:col-span-1';
            const lgSpan =
              fredCardCount % 3 === 0
                ? 'lg:col-span-3'
                : fredCardCount % 3 === 1
                  ? 'lg:col-span-2'
                  : 'lg:col-span-1';
            return (
            <div
              title={
                isVi
                  ? 'Tổng cung Stablecoin toàn cầu (DefiLlama) & đà mở rộng thanh khoản 30 ngày'
                  : 'Global Stablecoin Circulating Supply (DefiLlama) & 30-day crypto liquidity momentum'
              }
              className={`min-w-0 p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5 ${smSpan} ${lgSpan}`}
            >
              <span
                title={isVi ? 'Thanh khoản Stablecoin (DefiLlama)' : 'Global Stablecoin Liquidity (DefiLlama)'}
                className="text-[11px] font-sans font-medium text-[var(--text-muted)] truncate"
              >
                {isVi ? 'Thanh khoản Stablecoin (DefiLlama)' : 'Global Stablecoin Liquidity (DefiLlama)'}
              </span>
              <strong
                className={`text-lg font-semibold leading-tight tabular-nums whitespace-nowrap ${
                  stablecoinLiquidity.change30dPct >= 1.5
                    ? 'text-[#16865C] dark:text-emerald-400'
                    : stablecoinLiquidity.change30dPct <= -1
                    ? 'text-[#DC5757] dark:text-rose-400'
                    : 'text-[var(--text-primary)]'
                }`}
              >
                ${stablecoinLiquidity.totalSupplyBillionsUsd.toFixed(1)}B
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span
                  className={`px-1.5 py-0.5 rounded font-medium whitespace-nowrap ${
                    stablecoinLiquidity.change30dPct >= 0
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {stablecoinLiquidity.change30dPct >= 0 ? '+' : ''}
                  {stablecoinLiquidity.change30dPct.toFixed(2)}% 30D
                </span>
                <span className="text-[var(--text-muted)] whitespace-nowrap">
                  DefiLlama Live
                </span>
              </div>
            </div>
            );
          })()}
        </div>
      )}

      {/* 4 High-Level Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 my-5">
        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? 'Tổng M2 G4 (Snapshot 11/2026)' : 'G4 Global M2 (Snapshot)'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <Layers className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" aria-hidden="true" />
            <span className="truncate">{isVi ? 'Tổng M2 G4 (11/2026)' : 'G4 Global M2'}</span>
          </span>
          <div
            title={`$${totalGlobalM2T}T`}
            className="text-lg font-semibold font-mono tracking-tight text-[var(--text-primary)] tabular-nums whitespace-nowrap"
          >
            ${totalGlobalM2T}T
          </div>
          <span className="text-[11px] text-[#7C3AED] dark:text-[#C4B5FD] font-mono font-medium whitespace-nowrap">
            Fed + PBoC + ECB + BoJ
          </span>
        </div>

        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isFredLive ? 'US M2 YoY (FRED Live)' : isVi ? 'Tốc độ tăng M2 YoY' : 'M2 YoY Growth'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <TrendingUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {isFredLive ? 'US M2 YoY (FRED)' : isVi ? 'Tăng trưởng M2 YoY' : 'M2 YoY Growth'}
            </span>
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-lg font-semibold font-mono tracking-tight text-emerald-700 dark:text-emerald-300 tabular-nums whitespace-nowrap">
              {(isFredLive && fredMacro ? fredMacro.usM2YoYPct : CURRENT_GLOBAL_M2_STATS.yoyGrowthPct) >= 0 ? '+' : ''}
              {(isFredLive && fredMacro ? fredMacro.usM2YoYPct : CURRENT_GLOBAL_M2_STATS.yoyGrowthPct).toFixed(1)}%
            </span>
            <ArrowUpRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
            {isFredLive && fredMacro ? (
              <>
                <span className="text-amber-700 dark:text-amber-300 font-medium whitespace-nowrap">
                  M2SL ${(fredMacro.usM2Billions / 1000).toFixed(2)}T
                </span>
                {formatShortDateDdMm(fredMacro.usM2Date) && (
                  <span className="text-[var(--text-muted)] whitespace-nowrap">
                    {isVi ? 'Cập nhật' : 'Updated'} {formatShortDateDdMm(fredMacro.usM2Date)}
                  </span>
                )}
              </>
            ) : (
              <span className="text-amber-700 dark:text-amber-300 font-medium whitespace-nowrap">
                {isVi ? 'Tăng chậm · US10Y cao' : 'Modest · US10Y cap'}
              </span>
            )}
          </div>
        </div>

        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? 'Độ trễ dẫn dắt' : 'Lead Horizon'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <Activity className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{isVi ? 'Độ trễ dẫn dắt' : 'Lead Horizon'}</span>
          </span>
          <div className="text-lg font-semibold font-mono tracking-tight text-amber-700 dark:text-amber-300 tabular-nums whitespace-nowrap">
            ~60–90 {isVi ? 'Ngày' : 'Days'}
          </div>
          <span className="text-[11px] text-amber-700 dark:text-amber-300 font-mono font-medium whitespace-nowrap">
            {isVi ? `Tương quan ${CURRENT_GLOBAL_M2_STATS.leadLagCorrelation}` : `${CURRENT_GLOBAL_M2_STATS.leadLagCorrelation} corr`}
          </span>
        </div>

        <div className="min-w-0 p-3.5 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] flex flex-col justify-between gap-1.5">
          <span
            title={isVi ? 'Trạng thái vĩ mô' : 'Macro Regime'}
            className="text-[11px] font-medium text-[var(--text-muted)] flex items-center gap-1.5 min-w-0"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span className="truncate">{isVi ? 'Trạng thái vĩ mô' : 'Macro Regime'}</span>
          </span>
          <div
            className={`text-base font-semibold font-mono tracking-tight truncate ${
              fredMacro?.macroStressRegime === 'RISK_OFF_SHOCK'
                ? 'text-[#DC5757] dark:text-rose-400'
                : fredMacro?.macroStressRegime === 'LIQUIDITY_TAILWIND'
                ? 'text-[#16865C] dark:text-emerald-400'
                : fredMacro?.macroStressRegime === 'NEUTRAL_BALANCED'
                ? 'text-[#2563EB] dark:text-blue-400'
                : 'text-amber-700 dark:text-amber-300'
            }`}
            title={
              fredMacro?.macroStressRegime === 'RISK_OFF_SHOCK'
                ? isVi
                  ? 'CẢNH BÁO RISK-OFF (VIX CAO)'
                  : 'CROSS-ASSET RISK-OFF'
                : fredMacro?.macroStressRegime === 'LIQUIDITY_TAILWIND'
                ? isVi
                  ? 'BƠM THANH KHOẢN THUẬN LỢI'
                  : 'LIQUIDITY TAILWIND'
                : fredMacro?.macroStressRegime === 'NEUTRAL_BALANCED'
                ? isVi
                  ? 'TRUNG TÍNH CÂN BẰNG'
                  : 'NEUTRAL BALANCED'
                : isVi
                ? 'THẮT CHẶT / THẬN TRỌNG'
                : 'TIGHTENING WATCH'
            }
          >
            {fredMacro?.macroStressRegime === 'RISK_OFF_SHOCK'
              ? isVi
                ? 'RISK-OFF (VIX CAO)'
                : 'RISK-OFF SHOCK'
              : fredMacro?.macroStressRegime === 'LIQUIDITY_TAILWIND'
              ? isVi
                ? 'THUẬN LỢI MỞ RỘNG'
                : 'LIQUIDITY TAILWIND'
              : fredMacro?.macroStressRegime === 'NEUTRAL_BALANCED'
              ? isVi
                ? 'TRUNG TÍNH'
                : 'NEUTRAL BALANCED'
              : isVi
              ? 'THẬN TRỌNG'
              : 'TIGHTENING WATCH'}
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-[var(--text-muted)] font-mono font-medium">
            {fredMacro ? (
              <>
                <span className="whitespace-nowrap">USD {fredMacro.dxyBroadIndex.toFixed(1)}</span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">10Y {fredMacro.us10yYieldPct.toFixed(2)}%</span>
                {fredMacro.vixIndex != null && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="whitespace-nowrap">VIX {fredMacro.vixIndex.toFixed(2)}</span>
                  </>
                )}
              </>
            ) : (
              <>
                <span className="whitespace-nowrap">
                  DXY ~{CURRENT_GLOBAL_M2_STATS.macroConstraints.dxyIndex}
                </span>
                <span aria-hidden="true">·</span>
                <span className="whitespace-nowrap">
                  10Y {CURRENT_GLOBAL_M2_STATS.macroConstraints.us10yRealYield}%
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Dual-Axis SVG Chart */}
      <div className="rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] p-4 sm:p-5 relative">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
          <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
            {usingLiveFredChart
              ? isVi
                ? `US M2SL Live (FRED ${seriesWithLive.length}M) vs Giá BTC ($)`
                : `Live FRED US M2SL (${seriesWithLive.length}M YoY%) vs BTC ($)`
              : isVi
              ? 'Tương quan M2 G4 Benchmark (%) vs Giá BTC ($)'
              : 'G4 M2 Benchmark YoY (%) vs BTC Price'}
          </span>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            {fredLiveM2Series.length >= 6 && (
              <div className="inline-flex rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => {
                    setChartSeriesMode('fred_us_live');
                    setSelectedPointIndex(fredLiveM2Series.length - 1);
                  }}
                  className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                    usingLiveFredChart
                      ? 'bg-[#7C3AED] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  US M2 FRED Live
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChartSeriesMode('g4_benchmark');
                    setSelectedPointIndex(GLOBAL_M2_SERIES.length - 1);
                  }}
                  className={`px-2 py-0.5 rounded font-bold cursor-pointer ${
                    !usingLiveFredChart
                      ? 'bg-[#7C3AED] text-white'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  G4 Benchmark
                </button>
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-1 bg-[#7C3AED] rounded-full" aria-hidden="true" />
              <span className="text-[var(--text-secondary)] text-[11px]">M2 YoY (%)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-1 bg-amber-500 rounded-full" aria-hidden="true" />
              <span className="text-[var(--text-secondary)] text-[11px]">BTC Price ($)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/20 border border-emerald-500/40" aria-hidden="true" />
              <span className="text-[var(--text-muted)] text-[10px]">
                {isVi ? 'Bơm tiền (>0%)' : 'Expansion (>0%)'}
              </span>
            </div>
          </div>
        </div>

        <p className="sm:hidden text-[10px] font-mono text-[var(--text-muted)] text-right mb-1.5">
          ↔ {isVi ? 'Vuốt ngang để xem toàn chuỗi' : 'Swipe horizontally for full series'}
        </p>

        <div className="relative w-full overflow-x-auto pb-1">
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-auto min-w-[560px] select-none"
            aria-label={isVi ? 'Biểu đồ tương quan M2 và Bitcoin' : 'Global M2 vs Bitcoin chart'}
            role="img"
            onMouseMove={(e) => {
              if (pointsCount <= 1) {
                setHoverIdx(0);
                return;
              }
              const rect = e.currentTarget.getBoundingClientRect();
              if (rect.width <= 0) return;
              const viewX = ((e.clientX - rect.left) / rect.width) * svgWidth;
              const ratio = Math.max(0, Math.min(1, (viewX - paddingX) / Math.max(1, chartW)));
              setHoverIdx(Math.round(ratio * (pointsCount - 1)));
            }}
            onMouseLeave={() => setHoverIdx(null)}
          >
            <rect
              x={paddingX}
              y={paddingTop}
              width={chartW}
              height={zeroYoYY - paddingTop}
              fill="rgba(16, 185, 129, 0.06)"
            />
            <rect
              x={paddingX}
              y={zeroYoYY}
              width={chartW}
              height={paddingTop + chartH - zeroYoYY}
              fill="rgba(244, 63, 94, 0.06)"
            />

            <line
              x1={paddingX}
              y1={zeroYoYY}
              x2={paddingX + chartW}
              y2={zeroYoYY}
              stroke="var(--border-subtle)"
              strokeDasharray="4 4"
              strokeWidth="1.5"
            />
            <text
              x={paddingX - 6}
              y={zeroYoYY + 3}
              fill="var(--text-muted)"
              fontSize="9"
              textAnchor="end"
              fontFamily="monospace"
            >
              0%
            </text>

            <text x={paddingX - 6} y={getYoYY(20) + 3} fill="#7C3AED" fontSize="9" textAnchor="end" fontFamily="monospace">
              +20%
            </text>
            <text x={paddingX - 6} y={getYoYY(10) + 3} fill="#7C3AED" fontSize="9" textAnchor="end" fontFamily="monospace">
              +10%
            </text>
            <text x={paddingX - 6} y={getYoYY(-5) + 3} fill="#F43F5E" fontSize="9" textAnchor="end" fontFamily="monospace">
              -5%
            </text>

            {maxPrice >= 115000 && (
              <text x={paddingX + chartW + 6} y={getPriceY(120000) + 3} fill="#D97706" fontSize="9" textAnchor="start" fontFamily="monospace">
                $120k
              </text>
            )}
            <text x={paddingX + chartW + 6} y={getPriceY(80000) + 3} fill="#D97706" fontSize="9" textAnchor="start" fontFamily="monospace">
              $80k
            </text>
            <text x={paddingX + chartW + 6} y={getPriceY(40000) + 3} fill="#D97706" fontSize="9" textAnchor="start" fontFamily="monospace">
              $40k
            </text>
            <text x={paddingX + chartW + 6} y={getPriceY(10000) + 3} fill="#D97706" fontSize="9" textAnchor="start" fontFamily="monospace">
              $10k
            </text>

            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#7C3AED" stopOpacity="0.38" />
                <stop offset="100%" stopColor="#7C3AED" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            <polygon
              points={`${paddingX},${zeroYoYY} ${yoyPoints} ${paddingX + chartW},${zeroYoYY}`}
              fill={`url(#${gradientId})`}
              opacity="0.35"
            />

            <polyline
              fill="none"
              stroke="#7C3AED"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={yoyPoints}
            />

            <polyline
              fill="none"
              stroke="#D97706"
              strokeWidth="2"
              strokeDasharray="2 1"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={pricePoints}
            />

            {seriesWithLive.map((pt, i) => {
              const cx = getX(i);
              const cyYoY = getYoYY(pt.m2YoYGrowth);
              const isSelected = i === activeDisplayIdx;
              const tickStep = Math.max(2, Math.ceil(pointsCount / 8));
              const lastTickX = getX(pointsCount - 1);
              const showTick =
                i === 0 ||
                i === pointsCount - 1 ||
                (i % tickStep === 0 && lastTickX - cx >= 58);
              return (
                <g
                  key={pt.date}
                  tabIndex={0}
                  role="button"
                  aria-label={`${pt.date}: M2 YoY ${pt.m2YoYGrowth}%, BTC $${pt.btcPrice.toLocaleString('en-US')}`}
                  className="cursor-pointer focus:outline-none"
                  onMouseEnter={() => setHoverIdx(i)}
                  onClick={() => setSelectedPointIndex(i)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedPointIndex(i);
                    }
                  }}
                >
                  <rect
                    x={cx - 14}
                    y={paddingTop}
                    width={28}
                    height={chartH}
                    fill="transparent"
                  />
                  {isSelected && (
                    <line
                      x1={cx}
                      y1={paddingTop}
                      x2={cx}
                      y2={paddingTop + chartH}
                      stroke="#7C3AED"
                      strokeWidth="1.5"
                      strokeDasharray="2 2"
                    />
                  )}
                  <circle
                    cx={cx}
                    cy={cyYoY}
                    r={isSelected ? 5.5 : 3}
                    fill={isSelected ? 'var(--bg-surface)' : '#7C3AED'}
                    stroke={isSelected ? '#7C3AED' : 'var(--bg-surface)'}
                    strokeWidth="2"
                  />
                  {showTick && (
                    <text
                      x={cx}
                      y={svgHeight - 12}
                      fill="var(--text-muted)"
                      fontSize="9"
                      textAnchor="middle"
                      fontFamily="monospace"
                    >
                      {pt.date}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {hoverIdx !== null && seriesWithLive[activeDisplayIdx] && (
            <div
              data-testid="m2-floating-tooltip"
              className="pointer-events-none absolute z-20 min-w-[175px] max-w-[230px] rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 px-2.5 py-2 text-[10.5px] font-mono shadow-lg backdrop-blur-sm space-y-1"
              style={(() => {
                const pt = seriesWithLive[activeDisplayIdx];
                const xPct = (getX(activeDisplayIdx) / svgWidth) * 100;
                const yPct = (getYoYY(pt.m2YoYGrowth) / svgHeight) * 100;
                return {
                  ...(xPct > 62
                    ? { right: `${Math.max(3, 100 - xPct + 2).toFixed(1)}%` }
                    : { left: `${Math.min(72, Math.max(4, xPct + 2)).toFixed(1)}%` }),
                  top: `${Math.max(6, Math.min(54, yPct - 10)).toFixed(1)}%`,
                };
              })()}
            >
              <div className="font-bold text-[var(--text-primary)] border-b border-[var(--border-subtle)] pb-0.5">
                {seriesWithLive[activeDisplayIdx].date}
              </div>
              <div className="flex justify-between gap-2 text-[#7C3AED] dark:text-[#C4B5FD] font-bold">
                <span>M2 YoY</span>
                <span>
                  {seriesWithLive[activeDisplayIdx].m2YoYGrowth > 0
                    ? `+${seriesWithLive[activeDisplayIdx].m2YoYGrowth}%`
                    : `${seriesWithLive[activeDisplayIdx].m2YoYGrowth}%`}
                </span>
              </div>
              <div className="flex justify-between gap-2 text-amber-700 dark:text-amber-300 font-bold">
                <span>BTC Spot</span>
                <span>${seriesWithLive[activeDisplayIdx].btcPrice.toLocaleString('en-US')}</span>
              </div>
            </div>
          )}
        </div>

        {/* Selected Data Point Detail Strip */}
        <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[var(--bg-surface)] p-3 rounded-xl border border-[var(--border-card)]">
          <div className="flex flex-wrap items-center gap-3">
            <div className="px-2.5 py-1 rounded-lg bg-purple-500/12 border border-purple-500/25 text-[#7C3AED] dark:text-[#C4B5FD] font-mono text-xs font-semibold flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
              {activePoint.date}
            </div>
            <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
              <span className="text-[var(--text-secondary)]">
                M2: <strong className="text-[var(--text-primary)]">${activePoint.m2TrillionsUSD}T</strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                YoY:{' '}
                <strong
                  className={
                    activePoint.m2YoYGrowth >= 0
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-rose-700 dark:text-rose-300'
                  }
                >
                  {activePoint.m2YoYGrowth > 0
                    ? `+${activePoint.m2YoYGrowth}%`
                    : `${activePoint.m2YoYGrowth}%`}
                </strong>
              </span>
              <span className="text-[var(--text-secondary)]">
                BTC:{' '}
                <strong className="text-amber-700 dark:text-amber-300">
                  ${activePoint.btcPrice.toLocaleString('en-US')}
                </strong>
              </span>
            </div>
          </div>
          <div className="text-xs text-[var(--text-muted)] italic flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0" aria-hidden="true" />
            <span>{activePoint.leadSignal}</span>
          </div>
        </div>
      </div>

      {/* Central Bank Breakdown Grid */}
      <div className="mt-5">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] mb-3 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-[#7C3AED] dark:text-[#C4B5FD]" aria-hidden="true" />
          <span>
            {isVi
              ? `Phân rã cung tiền M2 toàn cầu ($${totalGlobalM2T}T)`
              : `Global M2 Breakdown ($${totalGlobalM2T}T Total)`}
          </span>
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-2.5">
          {dynamicBreakdown.map((cb) => {
            const pct = ((cb.m2EqUSDTrillions / Math.max(1, totalGlobalM2T)) * 100).toFixed(1);
            return (
              <div
                key={cb.bank}
                className="p-3 rounded-xl bg-[var(--bg-elevated)] border border-[var(--border-card)] hover:border-purple-500/35 transition-colors"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-bold text-[var(--text-primary)]">{cb.bank}</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                      cb.trend === 'UP'
                        ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-card)]'
                    }`}
                  >
                    {cb.trend === 'UP' ? '↗ Nới lỏng' : '→ Ổn định'}
                  </span>
                </div>
                <div className="mt-1.5 font-mono text-[13px] font-bold text-[var(--text-primary)] flex flex-wrap items-baseline justify-between gap-x-1 gap-y-0.5 tabular-nums">
                  <span className="whitespace-nowrap">
                    ~${cb.m2EqUSDTrillions}T
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)] font-medium shrink-0">{pct}%</span>
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-muted)] leading-snug">
                  {cb.status}
                </p>
              </div>
            );
          })}
        </div>
      </div>

      {/* Macro Insight Box */}
      <div className="mt-5 p-4 rounded-2xl bg-purple-500/10 border border-purple-500/25 text-xs text-[var(--text-primary)] leading-relaxed flex items-start gap-3">
        <Info className="w-5 h-5 text-[#7C3AED] dark:text-[#C4B5FD] shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <strong className="text-[#7C3AED] dark:text-[#C4B5FD] font-semibold block mb-0.5">
            {isVi
              ? 'Quy luật vĩ mô: Bitcoin hấp thụ xung lực thanh khoản toàn cầu'
              : 'Macro Law: Bitcoin as the High-Beta Global Liquidity Sponge'}
          </strong>
          <p className="text-[var(--text-secondary)]">
            {isVi
              ? 'Qua nhiều chu kỳ, giá Bitcoin phản ứng nhạy nhất với tốc độ tăng trưởng cung tiền M2 toàn cầu và điều kiện tài chính thực. Khi M2 YoY mở rộng mạnh, dòng vốn rủi ro thường theo sau với độ trễ trung bình 60–90 ngày.'
              : 'Across historical cycles, Bitcoin pricing tracks global central bank liquidity impulses most closely. Sustained positive M2 YoY expansion typically precedes risk-asset repricing with a 60–90 day lag.'}
          </p>
        </div>
      </div>
    </section>
  );
};

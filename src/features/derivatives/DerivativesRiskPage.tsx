import { useCanonicalSnapshot } from '../../lib/useCanonicalSnapshot';
import { CanonicalLevels } from '../../shared/ui/CanonicalLevels';
import { useObservationClock } from '../../shared/ui/SourceSummary';
import { DEFAULT_MAX_AGE_MS } from '../../domain/quant/dataContractGuards';
import { freshLevel } from '../../domain/quant/canonicalSnapshot';
import { venueFunding } from './venueFunding';
import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Flame, RefreshCw, ShieldAlert, Sliders, Sparkles } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { selectUnifiedMetrics } from '../../lib/metricsSelector';
import { formatRelativeLatestTag } from '../../lib/formatters';
import {
  formatDivergenceCodeLabel,
  formatFreshnessStatusLabel,
} from '../../lib/derivativesCopy';
import {
  computeHeatmapIntensityIndex,
  evaluateCrowdedLongRisk,
  hasOrderbookWallConfluence,
  normalizeLeveragePercentileDelta,
  resolveVenueCategory,
  type OiVenueCategoryTab,
} from '../../domain/quant/derivativesViewHelpers';
import { calculateInstitutionalCommandDesk } from '../../domain/quant/quantEngine';
import {
  fetchInstitutionalDerivatives,
  InstitutionalDerivativesResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import { RiskAnalyticsPanel } from '../../components/research/institutional/RiskAnalyticsPanel';
import { OptionsStrikeWallChart } from '../../components/derivatives/OptionsStrikeWallChart';
import {
  MetricKpiCard,
  PlainGuideBanner,
  SectionCard,
  SignalTone,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';

export const DerivativesRiskPage: React.FC = () => {
  const locale = useTerminalStore((s) => s.locale);
  const currency = useTerminalStore((s) => s.currency);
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
  const institutionalDerivatives = useTerminalStore((s) => s.institutionalDerivatives);
  const setInstitutionalDerivatives = useTerminalStore((s) => s.setInstitutionalDerivatives);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const portfolioSummary = useTerminalStore((s) => s.portfolioSummary);
  const orderbookDepth = useTerminalStore((s) => s.orderbookDepth);
  const fetchOrderbookLiquidity = useTerminalStore((s) => s.fetchOrderbookLiquidity);
  const openAiWithContext = useTerminalStore((s) => s.openAiWithContext);

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';

  const derivData = institutionalDerivatives;
  const [loading, setLoading] = useState(false);
  const [shockPct, setShockPct] = useState<number>(-25);
  const [selectedBinIdx, setSelectedBinIdx] = useState<number | null>(null);
  const [hoveredBinIdx, setHoveredBinIdx] = useState<number | null>(null);
  const [oiTab, setOiTab] = useState<OiVenueCategoryTab>('all');
  const [minIntensity, setMinIntensity] = useState<number>(0);
  const [maxIntensity, setMaxIntensity] = useState<number>(100);

  const loadDerivatives = async () => {
    setLoading(true);
    const res = await fetchInstitutionalDerivatives('live');
    if (res) setInstitutionalDerivatives(res);
    setLoading(false);
  };

  useEffect(() => {
    if (!institutionalDerivatives) {
      void loadDerivatives();
    }
    if (!orderbookDepth?.largestBidWallPrice) {
      void fetchOrderbookLiquidity();
    }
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

  // Live Interactive Crash / Rally Stress Simulator (normalize decimal impliedVolDvol to % for UI, pass decimal back to engine)
  const rawImpliedVol = unified.institutionalInput.impliedVolDvol;
  const baseDvolPct = rawImpliedVol <= 2.5 ? rawImpliedVol * 100 : rawImpliedVol;
  const snapshot = useCanonicalSnapshot();
  const now = useObservationClock();
  const rp = freshLevel(snapshot,'realized',now,'USD');
  const tmm = freshLevel(snapshot,'tmm',now,'USD');
  const spotUsd = snapshot?.spot && now - Date.parse(snapshot.spot.asOf) <= DEFAULT_MAX_AGE_MS.spot
    ? snapshot.spot.value : null;
  const stressPreview = useMemo(() => {
    const shockedSpot = spotUsd ? Math.max(12000, Math.round(spotUsd * (1 + shockPct / 100))) : null;
    const shockedDvol = Math.min(
      130,
      Math.max(25, baseDvolPct + (shockPct < 0 ? Math.abs(shockPct) * 0.65 : -shockPct * 0.2))
    );
    // Scenario only. Missing current cost bases do not suppress the independent price shock.
    const desk = rp && tmm && shockedSpot ? calculateInstitutionalCommandDesk({
      ...unified.institutionalInput,
      spotPrice: shockedSpot,
      mvrv: Number((shockedSpot / Math.max(1000,rp)).toFixed(2)),
      avivRatio: Number((shockedSpot / Math.max(1000,tmm)).toFixed(2)),
      impliedVolDvol: shockedDvol / 100,
    }) : null;
    const basePortfolioUsd =
      portfolioSummary?.currentValueUsd && portfolioSummary.currentValueUsd > 0
        ? portfolioSummary.currentValueUsd
        : 10000;
    const shockedPortfolioUsd = Math.round(basePortfolioUsd * (1 + shockPct / 100));
    return {
      shockedSpot,
      shockedDvol: Number(shockedDvol.toFixed(1)),
      desk,
      basePortfolioUsd: Math.round(basePortfolioUsd),
      shockedPortfolioUsd,
      deltaPortfolioUsd: shockedPortfolioUsd - Math.round(basePortfolioUsd),
    };
  }, [unified, baseDvolPct, shockPct, portfolioSummary, rp, tmm, spotUsd]);

  const funding = venueFunding(derivData);
  const funding8h = funding.mean;
  const oiBillions =
    derivData?.summary?.aggregated_oi_usd != null
      ? derivData.summary.aggregated_oi_usd / 1e9
      : null;
  const surface = derivData?.options_surface?.freshness_status === 'live' ? derivData.options_surface : null;
  const atmIv = surface?.atm_observed && surface.atm_iv_pct != null && Number.isFinite(surface.atm_iv_pct) && surface.atm_iv_pct > 0 ? surface.atm_iv_pct : null;
  const skew = surface?.skew_observed ? surface.put_call_25d_skew_pct : null;
  const skewLabel = Number.isFinite(skew) ? skew!.toFixed(1) + '%' : '—';
  const putCall = derivData?.options_surface?.put_call_oi_ratio ?? deribitOptions?.putCallOiRatio ?? null;
  const maxPain = derivData?.options_surface?.max_pain_usd ?? deribitOptions?.maxPainStrikeUsd ?? 0;
  const ivTermSlope =
    derivData?.options_surface?.iv_term_slope_7d_30d_pct ??
    deribitOptions?.ivTermSlope7d30dPct ??
    null;
  const butterfly25d =
    derivData?.options_surface?.butterfly_25d_pct ?? deribitOptions?.butterfly25dPct ?? null;
  const termRegime =
    derivData?.options_surface?.term_structure_regime ??
    deribitOptions?.termStructureRegime ??
    'UNAVAILABLE';
  const dvolIndex = surface?.source === 'deribit_public_v2' && surface.dvol_observed && surface.dvol_index != null && Number.isFinite(surface.dvol_index) &&
    surface.dvol_index > 0 ? surface.dvol_index : null;
  const ivLabel = atmIv == null ? '—' : atmIv.toFixed(1) + '%';
  const dvolLabel = dvolIndex == null ? '—' : dvolIndex.toFixed(1) + '%';
  const longShortRatio = derivData?.summary?.long_short_ratio ?? null;
  const crowdedLongEval = useMemo(
    () =>
      evaluateCrowdedLongRisk({
        longShortRatio,
        atmIvPct: atmIv,
        dvolPct: dvolIndex,
        isVi,
      }),
    [longShortRatio, atmIv, dvolIndex, isVi]
  );
  const heatmapLatestTag = formatRelativeLatestTag(derivData?.ingested_at ?? null, isVi);

  const fundingTone: SignalTone =
    funding8h == null ? 'neutral' : funding8h > 0.03 ? 'negative' : funding8h < 0 ? 'positive' : 'info';
  const p2pRate = unified.p2pRate || 25850;
  const fmtCurrency = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  return (
    <div className="space-y-6" data-testid="derivatives-risk-page">
      <div className="audit-note" data-testid="derivatives-sources">
        <strong>{isVi ? 'Funding 8 giờ · trung bình đều' : '8h funding · equal weight'} · {funding.included.length}/{funding.total}</strong>
        <p>{funding.included.join(', ') || '—'} · {isVi ? 'Worker nhận' : 'Ingested'} {derivData?.ingested_at ?? '—'}</p>
        {isVi ? 'Chỉ tính sàn gắn live và có số liệu. Chưa rõ giờ quan sát từng sàn. OI có thể gồm nguồn trễ.' : 'Only live-labelled venues with funding. Venue timestamps unavailable. Tracked OI can include delayed values.'}
      </div>

      {/* Row 1: 4 Derivatives KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricKpiCard
          label={isVi ? 'Phí Giữ Đòn Bẩy (Funding 8h)' : 'Perpetual Funding (8H)'}
          value={funding8h == null ? '—' : funding8h.toFixed(4) + '%'}
          tone={fundingTone}
          badgeText={funding8h == null ? (isVi ? 'Thiếu dữ liệu' : 'Missing') : '8h'}
          plainExplanation={isVi ? 'Độ dài kỳ phí khác thời điểm nhận. Không thay số liệu thiếu bằng 0.' : 'The rate interval differs from its receipt time. Missing rates are excluded.'}
          defaultOpenTechnical={isPro}
          technicalDetails={<div>{isVi ? 'Quy năm đơn' : 'Simple annualization'} · {funding8h == null ? '—' : (funding8h * 3 * 365).toFixed(1) + '%'}</div>}
        />

        <MetricKpiCard
          label={isVi ? 'OI Toàn Thị Trường Theo Dõi (Tracked OI)' : 'Global Tracked Open Interest'}
          value={oiBillions != null ? `$${oiBillions.toFixed(2)}B` : '—'}
          delta={(() => {
            if (oiBillions == null) return undefined;
            const oiBtcK =
              derivData?.summary?.aggregated_oi_btc != null
                ? derivData.summary.aggregated_oi_btc / 1000
                : unified.livePrice > 1000
                ? (oiBillions * 1e9) / unified.livePrice / 1000
                : null;
            const chg24h = derivData?.summary?.oi_change_24h_pct ?? null;
            const btcText = oiBtcK != null ? `${oiBtcK.toFixed(1)}K BTC` : '';
            const chgText =
              chg24h != null ? ` (${chg24h >= 0 ? '+' : ''}${chg24h.toFixed(1)}% 24h)` : '';
            return btcText ? `${btcText}${chgText}` : undefined;
          })()}
          tone={
            oiBillions == null
              ? 'neutral'
              : (derivData?.summary?.degraded_venues?.length ?? 0) > 0
              ? 'warning'
              : 'info'
          }
          observedAtUtc={derivData?.ingested_at ?? null}
          badgeText={(() => {
            if (oiBillions == null) {
              return derivData == null
                ? isVi
                  ? 'Đang Tải'
                  : 'Loading'
                : isVi
                ? 'Tạm Khuyết Dữ Liệu'
                : 'Unavailable';
            }
            const exchangeList = derivData?.exchanges ?? [];
            const liveCount =
              derivData?.summary?.tracked_venues_count ??
              exchangeList.filter(
                (ex) => (ex.status === 'live' || ex.status === 'delayed') && ex.open_interest_usd != null && ex.open_interest_usd > 0
              ).length;
            const totalCount =
              derivData?.summary?.total_venues_count ??
              (exchangeList.length > 0 ? exchangeList.length : liveCount);
            if (liveCount > 0 && totalCount >= liveCount) {
              return isVi ? `${liveCount}/${totalCount} sàn Live` : `${liveCount}/${totalCount} Venues Live`;
            }
            return isVi ? 'Đa Sàn Live' : 'Multi-Venue Live';
          })()}
          badgeTooltip={(() => {
            const degradedList =
              derivData?.summary?.degraded_venues ??
              (derivData?.exchanges ?? [])
                .filter(
                  (ex) => (ex.status !== 'live' && ex.status !== 'delayed') || ex.open_interest_usd == null || ex.open_interest_usd <= 0
                )
                .map((ex) => ({ exchange: ex.exchange, status: ex.status }));
            if (degradedList.length > 0) {
              const formatted = degradedList
                .map(
                  (v) =>
                    `${v.exchange} (${
                      v.status === 'maintenance_geo' || v.status === 'geo_blocked'
                        ? isVi
                          ? 'geo-block'
                          : 'geo-blocked'
                        : v.status
                    })`
                )
                .join(', ');
              return isVi
                ? `Cô lập ${degradedList.length} sàn lỗi/geo-block khỏi mẫu số trung bình: ${formatted}`
                : `Isolated ${degradedList.length} degraded/geo-blocked venue(s) from mean denominator: ${formatted}`;
            }
            const totalCount =
              derivData?.summary?.total_venues_count ?? derivData?.exchanges?.length ?? 0;
            return totalCount > 0
              ? isVi
                ? `Toàn bộ ${totalCount}/${totalCount} sàn đang kết nối Live và tham gia mẫu số bình quân.`
                : `All ${totalCount}/${totalCount} venues reporting Live and included in mean averages.`
              : undefined;
          })()}
          secondaryBadge={
            crowdedLongEval.badgeText
              ? {
                  text: crowdedLongEval.badgeText,
                  tone: crowdedLongEval.badgeTone,
                  tooltip: crowdedLongEval.warningLine ?? undefined,
                }
              : null
          }
          warningNote={crowdedLongEval.warningLine}
          plainExplanation={
            isVi
              ? derivData?.summary?.oi_coverage_note_vi ||
                'Tổng OI hợp nhất từ các sàn công khai lớn (Binance Futures, CME Bitcoin Futures, Bybit, OKX, Bitget, Gate.io, Hyperliquid, Deribit...).'
              : derivData?.summary?.oi_coverage_note_en ||
                'Consolidated live Open Interest across Binance Futures, CME Bitcoin Futures, Bybit, OKX, Bitget, Gate.io, Hyperliquid & Deribit.'
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>
                Long/Short Ratio (1H):{' '}
                <span
                  className={
                    crowdedLongEval.isCrowdedLong
                      ? 'font-bold text-[#D97706] dark:text-amber-300'
                      : undefined
                  }
                >
                  {longShortRatio != null ? `${longShortRatio.toFixed(2)}x` : '--'}
                  {crowdedLongEval.isCrowdedLong ? ' (Crowded Long > 2.0x)' : ''}
                </span>
              </div>
              <div>
                {isVi ? 'Mẫu Thanh Lý OKX' : 'OKX Liq Sample'} (
                {derivData?.liquidations_24h?.window_hours
                  ? `~${derivData.liquidations_24h.window_hours}h · ${derivData.liquidations_24h.order_count ?? 0} ${isVi ? 'lệnh' : 'fills'}`
                  : formatFreshnessStatusLabel(derivData?.liquidations_24h?.freshness_status, isVi)}
                ):{' '}
                {derivData?.liquidations_24h?.total_liq_24h_usd != null
                  ? `$${(derivData.liquidations_24h.total_liq_24h_usd / 1e6).toFixed(2)}M (Long $${Math.round((derivData.liquidations_24h.long_liq_24h_usd ?? 0) / 1e3).toLocaleString('en-US')}K / Short $${Math.round((derivData.liquidations_24h.short_liq_24h_usd ?? 0) / 1e3).toLocaleString('en-US')}K)`
                  : '--'}
              </div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? 'ATM IV 30D Quyền Chọn (vs DVOL)' : 'Options 30D ATM IV (vs DVOL)'}
          value={ivLabel}
          delta={`DVOL ${dvolLabel} · 25Δ Skew ${skewLabel}`}
          tone={atmIv == null ? 'neutral' : termRegime === 'INVERTED_STRESS' ? 'negative' : atmIv > 70 ? 'warning' : 'info'}
          observedAtUtc={derivData?.options_surface?.fetched_at_utc ?? derivData?.ingested_at ?? null}
          badgeText={
            atmIv == null ? (isVi ? 'Thiếu dữ liệu' : 'Unavailable') :
            termRegime === 'INVERTED_STRESS'
              ? isVi
                ? 'Đảo ngược IV (Stress)'
                : 'Inverted IV (Stress)'
              : atmIv > 70
              ? isVi
                ? 'Sợ hãi cao'
                : 'Elevated IV'
              : isVi
              ? 'Ổn định'
              : 'Normal IV'
          }
          plainExplanation={
            atmIv == null || dvolIndex == null
              ? (isVi ? 'Chưa đủ IV và DVOL để so sánh.' : 'Missing IV or DVOL for comparison.') : isVi
              ? `ATM IV 30D (${ivLabel}) đo quyền chọn ngang giá tại Spot (biên độ 30D ~±${(atmIv / Math.sqrt(12)).toFixed(1)}%), còn Deribit DVOL (${dvolLabel}) phản ánh toàn bề mặt biến động 30 ngày.`
              : `30D ATM IV (${ivLabel}) prices at-the-money strikes (~±${(atmIv / Math.sqrt(12)).toFixed(1)}% 30D range), while Deribit DVOL (${dvolLabel}) captures the full volatility surface.`
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>{surface?.source ?? '—'} · DVOL {dvolLabel} · 25Δ Skew {skewLabel}</div>
              {dvolIndex != null && surface?.dvol_bar_start_ms && <div>DVOL · 1h UTC · {new Date(surface.dvol_bar_start_ms).toISOString()}</div>}
              {atmIv != null && dvolIndex != null && <div>ATM−DVOL {(atmIv - dvolIndex).toFixed(1)}%</div>}
              {ivTermSlope != null && (
                <div>
                  7D−30D Term Slope: {ivTermSlope >= 0 ? '+' : ''}
                  {ivTermSlope.toFixed(1)}% ·{' '}
                  {termRegime === 'INVERTED_STRESS'
                    ? isVi
                      ? 'Đảo ngược'
                      : 'Inverted'
                    : termRegime === 'CONTANGO'
                    ? 'Contango'
                    : isVi
                    ? 'Phẳng'
                    : 'Flat'}
                </div>
              )}
              {butterfly25d != null && (
                <div>
                  25Δ Butterfly (Wing): {butterfly25d >= 0 ? '+' : ''}
                  {butterfly25d.toFixed(1)}%
                </div>
              )}
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? 'Tỷ Lệ Quyền Bán / Mua (Put/Call)' : 'Options Put/Call & Max Pain'}
          value={putCall ? putCall?.toFixed(2) ?? "—" : '—'}
          delta={(() => {
            const optOiBtc = derivData?.options_surface?.total_options_oi_btc ?? 0;
            const optPart =
              optOiBtc > 0
                ? optOiBtc >= 1000
                  ? `OI ${(optOiBtc / 1000).toFixed(1)}K BTC`
                  : `OI ${Math.round(optOiBtc).toLocaleString('en-US')} BTC`
                : '';
            const mpPart = maxPain > 0 ? `Max Pain $${Math.round(maxPain).toLocaleString('en-US')}` : '';
            return [mpPart, optPart].filter(Boolean).join(' · ') || undefined;
          })()}
          tone={putCall == null ? 'neutral' : putCall > 0.9 ? 'warning' : 'positive'}
          observedAtUtc={derivData?.options_surface?.fetched_at_utc ?? derivData?.ingested_at ?? null}
          badgeText={putCall == null ? "—" : putCall > 0.9 ? (isVi ? 'Phòng thủ cao' : 'Defensive') : isVi ? 'Cân bằng' : 'Balanced'}
          plainExplanation={
            isVi
              ? `Tổng Options OI: ${Math.round(derivData?.options_surface?.total_options_oi_btc ?? 0).toLocaleString('en-US')} BTC (${(derivData?.options_surface?.total_contracts ?? 0).toLocaleString('en-US')} hợp đồng). Chỉ số > 0.9 cho thấy lực mua bảo hiểm giảm giá cao.`
              : `Total Options OI: ${Math.round(derivData?.options_surface?.total_options_oi_btc ?? 0).toLocaleString('en-US')} BTC (${(derivData?.options_surface?.total_contracts ?? 0).toLocaleString('en-US')} contracts). Higher Put/Call (> 0.9) reflects heavier downside hedging demand.`
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Max Pain Strike: {maxPain > 0 ? `$${Math.round(maxPain).toLocaleString('en-US')}` : '--'}</div>
              <div>Options OI: {Math.round(derivData?.options_surface?.total_options_oi_btc ?? 0).toLocaleString('en-US')} BTC</div>
            </>
          }
        />
      </div>

      {/* Divergence Scanner Banner */}
      {derivData?.divergence_scanner && (
        <SectionCard
          title={isVi ? 'Bộ Quét Phân Kỳ Giá – Open Interest – Funding' : 'Price – OI – Funding Divergence Scanner'}
          onAskAi={() =>
            openAiWithContext(
              isVi ? 'Bộ Quét Phân Kỳ & Đòn Bẩy Đa Sàn' : 'Price–OI–Funding Divergence & Multi-Venue OI',
              isVi
                ? `Đánh giá trạng thái ${derivData.divergence_scanner.label_vi} (${derivData.divergence_scanner.code}) với Tracked OI ${oiBillions != null ? `$${oiBillions.toFixed(2)}B` : '--'}, Funding 8h ${funding8h == null ? '—' : funding8h.toFixed(4) + '%'}, L/S 1H ${longShortRatio != null ? `${longShortRatio.toFixed(2)}x` : '--'} và IV/DVOL ${ivLabel}/${dvolLabel}. Có rủi ro bẫy Crowded Long / quét hai đầu không?`
                : `Evaluate ${derivData.divergence_scanner.label_en} (${derivData.divergence_scanner.code}) given Tracked OI ${oiBillions != null ? `$${oiBillions.toFixed(2)}B` : '--'}, 8H Funding ${funding8h == null ? '—' : funding8h.toFixed(4) + '%'}, 1H L/S ${longShortRatio != null ? `${longShortRatio.toFixed(2)}x` : '--'}, and IV/DVOL ${ivLabel}/${dvolLabel}. Assess two-way sweep or crowded-long trap risk.`,
              isVi
                ? [
                    'Giải thích vì sao L/S cao hoặc IV >= 75% dễ gây quét thanh lý hai đầu dù Funding âm?',
                    'So sánh tỷ trọng OI giữa CEX, Hyperliquid/dYdX và CME Bitcoin Futures hiện tại',
                    'Nếu BTC biến động ±10% trong 48h tới, phe Long hay Short dễ bị ép đóng hơn?',
                  ]
                : [
                    'Why can elevated L/S or IV >= 75% still trigger two-way sweeps during negative funding?',
                    'Break down current OI concentration across CEX, Hyperliquid/dYdX, and CME Futures',
                    'Over a ±10% 48H move, which side faces heavier forced unwinding?',
                  ],
              {
                route: '/derivatives',
                chartTitle: isVi ? 'Bộ Quét Phân Kỳ Giá – OI – Funding' : 'Price-OI-Funding Divergence',
                metricName: isVi ? derivData.divergence_scanner.label_vi : derivData.divergence_scanner.label_en,
                metricValue: `OI ${oiBillions != null ? `$${oiBillions.toFixed(2)}B` : '--'} · Funding ${funding8h == null ? '—' : funding8h.toFixed(4) + '%'}`,
                timeframe: '8H/1H',
              }
            )
          }
          action={
            <button
              type="button"
              onClick={() => void loadDerivatives()}
              className="px-2.5 py-1 rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>{isVi ? 'Cập nhật' : 'Refresh'}</span>
            </button>
          }
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <TrafficLightBadge tone="info">
                  {isVi ? derivData.divergence_scanner.label_vi : derivData.divergence_scanner.label_en}
                </TrafficLightBadge>
                {crowdedLongEval.badgeText && (
                  <TrafficLightBadge tone={crowdedLongEval.badgeTone}>
                    {crowdedLongEval.badgeText}
                  </TrafficLightBadge>
                )}
                {derivData.summary?.post_cascade_oi_reset && (
                  <TrafficLightBadge tone="positive">
                    Leverage Reset · OI{' '}
                    {derivData.summary.oi_change_3d_pct != null
                      ? `${derivData.summary.oi_change_3d_pct.toFixed(1)}%`
                      : ''}{' '}
                    (3D)
                  </TrafficLightBadge>
                )}
                <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {formatDivergenceCodeLabel(derivData.divergence_scanner.code, isVi)}
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {isVi ? derivData.divergence_scanner.detail_vi : derivData.divergence_scanner.detail_en}
              </p>
              {crowdedLongEval.warningLine && (
                <div
                  data-testid="divergence-crowded-warning"
                  className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11.5px] font-medium text-[#B45309] dark:text-amber-300"
                >
                  {crowdedLongEval.warningLine}
                </div>
              )}
            </div>
          </div>

          {derivData.liquidations_24h?.total_liq_24h_usd != null &&
            derivData.liquidations_24h.total_liq_24h_usd > 0 && (() => {
              const total = derivData.liquidations_24h.total_liq_24h_usd!;
              const longUsd = derivData.liquidations_24h.long_liq_24h_usd ?? 0;
              const shortUsd = derivData.liquidations_24h.short_liq_24h_usd ?? 0;
              const longPct = Math.round((longUsd / total) * 100);
              const shortPct = 100 - longPct;
              const winH = derivData.liquidations_24h.window_hours;
              const cnt = derivData.liquidations_24h.order_count;
              return (
                <div className="mt-4 pt-3 border-t border-[var(--border-card)] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-[var(--text-primary)]">
                      {isVi
                        ? `Mẫu Thanh Lý Gần Nhất (OKX · ${winH ? `~${winH} giờ` : 'mẫu gần nhất'}${cnt ? ` · ${cnt} lệnh` : ''} — Không phải tổng 24H toàn cầu)`
                        : `Recent OKX Liquidation Sample (${winH ? `~${winH}h` : 'recent'}${cnt ? ` · ${cnt} fills` : ''} — Single Venue, Not Global 24H)`}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                      Long Liq: <strong className="text-[#DC5757]">${Math.round(longUsd).toLocaleString('en-US')} ({longPct}%)</strong>
                      {' · '}
                      Short Liq: <strong className="text-[#16865C]">${Math.round(shortUsd).toLocaleString('en-US')} ({shortPct}%)</strong>
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[var(--bg-subtle)] overflow-hidden flex">
                    <div
                      className="h-full bg-[#DC5757] transition-all duration-500"
                      style={{ width: `${longPct}%` }}
                    />
                    <div
                      className="h-full bg-[#16865C] transition-all duration-500"
                      style={{ width: `${shortPct}%` }}
                    />
                  </div>
                </div>
              );
            })()}

          {derivData.exchanges && derivData.exchanges.length > 0 && (() => {
            const liveExchanges = derivData.exchanges.filter(
              (ex) => (ex.status === 'live' || ex.status === 'delayed') && ex.open_interest_usd != null && ex.open_interest_usd > 0
            );
            const totalLiveOiUsd = liveExchanges.reduce(
              (acc, ex) => acc + (ex.open_interest_usd || 0),
              0
            );
            const filteredVenues = derivData.exchanges
              .filter((ex) => {
                const cat = resolveVenueCategory(ex.exchange, ex.venue_category);
                if (oiTab === 'all') {
                  return (ex.status === 'live' || ex.status === 'delayed') && ex.open_interest_usd != null && ex.open_interest_usd > 0;
                }
                if (oiTab === 'institutional') {
                  return cat === 'institutional';
                }
                return cat === oiTab && (ex.status === 'live' || ex.status === 'delayed') && ex.open_interest_usd != null && ex.open_interest_usd > 0;
              })
              .sort((a, b) => (b.open_interest_usd ?? 0) - (a.open_interest_usd ?? 0));
            const unavailableExchanges = derivData.exchanges.filter(
              (ex) =>
                resolveVenueCategory(ex.exchange, ex.venue_category) !== 'institutional' &&
                ((ex.status !== 'live' && ex.status !== 'delayed') || ex.open_interest_usd == null || ex.open_interest_usd <= 0)
            );
            const shareForCategory = (cat: 'cex' | 'onchain' | 'institutional') => {
              if (totalLiveOiUsd <= 0) return 0;
              const sumCat = liveExchanges
                .filter((e) => resolveVenueCategory(e.exchange, e.venue_category) === cat)
                .reduce((a, b) => a + (b.open_interest_usd || 0), 0);
              return Math.round((sumCat / totalLiveOiUsd) * 100);
            };
            const cexShare = shareForCategory('cex');
            const onchainShare = shareForCategory('onchain');
            const instShare = shareForCategory('institutional');

            return (
              <div className="mt-4 pt-4 border-t border-[var(--border-card)] space-y-3" data-testid="oi-venue-table">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="text-[11px] font-bold text-[var(--text-primary)]"
                    title={
                      unavailableExchanges.length > 0
                        ? isVi
                          ? `Sàn lỗi / geo-block đang cô lập (${unavailableExchanges.length}): ${unavailableExchanges.map((e) => e.exchange).join(', ')}`
                          : `Isolated degraded / geo-blocked venues (${unavailableExchanges.length}): ${unavailableExchanges.map((e) => e.exchange).join(', ')}`
                        : undefined
                    }
                  >
                    {isVi
                      ? `Bảng Open Interest Đa Sàn Chuẩn CoinGlass (${liveExchanges.length}/${derivData.exchanges.length} sàn Live)`
                      : `Multi-Exchange Open Interest Table (${liveExchanges.length}/${derivData.exchanges.length} Venues Live)`}
                  </div>
                  <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-0.5 text-[11px] font-semibold">
                    {(
                      [
                        { id: 'all', label: isVi ? 'Tất cả (100%)' : 'All (100%)' },
                        { id: 'cex', label: `CEX (${cexShare}%)` },
                        { id: 'onchain', label: `On-chain (${onchainShare}%)` },
                        { id: 'institutional', label: isVi ? `Tổ chức / CME (${instShare}%)` : `CME (${instShare}%)` },
                      ] as const
                    ).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        data-testid={`oi-tab-${t.id}`}
                        aria-pressed={oiTab === t.id}
                        onClick={() => setOiTab(t.id)}
                        className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                          oiTab === t.id
                            ? 'bg-[#2563EB] text-white font-bold'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-card)] text-[10.5px] font-bold uppercase text-[var(--text-muted)]">
                        <th className="py-2 px-3">{isVi ? 'Sàn giao dịch' : 'Venue'}</th>
                        <th className="py-2 px-3">{isVi ? 'Phân loại' : 'Category'}</th>
                        <th className="py-2 px-3 text-right">{isVi ? 'Open Interest (USD / BTC)' : 'Open Interest (USD / BTC)'}</th>
                        <th className="py-2 px-3 min-w-[140px]">{isVi ? 'Tỷ trọng (Share %)' : 'Share (%)'}</th>
                        <th className="py-2 px-3 text-right">Funding 8H</th>
                        <th className="py-2 px-3 text-right">Basis</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-card)]">
                      {filteredVenues.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-4 px-3 text-center text-[var(--text-muted)]">
                            {oiTab === 'institutional'
                              ? isVi
                                ? 'CME Bitcoin Futures: Dữ liệu hợp đồng tương lai tổ chức đang được cập nhật.'
                                : 'CME Bitcoin Futures: Institutional futures OI updating.'
                              : isVi
                              ? 'Không có sàn nào khả dụng trong nhóm này.'
                              : 'No venues active in this tab.'}
                          </td>
                        </tr>
                      ) : (
                        filteredVenues.map((ex) => {
                          const cat = resolveVenueCategory(ex.exchange, ex.venue_category);
                          const sharePct =
                            totalLiveOiUsd > 0 && ex.open_interest_usd != null
                              ? (ex.open_interest_usd / totalLiveOiUsd) * 100
                              : 0;
                          const btcOi =
                            ex.open_interest_btc != null
                              ? ex.open_interest_btc
                              : ex.open_interest_usd != null && unified.livePrice > 1000
                              ? Math.round(ex.open_interest_usd / unified.livePrice)
                              : null;
                          return (
                            <tr key={ex.exchange} className="hover:bg-[var(--bg-elevated)]/60">
                              <td className="py-2 px-3 font-semibold text-[var(--text-primary)] whitespace-nowrap">
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full ${
                                      ex.status === 'live' ? 'bg-[#16865C]' : 'bg-[#D97706]'
                                    }`}
                                  />
                                  {ex.exchange}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-[11px] font-mono text-[var(--text-muted)]">
                                {cat === 'onchain'
                                  ? 'On-chain'
                                  : cat === 'institutional'
                                  ? isVi
                                    ? 'Tổ chức (CME)'
                                    : 'Institutional'
                                  : 'CEX'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                <div className="font-bold text-[var(--text-primary)]">
                                  {ex.open_interest_usd != null
                                    ? ex.open_interest_usd >= 1e9
                                      ? `$${(ex.open_interest_usd / 1e9).toFixed(2)}B`
                                      : `$${(ex.open_interest_usd / 1e6).toFixed(1)}M`
                                    : 'Đang cập nhật'}
                                </div>
                                {btcOi != null && btcOi > 0 && (
                                  <div className="text-[10.5px] text-[var(--text-muted)]">
                                    {btcOi >= 1000
                                      ? `${(btcOi / 1000).toFixed(1)}K BTC`
                                      : `${btcOi.toLocaleString('en-US')} BTC`}
                                    {ex.oi_change_24h_pct != null && (
                                      <span
                                        className={`ml-1.5 font-semibold ${
                                          ex.oi_change_24h_pct >= 0
                                            ? 'text-[#16865C] dark:text-emerald-400'
                                            : 'text-[#DC5757] dark:text-rose-400'
                                        }`}
                                      >
                                        {ex.oi_change_24h_pct >= 0 ? '+' : ''}
                                        {ex.oi_change_24h_pct.toFixed(1)}%
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3">
                                <div className="flex items-center gap-2">
                                  <div className="flex-1 h-2 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full ${
                                        cat === 'onchain'
                                          ? 'bg-[#7C3AED]'
                                          : cat === 'institutional'
                                          ? 'bg-[#D97706]'
                                          : 'bg-[#2563EB]'
                                      }`}
                                      style={{ width: `${Math.min(100, sharePct).toFixed(1)}%` }}
                                    />
                                  </div>
                                  <span className="w-10 text-right font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                                    {sharePct.toFixed(1)}%
                                  </span>
                                </div>
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums">
                                {ex.funding_8h_pct != null
                                  ? `${ex.funding_8h_pct >= 0 ? '+' : ''}${ex.funding_8h_pct.toFixed(4)}%`
                                  : '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                                {ex.basis_bps != null ? `${ex.basis_bps.toFixed(1)} bps` : '—'}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {unavailableExchanges.length > 0 && (
                  <details className="text-[11px] text-[var(--text-muted)]">
                    <summary className="cursor-pointer select-none font-semibold hover:text-[var(--text-primary)]">
                      {isVi
                        ? `Nguồn đang bảo trì / Giới hạn vùng địa lý (${unavailableExchanges.length} sàn)`
                        : `Venues under maintenance / regional limit (${unavailableExchanges.length})`}
                    </summary>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {unavailableExchanges.map((ex) => (
                        <div
                          key={ex.exchange}
                          className="px-2.5 py-1 rounded-lg border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 text-[11px] font-mono flex items-center gap-1.5 text-[var(--text-muted)]"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                          <span className="font-sans font-semibold">{ex.exchange}:</span>
                          <span>
                            {ex.status === 'maintenance_geo' || ex.status === 'geo_blocked'
                              ? isVi
                                ? 'Giới hạn vùng'
                                : 'Regional Limit'
                              : isVi
                              ? 'Đang bảo trì'
                              : 'Maintenance'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </details>
                )}
                {derivData.oi_30d_divergence && (() => {
                  const div = derivData.oi_30d_divergence!;
                  const isFlushInst = div.divergence_signal === 'RETAIL_FLUSH_INST_HOLDING';
                  const isSyncDelev = div.divergence_signal === 'SYNCHRONIZED_DELEVERAGING';
                  return (
                    <div
                      data-testid="oi-30d-divergence-card"
                      className="mt-4 pt-4 border-t border-[var(--border-card)] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">
                            {isVi
                              ? 'Đối Sánh Phân Kỳ OI 30D (Sàn Nhỏ Lẻ vs Deribit & CME · CryptoQuant)'
                              : '30D Open Interest Divergence (Retail CEX vs Deribit & CME · CryptoQuant)'}
                          </span>
                          <TrafficLightBadge
                            tone={isFlushInst ? 'positive' : isSyncDelev ? 'warning' : 'info'}
                          >
                            {isFlushInst
                              ? isVi
                                ? 'Xả Sàn Nhỏ Lẻ · Tổ Chức Giữ Vị Thế'
                                : 'Retail Flush · Inst Holding'
                              : isSyncDelev
                              ? isVi
                                ? 'Xả Đòn Bẩy Đồng Pha'
                                : 'Synchronized Deleveraging'
                              : div.divergence_signal === 'BROAD_LEVERAGE_EXPANSION'
                              ? isVi
                                ? 'Đòn Bẩy Mở Rộng Mạnh'
                                : 'Broad Leverage Build-up'
                              : isVi
                              ? 'Xoay Vòng Cân Bằng'
                              : 'Balanced Rotation'}
                          </TrafficLightBadge>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            openAiWithContext(
                              isVi ? 'Phân Kỳ OI 30D (Retail vs Deribit/CME)' : '30D OI Divergence (Retail vs Deribit/CME)',
                              isVi
                                ? `Giải thích tín hiệu CryptoQuant OI 30D hiện tại: Nhóm sàn perp nhỏ lẻ ${div.retail_composite_30d_usd_pct != null ? `${div.retail_composite_30d_usd_pct >= 0 ? '+' : ''}${div.retail_composite_30d_usd_pct.toFixed(1)}%` : '--'}, tỷ trọng CME ${div.institutional_cme_share_pct != null ? `${div.institutional_cme_share_pct.toFixed(1)}%` : '--'}, Deribit (Perp+Opt) ${div.deribit_total_share_pct != null ? `${div.deribit_total_share_pct.toFixed(1)}%` : '--'}. Có đang tạo đáy cấu trúc giống Quicktake không?`
                                : `Analyze CryptoQuant 30D OI divergence: Retail perp 30D ${div.retail_composite_30d_usd_pct != null ? `${div.retail_composite_30d_usd_pct.toFixed(1)}%` : '--'}, CME share ${div.institutional_cme_share_pct != null ? `${div.institutional_cme_share_pct.toFixed(1)}%` : '--'}, Deribit share ${div.deribit_total_share_pct != null ? `${div.deribit_total_share_pct.toFixed(1)}%` : '--'}.`,
                              isVi
                                ? [
                                    'Vì sao OKX/Gate/Binance giảm OI 30D mạnh thường báo hiệu làm sạch đòn bẩy?',
                                    'Sự khác biệt giữa dòng tiền tổ chức CME và sàn perp nhỏ lẻ?',
                                    'Cần thêm điều kiện Spot/ETF nào để xác nhận đảo chiều?',
                                  ]
                                : [
                                    'Why do OKX/Gate/Binance 30D OI flushes signal healthy deleveraging?',
                                    'Compare CME institutional positioning against offshore retail leverage',
                                    'What ETF/Spot trigger confirms a durable bottom?',
                                  ],
                              {
                                route: '/derivatives',
                                chartTitle: isVi ? 'Phân Kỳ OI 30D (Retail vs CME/Deribit)' : '30D OI Divergence',
                                metricName: isVi ? 'OI 30D Sàn Perp vs Tổ Chức' : 'Retail 30D OI vs CME/Deribit',
                                metricValue: `Retail ${div.retail_composite_30d_usd_pct != null ? `${div.retail_composite_30d_usd_pct >= 0 ? '+' : ''}${div.retail_composite_30d_usd_pct.toFixed(1)}%` : '--'} · CME ${div.institutional_cme_share_pct != null ? `${div.institutional_cme_share_pct.toFixed(1)}%` : '--'}`,
                                timeframe: '30D',
                              }
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#2563EB]/30 bg-[#2563EB]/10 hover:bg-[#2563EB]/20 text-[11px] font-semibold text-[#2563EB] dark:text-blue-400 cursor-pointer shrink-0"
                        >
                          <Sparkles className="w-3 h-3" aria-hidden="true" />
                          <span>{isVi ? 'Hỏi AI' : 'Ask AI'}</span>
                        </button>
                      </div>

                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {isVi ? div.summary_vi : div.summary_en}
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3 py-2">
                          <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                            {isVi ? 'Tổng Hợp OI 30D (Sàn Nhỏ Lẻ)' : 'Retail CEX 30D OI Change'}
                          </div>
                          <div
                            data-testid="oi-30d-retail-composite"
                            className={`text-base font-extrabold font-mono tabular-nums mt-0.5 ${
                              (div.retail_composite_30d_usd_pct ?? 0) <= -10
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : (div.retail_composite_30d_usd_pct ?? 0) >= 15
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {div.retail_composite_30d_usd_pct != null
                              ? `${div.retail_composite_30d_usd_pct >= 0 ? '+' : ''}${div.retail_composite_30d_usd_pct.toFixed(1)}% USD`
                              : '—'}
                          </div>
                          <div className="text-[10.5px] font-mono text-[var(--text-muted)] tabular-nums">
                            {div.retail_composite_30d_btc_pct != null
                              ? `${isVi ? 'Theo BTC:' : 'BTC terms:'} ${div.retail_composite_30d_btc_pct >= 0 ? '+' : ''}${div.retail_composite_30d_btc_pct.toFixed(1)}%`
                              : 'OKX · Gate · Binance · Bybit'}
                          </div>
                        </div>

                        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3 py-2">
                          <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                            {isVi ? 'Tổ Chức CME Bitcoin Futures' : 'Institutional CME Futures'}
                          </div>
                          <div className="text-base font-extrabold font-mono text-[#D97706] dark:text-amber-400 tabular-nums mt-0.5">
                            {div.institutional_cme_share_pct != null
                              ? `${div.institutional_cme_share_pct.toFixed(1)}% Global OI`
                              : '—'}
                          </div>
                          <div className="text-[10.5px] font-mono text-[var(--text-muted)] tabular-nums">
                            {div.cme_oi_usd != null
                              ? `$${(div.cme_oi_usd / 1e9).toFixed(2)}B (${div.cme_oi_btc?.toLocaleString('en-US') ?? '—'} BTC)`
                              : 'CME Group Live'}
                          </div>
                        </div>

                        <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3 py-2">
                          <div className="text-[10.5px] font-semibold text-[var(--text-muted)]">
                            {isVi ? 'Deribit (Perp + Options OI)' : 'Deribit Combined (Perp + Options)'}
                          </div>
                          <div className="text-base font-extrabold font-mono text-[#2563EB] dark:text-blue-400 tabular-nums mt-0.5">
                            {div.deribit_total_share_pct != null
                              ? `${div.deribit_total_share_pct.toFixed(1)}% Share`
                              : '—'}
                          </div>
                          <div className="text-[10.5px] font-mono text-[var(--text-muted)] tabular-nums">
                            {div.deribit_combined_oi_usd != null
                              ? `$${(div.deribit_combined_oi_usd / 1e9).toFixed(2)}B`
                              : 'Deribit Perp + Options'}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                        {div.venues.map((v) => {
                          const isInst = v.cohort !== 'retail_cex';
                          const chg30 = v.change_30d_usd_pct;
                          return (
                            <div
                              key={v.venue}
                              className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                                isInst
                                  ? 'border-[#2563EB]/30 bg-[#2563EB]/[0.04]'
                                  : 'border-[var(--border-card)] bg-[var(--bg-surface)]'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-[var(--text-primary)] truncate">
                                  {v.venue}
                                </div>
                                <div className="text-[10.5px] font-mono text-[var(--text-muted)] tabular-nums">
                                  {v.current_oi_usd != null
                                    ? `$${(v.current_oi_usd / 1e9).toFixed(2)}B`
                                    : '—'}{' '}
                                  · {v.share_of_global_pct != null ? `${v.share_of_global_pct.toFixed(1)}%` : '—'}
                                </div>
                              </div>
                              <div className="text-right font-mono tabular-nums shrink-0">
                                {chg30 != null ? (
                                  <div
                                    className={`text-xs font-extrabold ${
                                      chg30 >= 0
                                        ? 'text-emerald-600 dark:text-emerald-400'
                                        : 'text-rose-600 dark:text-rose-400'
                                    }`}
                                  >
                                    {chg30 >= 0 ? '+' : ''}
                                    {chg30.toFixed(1)}% 30D
                                  </div>
                                ) : (
                                  <div className="text-[11px] font-bold text-[#2563EB] dark:text-blue-400">
                                    {v.change_24h_pct != null
                                      ? `${v.change_24h_pct >= 0 ? '+' : ''}${v.change_24h_pct.toFixed(1)}% 24H`
                                      : v.window_label}
                                  </div>
                                )}
                                <div className="text-[10px] text-[var(--text-muted)]">
                                  {v.change_30d_btc_pct != null
                                    ? `BTC ${v.change_30d_btc_pct >= 0 ? '+' : ''}${v.change_30d_btc_pct.toFixed(1)}%`
                                    : v.window_label}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}
              </div>
            );
          })()}
        </SectionCard>
      )}

      {/* Row 1.2: 1Y Leverage Percentile Comparison Card (7 Days Ago vs Today) */}
      {derivData?.leverage_percentile_1y && (() => {
        const levPct = normalizeLeveragePercentileDelta({
          currentPct: derivData.leverage_percentile_1y.current_pct,
          sevenDaysAgoPct: derivData.leverage_percentile_1y.seven_days_ago_pct,
        });
        return (
        <SectionCard
          title={
            <span data-testid="leverage-percentile-card">
              {isVi
                ? 'Phân Vị Đòn Bẩy 1 Năm (7 Ngày Trước vs Hiện Tại)'
                : '1Y Leverage Heat Percentile (7 Days Ago vs Today)'}
            </span>
          }
          subtitle={
            isVi
              ? 'So sánh độ nóng của Funding & Open Interest tương đối so với lịch sử gần đây để nhận diện vùng quá tải hoặc xả đòn bẩy.'
              : 'Compares normalized funding & open interest leverage heat over the past 7 days.'
          }
          action={
            <TrafficLightBadge
              tone={
                levPct.currentInt >= 75
                  ? 'negative'
                  : levPct.currentInt <= 35
                  ? 'positive'
                  : 'info'
              }
            >
              {isVi
                ? derivData.leverage_percentile_1y.regime_vi
                : derivData.leverage_percentile_1y.regime_en}
            </TrafficLightBadge>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-muted)]">
                  {isVi ? '7 Ngày Trước' : '7 Days Ago'}
                </span>
                <span
                  data-testid="lev-pct-7d"
                  className="font-mono font-bold text-[var(--text-primary)] tabular-nums"
                >
                  P{levPct.sevenDaysAgoInt}/100
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[var(--text-muted)]"
                  style={{ width: `${levPct.sevenDaysAgoInt}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-muted)]">
                  {isVi ? 'Hiện Tại' : 'Today'}
                </span>
                <span
                  data-testid="lev-pct-now"
                  className="font-mono font-bold text-[#2563EB] dark:text-blue-400 tabular-nums"
                >
                  P{levPct.currentInt}/100 ({levPct.deltaInt >= 0 ? '+' : ''}
                  {levPct.deltaInt})
                </span>
              </div>
              <div className="h-2.5 rounded-full bg-[var(--bg-subtle)] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#2563EB]"
                  style={{ width: `${levPct.currentInt}%` }}
                />
              </div>
            </div>
          </div>
        </SectionCard>
        );
      })()}

      {/* Row 1.3 (V3 Sprint 1.3 & 3.1): Coinbase Premium, Taker Buy % (1H/4H/24H) & Key Liquidation Levels 3+3 */}
      {(() => {
        const dAny = derivData as any;
        const cb = dAny?.coinbase_premium;
        const tb = dAny?.taker_buy_ratios;
        const kl = dAny?.key_liquidation_levels;
        if (!cb && !tb && !kl) return null;
        return (
          <SectionCard
            title={
              isVi
                ? 'Vi Cấu Trúc Dòng Lệnh & Vùng Thanh Lý Trọng Yếu (V3)'
                : 'Orderflow Microstructure & Key Liquidation Levels (V3)'
            }
            subtitle={
              isVi
                ? 'Coinbase Premium Index (tổ chức Mỹ), Taker Buy % đa khung giờ và 3 cụm thanh lý lớn nhất mỗi phía quanh Spot.'
                : 'Live Coinbase Premium Index, multi-timeframe Taker Buy %, and top 3 liquidation clusters per side.'
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <span className="text-[11px] text-[var(--text-muted)] block mb-1">
                  Coinbase Premium Index
                </span>
                <span
                  className={`font-mono text-lg font-bold tabular-nums ${
                    cb?.coinbasePremiumPct != null
                      ? cb.coinbasePremiumPct >= 0.05
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : cb.coinbasePremiumPct <= -0.05
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {cb?.coinbasePremiumPct != null
                    ? `${cb.coinbasePremiumPct >= 0 ? '+' : ''}${cb.coinbasePremiumPct.toFixed(4)}%`
                    : '—'}
                </span>
                <span className="block text-[11px] text-[var(--text-secondary)] mt-1">
                  {cb?.labelVi || (isVi ? 'Chờ đồng bộ Coinbase/Binance' : 'Pending')}
                </span>
              </div>

              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <span className="text-[11px] text-[var(--text-muted)] block mb-1.5">
                  Taker Buy % (Binance 1H Klines)
                </span>
                <div className="grid grid-cols-3 gap-2 font-mono tabular-nums text-center">
                  {([
                    ['1H', tb?.pct1h],
                    ['4H', tb?.pct4h],
                    ['24H', tb?.pct24h],
                  ] as const).map(([lbl, val]) => (
                    <div key={lbl} className="rounded-lg bg-[var(--bg-surface)] border border-[var(--border-card)] py-1.5">
                      <span className="block text-[10px] text-[var(--text-muted)]">{lbl}</span>
                      <span
                        className={`font-bold ${
                          val != null
                            ? val >= 52
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : val <= 48
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-[var(--text-primary)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {val != null ? `${val.toFixed(1)}%` : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                <span className="text-[11px] text-[var(--text-muted)] block mb-1.5">
                  {isVi ? 'Cụm Thanh Lý (3 Short ↑ / 3 Long ↓)' : 'Key Liq Clusters (3S / 3L)'}
                </span>
                <div className="space-y-1 font-mono text-[11px] tabular-nums">
                  <div className="flex flex-wrap gap-1.5">
                    {(kl?.shortsAbove || []).map((b: any) => (
                      <span key={`s-${b.midPrice}`} className="px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-700 dark:text-rose-300">
                        S ${(b.midPrice / 1000).toFixed(1)}k ({b.distancePct >= 0 ? '+' : ''}{b.distancePct}%)
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(kl?.longsBelow || []).map((b: any) => (
                      <span key={`l-${b.midPrice}`} className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                        L ${(b.midPrice / 1000).toFixed(1)}k ({b.distancePct}%)
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </SectionCard>
        );
      })()}

      {/* Row 1.5: CoinGlass-Style Sweep-Decayed Liquidation Intensity Map & Key Levels */}
      {derivData?.liquidation_heatmap && derivData.liquidation_heatmap.bins.length > 0 && (() => {
        const hm = derivData.liquidation_heatmap!;
        const lowThresh = Math.min(minIntensity, maxIntensity);
        const highThresh = Math.max(minIntensity, maxIntensity);
        const topShortLevels = [...hm.bins]
          .filter((b) => b.midPrice > hm.spot_price_usd && b.dominantSide === 'SHORT_LIQ')
          .sort((a, b) => b.intensity - a.intensity)
          .slice(0, 5)
          .sort((a, b) => b.midPrice - a.midPrice);
        const topLongLevels = [...hm.bins]
          .filter((b) => b.midPrice < hm.spot_price_usd && b.dominantSide === 'LONG_LIQ')
          .sort((a, b) => b.intensity - a.intensity)
          .slice(0, 5)
          .sort((a, b) => b.midPrice - a.midPrice);

        const inspectedBinIdx = hoveredBinIdx ?? selectedBinIdx;
        const activeBin =
          inspectedBinIdx != null && hm.bins[inspectedBinIdx]
            ? hm.bins[inspectedBinIdx]
            : null;
        const maxLongIntensity = topLongLevels.length > 0 ? Math.max(...topLongLevels.map((l) => computeHeatmapIntensityIndex(l.intensity))) : 0;
        const maxShortIntensity = topShortLevels.length > 0 ? Math.max(...topShortLevels.map((l) => computeHeatmapIntensityIndex(l.intensity))) : 0;
        const longDominantShare =
          hm.total_long_cluster_usd + hm.total_short_cluster_usd > 0
            ? Math.round((hm.total_long_cluster_usd / (hm.total_long_cluster_usd + hm.total_short_cluster_usd)) * 100)
            : 50;
        const longBandBin = hm.top_long_magnet
          ? hm.bins.find((b) => b.midPrice === hm.top_long_magnet?.priceUsd)
          : undefined;
        const shortBandBin = hm.top_short_magnet
          ? hm.bins.find((b) => b.midPrice === hm.top_short_magnet?.priceUsd)
          : undefined;
        const longBandLabel = longBandBin
          ? `$${longBandBin.priceLow.toLocaleString('en-US')}–$${longBandBin.priceHigh.toLocaleString('en-US')}`
          : hm.top_long_magnet?.priceRangeLabel ?? '—';
        const shortBandLabel = shortBandBin
          ? `$${shortBandBin.priceLow.toLocaleString('en-US')}–$${shortBandBin.priceHigh.toLocaleString('en-US')}`
          : hm.top_short_magnet?.priceRangeLabel ?? '—';

        return (
          <SectionCard
            title={
              isVi
                ? 'Bản Đồ Cường Độ Cụm Thanh Lý & Mức Trọng Yếu (Chuẩn CoinGlass)'
                : 'Liquidation Relative Intensity Map & Key Price Levels'
            }
            subtitle={
              <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span>
                  {isVi
                    ? `Thang cường độ tương đối 0–100 tính trên ${hm.candle_hours} nến 1H (${hm.candle_source}) — không gắn ký hiệu tiền tệ ($) vào dữ liệu mô hình ước tính.`
                    : `Relative Intensity Index (0–100) calibrated over ${hm.candle_hours}h 1H bars (${hm.candle_source}).`}
                </span>
                {heatmapLatestTag && (
                  <span
                    data-testid="heatmap-latest-tag"
                    title={heatmapLatestTag.utcTooltip}
                    className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-[var(--text-secondary)] bg-[var(--bg-elevated)] border border-[var(--border-card)] rounded-md px-1.5 py-0.5 cursor-help whitespace-nowrap"
                  >
                    <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>{heatmapLatestTag.label}</span>
                  </span>
                )}
              </span>
            }
            onAskAi={() =>
              openAiWithContext(
                isVi ? 'Bản Đồ Cụm Thanh Lý & Mức Trọng Yếu' : 'Liquidation Intensity Map & Key Levels',
                isVi
                  ? `Phân tích Bản đồ cụm thanh lý quanh Spot snapshot $${hm.spot_price_usd.toLocaleString('en-US')}: Mốc quét Long chính ${hm.top_long_magnet ? `$${hm.top_long_magnet.priceUsd.toLocaleString('en-US')} (${hm.top_long_magnet.distancePct.toFixed(1)}%, I${maxLongIntensity})` : '--'}, Mốc quét Short chính ${hm.top_short_magnet ? `$${hm.top_short_magnet.priceUsd.toLocaleString('en-US')} (+${hm.top_short_magnet.distancePct.toFixed(1)}%, I${maxShortIntensity})` : '--'}, cán cân cụm thanh lý Long ${longDominantShare}% / Short ${100 - longDominantShare}%. Vùng nào dễ hút giá trước?`
                  : `Analyze liquidation clusters around Spot $${hm.spot_price_usd.toLocaleString('en-US')}: Primary Long sweep ${hm.top_long_magnet ? `$${hm.top_long_magnet.priceUsd.toLocaleString('en-US')} (${hm.top_long_magnet.distancePct.toFixed(1)}%, I${maxLongIntensity})` : '--'}, Primary Short squeeze ${hm.top_short_magnet ? `$${hm.top_short_magnet.priceUsd.toLocaleString('en-US')} (+${hm.top_short_magnet.distancePct.toFixed(1)}%, I${maxShortIntensity})` : '--'}, pool balance Long ${longDominantShare}% / Short ${100 - longDominantShare}%. Which magnet pulls liquidity first?`,
                isVi
                  ? [
                      'Mốc giá nào có hợp lưu vừa cụm thanh lý lớn vừa tường lệnh sổ lệnh?',
                      'Xác suất quét xuống cụm Long trước rồi mới bật lên quét Short?',
                      'Cách đặt giá mua Spot DCA chia lưới dựa trên các mốc Key Levels trên?',
                    ]
                  : [
                      'Which liquidation magnets overlap with live spot orderbook walls?',
                      'Likelihood of a downward long flush before a short squeeze bounce?',
                      'How should spot DCA tranches scale around these key liquidation levels?',
                    ],
                {
                  route: '/derivatives',
                  chartTitle: isVi ? 'Bản Đồ Cụm Thanh Lý' : 'Liquidation Intensity Map',
                  metricName: isVi ? 'Long vs Short Magnets' : 'Long vs Short Magnets',
                  metricValue: `Long ${hm.top_long_magnet ? `$${hm.top_long_magnet.priceUsd.toLocaleString('en-US')}` : '--'} · Short ${hm.top_short_magnet ? `$${hm.top_short_magnet.priceUsd.toLocaleString('en-US')}` : '--'}`,
                  timeframe: 'Live Snapshot',
                }
              )
            }
            action={
              <TrafficLightBadge tone="warning" showDot={false}>
                <Flame className="w-3 h-3" />{' '}
                {isVi ? 'Thang Cường Độ 0–100 · Mô Hình Ước Tính' : 'Relative Intensity 0–100 · Model'}
              </TrafficLightBadge>
            }
          >
            <div className="space-y-4">
              {/* Top Intensity Summary Strip (No $ currency on estimated pool totals) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-[#DC5757]/30 bg-[#DC5757]/5 p-3.5">
                  <div className="text-[11px] font-semibold text-[#DC5757]">
                    {isVi ? 'Mốc Quét Long Chính (Dưới Spot)' : 'Primary Long Sweep Level'}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                      {hm.top_long_magnet ? `$${hm.top_long_magnet.priceUsd.toLocaleString('en-US')}` : '—'}
                    </span>
                    <span className="text-xs font-mono font-bold text-[#DC5757]">
                      {hm.top_long_magnet
                        ? `Intensity ${maxLongIntensity}/100 (${hm.top_long_magnet.distancePct.toFixed(1)}%)`
                        : '—'}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    {hm.top_long_magnet ? `${isVi ? 'Vùng giá' : 'Band'}: ${longBandLabel}` : '—'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#16865C]/30 bg-[#16865C]/5 p-3.5">
                  <div className="text-[11px] font-semibold text-[#16865C]">
                    {isVi ? 'Mốc Quét Short Chính (Trên Spot)' : 'Primary Short Squeeze Level'}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                      {hm.top_short_magnet ? `$${hm.top_short_magnet.priceUsd.toLocaleString('en-US')}` : '—'}
                    </span>
                    <span className="text-xs font-mono font-bold text-[#16865C]">
                      {hm.top_short_magnet
                        ? `Intensity ${maxShortIntensity}/100 (+${hm.top_short_magnet.distancePct.toFixed(1)}%)`
                        : '—'}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    {hm.top_short_magnet ? `${isVi ? 'Vùng giá' : 'Band'}: ${shortBandLabel}` : '—'}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {isVi ? 'Cân Bằng Áp Lực Quét (±14% quanh Spot)' : 'Relative Pool Balance (±14% Spot)'}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-sm font-extrabold font-mono text-[#DC5757] tabular-nums">
                      Long: {longDominantShare}%
                    </span>
                    <span className="text-sm font-extrabold font-mono text-[#16865C] tabular-nums">
                      Short: {100 - longDominantShare}%
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    Spot snapshot: ${hm.spot_price_usd.toLocaleString('en-US')} · OI ${(hm.tracked_oi_usd / 1e9).toFixed(2)}B
                    {heatmapLatestTag ? ` · ${heatmapLatestTag.label}` : ''}
                  </div>
                </div>
              </div>

              {/* Dual-Threshold Intensity Filter Sliders */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] px-3.5 py-2.5 flex flex-wrap items-center gap-4 text-[11px]">
                <span className="font-bold text-[var(--text-primary)]">
                  {isVi ? `Lọc ngưỡng cường độ (${lowThresh}% – ${highThresh}%):` : `Intensity Filter (${lowThresh}% – ${highThresh}%):`}
                </span>
                <label className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                  <span>Min</span>
                  <input
                    type="range"
                    data-testid="liq-min-slider"
                    min={0}
                    max={90}
                    step={5}
                    value={minIntensity}
                    onChange={(e) => setMinIntensity(Number(e.target.value))}
                    className="w-24 accent-[#2563EB] cursor-pointer"
                  />
                  <span className="font-mono w-7">{minIntensity}%</span>
                </label>
                <label className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                  <span>Max</span>
                  <input
                    type="range"
                    data-testid="liq-max-slider"
                    min={10}
                    max={100}
                    step={5}
                    value={maxIntensity}
                    onChange={(e) => setMaxIntensity(Number(e.target.value))}
                    className="w-24 accent-[#2563EB] cursor-pointer"
                  />
                  <span className="font-mono w-8">{maxIntensity}%</span>
                </label>
              </div>

              {/* CoinGlass 2-Column Layout: Left 8 cols Heatmap Chart | Right 4 cols Key Levels + Orderbook Snapping */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                <div className="lg:col-span-8 rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 flex flex-col justify-between space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {activeBin
                        ? `${activeBin.dominantSide === 'LONG_LIQ' ? (isVi ? 'Cụm Long' : 'Long Pool') : (isVi ? 'Cụm Short' : 'Short Pool')}: $${activeBin.priceLow.toLocaleString('en-US')}–$${activeBin.priceHigh.toLocaleString('en-US')} (${activeBin.distancePct >= 0 ? '+' : ''}${activeBin.distancePct.toFixed(1)}%) → Cường độ ${computeHeatmapIntensityIndex(activeBin.intensity)}/100`
                        : isVi
                        ? 'Di chuột hoặc chạm vào cột giá để xem chỉ số cường độ thanh lý (0–100)'
                        : 'Hover or tap any bucket to inspect relative liquidation intensity (0–100)'}
                    </span>
                    <span className="inline-flex items-center gap-3 text-[10.5px] font-mono text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#DC5757]" />
                        {isVi ? 'Long (< Spot)' : 'Long (< Spot)'}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#2563EB]" />
                        Spot
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#16865C]" />
                        {isVi ? 'Short (> Spot)' : 'Short (> Spot)'}
                      </span>
                    </span>
                  </div>

                  {/* Chart with Y-Axis (0-100) + Gridlines + Floating Tooltip */}
                  <div className="flex items-stretch gap-1.5 pt-2">
                    <div
                      data-testid="liq-y-axis"
                      aria-label={isVi ? 'Trục cường độ 0 đến 100' : 'Intensity Y-axis 0 to 100'}
                      className="w-8 shrink-0 h-52 flex flex-col justify-between items-end pr-1.5 text-[10px] font-mono text-[var(--text-muted)] tabular-nums select-none border-r border-[var(--border-card)]"
                    >
                      <span>100</span>
                      <span>75</span>
                      <span>50</span>
                      <span>25</span>
                      <span>0</span>
                    </div>

                    <div
                      className="relative flex-1 h-52"
                      onMouseLeave={() => setHoveredBinIdx(null)}
                    >
                      {/* Horizontal dashed reference lines */}
                      {[25, 50, 75, 100].map((tick) => (
                        <div
                          key={tick}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[var(--border-card)]/70"
                          style={{ bottom: `${tick}%` }}
                        />
                      ))}

                      {/* Floating Cursor/Selection Tooltip */}
                      {inspectedBinIdx != null && activeBin && (() => {
                        const pctX = ((inspectedBinIdx + 0.5) / hm.bins.length) * 100;
                        const translateX =
                          pctX > 72 ? '-90%' : pctX < 28 ? '-10%' : '-50%';
                        const isSpotTooltip =
                          hm.spot_price_usd >= activeBin.priceLow &&
                          hm.spot_price_usd <= activeBin.priceHigh;
                        const scoreIdx = computeHeatmapIntensityIndex(activeBin.intensity);
                        const sideLabel = isSpotTooltip
                          ? isVi
                            ? 'Vùng Spot Hiện Tại'
                            : 'Current Spot Band'
                          : activeBin.dominantSide === 'LONG_LIQ'
                          ? isVi
                            ? 'Cụm Quét Long (< Spot)'
                            : 'Long Sweep Pool (< Spot)'
                          : isVi
                          ? 'Cụm Quét Short (> Spot)'
                          : 'Short Squeeze Pool (> Spot)';
                        const dotColorClass = isSpotTooltip
                          ? 'bg-[#2563EB]'
                          : activeBin.dominantSide === 'LONG_LIQ'
                          ? 'bg-[#DC2626]'
                          : 'bg-[#16865C]';
                        return (
                          <div
                            data-testid="liq-floating-tooltip"
                            role="status"
                            style={{
                              left: `${pctX.toFixed(1)}%`,
                              transform: `translateX(${translateX})`,
                            }}
                            className="pointer-events-none absolute top-1 z-20 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)]/95 backdrop-blur-sm shadow-lg px-2.5 py-1.5 text-[10.5px] font-mono whitespace-nowrap"
                          >
                            <div className="flex items-center gap-1.5 font-sans font-bold text-[var(--text-primary)]">
                              <span className={`w-2 h-2 rounded-full ${dotColorClass}`} />
                              <span>{sideLabel}</span>
                            </div>
                            <div className="text-[var(--text-secondary)] mt-0.5 tabular-nums">
                              ${activeBin.priceLow.toLocaleString('en-US')} – $
                              {activeBin.priceHigh.toLocaleString('en-US')} (
                              {activeBin.distancePct >= 0 ? '+' : ''}
                              {activeBin.distancePct.toFixed(1)}%)
                            </div>
                            <div className="text-[var(--text-primary)] font-bold tabular-nums">
                              {isVi ? 'Cường độ:' : 'Intensity:'} {scoreIdx}/100
                            </div>
                          </div>
                        );
                      })()}

                      <div
                        className="relative z-10 grid gap-1 items-end h-full"
                        style={{ gridTemplateColumns: `repeat(${hm.bins.length}, minmax(0, 1fr))` }}
                      >
                        {hm.bins.map((bin, idx) => {
                          const isSpotBin =
                            hm.spot_price_usd >= bin.priceLow && hm.spot_price_usd <= bin.priceHigh;
                          const scoreIdx = computeHeatmapIntensityIndex(bin.intensity);
                          const inRange = isSpotBin || (scoreIdx >= lowThresh && scoreIdx <= highThresh);
                          const heightPct = isSpotBin
                            ? 100
                            : inRange
                            ? Math.max(8, scoreIdx)
                            : 3;
                          const isSelected = inspectedBinIdx === idx;
                          const barColor = isSpotBin
                            ? 'bg-[#2563EB]'
                            : !inRange
                            ? 'bg-[var(--border-subtle)] opacity-30'
                            : bin.dominantSide === 'LONG_LIQ'
                            ? scoreIdx > 65
                              ? 'bg-[#DC2626]'
                              : 'bg-[#DC5757]/80'
                            : scoreIdx > 65
                            ? 'bg-[#059669]'
                            : 'bg-[#16865C]/80';

                          return (
                            <button
                              key={bin.priceLow}
                              type="button"
                              data-testid={`liq-bin-${idx}`}
                              onMouseEnter={() => setHoveredBinIdx(idx)}
                              onFocus={() => setHoveredBinIdx(idx)}
                              onClick={() => setSelectedBinIdx(idx)}
                              aria-label={`$${bin.priceLow.toLocaleString('en-US')}–$${bin.priceHigh.toLocaleString('en-US')}: Intensity ${scoreIdx}`}
                              title={`$${bin.priceLow.toLocaleString('en-US')}–$${bin.priceHigh.toLocaleString('en-US')} (${bin.distancePct >= 0 ? '+' : ''}${bin.distancePct.toFixed(1)}%): Cường độ ${scoreIdx}/100`}
                              className="flex flex-col items-center justify-end h-full group cursor-pointer focus:outline-none"
                            >
                              <div
                                className={`w-full rounded-t-sm transition-all duration-200 ${barColor} ${
                                  isSelected ? 'ring-2 ring-[#2563EB] opacity-100' : 'opacity-90 group-hover:opacity-100'
                                }`}
                                style={{ height: `${heightPct}%` }}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)] pt-1 pl-9 border-t border-[var(--border-card)]">
                    <span>${hm.bins[0]?.priceLow.toLocaleString('en-US')} (-14%)</span>
                    <span className="font-bold text-[#2563EB]">
                      Spot ${hm.spot_price_usd.toLocaleString('en-US')}
                    </span>
                    <span>${hm.bins[hm.bins.length - 1]?.priceHigh.toLocaleString('en-US')} (+14%)</span>
                  </div>
                </div>

                {/* Right Column: Key Liquidation Levels (5 Short + Spot + 5 Long) & Orderbook Snapping */}
                <div
                  data-testid="key-liquidation-levels"
                  className="lg:col-span-4 rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-3.5 flex flex-col justify-between space-y-2 text-[11px]"
                >
                  <div className="font-bold text-[var(--text-primary)] border-b border-[var(--border-card)] pb-2 flex items-center justify-between gap-2">
                    <span>{isVi ? 'Mức Thanh Lý Trọng Yếu (Key Levels)' : 'Key Liquidation Levels'}</span>
                    <span className="text-[10px] font-mono font-normal text-[var(--text-muted)]">
                      {isVi ? 'Short Xanh · Long Đỏ' : 'Short Green · Long Red'}
                    </span>
                  </div>

                  <div className="space-y-1">
                    {topShortLevels.map((lvl) => {
                      const intensityIdx = computeHeatmapIntensityIndex(lvl.intensity);
                      const snap = hasOrderbookWallConfluence(lvl.midPrice, orderbookDepth);
                      return (
                        <div
                          key={`s-${lvl.priceLow}`}
                          data-level-side="short"
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#16865C]/[0.07] font-mono"
                        >
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                            <span
                              data-testid="key-level-dot-short"
                              className="w-2 h-2 rounded-full bg-[#16865C]"
                            />
                            ${Math.round(lvl.midPrice).toLocaleString('en-US')}
                          </span>
                          <span className="text-[10px] text-[#16865C] dark:text-emerald-400 flex items-center gap-1">
                            {snap.matched && (
                              <span className="px-1 py-0.2 rounded bg-amber-500/20 text-[#B45309] dark:text-amber-300 font-sans font-bold">
                                {isVi ? 'Hợp lưu OB' : 'OB Snap'}
                              </span>
                            )}
                            +{lvl.distancePct.toFixed(1)}% · I{intensityIdx}
                          </span>
                        </div>
                      );
                    })}

                    <div className="flex items-center justify-between px-2 py-1.5 rounded bg-[#2563EB]/12 border border-[#2563EB]/30 font-mono font-bold text-[#2563EB] dark:text-blue-300">
                      <span>SPOT</span>
                      <span>${hm.spot_price_usd.toLocaleString('en-US')}</span>
                    </div>

                    {topLongLevels.map((lvl) => {
                      const intensityIdx = computeHeatmapIntensityIndex(lvl.intensity);
                      const snap = hasOrderbookWallConfluence(lvl.midPrice, orderbookDepth);
                      return (
                        <div
                          key={`l-${lvl.priceLow}`}
                          data-level-side="long"
                          className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#DC5757]/[0.07] font-mono"
                        >
                          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                            <span
                              data-testid="key-level-dot-long"
                              className="w-2 h-2 rounded-full bg-[#DC2626]"
                            />
                            ${Math.round(lvl.midPrice).toLocaleString('en-US')}
                          </span>
                          <span className="text-[10px] text-[#DC5757] dark:text-rose-400 flex items-center gap-1">
                            {snap.matched && (
                              <span className="px-1 py-0.2 rounded bg-amber-500/20 text-[#B45309] dark:text-amber-300 font-sans font-bold">
                                {isVi ? 'Hợp lưu tường lệnh' : 'OB Wall Snap'}
                              </span>
                            )}
                            {lvl.distancePct.toFixed(1)}% · I{intensityIdx}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                {isVi ? hm.methodology_vi : hm.methodology_en}
              </div>
            </div>
          </SectionCard>
        );
      })()}

      {/* Block 1.6: Deribit Options OI by Strike (Put Wall / Max Pain / Call Wall) */}
      <OptionsStrikeWallChart
        isVi={isVi}
        liveSpotUsd={unified.livePrice}
        onAskAi={(title, prompt, suggestions, chartCtx) =>
          openAiWithContext(title, prompt, suggestions, chartCtx)
        }
      />

      {/* Row 2: Interactive Crash / Rally Stress Simulator for Everyday Investors */}
      <SectionCard
        title={isVi ? 'Mô Phỏng Sốc Giá: "Nếu Bitcoin Giảm/Tăng Đột Ngột Thì Sao?"' : 'Interactive Shock Simulator: "What If BTC Moves Suddenly?"'}
        subtitle={
          isVi
            ? 'Kéo thanh trượt để kiểm tra trước sức chịu đựng tài khoản và chiến lược hành động tương ứng.'
            : 'Drag the slider to test portfolio resilience and see how quantitative sizing adapts.'
        }
        action={
          <TrafficLightBadge tone={shockPct < 0 ? 'negative' : 'positive'} showDot={false}>
            <Sliders className="w-3 h-3" /> {shockPct >= 0 ? `+${shockPct}%` : `${shockPct}%`}
          </TrafficLightBadge>
        }
      >
        <div className="space-y-5">
          <CanonicalLevels vi={isVi} />
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
              <span>-50% ({isVi ? 'Sập mạnh' : 'Severe Crash'})</span>
              <span className="text-[var(--text-primary)] font-bold">
                {isVi ? 'Mức sốc đang thử:' : 'Simulated Shock:'}{' '}
                <span className="font-mono text-[#2563EB]">
                  {shockPct >= 0 ? `+${shockPct}%` : `${shockPct}%`}
                </span>
              </span>
              <span>+50% ({isVi ? 'Tăng nóng' : 'Sharp Rally'})</span>
            </div>
            <input
              type="range"
              min={-50}
              max={50}
              step={5}
              value={shockPct}
              onChange={(e) => setShockPct(Number(e.target.value))}
              aria-label={isVi ? 'Mức phần trăm sốc giá Bitcoin' : 'Bitcoin price shock percentage'}
              className="w-full cursor-pointer accent-[#2563EB]"
            />
            <div className="flex flex-wrap gap-1.5">
              {[-40, -25, -15, 0, 20, 40].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setShockPct(preset)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border cursor-pointer ${
                    shockPct === preset
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-card)]'
                  }`}
                >
                  {preset >= 0 ? `+${preset}%` : `${preset}%`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {isVi ? 'Giá BTC sau cú sốc' : 'Shocked BTC Spot'}
              </div>
              <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
                {stressPreview.shockedSpot ? fmtCurrency(stressPreview.shockedSpot) : '—'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                DVOL ~{stressPreview.shockedDvol}%
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {isVi ? 'Giá trị danh mục giả định' : 'Projected Portfolio Value'}
              </div>
              <div className="text-xl font-extrabold font-mono text-[var(--text-primary)] tabular-nums mt-1">
                {fmtCurrency(stressPreview.shockedPortfolioUsd)}
              </div>
              <div
                className={`text-[11px] font-mono font-semibold mt-0.5 ${
                  stressPreview.deltaPortfolioUsd >= 0 ? 'text-[#16865C]' : 'text-[#DC5757]'
                }`}
              >
                {stressPreview.deltaPortfolioUsd >= 0 ? '+' : '-'}
                {fmtCurrency(Math.abs(stressPreview.deltaPortfolioUsd))}{' '}
                {isVi ? `(từ ${fmtCurrency(stressPreview.basePortfolioUsd)})` : `(from ${fmtCurrency(stressPreview.basePortfolioUsd)})`}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {isVi ? 'Trạng thái chu kỳ mới' : 'Resulting Regime'}
              </div>
              <div className="text-sm font-extrabold text-[var(--text-primary)] mt-1">
                {!stressPreview.desk ? '—' : isVi ? stressPreview.desk.regimeResult.labelVi : stressPreview.desk.regimeResult.labelEn}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {stressPreview.desk ? stressPreview.desk.regimeResult.probabilityPct+'%' :
                  isVi ? 'Cần Spot, RP và TMM còn hạn' : 'Current spot, RP and TMM required'}
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {isVi ? 'Kelly mô phỏng' : 'Simulated Kelly'}
              </div>
              <div className="text-xl font-extrabold font-mono text-[#2563EB] tabular-nums mt-1">
                {stressPreview.desk ? stressPreview.desk.kellyMultiplier.toFixed(2)+'×' : '—'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {isVi ? 'Kịch bản giả định. Không dùng để đặt lệnh.' : 'Hypothetical scenario only.'}
              </div>
            </div>
          </div>
        </div>
      </SectionCard>

      {/* Row 3: Full Institutional Tail Risk Suite (VaR 95%/99%, CVaR, Cornish-Fisher, Drawdowns) */}
      <SectionCard
        title={isVi ? 'Đo Lường Rủi Ro Thống Kê (VaR, CVaR & Lịch Sử Sụt Giảm)' : 'Statistical Tail Risk Engine (VaR, CVaR & Drawdowns)'}
        subtitle={
          isVi
            ? 'Ước lượng mức lỗ tối đa trong ngày xấu nhất theo xác suất 95% và 99% (có hiệu chỉnh đuôi béo Cornish-Fisher).'
            : 'Historical, Normal, and Cornish-Fisher skewness/kurtosis-adjusted tail risk metrics.'
        }
        onAskAi={() =>
          openAiWithContext(
            isVi ? 'Đo Lường Rủi Ro Đuôi VaR / CVaR & Drawdown' : 'Statistical Tail Risk (VaR/CVaR & Drawdowns)',
            isVi
              ? `Phân tích rủi ro đuôi danh mục quanh BTC $${Math.round(unified.livePrice).toLocaleString('en-US')} (IV ${ivLabel}, DVOL ${dvolLabel}, Put/Call ${putCall?.toFixed(2) ?? "—"}). Giải thích ý nghĩa Cornish-Fisher VaR 99% & CVaR so với Normal VaR và cách phòng hộ khi Underwater Drawdown sâu.`
              : `Analyze tail risk at BTC $${Math.round(unified.livePrice).toLocaleString('en-US')} (IV ${ivLabel}, DVOL ${dvolLabel}, Put/Call ${putCall?.toFixed(2) ?? "—"}). Compare Cornish-Fisher 99% VaR & CVaR against Normal VaR and discuss hedging under deep Underwater Drawdown.`,
            isVi
              ? [
                  'Vì sao Cornish-Fisher VaR lại lớn hơn Parametric Normal VaR ở BTC?',
                  'Cách dùng Tỷ lệ dự trữ tiền mặt + chia lệnh DCA theo Underwater Drawdown',
                  'Kịch bản nào trong Ma trận 5 Cú Sốc đang có xác suất cao nhất theo Options IV?',
                ]
              : [
                  'Why does Cornish-Fisher VaR diverge from Normal VaR for BTC returns?',
                  'How to calibrate cash buffer and DCA sizing during deep drawdowns?',
                  'Which tail-shock scenario aligns closest with current Options IV?',
                ],
            {
              route: '/derivatives',
              chartTitle: isVi ? 'Rủi Ro Đuôi VaR / CVaR & Drawdown' : 'Tail Risk VaR / CVaR',
              metricName: 'Deribit DVOL / Put-Call',
              metricValue: `DVOL ${dvolLabel} · P/C ${putCall?.toFixed(2) ?? "—"}`,
              timeframe: '30D',
            }
          )
        }
        action={
          <TrafficLightBadge tone="warning" showDot={false}>
            <ShieldAlert className="w-3 h-3" /> Institutional Risk
          </TrafficLightBadge>
        }
        bodyClassName="p-3 sm:p-5"
      >
        <RiskAnalyticsPanel />
      </SectionCard>
    </div>
  );
};

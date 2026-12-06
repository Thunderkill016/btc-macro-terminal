import React, { useEffect, useMemo, useState } from 'react';
import { Flame, RefreshCw, ShieldAlert, Sliders } from 'lucide-react';
import { useTerminalStore } from '../../store/useTerminalStore';
import { selectUnifiedMetrics } from '../../lib/metricsSelector';
import {
  formatDivergenceCodeLabel,
  formatFreshnessStatusLabel,
} from '../../lib/derivativesCopy';
import { calculateInstitutionalCommandDesk } from '../../domain/quant/quantEngine';
import {
  fetchInstitutionalDerivatives,
  InstitutionalDerivativesResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import { RiskAnalyticsPanel } from '../../components/research/institutional/RiskAnalyticsPanel';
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

  const isVi = locale === 'vi';
  const isPro = experienceMode === 'pro';

  const derivData = institutionalDerivatives;
  const [loading, setLoading] = useState(false);
  const [shockPct, setShockPct] = useState<number>(-25);
  const [selectedBinIdx, setSelectedBinIdx] = useState<number | null>(null);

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
  const stressPreview = useMemo(() => {
    const shockedSpot = Math.max(12000, Math.round(unified.livePrice * (1 + shockPct / 100)));
    const shockedDvol = Math.min(
      130,
      Math.max(25, baseDvolPct + (shockPct < 0 ? Math.abs(shockPct) * 0.65 : -shockPct * 0.2))
    );
    const shockedMvrv = Number(
      (shockedSpot / Math.max(1000, unified.realizedPrice || 53448)).toFixed(2)
    );
    const shockedAviv = Number(
      (shockedSpot / Math.max(1000, unified.trueMarketMeanPrice || 78318)).toFixed(2)
    );
    const desk = calculateInstitutionalCommandDesk({
      ...unified.institutionalInput,
      spotPrice: shockedSpot,
      mvrv: shockedMvrv,
      avivRatio: shockedAviv,
      impliedVolDvol: shockedDvol / 100,
    });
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
  }, [unified, baseDvolPct, shockPct, portfolioSummary]);

  const funding8h = derivData?.summary?.avg_funding_8h_pct ?? (realFutures?.fundingRate ?? 0) * 100;
  const oiBillions =
    derivData?.summary?.aggregated_oi_usd != null
      ? derivData.summary.aggregated_oi_usd / 1e9
      : null;
  const atmIv = derivData?.options_surface?.atm_iv_pct ?? baseDvolPct;
  const putCall = derivData?.options_surface?.put_call_oi_ratio ?? deribitOptions?.putCallOiRatio ?? 0.72;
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

  const fundingTone: SignalTone =
    funding8h > 0.03 ? 'negative' : funding8h < 0 ? 'positive' : 'info';
  const p2pRate = unified.p2pRate || 25850;
  const fmtCurrency = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  return (
    <div className="space-y-6" data-testid="derivatives-risk-page">
      <PlainGuideBanner
        title={isVi ? 'Vì sao người mua Spot dài hạn vẫn cần xem Phái Sinh & Rủi Ro?' : 'Why Long-Term Investors Watch Derivatives & Risk'}
        description={
          isVi
            ? 'Khi quá nhiều người vay đòn bẩy đánh lên (Funding cao vọt), giá rất dễ bị quét giảm đột ngột. Kiểm tra đòn bẩy và chạy thử kịch bản sốc giá giúp bạn giữ tâm lý vững và không bao giờ hoảng loạn.'
            : 'Excessive leveraged speculation drives sharp liquidations. Monitoring leverage and pre-testing crash scenarios protects discipline.'
        }
      />

      {/* Row 1: 4 Derivatives KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricKpiCard
          label={isVi ? 'Phí Giữ Đòn Bẩy (Funding 8h)' : 'Perpetual Funding (8H)'}
          value={`${funding8h >= 0 ? '+' : ''}${funding8h.toFixed(4)}%`}
          tone={fundingTone}
          badgeText={
            funding8h > 0.03
              ? isVi
                ? 'Đòn bẩy quá nóng'
                : 'Crowded Longs'
              : funding8h < 0
              ? isVi
                ? 'Đang xả đòn bẩy'
                : 'Shorts Paying'
              : isVi
              ? 'Bình thường'
              : 'Healthy'
          }
          plainExplanation={
            funding8h > 0.03
              ? isVi
                ? 'Quá nhiều người vay tiền đánh lên — dễ xảy ra nhịp rung lắc quét thanh lý mạnh.'
                : 'Long leverage is expensive and crowded, increasing flush risk.'
              : funding8h < 0
              ? isVi
                ? 'Bên bán khống đang đông hơn bên mua — thường là tín hiệu thị trường đã xả bớt rủi ro.'
                : 'Negative funding signals leverage washout and cautious positioning.'
              : isVi
              ? 'Mức đòn bẩy toàn thị trường đang rất lành mạnh, không có dấu hiệu đầu cơ quá đà.'
              : 'Perpetual funding sits in a healthy, balanced regime.'
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Annualized Funding: {((funding8h * 3 * 365)).toFixed(1)}%</div>
              <div>Futures Basis: {derivData?.summary?.futures_basis_bps?.toFixed(1) ?? '--'} bps</div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? 'OI Các Sàn Theo Dõi (Tracked OI)' : 'Tracked Venues Open Interest'}
          value={oiBillions != null ? `$${oiBillions.toFixed(2)}B` : '—'}
          delta={
            derivData?.liquidations_24h?.total_liq_24h_usd != null
              ? `OKX Liq (${derivData.liquidations_24h.window_hours ? `~${derivData.liquidations_24h.window_hours}h` : 'sample'}): $${(derivData.liquidations_24h.total_liq_24h_usd / 1e6).toFixed(2)}M`
              : undefined
          }
          tone={oiBillions != null ? 'info' : 'neutral'}
          badgeText={
            oiBillions == null
              ? derivData == null
                ? isVi
                  ? 'Đang Tải'
                  : 'Loading'
                : isVi
                  ? 'Tạm Khuyết Dữ Liệu'
                  : 'Unavailable'
              : derivData?.summary?.tracked_venues_count
              ? isVi
                ? `${derivData.summary.tracked_venues_count} Sàn Live`
                : `${derivData.summary.tracked_venues_count} Venues Live`
              : isVi
              ? 'Đa Sàn Live'
              : 'Multi-Venue Live'
          }
          plainExplanation={
            isVi
              ? derivData?.summary?.oi_coverage_note_vi ||
                'Tổng OI các sàn công khai đang theo dõi (OKX, Bitget, Gate.io, Hyperliquid, Deribit); không bao gồm CME & Binance Futures bị chặn địa lý US Edge.'
              : derivData?.summary?.oi_coverage_note_en ||
                'Live Open Interest across tracked public venues (OKX, Bitget, Gate.io, Hyperliquid, Deribit); excludes CME & geo-blocked Binance Futures.'
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Long/Short Ratio (1H): {derivData?.summary?.long_short_ratio?.toFixed(2) ?? '--'}</div>
              <div>
                {isVi ? 'Mẫu Thanh Lý OKX' : 'OKX Liq Sample'} (
                {derivData?.liquidations_24h?.window_hours
                  ? `~${derivData.liquidations_24h.window_hours}h · ${derivData.liquidations_24h.order_count ?? 0} ${isVi ? 'lệnh' : 'fills'}`
                  : formatFreshnessStatusLabel(derivData?.liquidations_24h?.freshness_status, isVi)}
                ):{' '}
                {derivData?.liquidations_24h?.total_liq_24h_usd != null
                  ? `Long $${Math.round((derivData.liquidations_24h.long_liq_24h_usd ?? 0) / 1e3).toLocaleString()}K / Short $${Math.round((derivData.liquidations_24h.short_liq_24h_usd ?? 0) / 1e3).toLocaleString()}K`
                  : '--'}
              </div>
            </>
          }
        />

        <MetricKpiCard
          label={isVi ? 'Biến Động Kỳ Vọng Quyền Chọn (IV)' : 'Deribit Options ATM IV'}
          value={`${atmIv.toFixed(1)}%`}
          tone={termRegime === 'INVERTED_STRESS' ? 'negative' : atmIv > 70 ? 'warning' : 'info'}
          badgeText={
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
            isVi
              ? `Thị trường quyền chọn dự báo biên độ biến động 30 ngày khoảng ±${(atmIv / Math.sqrt(12)).toFixed(1)}%.`
              : `Options market prices a ~±${(atmIv / Math.sqrt(12)).toFixed(1)}% 30-day expected move.`
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Deribit DVOL: {(derivData?.options_surface?.dvol_index ?? baseDvolPct).toFixed(1)}%</div>
              <div>25Δ Skew: {(derivData?.options_surface?.put_call_25d_skew_pct ?? 0).toFixed(1)}%</div>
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
          value={putCall ? putCall.toFixed(2) : '—'}
          delta={maxPain > 0 ? `Max Pain $${Math.round(maxPain).toLocaleString()}` : undefined}
          tone={putCall > 0.9 ? 'warning' : 'positive'}
          badgeText={putCall > 0.9 ? (isVi ? 'Phòng thủ cao' : 'Defensive') : isVi ? 'Cân bằng' : 'Balanced'}
          plainExplanation={
            isVi
              ? 'Chỉ số cao (> 0.9) cho thấy nhiều tổ chức đang mua bảo hiểm phòng giảm giá; mức thấp hơn cho thấy kỳ vọng ổn định.'
              : 'Higher Put/Call (> 0.9) reflects heavier downside hedging demand on Deribit.'
          }
          defaultOpenTechnical={isPro}
          technicalDetails={
            <>
              <div>Max Pain Strike: {maxPain > 0 ? `$${Math.round(maxPain).toLocaleString()}` : '--'}</div>
              <div>Options OI: {Math.round(derivData?.options_surface?.total_options_oi_btc ?? 0).toLocaleString()} BTC</div>
            </>
          }
        />
      </div>

      {/* Divergence Scanner Banner */}
      {derivData?.divergence_scanner && (
        <SectionCard
          title={isVi ? 'Bộ Quét Phân Kỳ Giá – Open Interest – Funding' : 'Price – OI – Funding Divergence Scanner'}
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
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <TrafficLightBadge tone="info">
                  {isVi ? derivData.divergence_scanner.label_vi : derivData.divergence_scanner.label_en}
                </TrafficLightBadge>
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
                      Long Liq: <strong className="text-[#DC5757]">${Math.round(longUsd).toLocaleString()} ({longPct}%)</strong>
                      {' · '}
                      Short Liq: <strong className="text-[#16865C]">${Math.round(shortUsd).toLocaleString()} ({shortPct}%)</strong>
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
              (ex) => ex.status === 'live' && ex.open_interest_usd != null
            );
            const unavailableExchanges = derivData.exchanges.filter(
              (ex) => ex.status !== 'live' || ex.open_interest_usd == null
            );
            return (
              <div className="mt-4 pt-3 border-t border-[var(--border-card)] space-y-2.5">
                <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                  {isVi
                    ? `Phân bổ Open Interest theo sàn công khai (${liveExchanges.length} sàn đang LIVE):`
                    : `Open Interest breakdown across tracked public venues (${liveExchanges.length} LIVE):`}
                </div>
                <div className="flex flex-wrap gap-2">
                  {liveExchanges.map((ex) => (
                    <div
                      key={ex.exchange}
                      className="px-2.5 py-1 rounded-lg border text-[11px] font-mono flex items-center gap-1.5 bg-[var(--bg-elevated)] border-[var(--border-card)] text-[var(--text-primary)]"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-[#16865C]" />
                      <span className="font-sans font-semibold">{ex.exchange}:</span>
                      <span>
                        {ex.open_interest_usd != null
                          ? `$${(ex.open_interest_usd / 1e9).toFixed(2)}B`
                          : '—'}
                      </span>
                    </div>
                  ))}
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
              </div>
            );
          })()}
        </SectionCard>
      )}

      {/* Row 1.5: Free Sweep-Decayed Liquidation Leverage Heatmap (CoinGlass Alternative) */}
      {derivData?.liquidation_heatmap && derivData.liquidation_heatmap.bins.length > 0 && (() => {
        const hm = derivData.liquidation_heatmap!;
        const activeBin =
          selectedBinIdx != null && hm.bins[selectedBinIdx]
            ? hm.bins[selectedBinIdx]
            : null;
        const fmtM = (usd: number) =>
          usd >= 1e9 ? `$${(usd / 1e9).toFixed(2)}B` : `$${(usd / 1e6).toFixed(1)}M`;

        return (
          <SectionCard
            title={
              isVi
                ? 'Bản Đồ Ước Tính Cụm Thanh Lý Đòn Bẩy (10×–100× • Thay Thế CoinGlass — $0/Tháng)'
                : 'Estimated Leverage Liquidation Map (10×–100× • Free CoinGlass Alternative)'
            }
            subtitle={
              isVi
                ? `Mô hình quét thanh khoản 7 ngày gần nhất (${hm.candle_hours} nến 1H ${hm.candle_source} & OI $${(hm.tracked_oi_usd / 1e9).toFixed(2)}B), tự động loại bỏ các mốc giá đã bị quét để hiển thị cụm đòn bẩy còn tồn đọng.`
                : `Sweep-decayed 7D leverage cluster model (${hm.candle_hours}h ${hm.candle_source} & $${(hm.tracked_oi_usd / 1e9).toFixed(2)}B tracked OI), clearing crossed levels to expose surviving liquidation magnets.`
            }
            action={
              <TrafficLightBadge tone="warning" showDot={false}>
                <Flame className="w-3 h-3" />{' '}
                {isVi ? 'Mô Hình Ước Tính · Không Phải Sổ Sàn' : 'Estimated Model · Not Exchange Book'}
              </TrafficLightBadge>
            }
          >
            <div className="space-y-4">
              {/* Top Magnet Summary Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-[#DC5757]/30 bg-[#DC5757]/5 p-3.5">
                  <div className="text-[11px] font-semibold text-[#DC5757]">
                    {isVi ? 'Nam Châm Quét Long Lớn Nhất (Dưới Spot)' : 'Top Long Liquidation Magnet (Below Spot)'}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                      {hm.top_long_magnet ? `$${hm.top_long_magnet.priceUsd.toLocaleString('en-US')}` : '—'}
                    </span>
                    <span className="text-xs font-mono font-bold text-[#DC5757]">
                      {hm.top_long_magnet
                        ? `${fmtM(hm.top_long_magnet.estLiqUsd)} (${hm.top_long_magnet.distancePct.toFixed(1)}%)`
                        : '—'}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    {hm.top_long_magnet
                      ? `${isVi ? 'Vùng giá' : 'Band'}: ${hm.top_long_magnet.priceRangeLabel}`
                      : isVi
                      ? 'Chưa có cụm Long nổi bật'
                      : 'No active long cluster'}
                  </div>
                </div>

                <div className="rounded-xl border border-[#16865C]/30 bg-[#16865C]/5 p-3.5">
                  <div className="text-[11px] font-semibold text-[#16865C]">
                    {isVi ? 'Nam Châm Quét Short Lớn Nhất (Trên Spot)' : 'Top Short Liquidation Magnet (Above Spot)'}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-lg font-extrabold font-mono text-[var(--text-primary)] tabular-nums">
                      {hm.top_short_magnet ? `$${hm.top_short_magnet.priceUsd.toLocaleString('en-US')}` : '—'}
                    </span>
                    <span className="text-xs font-mono font-bold text-[#16865C]">
                      {hm.top_short_magnet
                        ? `${fmtM(hm.top_short_magnet.estLiqUsd)} (+${hm.top_short_magnet.distancePct.toFixed(1)}%)`
                        : '—'}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    {hm.top_short_magnet
                      ? `${isVi ? 'Vùng giá' : 'Band'}: ${hm.top_short_magnet.priceRangeLabel}`
                      : isVi
                      ? 'Chưa có cụm Short nổi bật'
                      : 'No active short cluster'}
                  </div>
                </div>

                <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {isVi ? 'Tổng Cụm Chưa Quét (±14% quanh Spot)' : 'Total Un-Swept Pools (±14% Around Spot)'}
                  </div>
                  <div className="flex items-baseline justify-between gap-2 mt-1">
                    <span className="text-sm font-extrabold font-mono text-[#DC5757] tabular-nums">
                      L: {fmtM(hm.total_long_cluster_usd)}
                    </span>
                    <span className="text-sm font-extrabold font-mono text-[#16865C] tabular-nums">
                      S: {fmtM(hm.total_short_cluster_usd)}
                    </span>
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] mt-0.5">
                    Spot: ${hm.spot_price_usd.toLocaleString('en-US')} · 10×/25×/50×/100×
                  </div>
                </div>
              </div>

              {/* Interactive 24-Bucket Heatmap Bar Chart */}
              <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    {activeBin
                      ? `${activeBin.dominantSide === 'LONG_LIQ' ? (isVi ? 'Cụm Quét Long' : 'Long Liq Pool') : (isVi ? 'Cụm Quét Short' : 'Short Liq Pool')}: $${activeBin.priceLow.toLocaleString()}–$${activeBin.priceHigh.toLocaleString()} (${activeBin.distancePct >= 0 ? '+' : ''}${activeBin.distancePct.toFixed(1)}%) → ${fmtM(activeBin.totalLiqEstUsd)}`
                      : isVi
                      ? 'Di chuột hoặc bấm vào từng cột giá để xem khối lượng ước tính bị thanh lý'
                      : 'Hover or click any price bucket to inspect estimated liquidation density'}
                  </span>
                  <span className="inline-flex items-center gap-3 text-[10.5px] font-mono text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#DC5757]" />
                      {isVi ? 'Long Liq (Dưới Spot)' : 'Long Liq (< Spot)'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#2563EB]" />
                      Spot
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-[#16865C]" />
                      {isVi ? 'Short Liq (Trên Spot)' : 'Short Liq (> Spot)'}
                    </span>
                  </span>
                </div>

                <div
                  className="grid gap-1 items-end h-36 pt-2"
                  style={{ gridTemplateColumns: `repeat(${hm.bins.length}, minmax(0, 1fr))` }}
                >
                  {hm.bins.map((bin, idx) => {
                    const isSpotBin =
                      hm.spot_price_usd >= bin.priceLow && hm.spot_price_usd <= bin.priceHigh;
                    const heightPct =
                      bin.totalLiqEstUsd > 0
                        ? Math.max(8, Math.round(bin.intensity * 100))
                        : isSpotBin
                        ? 100
                        : 4;
                    const isSelected = selectedBinIdx === idx;
                    const barColor = isSpotBin
                      ? 'bg-[#2563EB]'
                      : bin.dominantSide === 'LONG_LIQ'
                      ? bin.intensity > 0.65
                        ? 'bg-[#DC2626]'
                        : 'bg-[#DC5757]/80'
                      : bin.intensity > 0.65
                      ? 'bg-[#059669]'
                      : 'bg-[#16865C]/80';

                    return (
                      <button
                        key={bin.priceLow}
                        type="button"
                        onMouseEnter={() => setSelectedBinIdx(idx)}
                        onFocus={() => setSelectedBinIdx(idx)}
                        onClick={() => setSelectedBinIdx(idx)}
                        aria-label={`$${bin.priceLow.toLocaleString()}–$${bin.priceHigh.toLocaleString()}: ${fmtM(bin.totalLiqEstUsd)}`}
                        title={`$${bin.priceLow.toLocaleString()}–$${bin.priceHigh.toLocaleString()} (${bin.distancePct >= 0 ? '+' : ''}${bin.distancePct.toFixed(1)}%): ${fmtM(bin.totalLiqEstUsd)}`}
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

                <div className="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)] pt-1 border-t border-[var(--border-card)]">
                  <span>${hm.bins[0]?.priceLow.toLocaleString('en-US')} (-14%)</span>
                  <span className="font-bold text-[#2563EB]">
                    Spot ${hm.spot_price_usd.toLocaleString('en-US')}
                  </span>
                  <span>${hm.bins[hm.bins.length - 1]?.priceHigh.toLocaleString('en-US')} (+14%)</span>
                </div>
              </div>

              <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                {isVi ? hm.methodology_vi : hm.methodology_en}
              </div>
            </div>
          </SectionCard>
        );
      })()}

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
                {fmtCurrency(stressPreview.shockedSpot)}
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
                {isVi ? stressPreview.desk.regimeResult.labelVi : stressPreview.desk.regimeResult.labelEn}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {isVi ? 'Xác suất:' : 'Confidence:'} {stressPreview.desk.regimeResult.probabilityPct}%
              </div>
            </div>

            <div className="rounded-lg border border-[var(--border-card)] bg-[var(--bg-elevated)] p-3.5">
              <div className="text-[11px] text-[var(--text-muted)]">
                {isVi ? 'Hệ số mua DCA khuyến nghị' : 'Suggested DCA Multiplier'}
              </div>
              <div className="text-xl font-extrabold font-mono text-[#2563EB] tabular-nums mt-1">
                {stressPreview.desk.kellyMultiplier.toFixed(2)}×
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {stressPreview.desk.kellyMultiplier >= 1.2
                  ? isVi
                    ? 'Tăng tốc gom giá rẻ'
                    : 'Accelerate accumulation'
                  : stressPreview.desk.kellyMultiplier > 0
                  ? isVi
                    ? 'Mua đều kỷ luật'
                    : 'Steady DCA'
                  : isVi
                  ? 'Ngưng mua / Chốt lời dần'
                  : 'Pause buys / Scale out'}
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

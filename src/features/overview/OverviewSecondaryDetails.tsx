import React, { Suspense, lazy } from 'react';
import { ArrowRight, CheckCircle2, ChevronDown } from 'lucide-react';
import type { SignalTone } from '../../shared/ui/InstitutionalPrimitives';
import {
  FormulaDisclosure,
  MetricKpiCard,
  SectionCard,
  TrafficLightBadge,
} from '../../shared/ui/InstitutionalPrimitives';
import { ModuleBoundary } from '../../shared/ui/ModuleBoundary';
import { formatSignedPct } from '../../lib/formatters';
import {
  describeFearGreed,
  describeMempoolPlain,
  describeMvrvPlain,
  describeValuationVsFair,
} from '../../lib/plainQuantCopy';
import { navigateToTab } from '../../lib/router';
import type { useLiveV3Allocation } from '../../lib/useLiveV3Allocation';
import type { ActiveTab, MempoolData, TickerData } from '../../types';

const TradingViewAccumulationSplineChart = lazy(() =>
  import('./TradingViewAccumulationSplineChart').then((m) => ({
    default: m.TradingViewAccumulationSplineChart,
  }))
);

type LiveAllocation = ReturnType<typeof useLiveV3Allocation>;

export interface OverviewSecondaryDetailsProps {
  isVi: boolean;
  isPro: boolean;
  currency: 'USD' | 'VND';
  hasUsableQuote: boolean;
  canRenderModel: boolean;
  nowMs: number;
  sthDate: string | null | undefined;
  ticker: TickerData;
  mempool: MempoolData | null;
  fngVal: number;
  score: number;
  p2pPremiumPct: number;
  quantData: LiveAllocation['quantData'];
  unified: LiveAllocation['unified'];
  instDesk: LiveAllocation['instDesk'];
  livePrice: number;
  p2pRate: number;
}

export const OverviewSecondaryDetails: React.FC<OverviewSecondaryDetailsProps> = ({
  isVi,
  isPro,
  currency,
  hasUsableQuote,
  canRenderModel,
  nowMs,
  sthDate,
  ticker,
  mempool,
  fngVal,
  score,
  p2pPremiumPct,
  quantData,
  unified,
  instDesk,
  livePrice,
  p2pRate,
}) => {
  const valCopy = describeValuationVsFair(livePrice, unified.powerLawFairValue, isVi);
  const mvrvCopy = describeMvrvPlain(unified.mvrv, isVi);
  const fngCopy = describeFearGreed(fngVal, isVi);
  const feeSat = mempool?.halfHourFee ?? 2;
  const feeCopy = describeMempoolPlain(feeSat, livePrice, isVi);
  const txFeeVnd140Vb =
    livePrice > 1000 && p2pRate > 1000
      ? Math.round(((feeSat * 140) / 1e8) * livePrice * p2pRate)
      : 0;

  const valPct =
    unified.powerLawFairValue > 0
      ? ((livePrice - unified.powerLawFairValue) / unified.powerLawFairValue) * 100
      : 0;
  const mvrvGainPct = Math.round((unified.mvrv - 1) * 100);
  const nuplPct = Math.round((1 - 1 / Math.max(0.1, unified.mvrv)) * 100);
  const sthUnderWater = livePrice < unified.sthCostBasis;
  const daysSinceGenesis = Math.floor((nowMs - Date.UTC(2009, 0, 3)) / 86_400_000);
  const daysSinceAth = quantData.daysSinceCyclePeak ?? 409;

  const formatMoney = (usd: number) =>
    currency === 'VND'
      ? `${Math.round(usd * p2pRate).toLocaleString('vi-VN')} ₫`
      : `$${Math.round(usd).toLocaleString('en-US')}`;

  const coreQuestions: Array<{
    num: string;
    qVi: string;
    qEn: string;
    aVi: string;
    aEn: string;
    detailVi: string;
    detailEn: string;
    tone: SignalTone;
    targetTab: ActiveTab;
  }> = [
    {
      num: '01',
      qVi: 'Bitcoin hiện đang đắt hay rẻ?',
      qEn: 'Is Bitcoin cheap or expensive today?',
      aVi: hasUsableQuote ? valCopy.headline : 'Thiếu giá',
      aEn: hasUsableQuote ? valCopy.headline : 'No quote',
      detailVi: hasUsableQuote
        ? `Giá hiện tại đang chênh ${formatSignedPct(valPct, 1)} so với mô hình Power Law ($${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}). Xem nến ngày/tuần và các dải định giá lịch sử trên trang Thị Trường.`
        : 'Chưa nhận được báo giá Bitcoin hợp lệ.',
      detailEn: hasUsableQuote
        ? `Price trades ${formatSignedPct(valPct, 1)} relative to Power Law fair value ($${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}). Inspect full historical bands on Market.`
        : 'Waiting for a valid Bitcoin quote.',
      tone: hasUsableQuote ? (valPct <= -10 ? 'positive' : valPct <= 20 ? 'info' : 'warning') : 'neutral',
      targetTab: 'candles',
    },
    {
      num: '02',
      qVi: 'Dữ liệu On-Chain & Chu kỳ nói gì?',
      qEn: 'What do On-Chain & Cycles indicate?',
      aVi: !canRenderModel
        ? 'Chờ đồng bộ'
        : isPro
        ? `MVRV − 1: ${formatSignedPct(mvrvGainPct, 0)} · NUPL: ${formatSignedPct(nuplPct, 0)}`
        : mvrvCopy.headline,
      aEn: !canRenderModel
        ? 'Syncing'
        : isPro
        ? `MVRV − 1: ${formatSignedPct(mvrvGainPct, 0)} · NUPL: ${formatSignedPct(nuplPct, 0)}`
        : mvrvCopy.headline,
      detailVi: canRenderModel
        ? `MVRV ở ${unified.mvrv.toFixed(2)}× (Realized Price ~$${Math.round(unified.realizedPrice).toLocaleString('en-US')}), giá vốn STH${unified.sthCostBasisIsEstimate ? ' (ước tính)' : ''} ~$${Math.round(unified.sthCostBasis).toLocaleString('en-US')}.`
        : 'Đang chờ đồng bộ dữ liệu chu kỳ & on-chain.',
      detailEn: canRenderModel
        ? `MVRV sits at ${unified.mvrv.toFixed(2)}× (Realized Price ~$${Math.round(unified.realizedPrice).toLocaleString('en-US')}) with STH cost basis${unified.sthCostBasisIsEstimate ? ' (est.)' : ''} near $${Math.round(unified.sthCostBasis).toLocaleString('en-US')}.`
        : 'Waiting for cycle and on-chain telemetry.',
      tone: canRenderModel ? (sthUnderWater ? 'warning' : unified.mvrv <= 1.5 ? 'positive' : 'warning') : 'neutral',
      targetTab: 'models',
    },
    {
      num: '03',
      qVi: 'Đòn bẩy phái sinh có quá nóng?',
      qEn: 'Is leverage overheated?',
      aVi: isVi ? 'Xem mẫu từng sàn' : 'Check venue coverage',
      aEn: 'Check venue coverage',
      detailVi: 'Kiểm tra funding, OI và thanh lý đa sàn ở trang Phái Sinh.',
      detailEn: 'Review multi-venue funding, OI, and liquidations on Derivatives.',
      tone: 'info',
      targetTab: 'derivatives',
    },
    {
      num: '04',
      qVi: 'Khoảng giá theo mô hình 90 ngày?',
      qEn: '90-day model range?',
      aVi: canRenderModel
        ? `${formatMoney(instDesk.cone90d.p10)}–${formatMoney(instDesk.cone90d.p90)}`
        : isVi ? 'Thiếu giá' : 'No quote',
      aEn: canRenderModel
        ? `${formatMoney(instDesk.cone90d.p10)}–${formatMoney(instDesk.cone90d.p90)}`
        : 'No quote',
      detailVi: 'P10–P90 là dải 80% danh nghĩa từ mô hình OU, P50 là trung vị. Kiểm định live còn hạn chế.',
      detailEn: 'Nominal 80% P10–P90 OU band with P50 median. Live coverage verification is still limited.',
      tone: 'info',
      targetTab: 'quant',
    },
    {
      num: '05',
      qVi: 'Kiểm tra được gì từ SHA-256?',
      qEn: 'What does SHA-256 verify?',
      aVi: isVi ? 'Đối chiếu lô D1' : 'Check D1 batch integrity',
      aEn: 'Check D1 batch integrity',
      detailVi: 'Đối chiếu tính toàn vẹn chuỗi hash, bằng chứng thời gian và giới hạn đối soát giá.',
      detailEn: 'Review hash chain integrity, timestamp evidence, and reconciliation limits.',
      tone: 'info',
      targetTab: 'verify',
    },
  ];

  return (
    <>
      {/* 5 Core Market Questions */}
      <SectionCard
        title={isVi ? '5 Câu Hỏi Cốt Lõi Về Thị Trường' : '5 Core Market Research Questions'}
        subtitle={
          isVi
            ? 'Mở từng dòng để xem tóm tắt nhanh hoặc chuyển tới trang phân tích chi tiết.'
            : 'Expand any row for a concise explanation or jump to its workspace.'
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

      {/* 4 Market Health KPI Cards */}
      {canRenderModel && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <MetricKpiCard
            label={isVi ? '1. Giá So Với Dài Hạn' : '1. Valuation vs Fair Value'}
            value={`${valPct >= 0 ? '+' : ''}${valPct.toFixed(1)}%`}
            delta={`Fair $${Math.round(unified.powerLawFairValue).toLocaleString('en-US')}`}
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
            technicalLabel={isVi ? 'Công thức Power Law & AHR999' : 'Power Law & AHR999 Details'}
            technicalDetails={
              <>
                <div>
                  Power Law: 10^(5.65×log10({daysSinceGenesis}d) − 16.603) = $
                  {Math.round(unified.powerLawFairValue).toLocaleString('en-US')}
                </div>
                <div>
                  Mod-AHR999: {unified.ahr999.toFixed(2)} · Mayer: {unified.mayerMultiple.toFixed(2)}×
                </div>
                <div>
                  200D SMA: ${Math.round(unified.sma200d).toLocaleString('en-US')} · Đỉnh→Nay:{' '}
                  {daysSinceAth} ngày
                </div>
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
                  ? `Mạng lưới ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}% · STH lỗ ${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
                  : `Net ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}% · STH ${unified.sthDiscountPct.toFixed(1)}%`
                : mvrvCopy.headline
            }
            plainExplanation={
              isVi
                ? `MVRV − 1 = ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}%. Nhóm mua ngắn hạn STH (~$${Math.round(unified.sthCostBasis).toLocaleString('en-US')}) đang ${
                    sthUnderWater
                      ? `tạm lỗ ${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
                      : `lãi +${Math.abs(unified.sthDiscountPct).toFixed(1)}%`
                  }.`
                : `MVRV − 1 = ${mvrvGainPct >= 0 ? '+' : ''}${mvrvGainPct}%. 155D STH (~$${Math.round(unified.sthCostBasis).toLocaleString('en-US')}) sit ${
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
            technicalLabel={isVi ? 'Realized & Giá vốn STH' : 'Cost-Basis Anchors'}
            technicalDetails={
              <>
                <div>
                  Realized Price: ${Math.round(unified.realizedPrice).toLocaleString('en-US')} (NUPL{' '}
                  {nuplPct >= 0 ? '+' : ''}
                  {nuplPct}%)
                </div>
                <div>
                  {isVi ? 'Cung hoạt động:' : 'Active supply:'} $
                  {Math.round(unified.institutionalInput.trueMarketMeanPrice).toLocaleString('en-US')} (AVIV{' '}
                  {unified.avivRatio.toFixed(2)}×)
                </div>
                <div>
                  {unified.sthCostBasisIsEstimate
                    ? 'STH 155D (model)'
                    : `STH (${sthDate || '—'})`}{' '}
                  ${Math.round(unified.sthCostBasis).toLocaleString('en-US')} (
                  {unified.sthDiscountPct >= 0 ? '+' : ''}
                  {unified.sthDiscountPct.toFixed(1)}%)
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
            technicalLabel={isVi ? 'Markov & Biến động' : 'Markov & Volatility'}
            technicalDetails={
              <>
                <div>
                  Markov: {isVi ? instDesk.regimeResult.labelVi : instDesk.regimeResult.labelEn} (
                  {instDesk.regimeResult.probabilityPct}%)
                </div>
                <div>
                  Vol (DVOL/Ann):{' '}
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
                <div>
                  Kelly: {instDesk.kellyMultiplier.toFixed(2)}× (Payoff{' '}
                  {instDesk.payoffRatio.toFixed(2)}×)
                </div>
              </>
            }
          />

          <MetricKpiCard
            label={isVi ? '4. Phí Mạng & Tỷ Giá P2P' : '4. Network Fee & VN P2P Rate'}
            value={`${feeSat} sat/vB`}
            delta={`${Math.round(p2pRate).toLocaleString('vi-VN')} ₫`}
            tone={feeSat <= 10 ? 'positive' : feeSat <= 30 ? 'warning' : 'negative'}
            badgeText={feeCopy.status}
            plainExplanation={
              txFeeVnd140Vb > 0 && isVi
                ? `${feeCopy.detail} Phí chuyển ~140 vB hiện khoảng ${txFeeVnd140Vb.toLocaleString('vi-VN')} ₫.`
                : feeCopy.detail
            }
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
            technicalLabel={isVi ? 'Chi tiết phí & tỷ giá' : 'Mempool & FX Details'}
            technicalDetails={
              <>
                <div>
                  Fast / 30m / Eco: {mempool?.fastestFee ?? 3} / {feeSat} / {mempool?.economyFee ?? 1} sat/vB
                </div>
                <div>
                  USD/VND: {Math.round(ticker.officialUsdVndRate || 25450).toLocaleString('vi-VN')} ₫
                </div>
                <div>P2P Premium: {p2pPremiumPct.toFixed(2)}%</div>
              </>
            }
          />
        </div>
      )}

      {/* Interactive Valuation Floors Chart */}
      <SectionCard
        title={
          isVi
            ? 'Giá Bitcoin So Với 4 Mốc Giá Vốn Lịch Sử'
            : 'Bitcoin Daily Close vs 4 Historical Cost Anchors'
        }
        subtitle={
          isVi
            ? 'Giá đóng cửa theo ngày UTC và các đường giá vốn tham khảo.'
            : 'UTC daily closes and indicative valuation layers.'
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
        <ModuleBoundary vi={isVi}>
          <Suspense
            fallback={
              <div className="h-[340px] w-full animate-pulse rounded-xl bg-slate-200/60 dark:bg-slate-800/50" />
            }
          >
            <TradingViewAccumulationSplineChart isVi={isVi} />
          </Suspense>
        </ModuleBoundary>
      </SectionCard>

      {/* 6-Pillar Confluence Audit */}
      {canRenderModel && (
        <FormulaDisclosure
          defaultOpen={isPro}
          summary={
            isVi
              ? `Chi tiết 6 trụ cột chấm điểm (${score}/100)`
              : `6-Pillar Confluence Audit (${score}/100)`
          }
        >
          <div
            tabIndex={0}
            role="region"
            aria-label={
              isVi ? 'Bảng chấm điểm 6 trụ cột định lượng' : '6-Pillar Quant Score Table'
            }
            className="quant-table-wrapper mt-1"
          >
            <table className="text-xs text-left">
              <thead>
                <tr className="border-b border-[var(--border-card)] text-[11px] font-bold text-[var(--text-muted)]">
                  <th className="py-2.5 px-3">{isVi ? 'Trụ cột' : 'Pillar'}</th>
                  <th className="py-2.5 px-3">{isVi ? 'Chỉ số' : 'Reading'}</th>
                  <th className="py-2.5 px-3 text-right">{isVi ? 'Điểm' : 'Score'}</th>
                  <th className="py-2.5 px-3">{isVi ? 'Trạng thái' : 'Status'}</th>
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
                        .replace(
                          /\$(\d{4,})(\.\d+)?M\b/g,
                          (_m, n: string, d?: string) =>
                            `$${Number(n).toLocaleString('en-US')}${d || ''}M`
                        )}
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
                        <span>{(sig.action || '').replace(/(\d)x\b/g, '$1×')}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FormulaDisclosure>
      )}
    </>
  );
};

import React, { useMemo } from 'react';
import { AlertTriangle, ShieldAlert, ShieldCheck } from 'lucide-react';

export interface InvalidationRiskInput {
  spotPrice: number;
  realizedPrice: number;
  sma200w: number;
  dvolPct: number;
  us10yYieldPct: number | null;
  etfFlow7dUsdM: number | null;
  headwindIndex: number;
}

export interface InvalidationConditionItem {
  id: 'realized_floor' | 'macro_yield_vol' | 'etf_outflow';
  titleVi: string;
  titleEn: string;
  detailVi: string;
  detailEn: string;
  status: 'TRIGGERED' | 'WATCHING' | 'SAFE';
}

export interface InvalidationEvaluation {
  leverageAlertLevel: 'EXTREME' | 'ELEVATED' | 'STANDARD';
  leverageHeadlineVi: string;
  leverageHeadlineEn: string;
  leverageDetailVi: string;
  leverageDetailEn: string;
  conditions: InvalidationConditionItem[];
}

/**
 * Evaluates structural model invalidation thresholds and zero-leverage rules
 * strictly from live spot, cost basis, DVOL/BVIV, US10Y yield, and 7D ETF flows.
 */
export function evaluateInvalidationAndLeverageRisk(
  input: InvalidationRiskInput
): InvalidationEvaluation {
  const spot = Number.isFinite(input.spotPrice) && input.spotPrice > 0 ? input.spotPrice : 65000;
  const rp = Number.isFinite(input.realizedPrice) && input.realizedPrice > 0 ? input.realizedPrice : 51700;
  const sma200w = Number.isFinite(input.sma200w) && input.sma200w > 0 ? input.sma200w : 55000;
  const dvol = Number.isFinite(input.dvolPct)
    ? input.dvolPct <= 2.5
      ? input.dvolPct * 100
      : input.dvolPct
    : 45;
  const us10y = input.us10yYieldPct != null && Number.isFinite(input.us10yYieldPct) ? input.us10yYieldPct : null;
  const etf7d = input.etfFlow7dUsdM != null && Number.isFinite(input.etfFlow7dUsdM) ? input.etfFlow7dUsdM : null;
  const hw = Number.isFinite(input.headwindIndex) ? input.headwindIndex : 0;

  let leverageAlertLevel: 'EXTREME' | 'ELEVATED' | 'STANDARD' = 'STANDARD';
  if (dvol >= 80 || (us10y !== null && us10y >= 5.0)) {
    leverageAlertLevel = 'EXTREME';
  } else if (dvol >= 60 || (us10y !== null && us10y >= 4.5) || hw >= 0.45) {
    leverageAlertLevel = 'ELEVATED';
  }

  const belowRealized = spot < rp;
  const below200w = spot < sma200w;
  const deepBreakFloor = Math.round(Math.min(rp, sma200w) * 0.85);

  const macroTriggered = dvol >= 80 || (us10y !== null && us10y >= 5.0);
  const macroWatching = !macroTriggered && (dvol >= 55 || (us10y !== null && us10y >= 4.35));

  const etfOutflowTriggered = etf7d !== null && etf7d <= -750;
  const etfOutflowWatching = !etfOutflowTriggered && etf7d !== null && etf7d < 0;

  const conditions: InvalidationConditionItem[] = [
    {
      id: 'realized_floor',
      titleVi: belowRealized
        ? `Thủng dưới Realized Price ($${Math.round(rp).toLocaleString('en-US')})`
        : `Đóng nến tuần thủng Realized Price ($${Math.round(rp).toLocaleString('en-US')}) & 200W MA ($${Math.round(sma200w).toLocaleString('en-US')})`,
      titleEn: belowRealized
        ? `Trading below Realized Price ($${Math.round(rp).toLocaleString('en-US')})`
        : `Weekly close below Realized Price ($${Math.round(rp).toLocaleString('en-US')}) & 200W MA ($${Math.round(sma200w).toLocaleString('en-US')})`,
      detailVi: belowRealized || below200w
        ? `Spot đang dưới mốc giá vốn cấu trúc ($${Math.round(rp).toLocaleString('en-US')}). Nếu mất thêm vùng phòng thủ sâu ~$${deepBreakFloor.toLocaleString('en-US')}, luận điểm hồi quy chữ V bị vô hiệu — ưu tiên giãn nhịp Limit thay vì bắt đáy một lần.`
        : `Giữ vững trên $${Math.round(rp).toLocaleString('en-US')} duy trì cấu trúc tích lũy lành mạnh; mất mốc này sẽ mở rủi ro kiểm định vùng ~$${deepBreakFloor.toLocaleString('en-US')}.`,
      detailEn: belowRealized || below200w
        ? `Spot sits beneath structural cost basis ($${Math.round(rp).toLocaleString('en-US')}). Losing ~$${deepBreakFloor.toLocaleString('en-US')} invalidates quick V-recovery expectations; stagger Limit tranches instead of lump-sum buying.`
        : `Holding above $${Math.round(rp).toLocaleString('en-US')} preserves structural support; losing it shifts risk toward ~$${deepBreakFloor.toLocaleString('en-US')}.`,
      status: belowRealized && below200w ? 'TRIGGERED' : belowRealized || below200w ? 'WATCHING' : 'SAFE',
    },
    {
      id: 'macro_yield_vol',
      titleVi: 'Sốc biến động & Lãi suất (BVIV/DVOL ≥ 80–100 hoặc US10Y > 5.0%)',
      titleEn: 'Volatility & Yield Shock (BVIV/DVOL ≥ 80–100 or US10Y > 5.0%)',
      detailVi: `Hiện tại DVOL ${dvol.toFixed(1)}%${
        us10y !== null ? ` · US10Y ${us10y.toFixed(2)}%` : ''
      }. Khi biến động quyền chọn vượt 80–100 hoặc lợi suất 10Y vượt 5.0%, độ tương quan rủi ro vĩ mô tăng vọt khiến phân tích kỹ thuật ngắn hạn mất hiệu lực.`,
      detailEn: `Current DVOL ${dvol.toFixed(1)}%${
        us10y !== null ? ` · US10Y ${us10y.toFixed(2)}%` : ''
      }. Volatility spikes above 80–100 or 10Y yields > 5.0% trigger systemic correlation shocks that override short-term technicals.`,
      status: macroTriggered ? 'TRIGGERED' : macroWatching ? 'WATCHING' : 'SAFE',
    },
    {
      id: 'etf_outflow',
      titleVi: 'Áp lực rút ròng US Spot ETF kéo dài (7D Net Flow ≤ -$750M)',
      titleEn: 'Sustained US Spot ETF Net Outflows (7D Flow ≤ -$750M)',
      detailVi:
        etf7d !== null
          ? `Dòng tiền 7D hiện ở mức ${etf7d >= 0 ? '+' : '-'}$${Math.round(Math.abs(etf7d)).toLocaleString('en-US')}M. Tổ chức Mỹ bán ròng liên tục làm chậm quá trình tạo đáy ngay cả khi MVRV rẻ.`
          : 'Đang theo dõi xung dòng tiền ETF hàng tuần để xác nhận lực hấp thụ cung dài hạn.',
      detailEn:
        etf7d !== null
          ? `Trailing 7D ETF flow sits at ${etf7d >= 0 ? '+' : '-'}$${Math.round(Math.abs(etf7d)).toLocaleString('en-US')}M. Persistent institutional outflows prolong bottom consolidation regardless of MVRV.`
          : 'Monitoring weekly ETF net flows to confirm institutional spot absorption.',
      status: etfOutflowTriggered ? 'TRIGGERED' : etfOutflowWatching ? 'WATCHING' : 'SAFE',
    },
  ];

  const leverageHeadlineVi =
    leverageAlertLevel === 'EXTREME'
      ? 'Cảnh Báo Đỏ: 0% Đòn Bẩy / Cấm Margin & Futures'
      : leverageAlertLevel === 'ELEVATED'
      ? 'Kỷ Luật Bắt Buộc: 0% Đòn Bẩy · Chỉ Spot Tự Lưu Ký'
      : 'Nguyên Tắc Vốn: 0% Đòn Bẩy · 100% Spot DCA';

  const leverageHeadlineEn =
    leverageAlertLevel === 'EXTREME'
      ? 'Red Alert: Strict 0% Leverage · Zero Margin/Futures'
      : leverageAlertLevel === 'ELEVATED'
      ? 'Mandatory Discipline: 0% Leverage · Spot Only'
      : 'Capital Rule: 0% Leverage · 100% Spot DCA';

  const leverageDetailVi =
    leverageAlertLevel === 'EXTREME'
      ? `Biến động hàm ý (${dvol.toFixed(1)}%) hoặc US10Y (${us10y != null ? `${us10y.toFixed(2)}%` : 'cao'}) đang ở vùng cực đoan — râu nến quét thanh lý ±15% có thể xảy ra bất kỳ lúc nào.`
      : `Gió ngược hiện ở mức ${(hw * 100).toFixed(0)}% (DVOL ${dvol.toFixed(1)}%${
          us10y != null ? `, US10Y ${us10y.toFixed(2)}%` : ''
        }). Tuyệt đối không vay Margin/Perp để không bị cháy tài khoản trước khi chu kỳ hồi phục.`;

  const leverageDetailEn =
    leverageAlertLevel === 'EXTREME'
      ? `Implied vol (${dvol.toFixed(1)}%) or US10Y (${us10y != null ? `${us10y.toFixed(2)}%` : 'elevated'}) sits in an extreme stress regime — sudden ±15% liquidation wicks invalidate leveraged positions.`
      : `Active headwind index ${(hw * 100).toFixed(0)}% (DVOL ${dvol.toFixed(1)}%${
          us10y != null ? `, US10Y ${us10y.toFixed(2)}%` : ''
        }). Maintain 100% Spot exposure to survive multi-month bottoming chop.`;

  return {
    leverageAlertLevel,
    leverageHeadlineVi,
    leverageHeadlineEn,
    leverageDetailVi,
    leverageDetailEn,
    conditions,
  };
}

interface InvalidationBoxProps extends InvalidationRiskInput {
  isVi: boolean;
  isPro?: boolean;
  daysSinceAth?: number;
  sthDiscountPct?: number;
  referenceRatios?: React.ReactNode;
}

export const InvalidationBox: React.FC<InvalidationBoxProps> = ({
  isVi,
  isPro = true,
  spotPrice,
  realizedPrice,
  sma200w,
  dvolPct,
  us10yYieldPct,
  etfFlow7dUsdM,
  headwindIndex,
  daysSinceAth,
  sthDiscountPct,
  referenceRatios,
}) => {
  const [showTechnicalDetails, setShowTechnicalDetails] = React.useState(false);
  const evaluation = useMemo(
    () =>
      [spotPrice,realizedPrice,sma200w,dvolPct].every(x => Number.isFinite(x) && x > 0)
      ? evaluateInvalidationAndLeverageRisk({
        spotPrice,
        realizedPrice,
        sma200w,
        dvolPct,
        us10yYieldPct,
        etfFlow7dUsdM,
        headwindIndex,
      }) : null,
    [spotPrice, realizedPrice, sma200w, dvolPct, us10yYieldPct, etfFlow7dUsdM, headwindIndex]
  );

  if (!evaluation) {
    const valid = (n:number) => Number.isFinite(n) && n > 0;
    const gap = (price:number) => valid(price) && valid(spotPrice) ? ((spotPrice/price-1)*100).toFixed(1)+'%'
      : isVi ? 'Chưa đối chiếu' : 'Not comparable';
    const dvol = valid(dvolPct) ? (dvolPct <= 2.5 ? dvolPct*100 : dvolPct).toFixed(1)+'%' : '—';
    return <section data-testid="invalidation-box" className="rounded-xl border border-[var(--border-card)] p-3 text-xs leading-relaxed">
      <strong>{isVi ? 'Phản biện ngược' : 'Counter-thesis'}</strong>
      <div data-testid="partial-invalidation" className="text-[var(--text-secondary)]">
        <p>{isVi ? 'Chưa đủ dữ liệu còn hạn để kết luận chung.' : 'Insufficient current data for a joint conclusion.'}</p>
        {referenceRatios}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-1 tabular-nums">
          {!referenceRatios && <><span>Spot / RP · {gap(realizedPrice)}</span>
          <span>Spot / MA 200W · {gap(sma200w)}</span></>}
          <span>DVOL · {dvol}</span>
          <span>ETF 7D · {Number.isFinite(etfFlow7dUsdM) ? etfFlow7dUsdM+' M USD' : '—'}</span>
        </div>
      </div>
    </section>;
  }
  const eligibleCount = Number.isFinite(etfFlow7dUsdM) ? 3 : 2;
  const triggeredCount = evaluation.conditions.filter((c) => c.status === 'TRIGGERED').length;
  const showTechnicalCards = isPro || showTechnicalDetails;

  return (
    <section
      data-testid="invalidation-box"
      className="rounded-xl border border-[#D97706]/35 bg-[#D97706]/[0.05] dark:bg-amber-500/[0.08] p-3.5 space-y-2.5"
    >
      {isPro && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#B45309] dark:text-amber-300 shrink-0" aria-hidden="true" />
            <h3 className="text-xs sm:text-[13px] font-extrabold text-[#B45309] dark:text-amber-300">
              {isVi
                ? 'Phản Biện Ngược & Điều Kiện Vô Hiệu Luận Điểm (Model Invalidation)'
                : 'Devil’s Advocate & Thesis Invalidation Conditions'}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[10.5px] font-mono">
            {daysSinceAth != null && sthDiscountPct != null && (
              <span className="text-[var(--text-muted)] whitespace-nowrap">
                {isVi
                  ? `Đỉnh→Nay: ${daysSinceAth}d · STH: ${sthDiscountPct.toFixed(1)}%`
                  : `Peak→Now: ${daysSinceAth}d · STH: ${sthDiscountPct.toFixed(1)}%`}
              </span>
            )}
            <span
              className={`px-2 py-0.5 rounded-full font-bold border whitespace-nowrap ${
                triggeredCount > 0
                  ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                  : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
              }`}
            >
              {triggeredCount > 0
                ? `${triggeredCount}/${eligibleCount} ${isVi ? 'Đang kích hoạt' : 'Active'}`
                : isVi
                ? `Đang giám sát ${eligibleCount} chốt chặn`
                : `Monitoring ${eligibleCount} triggers`}
            </span>
          </div>
        </div>
      )}

      {referenceRatios}
      {/* Zero-Leverage Enforcement Banner */}
      <div
        data-testid="zero-leverage-warning"
        className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] ${
          evaluation.leverageAlertLevel === 'EXTREME'
            ? 'border-rose-500/40 bg-rose-500/12 text-rose-800 dark:text-rose-200'
            : 'border-amber-500/35 bg-[var(--bg-surface)] text-[var(--text-primary)]'
        }`}
      >
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              evaluation.leverageAlertLevel === 'EXTREME'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-[#D97706]'
            }`}
            aria-hidden="true"
          />
          {isPro ? (
            <div className="space-y-0.5">
              <div className="font-bold">
                {isVi ? evaluation.leverageHeadlineVi : evaluation.leverageHeadlineEn}
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                {isVi ? evaluation.leverageDetailVi : evaluation.leverageDetailEn}
              </p>
            </div>
          ) : (
            <p className="text-[11.5px] leading-snug">
              <span className="font-extrabold">
                {isVi ? '0% Đòn bẩy (Cấm Margin/Futures)' : '0% Leverage (No Margin/Futures)'}
              </span>
              {' — '}
              <span>
                {isVi
                  ? evaluation.leverageAlertLevel === 'EXTREME'
                    ? 'ETF Mỹ đang rút ròng và biến động rất mạnh.'
                    : 'Ưu tiên giữ 100% Spot dài hạn để tránh rủi ro thanh lý.'
                  : evaluation.leverageDetailEn}
              </span>
            </p>
          )}
        </div>
        {!isPro && (
          <button
            type="button"
            data-testid="invalidation-toggle-details"
            onClick={() => setShowTechnicalDetails((v) => !v)}
            className="text-[11px] font-bold px-2.5 py-1 rounded-lg border border-rose-500/30 bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer shrink-0"
          >
            {showTechnicalDetails
              ? isVi
                ? 'Ẩn 3 điều kiện kỹ thuật'
                : 'Hide 3 technical conditions'
              : isVi
              ? 'Xem 3 điều kiện kỹ thuật'
              : 'View 3 technical conditions'}
          </button>
        )}
      </div>

      {/* 3 Falsifiable Invalidation Conditions */}
      {showTechnicalCards && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          {evaluation.conditions.map((cond) => cond.id === 'etf_outflow' && !Number.isFinite(etfFlow7dUsdM)
            ? <div key={cond.id} className="p-2.5 text-xs">ETF 7D · {isVi ? 'Chưa đủ dữ liệu' : 'Unavailable'}</div>
            : (
            <div
              key={cond.id}
              className="min-w-0 rounded-lg border border-[var(--border-card)] bg-[var(--bg-surface)] p-2.5 space-y-1"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] font-bold text-[var(--text-primary)] leading-snug">
                  {isVi ? cond.titleVi : cond.titleEn}
                </span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold uppercase whitespace-nowrap shrink-0 ${
                    cond.status === 'TRIGGERED'
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : cond.status === 'WATCHING'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {cond.status === 'TRIGGERED'
                    ? isVi
                      ? 'Kích hoạt'
                      : 'Active'
                    : cond.status === 'WATCHING'
                    ? isVi
                      ? 'Theo dõi'
                      : 'Watch'
                    : isVi
                    ? 'An toàn'
                    : 'Safe'}
                </span>
              </div>
              <p className="text-[10.5px] text-[var(--text-secondary)] leading-relaxed">
                {isVi ? cond.detailVi : cond.detailEn}
              </p>
            </div>
          ))}
        </div>
      )}

      {showTechnicalCards && (
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--text-muted)]">
          <ShieldCheck className="w-3.5 h-3.5 text-[#16865C] shrink-0" aria-hidden="true" />
          <span>
            {isVi
              ? 'Kết quả tính toán tự động từ mô hình định lượng, không phải khuyến nghị đầu tư tài chính.'
              : 'Automated quantitative model output — not financial or investment advice.'}
          </span>
        </div>
      )}
    </section>
  );
};

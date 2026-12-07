import type { SignalTone } from '../../shared/ui/InstitutionalPrimitives';
import type { V61HardGateDecision } from './v61HardGateEngine';

export interface DualHorizonSynthesisInput {
  cycleScore: number;
  dcaMultiplier: number;
  bmaProbUpPct: number | null;
  bmaBias: 'BULLISH' | 'NEUTRAL' | 'BEARISH' | null;
  headwindIndex: number;
  markovRegimeLabelVi: string;
  markovRegimeLabelEn: string;
  hardGateDecision?: V61HardGateDecision;
  isVi: boolean;
  isPro?: boolean;
}

export interface DualHorizonSynthesisResult {
  cycleTier: {
    horizonLabel: string;
    title: string;
    badgeText: string;
    shortBadgeText: string;
    tone: SignalTone;
    purpose: string;
  };
  momentumTier: {
    horizonLabel: string;
    title: string;
    badgeText: string;
    shortBadgeText: string;
    probUpPct: number;
    bias: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
    isEstimatedFromHeadwind: boolean;
    tone: SignalTone;
    purpose: string;
  };
  synthesizedVerdict: string;
  executionDirective: string;
}

/**
 * Resolves apparent tension between long-horizon Contrarian Cycle Score (e.g. 92/100 Deep Value)
 * and short-horizon 30D Momentum / BMA Risk-Off (e.g. BMA P(Up) 30.1% — BEARISH) by separating
 * Sizing (1-3Y Valuation) from Pacing & Leverage Control (30D Momentum).
 */
export function buildDualHorizonSynthesis(
  input: DualHorizonSynthesisInput
): DualHorizonSynthesisResult {
  const score = Math.max(0, Math.min(100, Math.round(input.cycleScore || 50)));
  const mult = Number.isFinite(input.dcaMultiplier) ? input.dcaMultiplier : 1.0;
  const isVi = input.isVi;
  const isPro = input.isPro ?? true;

  // Tầng 1: Định giá Chu kỳ dài hạn (1–3 năm) -> căn cứ Hệ số DCA (tôn trọng nhãn trung thực Hard Gate v6.1)
  const cycleIsDeepValue = score >= 70;
  const cycleIsFair = score >= 45 && score < 70;
  const cycleTone: SignalTone = input.hardGateDecision
    ? input.hardGateDecision.badgeTone
    : cycleIsDeepValue
    ? 'positive'
    : cycleIsFair
    ? 'info'
    : score >= 30
    ? 'warning'
    : 'negative';

  const cycleBadge = input.hardGateDecision
    ? `${score}/100 · ${isVi ? input.hardGateDecision.labelVi : input.hardGateDecision.labelEn}`
    : isVi
    ? cycleIsDeepValue
      ? `${score}/100 · Vùng chiết khấu sâu (Chờ dòng tiền)`
      : cycleIsFair
      ? `${score}/100 · Vùng Gom Đều`
      : score >= 30
      ? `${score}/100 · Trung Tính Thận Trọng`
      : `${score}/100 · Vùng mở rộng / Phân phối`
    : cycleIsDeepValue
    ? `${score}/100 · Deep Discount (Awaiting Flow)`
    : cycleIsFair
    ? `${score}/100 · Fair Value DCA`
    : score >= 30
    ? `${score}/100 · Caution Zone`
    : `${score}/100 · Overheated`;

  // Tầng 2: Xung lượng ngắn hạn (30 ngày) -> ưu tiên BMA thật từ Worker, fallback Headwind H(t) trước khi Worker xong
  const hasRealBma =
    input.bmaProbUpPct !== null && Number.isFinite(input.bmaProbUpPct) && input.bmaBias !== null;
  const fallbackProbUp = Number(Math.max(20, Math.min(80, 62 - input.headwindIndex * 34)).toFixed(1));
  const resolvedProbUp = hasRealBma ? (input.bmaProbUpPct as number) : fallbackProbUp;
  const resolvedBias: 'BULLISH' | 'NEUTRAL' | 'BEARISH' = hasRealBma
    ? (input.bmaBias as 'BULLISH' | 'NEUTRAL' | 'BEARISH')
    : resolvedProbUp >= 54
    ? 'BULLISH'
    : resolvedProbUp <= 46
    ? 'BEARISH'
    : 'NEUTRAL';

  const momentumTone: SignalTone =
    resolvedBias === 'BULLISH' ? 'positive' : resolvedBias === 'BEARISH' ? 'warning' : 'info';

  const momentumBadge = isVi
    ? resolvedBias === 'BEARISH'
      ? `Thận Trọng / Risk-Off · BMA P(Up) ${resolvedProbUp.toFixed(1)}%`
      : resolvedBias === 'BULLISH'
      ? `Thuận Xu Hướng · BMA P(Up) ${resolvedProbUp.toFixed(1)}%`
      : `Đi Ngang / Giằng Co · BMA P(Up) ${resolvedProbUp.toFixed(1)}%`
    : resolvedBias === 'BEARISH'
    ? `Risk-Off Caution · BMA P(Up) ${resolvedProbUp.toFixed(1)}%`
    : resolvedBias === 'BULLISH'
    ? `Trend Aligned · BMA P(Up) ${resolvedProbUp.toFixed(1)}%`
    : `Balanced Chop · BMA P(Up) ${resolvedProbUp.toFixed(1)}%`;

  // Ma trận phối hợp 2 tầng + Khóa An Toàn 3 lớp (Hard Gate v6.1 Synthesis Rule Engine)
  let synthesizedVerdict: string;
  let executionDirective: string;

  if (input.hardGateDecision?.gateState === 'DEEP_DISCOUNT_UNCONFIRMED') {
    synthesizedVerdict = isVi
      ? isPro
        ? 'Vùng chiết khấu sâu nhưng dòng tiền ETF/Coinbase & BMA 30D chưa xác nhận đáy — Khóa an toàn đang giữ phanh tránh bắt dao rơi.'
        : 'Giá rẻ dài hạn nhưng dòng tiền lớn đang rút ròng — Bộ phanh tự động đang giảm tốc độ mua để tránh mua hớ.'
      : 'Valuation sits in deep discount, yet negative ETF/Coinbase flows and BMA 30D block aggressive sizing to avoid catching falling knives.';
    executionDirective = isVi
      ? isPro
        ? `Khóa Kelly > 1.0×: chỉ giải ngân ${mult.toFixed(2)}× (${input.hardGateDecision.minMultiplier.toFixed(1)}×–${input.hardGateDecision.maxMultiplier.toFixed(1)}×) qua DCA nhỏ hoặc rải Limit sâu, tuyệt đối không dùng đòn bẩy.`
        : `Bộ phanh tự động (giảm tốc độ mua): chỉ giải ngân ${mult.toFixed(2)}× mức chuẩn bằng DCA nhỏ hoặc đặt lệnh chờ ở vùng giá thấp hơn, tuyệt đối không dùng đòn bẩy.`
      : `Lock Kelly > 1.0x: keep deployment at ${mult.toFixed(2)}x (${input.hardGateDecision.minMultiplier.toFixed(1)}x–${input.hardGateDecision.maxMultiplier.toFixed(1)}x) via small Spot DCA / deep Limits and zero leverage.`;
  } else if (score >= 65 && resolvedBias === 'BEARISH') {
    synthesizedVerdict = isVi
      ? 'Định giá dài hạn đang rất hấp dẫn để tích lũy, nhưng áp lực ngắn hạn 30 ngày còn cao — hai tín hiệu KHÔNG mâu thuẫn mà bổ trợ cho nhau.'
      : 'Long-horizon valuation offers deep accumulation value while 30D short-term momentum stays weak — complementary rather than contradictory.';
    executionDirective = isVi
      ? `Ưu tiên chia nhỏ lệnh DCA ${mult.toFixed(2)}× theo kế hoạch 3 tầng (Spot + Limit đón râu) và tuyệt đối tránh dùng đòn bẩy.`
      : `Split your ${mult.toFixed(2)}× DCA allocation across 3 patient tiers (Spot + Limit bids) and avoid leverage.`;
  } else if (score >= 65 && resolvedBias === 'BULLISH') {
    synthesizedVerdict = isVi
      ? 'Hợp lưu lý tưởng: giá đang dưới giá trị dài hạn và xung lượng ngắn hạn đã xác nhận đảo chiều tăng.'
      : 'Optimal confluence: Bitcoin sits below long-term fair value while 30D momentum confirms upside expansion.';
    executionDirective = isVi
      ? `Giải ngân dứt khoát ${mult.toFixed(2)}× ngân sách (tỷ trọng Spot cao hơn Limit) và giữ vững nắm giữ dài hạn.`
      : `Deploy ${mult.toFixed(2)}× budget decisively with higher Spot weight and hold spot core.`;
  } else if (score >= 65) {
    synthesizedVerdict = isVi
      ? 'Định giá dài hạn đang chiết khấu tốt trong khi xu hướng ngắn hạn đang đi ngang tạo nền.'
      : 'Long-term valuation is attractively discounted while short-term 30D momentum consolidates sideways.';
    executionDirective = isVi
      ? `Duy trì tích sản đều đặn ${mult.toFixed(2)}× và rải lệnh chờ vùng hỗ trợ On-chain.`
      : `Accumulate steadily at ${mult.toFixed(2)}× with resting bids near on-chain support.`;
  } else if (score < 35 && resolvedBias === 'BULLISH') {
    synthesizedVerdict = isVi
      ? 'Thị trường đang hưng phấn mạnh ngắn hạn nhưng định giá chu kỳ đã ở vùng đắt — rủi ro đảo chiều tăng dần.'
      : 'Short-term momentum remains hot while multi-year valuation is stretched — pullback risk is rising.';
    executionDirective = isVi
      ? `Giảm tốc độ mua mới (${mult.toFixed(2)}×), bảo toàn thành quả theo thang chốt lời 5 tầng ở trang Danh Mục.`
      : `Throttle new buys (${mult.toFixed(2)}×) and follow your 5-tier scale-out plan in Portfolio.`;
  } else if (score < 35) {
    synthesizedVerdict = isVi
      ? 'Cả định giá chu kỳ và động lượng ngắn hạn đều cảnh báo rủi ro phân phối / suy yếu.'
      : 'Both cycle valuation and 30D momentum warn of distribution risk and downside fragility.';
    executionDirective = isVi
      ? `Hạn chế giải ngân mới (${mult.toFixed(2)}×), ưu tiên giữ tiền mặt chờ chiết khấu sâu và không dùng đòn bẩy.`
      : `Restrict new deployment (${mult.toFixed(2)}×), preserve cash dry powder, and avoid margin exposure.`;
  } else if (resolvedBias === 'BEARISH') {
    synthesizedVerdict = isVi
      ? 'Định giá dài hạn ở mức cân bằng, nhưng xung lượng 30 ngày còn chịu sức ép bán ngắn hạn.'
      : 'Long-term valuation is balanced while 30D momentum faces near-term selling pressure.';
    executionDirective = isVi
      ? `Chỉ giải ngân mức cơ sở (${mult.toFixed(2)}×), ưu tiên lệnh Limit đón vùng thanh khoản thay vì mua đuổi.`
      : `Keep allocation restrained (${mult.toFixed(2)}×) using patient Limit bids instead of chasing market orders.`;
  } else {
    synthesizedVerdict = isVi
      ? 'Cả hai khung thời gian đang cân bằng — cấu trúc thị trường vận động ổn định trong biên độ chu kỳ.'
      : 'Both time horizons are balanced — Bitcoin is evolving steadily within normal cycle bounds.';
    executionDirective = isVi
      ? `Giữ kỷ luật mua định kỳ ${mult.toFixed(2)}× bằng vốn nhàn rỗi dài hạn.`
      : `Maintain disciplined ${mult.toFixed(2)}× periodic accumulation with unlevered spot capital.`;
  }

  const shortCycleBadge = input.hardGateDecision
    ? input.hardGateDecision.gateState === 'DEEP_DISCOUNT_UNCONFIRMED'
      ? isVi
        ? `${score}/100 · Chiết khấu sâu`
        : `${score}/100 · Deep Discount`
      : input.hardGateDecision.gateState === 'ACCUMULATION_STABILIZING'
      ? isVi
        ? `${score}/100 · Tích lũy ổn định`
        : `${score}/100 · Stabilizing`
      : input.hardGateDecision.gateState === 'CONFIRMED_INFLOW_ACCUMULATION'
      ? isVi
        ? `${score}/100 · Gom dòng tiền`
        : `${score}/100 · Flow Confirmed`
      : input.hardGateDecision.gateState === 'DISTRIBUTION_TAKE_PROFIT'
      ? isVi
        ? `${score}/100 · Chốt lời`
        : `${score}/100 · Take Profit`
      : isVi
      ? `${score}/100 · Gom đều`
      : `${score}/100 · Fair DCA`
    : isVi
    ? cycleIsDeepValue
      ? `${score}/100 · Chiết khấu sâu`
      : cycleIsFair
      ? `${score}/100 · Gom đều`
      : score >= 30
      ? `${score}/100 · Trung tính`
      : `${score}/100 · Quá nóng`
    : cycleIsDeepValue
    ? `${score}/100 · Deep Value`
    : cycleIsFair
    ? `${score}/100 · Fair DCA`
    : score >= 30
    ? `${score}/100 · Caution`
    : `${score}/100 · Overheated`;

  const shortMomentumBadge = isVi
    ? isPro
      ? resolvedBias === 'BEARISH'
        ? `Thận trọng · BMA ${resolvedProbUp.toFixed(0)}%`
        : resolvedBias === 'BULLISH'
        ? `Thuận đà · BMA ${resolvedProbUp.toFixed(0)}%`
        : `Đi ngang · BMA ${resolvedProbUp.toFixed(0)}%`
      : resolvedBias === 'BEARISH'
      ? `Nghiêng giảm · ${resolvedProbUp.toFixed(0)}% cơ hội tăng`
      : resolvedBias === 'BULLISH'
      ? `Nghiêng tăng · ${resolvedProbUp.toFixed(0)}% cơ hội tăng`
      : `Đi ngang · ${resolvedProbUp.toFixed(0)}% cơ hội tăng`
    : resolvedBias === 'BEARISH'
    ? `Risk-Off · BMA ${resolvedProbUp.toFixed(0)}%`
    : resolvedBias === 'BULLISH'
    ? `Bullish · BMA ${resolvedProbUp.toFixed(0)}%`
    : `Neutral · BMA ${resolvedProbUp.toFixed(0)}%`;

  const plainTrendHeadlineVi =
    resolvedBias === 'BEARISH'
      ? `Xu hướng 30 ngày: Nghiêng giảm (${resolvedProbUp.toFixed(0)}% cơ hội tăng)`
      : resolvedBias === 'BULLISH'
      ? `Xu hướng 30 ngày: Nghiêng tăng (${resolvedProbUp.toFixed(0)}% cơ hội tăng)`
      : `Xu hướng 30 ngày: Đi ngang (${resolvedProbUp.toFixed(0)}% cơ hội tăng)`;

  return {
    cycleTier: {
      horizonLabel: isVi
        ? isPro
          ? 'Tầng 1 · Chu Kỳ Dài Hạn (1–3 Năm)'
          : 'Dài hạn (1–3 năm)'
        : 'Tier 1 · Cycle Valuation (1–3Y)',
      title: isVi ? 'Định giá tích sản' : 'Valuation Sizing Basis',
      badgeText: cycleBadge,
      shortBadgeText: shortCycleBadge,
      tone: cycleTone,
      purpose: isVi
        ? isPro
          ? `Quyết định hệ số vốn DCA: ${mult.toFixed(2)}×`
          : `Mức giải ngân sau bộ phanh: ${mult.toFixed(2)}× mức chuẩn`
        : `Drives DCA Sizing Multiplier: ${mult.toFixed(2)}×`,
    },
    momentumTier: {
      horizonLabel: isVi
        ? isPro
          ? 'Tầng 2 · Xung Lượng Ngắn Hạn (30 Ngày)'
          : plainTrendHeadlineVi
        : 'Tier 2 · Short-Term Flow (30D)',
      title: isVi ? 'Áp lực xu hướng 30D' : '30D Momentum & Risk',
      badgeText: momentumBadge,
      shortBadgeText: shortMomentumBadge,
      probUpPct: resolvedProbUp,
      bias: resolvedBias,
      isEstimatedFromHeadwind: !hasRealBma,
      tone: momentumTone,
      purpose: isVi
        ? isPro
          ? `Kiểm soát nhịp giải ngân & đòn bẩy · ${input.markovRegimeLabelVi}`
          : `Kiểm soát nhịp mua & cấm đòn bẩy · ${input.markovRegimeLabelVi}`
        : `Controls Execution Pacing & Leverage · ${input.markovRegimeLabelEn}`,
    },
    synthesizedVerdict,
    executionDirective,
  };
}

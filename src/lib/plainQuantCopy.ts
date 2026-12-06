/**
 * ==============================================================================
 * Plain-Language Translation Layer (Chế Độ Dễ Hiểu cho Người Mới)
 * ==============================================================================
 * Translates quantitative Bitcoin indicators (Confluence Score, MVRV, Power Law,
 * Fear & Greed, Mempool Fees, Halving Clock, 30D/90D Forecast Ranges) into
 * crystal-clear everyday Vietnamese & English with zero raw quant jargon.
 */

export interface PlainVerdict {
  verdict: string;
  badge: string;
  shortSummary: string;
  actionHint: string;
  tone: 'buy' | 'dca' | 'neutral' | 'caution' | 'take_profit';
}

export function describeCycleScore(score: number, isVi: boolean): PlainVerdict {
  const s = Number.isFinite(score) ? score : 50;
  if (s >= 75) {
    return isVi
      ? {
          verdict: 'Giá đang rất hấp dẫn để gom tích sản',
          badge: 'Vùng giá rẻ',
          shortSummary:
            'Bitcoin đang giao dịch thấp hơn nhiều so với mặt bằng giá trị dài hạn và tâm lý thị trường còn thận trọng.',
          actionHint: 'Phù hợp tăng nhẹ mức mua định kỳ theo ngân sách cho phép, ưu tiên chia đều nhiều lần mua.',
          tone: 'buy',
        }
      : {
          verdict: 'Attractive Discount — Strong Accumulation Zone',
          badge: 'Deep Value',
          shortSummary:
            'Bitcoin is trading well below its long-term trend value while market sentiment remains cautious.',
          actionHint: 'Favorable window to scale up regular scheduled buys using spare cash reserves.',
          tone: 'buy',
        };
  }
  if (s >= 55) {
    return isVi
      ? {
          verdict: 'Giá hợp lý — Phù hợp mua đều hàng tháng',
          badge: 'Vùng gom chuẩn',
          shortSummary:
            'Mặt bằng giá đang ở vùng an toàn cho đầu tư dài hạn, chưa có dấu hiệu bong bóng hay hưng phấn quá mức.',
          actionHint: 'Duy trì kỷ luật mua đều đặn hàng tuần hoặc hàng tháng bằng tiền nhàn rỗi.',
          tone: 'dca',
        }
      : {
          verdict: 'Fair Value — Ideal for Steady Periodic Buying',
          badge: 'Good Value',
          shortSummary:
            'Price sits in a healthy long-term accumulation zone without signs of speculative overheating.',
          actionHint: 'Stay consistent with your regular weekly or monthly purchase schedule.',
          tone: 'dca',
        };
  }
  if (s >= 40) {
    return isVi
      ? {
          verdict: 'Thị trường cân bằng — Giữ vững kỷ luật',
          badge: 'Trung tính',
          shortSummary:
            'Giá đang ở mức trung bình của chu kỳ: không còn quá rẻ nhưng cũng chưa chạm vùng rủi ro cao.',
          actionHint: 'Giữ nguyên vị thế hiện có và chỉ mua mức cơ bản, không vay mượn hay mua đuổi.',
          tone: 'neutral',
        }
      : {
          verdict: 'Balanced Market — Hold Steady',
          badge: 'Neutral',
          shortSummary:
            'Bitcoin is near mid-cycle equilibrium: no longer deeply discounted, yet not overheated.',
          actionHint: 'Hold existing positions and stick to standard baseline purchases only.',
          tone: 'neutral',
        };
  }
  if (s >= 25) {
    return isVi
      ? {
          verdict: 'Thị trường bắt đầu nóng — Hạn chế mua đuổi',
          badge: 'Cần thận trọng',
          shortSummary:
            'Giá đã tăng đáng kể so với giá vốn chung của thị trường; rủi ro điều chỉnh ngắn hạn đang cao hơn.',
          actionHint: 'Giảm tốc độ mua mới, giữ tiền mặt dự phòng và xem trước kế hoạch chốt lời từng phần.',
          tone: 'caution',
        }
      : {
          verdict: 'Market Heating Up — Avoid Chasing',
          badge: 'Caution',
          shortSummary:
            'Price is stretched above typical holder cost basis, raising short-term pullback risk.',
          actionHint: 'Slow down new buys, keep cash reserves ready, and review your phased exit plan.',
          tone: 'caution',
        };
  }
  return isVi
    ? {
        verdict: 'Vùng quá nóng — Ưu tiên bảo vệ thành quả',
        badge: 'Vùng chốt lời',
        shortSummary:
          'Đám đông đang hưng phấn mạnh và mức lãi toàn thị trường ở vùng cao lịch sử — rủi ro đảo chiều lớn.',
        actionHint: 'Tạm dừng mua mới và thực hiện chốt lời dần từng phần theo bậc giá ở mục Danh Mục.',
        tone: 'take_profit',
      }
    : {
        verdict: 'Overheated Territory — Prioritize Profit-Taking',
        badge: 'Take Profit',
        shortSummary:
          'Crowd euphoria and average network profits are near historical cycle highs.',
        actionHint: 'Pause new buys and follow your step-by-step exit ladder in Portfolio.',
        tone: 'take_profit',
      };
}

export function describeValuationVsFair(
  spot: number,
  fairValue: number,
  isVi: boolean
): { headline: string; detail: string; status: 'cheap' | 'fair' | 'expensive' } {
  const diffPct = fairValue > 0 ? ((spot - fairValue) / fairValue) * 100 : 0;
  const absPct = Math.abs(diffPct).toFixed(0);
  if (diffPct <= -10) {
    return isVi
      ? {
          headline: `Rẻ hơn giá trị dài hạn ${absPct}%`,
          detail: `Giá hợp lý ước tính quanh $${Math.round(fairValue).toLocaleString('en-US')}. Mua dưới mốc này giúp biên an toàn tốt hơn.`,
          status: 'cheap',
        }
      : {
          headline: `${absPct}% below long-term fair trend`,
          detail: `Long-term fair trend sits near $${Math.round(fairValue).toLocaleString('en-US')}, giving a solid margin of safety.`,
          status: 'cheap',
        };
  }
  if (diffPct <= 25) {
    return isVi
      ? {
          headline: diffPct < 0 ? `Thấp hơn giá trị dài hạn ${absPct}%` : `Sát vùng giá trị hợp lý (+${absPct}%)`,
          detail: `Đang bám sát xu hướng tăng trưởng dài hạn (~$${Math.round(fairValue).toLocaleString('en-US')}).`,
          status: 'fair',
        }
      : {
          headline: diffPct < 0 ? `${absPct}% under fair trend` : `Near fair trend (+${absPct}%)`,
          detail: `Trading close to Bitcoin's long-term growth trajectory (~$${Math.round(fairValue).toLocaleString('en-US')}).`,
          status: 'fair',
        };
  }
  return isVi
    ? {
        headline: `Cao hơn giá trị dài hạn +${absPct}%`,
        detail: `Giá đang vượt xa xu hướng dài hạn (~$${Math.round(fairValue).toLocaleString('en-US')}), dễ có nhịp rung lắc mạnh.`,
        status: 'expensive',
      }
    : {
        headline: `+${absPct}% above long-term fair trend`,
        detail: `Extended above the ~$${Math.round(fairValue).toLocaleString('en-US')} long-term trend; expect sharper pullbacks.`,
        status: 'expensive',
      };
}

export function describeFearGreed(
  fg: number,
  isVi: boolean
): { headline: string; detail: string; tone: 'good' | 'neutral' | 'warn' } {
  if (fg <= 25) {
    return isVi
      ? {
          headline: `Rất sợ hãi (${fg}/100)`,
          detail: 'Đa số nhà đầu tư đang lo lắng. Trong lịch sử Bitcoin, mua dần khi đám đông sợ hãi thường có giá tốt.',
          tone: 'good',
        }
      : {
          headline: `Extreme Fear (${fg}/100)`,
          detail: 'Most investors are anxious. Historically, buying gradually during fear has offered stronger entries.',
          tone: 'good',
        };
  }
  if (fg <= 45) {
    return isVi
      ? {
          headline: `Thận trọng / Sợ nhẹ (${fg}/100)`,
          detail: 'Tâm lý còn dè dặt, thị trường chưa bị cuốn vào cơn sốt FOMO — khá thuận lợi để tích sản.',
          tone: 'good',
        }
      : {
          headline: `Cautious / Fear (${fg}/100)`,
          detail: 'Sentiment stays restrained without FOMO crowding — constructive for steady accumulation.',
          tone: 'good',
        };
  }
  if (fg <= 65) {
    return isVi
      ? {
          headline: `Tâm lý bình tĩnh (${fg}/100)`,
          detail: 'Người mua và người bán đang cân bằng, chưa có dấu hiệu hoảng loạn hay quá phấn khích.',
          tone: 'neutral',
        }
      : {
          headline: `Calm & Neutral (${fg}/100)`,
          detail: 'Market psychology is balanced with neither panic selling nor speculative mania.',
          tone: 'neutral',
        };
  }
  return isVi
    ? {
        headline: `Hưng phấn cao (${fg}/100)`,
        detail: 'Nhiều người đang hào hứng mua theo đà tăng — nên giữ cái đầu lạnh và tránh dồn hết tiền một lúc.',
        tone: 'warn',
      }
    : {
        headline: `Elevated Greed (${fg}/100)`,
        detail: 'Crowd optimism is high — stay disciplined and avoid deploying lump sums all at once.',
        tone: 'warn',
      };
}

export function describeMvrvPlain(mvrv: number, isVi: boolean): { headline: string; detail: string } {
  const avgProfitPct = Math.round((mvrv - 1) * 100);
  if (mvrv < 1.0) {
    return isVi
      ? {
          headline: `Đa số đang tạm lỗ (${avgProfitPct}%)`,
          detail: 'Giá hiện tại thấp hơn cả giá mua trung bình toàn mạng lưới — vùng chiết khấu cực hiếm trong lịch sử.',
        }
      : {
          headline: `Average holder underwater (${avgProfitPct}%)`,
          detail: 'Spot price sits below the network average cost basis — a historically rare deep-value zone.',
        };
  }
  if (mvrv < 1.8) {
    return isVi
      ? {
          headline: `Toàn thị trường đang lãi nhẹ (+${avgProfitPct}%)`,
          detail: 'Mức lãi còn rất khiêm tốn nên áp lực chốt lời ồ ạt thấp; cấu trúc tăng trưởng lành mạnh.',
        }
      : {
          headline: `Modest network profit (+${avgProfitPct}%)`,
          detail: 'Average holder gains remain modest, keeping mass profit-taking pressure low.',
        };
  }
  return isVi
    ? {
        headline: `Toàn thị trường đang lãi lớn (+${avgProfitPct}%)`,
        detail: 'Nhiều người nắm giữ đã có lợi nhuận cao nên dễ xuất hiện lực bán chốt lời mạnh ở vùng đỉnh.',
      }
    : {
        headline: `Large unrealized profits (+${avgProfitPct}%)`,
        detail: 'Widespread paper gains raise the odds of heavy distribution near cycle highs.',
      };
}

export function describeMempoolPlain(
  halfHourFeeSat: number,
  spotPriceUsd: number,
  isVi: boolean
): { status: string; detail: string; isGoodTime: boolean } {
  // Standard single SegWit withdrawal ~141 vBytes
  const estTxUsd = ((halfHourFeeSat * 141) / 100_000_000) * Math.max(1000, spotPriceUsd);
  const feeStr = estTxUsd < 1 ? `$${estTxUsd.toFixed(2)}` : `$${estTxUsd.toFixed(1)}`;
  if (halfHourFeeSat <= 10) {
    return isVi
      ? {
          status: 'Phí rút về ví lạnh đang RẤT RẺ',
          detail: `Chi phí mạng lưới ước tính chỉ khoảng ${feeStr} cho mỗi giao dịch chuẩn — rất thuận lợi để chuyển Bitcoin từ sàn về ví cá nhân.`,
          isGoodTime: true,
        }
      : {
          status: 'Network withdrawal fees are VERY LOW',
          detail: `Estimated standard transfer cost is roughly ${feeStr} — an ideal window to move Bitcoin into self-custody.`,
          isGoodTime: true,
        };
  }
  if (halfHourFeeSat <= 25) {
    return isVi
      ? {
          status: 'Phí mạng lưới ở mức bình thường',
          detail: `Phí chuyển khoảng ${feeStr}. Nếu không vội rút ngay, bạn có thể chờ cuối tuần khi mạng vắng hơn.`,
          isGoodTime: false,
        }
      : {
          status: 'Network fees are moderate',
          detail: `Estimated transfer cost is around ${feeStr}. If not urgent, fees often drop on quieter weekends.`,
          isGoodTime: false,
        };
  }
  return isVi
    ? {
        status: 'Mạng đang đông — Nên chờ phí hạ nhiệt',
        detail: `Phí giao dịch ước tính khoảng ${feeStr}. Không nên rút các khoản nhỏ lúc này để tránh tốn phí oan.`,
        isGoodTime: false,
      }
    : {
        status: 'Network is busy — Wait before withdrawing',
        detail: `Estimated fee is ~${feeStr}. Hold off on moving small balances until congestion clears.`,
        isGoodTime: false,
      };
}

export const HALVING_CYCLE_LENGTH_DAYS = 1460;

export function describeCycleStagePlain(
  daysSinceHalving: number,
  isVi: boolean
): { stageIndex: 0 | 1 | 2 | 3; stageLabel: string; summary: string; pct: number } {
  const safeDays = Math.max(0, Number.isFinite(daysSinceHalving) ? daysSinceHalving : 0);
  const pct = Math.min(100, Math.round((safeDays / HALVING_CYCLE_LENGTH_DAYS) * 100));

  // Unified SSOT based on % progress along the 4-year (~1460d) Halving cycle:
  // 0–25% -> Stage 1, 25–55% -> Stage 2, 55–80% -> Stage 3, 80–100% -> Stage 4
  if (pct < 25) {
    return {
      stageIndex: 0,
      pct,
      stageLabel: isVi ? 'Giai đoạn 1: Hậu Halving & Tích lũy sơ khởi' : 'Stage 1: Post-Halving Warmup',
      summary: isVi
        ? 'Nguồn cung Bitcoin mới vừa bị cắt giảm một nửa; thị trường thường tích lũy nền giá trước khi bứt phá.'
        : 'New BTC supply just halved; markets typically build a base before expanding.',
    };
  }
  if (pct < 55) {
    return {
      stageIndex: 1,
      pct,
      stageLabel: isVi ? 'Giai đoạn 2: Tăng trưởng mạnh & Vùng Đỉnh' : 'Stage 2: Main Expansion & Peak',
      summary: isVi
        ? 'Lịch sử các chu kỳ trước thường ghi nhận sóng tăng chính trong vùng 25–55% của chu kỳ 4 năm.'
        : 'Past cycles typically experienced their primary uptrend between 25% and 55% of the 4-year cycle.',
    };
  }
  if (pct < 80) {
    return {
      stageIndex: 2,
      pct,
      stageLabel: isVi ? 'Giai đoạn 3: Điều chỉnh & Tái tích lũy' : 'Stage 3: Cooldown & Re-Accumulation',
      summary: isVi
        ? 'Sau khi tạo đỉnh trung hạn, thị trường thường rung lắc tìm vùng đáy giá trị mới trong vùng 55–80% — thời điểm vàng để gom đều.'
        : 'Following mid-cycle peaks, markets typically cool down and form durable value floors between 55% and 80%.',
    };
  }
  return {
    stageIndex: 3,
    pct,
    stageLabel: isVi ? 'Giai đoạn 4: Tiền Halving' : 'Stage 4: Pre-Next-Halving Base',
    summary: isVi
      ? 'Thị trường bước vào pha 80–100% chuẩn bị nguồn cầu hướng về kỳ cắt giảm nguồn cung tiếp theo.'
      : 'Market enters the final 80–100% phase heading into the next scheduled Halving supply cut.',
  };
}

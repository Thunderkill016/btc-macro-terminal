/**
 * ==============================================================================
 * Multi-Asset Vietnam Portfolio Allocation & Counter-Cyclical Rebalancing Engine
 * ==============================================================================
 * Balances 4 core Vietnamese investor asset classes dynamically across Bitcoin
 * MVRV valuation regimes (zero external dependencies, 100% pure deterministic):
 *  1. BTC Spot (Self-Custody Core)
 *  2. Vàng SJC (Vietnam Physical Gold Inflation Hedge)
 *  3. Tiền gửi VND (Domestic Bank Savings / Liquidity Buffer)
 *  4. USD / USDT Dry Powder (Opportunistic Crash Buying Reserve)
 */

export type VnRiskProfile = 'conservative' | 'balanced' | 'growth';

export type VnAssetKey = 'btc' | 'sjcGold' | 'vndSavings' | 'usdDryPowder';

export interface MultiAssetVnCurrentHoldingsUsd {
  btcUsd: number;
  sjcGoldUsd: number;
  vndSavingsUsd: number;
  usdDryPowderUsd: number;
}

export interface MultiAssetVnRow {
  key: VnAssetKey;
  labelVi: string;
  labelEn: string;
  currentUsd: number;
  currentVnd: number;
  currentPct: number;
  targetPct: number;
  targetUsd: number;
  deltaUsd: number;
  deltaVnd: number;
  action: 'BUY' | 'TRIM' | 'HOLD';
}

export interface MultiAssetVnAllocationPlan {
  regimeCode: 'DEEP_VALUE' | 'ACCUMULATION' | 'NEUTRAL_HOLD' | 'OVERHEATED_ROTATE';
  regimeLabelVi: string;
  regimeLabelEn: string;
  rationaleVi: string;
  rationaleEn: string;
  totalPortfolioUsd: number;
  totalPortfolioVnd: number;
  rows: MultiAssetVnRow[];
}

const BASE_WEIGHTS_BY_PROFILE: Record<
  VnRiskProfile,
  { btc: number; sjcGold: number; vndSavings: number; usdDryPowder: number }
> = {
  conservative: { btc: 15, sjcGold: 30, vndSavings: 40, usdDryPowder: 15 },
  balanced: { btc: 30, sjcGold: 25, vndSavings: 30, usdDryPowder: 15 },
  growth: { btc: 50, sjcGold: 15, vndSavings: 20, usdDryPowder: 15 },
};

/**
 * Computes counter-cyclical target weights & exact USD/VND rebalancing deltas
 * across BTC Spot, SJC Gold, VND Savings, and USD Dry Powder based on live MVRV.
 */
export function computeMultiAssetVnRebalancePlan(params: {
  mvrvRatio: number;
  riskProfile: VnRiskProfile;
  holdingsUsd: MultiAssetVnCurrentHoldingsUsd;
  p2pUsdtVndRate: number;
}): MultiAssetVnAllocationPlan {
  const mvrv = Number.isFinite(params.mvrvRatio) && params.mvrvRatio > 0 ? params.mvrvRatio : 1.4;
  const p2p = Number.isFinite(params.p2pUsdtVndRate) && params.p2pUsdtVndRate > 15000 ? params.p2pUsdtVndRate : 25850;
  const base = BASE_WEIGHTS_BY_PROFILE[params.riskProfile] || BASE_WEIGHTS_BY_PROFILE.balanced;

  let regimeCode: MultiAssetVnAllocationPlan['regimeCode'] = 'ACCUMULATION';
  let regimeLabelVi = 'Vùng Tích Lũy Chu Kỳ';
  let regimeLabelEn = 'Cycle Accumulation Regime';
  let rationaleVi =
    'MVRV ở vùng hợp lý: duy trì tỷ trọng BTC cốt lõi, giữ Vàng SJC chống lạm phát VND và giữ sẵn quỹ dự phòng USDT.';
  let rationaleEn =
    'Fair MVRV zone: hold core BTC allocation, keep SJC Gold inflation hedge, and preserve USDT dip reserve.';

  let btcShift = 0;
  let goldShift = 0;
  let vndShift = 0;
  let usdShift = 0;

  if (mvrv < 1.1) {
    regimeCode = 'DEEP_VALUE';
    regimeLabelVi = 'Định Giá Rẻ Sâu (MVRV < 1.1) — Tăng Tỷ Trọng BTC';
    regimeLabelEn = 'Deep Value (MVRV < 1.1) — Overweight BTC';
    rationaleVi =
      'Thị trường gần/dưới Realized Price: chuyển bớt quỹ dự phòng USD/VND sang gom BTC Spot dài hạn.';
    rationaleEn =
      'Spot sits near/below Realized Price: deploy dry-powder USD/VND reserves into spot BTC.';
    btcShift = 10;
    goldShift = -2;
    vndShift = -3;
    usdShift = -5;
  } else if (mvrv <= 1.8) {
    regimeCode = 'ACCUMULATION';
    regimeLabelVi = 'Vùng Tích Sản Lành Mạnh (MVRV 1.1–1.8)';
    regimeLabelEn = 'Healthy Accumulation (MVRV 1.1–1.8)';
    btcShift = 4;
    goldShift = 0;
    vndShift = -2;
    usdShift = -2;
  } else if (mvrv <= 2.4) {
    regimeCode = 'NEUTRAL_HOLD';
    regimeLabelVi = 'Vùng Trung Tính — Cân Bằng Chuẩn (MVRV 1.8–2.4)';
    regimeLabelEn = 'Neutral Balance (MVRV 1.8–2.4)';
    rationaleVi =
      'Giá bước vào nửa sau chu kỳ tăng: giữ nguyên phân bổ chuẩn, không FOMO tăng tỷ trọng BTC quá mức.';
    rationaleEn =
      'Mid-to-late bull cycle: hold baseline allocation and avoid chasing leveraged breakouts.';
  } else {
    regimeCode = 'OVERHEATED_ROTATE';
    regimeLabelVi = 'Quá Nhiệt (MVRV > 2.4) — Xoay Vòng Sang Vàng SJC & VND/USD';
    regimeLabelEn = 'Overheated (MVRV > 2.4) — Rotate to SJC Gold & Cash';
    rationaleVi =
      'Định giá chu kỳ nóng: hiện thực hóa một phần lợi nhuận BTC sang Vàng SJC và tiền gửi VND / USD chờ chu kỳ gấu kế tiếp.';
    rationaleEn =
      'Late-cycle euphoria: harvest BTC gains into SJC Gold, VND savings, and USD dry powder for the next bear cycle.';
    btcShift = -Math.min(base.btc - 5, 15);
    const freed = Math.abs(btcShift);
    goldShift = Math.round(freed * 0.4);
    vndShift = Math.round(freed * 0.35);
    usdShift = freed - goldShift - vndShift;
  }

  const targetWeights: Record<VnAssetKey, number> = {
    btc: Math.max(5, base.btc + btcShift),
    sjcGold: Math.max(5, base.sjcGold + goldShift),
    vndSavings: Math.max(5, base.vndSavings + vndShift),
    usdDryPowder: Math.max(5, base.usdDryPowder + usdShift),
  };

  // Guarantee exact 100% sum across all 4 asset classes
  const rawSum =
    targetWeights.btc +
    targetWeights.sjcGold +
    targetWeights.vndSavings +
    targetWeights.usdDryPowder;
  if (rawSum !== 100) {
    targetWeights.vndSavings += 100 - rawSum;
  }

  const currentMap: Record<VnAssetKey, number> = {
    btc: Math.max(0, Number(params.holdingsUsd.btcUsd) || 0),
    sjcGold: Math.max(0, Number(params.holdingsUsd.sjcGoldUsd) || 0),
    vndSavings: Math.max(0, Number(params.holdingsUsd.vndSavingsUsd) || 0),
    usdDryPowder: Math.max(0, Number(params.holdingsUsd.usdDryPowderUsd) || 0),
  };

  const totalPortfolioUsd =
    currentMap.btc + currentMap.sjcGold + currentMap.vndSavings + currentMap.usdDryPowder;
  const effectiveTotalUsd = totalPortfolioUsd > 0 ? totalPortfolioUsd : 10_000;

  const meta: Array<{ key: VnAssetKey; labelVi: string; labelEn: string }> = [
    { key: 'btc', labelVi: 'Bitcoin Spot (Ví Lạnh)', labelEn: 'Bitcoin Spot (Cold Core)' },
    { key: 'sjcGold', labelVi: 'Vàng SJC (Phòng Thủ VND)', labelEn: 'SJC Gold (VND Hedge)' },
    { key: 'vndSavings', labelVi: 'Tiền Gửi Tiết Kiệm VND', labelEn: 'VND Bank Savings' },
    { key: 'usdDryPowder', labelVi: 'USD / USDT Dự Phòng Bắt Đáy', labelEn: 'USD / USDT Dry Powder' },
  ];

  const rows: MultiAssetVnRow[] = meta.map((m) => {
    const curUsd = currentMap[m.key];
    const currentPct = totalPortfolioUsd > 0 ? Number(((curUsd / totalPortfolioUsd) * 100).toFixed(1)) : 0;
    const targetPct = targetWeights[m.key];
    const targetUsd = Math.round((effectiveTotalUsd * targetPct) / 100);
    const deltaUsd = Math.round(targetUsd - curUsd);
    const thresholdUsd = Math.max(50, effectiveTotalUsd * 0.02);
    const action: 'BUY' | 'TRIM' | 'HOLD' =
      deltaUsd > thresholdUsd ? 'BUY' : deltaUsd < -thresholdUsd ? 'TRIM' : 'HOLD';

    return {
      key: m.key,
      labelVi: m.labelVi,
      labelEn: m.labelEn,
      currentUsd: Math.round(curUsd),
      currentVnd: Math.round(curUsd * p2p),
      currentPct,
      targetPct,
      targetUsd,
      deltaUsd,
      deltaVnd: Math.round(deltaUsd * p2p),
      action,
    };
  });

  return {
    regimeCode,
    regimeLabelVi,
    regimeLabelEn,
    rationaleVi,
    rationaleEn,
    totalPortfolioUsd: Math.round(totalPortfolioUsd),
    totalPortfolioVnd: Math.round(totalPortfolioUsd * p2p),
    rows,
  };
}

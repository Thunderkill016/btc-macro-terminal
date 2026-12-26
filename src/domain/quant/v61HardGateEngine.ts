export type V61GateState =
  | 'DEEP_DISCOUNT_UNCONFIRMED'
  | 'ACCUMULATION_STABILIZING'
  | 'CONFIRMED_INFLOW_ACCUMULATION'
  | 'DISTRIBUTION_TAKE_PROFIT'
  | 'FAIR_VALUE_CAUTIOUS'
  | 'FAIR_VALUE_DISCIPLINED';

export type V61Layer1Valuation = 'DEEP_DISCOUNT' | 'FAIR_VALUE' | 'OVERHEATED';
export type V61Layer2Flow = 'NEGATIVE_FLOW' | 'NEUTRAL_STABILIZING' | 'POSITIVE_FLOW';
export type V61Layer3Trend = 'BEARISH_UNCONFIRMED' | 'NEUTRAL_CONSOLIDATING' | 'BULLISH_CONFIRMED';

export interface IndicatorHealthStatus {
  is200wBreached: boolean;
  dist200wPct: number;
  isPowerLawDiverged: boolean;
  isCapitalProtectionActive: boolean;
  legacyRegressionWeightPct: number;
  alertTextVi: string | null;
  alertTextEn: string | null;
}

export interface V61HardGateInput {
  spotPrice: number;
  mvrv: number | null;
  realizedPrice?: number | null;
  trueMarketMean?: number | null;
  sthCostBasis?: number | null;
  sma200w: number;
  sma200d?: number | null;
  oiUsd?: number | null;
  powerLawFairValue: number;
  etfNetFlow7dUsdM: number | null;
  etfNetFlow30dUsdM?: number | null;
  etfStale?: boolean;
  coinbasePremiumPct: number | null;
  fedNetLiquidity4wRocPct?: number | null;
  vixIndex?: number | null;
  yieldCurve10y2y?: number | null;
  ssr?: number | null;
  bmaProbUpPct: number | null;
  bmaBias?: 'BULLISH' | 'NEUTRAL' | 'BEARISH' | null;
  hmmBearishProb?: number | null;
  rawKellyMultiplier: number;
  rawPillarMultiplier: number;
  isVi?: boolean;
}

export interface V61HardGateDecision {
  gateState: V61GateState;
  layer1Valuation: V61Layer1Valuation;
  layer2Flow: V61Layer2Flow;
  layer3Trend: V61Layer3Trend;
  labelVi: string;
  labelEn: string;
  badgeTone: 'positive' | 'info' | 'warning' | 'negative';
  minMultiplier: number;
  maxMultiplier: number;
  appliedMultiplier: number;
  rawOptimalKelly: number;
  isHardGateLocked: boolean;
  scaleOutActive: boolean;
  indicatorHealth: IndicatorHealthStatus;
  legacyRegressionWeightPct: number;
  v61CompositeScore: number;
  excludedStaleMetrics?: string[];
  reasonVi: string;
  reasonEn: string;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Indicator Health Module (Spec v6.1 Section 3.3):
 * Detects structural breakdown of historical regression anchors (200W MA / Power Law)
 * and keeps legacy regression contribution strictly below 20% of composite sizing logic.
 */
export function evaluateIndicatorHealth(params: {
  spotPrice: number;
  sma200w: number;
  powerLawFairValue: number;
}): IndicatorHealthStatus {
  const spot = Number.isFinite(params.spotPrice) ? params.spotPrice : 0;
  const sma200w = Number.isFinite(params.sma200w) && params.sma200w > 0 ? params.sma200w : 0;
  const fair = Number.isFinite(params.powerLawFairValue) ? params.powerLawFairValue : 0;

  const dist200wPct =
    spot > 0 && sma200w > 0 ? Number((((spot - sma200w) / sma200w) * 100).toFixed(1)) : 0;
  const is200wBreached = Number.isFinite(params.spotPrice) && spot > 0 && sma200w > 0 && dist200wPct <= -5.0;
  const isPowerLawDiverged = spot > 0 && fair > 0 && spot < fair * 0.65;
  const isCapitalProtectionActive = is200wBreached || isPowerLawDiverged;
  // Strictly < 20% weighting for historical regression indicators (Power Law, Mod-AHR999, 200W MA, OU 90D)
  const legacyRegressionWeightPct = is200wBreached ? 12 : 18;

  const alertTextVi = is200wBreached
    ? `200W MA đã bị thủng ${dist200wPct.toFixed(1)}% — Bảo vệ vốn. Trong điểm Gate v6.1, hệ số tổng hợp 6 trụ chiếm ${legacyRegressionWeightPct}%. Trong bảng 6 trụ, Mod-AHR999 vẫn chiếm 25%.`
    : isPowerLawDiverged
    ? `Giá thấp hơn Power Law trên 35%. Hệ số tổng hợp 6 trụ chiếm ${legacyRegressionWeightPct}% điểm Gate v6.1. Mod-AHR999 chiếm 25% điểm 6 trụ.`
    : null;

  const alertTextEn = is200wBreached
    ? `200W MA breached by ${dist200wPct.toFixed(1)}% — Capital protection. The six-pillar multiplier contributes ${legacyRegressionWeightPct}% to the Gate score. Mod-AHR999 carries 25% within the six pillars.`
    : isPowerLawDiverged
    ? `Spot is over 35% below Power Law. The six-pillar multiplier carries ${legacyRegressionWeightPct}% of the Gate score. Mod-AHR999 carries 25% within the six pillars.`
    : null;

  return {
    is200wBreached,
    dist200wPct,
    isPowerLawDiverged,
    isCapitalProtectionActive,
    legacyRegressionWeightPct,
    alertTextVi,
    alertTextEn,
  };
}

/**
 * 3-Layer Independent Regime & Risk Engine v6.1 (Hard Gate Matrix, Spec Section 3.1–3.3).
 */
export function evaluateV61HardGate(input: V61HardGateInput): V61HardGateDecision {
  const spot = Math.max(1, Number.isFinite(input.spotPrice) ? input.spotPrice : 0);
  const mvrvMissing = input.mvrv === null || !Number.isFinite(input.mvrv) || input.mvrv <= 0;
  const mvrv = !mvrvMissing ? (input.mvrv as number) : 1.0;
  const rawKelly = Number(clamp(Number.isFinite(input.rawKellyMultiplier) ? input.rawKellyMultiplier : 0, 0, 2.5).toFixed(2));
  const rawPillar = Number(clamp(Number.isFinite(input.rawPillarMultiplier) ? input.rawPillarMultiplier : 0, 0, 2.5).toFixed(2));

  const indicatorHealth = evaluateIndicatorHealth({
    spotPrice: spot,
    sma200w: input.sma200w,
    powerLawFairValue: input.powerLawFairValue,
  });

  // Layer 1: On-Chain Valuation (margin of safety only; never self-authorizes >1.0x scaling)
  const layer1Valuation: V61Layer1Valuation =
    mvrv <= 1.1 ? 'DEEP_DISCOUNT' : mvrv > 2.0 ? 'OVERHEATED' : 'FAIR_VALUE';

  // Layer 2: Flow & Macro Liquidity Hard Gate (US Spot ETF, Coinbase Premium, Fed Liquidity, VIX, 10Y-2Y)
  const cbPrem = input.coinbasePremiumPct;
  const etf7d = input.etfNetFlow7dUsdM;
  const etf30d = input.etfNetFlow30dUsdM ?? null;
  const vix = input.vixIndex ?? null;
  const fedRoc = input.fedNetLiquidity4wRocPct ?? null;

  const hasMissingEtfFlow = etf7d === null || !Number.isFinite(etf7d) || Boolean(input.etfStale);
  const hasNegativeCb = cbPrem !== null && Number.isFinite(cbPrem) && cbPrem < -0.02;
  const hasStrongPositiveCb = cbPrem !== null && Number.isFinite(cbPrem) && cbPrem >= 0;
  const hasEtfOutflow =
    (!hasMissingEtfFlow && etf7d !== null && Number.isFinite(etf7d) && etf7d < -50) ||
    (etf30d !== null && Number.isFinite(etf30d) && etf30d < -200);
  const hasEtfInflow =
    !hasMissingEtfFlow &&
    ((etf7d !== null && Number.isFinite(etf7d) && etf7d > 25) ||
      (etf30d !== null && Number.isFinite(etf30d) && etf30d > 100));
  const hasLiquidityStress =
    (vix !== null && Number.isFinite(vix) && vix >= 28) ||
    (fedRoc !== null && Number.isFinite(fedRoc) && fedRoc <= -2.0);

  // Fail-closed: missing or stale ETF 7D flow must NEVER silently loosen DEEP_DISCOUNT into NEUTRAL_STABILIZING (1.25x).
  const layer2Flow: V61Layer2Flow =
    hasNegativeCb || hasEtfOutflow || hasLiquidityStress || hasMissingEtfFlow
      ? 'NEGATIVE_FLOW'
      : hasStrongPositiveCb && hasEtfInflow
      ? 'POSITIVE_FLOW'
      : 'NEUTRAL_STABILIZING';

  // Layer 3: Short-Term Trend Confirmation (BMA 5-Family 30D + HMM regime fallback)
  const bmaP = input.bmaProbUpPct;
  const hmm = input.hmmBearishProb;
  const hasBma = typeof bmaP === 'number' && Number.isFinite(bmaP) && bmaP >= 0 && bmaP <= 100;
  const hasHmm = typeof hmm === 'number' && Number.isFinite(hmm) && hmm >= 0 && hmm <= 1;
  const bmaBearish = hasBma ? bmaP < 40 : input.bmaBias === 'BEARISH' || (hasHmm && hmm >= 0.55);
  const bmaBullish = hasBma ? bmaP >= 50 : input.bmaBias === 'BULLISH' || (hasHmm && hmm < 0.35);
  const belowAll = [input.sma200w, input.sma200d, input.realizedPrice].every(
    x => typeof x === 'number' && Number.isFinite(x) && spot < x);
  const missing = hasMissingEtfFlow || mvrvMissing || !Number.isFinite(cbPrem) ||
    !Number.isFinite(input.rawKellyMultiplier) || !Number.isFinite(input.rawPillarMultiplier) ||
    ![input.spotPrice,input.sma200w,input.powerLawFairValue].every(x => Number.isFinite(x) && x > 0) ||
    (!hasBma && !hasHmm) || (bmaP !== null && !hasBma) || (hmm != null && !hasHmm) ||
    (['sthCostBasis','oiUsd','realizedPrice','sma200d'] as const).some(k =>
      k in input && !(typeof input[k] === 'number' && Number.isFinite(input[k]) && input[k] > 0));
  const layer3Trend: V61Layer3Trend = bmaBearish
    ? 'BEARISH_UNCONFIRMED'
    : bmaBullish && !belowAll && !missing
    ? 'BULLISH_CONFIRMED'
    : 'NEUTRAL_CONSOLIDATING';

  // v6.1 Regime-Adjusted Score (Legacy regression strictly < 20% total weight)
  const legacyRegWeight = indicatorHealth.legacyRegressionWeightPct / 100; // 0.12 or 0.18
  const valSubScore = clamp(((1.85 - mvrv) / (1.85 - 0.75)) * 100, 0, 100);
  const flowSubScore =
    layer2Flow === 'POSITIVE_FLOW' ? 84 : layer2Flow === 'NEUTRAL_STABILIZING' ? 54 : 22;
  const trendSubScore =
    bmaP !== null && Number.isFinite(bmaP)
      ? clamp(bmaP, 10, 90)
      : layer3Trend === 'BULLISH_CONFIRMED'
      ? 68
      : layer3Trend === 'NEUTRAL_CONSOLIDATING'
      ? 50
      : 30;
  const regSubScore = clamp(rawPillar * 38, 15, 90);
  const v61CompositeScore = Math.round(
    clamp(
      (0.36 * valSubScore +
        (0.44 - legacyRegWeight * 0.5) * flowSubScore +
        (0.20 - legacyRegWeight * 0.5) * trendSubScore +
        legacyRegWeight * regSubScore),
      5,
      98
    )
  );

  // Hard Gate Decision Matrix (Spec Section 3.2)
  let gateState: V61GateState;
  let labelVi: string;
  let labelEn: string;
  let badgeTone: 'positive' | 'info' | 'warning' | 'negative';
  let minMultiplier: number;
  let maxMultiplier: number;
  let appliedMultiplier: number;
  let isHardGateLocked = false;
  let scaleOutActive = false;
  let reasonVi: string;
  let reasonEn: string;

  // Fail-closed: if Realized Price / MVRV is unavailable from both upstream feeds, NEVER unlock >0.8x sizing.
  if (mvrvMissing) {
    gateState = 'DEEP_DISCOUNT_UNCONFIRMED';
    labelVi = 'Khóa an toàn — Thiếu dữ liệu Realized Price / MVRV';
    labelEn = 'Safety Lock — Realized Price / MVRV Unavailable';
    badgeTone = 'warning';
    minMultiplier = 0.5;
    maxMultiplier = 0.8;
    appliedMultiplier = Number(clamp(Math.min(rawKelly, 0.8), 0.5, 0.8).toFixed(2));
    isHardGateLocked = true;
    reasonVi = `Cả hai nguồn Realized Price đều lỗi (không dùng giá cứng thay thế) — Khóa giải ngân tại ${appliedMultiplier.toFixed(2)}× cho tới khi có dữ liệu thật.`;
    reasonEn = `Both Realized Price feeds unavailable (no hardcoded fallback) — sizing locked at ${appliedMultiplier.toFixed(2)}x until live data returns.`;
  } else if (layer1Valuation === 'OVERHEATED') {
    gateState = 'DISTRIBUTION_TAKE_PROFIT';
    labelVi = 'Vùng mở rộng / Phân phối';
    labelEn = 'Expansion / Distribution Zone';
    badgeTone = 'negative';
    minMultiplier = 0;
    maxMultiplier = 0.5;
    appliedMultiplier = Number(clamp(Math.min(rawKelly, 0.5), 0, 0.5).toFixed(2));
    isHardGateLocked = rawKelly > 0.5;
    scaleOutActive = true;
    reasonVi = `MVRV ${mvrv.toFixed(2)}× vượt ngưỡng 2.0× — Kích hoạt kế hoạch chốt lời 5 tầng ở trang Danh Mục.`;
    reasonEn = `MVRV ${mvrv.toFixed(2)}x exceeds 2.0x — 5-tier scale-out protocol active in Portfolio.`;
  } else if (layer1Valuation === 'DEEP_DISCOUNT') {
    if (layer2Flow === 'NEGATIVE_FLOW' || layer3Trend === 'BEARISH_UNCONFIRMED') {
      gateState = 'DEEP_DISCOUNT_UNCONFIRMED';
      labelVi = 'Vùng chiết khấu sâu — Dòng tiền chưa xác nhận đáy';
      labelEn = 'Deep Discount — Unconfirmed Flows (Hard Gate)';
      badgeTone = 'warning';
      minMultiplier = 0.5;
      maxMultiplier = 0.8;
      const dualPenalty = layer2Flow === 'NEGATIVE_FLOW' && layer3Trend === 'BEARISH_UNCONFIRMED';
      const scaled = dualPenalty
        ? clamp(rawKelly * 0.44, 0.5, 0.65)
        : clamp(rawKelly * 0.62, 0.6, 0.8);
      appliedMultiplier = Number(scaled.toFixed(2));
      isHardGateLocked = rawKelly > maxMultiplier || rawPillar > maxMultiplier;
      reasonVi = `Dù MVRV ${mvrv.toFixed(2)}× ở vùng rẻ, dòng tiền ETF/Coinbase hoặc xu hướng vẫn yếu — Khóa trần giải ngân còn ${appliedMultiplier.toFixed(2)}× (chặn bắt dao rơi).`;
      reasonEn = `MVRV ${mvrv.toFixed(2)}x is deeply discounted, yet negative ETF/Coinbase flows or weak trend signals cap deployment at ${appliedMultiplier.toFixed(2)}x.`;
    } else if (layer2Flow === 'POSITIVE_FLOW' && layer3Trend === 'BULLISH_CONFIRMED') {
      gateState = 'CONFIRMED_INFLOW_ACCUMULATION';
      labelVi = 'Vùng gom xác nhận dòng tiền';
      labelEn = 'Flow-Confirmed Accumulation Zone';
      badgeTone = 'positive';
      minMultiplier = 1.25;
      maxMultiplier = 1.85;
      appliedMultiplier = Number(
        clamp(Math.max(rawKelly, Math.min(rawPillar, 1.85)), 1.25, 1.85).toFixed(2)
      );
      reasonVi = `Chiết khấu sâu (MVRV ${mvrv.toFixed(2)}×) đồng thuận cùng dòng tiền ETF/Coinbase dương & xu hướng xác nhận — Mở khóa trần phân bổ ${appliedMultiplier.toFixed(2)}×.`;
      reasonEn = `Deep valuation (MVRV ${mvrv.toFixed(2)}x) aligned with positive ETF/Coinbase inflows and trend confirmation — high-conviction ${appliedMultiplier.toFixed(2)}x sizing unlocked.`;
    } else {
      gateState = 'ACCUMULATION_STABILIZING';
      labelVi = 'Vùng tích lũy — Áp lực bán suy yếu';
      labelEn = 'Accumulation Zone — Selling Exhausting';
      badgeTone = 'info';
      minMultiplier = 1.0;
      maxMultiplier = 1.25;
      appliedMultiplier = Number(clamp(Math.min(rawKelly, 1.25), 1.0, 1.25).toFixed(2));
      isHardGateLocked = rawKelly > 1.25;
      reasonVi = `Định giá rẻ (MVRV ${mvrv.toFixed(2)}×) và dòng tiền đang ngừng rút ròng — Chia lệnh Limit theo tầng ở mức ${appliedMultiplier.toFixed(2)}×.`;
      reasonEn = `Discounted valuation (MVRV ${mvrv.toFixed(2)}x) as outflows stabilize — tiered Limit execution at ${appliedMultiplier.toFixed(2)}x.`;
    }
  } else {
    // FAIR_VALUE (1.1 < mvrv <= 2.0)
    if (layer2Flow === 'NEGATIVE_FLOW' || layer3Trend === 'BEARISH_UNCONFIRMED') {
      gateState = 'FAIR_VALUE_CAUTIOUS';
      labelVi = 'Vùng trung tính — Dòng tiền thận trọng';
      labelEn = 'Fair Value — Cautious Flows';
      badgeTone = 'warning';
      minMultiplier = 0.5;
      maxMultiplier = 0.8;
      appliedMultiplier = Number(clamp(Math.min(rawKelly, 0.8), 0.5, 0.8).toFixed(2));
      isHardGateLocked = rawKelly > 0.8;
      reasonVi = `MVRV ${mvrv.toFixed(2)}× chưa vào vùng rẻ sâu trong khi dòng tiền còn yếu — Giữ tốc độ thận trọng ${appliedMultiplier.toFixed(2)}×.`;
      reasonEn = `MVRV ${mvrv.toFixed(2)}x remains mid-range while short-term flows weaken — pacing throttled to ${appliedMultiplier.toFixed(2)}x.`;
    } else {
      gateState = 'FAIR_VALUE_DISCIPLINED';
      labelVi = 'Vùng giá trị hợp lý — Tích sản kỷ luật';
      labelEn = 'Fair Value — Disciplined Accumulation';
      badgeTone = 'positive';
      minMultiplier = 0.75;
      maxMultiplier = 1.15;
      appliedMultiplier = Number(clamp(Math.min(rawKelly, 1.15), 0.75, 1.15).toFixed(2));
      isHardGateLocked = rawKelly > 1.15;
      reasonVi = `Thị trường cân bằng (MVRV ${mvrv.toFixed(2)}×) và dòng tiền ổn định — Duy trì DCA đều ${appliedMultiplier.toFixed(2)}×.`;
      reasonEn = `Balanced MVRV ${mvrv.toFixed(2)}x and steady flows — maintain disciplined ${appliedMultiplier.toFixed(2)}x accumulation.`;
    }
  }

  // Stateless callers have no last valid allocation. Never authorize a purchase on gaps.
  if (missing) {
    gateState = 'DEEP_DISCOUNT_UNCONFIRMED';
    minMultiplier = maxMultiplier = appliedMultiplier = 0;
    isHardGateLocked = true;
    scaleOutActive = false;
    badgeTone = 'warning';
    labelVi = reasonVi = 'Thiếu dữ liệu · Tạm khóa';
    labelEn = reasonEn = 'Missing data · Locked';
  }
  return {
    gateState,
    layer1Valuation,
    layer2Flow,
    layer3Trend,
    labelVi,
    labelEn,
    badgeTone,
    minMultiplier,
    maxMultiplier,
    appliedMultiplier,
    rawOptimalKelly: rawKelly,
    isHardGateLocked,
    scaleOutActive,
    indicatorHealth,
    legacyRegressionWeightPct: indicatorHealth.legacyRegressionWeightPct,
    v61CompositeScore,
    excludedStaleMetrics: [],
    reasonVi,
    reasonEn,
  };
}

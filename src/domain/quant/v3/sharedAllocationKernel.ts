/**
 * ==============================================================================
 * PHASE C — Shared Allocation Kernel (`LIVE ENGINE == BACKTEST ENGINE`) (v3.0)
 * ==============================================================================
 * Pure, deterministic, UI-agnostic allocation kernel decoupling:
 *  - Axis A (Valuation Sizing M_val in [0, 2.5]): HOW MUCH capital to allocate
 *    via min(M_pillar, M_Kelly, M_gate) with hard Capitulation Gate (1.85x cap
 *    when MVRV > 1.05 and RSI_14W > 35; 2.50x unlocked otherwise).
 *  - Axis B (Microstructure Execution Pacing H(t) in [0, 1]): HOW TO SPLIT the
 *    period budget across 3 deterministic execution tiers:
 *      Tier 1: MARKET_SPOT         (immediate fill at Spot)
 *      Tier 2: LIMIT_LIQUIDATION   (14-day limit at Long Liquidation Magnet / -4%)
 *      Tier 3: LIMIT_ONCHAIN_FLOOR (14-day limit at Deep On-Chain Floor)
 */

export interface PointInTimeMarketFrame {
  dateUtc: string;
  spotPrice: number;
  realizedPrice: number;
  trueMarketMeanPrice: number | null;
  sthRealizedPrice: number | null;
  sma200w: number;
  mvrvRatio: number;
  rsi14w: number;
  pillarMultiplier: number;       // 0.0 to 2.5
  kellyMultiplier: number;        // Vol-targeted Half-Kelly
  hmmBearishProb: number | null;  // 0 to 1
  etfAbsorb7dRatio: number | null;
  longMagnetPrice: number | null;
  skew25dPct: number | null;
  vixIndex?: number | null;
  fedNetLiquidity4wRocPct?: number | null;
  usSpotPremiumPct?: number | null;
  ivTermSlope7d30dPct?: number | null;
  oiChange3dPct?: number | null;
  funding8hPct?: number | null;
  mvrvPercentile4y?: number | null;
  dryPowderReserveUsd?: number | null;
}

export interface AllocationOrderTranche {
  tier: 'MARKET_SPOT' | 'LIMIT_LIQUIDATION' | 'LIMIT_ONCHAIN_FLOOR';
  weight: number;
  amountUsd: number;
  limitPriceUsd: number;
  expiryDays: number | null; // null for MARKET_SPOT, 14 for limit orders
  rationaleKey: string;
}

export interface SharedAllocationOptions {
  requireCompleteInputs?: boolean;
}

export interface SharedAllocationDecision {
  allocationStatus?: 'READY' | 'PENDING_INPUTS';
  activeFactorCount: number;
  requiredFactorCount: number;
  isInputsComplete: boolean;
  valuationMultiplier: number;
  isGateLocked: boolean;
  maxGateCap: number;
  totalBudgetUsd: number;
  recycledReserveUsd?: number;
  effectiveDeploymentUsd?: number;
  headwindIndex: number;
  activeHeadwindSignals: string[];
  tranches: [AllocationOrderTranche, AllocationOrderTranche, AllocationOrderTranche];
  formulaBreakdown: string;
}

export const REQUIRED_ALLOCATION_FACTORS = 7;

/**
 * Largest-remainder rounding: converts tranche weights (0..1) into integer percents
 * that ALWAYS sum to exactly 100 (avoids 46% + 34% + 21% = 101% display artifacts).
 */
export function getTrancheWeightPcts(tranches: ReadonlyArray<{ weight: number }>): number[] {
  const raw = tranches.map((t) => (Number.isFinite(t.weight) ? Math.max(0, t.weight) * 100 : 0));
  const total = raw.reduce((a, b) => a + b, 0);
  if (total <= 0) return raw.map(() => 0);
  const norm = raw.map((r) => (r * 100) / total);
  const floors = norm.map((n) => Math.floor(n));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const order = norm
    .map((n, i) => ({ i, frac: n - Math.floor(n) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let k = 0; k < order.length && remainder > 0; k++, remainder--) {
    floors[order[k].i] += 1;
  }
  return floors;
}

function clip(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function sigmoid(x: number): number {
  const clamped = clip(x, -20, 20);
  return 1 / (1 + Math.exp(-clamped));
}

/**
 * Pure deterministic allocation kernel shared 1:1 between Live Overview UI
 * and the Historical Backtester (`DYNAMIC_CONFLUENCE_DCA`).
 */
export function computeSharedAllocation(
  frame: PointInTimeMarketFrame,
  baseBudgetUsd: number,
  options?: SharedAllocationOptions
): SharedAllocationDecision {
  const spot = Math.max(100, frame.spotPrice);
  const realized = Math.max(100, frame.realizedPrice);
  const sma200w = Math.max(100, frame.sma200w);
  const budget = Math.max(0, baseBudgetUsd);

  // ---------------------------------------------------------------------------
  // AXIS A: Valuation Sizing M_val(t) = min(M_pillar(t), M_Kelly(t), M_gate(t))
  // ---------------------------------------------------------------------------
  const isPercentileCapitulation =
    frame.mvrvPercentile4y != null &&
    Number.isFinite(frame.mvrvPercentile4y) &&
    frame.mvrvPercentile4y <= 12;
  const missingSizing = ![frame.mvrvRatio,frame.rsi14w,frame.pillarMultiplier,frame.kellyMultiplier].every(Number.isFinite);
  const isGateLocked = missingSizing || (frame.mvrvRatio > 1.05 && frame.rsi14w > 35 && !isPercentileCapitulation);
  const maxGateCap = missingSizing ? 0 : isGateLocked ? 1.85 : 2.50;

  const mPillar = clip(Number.isFinite(frame.pillarMultiplier) ? frame.pillarMultiplier : 1.0, 0, 2.5);
  const mKelly = clip(Number.isFinite(frame.kellyMultiplier) ? frame.kellyMultiplier : mPillar, 0, 2.5);
  const valuationMultiplier = Number(Math.min(mPillar, mKelly, maxGateCap).toFixed(2));
  const totalBudgetUsd = Number((budget * valuationMultiplier).toFixed(2));

  // ---------------------------------------------------------------------------
  // AXIS B: Microstructure Execution Pacing — Short-Term Headwind Index H(t)
  // ---------------------------------------------------------------------------
  let weightedSignalSum = 0;
  let activeAlphaSum = 0;
  let activeFactorCount = 0;
  const activeHeadwindSignals: string[] = [];

  // s_1(t): Causal HMM Bearish Posterior Probability (alpha_1 = 0.35)
  if (frame.hmmBearishProb !== null && Number.isFinite(frame.hmmBearishProb)) {
    const s1 = clip(frame.hmmBearishProb, 0, 1);
    weightedSignalSum += 0.35 * s1;
    activeAlphaSum += 0.35;
    activeFactorCount++;
    activeHeadwindSignals.push(`HMM_BEARISH:${(s1 * 100).toFixed(1)}%`);
  }

  // s_2(t): 7D US Spot ETF Net Outflow Pressure (alpha_2 = 0.25) with Basis-Unwind vs Directional filter
  if (frame.etfAbsorb7dRatio !== null && Number.isFinite(frame.etfAbsorb7dRatio)) {
    let s2 = clip(-frame.etfAbsorb7dRatio / 3.0, 0, 1);
    let tag = `ETF_OUTFLOW:${(s2 * 100).toFixed(1)}%`;
    if (s2 > 0 && frame.usSpotPremiumPct != null && Number.isFinite(frame.usSpotPremiumPct)) {
      if (frame.usSpotPremiumPct >= -0.05 && (frame.vixIndex == null || (Number.isFinite(frame.vixIndex) && frame.vixIndex < 22))) {
        s2 = Number((s2 * 0.55).toFixed(4));
        tag = `ETF_BASIS_UNWIND_ATTEN:${(s2 * 100).toFixed(1)}%`;
      } else if (frame.usSpotPremiumPct <= -0.15) {
        s2 = Number(clip(s2 * 1.15, 0, 1).toFixed(4));
        tag = `ETF_DIRECTIONAL_SELL:${(s2 * 100).toFixed(1)}%`;
      }
    }
    weightedSignalSum += 0.25 * s2;
    activeAlphaSum += 0.25;
    activeFactorCount++;
    activeHeadwindSignals.push(tag);
  }

  // s_3(t): Proximity to Long Liquidation Magnet 1.5% - 6.0% below Spot (alpha_3 = 0.20)
  const hasValidLongMagnet =
    frame.longMagnetPrice !== null &&
    Number.isFinite(frame.longMagnetPrice) &&
    frame.longMagnetPrice > 0 &&
    (spot - frame.longMagnetPrice) / spot >= 0.015 &&
    (spot - frame.longMagnetPrice) / spot <= 0.060;

  if (frame.longMagnetPrice !== null && Number.isFinite(frame.longMagnetPrice) && frame.longMagnetPrice > 0) {
    const s3 = hasValidLongMagnet ? 1.0 : 0.0;
    weightedSignalSum += 0.20 * s3;
    activeAlphaSum += 0.20;
    activeFactorCount++;
    activeHeadwindSignals.push(
      hasValidLongMagnet
        ? `LIQ_MAGNET_NEAR:$${Math.round(frame.longMagnetPrice)}`
        : `LIQ_MAGNET_FAR:$${Math.round(frame.longMagnetPrice)}`
    );
  }

  // s_4(t): Deribit 25-Delta Options Downside Skew Stress (alpha_4 = 0.20)
  if (frame.skew25dPct !== null && Number.isFinite(frame.skew25dPct)) {
    const s4 = sigmoid((frame.skew25dPct - 2.0) / 3.0);
    weightedSignalSum += 0.20 * s4;
    activeAlphaSum += 0.20;
    activeFactorCount++;
    activeHeadwindSignals.push(`SKEW_25D:${frame.skew25dPct.toFixed(1)}%`);
  }

  // s_5(t): Cross-Asset CBOE VIX Volatility Stress (alpha_5 = 0.20)
  if (frame.vixIndex != null && Number.isFinite(frame.vixIndex)) {
    const s5 = sigmoid((frame.vixIndex - 22.0) / 3.5);
    weightedSignalSum += 0.20 * s5;
    activeAlphaSum += 0.20;
    activeFactorCount++;
    activeHeadwindSignals.push(`VIX_STRESS:${frame.vixIndex.toFixed(1)}`);
  }

  // s_6(t): Fed Balance Sheet Net Liquidity 4W Drain (alpha_6 = 0.15)
  if (frame.fedNetLiquidity4wRocPct != null && Number.isFinite(frame.fedNetLiquidity4wRocPct)) {
    const s6 = clip(-frame.fedNetLiquidity4wRocPct / 2.0, 0, 1);
    weightedSignalSum += 0.15 * s6;
    activeAlphaSum += 0.15;
    activeFactorCount++;
    activeHeadwindSignals.push(
      frame.fedNetLiquidity4wRocPct < 0
        ? `FED_LIQ_DRAIN:${frame.fedNetLiquidity4wRocPct.toFixed(1)}%`
        : `FED_LIQ_OK:+${frame.fedNetLiquidity4wRocPct.toFixed(1)}%`
    );
  }

  // s_7(t): Deribit 7D-30D Options IV Term Structure Inversion (alpha_7 = 0.20)
  if (frame.ivTermSlope7d30dPct != null && Number.isFinite(frame.ivTermSlope7d30dPct)) {
    const s7 = sigmoid((frame.ivTermSlope7d30dPct - 1.5) / 2.5);
    weightedSignalSum += 0.20 * s7;
    activeAlphaSum += 0.20;
    activeFactorCount++;
    activeHeadwindSignals.push(
      `IV_TERM_SLOPE:${frame.ivTermSlope7d30dPct >= 0 ? '+' : ''}${frame.ivTermSlope7d30dPct.toFixed(1)}%`
    );
  }

  let rawHeadwind =
    activeAlphaSum > 1e-6 ? clip(weightedSignalSum / activeAlphaSum, 0, 1) : 0;

  // Post-cascade leverage reset relief (arXiv 2025/2026: >=18% 3D OI clear + neutral/negative funding)
  if (
    frame.oiChange3dPct != null &&
    Number.isFinite(frame.oiChange3dPct) &&
    frame.oiChange3dPct <= -18 &&
    (frame.funding8hPct == null || (Number.isFinite(frame.funding8hPct) && frame.funding8hPct <= 0.005))
  ) {
    rawHeadwind = clip(rawHeadwind * 0.72, 0, 1);
    activeHeadwindSignals.push(`OI_FLUSH_RESET:${frame.oiChange3dPct.toFixed(1)}%`);
  }

  const headwindIndex = Number(rawHeadwind.toFixed(4));

  // ---------------------------------------------------------------------------
  // 2B. Causal Dry-Powder Recycle Protocol (Chassang / Optimal Limit Restart)
  // ---------------------------------------------------------------------------
  let recycledReserveUsd = 0;
  if (
    frame.dryPowderReserveUsd != null &&
    Number.isFinite(frame.dryPowderReserveUsd) &&
    frame.dryPowderReserveUsd > budget * 1.5 &&
    valuationMultiplier >= 1.0
  ) {
    const excessReserve = Math.max(0, frame.dryPowderReserveUsd - budget * 1.5);
    if (valuationMultiplier >= 1.15) {
      recycledReserveUsd = Number(Math.min(excessReserve * 0.40, budget * 1.0).toFixed(2));
    } else if (headwindIndex < 0.50) {
      recycledReserveUsd = Number(Math.min(excessReserve * 0.25, budget * 0.65).toFixed(2));
    }
    if (recycledReserveUsd > 0) {
      activeHeadwindSignals.push(`DRY_POWDER_RECYCLE:+$${Math.round(recycledReserveUsd)}`);
    }
  }
  const effectiveDeploymentUsd = Number((totalBudgetUsd + recycledReserveUsd).toFixed(2));

  // ---------------------------------------------------------------------------
  // 3. Deterministic 3-Tier Order Split
  // ---------------------------------------------------------------------------
  const wMkt = Number(clip(0.70 - 0.45 * headwindIndex, 0.25, 0.70).toFixed(4));
  const wLiq = Number(clip(0.20 + 0.25 * headwindIndex, 0.20, 0.45).toFixed(4));
  const wFloor = Number(Math.max(0, 1 - wMkt - wLiq).toFixed(4));

  const mktUsd = Number((effectiveDeploymentUsd * wMkt).toFixed(2));
  const liqUsd = Number((effectiveDeploymentUsd * wLiq).toFixed(2));
  const floorUsd = Number(Math.max(0, effectiveDeploymentUsd - mktUsd - liqUsd).toFixed(2));

  // Tier 2: Capture exact Long Liquidation Magnet when 1.5%-6.0% below Spot;
  // otherwise place a genuine -4% tactical pullback bid (never clamp to 200W MA -35% in bull markets).
  const tier2Trigger = hasValidLongMagnet
    ? Math.round(frame.longMagnetPrice!)
    : Math.round(spot * 0.96);

  const rawTier3Trigger = Math.round(Math.max(realized * 1.03, Math.min(sma200w * 0.98, spot * 0.88), spot * 0.86));
  const tier3Trigger = Math.min(Math.round(tier2Trigger * 0.97), rawTier3Trigger);

  const tranches: [AllocationOrderTranche, AllocationOrderTranche, AllocationOrderTranche] = [
    {
      tier: 'MARKET_SPOT',
      weight: wMkt,
      amountUsd: mktUsd,
      limitPriceUsd: Math.round(spot),
      expiryDays: null,
      rationaleKey:
        headwindIndex >= 0.55
          ? 'HIGH_HEADWIND_DEFENSIVE_SPOT'
          : 'CORE_IMMEDIATE_ACCUMULATION',
    },
    {
      tier: 'LIMIT_LIQUIDATION',
      weight: wLiq,
      amountUsd: liqUsd,
      limitPriceUsd: Math.max(100, tier2Trigger),
      expiryDays: 14,
      rationaleKey: hasValidLongMagnet
        ? 'LONG_LIQUIDATION_MAGNET_CAPTURE'
        : 'TACTICAL_4PCT_PULLBACK_LIMIT',
    },
    {
      tier: 'LIMIT_ONCHAIN_FLOOR',
      weight: wFloor,
      amountUsd: floorUsd,
      limitPriceUsd: Math.max(100, tier3Trigger),
      expiryDays: 14,
      rationaleKey: 'DEEP_ONCHAIN_REALIZED_FLOOR_BID',
    },
  ];

  const isInputsComplete = activeFactorCount >= REQUIRED_ALLOCATION_FACTORS;
  const blockedIncomplete = Boolean(options?.requireCompleteInputs && !isInputsComplete);

  const gatedTranches: [AllocationOrderTranche, AllocationOrderTranche, AllocationOrderTranche] =
    blockedIncomplete
      ? [
          { ...tranches[0], amountUsd: 0 },
          { ...tranches[1], amountUsd: 0 },
          { ...tranches[2], amountUsd: 0 },
        ]
      : tranches;

  const formulaBreakdown = `M_val = min(Pillar ${mPillar.toFixed(2)}x, Half-Kelly ${mKelly.toFixed(2)}x, GateCap ${maxGateCap.toFixed(2)}x) = ${valuationMultiplier.toFixed(2)}x | H(t) = ${(headwindIndex * 100).toFixed(1)}% -> Split ${(wMkt * 100).toFixed(0)}% / ${(wLiq * 100).toFixed(0)}% / ${(wFloor * 100).toFixed(0)}%`;

  return {
    allocationStatus: blockedIncomplete ? 'PENDING_INPUTS' : 'READY',
    activeFactorCount,
    requiredFactorCount: REQUIRED_ALLOCATION_FACTORS,
    isInputsComplete,
    valuationMultiplier,
    isGateLocked,
    maxGateCap,
    totalBudgetUsd: blockedIncomplete ? 0 : totalBudgetUsd,
    recycledReserveUsd: blockedIncomplete ? 0 : recycledReserveUsd,
    effectiveDeploymentUsd: blockedIncomplete ? 0 : effectiveDeploymentUsd,
    headwindIndex,
    activeHeadwindSignals,
    tranches: gatedTranches,
    formulaBreakdown,
  };
}

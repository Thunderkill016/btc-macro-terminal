import {currentLimits} from '../domain/quant/v3/dailyLimits';
import { useMemo } from 'react';
import { useTerminalStore } from '../store/useTerminalStore';
import {
  calculateInstitutionalCommandDesk,
  useQuantTerminalData,
} from '../domain/quant/quantEngine';
import { computeSharedAllocation } from '../domain/quant/v3/sharedAllocationKernel';
import { generateOrnsteinUhlenbeckCone } from '../domain/quant/institutionalQuantEngine';
import { currentStrategy } from '../domain/quant/canonicalSnapshot';
import { useCanonicalSnapshot } from './useCanonicalSnapshot';
import { useObservationClock } from '../shared/ui/SourceSummary';
import { DEFAULT_MAX_AGE_MS, etfGateObservation } from '../domain/quant/dataContractGuards';
import { selectUnifiedMetrics } from './metricsSelector';

/**
 * Shared Live Kernel v3.0 Allocation SSOT Hook
 * Used consistently across Overview, BearTrapBanner, and ShareCardModal
 * so score, regime headwind, and deployment multiplier never diverge across components.
 */
export function useLiveV3Allocation() {
  const canonical = useCanonicalSnapshot();
  const userBaseBudget = useTerminalStore((s) => s.userBaseBudget);
  const dcaFrequency = useTerminalStore((s) => s.dcaFrequency);
  const ticker = useTerminalStore((s) => s.ticker);
  const realCyclePoints = useTerminalStore((s) => s.realCyclePoints);
  const liveCoinMetrics = useTerminalStore((s) => s.liveCoinMetrics);
  const confluenceResult = useTerminalStore((s) => s.confluenceResult);
  const realFutures = useTerminalStore((s) => s.realFutures);
  const derivatives = useTerminalStore((s) => s.derivatives);
  const macro = useTerminalStore((s) => s.macro);
  const fredMacro = useTerminalStore((s) => s.fredMacro);
  const quantMaster = useTerminalStore((s) => s.quantMaster);
  const deribitOptions = useTerminalStore((s) => s.deribitOptions);
  const institutionalDerivatives = useTerminalStore((s) => s.institutionalDerivatives);
  const onchainFlows = useTerminalStore((s) => s.onchainFlows);
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);
  const isSpotHydrated = useTerminalStore((s) => s.isSpotHydrated);
  const isOverviewSwrHydrated = useTerminalStore((s) => s.isOverviewSwrHydrated);
  const overviewSwrSavedAt = useTerminalStore((s) => s.overviewSwrSavedAt);
  const isLiveDataSettled = useTerminalStore((s) => s.isLiveDataSettled);
  const isLoadingRealData = useTerminalStore((s) => s.isLoadingRealData);

  const quantData = useQuantTerminalData(userBaseBudget);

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
        fredMacro,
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
      fredMacro,
      modernForecastSuite,
    ]
  );

  const livePrice = unified.livePrice;
  // Re-evaluate freshness once per minute (and on store updates) using the real wall clock,
  // avoiding lagged timestamps that falsely mark newly ingested OI/ETF data as "future".
  useObservationClock(60_000);
  const now = Date.now();
  const strategy = currentStrategy(canonical, now);
  const limits = useMemo(()=>currentLimits(canonical?.limits,now),[canonical,now]);
  const v61HardGate = strategy?.effective.v61Decision;
  const etf = etfGateObservation(macro?.etfObservation, now);
  const market = canonical?.market;
  const oiTime = Date.parse(market?.oiAt ?? '');
  const oiStale = !Number.isFinite(oiTime) || oiTime > now ||
    now - oiTime > DEFAULT_MAX_AGE_MS.oi_aggregated ||
    !(typeof market?.oiUsd==='number' && Number.isFinite(market.oiUsd) && market.oiUsd>0);

  const periodBaseBudget =
    dcaFrequency === 'daily'
      ? Math.max(10, Math.round(userBaseBudget / 30))
      : dcaFrequency === 'weekly'
        ? Math.max(25, Math.round(userBaseBudget / 4.33))
        : Math.max(50, Math.round(userBaseBudget));

  const requireCompleteLiveInputs = !isOverviewSwrHydrated && !isLiveDataSettled;

  const rawV3Allocation = useMemo(() => {
    const etf7dUsdM = etf.flow7d;
    const etfAbsorb7dRatio =
      etf7dUsdM !== null && livePrice > 1000
        ? Number(((etf7dUsdM * 1_000_000) / livePrice / (7 * 450)).toFixed(2))
        : null;
    const hmmBearishProb = strategy?.hmmBearishProb ?? null;

    const liveLongMagnetUsd =
      institutionalDerivatives?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
    const liveSkew25dPct =
      institutionalDerivatives?.options_surface?.put_call_25d_skew_pct ??
      deribitOptions?.putCall25DeltaSkewPct ??
      null;
    const ivTermSlope7d30dPct =
      institutionalDerivatives?.options_surface?.iv_term_slope_7d_30d_pct ??
      deribitOptions?.ivTermSlope7d30dPct ??
      null;
    const oiChange3dPct = institutionalDerivatives?.summary?.oi_change_3d_pct ?? null;
    const funding8hPct = institutionalDerivatives?.summary?.avg_funding_8h_pct ?? null;
    const usSpotPremiumPct = oiStale || market?.cached ? null : market?.premiumPct ?? null;

    // Causal trailing 4Y (1,460D) MVRV percentile rank when >= 365 real bars exist
    const mvrvHistory = realCyclePoints
      .map((p) => p.mvrv)
      .filter((v): v is number => Number.isFinite(v) && v > 0);
    let mvrvPercentile4y: number | null = null;
    if (mvrvHistory.length >= 365 && Number.isFinite(unified.mvrv) && unified.mvrv > 0) {
      const window4y = mvrvHistory.slice(-1460);
      const countLe = window4y.filter((v) => v <= unified.mvrv).length;
      mvrvPercentile4y = Number(((countLe / window4y.length) * 100).toFixed(1));
    }

    return computeSharedAllocation(
      {
        dateUtc: new Date().toISOString().slice(0, 10),
        spotPrice: livePrice,
        realizedPrice: unified.realizedPrice,
        trueMarketMeanPrice: unified.trueMarketMeanPrice,
        sthRealizedPrice: unified.sthCostBasis,
        sma200w: unified.floorSma200w,
        mvrvRatio: unified.mvrv,
        rsi14w: quantData.rsi14w || 38,
        pillarMultiplier: Number(quantData.dcaMultiplier.toFixed(2)),
        kellyMultiplier: strategy?.desk.kellyMultiplier ?? 0,
        hmmBearishProb,
        etfAbsorb7dRatio,
        longMagnetPrice: liveLongMagnetUsd,
        skew25dPct: liveSkew25dPct,
        vixIndex: fredMacro?.vixIndex ?? null,
        fedNetLiquidity4wRocPct: fredMacro?.fedNetLiquidity4wRocPct ?? null,
        usSpotPremiumPct,
        ivTermSlope7d30dPct,
        oiChange3dPct,
        funding8hPct,
        mvrvPercentile4y,
      },
      periodBaseBudget,
      { requireCompleteInputs: requireCompleteLiveInputs }
    );
  }, [
    livePrice,
    unified.realizedPrice,
    unified.trueMarketMeanPrice,
    unified.sthCostBasis,
    unified.floorSma200w,
    unified.mvrv,
    quantData.rsi14w,
    quantData.dcaMultiplier,
    strategy,
    etf.flow7d, oiStale, market,
    fredMacro?.vixIndex,
    fredMacro?.fedNetLiquidity4wRocPct,
    deribitOptions?.putCall25DeltaSkewPct,
    deribitOptions?.ivTermSlope7d30dPct,
    institutionalDerivatives,
    onchainFlows,
    realCyclePoints,
    periodBaseBudget,
    requireCompleteLiveInputs,
  ]);

  const institutionalInputWithHeadwind = useMemo(
    () => ({
      ...unified.institutionalInput,
      headwindIndex: rawV3Allocation.headwindIndex,
      bmaProbUpPct: modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null,
    }),
    [
      unified.institutionalInput,
      rawV3Allocation.headwindIndex,
      modernForecastSuite?.bmaConsensus?.bmaProbUpPct,
    ]
  );

  // Local research projections can render offline. They never authorize allocation.
  const instDesk = useMemo(
    () => strategy ? {
      ...strategy.desk,
      cone90d: generateOrnsteinUhlenbeckCone(institutionalInputWithHeadwind, strategy.desk.regimeResult),
    } : calculateInstitutionalCommandDesk(institutionalInputWithHeadwind),
    [strategy, institutionalInputWithHeadwind]
  );

  const isKernelInputsComplete = rawV3Allocation.isInputsComplete;
  // Require isSpotHydrated + either complete 7-factor inputs (from localStorage SWR or live sync)
  // OR initial fetch settled (in case an upstream feed legitimately stays unavailable).
  const isAllocationHydrated = Boolean(
    v61HardGate && isSpotHydrated &&
      (isKernelInputsComplete || isLiveDataSettled) &&
      (isOverviewSwrHydrated || isLiveDataSettled)
  );
  const isSwrRevalidating = Boolean(isOverviewSwrHydrated && !isLiveDataSettled && isLoadingRealData);

  // Apply 3-layer v6.1 Hard Gate cap directly to live order sizing while keeping tranche proportions
  const v3Allocation = useMemo(() => {
    const blocked = !isAllocationHydrated;
    const appliedMult = v61HardGate?.appliedMultiplier ?? 0;
    const totalBudgetUsd = blocked ? 0 : Number((periodBaseBudget * appliedMult).toFixed(2));
    const effectiveDeploymentUsd = blocked
      ? 0
      : Number((totalBudgetUsd + (rawV3Allocation.recycledReserveUsd ?? 0)).toFixed(2));
    const roundedDeploy = Math.round(effectiveDeploymentUsd);
    const liqUsd = blocked
      ? 0
      : Math.round(roundedDeploy * rawV3Allocation.tranches[1].weight);
    const floorUsd = blocked
      ? 0
      : Math.round(roundedDeploy * rawV3Allocation.tranches[2].weight);
    const mktUsd = blocked
      ? 0
      : Math.max(0, roundedDeploy - liqUsd - floorUsd);

    return {
      ...rawV3Allocation,
      allocationStatus: blocked ? ('PENDING_INPUTS' as const) : ('READY' as const),
      valuationMultiplier: appliedMult,
      isGateLocked: v61HardGate?.isHardGateLocked ?? true,
      maxGateCap: v61HardGate?.maxMultiplier ?? 0,
      totalBudgetUsd,
      effectiveDeploymentUsd,
      tranches: [
        { ...rawV3Allocation.tranches[0], amountUsd: mktUsd },
        { ...rawV3Allocation.tranches[1], limitPriceUsd:limits?.tier2LimitUsd ?? NaN, amountUsd: liqUsd },
        { ...rawV3Allocation.tranches[2], limitPriceUsd:limits?.tier3LimitUsd ?? NaN, amountUsd: floorUsd },
      ] as typeof rawV3Allocation.tranches,
      formulaBreakdown: !v61HardGate ? 'PENDING_INPUTS' : `${rawV3Allocation.formulaBreakdown} · v6.1 HardGate=${appliedMult.toFixed(2)}x (${v61HardGate.gateState})`,
    };
  }, [rawV3Allocation, v61HardGate, periodBaseBudget, isAllocationHydrated, limits]);

  return {
    userBaseBudget,
    dcaFrequency,
    livePrice,
    limits,
    p2pRate: canonical?.lenses?.standalone.vietnamCrossAsset.observation?.value ?? null,
    quantData,
    unified,
    institutionalInputWithHeadwind,
    instDesk,
    periodBaseBudget,
    v3Allocation,
    strategy,
    v61HardGate,
    isAllocationHydrated,
    isSwrRevalidating,
    overviewSwrSavedAt,
    activeFactorCount: rawV3Allocation.activeFactorCount,
    requiredFactorCount: rawV3Allocation.requiredFactorCount,
  };
}

import { periodBudget } from '../domain/quant/spotSnapshot';
import { useResearchSnapshot } from '../store/researchSnapshot';
import { useMemo } from 'react';
import { useTerminalStore } from '../store/useTerminalStore';
import {
  calculateInstitutionalCommandDesk,
  useQuantTerminalData,
} from '../domain/quant/quantEngine';
import { computeSharedAllocation } from '../domain/quant/v3/sharedAllocationKernel';
import { buildEffectiveGate } from '../domain/quant/effectiveGateBuilder';
import { DEFAULT_MAX_AGE_MS } from '../domain/quant/dataContractGuards';
import { selectUnifiedMetrics } from './metricsSelector';

/**
 * Shared Live Kernel v3.0 Allocation SSOT Hook
 * Used consistently across Overview, BearTrapBanner, and ShareCardModal
 * so score, regime headwind, and deployment multiplier never diverge across components.
 */
export function useLiveV3Allocation() {
  const locale = useTerminalStore((s) => s.locale);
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

  const baseInstDesk = useMemo(
    () => calculateInstitutionalCommandDesk(unified.institutionalInput),
    [unified.institutionalInput]
  );

  const livePrice = unified.livePrice;

  const periodBaseBudget = periodBudget(userBaseBudget, dcaFrequency);

  const requireCompleteLiveInputs = !isOverviewSwrHydrated && !isLiveDataSettled;

  const rawV3Allocation = useMemo(() => {
    const etf7dUsdM = macro?.etfNetInflow7dUsd ?? null;
    const etfAbsorb7dRatio =
      etf7dUsdM !== null && livePrice > 1000
        ? Number(((etf7dUsdM * 1_000_000) / livePrice / (7 * 450)).toFixed(2))
        : null;
    const distBearProb = baseInstDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
    const hmmBearishProb =
      typeof distBearProb === 'number' && Number.isFinite(distBearProb)
        ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
        : baseInstDesk.regimeResult.regime === 'DISTRIBUTION_BEAR'
          ? Number((baseInstDesk.regimeResult.probabilityPct / 100).toFixed(3))
          : 0.25;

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
    const usSpotPremiumPct = onchainFlows?.coinbasePremium?.currentPct ?? null;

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
        kellyMultiplier: Number(baseInstDesk.kellyMultiplier.toFixed(2)),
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
    baseInstDesk.kellyMultiplier,
    baseInstDesk.regimeResult.regime,
    baseInstDesk.regimeResult.probabilityPct,
    baseInstDesk.regimeResult.probabilities,
    macro?.etfNetInflow7dUsd,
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

  const instDesk = useMemo(
    () => calculateInstitutionalCommandDesk(institutionalInputWithHeadwind),
    [institutionalInputWithHeadwind]
  );

  const localDiagnostics = useMemo(() => {
    const distBearProb = baseInstDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
    const hmmBearishProb =
      typeof distBearProb === 'number' && Number.isFinite(distBearProb)
        ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
        : baseInstDesk.regimeResult.regime === 'DISTRIBUTION_BEAR'
          ? Number((baseInstDesk.regimeResult.probabilityPct / 100).toFixed(3))
          : 0.25;

    const oiIngestedMs = institutionalDerivatives?.ingested_at
      ? Date.parse(institutionalDerivatives.ingested_at)
      : NaN;
    const oiStale =
      isLiveDataSettled &&
      (!Number.isFinite(oiIngestedMs) ||
        Date.now() - oiIngestedMs > DEFAULT_MAX_AGE_MS.oi_aggregated);

    const sthDateIso = (liveCoinMetrics as { sthRealizedPriceDate?: string | null } | null)?.sthRealizedPriceDate;
    const sthDateMs = sthDateIso ? Date.parse(`${sthDateIso}T00:00:00Z`) : NaN;
    const sthStale =
      Number.isFinite(sthDateMs) && Date.now() - sthDateMs > DEFAULT_MAX_AGE_MS.sth_realized_price;

    const gate = buildEffectiveGate({
      spotPrice: livePrice,
      mvrv: unified.mvrv,
      realizedPrice: unified.realizedPrice,
      trueMarketMean: unified.trueMarketMeanPrice,
      sthCostBasis: unified.sthCostBasis,
      sthStale,
      oiStale,
      sma200w: unified.floorSma200w,
      powerLawFairValue: unified.powerLawFairValue,
      etfNetFlow7dUsdM: macro?.etfNetInflow7dUsd ?? null,
      etfNetFlow30dUsdM: null,
      coinbasePremiumPct: onchainFlows?.coinbasePremium?.currentPct ?? null,
      fedNetLiquidity4wRocPct: fredMacro?.fedNetLiquidity4wRocPct ?? null,
      vixIndex: fredMacro?.vixIndex ?? null,
      yieldCurve10y2y: fredMacro?.yieldCurve10y2yBps ?? null,
      bmaProbUpPct: modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null,
      bmaBias: modernForecastSuite?.bmaConsensus?.consensusBias ?? null,
      hmmBearishProb,
      rawKellyMultiplier: instDesk.kellyMultiplier,
      rawPillarMultiplier: quantData.dcaMultiplier,
      rawCapitulationUnlocked: quantData.capitulationUnlocked,
      isVi: locale === 'vi',
    });
    return gate.v61Decision;
  }, [
    livePrice,
    unified.mvrv,
    unified.realizedPrice,
    unified.trueMarketMeanPrice,
    unified.sthCostBasis,
    unified.floorSma200w,
    unified.powerLawFairValue,
    macro?.etfNetInflow7dUsd,
    onchainFlows?.coinbasePremium?.currentPct,
    fredMacro?.fedNetLiquidity4wRocPct,
    fredMacro?.vixIndex,
    fredMacro?.yieldCurve10y2yBps,
    modernForecastSuite?.bmaConsensus?.bmaProbUpPct,
    modernForecastSuite?.bmaConsensus?.consensusBias,
    institutionalDerivatives?.ingested_at,
    liveCoinMetrics,
    isLiveDataSettled,
    instDesk.regimeResult.probabilities,
    instDesk.regimeResult.regime,
    instDesk.regimeResult.probabilityPct,
    instDesk.kellyMultiplier,
    quantData.dcaMultiplier,
    locale,
  ]);

  const remote = useResearchSnapshot(s => s.reading?.gate);
  const v61HardGate = useMemo(() => ({
    ...localDiagnostics,
    gateState: remote?.state ?? localDiagnostics.gateState,
    appliedMultiplier: remote?.multiplier ?? 0,
    isHardGateLocked: remote?.locked ?? true,
    labelVi: remote?.vi ?? 'Chưa đủ dữ liệu',
    labelEn: remote?.en ?? 'Data unavailable',
    reasonVi: remote?.vi ?? 'Chưa đủ dữ liệu',
    reasonEn: remote?.en ?? 'Data unavailable',
  }), [localDiagnostics, remote]);

  const isKernelInputsComplete = rawV3Allocation.isInputsComplete;
  // Require isSpotHydrated + either complete 7-factor inputs (from localStorage SWR or live sync)
  // OR initial fetch settled (in case an upstream feed legitimately stays unavailable).
  const isAllocationHydrated = Boolean(
    remote && isSpotHydrated &&
      (isKernelInputsComplete || isLiveDataSettled) &&
      (isOverviewSwrHydrated || isLiveDataSettled)
  );
  const isSwrRevalidating = Boolean(isOverviewSwrHydrated && !isLiveDataSettled && isLoadingRealData);

  // Apply 3-layer v6.1 Hard Gate cap directly to live order sizing while keeping tranche proportions
  const v3Allocation = useMemo(() => {
    const blocked = !isAllocationHydrated;
    const appliedMult = v61HardGate.appliedMultiplier;
    const totalBudgetUsd = blocked ? 0 : Number((periodBaseBudget * Math.min(1, appliedMult)).toFixed(2));
    const effectiveDeploymentUsd = totalBudgetUsd;
    const roundedDeploy = Math.round(effectiveDeploymentUsd * 100);
    const liqUsd = blocked
      ? 0
      : Math.floor(roundedDeploy * rawV3Allocation.tranches[1].weight) / 100;
    const floorUsd = blocked
      ? 0
      : Math.floor(roundedDeploy * rawV3Allocation.tranches[2].weight) / 100;
    const mktUsd = blocked
      ? 0
      : Math.max(0, Number((roundedDeploy / 100 - liqUsd - floorUsd).toFixed(2)));

    return {
      ...rawV3Allocation,
      recycledReserveUsd: 0,
      allocationStatus: blocked ? ('PENDING_INPUTS' as const) : ('READY' as const),
      valuationMultiplier: appliedMult,
      isGateLocked: v61HardGate.isHardGateLocked,
      maxGateCap: v61HardGate.maxMultiplier,
      totalBudgetUsd,
      effectiveDeploymentUsd,
      tranches: [
        { ...rawV3Allocation.tranches[0], amountUsd: mktUsd },
        { ...rawV3Allocation.tranches[1], amountUsd: liqUsd },
        { ...rawV3Allocation.tranches[2], amountUsd: floorUsd },
      ] as typeof rawV3Allocation.tranches,
      formulaBreakdown: `${rawV3Allocation.formulaBreakdown} · v6.1 HardGate=${appliedMult.toFixed(2)}x (${v61HardGate.gateState})`,
    };
  }, [rawV3Allocation, v61HardGate, periodBaseBudget, isAllocationHydrated]);

  return {
    userBaseBudget,
    dcaFrequency,
    livePrice,
    p2pRate: unified.p2pRate,
    quantData,
    unified,
    institutionalInputWithHeadwind,
    instDesk,
    periodBaseBudget,
    v3Allocation,
    v61HardGate,
    isAllocationHydrated,
    isSwrRevalidating,
    overviewSwrSavedAt,
    activeFactorCount: rawV3Allocation.activeFactorCount,
    requiredFactorCount: rawV3Allocation.requiredFactorCount,
  };
}

import { DEFAULT_MAX_AGE_MS, etfGateObservation, staleSthBasis } from '../domain/quant/dataContractGuards';
import { calculateInstitutionalCommandDesk } from '../domain/quant/institutionalQuantEngine';
import { computeSharedAllocation } from '../domain/quant/v3/sharedAllocationKernel';
import { buildEffectiveGate } from '../domain/quant/effectiveGateBuilder';
import { calculatePowerLawFairValue, getDaysSinceGenesis } from '../domain/quant/sharedCoreMath';
import type { TerminalState } from '../store/useTerminalStore';
import { getUpcomingMacroCatalysts, type MacroCatalyst } from './macroCatalysts';
import { selectUnifiedMetrics } from './metricsSelector';

export type { MacroCatalyst };

export interface ActiveChartContext {
  route: string;
  chartTitle: string;
  metricName: string;
  metricValue: string; // e.g. "-0.48σ" (365D)
  timeframe: string; // e.g. "365D", "1Y"
  statusLabel?: string;
}

export interface SsotTierAllocation {
  usd: number;
  pct: number;
  targetUsd: number;
}

export interface SsotAiSnapshot {
  timestampUtc: string;
  liveSpotUsd: number;
  p2pUsdtVndRate: number;
  heroScore: number; // Unified 6-pillar masterScore (SSOT)
  actionVerdict: string;
  hardGateActive: boolean;
  gateState: string;
  rawKellyMultiplier: number;
  effectiveMultiplier: number;
  basePeriodBudgetUsd: number;
  weeklyBudgetUsd: number; // Exact periodic SSOT allocation matching Overview Hero
  dcaFrequency: 'daily' | 'weekly' | 'monthly';
  banLeverage: boolean;
  invalidations: {
    us10yYieldPct: number | null;
    dvolPct: number | null;
    etfNetFlow7dUsdM: number | null;
    belowRealizedFloor: boolean;
    below200wFloor: boolean;
    activeCount: number;
  };
  tiers: {
    spotNow: SsotTierAllocation;
    limitPullback: SsotTierAllocation;
    limitDeepFloor: SsotTierAllocation;
  };
  onchain: {
    mvrv: number;
    mvrvZScore: number | null;
    realizedPriceUsd: number;
    trueMarketMeanUsd: number;
    sthCostBasisUsd: number;
    sma200wUsd: number;
    powerLawFairValueUsd: number;
  };
  quant: {
    markovRegime: string;
    markovRegimeVi: string;
    markovProbPct: number;
    bmaUpProb30dPct: number | null;
    ouConeP10Usd: number;
    ouConeP50Usd: number;
    ouConeP90Usd: number;
    ouEquilibriumUsd: number;
    headwindPct: number;
  };
  liquidity: {
    downsideLongLiqUsd: number | null; // < Spot: Long Sweep
    upsideShortLiqUsd: number | null; // > Spot: Short Squeeze
  };
  upcomingCatalysts: MacroCatalyst[];
  activeChartContext?: ActiveChartContext | null;
}

/**
 * Computes exact integer 3-tier dollar split so spotNow + limitPullback + limitDeepFloor
 * ALWAYS equals `weeklyTotalUsd` to the exact $1 (no rounding drift like $26+$20+$12=$58 vs $59).
 */
export function buildExact3Tiers(
  weeklyTotalUsd: number,
  spotPrice: number,
  options?: {
    limitPullbackUsd?: number;
    limitDeepFloorUsd?: number;
    pullbackWeight?: number;
    deepFloorWeight?: number;
  }
): SsotAiSnapshot['tiers'] {
  const total = Math.max(0, Math.round(weeklyTotalUsd));
  const w2 =
    options?.pullbackWeight != null && Number.isFinite(options.pullbackWeight)
      ? Math.max(0, Math.min(0.6, options.pullbackWeight))
      : 0.34;
  const w3 =
    options?.deepFloorWeight != null && Number.isFinite(options.deepFloorWeight)
      ? Math.max(0, Math.min(0.5, options.deepFloorWeight))
      : 0.21;

  const t2Usd = Math.round(total * w2);
  const t3Usd = Math.round(total * w3);
  const t1Usd = Math.max(0, total - t2Usd - t3Usd);

  const safeSpot = Math.max(1, Math.round(spotPrice));
  const limitPullback = Math.max(
    100,
    Math.round(options?.limitPullbackUsd ?? safeSpot * 0.96)
  );
  const limitDeepFloor = Math.max(
    100,
    Math.min(Math.round(limitPullback * 0.97), Math.round(options?.limitDeepFloorUsd ?? safeSpot * 0.86))
  );

  return {
    spotNow: {
      usd: t1Usd,
      pct: total > 0 ? Math.max(0, 100 - Math.round((t2Usd / total) * 100) - Math.round((t3Usd / total) * 100)) : 0,
      targetUsd: safeSpot,
    },
    limitPullback: {
      usd: t2Usd,
      pct: total > 0 ? Math.round((t2Usd / total) * 100) : 0,
      targetUsd: limitPullback,
    },
    limitDeepFloor: {
      usd: t3Usd,
      pct: total > 0 ? Math.round((t3Usd / total) * 100) : 0,
      targetUsd: limitDeepFloor,
    },
  };
}

/**
 * Single Source of Truth (SSOT) snapshot builder for AI Copilot, AI Tools & Edge Worker.
 * NEVER uses fake fallback spot prices (66800 / 69500 / 75925): returns null if liveSpot <= 0.
 */
export function buildSsotAiSnapshotFromState(
  state: Pick<
    TerminalState,
    | 'locale'
    | 'userBaseBudget'
    | 'dcaFrequency'
    | 'ticker'
    | 'realCyclePoints'
    | 'liveCoinMetrics'
    | 'confluenceResult'
    | 'realFutures'
    | 'derivatives'
    | 'macro'
    | 'fredMacro'
    | 'quantMaster'
    | 'deribitOptions'
    | 'institutionalDerivatives'
    | 'onchainFlows'
    | 'modernForecastSuite'
    | 'activeChartContext'
    | 'aiContextMetric'
  >,
  options?: {
    budgetOverrideUsd?: number;
    localeOverride?: 'vi' | 'en';
  }
): SsotAiSnapshot | null {
  const unified = selectUnifiedMetrics({
    ticker: state.ticker,
    realCyclePoints: state.realCyclePoints,
    liveCoinMetrics: state.liveCoinMetrics,
    confluenceResult: state.confluenceResult,
    realFutures: state.realFutures,
    derivatives: state.derivatives,
    macro: state.macro,
    quantMaster: state.quantMaster,
    deribitOptions: state.deribitOptions,
    fredMacro: state.fredMacro,
    modernForecastSuite: state.modernForecastSuite,
  });

  // Strict SSOT rule: never invent a fake spot price like 66800, 69500, or 75925
  const liveSpotUsd = Number(state.ticker?.price ?? 0);
  if (!Number.isFinite(liveSpotUsd) || liveSpotUsd <= 0) {
    return null;
  }

  const locale = options?.localeOverride ?? state.locale ?? 'vi';
  const baseInstDesk = calculateInstitutionalCommandDesk(unified.institutionalInput);

  const periodBaseBudget =
    options?.budgetOverrideUsd != null &&
    Number.isFinite(options.budgetOverrideUsd) &&
    options.budgetOverrideUsd >= 10
      ? Math.round(options.budgetOverrideUsd)
      : state.dcaFrequency === 'daily'
        ? Math.max(10, Math.round(state.userBaseBudget / 30))
        : state.dcaFrequency === 'weekly'
          ? Math.max(25, Math.round(state.userBaseBudget / 4.33))
          : Math.max(50, Math.round(state.userBaseBudget));

  const etf7dUsdM = etfGateObservation(state.macro?.etfObservation).flow7d;
  const oiMs = Date.parse(state.institutionalDerivatives?.ingested_at ?? '');
  const oiStale = !Number.isFinite(oiMs) || oiMs > Date.now() || Date.now() - oiMs > DEFAULT_MAX_AGE_MS.oi_aggregated;
  const etfAbsorb7dRatio =
    etf7dUsdM !== null && liveSpotUsd > 1000
      ? Number(((etf7dUsdM * 1_000_000) / liveSpotUsd / (7 * 450)).toFixed(2))
      : null;

  const distBearProb = baseInstDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
  const hmmBearishProb =
    typeof distBearProb === 'number' && Number.isFinite(distBearProb)
      ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
      : baseInstDesk.regimeResult.regime === 'DISTRIBUTION_BEAR'
        ? Number((baseInstDesk.regimeResult.probabilityPct / 100).toFixed(3))
        : 0.25;

  const liveLongMagnetUsd =
    state.institutionalDerivatives?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
  const liveShortMagnetUsd =
    state.institutionalDerivatives?.liquidation_heatmap?.top_short_magnet?.priceUsd ?? null;
  const liveSkew25dPct =
    state.institutionalDerivatives?.options_surface?.put_call_25d_skew_pct ??
    state.deribitOptions?.putCall25DeltaSkewPct ??
    null;
  const ivTermSlope7d30dPct =
    state.institutionalDerivatives?.options_surface?.iv_term_slope_7d_30d_pct ??
    state.deribitOptions?.ivTermSlope7d30dPct ??
    null;
  const oiChange3dPct = state.institutionalDerivatives?.summary?.oi_change_3d_pct ?? null;
  const funding8hPct = state.institutionalDerivatives?.summary?.avg_funding_8h_pct ?? null;
  const usSpotPremiumPct = oiStale ? null : state.onchainFlows?.coinbasePremium?.currentPct ?? null;

  const mvrvHistory = (state.realCyclePoints || [])
    .map((p) => p.mvrv)
    .filter((v): v is number => Number.isFinite(v) && v > 0);
  let mvrvPercentile4y: number | null = null;
  if (mvrvHistory.length >= 365 && Number.isFinite(unified.mvrv) && unified.mvrv > 0) {
    const window4y = mvrvHistory.slice(-1460);
    const countLe = window4y.filter((v) => v <= unified.mvrv).length;
    mvrvPercentile4y = Number(((countLe / window4y.length) * 100).toFixed(1));
  }

  const rawPillarMultiplier = Number(
    (
      state.quantMaster?.dcaMultiplier ??
      state.confluenceResult?.recommendedMultiplier ??
      1.0
    ).toFixed(2)
  );

  const rawV3 = computeSharedAllocation(
    {
      dateUtc: new Date().toISOString().slice(0, 10),
      spotPrice: liveSpotUsd,
      realizedPrice: unified.realizedPrice,
      trueMarketMeanPrice: unified.trueMarketMeanPrice,
      sthRealizedPrice: unified.sthCostBasis,
      sma200w: unified.floorSma200w,
      mvrvRatio: unified.mvrv,
      rsi14w: state.quantMaster?.axes?.weeklyRsi?.rawValue ?? 38,
      pillarMultiplier: rawPillarMultiplier,
      kellyMultiplier: Number(baseInstDesk.kellyMultiplier.toFixed(2)),
      hmmBearishProb,
      etfAbsorb7dRatio,
      longMagnetPrice: liveLongMagnetUsd,
      skew25dPct: liveSkew25dPct,
      vixIndex: state.fredMacro?.vixIndex ?? null,
      fedNetLiquidity4wRocPct: state.fredMacro?.fedNetLiquidity4wRocPct ?? null,
      usSpotPremiumPct,
      ivTermSlope7d30dPct,
      oiChange3dPct,
      funding8hPct,
      mvrvPercentile4y,
    },
    periodBaseBudget
  );

  const instDesk = calculateInstitutionalCommandDesk({
    ...unified.institutionalInput,
    headwindIndex: rawV3.headwindIndex,
    bmaProbUpPct: state.modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null,
  });

  const gate = buildEffectiveGate({
    spotPrice: liveSpotUsd,
    mvrv: unified.mvrv,
    realizedPrice: unified.realizedPrice,
    trueMarketMean: unified.trueMarketMeanPrice,
    sthCostBasis: unified.sthCostBasis,
    sma200w: unified.floorSma200w,
    powerLawFairValue:
      unified.powerLawFairValue ||
      Math.round(calculatePowerLawFairValue(getDaysSinceGenesis(Date.now()))),
    etfStale: etf7dUsdM == null,
    sthStale: unified.sthCostBasisIsEstimate || staleSthBasis(state.liveCoinMetrics),
    oiStale,
    etfNetFlow7dUsdM: etf7dUsdM,
    etfNetFlow30dUsdM: null,
    coinbasePremiumPct: usSpotPremiumPct,
    fedNetLiquidity4wRocPct: state.fredMacro?.fedNetLiquidity4wRocPct ?? null,
    vixIndex: state.fredMacro?.vixIndex ?? null,
    yieldCurve10y2y: state.fredMacro?.yieldCurve10y2yBps ?? null,
    bmaProbUpPct: state.modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null,
    bmaBias: state.modernForecastSuite?.bmaConsensus?.consensusBias ?? null,
    hmmBearishProb,
    rawKellyMultiplier: instDesk.kellyMultiplier,
    rawPillarMultiplier,
    rawCapitulationUnlocked: false,
    isVi: locale === 'vi',
  });
  const v61HardGate = gate.v61Decision;

  const effectiveMultiplier = v61HardGate.appliedMultiplier;
  const weeklyBudgetUsd = Math.round(periodBaseBudget * effectiveMultiplier);
  const tiers = buildExact3Tiers(weeklyBudgetUsd, liveSpotUsd, {
    limitPullbackUsd: rawV3.tranches[1].limitPriceUsd,
    limitDeepFloorUsd: rawV3.tranches[2].limitPriceUsd,
    pullbackWeight: rawV3.tranches[1].weight,
    deepFloorWeight: rawV3.tranches[2].weight,
  });

  const heroScore =
    state.quantMaster?.masterScore != null
      ? Math.round(state.quantMaster.masterScore)
      : Math.round(state.confluenceResult?.totalScore ?? 50);

  const us10yYieldPct = state.fredMacro?.us10yYieldPct ?? state.macro?.us10y ?? null;
  const surface = state.institutionalDerivatives?.options_surface;
  const rawDvol = surface?.dvol_observed && surface.freshness_status === 'live' ? surface.dvol_index : null;
  const dvolPct =
    rawDvol != null && Number.isFinite(rawDvol)
      ? Number((rawDvol <= 2.5 ? rawDvol * 100 : rawDvol).toFixed(1))
      : null;

  const belowRealizedFloor = unified.realizedPrice > 0 && liveSpotUsd < unified.realizedPrice;
  const below200wFloor = unified.floorSma200w > 0 && liveSpotUsd < unified.floorSma200w;
  const invalidationFlags = [
    us10yYieldPct != null && us10yYieldPct >= 4.35,
    dvolPct != null && dvolPct >= 55,
    etf7dUsdM != null && etf7dUsdM < 0,
    belowRealizedFloor,
    below200wFloor,
  ];
  const activeCount = invalidationFlags.filter(Boolean).length;
  const banLeverage =
    v61HardGate.isHardGateLocked ||
    activeCount > 0 ||
    v61HardGate.indicatorHealth.isCapitalProtectionActive ||
    (dvolPct ?? 0) >= 50;

  return {
    timestampUtc: new Date().toISOString(),
    liveSpotUsd: Math.round(liveSpotUsd * 100) / 100,
    p2pUsdtVndRate: Math.round(unified.p2pRate || 25850),
    heroScore,
    actionVerdict: locale === 'vi' ? v61HardGate.labelVi : v61HardGate.labelEn,
    hardGateActive: v61HardGate.isHardGateLocked,
    gateState: v61HardGate.gateState,
    rawKellyMultiplier: Number(instDesk.kellyMultiplier.toFixed(2)),
    effectiveMultiplier: Number(effectiveMultiplier.toFixed(2)),
    basePeriodBudgetUsd: periodBaseBudget,
    weeklyBudgetUsd,
    dcaFrequency: state.dcaFrequency,
    banLeverage,
    invalidations: {
      us10yYieldPct,
      dvolPct,
      etfNetFlow7dUsdM: etf7dUsdM,
      belowRealizedFloor,
      below200wFloor,
      activeCount,
    },
    tiers,
    onchain: {
      mvrv: Number(unified.mvrv.toFixed(2)),
      mvrvZScore: unified.mvrvZScore != null ? Number(unified.mvrvZScore.toFixed(2)) : null,
      realizedPriceUsd: Math.round(unified.realizedPrice),
      trueMarketMeanUsd: Math.round(unified.trueMarketMeanPrice),
      sthCostBasisUsd: Math.round(unified.sthCostBasis),
      sma200wUsd: Math.round(unified.floorSma200w),
      powerLawFairValueUsd: Math.round(
        unified.powerLawFairValue ||
          calculatePowerLawFairValue(getDaysSinceGenesis(Date.now()))
      ),
    },
    quant: {
      markovRegime: instDesk.regimeResult.regime,
      markovRegimeVi: instDesk.regimeResult.labelVi,
      markovProbPct: Number(instDesk.regimeResult.probabilityPct.toFixed(1)),
      bmaUpProb30dPct: state.modernForecastSuite?.bmaConsensus?.bmaProbUpPct ?? null,
      ouConeP10Usd: Math.round(instDesk.cone90d.p10),
      ouConeP50Usd: Math.round(instDesk.cone90d.p50),
      ouConeP90Usd: Math.round(instDesk.cone90d.p90),
      ouEquilibriumUsd: Math.round(instDesk.cone90d.equilibriumPrice),
      headwindPct: Math.round(rawV3.headwindIndex * 100),
    },
    liquidity: {
      downsideLongLiqUsd: liveLongMagnetUsd != null ? Math.round(liveLongMagnetUsd) : null,
      upsideShortLiqUsd: liveShortMagnetUsd != null ? Math.round(liveShortMagnetUsd) : null,
    },
    upcomingCatalysts: getUpcomingMacroCatalysts(),
    activeChartContext: state.activeChartContext ?? null,
  };
}

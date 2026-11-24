import { useMemo } from 'react';
import { useTerminalStore } from '../store/useTerminalStore';
import {
  calculateInstitutionalCommandDesk,
  useQuantTerminalData,
} from '../domain/quant/quantEngine';
import { computeSharedAllocation } from '../domain/quant/v3/sharedAllocationKernel';
import { selectUnifiedMetrics } from './metricsSelector';

/**
 * Shared Live Kernel v3.0 Allocation SSOT Hook
 * Used consistently across Overview, BearTrapBanner, and ShareCardModal
 * so score, regime headwind, and deployment multiplier never diverge across components.
 */
export function useLiveV3Allocation() {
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
  const modernForecastSuite = useTerminalStore((s) => s.modernForecastSuite);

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
      modernForecastSuite,
    ]
  );

  const instDesk = useMemo(
    () => calculateInstitutionalCommandDesk(unified.institutionalInput),
    [unified.institutionalInput]
  );

  const livePrice = unified.livePrice;

  const periodBaseBudget =
    dcaFrequency === 'daily'
      ? Math.max(10, Math.round(userBaseBudget / 30))
      : dcaFrequency === 'weekly'
        ? Math.max(25, Math.round(userBaseBudget / 4.33))
        : Math.max(50, Math.round(userBaseBudget));

  const v3Allocation = useMemo(() => {
    const etf7dUsdM = macro?.etfNetInflow7dUsd ?? null;
    const etfAbsorb7dRatio =
      etf7dUsdM !== null && livePrice > 1000
        ? Number(((etf7dUsdM * 1_000_000) / livePrice / (7 * 450)).toFixed(2))
        : null;
    const distBearProb = instDesk.regimeResult.probabilities?.DISTRIBUTION_BEAR;
    const hmmBearishProb =
      typeof distBearProb === 'number' && Number.isFinite(distBearProb)
        ? Number((distBearProb > 1 ? distBearProb / 100 : distBearProb).toFixed(3))
        : instDesk.regimeResult.regime === 'DISTRIBUTION_BEAR'
          ? Number((instDesk.regimeResult.probabilityPct / 100).toFixed(3))
          : 0.25;

    const liveLongMagnetUsd =
      institutionalDerivatives?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
    const liveSkew25dPct =
      institutionalDerivatives?.options_surface?.put_call_25d_skew_pct ??
      deribitOptions?.putCall25DeltaSkewPct ??
      null;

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
        kellyMultiplier: Number(instDesk.kellyMultiplier.toFixed(2)),
        hmmBearishProb,
        etfAbsorb7dRatio,
        longMagnetPrice: liveLongMagnetUsd,
        skew25dPct: liveSkew25dPct,
        vixIndex: fredMacro?.vixIndex ?? null,
        fedNetLiquidity4wRocPct: fredMacro?.fedNetLiquidity4wRocPct ?? null,
      },
      periodBaseBudget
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
    instDesk.kellyMultiplier,
    instDesk.regimeResult.regime,
    instDesk.regimeResult.probabilityPct,
    instDesk.regimeResult.probabilities,
    macro?.etfNetInflow7dUsd,
    fredMacro?.vixIndex,
    fredMacro?.fedNetLiquidity4wRocPct,
    deribitOptions?.putCall25DeltaSkewPct,
    institutionalDerivatives,
    periodBaseBudget,
  ]);

  return {
    userBaseBudget,
    dcaFrequency,
    livePrice,
    p2pRate: unified.p2pRate,
    quantData,
    unified,
    instDesk,
    periodBaseBudget,
    v3Allocation,
  };
}

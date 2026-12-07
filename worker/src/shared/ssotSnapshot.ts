export interface WorkerActiveChartContext {
  route: string;
  chartTitle: string;
  metricName: string;
  metricValue: string;
  timeframe: string;
  statusLabel?: string;
}

export interface SsotAiSnapshot {
  timestampUtc: string;
  liveSpotUsd: number;
  confluenceScore: number;
  mvrv: number;
  actionVerdict: string;
  hardGateActive: boolean;
  rawKellyMultiplier: number;
  effectiveMultiplier: number;
  weeklyBudgetUsd: number;
  banLeverage: boolean;
  tiers: {
    spotNow: { usd: number; pct: number; price: number };
    limitPullback: { usd: number; pct: number; price: number };
    limitDeepFloor: { usd: number; pct: number; price: number };
  };
  liquidityClusters: {
    downsideLongLiqUsd: number | null;
    upsideShortLiqUsd: number | null;
  };
  macro: {
    us10yPct: number | null;
    dvolPct: number | null;
    etf7dNetFlowM: number | null;
  };
  onchain: {
    realizedPriceUsd: number | null;
    trueMarketMeanUsd: number | null;
    sthCostBasisUsd: number | null;
    sma200wUsd: number | null;
  };
  activeInvalidations: string[];
  activeChartContext?: WorkerActiveChartContext | null;
}

/**
 * Normalizes any terminal/edge telemetry payload into canonical Worker `SsotAiSnapshot`.
 * Never fabricates stale spot prices (66800/69500/75925): returns null if spot <= 0.
 */
export function extractWorkerSsotFromTelemetry(
  telemetry: Record<string, unknown> | undefined
): SsotAiSnapshot | null {
  if (!telemetry) return null;

  const rawSsot = (telemetry.ssotSnapshot ?? null) as Record<string, any> | null;
  const market = (telemetry.market ?? {}) as Record<string, any>;
  const conf = (telemetry.confluenceAndDca ?? {}) as Record<string, any>;
  const cyc = (telemetry.cycleAndOnChain ?? {}) as Record<string, any>;
  const fred = (telemetry.macroFredAndMempool ?? {}) as Record<string, any>;
  const deriv = (telemetry.derivativesAndOrderbook ?? {}) as Record<string, any>;
  const inst = (telemetry.institutionalQuant ?? {}) as Record<string, any>;
  const kelly = (inst.volTargetedKelly ?? {}) as Record<string, any>;
  const liq13 = (inst.derivatives13Venue ?? {}) as Record<string, any>;

  const liveSpotUsd = Number(
    rawSsot?.liveSpotUsd ??
      market.priceUsd ??
      telemetry.spotPrice ??
      telemetry.priceUsd ??
      0
  );
  if (!Number.isFinite(liveSpotUsd) || liveSpotUsd <= 0) {
    return null;
  }

  const confluenceScore = Number(
    rawSsot?.heroScore ??
      conf.masterCycleScore6Pillar0to100 ??
      conf.tacticalConfluenceScore0to100 ??
      telemetry.confluenceScore ??
      50
  );
  const mvrv = Number(
    cyc.mvrvRatio ??
      (Number(cyc.realizedPriceUsd) > 0
        ? liveSpotUsd / Number(cyc.realizedPriceUsd)
        : 1)
  );
  const hardGateActive = Boolean(rawSsot?.hardGateActive);
  const effectiveMultiplier = Number(
    rawSsot?.effectiveMultiplier ??
      kelly.effectiveMultiplier ??
      conf.tacticalMultiplier ??
      1
  );
  const rawKellyMultiplier = Number(
    rawSsot?.rawKellyMultiplier ?? kelly.kellyMultiplier ?? effectiveMultiplier
  );
  const weeklyBudgetUsd = Number(
    rawSsot?.weeklyBudgetUsd ??
      kelly.recommendedTrancheUsd ??
      conf.weeklyTotalUsd ??
      Math.round(500 * effectiveMultiplier)
  );

  const rawTiers = (rawSsot?.tiers ?? null) as Record<string, any> | null;
  const spotTierUsd = Number(rawTiers?.spotNow?.usd ?? Math.round(weeklyBudgetUsd * 0.45));
  const pullTierUsd = Number(rawTiers?.limitPullback?.usd ?? Math.round(weeklyBudgetUsd * 0.34));
  const deepTierUsd = Number(
    rawTiers?.limitDeepFloor?.usd ?? Math.max(0, weeklyBudgetUsd - spotTierUsd - pullTierUsd)
  );

  const spotTierPx = Number(rawTiers?.spotNow?.targetUsd ?? rawTiers?.spotNow?.price ?? liveSpotUsd);
  const pullTierPx = Number(
    rawTiers?.limitPullback?.targetUsd ??
      rawTiers?.limitPullback?.price ??
      conf.limit1PriceUsd ??
      Math.round(liveSpotUsd * 0.96)
  );
  const deepTierPx = Number(
    rawTiers?.limitDeepFloor?.targetUsd ??
      rawTiers?.limitDeepFloor?.price ??
      conf.limit2PriceUsd ??
      Math.round(liveSpotUsd * 0.86)
  );

  const rawInv = (rawSsot?.invalidations ?? {}) as Record<string, any>;
  const us10yPct =
    rawInv.us10yYieldPct ??
    (fred.us10yYieldPct != null ? Number(fred.us10yYieldPct) : null);
  const dvolPct =
    rawInv.dvolPct ??
    (deriv.dvolImpliedVolPct != null ? Number(deriv.dvolImpliedVolPct) : null);
  const etf7dNetFlowM =
    rawInv.etfNetFlow7dUsdM ??
    (telemetry.etfNetFlow7dUsdM != null ? Number(telemetry.etfNetFlow7dUsdM) : null);

  const realizedPriceUsd =
    cyc.realizedPriceUsd != null ? Number(cyc.realizedPriceUsd) : null;
  const sma200wUsd =
    cyc.floor200wMaUsd != null ? Number(cyc.floor200wMaUsd) : null;

  const activeInvalidations: string[] = [];
  if (rawInv.belowRealizedFloor || (realizedPriceUsd != null && liveSpotUsd < realizedPriceUsd)) {
    activeInvalidations.push(
      `Giá Spot ($${Math.round(liveSpotUsd).toLocaleString('en-US')}) đang dưới Realized Price ($${Math.round(realizedPriceUsd || 0).toLocaleString('en-US')})`
    );
  }
  if (rawInv.below200wFloor || (sma200wUsd != null && liveSpotUsd < sma200wUsd)) {
    activeInvalidations.push(
      `Giá Spot đang dưới 200W MA Floor ($${Math.round(sma200wUsd || 0).toLocaleString('en-US')})`
    );
  }
  if (us10yPct != null && us10yPct >= 4.35) {
    activeInvalidations.push(`US10Y Yield ở mức cao (${us10yPct.toFixed(2)}%)`);
  }
  if (dvolPct != null && dvolPct >= 55) {
    activeInvalidations.push(`Deribit DVOL biến động mạnh (${dvolPct.toFixed(1)}%)`);
  }
  if (etf7dNetFlowM != null && etf7dNetFlowM < 0) {
    activeInvalidations.push(`Dòng tiền ETF 7D đang rút ròng (${etf7dNetFlowM.toFixed(1)}M USD)`);
  }

  const rawLiq = (rawSsot?.liquidity ?? {}) as Record<string, any>;
  const downsideLongLiqUsd =
    rawLiq.downsideLongLiqUsd ?? liq13.topLongMagnetUsd ?? null;
  const upsideShortLiqUsd =
    rawLiq.upsideShortLiqUsd ?? liq13.topShortMagnetUsd ?? null;

  const banLeverage =
    rawSsot?.banLeverage !== undefined
      ? Boolean(rawSsot.banLeverage)
      : hardGateActive || activeInvalidations.length > 0;

  return {
    timestampUtc: String(telemetry.asOfUtc ?? new Date().toISOString()),
    liveSpotUsd: Math.round(liveSpotUsd * 100) / 100,
    confluenceScore: Math.round(confluenceScore),
    mvrv: Number(mvrv.toFixed(2)),
    actionVerdict: String(rawSsot?.actionVerdict ?? (hardGateActive ? 'Tích lũy phòng thủ (Hard Gate)' : 'Tích lũy kỷ luật')),
    hardGateActive,
    rawKellyMultiplier: Number(rawKellyMultiplier.toFixed(2)),
    effectiveMultiplier: Number(effectiveMultiplier.toFixed(2)),
    weeklyBudgetUsd: Math.round(weeklyBudgetUsd),
    banLeverage,
    tiers: {
      spotNow: {
        usd: spotTierUsd,
        pct: Number(rawTiers?.spotNow?.pct ?? 45),
        price: Math.round(spotTierPx),
      },
      limitPullback: {
        usd: pullTierUsd,
        pct: Number(rawTiers?.limitPullback?.pct ?? 34),
        price: Math.round(pullTierPx),
      },
      limitDeepFloor: {
        usd: deepTierUsd,
        pct: Number(rawTiers?.limitDeepFloor?.pct ?? 21),
        price: Math.round(deepTierPx),
      },
    },
    liquidityClusters: {
      downsideLongLiqUsd: downsideLongLiqUsd != null ? Math.round(Number(downsideLongLiqUsd)) : null,
      upsideShortLiqUsd: upsideShortLiqUsd != null ? Math.round(Number(upsideShortLiqUsd)) : null,
    },
    macro: {
      us10yPct,
      dvolPct,
      etf7dNetFlowM,
    },
    onchain: {
      realizedPriceUsd: realizedPriceUsd != null ? Math.round(realizedPriceUsd) : null,
      trueMarketMeanUsd:
        kelly.trueMarketMeanUsd != null ? Math.round(Number(kelly.trueMarketMeanUsd)) : null,
      sthCostBasisUsd:
        cyc.sth155dEstimatedCostBasisUsd != null
          ? Math.round(Number(cyc.sth155dEstimatedCostBasisUsd))
          : null,
      sma200wUsd: sma200wUsd != null ? Math.round(sma200wUsd) : null,
    },
    activeInvalidations,
    activeChartContext: (telemetry.activeChartContext ?? null) as WorkerActiveChartContext | null,
  };
}

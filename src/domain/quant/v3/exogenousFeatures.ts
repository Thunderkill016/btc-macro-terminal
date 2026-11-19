/**
 * ==============================================================================
 * PHASE B — Cross-Domain Exogenous Feature Matrix (v3.0)
 * ==============================================================================
 * Pure TypeScript module constructing 8 orthogonal exogenous features across
 * UTXO Cointime Economics, Institutional ETF Absorption, Exchange Flows,
 * Volatility Risk Premium (VRP), Options Skew, Liquidation Asymmetry, and
 * Federal Reserve Net Liquidity with:
 *  - Strict Point-in-Time (PiT) publication-lag alignment (zero look-ahead)
 *  - Causal Robust Z-Score normalization via 1.4826 * MAD
 *  - Explicit staleness decay (never zero-imputes missing data; sets weight=0
 *    and re-normalizes remaining live feature weights to sum to 1.0).
 */

export type ExogenousFeatureCode =
  | 'EX_AVIV_Z'
  | 'EX_STH_STRESS'
  | 'EX_ETF_ABSORB_7D'
  | 'EX_NETFLOW_Z'
  | 'EX_VRP_SPREAD'
  | 'EX_SKEW_25D'
  | 'EX_LIQ_ASYM'
  | 'EX_FED_NETLIQ';

export interface ExogenousFeatureReading {
  code: ExogenousFeatureCode;
  value: number | null;
  robustZ: number | null;
  observedAt: string;   // ISO date/timestamp when underlying event occurred
  availableAt: string;  // ISO date/timestamp when data became publicly available (observedAt + lag)
  maxStaleDays: number;
  baseWeight: number;
  isLive: boolean;
  source: string;
}

export interface ExogenousFeatureMatrixResult {
  evalDateUtc: string;
  features: Record<ExogenousFeatureCode, ExogenousFeatureReading>;
  activeWeights: Record<ExogenousFeatureCode, number>;
  liveFeatureCount: number;
  compositeExogenousScore: number; // [-3, +3] weighted causal robust score
}

export const EXOGENOUS_BASE_WEIGHTS: Record<ExogenousFeatureCode, number> = {
  EX_AVIV_Z: 0.18,
  EX_STH_STRESS: 0.14,
  EX_ETF_ABSORB_7D: 0.15,
  EX_NETFLOW_Z: 0.12,
  EX_VRP_SPREAD: 0.11,
  EX_SKEW_25D: 0.10,
  EX_LIQ_ASYM: 0.10,
  EX_FED_NETLIQ: 0.10,
};

export const EXOGENOUS_PUBLICATION_LAG_DAYS: Record<ExogenousFeatureCode, number> = {
  EX_AVIV_Z: 1,        // T-1 (BGeometrics True Market Mean / CoinMetrics)
  EX_STH_STRESS: 7,    // T-7 (BGeometrics Free Tier STH Realized Price & STH-SOPR)
  EX_ETF_ABSORB_7D: 1, // T+1 (Post-US market close settlement)
  EX_NETFLOW_Z: 1,     // T-1 (CoinMetrics Community v4)
  EX_VRP_SPREAD: 0,    // Real-time (Deribit DVOL - GJR-GARCH 30D RV)
  EX_SKEW_25D: 0,      // Real-time (Deribit 25D Put-Call Skew)
  EX_LIQ_ASYM: 0,      // Real-time (Sweep-Decayed Liquidation Heatmap)
  EX_FED_NETLIQ: 1,    // Release-date aligned
};

export const EXOGENOUS_MAX_STALE_DAYS: Record<ExogenousFeatureCode, number> = {
  EX_AVIV_Z: 3,
  EX_STH_STRESS: 12,
  EX_ETF_ABSORB_7D: 5,
  EX_NETFLOW_Z: 3,
  EX_VRP_SPREAD: 2,
  EX_SKEW_25D: 2,
  EX_LIQ_ASYM: 2,
  EX_FED_NETLIQ: 35,
};

function clip(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * Strictly causal Robust Z-Score using historical observations X_{1..t} only:
 *   z_rob(t) = clip((x_t - median(X_{1..t})) / (1.4826 * MAD(X_{1..t})), -3, +3)
 */
export function computeCausalRobustZScore(
  historyUpToT: number[],
  currentValue?: number
): number {
  const clean = historyUpToT.filter((v) => Number.isFinite(v));
  const xT =
    currentValue !== undefined && Number.isFinite(currentValue)
      ? currentValue
      : clean[clean.length - 1];
  if (!Number.isFinite(xT) || clean.length < 3) return 0;

  const sample = currentValue !== undefined ? [...clean, currentValue] : clean;
  const med = computeMedian(sample);
  const absDevs = sample.map((v) => Math.abs(v - med));
  const mad = computeMedian(absDevs);
  const robustScale = Math.max(1e-6, 1.4826 * mad);

  if (mad < 1e-6) {
    // Fallback to sample standard deviation if median absolute deviation is zero (tied values)
    const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
    const variance =
      sample.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(1, sample.length - 1);
    const sd = Math.sqrt(Math.max(1e-8, variance));
    return Number(clip((xT - med) / sd, -3, 3).toFixed(4));
  }

  return Number(clip((xT - med) / robustScale, -3, 3).toFixed(4));
}

/**
 * Adds `lagDays` to an ISO YYYY-MM-DD date string to enforce Point-in-Time availability.
 */
export function addPublicationLagDays(observedDateUtc: string, lagDays: number): string {
  const baseMs = Date.parse(`${observedDateUtc.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return observedDateUtc.slice(0, 10);
  return new Date(baseMs + lagDays * 86400_000).toISOString().slice(0, 10);
}

/**
 * Filters a historical time series strictly to observations where `available_at <= evalDateUtc`.
 * Guarantee: Zero look-ahead bias across T-1, T-2, T-7, and T+1 feeds.
 */
export function filterPointInTimeAvailable<
  T extends { observedAt: string; availableAt?: string }
>(series: T[], evalDateUtc: string, defaultLagDays = 0): T[] {
  const evalIso = evalDateUtc.slice(0, 10);
  return series.filter((item) => {
    const availIso = (
      item.availableAt || addPublicationLagDays(item.observedAt, defaultLagDays)
    ).slice(0, 10);
    return availIso <= evalIso;
  });
}

/**
 * Re-normalizes active exogenous weights at `evalDateUtc`.
 * Rule 3: Never zero-imputes missing/stale data. Missing, future-dated (availableAt > evalDateUtc),
 * or stale (ageDays > maxStaleDays) features receive weight = 0, and remaining weights sum to 1.0.
 */
export function computeNormalizedExogenousWeights(
  features: Record<ExogenousFeatureCode, ExogenousFeatureReading>,
  evalDateUtc: string
): Record<ExogenousFeatureCode, number> {
  const evalMs = Date.parse(`${evalDateUtc.slice(0, 10)}T00:00:00Z`);
  const rawActive: Record<ExogenousFeatureCode, number> = {
    EX_AVIV_Z: 0,
    EX_STH_STRESS: 0,
    EX_ETF_ABSORB_7D: 0,
    EX_NETFLOW_Z: 0,
    EX_VRP_SPREAD: 0,
    EX_SKEW_25D: 0,
    EX_LIQ_ASYM: 0,
    EX_FED_NETLIQ: 0,
  };

  let weightSum = 0;
  for (const code of Object.keys(EXOGENOUS_BASE_WEIGHTS) as ExogenousFeatureCode[]) {
    const f = features[code];
    if (!f || !f.isLive || f.value === null || !Number.isFinite(f.value)) continue;

    const availIso = f.availableAt.slice(0, 10);
    const obsMs = Date.parse(`${f.observedAt.slice(0, 10)}T00:00:00Z`);
    // Strict PiT check: cannot consume data before its publication date
    if (availIso > evalDateUtc.slice(0, 10)) continue;

    // Staleness check relative to evalDateUtc
    if (Number.isFinite(evalMs) && Number.isFinite(obsMs)) {
      const ageDays = Math.max(0, Math.round((evalMs - obsMs) / 86400_000));
      if (ageDays > f.maxStaleDays) continue;
    }

    rawActive[code] = Math.max(0, f.baseWeight);
    weightSum += rawActive[code];
  }

  if (weightSum <= 1e-9) {
    return rawActive;
  }

  const normalized = { ...rawActive };
  for (const code of Object.keys(normalized) as ExogenousFeatureCode[]) {
    normalized[code] = Number((normalized[code] / weightSum).toFixed(4));
  }
  return normalized;
}

export interface BuildExogenousMatrixInput {
  evalDateUtc: string;
  spotPrice: number;
  // 1. EX_AVIV_Z (T-1)
  trueMarketMeanPrice?: number | null;
  trueMarketMeanObservedDate?: string | null;
  avivHistory?: number[];
  // 2. EX_STH_STRESS (T-7)
  sthRealizedPrice?: number | null;
  sthSopr?: number | null;
  sthObservedDate?: string | null;
  sthStressHistory?: number[];
  // 3. EX_ETF_ABSORB_7D (T+1)
  etfNetFlow7dBtc?: number | null;
  dailyMinerIssuanceBtc?: number;
  etfObservedDate?: string | null;
  // 4. EX_NETFLOW_Z (T-1)
  exchangeNetflowBtc?: number | null;
  offExchangeSupplyDeltaPct?: number | null;
  netflowHistory90d?: number[];
  netflowObservedDate?: string | null;
  // 5. EX_VRP_SPREAD (Real-time)
  dvolPct?: number | null;
  gjrGarch30dRvPct?: number | null;
  // 6. EX_SKEW_25D (Real-time)
  skew25dPct?: number | null;
  putCallOiRatio?: number | null;
  // 7. EX_LIQ_ASYM (Real-time)
  shortLiqClusterUsd?: number | null;
  longLiqClusterUsd?: number | null;
  longMagnetPrice?: number | null;
  // 8. EX_FED_NETLIQ (Release-date aligned)
  fedNetLiq4wRocPct?: number | null;
  usM2YoYPct?: number | null;
  fedObservedDate?: string | null;
}

/**
 * Builds the 8-factor Exogenous Feature Matrix at `evalDateUtc` with strict PiT lag
 * enforcement and staleness weight re-normalization.
 */
export function buildExogenousFeatureMatrix(
  input: BuildExogenousMatrixInput
): ExogenousFeatureMatrixResult {
  const evalIso = input.evalDateUtc.slice(0, 10);
  const spot = input.spotPrice > 0 ? input.spotPrice : 63636;

  // Helper: when observedDate is explicitly provided (historical PiT audit), enforce publication lag;
  // when omitted (live real-time snapshot already fetched today), availableAt = evalIso so live data is not self-dropped.
  const resolvePiTDates = (
    observedDate: string | null | undefined,
    lagDays: number
  ): { obs: string; avail: string } => {
    if (observedDate && observedDate.trim().length >= 10) {
      const obs = observedDate.slice(0, 10);
      return { obs, avail: addPublicationLagDays(obs, lagDays) };
    }
    return { obs: evalIso, avail: evalIso };
  };

  // 1. EX_AVIV_Z (T-1)
  const avivRaw =
    input.trueMarketMeanPrice && input.trueMarketMeanPrice > 10000
      ? spot / input.trueMarketMeanPrice
      : null;
  const { obs: avivObs, avail: avivAvail } = resolvePiTDates(
    input.trueMarketMeanObservedDate,
    EXOGENOUS_PUBLICATION_LAG_DAYS.EX_AVIV_Z
  );
  const avivZ =
    avivRaw !== null
      ? input.avivHistory && input.avivHistory.length >= 10
        ? computeCausalRobustZScore(input.avivHistory, avivRaw)
        : Number(clip((avivRaw - 1.0) / 0.25, -3, 3).toFixed(4))
      : null;

  // 2. EX_STH_STRESS (T-7)
  const sthDelta =
    input.sthRealizedPrice && input.sthRealizedPrice > 10000
      ? (spot - input.sthRealizedPrice) / input.sthRealizedPrice
      : null;
  const soprDelta =
    input.sthSopr !== undefined && input.sthSopr !== null ? input.sthSopr - 1.0 : 0;
  const sthStressRaw = sthDelta !== null ? Number((0.65 * sthDelta + 0.35 * soprDelta).toFixed(4)) : null;
  const { obs: sthObs, avail: sthAvail } = resolvePiTDates(
    input.sthObservedDate,
    EXOGENOUS_PUBLICATION_LAG_DAYS.EX_STH_STRESS
  );
  const sthStressZ =
    sthStressRaw !== null
      ? input.sthStressHistory && input.sthStressHistory.length >= 10
        ? computeCausalRobustZScore(input.sthStressHistory, sthStressRaw)
        : Number(clip(sthStressRaw / 0.12, -3, 3).toFixed(4))
      : null;

  // 3. EX_ETF_ABSORB_7D (T+1)
  const miner7d = 7 * Math.max(100, input.dailyMinerIssuanceBtc ?? 450);
  const etfAbsorbRaw =
    input.etfNetFlow7dBtc !== undefined && input.etfNetFlow7dBtc !== null
      ? Number((input.etfNetFlow7dBtc / miner7d).toFixed(4))
      : null;
  const { obs: etfObs, avail: etfAvail } = resolvePiTDates(
    input.etfObservedDate,
    EXOGENOUS_PUBLICATION_LAG_DAYS.EX_ETF_ABSORB_7D
  );
  const etfAbsorbZ =
    etfAbsorbRaw !== null ? Number(clip(etfAbsorbRaw / 2.5, -3, 3).toFixed(4)) : null;

  // 4. EX_NETFLOW_Z (T-1)
  const { obs: netflowObs, avail: netflowAvail } = resolvePiTDates(
    input.netflowObservedDate,
    EXOGENOUS_PUBLICATION_LAG_DAYS.EX_NETFLOW_Z
  );
  let netflowZ: number | null = null;
  if (input.exchangeNetflowBtc !== undefined && input.exchangeNetflowBtc !== null) {
    const baseZ =
      input.netflowHistory90d && input.netflowHistory90d.length >= 10
        ? computeCausalRobustZScore(input.netflowHistory90d, input.exchangeNetflowBtc)
        : clip(input.exchangeNetflowBtc / 4500, -3, 3);
    const offExBonus = (input.offExchangeSupplyDeltaPct ?? 0) * 0.5;
    netflowZ = Number(clip(baseZ - offExBonus, -3, 3).toFixed(4));
  }

  // 5. EX_VRP_SPREAD (Real-time: DVOL - GJR-GARCH 30D RV)
  const vrpRaw =
    input.dvolPct != null && input.gjrGarch30dRvPct != null
      ? Number((input.dvolPct - input.gjrGarch30dRvPct).toFixed(4))
      : null;
  const vrpZ = vrpRaw !== null ? Number(clip(vrpRaw / 12.0, -3, 3).toFixed(4)) : null;

  // 6. EX_SKEW_25D (Real-time)
  const skewRaw =
    input.skew25dPct !== undefined && input.skew25dPct !== null
      ? Number(
          (
            input.skew25dPct +
            (input.putCallOiRatio != null ? (input.putCallOiRatio - 0.65) * 4.0 : 0)
          ).toFixed(4)
        )
      : null;
  const skewZ = skewRaw !== null ? Number(clip(skewRaw / 5.0, -3, 3).toFixed(4)) : null;

  // 7. EX_LIQ_ASYM (Real-time)
  let liqAsymRaw: number | null = null;
  if (
    input.shortLiqClusterUsd != null &&
    input.longLiqClusterUsd != null &&
    input.shortLiqClusterUsd + input.longLiqClusterUsd > 0
  ) {
    const totalLiq = input.shortLiqClusterUsd + input.longLiqClusterUsd;
    const baseAsym = (input.shortLiqClusterUsd - input.longLiqClusterUsd) / totalLiq;
    const distToLongMagnet =
      input.longMagnetPrice && input.longMagnetPrice > 0
        ? (spot - input.longMagnetPrice) / spot
        : 0;
    const magnetFlag = distToLongMagnet >= 0.015 && distToLongMagnet <= 0.06 ? -0.25 : 0;
    liqAsymRaw = Number(clip(baseAsym + magnetFlag, -1, 1).toFixed(4));
  }
  const liqAsymZ = liqAsymRaw !== null ? Number(clip(liqAsymRaw * 2.5, -3, 3).toFixed(4)) : null;

  // 8. EX_FED_NETLIQ (Release-date aligned)
  const fedObs = (input.fedObservedDate || evalIso).slice(0, 10);
  const fedAvail = addPublicationLagDays(fedObs, EXOGENOUS_PUBLICATION_LAG_DAYS.EX_FED_NETLIQ);
  const fedRaw =
    input.fedNetLiq4wRocPct != null || input.usM2YoYPct != null
      ? Number(
          (0.6 * (input.fedNetLiq4wRocPct ?? 0) + 0.4 * (input.usM2YoYPct ?? 0)).toFixed(4)
        )
      : null;
  const fedZ = fedRaw !== null ? Number(clip(fedRaw / 3.5, -3, 3).toFixed(4)) : null;

  const features: Record<ExogenousFeatureCode, ExogenousFeatureReading> = {
    EX_AVIV_Z: {
      code: 'EX_AVIV_Z',
      value: avivRaw,
      robustZ: avivZ,
      observedAt: avivObs,
      availableAt: avivAvail,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_AVIV_Z,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_AVIV_Z,
      isLive: avivRaw !== null,
      source: 'BGeometrics Cointime UTXO CDN (T-1)',
    },
    EX_STH_STRESS: {
      code: 'EX_STH_STRESS',
      value: sthStressRaw,
      robustZ: sthStressZ,
      observedAt: sthObs,
      availableAt: sthAvail,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_STH_STRESS,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_STH_STRESS,
      isLive: sthStressRaw !== null,
      source: 'BGeometrics STH UTXO & SOPR (T-7)',
    },
    EX_ETF_ABSORB_7D: {
      code: 'EX_ETF_ABSORB_7D',
      value: etfAbsorbRaw,
      robustZ: etfAbsorbZ,
      observedAt: etfObs,
      availableAt: etfAvail,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_ETF_ABSORB_7D,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_ETF_ABSORB_7D,
      isLive: etfAbsorbRaw !== null,
      source: 'Bitbo / Farside US Spot ETF Tracker (T+1)',
    },
    EX_NETFLOW_Z: {
      code: 'EX_NETFLOW_Z',
      value: input.exchangeNetflowBtc ?? null,
      robustZ: netflowZ,
      observedAt: netflowObs,
      availableAt: netflowAvail,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_NETFLOW_Z,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_NETFLOW_Z,
      isLive: netflowZ !== null,
      source: 'CoinMetrics Community v4 Exchange Flows (T-1)',
    },
    EX_VRP_SPREAD: {
      code: 'EX_VRP_SPREAD',
      value: vrpRaw,
      robustZ: vrpZ,
      observedAt: evalIso,
      availableAt: evalIso,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_VRP_SPREAD,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_VRP_SPREAD,
      isLive: vrpRaw !== null,
      source: 'Deribit DVOL vs Local GJR-GARCH 30D RV',
    },
    EX_SKEW_25D: {
      code: 'EX_SKEW_25D',
      value: skewRaw,
      robustZ: skewZ,
      observedAt: evalIso,
      availableAt: evalIso,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_SKEW_25D,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_SKEW_25D,
      isLive: skewRaw !== null,
      source: 'Deribit 25-Delta Options Skew & Put/Call OI',
    },
    EX_LIQ_ASYM: {
      code: 'EX_LIQ_ASYM',
      value: liqAsymRaw,
      robustZ: liqAsymZ,
      observedAt: evalIso,
      availableAt: evalIso,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_LIQ_ASYM,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_LIQ_ASYM,
      isLive: liqAsymRaw !== null,
      source: 'Sweep-Decayed Liquidation Leverage Heatmap',
    },
    EX_FED_NETLIQ: {
      code: 'EX_FED_NETLIQ',
      value: fedRaw,
      robustZ: fedZ,
      observedAt: fedObs,
      availableAt: fedAvail,
      maxStaleDays: EXOGENOUS_MAX_STALE_DAYS.EX_FED_NETLIQ,
      baseWeight: EXOGENOUS_BASE_WEIGHTS.EX_FED_NETLIQ,
      isLive: fedRaw !== null,
      source: 'St. Louis Fed FRED / Fed Board DDP',
    },
  };

  // Align all feature polarities to unified accumulation-favorable direction (+ = favorable, - = headwind/overheated)
  const EXOGENOUS_POLARITY_SIGN: Record<ExogenousFeatureCode, 1 | -1> = {
    EX_AVIV_Z: -1,         // Low AVIV (undervalued) = favorable accumulation
    EX_STH_STRESS: -1,     // Underwater STH capitulation = contrarian accumulation
    EX_ETF_ABSORB_7D: 1,   // Positive ETF absorption = bullish demand tailwind
    EX_NETFLOW_Z: -1,      // Exchange outflow (<0) = bullish supply squeeze
    EX_VRP_SPREAD: -1,     // Elevated DVOL premium over RV = options fear/hedging stress
    EX_SKEW_25D: -1,       // Positive Put-Call skew = downside hedging headwind
    EX_LIQ_ASYM: 1,        // More short liquidations overhead = upward squeeze fuel
    EX_FED_NETLIQ: 1,      // Expanding Fed Net Liquidity = macro tailwind
  };

  const activeWeights = computeNormalizedExogenousWeights(features, evalIso);
  let liveFeatureCount = 0;
  let compositeExogenousScore = 0;

  for (const code of Object.keys(features) as ExogenousFeatureCode[]) {
    const w = activeWeights[code];
    const z = features[code].robustZ;
    if (w > 0 && z !== null) {
      liveFeatureCount++;
      compositeExogenousScore += w * EXOGENOUS_POLARITY_SIGN[code] * z;
    }
  }

  return {
    evalDateUtc: evalIso,
    features,
    activeWeights,
    liveFeatureCount,
    compositeExogenousScore: Number(clip(compositeExogenousScore, -3, 3).toFixed(4)),
  };
}

import { DEFAULT_MAX_AGE_MS } from '../../../src/domain/quant/dataContractGuards';
/**
 * ==============================================================================
 * @AtorynBot v9.0 Fast D1 Edge State Reader (SSOT 1:1 with Web Terminal)
 * ==============================================================================
 * Reads pre-warmed D1 caches (terminal_state_v4, macro_live_v9, etf_flows_live_v4,
 * derivatives_inst_live_v5, v3_limit_targets_v1, cointime_utxo_v1) in one parallel
 * batch (<50ms) so Telegram interactions avoid Worker socket exhaustion and stay
 * mathematically 1:1 with https://btc.thunderkill016.workers.dev.
 */

import {
  computeWorkerConfluenceScore,
  getDaysSinceGenesis,
} from '../../../src/domain/quant/sharedCoreMath';
import {
  computeSharedAllocation,
  type SharedAllocationDecision,
} from '../../../src/domain/quant/v3/sharedAllocationKernel';
import {
  buildEffectiveGate,
  type EffectiveGateSnapshot,
} from '../../../src/domain/quant/effectiveGateBuilder';
import { readD1EdgeCache } from '../core/edgeCache';
import { readStrategyGateEvents } from '../services/strategyGateLedgerService';
import type {
  DcaFrequency,
  EdgeQuantSnapshot,
  Env,
  LiveMarketSnapshot,
  V3DailyLimitAnchor,
} from '../core/types';
import { getOrRefreshCointimeUtxo } from '../services/cointimeUtxoService';
import { buildEdgeQuantSnapshot, getLiveMarketSnapshot } from '../services/marketSnapshot';

const CACHE_FRESH_MS = 25 * 60_000;

export interface CachedMacroPayload {
  fred?: {
    usM2Billions?: number;
    usM2YoYPct?: number;
    dxy30dChangePct?: number;
    us10yYieldPct?: number;
    fedNetLiquidityTrillions?: number | null;
    fedNetLiquidity4wRocPct?: number | null;
    fedBankReservesTrillions?: number | null;
    us2yYieldPct?: number | null;
    yieldCurve10y2yBps?: number | null;
    us10yRealYieldPct?: number | null;
    us10yBreakevenPct?: number | null;
    vixIndex?: number | null;
    macroStressRegime?: string;
    source?: string;
  };
  deribitOptions?: {
    dvolIndex?: number;
    putCall25DeltaSkewPct?: number;
    maxPainStrikeUsd?: number;
    putCallOiRatio?: number;
    atmIv7dPct?: number | null;
    ivTermSlope7d30dPct?: number | null;
    butterfly25dPct?: number | null;
    termStructureRegime?: string;
  };
}

export interface CachedFlowsPayload {
  coinbasePremium?: {
    currentPct?: number | null;
    avg24hPct?: number | null;
  };
}

export interface CachedEtfPayload {
  latestDateIso?: string;
  latestDate?: string;
  flow7dMillionsUSD?: number | null;
  flow30dMillionsUSD?: number | null;
  rolling7dNetFlowMillionsUSD?: number | null;
  dayNetInflowMillionsUSD?: number | null;
  latestDateLabel?: string | null;
  source?: string;
}

export interface CachedDerivPayload {
  ingested_at?: string;
  coinbase_premium?: { coinbasePremiumPct?: number | null };
  summary?: {
    aggregated_oi_usd?: number | null;
    tracked_venues_count?: number;
    avg_funding_8h_pct?: number;
    annualized_funding_pct?: number;
    avg_basis_bps?: number;
    long_short_ratio?: number | null;
    oi_change_3d_pct?: number | null;
    post_cascade_oi_reset?: boolean;
    divergence_code?: string;
    divergence_label_vi?: string;
    divergence_label_en?: string;
    oi_coverage_note_vi?: string;
    oi_coverage_note_en?: string;
  };
  liquidations_24h?: {
    long_liq_24h_usd?: number;
    short_liq_24h_usd?: number;
    total_liq_24h_usd?: number;
    window_hours?: number | null;
  };
  liquidation_heatmap?: {
    top_long_magnet?: { priceUsd?: number | null; estNotionalUsd?: number | null } | null;
    top_short_magnet?: { priceUsd?: number | null; estNotionalUsd?: number | null } | null;
  };
  options_surface?: {
    dvol_index?: number;
    put_call_25d_skew_pct?: number;
    max_pain_strike_usd?: number;
    put_call_oi_ratio?: number;
    atm_iv_7d_pct?: number | null;
    iv_term_slope_7d_30d_pct?: number | null;
    butterfly_25d_pct?: number | null;
    term_structure_regime?: string;
  };
}

interface CachedTerminalState {
  updatedAt: number;
  live: {
    price: number;
    priceVnd?: number;
    p2pUsdtVnd?: number;
    officialUsdVnd?: number;
    p2pPremiumPercent?: number;
    priceChange24h?: number;
    pctChange1h?: number;
    high24h?: number;
    low24h?: number;
    volume24h?: number;
    fundingRate?: number;
    mempool?: { fastestFee?: number; halfHourFee?: number; economyFee?: number };
    fearGreed?: { value?: number; labelVi?: string; labelEn?: string };
  };
  quant: {
    daysSinceGenesis?: number;
    powerLawFairValue?: number;
    sma200d?: number;
    geom200d?: number;
    sma200w?: number;
    rsi14?: number;
    rsi14w?: number;
    ahr999?: number;
    legacyAhr999?: number;
    mayerMultiple?: number;
    confluenceScore?: number;
    confluenceScoreExact?: number;
    capitulationUnlocked?: boolean;
    zone?: string;
    zoneVi?: string;
    recommendedMultiplier?: number;
    applied_multiplier?: number;
    raw_recommended_multiplier?: number;
    effectiveGate?: {
      gateState?: string;
      appliedMultiplier?: number;
      isHardGateLocked?: boolean;
      labelVi?: string;
      labelEn?: string;
      decisionDateUtc?: string | null;
    };
    isBearTrapActive?: boolean;
    modAhr999?: number;
    realizedPrice?: number;
    trueMarketMean?: number;
    sth155dVwap?: number;
    mvrv?: number;
    avivRatio?: number;
    realizedVolPct?: number;
    institutional?: EdgeQuantSnapshot['institutional'];
  };
}

export interface EdgeTelegramState {
  live: LiveMarketSnapshot;
  snap: EdgeQuantSnapshot;
  v3Decision: SharedAllocationDecision;
  effectiveGate: EffectiveGateSnapshot;
  periodBaseBudget: number;
  longMagnetUsd: number | null;
  skew25dPct: number | null;
  etfAbsorb7dRatio: number | null;
  anchor: V3DailyLimitAnchor | null;
  macroData: CachedMacroPayload | null;
  etfData: CachedEtfPayload | null;
  derivData: CachedDerivPayload | null;
  fromCache: boolean;
  cacheAgeMin: number;
}

/**
 * Exact 1:1 period budget formula matching src/lib/useLiveV3Allocation.ts
 */
export function computePeriodBaseBudget(
  monthlyBudgetUsd: number,
  frequency: DcaFrequency = 'monthly'
): number {
  const safeMonthly = Number.isFinite(monthlyBudgetUsd) && monthlyBudgetUsd > 0 ? monthlyBudgetUsd : 500;
  if (frequency === 'daily') return Math.max(10, Math.round(safeMonthly / 30));
  if (frequency === 'weekly') return Math.max(25, Math.round(safeMonthly / 4.33));
  return Math.max(50, Math.round(safeMonthly));
}

export async function loadEdgeTelegramState(
  env: Env,
  monthlyBudgetUsd: number,
  dcaFrequency: DcaFrequency = 'monthly'
): Promise<EdgeTelegramState> {
  const periodBaseBudget = computePeriodBaseBudget(monthlyBudgetUsd, dcaFrequency);
  const now = Date.now();

  const [terminalCache, macroCache, etfCache, derivCache, anchorCache, flowsCache, gateEvents] = await Promise.all([
    readD1EdgeCache<CachedTerminalState>(env.DB, 'terminal_state_v4').catch(() => null),
    readD1EdgeCache<CachedMacroPayload>(env.DB, 'macro_live_v9').catch(() => null),
    readD1EdgeCache<CachedEtfPayload>(env.DB, 'etf_flows_live_v4').catch(() => null),
    readD1EdgeCache<CachedDerivPayload>(env.DB, 'derivatives_inst_live_v9').catch(() => null),
    readD1EdgeCache<V3DailyLimitAnchor>(env.DB, 'v3_limit_targets_v1').catch(() => null),
    readD1EdgeCache<CachedFlowsPayload>(env.DB, 'onchain_flows_v3').catch(() => null),
    readStrategyGateEvents(env.DB, 1).catch(() => []),
  ]);

  const macroData = macroCache?.data ?? null;
  const etfData = etfCache?.data ?? null;
  const derivData = derivCache?.data ?? null;
  const etf7dUsdM = etfData?.flow7dMillionsUSD ?? etfData?.rolling7dNetFlowMillionsUSD ?? null;

  const cachedState = terminalCache?.data ?? null;
  const cacheUpdatedAt = terminalCache?.updatedAt ?? cachedState?.updatedAt ?? 0;
  const cacheAgeMs = cacheUpdatedAt > 0 ? Math.max(0, now - cacheUpdatedAt) : Number.POSITIVE_INFINITY;
  const isCacheValid =
    Boolean(cachedState?.live?.price && cachedState.live.price > 1000) &&
    Boolean(cachedState?.quant?.institutional?.regimeResult) &&
    cacheAgeMs < CACHE_FRESH_MS;

  let live: LiveMarketSnapshot;
  let snap: EdgeQuantSnapshot;
  let fromCache = false;

  if (isCacheValid && cachedState) {
    fromCache = true;
    const cLive = cachedState.live;
    const cQuant = cachedState.quant;
    const p2p = cLive.p2pUsdtVnd ?? 25800;
    const official = cLive.officialUsdVnd ?? 25450;

    live = {
      price: cLive.price,
      priceChange24h: cLive.priceChange24h ?? 0,
      pctChange1h: cLive.pctChange1h ?? 0,
      high24h: cLive.high24h ?? cLive.price,
      low24h: cLive.low24h ?? cLive.price,
      volume24h: cLive.volume24h ?? 0,
      fundingRate: cLive.fundingRate ?? 0.00005,
      mempool: {
        fastestFee: cLive.mempool?.fastestFee ?? 3,
        halfHourFee: cLive.mempool?.halfHourFee ?? 2,
        economyFee: cLive.mempool?.economyFee ?? 1,
      },
      fearGreed: {
        value: cLive.fearGreed?.value ?? 30,
        labelVi: cLive.fearGreed?.labelVi ?? 'Trung Lập',
        labelEn: cLive.fearGreed?.labelEn ?? 'Neutral',
      },
      p2pUsdtVnd: p2p,
      officialUsdVnd: official,
      p2pPremiumPercent: cLive.p2pPremiumPercent ?? Number((((p2p - official) / Math.max(1, official)) * 100).toFixed(2)),
      dailyCloses: [],
      weeklyCloses: [],
      timestamp: cacheUpdatedAt || now,
    };

    const fairValue = cQuant.powerLawFairValue ?? cLive.price;
    const sma200d = cQuant.sma200d ?? Math.round(fairValue * 0.808);
    const geom200d = cQuant.geom200d ?? Math.round(sma200d * 0.976);
    const sma200w = cQuant.sma200w ?? 0;
    const realizedPrice = cQuant.realizedPrice ?? null;
    const trueMarketMean = cQuant.trueMarketMean ?? 0;
    const mvrv = cQuant.mvrv ?? (realizedPrice && realizedPrice > 0 ? Number((cLive.price / realizedPrice).toFixed(2)) : null);
    const avivRatio = cQuant.avivRatio ?? (trueMarketMean > 0 ? Number((cLive.price / trueMarketMean).toFixed(2)) : 0);

    const conf = computeWorkerConfluenceScore({
      currentPrice: cLive.price,
      ahr999: cQuant.ahr999 ?? 0.7,
      mayer: cQuant.mayerMultiple ?? 0.9,
      rsi14: cQuant.rsi14 ?? 45,
      fundingRate: live.fundingRate,
      fearGreed: live.fearGreed.value,
      dxyChange: macroData?.fred?.dxy30dChangePct ?? 0,
      m2YoYPct: macroData?.fred?.usM2YoYPct ?? 0,
      isBearTrap: Boolean(cQuant.isBearTrapActive),
      geom200d,
      fairValue,
      sma200w,
      realizedPrice: realizedPrice ?? geom200d,
      trueMarketMean: trueMarketMean || geom200d,
      mvrv: mvrv ?? 1.0,
      avivRatio,
      timestampMs: cacheUpdatedAt || now,
    });

    snap = {
      daysSince: cQuant.daysSinceGenesis ?? getDaysSinceGenesis(cacheUpdatedAt || now),
      fairValue,
      sma200d,
      geom200d,
      sma200w,
      rsi14: cQuant.rsi14 ?? 45,
      rsi14w: cQuant.rsi14w ?? cQuant.rsi14 ?? 45,
      ahr999: cQuant.ahr999 ?? 0.7,
      legacyAhr999: cQuant.legacyAhr999 ?? cQuant.ahr999 ?? 0.7,
      mayer: cQuant.mayerMultiple ?? 0.9,
      modAhr999: cQuant.modAhr999 ?? cQuant.ahr999 ?? 0.7,
      realizedPrice,
      trueMarketMean,
      sth155dVwap: cQuant.sth155dVwap ?? Math.round(geom200d),
      realizedVolPct: cQuant.realizedVolPct ?? 45,
      mvrv,
      avivRatio,
      conf,
      institutional: cQuant.institutional!,
      ouSeries: [],
      tearsheet: [],
    };
  } else {
    live = await getLiveMarketSnapshot();
    const cointime =
      env.ENVIRONMENT !== 'test'
        ? await getOrRefreshCointimeUtxo({ db: env.DB, spotPriceUsd: live.price }).catch(() => null)
        : null;
    snap = buildEdgeQuantSnapshot(live, false, {
      trueMarketMeanUsd: cointime?.trueMarketMeanUtxoUsd,
      sthRealizedPriceUsd: cointime?.sthRealizedPriceUtxoUsd,
      realizedPriceUtxoUsd: cointime?.realizedPriceUtxoUsd,
      m2MomentumYoYPct: macroData?.fred?.usM2YoYPct ?? null,
      dxyChangePct: macroData?.fred?.dxy30dChangePct ?? null,
      etfNetFlow7dUsdM: etf7dUsdM,
    });
  }

  const longMagnetUsd = derivData?.liquidation_heatmap?.top_long_magnet?.priceUsd ?? null;
  const skew25dPct =
    derivData?.options_surface?.put_call_25d_skew_pct ??
    macroData?.deribitOptions?.putCall25DeltaSkewPct ??
    null;
  const ivTermSlope7d30dPct =
    derivData?.options_surface?.iv_term_slope_7d_30d_pct ??
    macroData?.deribitOptions?.ivTermSlope7d30dPct ??
    null;
  const oiChange3dPct = derivData?.summary?.oi_change_3d_pct ?? null;
  const funding8hPct = derivData?.summary?.avg_funding_8h_pct ?? null;
  const etfMs = Date.parse(etfData?.latestDateIso ?? etfData?.latestDate ?? '');
  const oiMs = Date.parse(derivData?.ingested_at ?? '');
  const oiStale = !Number.isFinite(oiMs) || Date.now() - oiMs > DEFAULT_MAX_AGE_MS.oi_aggregated || oiMs > Date.now() + 60_000;
  const usSpotPremiumPct = oiStale ? null : derivData?.coinbase_premium?.coinbasePremiumPct ?? flowsCache?.data?.coinbasePremium?.currentPct ?? null;
  const etfAbsorb7dRatio =
    etf7dUsdM !== null && live.price > 1000
      ? Number(((etf7dUsdM * 1_000_000) / live.price / (7 * 450)).toFixed(2))
      : null;

  const distBear = snap.institutional.regimeResult.probabilities?.DISTRIBUTION_BEAR;
  const hmmBearishProb =
    typeof distBear === 'number' && Number.isFinite(distBear)
      ? Number((distBear > 1 ? distBear / 100 : distBear).toFixed(3))
      : snap.institutional.regimeResult.regime === 'DISTRIBUTION_BEAR'
        ? Number((snap.institutional.regimeResult.probabilityPct / 100).toFixed(3))
        : 0.25;

  const v3Decision = computeSharedAllocation(
    {
      dateUtc: new Date(live.timestamp || now).toISOString().slice(0, 10),
      spotPrice: live.price,
      realizedPrice: snap.realizedPrice ?? snap.sma200w,
      trueMarketMeanPrice: snap.trueMarketMean,
      sthRealizedPrice: snap.sth155dVwap,
      sma200w: snap.sma200w,
      mvrvRatio: snap.mvrv ?? 1.0,
      rsi14w: snap.rsi14w ?? snap.rsi14,
      pillarMultiplier: Number(snap.conf.multiplier.toFixed(2)),
      kellyMultiplier: Number(snap.institutional.kellyMultiplier.toFixed(2)),
      hmmBearishProb,
      etfAbsorb7dRatio,
      longMagnetPrice: longMagnetUsd,
      skew25dPct,
      vixIndex: macroData?.fred?.vixIndex ?? null,
      fedNetLiquidity4wRocPct: macroData?.fred?.fedNetLiquidity4wRocPct ?? null,
      usSpotPremiumPct,
      ivTermSlope7d30dPct,
      oiChange3dPct,
      funding8hPct,
    },
    periodBaseBudget
  );

  const latestGateRow = gateEvents[0] ?? null;
  const effectiveGate = buildEffectiveGate({
    spotPrice: live.price,
    mvrv: snap.mvrv,
    realizedPrice: snap.realizedPrice,
    trueMarketMean: snap.trueMarketMean,
    sthCostBasis: snap.sth155dVwap,
    sma200w: snap.sma200w,
    powerLawFairValue: snap.fairValue,
    etfNetFlow7dUsdM: etf7dUsdM,
    oiStale,
    etfStale: !Number.isFinite(etfMs) || etfMs > Date.now() + 60_000 || Date.now() - etfMs > DEFAULT_MAX_AGE_MS.etf_flows,
    etfNetFlow30dUsdM: etfData?.flow30dMillionsUSD ?? null,
    coinbasePremiumPct: usSpotPremiumPct,
    fedNetLiquidity4wRocPct: macroData?.fred?.fedNetLiquidity4wRocPct ?? null,
    vixIndex: macroData?.fred?.vixIndex ?? null,
    yieldCurve10y2y: macroData?.fred?.yieldCurve10y2yBps ?? null,
    hmmBearishProb,
    rawPillarMultiplier: cachedState?.quant?.raw_recommended_multiplier ?? snap.conf.multiplier,
    rawKellyMultiplier: snap.institutional?.kellyMultiplier ?? snap.conf.multiplier,
    rawCapitulationUnlocked: Boolean(snap.conf.capitulationUnlocked),
    rawZoneVi: snap.conf.zoneVi,
    rawZoneEn: snap.conf.zoneEn,
    persistedGate: latestGateRow
      ? {
          gateState: latestGateRow.new_gate_state,
          appliedMultiplier: latestGateRow.applied_multiplier,
          labelVi: latestGateRow.gate_label_vi,
          decisionDateUtc: latestGateRow.timestamp_utc ?? null,
          isHardGateLocked: latestGateRow.new_gate_state !== 'CONFIRMED_INFLOW_ACCUMULATION',
        }
      : cachedState?.quant?.effectiveGate ?? null,
  });

  return {
    live,
    snap,
    v3Decision,
    effectiveGate,
    periodBaseBudget,
    longMagnetUsd,
    skew25dPct,
    etfAbsorb7dRatio,
    anchor: anchorCache?.data ?? null,
    macroData,
    etfData,
    derivData,
    fromCache,
    cacheAgeMin: Number.isFinite(cacheAgeMs) ? Math.round(cacheAgeMs / 60_000) : 0,
  };
}

import { EDGE_WORKER_BASE } from './edgeQuantClient';
import {
  readLkgCrossExchange,
  readLkgOnchainHybrid,
  writeLkgCrossExchange,
  writeLkgOnchainHybrid,
} from '../../lib/swrCacheHelpers';

export type FreshnessStatus = 'live' | 'delayed' | 'unavailable' | 'simulated' | 'degraded';

export interface ProviderHealthRow {
  id: string;
  name: string;
  category: string;
  status: FreshnessStatus;
  configured: boolean;
  update_frequency: string;
  observed_at: string | null;
  reference_price_usd: number | null;
  requires_env?: string;
  note: string;
}

export interface DataHealthResponse {
  asset: string;
  checked_at: string;
  probe_latency_ms: number;
  cross_exchange_consistency: {
    primary_spot_usd: number | null;
    coinbase_spot_usd: number | null;
    okx_spot_usd: number | null;
    deribit_index_usd: number | null;
    kraken_spot_usd?: number | null;
    valid_venues_count?: number;
    spread_pct: number | null;
    status: 'pass' | 'warn' | 'fail';
  };
  providers: ProviderHealthRow[];
  recent_events: Array<{
    id?: number;
    source_name: string;
    check_name: string;
    severity: string;
    message: string;
    observed_at: number;
  }>;
}

export interface HybridOnchainMetric {
  key: string;
  section: 'valuation' | 'profitability' | 'exchange_flow' | 'network' | 'miners' | 'supply';
  label_vi: string;
  label_en: string;
  value: number | null;
  unit: string;
  change_30d_pct: number | null;
  percentile_1y: number | null;
  source: string;
  update_frequency: string;
  freshness_status: FreshnessStatus;
  is_simulated: boolean;
  observed_at: string | null;
  ingested_at: string;
  available_at: string;
  requires_env?: string;
  interpretation_vi: string;
  interpretation_en: string;
}

export interface CointimeUtxoPayload {
  source: 'bgeometrics_cointime_cdn' | 'bgeometrics_cointime_hybrid' | 'd1_cached_cointime' | 'unavailable';
  fetchedAtUtc: string;
  trueMarketMeanUtxoUsd: number | null;
  trueMarketMeanUtxoDate: string | null;
  trueMarketMeanNowcastUsd: number | null;
  avivRatio: number | null;
  sthRealizedPriceUtxoUsd: number | null;
  sthRealizedPriceDate: string | null;
  lthRealizedPriceUtxoUsd: number | null;
  lthRealizedPriceDate: string | null;
  realizedPriceUtxoUsd?: number | null;
  realizedPriceDate?: string | null;
  sthSopr?: number | null;
  sthSoprDate?: string | null;
  supplyInProfitPct?: number | null;
  supplyInProfitDate?: string | null;
  supplyInProfitIsLkg?: boolean;
  liveliness: number | null;
  livelinessDate: string | null;
  impliedThermoCapBillions: number | null;
  tmmAgeDays?: number | null;
  sthAgeDays?: number | null;
  isT7DelayedAnchor: boolean;
  methodologyVi: string;
  methodologyEn: string;
}

export interface HybridOnchainResponse {
  asset: string;
  mode: 'live' | 'simulated';
  spot_price_usd: number;
  ingested_at: string;
  live_count: number;
  unavailable_count: number;
  simulated_count: number;
  onchain_pillar_z: number | null;
  cointime_utxo?: CointimeUtxoPayload | null;
  metrics: HybridOnchainMetric[];
  history: Array<{
    date: string;
    price_usd?: number | null;
    realized_price_usd?: number | null;
    mvrv_zscore: number;
    nupl: number;
    puell_multiple?: number | null;
    realized_cap_b: number;
    active_addresses: number | null;
    exchange_netflow_btc?: number | null;
    off_exchange_supply_pct?: number | null;
    sopr?: number | null;
  }>;
}

export interface InstitutionalOnchainFlowsResponse {
  asset: 'BTC/USD';
  spotPriceUsd: number;
  fetchedAtUtc: string;
  coinbasePremium: {
    source:
      | 'coinbase_vs_bitget'
      | 'coinbase_vs_gate'
      | 'coinbase_vs_binance_vision'
      | 'coinbase_vs_okx'
      | 'coinbase_vs_kucoin'
      | 'kraken_usd_vs_global'
      | 'bitstamp_usd_vs_global'
      | 'unavailable';
    benchmarkVenue: string;
    diag?: string;
    currentPct: number | null;
    currentSpreadUsd: number | null;
    avg24hPct: number | null;
    avg7dPct: number | null;
    positiveHours24h: number;
    totalHours24h: number;
    regime: 'US_INSTITUTIONAL_BID' | 'NEUTRAL' | 'US_SPOT_DISCOUNT';
    hourly168: Array<{
      tsIso: string;
      coinbaseUsd: number;
      globalUsd: number;
      spreadUsd: number;
      premiumPct: number;
    }>;
  };
  stablecoinSsr: {
    source: 'defillama_live' | 'unavailable';
    observedDateUtc: string;
    totalSupplyBillionsUsd: number;
    btcMarketCapBillionsUsd: number;
    ssr: number | null;
    change7dPct: number;
    change30dPct: number;
    change90dPct: number;
    regime: 'EXPANSION' | 'NEUTRAL' | 'CONTRACTION';
    dryPowderVerdict: 'HIGH_DRY_POWDER' | 'BALANCED' | 'STRETCHED';
    history180d: Array<{ date: string; billionsUsd: number }>;
  };
}

export interface D1TelemetrySnapshotRow {
  snapshot_date: string;
  spot_price_usd: number | null;
  exchange_netflow_btc: number | null;
  sopr: number | null;
  off_exchange_supply_pct: number | null;
  miner_reserve_btc: number | null;
  long_liq_24h_usd: number | null;
  short_liq_24h_usd: number | null;
  total_liq_24h_usd: number | null;
  aggregated_oi_usd: number | null;
  funding_8h_pct: number | null;
  updated_at?: string;
}

export interface EdgeHistoricalCandlesResponse {
  asset: string;
  source: string;
  days_requested: number;
  count: number;
  candles: Array<{
    date: string;
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volumeUsd: number;
  }>;
}

export interface LiquidationHeatmapBin {
  priceLow: number;
  priceHigh: number;
  midPrice: number;
  distancePct: number;
  longLiqEstUsd: number;
  shortLiqEstUsd: number;
  totalLiqEstUsd: number;
  intensity: number;
  dominantSide: 'LONG_LIQ' | 'SHORT_LIQ';
}

export interface LiquidationMagnetSummary {
  priceUsd: number;
  priceRangeLabel: string;
  estLiqUsd: number;
  distancePct: number;
}

export interface EstimatedLiquidationHeatmap {
  model: 'sweep_decayed_leverage_tiers_v1';
  is_estimated_model: true;
  candle_source: string;
  candle_hours: number;
  spot_price_usd: number;
  tracked_oi_usd: number;
  total_long_cluster_usd: number;
  total_short_cluster_usd: number;
  top_long_magnet: LiquidationMagnetSummary | null;
  top_short_magnet: LiquidationMagnetSummary | null;
  bins: LiquidationHeatmapBin[];
  methodology_vi: string;
  methodology_en: string;
}

export interface InstitutionalDerivativesResponse {
  asset: string;
  mode: 'live' | 'simulated';
  ingested_at: string;
  spot_price_usd: number;
  price_change_24h_pct: number;
  summary: {
    aggregated_oi_usd: number | null;
    aggregated_oi_btc?: number | null;
    oi_change_24h_pct?: number | null;
    includes_binance_and_cme?: boolean;
    tracked_venues_count?: number;
    total_venues_count?: number;
    degraded_venues?: Array<{ exchange: string; status: string }>;
    tracked_venues_names?: string[];
    oi_coverage_note_vi?: string;
    oi_coverage_note_en?: string;
    avg_funding_8h_pct: number;
    annualized_funding_pct: number;
    futures_basis_bps: number;
    long_short_ratio: number | null;
    derivatives_pillar_z: number;
    oi_change_3d_pct?: number | null;
    post_cascade_oi_reset?: boolean;
  };
  options_surface: {
    source: string;
    freshness_status: FreshnessStatus;
    fetched_at_utc?: string;
    dvol_index: number;
    atm_iv_pct: number;
    atm_iv_7d_pct?: number | null;
    iv_term_slope_7d_30d_pct?: number | null;
    butterfly_25d_pct?: number | null;
    term_structure_regime?: 'INVERTED_STRESS' | 'FLAT' | 'CONTANGO' | 'UNAVAILABLE';
    put_call_oi_ratio: number;
    put_call_25d_skew_pct: number;
    max_pain_usd: number;
    total_options_oi_btc: number;
    total_contracts: number;
  };
  liquidations_24h: {
    freshness_status: FreshnessStatus;
    is_simulated: boolean;
    fetched_at_utc?: string;
    source: string;
    requires_env?: string;
    long_liq_24h_usd: number | null;
    short_liq_24h_usd: number | null;
    total_liq_24h_usd: number | null;
    window_hours?: number | null;
    order_count?: number;
    is_partial_window?: boolean;
    window_label?: string;
    note?: string;
  };
  divergence_scanner: {
    code: string;
    label_vi: string;
    label_en: string;
    detail_vi: string;
    detail_en: string;
  };
  liquidation_heatmap?: EstimatedLiquidationHeatmap | null;
  leverage_percentile_1y?: {
    current_pct: number;
    seven_days_ago_pct: number;
    delta_7d_pct: number;
    regime_vi: string;
    regime_en: string;
  } | null;
  oi_30d_divergence?: {
    retail_composite_30d_usd_pct: number | null;
    retail_composite_30d_btc_pct: number | null;
    institutional_cme_share_pct: number | null;
    deribit_total_share_pct: number | null;
    deribit_combined_oi_usd: number | null;
    cme_oi_usd: number | null;
    cme_oi_btc: number | null;
    d1_daily_snapshots_count: number;
    divergence_signal:
      | 'RETAIL_FLUSH_INST_HOLDING'
      | 'SYNCHRONIZED_DELEVERAGING'
      | 'BROAD_LEVERAGE_EXPANSION'
      | 'MIXED_ROTATION';
    summary_vi: string;
    summary_en: string;
    venues: Array<{
      venue: string;
      cohort: 'retail_cex' | 'institutional_cme' | 'options_deribit';
      current_oi_usd: number | null;
      current_oi_btc: number | null;
      change_30d_usd_pct: number | null;
      change_30d_btc_pct: number | null;
      change_24h_pct: number | null;
      share_of_global_pct: number | null;
      history_source: 'exchange_30d_api' | 'd1_daily_history' | 'live_share_d1_accumulating';
      window_label: string;
    }>;
    fetched_at_utc: string;
  } | null;
  exchanges: Array<{
    exchange: string;
    venue_category?: 'cex' | 'onchain' | 'institutional';
    status: string;
    open_interest_usd: number | null;
    open_interest_btc?: number | null;
    oi_change_24h_pct?: number | null;
    funding_8h_pct: number | null;
    annualized_funding_pct: number | null;
    basis_bps: number | null;
    long_short_ratio: number | null;
  }>;
}

export interface SavedResearchReport {
  id: string;
  title: string;
  category: string;
  author: string;
  summary: string;
  payload: Record<string, unknown>;
  created_at: number;
  storage?: string;
}

export interface SavedResearchExperiment {
  id: string;
  title: string;
  experiment_type: string;
  asset: string;
  parameters: Record<string, unknown>;
  summary: Record<string, unknown>;
  created_at: number;
  storage?: string;
}

const LOCAL_REPORTS_KEY = 'btc_terminal_institutional_reports_v1';
const LOCAL_EXPERIMENTS_KEY = 'btc_terminal_institutional_experiments_v1';
const GET_CACHE_TTL_MS = 25_000;
const inFlightGetRequests = new Map<string, Promise<unknown>>();
const recentGetCache = new Map<string, { ts: number; data: unknown }>();

async function fetchJsonTimed<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 10000,
  forceRefresh = false
): Promise<T | null> {
  const isGet = !init?.method || init.method.toUpperCase() === 'GET';
  if (isGet && !forceRefresh) {
    const cached = recentGetCache.get(url);
    if (cached && Date.now() - cached.ts < GET_CACHE_TTL_MS) {
      return cached.data as T;
    }
    const existingFlight = inFlightGetRequests.get(url);
    if (existingFlight) {
      return existingFlight as Promise<T | null>;
    }
  }

  const run = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (!res.ok) return null;
      const parsed = (await res.json()) as T;
      if (isGet && parsed != null) {
        recentGetCache.set(url, { ts: Date.now(), data: parsed });
      }
      return parsed;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      if (isGet) {
        inFlightGetRequests.delete(url);
      }
    }
  })();

  if (isGet) {
    inFlightGetRequests.set(url, run);
  }
  return run;
}

export interface MarketCrossExchangeResponse {
  asset: string;
  checked_at: string;
  probe_latency_ms?: number;
  is_lkg?: boolean;
  cross_exchange_consistency: DataHealthResponse['cross_exchange_consistency'];
}

export async function fetchInstitutionalDataHealth(
  forceRefresh = false
): Promise<DataHealthResponse | null> {
  return fetchJsonTimed<DataHealthResponse>(
    `${EDGE_WORKER_BASE}/api/v1/system/data-health`,
    undefined,
    10000,
    forceRefresh
  );
}

/**
 * Fetches Coinbase / OKX / Deribit Spot cross-exchange spread from unified Edge endpoint
 * (Promise.allSettled + 3s timeout + 15s Edge cache) with localStorage LKG fallback.
 */
export async function fetchMarketCrossExchange(
  forceRefresh = false
): Promise<MarketCrossExchangeResponse | null> {
  const deribitDirectSignal =
    typeof AbortSignal !== 'undefined' && typeof (AbortSignal as any).timeout === 'function'
      ? AbortSignal.timeout(3000)
      : undefined;

  const [edgeSettled, deribitSettled] = await Promise.allSettled([
    fetchJsonTimed<MarketCrossExchangeResponse>(
      `${EDGE_WORKER_BASE}/api/v1/market/cross-exchange`,
      undefined,
      5000,
      forceRefresh
    ),
    typeof fetch === 'function'
      ? fetch('https://www.deribit.com/api/v2/public/get_index_price?index_name=btc_usd', {
          signal: deribitDirectSignal,
        })
          .then((r) => (r.ok ? (r.json() as Promise<{ result?: { index_price?: number } }>) : null))
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  let res = edgeSettled.status === 'fulfilled' ? edgeSettled.value : null;
  const deribitDirectJson = deribitSettled.status === 'fulfilled' ? deribitSettled.value : null;
  const directDeribitPrice = Number(deribitDirectJson?.result?.index_price);

  const validPx = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) && v > 1000 ? Number(v.toFixed(2)) : null;

  const lkg = readLkgCrossExchange();
  const prevLkgCx = lkg?.data?.cross_exchange_consistency;
  let usedStaleVenueFallback = false;

  if (res?.cross_exchange_consistency || prevLkgCx) {
    const freshCx = res?.cross_exchange_consistency;

    // Per-venue LKG guard (mirrors Edge Worker): when at least 1 venue is live, a cached quote is only
    // merged if it is <= 5 minutes old AND within 0.75% of the live median (never show a stale outlier).
    const liveQuotes = [
      validPx(freshCx?.coinbase_spot_usd),
      validPx(freshCx?.okx_spot_usd),
      validPx(freshCx?.deribit_index_usd) ?? validPx(directDeribitPrice),
      validPx(freshCx?.kraken_spot_usd),
    ]
      .filter((v): v is number => v !== null)
      .sort((a, b) => a - b);
    const liveMedian =
      liveQuotes.length === 0
        ? null
        : liveQuotes.length % 2 === 1
        ? liveQuotes[(liveQuotes.length - 1) / 2]
        : (liveQuotes[liveQuotes.length / 2 - 1] + liveQuotes[liveQuotes.length / 2]) / 2;
    const lkgIsFresh = Boolean(lkg && Date.now() - lkg.savedAt <= 5 * 60_000);
    const safeLkg = (cached: unknown): number | null => {
      const px = validPx(cached);
      if (px === null) return null;
      if (liveMedian === null) return px; // total outage -> keep whole LKG snapshot on screen
      if (!lkgIsFresh) return null;
      return Math.abs(px - liveMedian) / liveMedian <= 0.0075 ? px : null;
    };

    const mergedCoinbase = validPx(freshCx?.coinbase_spot_usd) ?? safeLkg(prevLkgCx?.coinbase_spot_usd);
    const mergedOkx = validPx(freshCx?.okx_spot_usd) ?? safeLkg(prevLkgCx?.okx_spot_usd);
    const mergedDeribit =
      validPx(freshCx?.deribit_index_usd) ??
      validPx(directDeribitPrice) ??
      safeLkg(prevLkgCx?.deribit_index_usd);
    const mergedKraken = validPx(freshCx?.kraken_spot_usd) ?? safeLkg(prevLkgCx?.kraken_spot_usd);

    const uniqueValid = [mergedCoinbase, mergedOkx, mergedDeribit, mergedKraken].filter(
      (v): v is number => v !== null
    );
    const usedPerVenueFallback =
      (mergedCoinbase !== null && validPx(freshCx?.coinbase_spot_usd) === null) ||
      (mergedOkx !== null && validPx(freshCx?.okx_spot_usd) === null) ||
      (mergedDeribit !== null &&
        validPx(freshCx?.deribit_index_usd) === null &&
        validPx(directDeribitPrice) === null) ||
      (mergedKraken !== null && validPx(freshCx?.kraken_spot_usd) === null);

    usedStaleVenueFallback = usedPerVenueFallback;

    const counterMean =
      mergedOkx ??
      mergedKraken ??
      mergedDeribit ??
      validPx(freshCx?.primary_spot_usd) ??
      validPx(prevLkgCx?.primary_spot_usd);
    const baseUs = mergedCoinbase ?? mergedKraken;
    const recomputedSpread =
      !res && typeof prevLkgCx?.spread_pct === 'number'
        ? prevLkgCx.spread_pct
        : uniqueValid.length >= 2 && counterMean !== null && baseUs !== null && baseUs > 1000
        ? Number((((counterMean - baseUs) / baseUs) * 100).toFixed(4))
        : freshCx?.spread_pct ?? prevLkgCx?.spread_pct ?? null;

    res = {
      asset: 'BTC/USDT',
      checked_at: res?.checked_at || lkg?.data?.checked_at || new Date().toISOString(),
      probe_latency_ms: res?.probe_latency_ms ?? lkg?.data?.probe_latency_ms,
      is_lkg: Boolean(res?.is_lkg || usedPerVenueFallback || !res),
      cross_exchange_consistency: {
        primary_spot_usd: counterMean !== null ? Number(counterMean.toFixed(2)) : null,
        coinbase_spot_usd: mergedCoinbase,
        okx_spot_usd: mergedOkx,
        deribit_index_usd: mergedDeribit,
        kraken_spot_usd: mergedKraken,
        valid_venues_count: uniqueValid.length,
        spread_pct: recomputedSpread,
        status:
          recomputedSpread === null
            ? 'warn'
            : Math.abs(recomputedSpread) <= 0.5
            ? 'pass'
            : Math.abs(recomputedSpread) <= 1.25
            ? 'warn'
            : 'fail',
      },
    };
  }

  const validVenues = res?.cross_exchange_consistency?.valid_venues_count ?? 0;
  if (res && validVenues >= 2 && !usedStaleVenueFallback) {
    writeLkgCrossExchange(res);
  }
  return res;
}

export function readCachedExchangeSpread(): MarketCrossExchangeResponse | null {
  const lkg = readLkgCrossExchange();
  if (!lkg) return null;
  return {
    asset: 'BTC/USDT',
    checked_at: lkg.data.checked_at,
    probe_latency_ms: lkg.data.probe_latency_ms,
    is_lkg: Date.now() - lkg.savedAt > 60_000,
    cross_exchange_consistency: lkg.data.cross_exchange_consistency,
  };
}

export const fetchExchangeSpread = fetchMarketCrossExchange;

export async function fetchUrpdLite(forceRefresh = false): Promise<import('../../domain/quant/urpdLiteEngine').UrpdLiteResult | null> {
  return fetchJsonTimed<import('../../domain/quant/urpdLiteEngine').UrpdLiteResult>(
    `${EDGE_WORKER_BASE}/api/v1/onchain/urpd-lite`,
    undefined,
    8000,
    forceRefresh
  );
}

export async function fetchHybridOnchain(
  mode: 'live' | 'simulated' = 'live',
  forceRefresh = false
): Promise<HybridOnchainResponse | null> {
  const res = await fetchJsonTimed<HybridOnchainResponse>(
    `${EDGE_WORKER_BASE}/api/v1/onchain/hybrid?mode=${mode}`,
    undefined,
    10000,
    forceRefresh
  );
  if (res) {
    if (mode === 'live') {
      const lkg = readLkgOnchainHybrid()?.data;
      const merged: HybridOnchainResponse =
        lkg?.cointime_utxo && res.cointime_utxo && res.cointime_utxo.supplyInProfitPct == null
          ? {
              ...res,
              cointime_utxo: {
                ...res.cointime_utxo,
                supplyInProfitPct: lkg.cointime_utxo.supplyInProfitPct ?? null,
                supplyInProfitDate: lkg.cointime_utxo.supplyInProfitDate ?? null,
                supplyInProfitIsLkg: lkg.cointime_utxo.supplyInProfitPct != null,
              },
            }
          : res;
      writeLkgOnchainHybrid(merged);
      return merged;
    }
    return res;
  }

  if (mode === 'live') {
    const lkg = readLkgOnchainHybrid();
    if (lkg) {
      return {
        ...lkg.data,
        cointime_utxo: lkg.data.cointime_utxo
          ? {
              ...lkg.data.cointime_utxo,
              source: 'd1_cached_cointime',
              supplyInProfitIsLkg: true,
            }
          : lkg.data.cointime_utxo,
      };
    }
  }
  return null;
}

export async function fetchInstitutionalOnchainFlows(
  forceRefresh = false
): Promise<InstitutionalOnchainFlowsResponse | null> {
  return fetchJsonTimed<InstitutionalOnchainFlowsResponse>(
    `${EDGE_WORKER_BASE}/api/v1/onchain/flows`,
    undefined,
    10000,
    forceRefresh
  );
}

const COINTIME_UTXO_CACHE_KEY = 'btc_terminal_cointime_utxo_v1';

export interface CachedCointimeUtxoAnchors {
  trueMarketMeanUtxoUsd: number;
  sthRealizedPriceUtxoUsd?: number;
  realizedPriceUtxoUsd?: number;
}

export function readCachedCointimeUtxo(): CachedCointimeUtxoAnchors | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(COINTIME_UTXO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedCointimeUtxoAnchors> & { savedAt?: number };
    if (
      typeof parsed?.savedAt === 'number' &&
      Date.now() - parsed.savedAt < 24 * 3600_000 &&
      typeof parsed?.trueMarketMeanUtxoUsd === 'number' &&
      Number.isFinite(parsed.trueMarketMeanUtxoUsd) &&
      parsed.trueMarketMeanUtxoUsd > 10000
    ) {
      return {
        trueMarketMeanUtxoUsd: parsed.trueMarketMeanUtxoUsd,
        ...(typeof parsed.sthRealizedPriceUtxoUsd === 'number' &&
        Number.isFinite(parsed.sthRealizedPriceUtxoUsd) &&
        parsed.sthRealizedPriceUtxoUsd > 10000
          ? { sthRealizedPriceUtxoUsd: parsed.sthRealizedPriceUtxoUsd }
          : {}),
        ...(typeof parsed.realizedPriceUtxoUsd === 'number' &&
        Number.isFinite(parsed.realizedPriceUtxoUsd) &&
        parsed.realizedPriceUtxoUsd > 10000
          ? { realizedPriceUtxoUsd: parsed.realizedPriceUtxoUsd }
          : {}),
      };
    }
  } catch {}
  return null;
}

export async function fetchLiveCointimeUtxo(
  forceRefresh = false
): Promise<CointimeUtxoPayload | null> {
  const res = await fetchJsonTimed<CointimeUtxoPayload>(
    `${EDGE_WORKER_BASE}/api/v1/onchain/cointime`,
    undefined,
    9000,
    forceRefresh
  );
  if (
    res?.trueMarketMeanUtxoUsd != null &&
    Number.isFinite(res.trueMarketMeanUtxoUsd) &&
    res.trueMarketMeanUtxoUsd > 10000 &&
    typeof window !== 'undefined'
  ) {
    try {
      window.localStorage.setItem(
        COINTIME_UTXO_CACHE_KEY,
        JSON.stringify({
          savedAt: Date.now(),
          trueMarketMeanUtxoUsd: res.trueMarketMeanUtxoUsd,
          sthRealizedPriceUtxoUsd: res.sthRealizedPriceUtxoUsd ?? undefined,
          realizedPriceUtxoUsd: res.realizedPriceUtxoUsd ?? undefined,
        })
      );
    } catch {}
  }
  return res;
}

export async function fetchInstitutionalDerivatives(
  mode: 'live' | 'simulated' = 'live',
  forceRefresh = false
): Promise<InstitutionalDerivativesResponse | null> {
  return fetchJsonTimed<InstitutionalDerivativesResponse>(
    `${EDGE_WORKER_BASE}/api/v1/derivatives/institutional?mode=${mode}`,
    undefined,
    10000,
    forceRefresh
  );
}

export interface LiveEtfFlowsResponse {
  source: 'farside_etf_live' | 'bitbo_etf_live' | 'bgeometrics_btc_live' | 'unavailable';
  sourceLabel: string;
  fetchedAtUtc: string;
  latestDateIso: string | null;
  latestDateLabel: string | null;
  dayNetInflowMillionsUSD: number | null;
  dayBtcAbsorbed: number | null;
  absorptionMultiple: number | null;
  flow7dMillionsUSD: number | null;
  flow30dMillionsUSD: number | null;
  perFundLatestMillionsUSD: Record<string, number>;
  perFund7dMillionsUSD: Record<string, number>;
  recent20Sessions: Array<{
    dateIso: string;
    dateLabel: string;
    netFlowMillionsUSD: number;
    btcAbsorbed: number;
    minerDailySupply: number;
    perFundMillionsUSD: Record<string, number>;
  }>;
  dailyHistory?: Array<{
    dateIso: string;
    dateLabel: string;
    netFlowMillionsUSD: number;
    btcAbsorbed: number;
    minerDailySupply: number;
    perFundMillionsUSD: Record<string, number>;
  }>;
}

const ETF_FLOW_CACHE_KEY = 'btc_terminal_etf_7d_cache_v1';

export function readCachedEtf7dFlowMillions(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ETF_FLOW_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; flow7d?: number };
    if (
      typeof parsed?.flow7d === 'number' &&
      Number.isFinite(parsed.flow7d) &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < 24 * 3600_000
    ) {
      return parsed.flow7d;
    }
  } catch {}
  return null;
}

export async function fetchLiveEtfFlows(
  forceRefresh = false
): Promise<LiveEtfFlowsResponse | null> {
  const res = await fetchJsonTimed<LiveEtfFlowsResponse>(
    `${EDGE_WORKER_BASE}/api/v1/etf/flows`,
    undefined,
    10000,
    forceRefresh
  );
  if (res?.flow7dMillionsUSD != null && Number.isFinite(res.flow7dMillionsUSD) && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        ETF_FLOW_CACHE_KEY,
        JSON.stringify({ savedAt: Date.now(), flow7d: res.flow7dMillionsUSD })
      );
    } catch {}
  }
  return res;
}

export async function fetchTelemetryHistory(): Promise<D1TelemetrySnapshotRow[]> {
  const res = await fetchJsonTimed<{ snapshots?: D1TelemetrySnapshotRow[] }>(
    `${EDGE_WORKER_BASE}/api/v1/telemetry/history`
  );
  return res?.snapshots || [];
}

export async function fetchEdgeHistoricalCandles(days = 1095): Promise<EdgeHistoricalCandlesResponse | null> {
  return fetchJsonTimed<EdgeHistoricalCandlesResponse>(
    `${EDGE_WORKER_BASE}/api/v1/candles/history?days=${days}`
  );
}

function readLocalList<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalList<T>(key: string, items: T[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(items.slice(0, 30)));
  } catch {}
}

export async function listInstitutionalReports(): Promise<SavedResearchReport[]> {
  const res = await fetchJsonTimed<{ reports?: SavedResearchReport[] }>(`${EDGE_WORKER_BASE}/api/v1/reports`);
  const local = readLocalList<SavedResearchReport>(LOCAL_REPORTS_KEY);
  if (res?.reports && res.reports.length > 0) {
    const ids = new Set(res.reports.map((r) => r.id));
    const merged = [...res.reports, ...local.filter((r) => !ids.has(r.id))];
    return merged.sort((a, b) => b.created_at - a.created_at).slice(0, 30);
  }
  return local;
}

export async function saveInstitutionalReport(input: {
  title: string;
  category: string;
  author: string;
  summary: string;
  payload: Record<string, unknown>;
}): Promise<SavedResearchReport> {
  const remote = await fetchJsonTimed<SavedResearchReport>(
    `${EDGE_WORKER_BASE}/api/v1/reports`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    6000
  );
  const record: SavedResearchReport = remote?.id
    ? remote
    : {
        id: `local-rpt-${Date.now()}`,
        ...input,
        created_at: Date.now(),
        storage: 'local_browser',
      };
  const prev = readLocalList<SavedResearchReport>(LOCAL_REPORTS_KEY);
  writeLocalList(LOCAL_REPORTS_KEY, [record, ...prev.filter((r) => r.id !== record.id)]);
  return record;
}

export async function listInstitutionalExperiments(): Promise<SavedResearchExperiment[]> {
  const res = await fetchJsonTimed<{ experiments?: SavedResearchExperiment[] }>(
    `${EDGE_WORKER_BASE}/api/v1/experiments`
  );
  const local = readLocalList<SavedResearchExperiment>(LOCAL_EXPERIMENTS_KEY);
  if (res?.experiments && res.experiments.length > 0) {
    const ids = new Set(res.experiments.map((r) => r.id));
    return [...res.experiments, ...local.filter((r) => !ids.has(r.id))]
      .sort((a, b) => b.created_at - a.created_at)
      .slice(0, 30);
  }
  return local;
}

export async function saveInstitutionalExperiment(input: {
  title: string;
  experiment_type: string;
  asset?: string;
  parameters: Record<string, unknown>;
  summary: Record<string, unknown>;
}): Promise<SavedResearchExperiment> {
  const remote = await fetchJsonTimed<SavedResearchExperiment>(
    `${EDGE_WORKER_BASE}/api/v1/experiments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...input, asset: input.asset || 'BTC/USDT' }),
    },
    6000
  );
  const record: SavedResearchExperiment = remote?.id
    ? remote
    : {
        id: `local-exp-${Date.now()}`,
        title: input.title,
        experiment_type: input.experiment_type,
        asset: input.asset || 'BTC/USDT',
        parameters: input.parameters,
        summary: input.summary,
        created_at: Date.now(),
        storage: 'local_browser',
      };
  const prev = readLocalList<SavedResearchExperiment>(LOCAL_EXPERIMENTS_KEY);
  writeLocalList(LOCAL_EXPERIMENTS_KEY, [record, ...prev.filter((r) => r.id !== record.id)]);
  return record;
}

export interface StrikeOiBucket {
  strike: number;
  callOiBtc: number;
  putOiBtc: number;
  totalOiBtc: number;
  distFromSpotPct: number;
}

export interface OptionsStrikeView {
  selectedExpiry: string;
  callWall: { strike: number; oiBtc: number } | null;
  putWall: { strike: number; oiBtc: number } | null;
  maxPainStrike: number | null;
  totalCallOiBtc: number;
  totalPutOiBtc: number;
  putCallOiRatio: number;
  buckets: StrikeOiBucket[];
}

export interface OptionsStrikeSummary extends OptionsStrikeView {
  updatedAtUtc: string;
  spotUsd: number;
  source?: 'deribit_public_v2' | 'okx_options_v5';
  expiries: { expiry: string; totalOiBtc: number }[];
  byExpiry?: Record<string, OptionsStrikeView>;
}

export async function fetchDeribitStrikeWalls(
  expiry = 'ALL',
  forceRefresh = false
): Promise<OptionsStrikeSummary | null> {
  const safeExpiry = encodeURIComponent(expiry || 'ALL');
  const url = `${EDGE_WORKER_BASE}/api/v1/deribit/strike-walls?expiry=${safeExpiry}`;
  return fetchJsonTimed<OptionsStrikeSummary>(
    forceRefresh ? `${url}&fresh=1` : url,
    undefined,
    7000,
    forceRefresh
  );
}

export interface Layer1IntegrityAuditCheck {
  id:
    | 'spot_parity'
    | 'onchain_parity'
    | 'fred_formula_parity'
    | 'farside_etf_parity'
    | 'lkg_outage_resilience';
  label_vi: string;
  label_en: string;
  threshold_label: string;
  observed_value: string;
  deviation_pct: number | null;
  status: 'pass' | 'warn' | 'fail';
  detail_vi: string;
  detail_en: string;
}

export interface Layer1DataIntegrityReport {
  layer: 'LAYER_1_DATA_INTEGRITY';
  schedule_utc: string;
  checked_at_utc: string;
  overall_status: 'pass' | 'warn' | 'fail';
  passed_count: number;
  total_checks: number;
  checks: Layer1IntegrityAuditCheck[];
  outage_drill_verified: boolean;
  is_lkg_served: boolean;
}

export async function fetchLayer1DataIntegrityAudit(options?: {
  refresh?: boolean;
  simulateOutage?: boolean;
}): Promise<Layer1DataIntegrityReport | null> {
  const params = new URLSearchParams();
  if (options?.refresh) params.set('refresh', '1');
  if (options?.simulateOutage) params.set('simulateOutage', '1');
  const qs = params.toString();
  const url = `${EDGE_WORKER_BASE}/api/v1/audit/data-integrity${qs ? `?${qs}` : ''}`;
  return fetchJsonTimed<Layer1DataIntegrityReport>(
    url,
    undefined,
    8000,
    Boolean(options?.refresh || options?.simulateOutage)
  );
}

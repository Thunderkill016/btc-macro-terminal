import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { fetchJsonWithRetry } from './instSharedHelpers';
import {
  CANONICAL_OI_VENUES,
  evaluateCanonicalOiCoverage,
  normalizeOiVenueId,
  resolveVenueValueById,
  type OiCoverageSummary,
} from '../../../src/domain/quant/dataContractGuards';

export interface TradingViewCmeScanRow {
  s?: string;
  d?: Array<string | number | null>;
}

export interface CmeFuturesOiSnapshot {
  openInterestUsd: number;
  openInterestBtc: number;
  basisBps: number | null;
  contractsCount: number;
  status: 'live' | 'delayed';
  fetchedAtUtc: string;
}

export interface CoinGeckoDerivativeRow {
  market?: string;
  symbol?: string;
  index_id?: string;
  price?: string | number;
  open_interest?: number | string | null;
  open_interest_usd?: number | string | null;
  funding_rate?: number | string | null;
  basis?: number | string | null;
  base?: string;
}

export interface EnrichedVenueOiSummary {
  openInterestUsd: number;
  funding8hPct: number | null;
  basisBps: number | null;
}

export interface CoinMarketCapMarketPairRow {
  exchangeName?: string;
  baseSymbol?: string;
  openInterestUsd?: number | string | null;
  fundingRate?: number | string | null;
  indexBasis?: number | string | null;
}

export interface Oi24hDeltaResult {
  totalChange24hPct: number | null;
  venueChanges24hPct: Record<string, number | null>;
  coverage: OiCoverageSummary;
}

const CME_CACHE_KEY = 'cme_btc_oi_v1';
const GLOBAL_DERIV_ENRICH_CACHE_KEY = 'global_deriv_oi_enrich_v2';
const OI_24H_RING_CACHE_KEY = 'deriv_oi_24h_ring_v1';
const CME_FRESH_TTL_MS = 5 * 60_000;
const CG_FRESH_TTL_MS = 5 * 60_000;

/**
 * Parses TradingView futures scan rows for CME Bitcoin (`BTC`=5 BTC),
 * Micro Bitcoin (`MBT`=0.1 BTC), and Bitcoin Friday (`BFF`=0.02 BTC) contracts.
 */
export function parseCmeFuturesScanRows(
  rows: TradingViewCmeScanRow[],
  spotFallback: number
): Omit<CmeFuturesOiSnapshot, 'status' | 'fetchedAtUtc'> | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;

  const validSpot = Number.isFinite(spotFallback) && spotFallback > 1000 ? spotFallback : 44000;
  let totalBtc = 0;
  let totalUsd = 0;
  let contractsCount = 0;
  let frontBtcClose: number | null = null;
  let maxStdOi = -1;

  for (const row of rows) {
    const sym = String(row?.s || '');
    const m = /^CME:(BTC|MBT|BFF)[A-Z]\d{4}$/i.exec(sym);
    if (!m) continue;

    const code = m[1].toUpperCase();
    const mult = code === 'MBT' ? 0.1 : code === 'BFF' ? 0.02 : 5;
    const rawClose = Number(row?.d?.[2]);
    const closePx = Number.isFinite(rawClose) && rawClose > 1000 ? rawClose : validSpot;
    const oiContracts = Number(row?.d?.[3]);
    if (!Number.isFinite(oiContracts) || oiContracts <= 0) continue;

    const btcOi = oiContracts * mult;
    totalBtc += btcOi;
    totalUsd += btcOi * closePx;
    contractsCount++;

    if (code === 'BTC' && oiContracts > maxStdOi) {
      maxStdOi = oiContracts;
      frontBtcClose = closePx;
    }
  }

  if (contractsCount === 0 || totalBtc <= 0 || totalUsd <= 0) return null;

  const basisBps =
    frontBtcClose !== null && validSpot > 1000
      ? Number((((frontBtcClose - validSpot) / validSpot) * 10000).toFixed(2))
      : null;

  return {
    openInterestUsd: Math.round(totalUsd),
    openInterestBtc: Math.round(totalBtc),
    basisBps,
    contractsCount,
  };
}

export async function fetchCmeBitcoinFuturesOi(
  db: D1Database | undefined,
  spotFallback: number
): Promise<CmeFuturesOiSnapshot | null> {
  const nowMs = Date.now();
  const cached = await readD1EdgeCache<CmeFuturesOiSnapshot>(db, CME_CACHE_KEY).catch(() => null);
  if (cached?.data && cached.data.openInterestUsd > 0 && nowMs - cached.updatedAt < CME_FRESH_TTL_MS) {
    return cached.data;
  }

  let liveParsed: Omit<CmeFuturesOiSnapshot, 'status' | 'fetchedAtUtc'> | null = null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch('https://scanner.tradingview.com/futures/scan', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        filter: [
          { left: 'exchange', operation: 'equal', right: 'CME' },
          { left: 'description', operation: 'match', right: 'Bitcoin' },
          { left: 'open_interest', operation: 'greater', right: 0 },
        ],
        options: { lang: 'en' },
        symbols: { query: { types: ['futures'] } },
        columns: ['name', 'description', 'close', 'open_interest', 'volume'],
        sort: { sortBy: 'open_interest', sortOrder: 'desc' },
        range: [0, 50],
      }),
    });
    if (res.ok) {
      const json = (await res.json()) as { data?: TradingViewCmeScanRow[] };
      liveParsed = parseCmeFuturesScanRows(json?.data || [], spotFallback);
    }
  } catch {
    // Fallback to D1 cache below
  } finally {
    clearTimeout(timer);
  }

  if (liveParsed) {
    const snap: CmeFuturesOiSnapshot = {
      ...liveParsed,
      status: 'live',
      fetchedAtUtc: new Date().toISOString(),
    };
    await writeD1EdgeCache(db, CME_CACHE_KEY, snap).catch(() => {});
    return snap;
  }

  if (cached?.data && cached.data.openInterestUsd > 0 && nowMs - cached.updatedAt <= 72 * 3600_000) {
    return {
      ...cached.data,
      status: nowMs - cached.updatedAt <= 6 * 3600_000 ? 'live' : 'delayed',
    };
  }

  return null;
}

/**
 * Aggregates BTC derivative tickers from CoinGecko `/api/v3/derivatives` (or single-exchange
 * ticker lists) into per-venue USD Open Interest, OI-weighted 8H funding %, and basis bps.
 */
export function aggregateCoinGeckoBtcDerivatives(
  tickers: CoinGeckoDerivativeRow[],
  forcedMarketName?: string
): Record<string, EnrichedVenueOiSummary> {
  if (!Array.isArray(tickers) || tickers.length === 0) return {};

  const buckets = new Map<
    string,
    { oiUsd: number; weightedFundSum: number; fundWeight: number; weightedBasisSum: number; basisWeight: number }
  >();

  for (const row of tickers) {
    const market = forcedMarketName || String(row?.market || '').trim();
    if (!market) continue;

    const isBtcIndex = forcedMarketName
      ? String(row?.base || '').toUpperCase() === 'BTC'
      : String(row?.index_id || '').toUpperCase() === 'BTC';
    if (!isBtcIndex) continue;

    const rawOi = Number(forcedMarketName ? row?.open_interest_usd ?? row?.open_interest : row?.open_interest);
    if (!Number.isFinite(rawOi) || rawOi <= 0) continue;

    const entry = buckets.get(market) || {
      oiUsd: 0,
      weightedFundSum: 0,
      fundWeight: 0,
      weightedBasisSum: 0,
      basisWeight: 0,
    };
    entry.oiUsd += rawOi;

    const fund = Number(row?.funding_rate);
    if (Number.isFinite(fund) && Math.abs(fund) <= 1.0) {
      entry.weightedFundSum += fund * rawOi;
      entry.fundWeight += rawOi;
    }

    const basisPct = Number(row?.basis);
    if (Number.isFinite(basisPct) && Math.abs(basisPct) <= 20) {
      // CoinGecko basis is expressed in percent (e.g. -0.05 means -5 bps)
      entry.weightedBasisSum += basisPct * 100 * rawOi;
      entry.basisWeight += rawOi;
    }

    buckets.set(market, entry);
  }

  const out: Record<string, EnrichedVenueOiSummary> = {};
  for (const [market, acc] of buckets.entries()) {
    out[market] = {
      openInterestUsd: Math.round(acc.oiUsd),
      funding8hPct:
        acc.fundWeight > 0 ? Number((acc.weightedFundSum / acc.fundWeight).toFixed(4)) : null,
      basisBps:
        acc.basisWeight > 0 ? Number((acc.weightedBasisSum / acc.basisWeight).toFixed(2)) : null,
    };
  }
  return out;
}

const CMC_TIER1_EXCHANGE_MAP: Record<string, string> = {
  Binance: 'Binance (Futures)',
  Deribit: 'Deribit',
  Kraken: 'Kraken (Futures)',
  'Kraken Futures': 'Kraken (Futures)',
  KuCoin: 'KuCoin Futures',
  'KuCoin Futures': 'KuCoin Futures',
  BitMEX: 'BitMEX',
  Bitget: 'Bitget Futures',
  'Bitget Futures': 'Bitget Futures',
  Bybit: 'Bybit (Futures)',
  'Coinbase Derivatives Exchange': 'Coinbase Derivatives',
  'Crypto.com Exchange': 'Crypto.com Exchange',
  WhiteBIT: 'WhiteBIT Futures',
};

/**
 * Aggregates Tier-1 BTC perpetual + dated futures pairs from CoinMarketCap data-api v3,
 * excluding unverified wash-volume exchanges while preserving honest funding & basis averages.
 */
export function aggregateCoinMarketCapBtcDerivatives(
  pairs: CoinMarketCapMarketPairRow[]
): Record<string, EnrichedVenueOiSummary> {
  if (!Array.isArray(pairs) || pairs.length === 0) return {};

  const buckets = new Map<
    string,
    { oiUsd: number; weightedFundSum: number; fundWeight: number; weightedBasisSum: number; basisWeight: number }
  >();

  for (const row of pairs) {
    const rawEx = String(row?.exchangeName || '').trim();
    const canonical = CMC_TIER1_EXCHANGE_MAP[rawEx];
    if (!canonical) continue;
    if (String(row?.baseSymbol || '').toUpperCase() !== 'BTC') continue;

    const oiUsd = Number(row?.openInterestUsd);
    if (!Number.isFinite(oiUsd) || oiUsd <= 0) continue;

    const entry = buckets.get(canonical) || {
      oiUsd: 0,
      weightedFundSum: 0,
      fundWeight: 0,
      weightedBasisSum: 0,
      basisWeight: 0,
    };
    entry.oiUsd += oiUsd;

    const fundDec = Number(row?.fundingRate);
    if (Number.isFinite(fundDec) && Math.abs(fundDec) <= 0.05) {
      // CMC fundingRate is decimal per 8h interval (e.g. 0.00004917 -> 0.0049%)
      entry.weightedFundSum += fundDec * 100 * oiUsd;
      entry.fundWeight += oiUsd;
    }

    const basisDec = Number(row?.indexBasis);
    if (Number.isFinite(basisDec) && Math.abs(basisDec) <= 0.25) {
      // CMC indexBasis is decimal fraction (e.g. 0.000144 -> +1.44 bps)
      entry.weightedBasisSum += basisDec * 10000 * oiUsd;
      entry.basisWeight += oiUsd;
    }

    buckets.set(canonical, entry);
  }

  const out: Record<string, EnrichedVenueOiSummary> = {};
  for (const [venue, acc] of buckets.entries()) {
    out[venue] = {
      openInterestUsd: Math.round(acc.oiUsd),
      funding8hPct:
        acc.fundWeight > 0 ? Number((acc.weightedFundSum / acc.fundWeight).toFixed(4)) : null,
      basisBps:
        acc.basisWeight > 0 ? Number((acc.weightedBasisSum / acc.basisWeight).toFixed(2)) : null,
    };
  }
  return out;
}

export async function fetchCoinGeckoBtcDerivativesFallback(
  db: D1Database | undefined
): Promise<Record<string, EnrichedVenueOiSummary>> {
  const nowMs = Date.now();
  const cached = await readD1EdgeCache<Record<string, EnrichedVenueOiSummary>>(
    db,
    GLOBAL_DERIV_ENRICH_CACHE_KEY
  ).catch(() => null);
  if (cached?.data && Object.keys(cached.data).length > 0 && nowMs - cached.updatedAt < CG_FRESH_TTL_MS) {
    return cached.data;
  }

  // Primary enrichment: CoinMarketCap v3 Tier-1 perpetual + dated futures market pairs (2 sockets, limit=150 covers Kraken/KuCoin)
  const [cmcPerpSettled, cmcFutSettled] = await Promise.allSettled([
    fetchJsonWithRetry<{ data?: { marketPairs?: CoinMarketCapMarketPairRow[] } }>(
      'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/market-pairs/latest?slug=bitcoin&category=perpetual&start=1&limit=150',
      { timeoutMs: 4500, retries: 0 }
    ),
    fetchJsonWithRetry<{ data?: { marketPairs?: CoinMarketCapMarketPairRow[] } }>(
      'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/market-pairs/latest?slug=bitcoin&category=futures&start=1&limit=150',
      { timeoutMs: 4500, retries: 0 }
    ),
  ]);
  const cmcPerpRes = cmcPerpSettled.status === 'fulfilled' ? cmcPerpSettled.value : { data: null };
  const cmcFutRes = cmcFutSettled.status === 'fulfilled' ? cmcFutSettled.value : { data: null };
  const cmcPairs = [
    ...(cmcPerpRes.data?.data?.marketPairs || []),
    ...(cmcFutRes.data?.data?.marketPairs || []),
  ];
  if (cmcPairs.length > 0) {
    const cmcAgg = aggregateCoinMarketCapBtcDerivatives(cmcPairs);
    if (Object.keys(cmcAgg).length > 0) {
      await writeD1EdgeCache(db, GLOBAL_DERIV_ENRICH_CACHE_KEY, cmcAgg).catch(() => {});
      return cmcAgg;
    }
  }

  const bulkRes = await fetchJsonWithRetry<CoinGeckoDerivativeRow[]>(
    'https://api.coingecko.com/api/v3/derivatives',
    { timeoutMs: 5500, retries: 0 }
  );
  if (Array.isArray(bulkRes.data) && bulkRes.data.length > 0) {
    const agg = aggregateCoinGeckoBtcDerivatives(bulkRes.data);
    if (Object.keys(agg).length > 0) {
      await writeD1EdgeCache(db, GLOBAL_DERIV_ENRICH_CACHE_KEY, agg).catch(() => {});
      return agg;
    }
  }

  // Fallback to per-exchange endpoints for Binance Futures and Deribit in parallel
  const [binRes, derRes] = await Promise.all([
    fetchJsonWithRetry<{ tickers?: CoinGeckoDerivativeRow[] }>(
      'https://api.coingecko.com/api/v3/derivatives/exchanges/binance_futures?include_tickers=unexpired',
      { timeoutMs: 4500, retries: 0 }
    ),
    fetchJsonWithRetry<{ tickers?: CoinGeckoDerivativeRow[] }>(
      'https://api.coingecko.com/api/v3/derivatives/exchanges/deribit?include_tickers=unexpired',
      { timeoutMs: 4500, retries: 0 }
    ),
  ]);
  const binAgg =
    Array.isArray(binRes.data?.tickers) && binRes.data.tickers.length > 0
      ? aggregateCoinGeckoBtcDerivatives(binRes.data.tickers, 'Binance (Futures)')
      : {};
  const derAgg =
    Array.isArray(derRes.data?.tickers) && derRes.data.tickers.length > 0
      ? aggregateCoinGeckoBtcDerivatives(derRes.data.tickers, 'Deribit')
      : {};
  const combinedFallback = { ...binAgg, ...derAgg };
  if (Object.keys(combinedFallback).length > 0) {
    const merged = { ...(cached?.data || {}), ...combinedFallback };
    await writeD1EdgeCache(db, GLOBAL_DERIV_ENRICH_CACHE_KEY, merged).catch(() => {});
    return merged;
  }

  if (cached?.data && Object.keys(cached.data).length > 0 && nowMs - cached.updatedAt <= 6 * 3600_000) {
    return cached.data;
  }

  return {};
}

interface OiRingPoint {
  ts: number;
  totalUsd: number;
  venues: Record<string, number>;
  venueIds?: Record<string, number>;
}

/**
 * Maintains an hourly D1 ring buffer (max 36 points) to compute honest 24h OI % deltas
 * without inventing synthetic 24h changes before sufficient baseline history exists.
 */
export async function computeOi24hChanges(
  db: D1Database | undefined,
  currentTotalUsd: number,
  venueOiMap: Record<string, number>
): Promise<Oi24hDeltaResult> {
  if (!db || currentTotalUsd <= 0) {
    return {
      totalChange24hPct: null,
      venueChanges24hPct: {},
      coverage: evaluateCanonicalOiCoverage(venueOiMap, null, CANONICAL_OI_VENUES),
    };
  }

  const nowMs = Date.now();
  const ringCached = await readD1EdgeCache<OiRingPoint[]>(db, OI_24H_RING_CACHE_KEY).catch(() => null);
  let ring: OiRingPoint[] = Array.isArray(ringCached?.data) ? ringCached.data : [];

  const currentById: Record<string, number> = {};
  for (const [k, v] of Object.entries(venueOiMap || {})) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
      const id = normalizeOiVenueId(k);
      if (id) currentById[id] = v;
    }
  }

  const lastPt = ring[ring.length - 1];
  if (!lastPt || nowMs - lastPt.ts >= 45 * 60_000) {
    ring = [
      ...ring.filter((p) => nowMs - p.ts <= 48 * 3600_000),
      { ts: nowMs, totalUsd: Math.round(currentTotalUsd), venues: venueOiMap, venueIds: currentById },
    ].slice(-36);
    await writeD1EdgeCache(db, OI_24H_RING_CACHE_KEY, ring).catch(() => {});
  }

  // Pick sample closest to 24h ago within [16h, 32h]; otherwise fall back to oldest sample >= 1h old
  const targetTs = nowMs - 24 * 3600_000;
  let baseline: OiRingPoint | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const pt of ring) {
    const ageH = (nowMs - pt.ts) / 3600_000;
    if (ageH >= 16 && ageH <= 32) {
      const diff = Math.abs(pt.ts - targetTs);
      if (diff < bestDiff) {
        bestDiff = diff;
        baseline = pt;
      }
    }
  }
  if (!baseline) {
    const oldEnough = ring.find((pt) => nowMs - pt.ts >= 60 * 60_000);
    if (oldEnough) baseline = oldEnough;
  }

  let totalChange24hPct: number | null = null;
  const venueChanges24hPct: Record<string, number | null> = {};
  const baseMap = baseline
    ? { ...(baseline.venues || {}), ...(baseline.venueIds || {}) }
    : null;
  const coverage: OiCoverageSummary = {
    ...evaluateCanonicalOiCoverage(
      { ...venueOiMap, ...currentById },
      baseMap,
      CANONICAL_OI_VENUES
    ),
    baseline_timestamp_utc: baseline ? new Date(baseline.ts).toISOString() : null,
  };

  if (baseline && baseline.totalUsd > 0) {
    // Only compute aggregate 24h OI change across the EXACT same canonical venue IDs.
    // If any canonical venue (e.g. bitget_futures) drops out, oi_change must be null.
    if (coverage.same_venue_comparable) {
      const curCanonicalSum = CANONICAL_OI_VENUES.reduce(
        (sum, v) => sum + (resolveVenueValueById(venueOiMap, v) || 0),
        0
      );
      const baseCanonicalSum = CANONICAL_OI_VENUES.reduce(
        (sum, v) => sum + (resolveVenueValueById(baseMap, v) || 0),
        0
      );
      if (baseCanonicalSum > 0 && curCanonicalSum > 0) {
        totalChange24hPct = Number(
          (((curCanonicalSum - baseCanonicalSum) / baseCanonicalSum) * 100).toFixed(2)
        );
      }
    }
    for (const [venue, curUsd] of Object.entries(venueOiMap)) {
      const prevUsd = resolveVenueValueById(baseMap, venue);
      venueChanges24hPct[venue] =
        typeof prevUsd === 'number' && prevUsd > 0 && curUsd > 0
          ? Number((((curUsd - prevUsd) / prevUsd) * 100).toFixed(2))
          : null;
    }
  }

  return { totalChange24hPct, venueChanges24hPct, coverage };
}

export interface Oi30dVenueMetric {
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
}

export interface Oi30dDivergenceSummary {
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
  venues: Oi30dVenueMetric[];
  fetched_at_utc: string;
}

const OI_30D_DIVERGENCE_CACHE_KEY = 'deriv_oi_30d_divergence_v1';
const OI_30D_DAILY_RING_KEY = 'deriv_oi_30d_daily_ring_v1';
const OI_30D_CACHE_TTL_MS = 15 * 60_000;

interface DailyOiSnapshotPoint {
  dateUtc: string;
  venues: Record<string, { oiUsd: number; oiBtc: number }>;
}

/**
 * Pure parser for 30-day OKX, Gate.io, Binance Futures, and Bybit historical Open Interest payloads,
 * combined with Deribit (Perp + Options) and CME Bitcoin Futures structural comparison.
 */
export function buildOi30dDivergenceReport(params: {
  spotPrice: number;
  okxRows?: Array<[string, string, string]>;
  gateRows?: Array<{ time?: number; open_interest_usd?: number; open_interest?: number; mark_price?: number }>;
  binanceRows?: Array<{ timestamp?: number; sumOpenInterestValue?: string; sumOpenInterest?: string }>;
  bybitRows?: Array<{ timestamp?: string; openInterest?: string }>;
  liveVenues: {
    okxUsd?: number | null;
    gateUsd?: number | null;
    binanceUsd?: number | null;
    bybitUsd?: number | null;
    deribitPerpUsd?: number | null;
    deribitOptionsBtc?: number | null;
    cmeUsd?: number | null;
    cmeBtc?: number | null;
    aggregatedGlobalOiUsd: number;
    venue24hDeltas?: Record<string, number | null>;
  };
  d1DailyRing?: DailyOiSnapshotPoint[];
}): Oi30dDivergenceSummary {
  const spot = Number.isFinite(params.spotPrice) && params.spotPrice > 1000 ? params.spotPrice : 0;
  const ring = Array.isArray(params.d1DailyRing) ? params.d1DailyRing : [];
  const d1Oldest = ring.length >= 2 ? ring[0] : null;
  const d1WindowDays =
    d1Oldest && ring[ring.length - 1]
      ? Math.max(1, Math.round((Date.parse(ring[ring.length - 1].dateUtc) - Date.parse(d1Oldest.dateUtc)) / 86400_000))
      : 0;

  // Infer 30D BTC spot price ratio when Bybit only returns BTC-denominated OI history
  let impliedBtc30dPriceRatio: number | null = null;
  const gRows = Array.isArray(params.gateRows) ? params.gateRows : [];
  if (gRows.length >= 20) {
    const firstMark = Number(gRows[0]?.mark_price);
    const lastMark = Number(gRows[gRows.length - 1]?.mark_price);
    if (Number.isFinite(firstMark) && firstMark > 1000 && Number.isFinite(lastMark) && lastMark > 1000) {
      impliedBtc30dPriceRatio = lastMark / firstMark;
    }
  }
  const bRows = Array.isArray(params.binanceRows) ? params.binanceRows : [];
  if (impliedBtc30dPriceRatio === null && bRows.length >= 20) {
    const p0Usd = Number(bRows[0]?.sumOpenInterestValue);
    const p0Btc = Number(bRows[0]?.sumOpenInterest);
    const p1Usd = Number(bRows[bRows.length - 1]?.sumOpenInterestValue);
    const p1Btc = Number(bRows[bRows.length - 1]?.sumOpenInterest);
    if (p0Usd > 0 && p0Btc > 0 && p1Usd > 0 && p1Btc > 0) {
      impliedBtc30dPriceRatio = (p1Usd / p1Btc) / (p0Usd / p0Btc);
    }
  }

  const pct = (cur: number, prev: number): number | null =>
    Number.isFinite(cur) && Number.isFinite(prev) && prev > 0
      ? Number((((cur - prev) / prev) * 100).toFixed(1))
      : null;

  const retailVenues: Oi30dVenueMetric[] = [];

  // 1. OKX (descending chronologically: index 0 is newest)
  const oRows = Array.isArray(params.okxRows) ? params.okxRows : [];
  let okx30dUsd: number | null = null;
  if (oRows.length >= 25) {
    const newest = Number(oRows[0]?.[1]);
    const oldest = Number(oRows[Math.min(29, oRows.length - 1)]?.[1]);
    okx30dUsd = pct(newest, oldest);
  }
  const okxCurrentUsd = params.liveVenues.okxUsd ?? (oRows[0] ? Math.round(Number(oRows[0][1])) : null);
  retailVenues.push({
    venue: 'OKX Futures',
    cohort: 'retail_cex',
    current_oi_usd: okxCurrentUsd,
    current_oi_btc: okxCurrentUsd && spot > 0 ? Math.round(okxCurrentUsd / spot) : null,
    change_30d_usd_pct: okx30dUsd,
    change_30d_btc_pct:
      okx30dUsd != null && impliedBtc30dPriceRatio
        ? Number((((1 + okx30dUsd / 100) / impliedBtc30dPriceRatio - 1) * 100).toFixed(1))
        : null,
    change_24h_pct:
      params.liveVenues.venue24hDeltas?.['OKX USDT-SWAP'] ??
      params.liveVenues.venue24hDeltas?.['OKX Futures'] ??
      null,
    share_of_global_pct:
      okxCurrentUsd && params.liveVenues.aggregatedGlobalOiUsd > 0
        ? Number(((okxCurrentUsd / params.liveVenues.aggregatedGlobalOiUsd) * 100).toFixed(1))
        : null,
    history_source: okx30dUsd != null ? 'exchange_30d_api' : 'live_share_d1_accumulating',
    window_label: okx30dUsd != null ? '30D API' : 'Live',
  });

  // 2. Binance Futures (ascending chronologically)
  let bin30dUsd: number | null = null;
  let bin30dBtc: number | null = null;
  if (bRows.length >= 25) {
    const first = bRows[0];
    const last = bRows[bRows.length - 1];
    bin30dUsd = pct(Number(last?.sumOpenInterestValue), Number(first?.sumOpenInterestValue));
    bin30dBtc = pct(Number(last?.sumOpenInterest), Number(first?.sumOpenInterest));
  }
  const binCurrentUsd =
    params.liveVenues.binanceUsd ?? (bRows.length > 0 ? Math.round(Number(bRows[bRows.length - 1]?.sumOpenInterestValue)) : null);
  retailVenues.push({
    venue: 'Binance Futures',
    cohort: 'retail_cex',
    current_oi_usd: Number.isFinite(binCurrentUsd) ? binCurrentUsd : null,
    current_oi_btc: binCurrentUsd && spot > 0 ? Math.round(binCurrentUsd / spot) : null,
    change_30d_usd_pct: bin30dUsd,
    change_30d_btc_pct: bin30dBtc,
    change_24h_pct: params.liveVenues.venue24hDeltas?.['Binance Futures'] ?? null,
    share_of_global_pct:
      binCurrentUsd && params.liveVenues.aggregatedGlobalOiUsd > 0
        ? Number(((binCurrentUsd / params.liveVenues.aggregatedGlobalOiUsd) * 100).toFixed(1))
        : null,
    history_source: bin30dUsd != null ? 'exchange_30d_api' : 'live_share_d1_accumulating',
    window_label: bin30dUsd != null ? '30D API' : 'Live',
  });

  // 3. Gate.io Futures (ascending chronologically)
  let gate30dUsd: number | null = null;
  let gate30dBtc: number | null = null;
  if (gRows.length >= 25) {
    const first = gRows[0];
    const last = gRows[gRows.length - 1];
    gate30dUsd = pct(Number(last?.open_interest_usd), Number(first?.open_interest_usd));
    gate30dBtc = pct(Number(last?.open_interest), Number(first?.open_interest));
  }
  const gateCurrentUsd =
    params.liveVenues.gateUsd ?? (gRows.length > 0 ? Math.round(Number(gRows[gRows.length - 1]?.open_interest_usd)) : null);
  retailVenues.push({
    venue: 'Gate.io Futures',
    cohort: 'retail_cex',
    current_oi_usd: Number.isFinite(gateCurrentUsd) ? gateCurrentUsd : null,
    current_oi_btc: gateCurrentUsd && spot > 0 ? Math.round(gateCurrentUsd / spot) : null,
    change_30d_usd_pct: gate30dUsd,
    change_30d_btc_pct: gate30dBtc,
    change_24h_pct:
      params.liveVenues.venue24hDeltas?.['Gate.io USDT-Futures'] ??
      params.liveVenues.venue24hDeltas?.['Gate.io Futures'] ??
      null,
    share_of_global_pct:
      gateCurrentUsd && params.liveVenues.aggregatedGlobalOiUsd > 0
        ? Number(((gateCurrentUsd / params.liveVenues.aggregatedGlobalOiUsd) * 100).toFixed(1))
        : null,
    history_source: gate30dUsd != null ? 'exchange_30d_api' : 'live_share_d1_accumulating',
    window_label: gate30dUsd != null ? '30D API' : 'Live',
  });

  // 4. Bybit Futures (descending chronologically: index 0 is newest)
  const yRows = Array.isArray(params.bybitRows) ? params.bybitRows : [];
  let bybit30dBtc: number | null = null;
  let bybit30dUsd: number | null = null;
  if (yRows.length >= 25) {
    const newestBtc = Number(yRows[0]?.openInterest);
    const oldestBtc = Number(yRows[Math.min(30, yRows.length - 1)]?.openInterest);
    bybit30dBtc = pct(newestBtc, oldestBtc);
    if (bybit30dBtc != null && impliedBtc30dPriceRatio) {
      bybit30dUsd = Number((((1 + bybit30dBtc / 100) * impliedBtc30dPriceRatio - 1) * 100).toFixed(1));
    }
  }
  const bybitCurrentUsd = params.liveVenues.bybitUsd ?? null;
  retailVenues.push({
    venue: 'Bybit Futures',
    cohort: 'retail_cex',
    current_oi_usd: bybitCurrentUsd,
    current_oi_btc: bybitCurrentUsd && spot > 0 ? Math.round(bybitCurrentUsd / spot) : null,
    change_30d_usd_pct: bybit30dUsd,
    change_30d_btc_pct: bybit30dBtc,
    change_24h_pct: params.liveVenues.venue24hDeltas?.['Bybit Futures'] ?? null,
    share_of_global_pct:
      bybitCurrentUsd && params.liveVenues.aggregatedGlobalOiUsd > 0
        ? Number(((bybitCurrentUsd / params.liveVenues.aggregatedGlobalOiUsd) * 100).toFixed(1))
        : null,
    history_source: bybit30dUsd != null || bybit30dBtc != null ? 'exchange_30d_api' : 'live_share_d1_accumulating',
    window_label: bybit30dUsd != null ? '30D API' : bybit30dBtc != null ? '30D BTC API' : 'Live',
  });

  // Retail OI-weighted composite 30D USD & BTC changes
  let wUsdSum = 0;
  let wUsdWeight = 0;
  let wBtcSum = 0;
  let wBtcWeight = 0;
  for (const v of retailVenues) {
    const w = v.current_oi_usd && v.current_oi_usd > 0 ? v.current_oi_usd : 1e9;
    if (v.change_30d_usd_pct != null) {
      wUsdSum += v.change_30d_usd_pct * w;
      wUsdWeight += w;
    }
    if (v.change_30d_btc_pct != null) {
      wBtcSum += v.change_30d_btc_pct * w;
      wBtcWeight += w;
    }
  }
  const retailCompositeUsdPct = wUsdWeight > 0 ? Number((wUsdSum / wUsdWeight).toFixed(1)) : null;
  const retailCompositeBtcPct = wBtcWeight > 0 ? Number((wBtcSum / wBtcWeight).toFixed(1)) : null;

  // 5. Deribit Combined (Perp Futures + Options OI)
  const deribitOptUsd =
    params.liveVenues.deribitOptionsBtc && spot > 0
      ? Math.round(params.liveVenues.deribitOptionsBtc * spot)
      : 0;
  const deribitCombinedUsd = Math.round((params.liveVenues.deribitPerpUsd || 0) + deribitOptUsd);
  const deribitPrevD1 = d1Oldest?.venues?.['Deribit Combined'];
  const deribitD1DeltaUsd =
    d1WindowDays >= 7 && deribitPrevD1?.oiUsd && deribitCombinedUsd > 0
      ? pct(deribitCombinedUsd, deribitPrevD1.oiUsd)
      : null;
  const deribitD1DeltaBtc =
    d1WindowDays >= 7 && deribitPrevD1?.oiBtc && deribitCombinedUsd > 0 && spot > 0
      ? pct(deribitCombinedUsd / spot, deribitPrevD1.oiBtc)
      : null;

  const totalWithOptions = Math.max(1, params.liveVenues.aggregatedGlobalOiUsd + deribitOptUsd);
  const deribitSharePct =
    deribitCombinedUsd > 0 ? Number(((deribitCombinedUsd / totalWithOptions) * 100).toFixed(1)) : null;

  const deribitRow: Oi30dVenueMetric = {
    venue: 'Deribit (Perp + Options)',
    cohort: 'options_deribit',
    current_oi_usd: deribitCombinedUsd > 0 ? deribitCombinedUsd : null,
    current_oi_btc: deribitCombinedUsd > 0 && spot > 0 ? Math.round(deribitCombinedUsd / spot) : null,
    change_30d_usd_pct: deribitD1DeltaUsd,
    change_30d_btc_pct: deribitD1DeltaBtc,
    change_24h_pct: params.liveVenues.venue24hDeltas?.['Deribit Perpetual'] ?? null,
    share_of_global_pct: deribitSharePct,
    history_source: deribitD1DeltaUsd != null ? 'd1_daily_history' : 'live_share_d1_accumulating',
    window_label:
      deribitD1DeltaUsd != null
        ? `D1 ${d1WindowDays}D`
        : d1WindowDays >= 1
        ? `D1 tích lũy (${d1WindowDays}D)`
        : 'Live Share',
  };

  // 6. CME Bitcoin Futures (Institutional)
  const cmeUsd = params.liveVenues.cmeUsd ?? null;
  const cmeBtc = params.liveVenues.cmeBtc ?? (cmeUsd && spot > 0 ? Math.round(cmeUsd / spot) : null);
  const cmePrevD1 = d1Oldest?.venues?.['CME Bitcoin Futures'];
  const cmeD1DeltaUsd =
    d1WindowDays >= 7 && cmePrevD1?.oiUsd && cmeUsd ? pct(cmeUsd, cmePrevD1.oiUsd) : null;
  const cmeD1DeltaBtc =
    d1WindowDays >= 7 && cmePrevD1?.oiBtc && cmeBtc ? pct(cmeBtc, cmePrevD1.oiBtc) : null;
  const cmeSharePct =
    cmeUsd && params.liveVenues.aggregatedGlobalOiUsd > 0
      ? Number(((cmeUsd / params.liveVenues.aggregatedGlobalOiUsd) * 100).toFixed(1))
      : null;

  const cmeRow: Oi30dVenueMetric = {
    venue: 'CME Bitcoin Futures',
    cohort: 'institutional_cme',
    current_oi_usd: cmeUsd,
    current_oi_btc: cmeBtc,
    change_30d_usd_pct: cmeD1DeltaUsd,
    change_30d_btc_pct: cmeD1DeltaBtc,
    change_24h_pct: params.liveVenues.venue24hDeltas?.['CME Bitcoin Futures'] ?? null,
    share_of_global_pct: cmeSharePct,
    history_source: cmeD1DeltaUsd != null ? 'd1_daily_history' : 'live_share_d1_accumulating',
    window_label:
      cmeD1DeltaUsd != null
        ? `D1 ${d1WindowDays}D`
        : d1WindowDays >= 1
        ? `D1 tích lũy (${d1WindowDays}D)`
        : 'Live Share',
  };

  // CryptoQuant Quicktake Regime Classification
  const instShareCombined = (cmeSharePct ?? 0) + (deribitSharePct ?? 0);
  const inst24hAvg =
    deribitRow.change_24h_pct != null && cmeRow.change_24h_pct != null
      ? (deribitRow.change_24h_pct + cmeRow.change_24h_pct) / 2
      : deribitRow.change_24h_pct ?? cmeRow.change_24h_pct ?? 0;

  let divergenceSignal: Oi30dDivergenceSummary['divergence_signal'] = 'MIXED_ROTATION';
  if (retailCompositeUsdPct != null && retailCompositeUsdPct <= -15) {
    if (instShareCombined >= 25 || inst24hAvg >= 0) {
      divergenceSignal = 'RETAIL_FLUSH_INST_HOLDING';
    } else {
      divergenceSignal = 'SYNCHRONIZED_DELEVERAGING';
    }
  } else if (retailCompositeUsdPct != null && retailCompositeUsdPct >= 15) {
    divergenceSignal = 'BROAD_LEVERAGE_EXPANSION';
  }

  const fmtPct = (v: number | null) =>
    v == null ? 'N/A' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;

  const summaryVi =
    divergenceSignal === 'RETAIL_FLUSH_INST_HOLDING'
      ? `Phân kỳ CryptoQuant: Nhóm sàn nhỏ lẻ (OKX/Gate/Binance/Bybit) xả mạnh OI 30D (${fmtPct(retailCompositeUsdPct)}), trong khi CME (${cmeSharePct != null ? `${cmeSharePct.toFixed(1)}%` : '—'} OI) & Deribit (${deribitSharePct != null ? `${deribitSharePct.toFixed(1)}%` : '—'} tổng Perp+Opt) vẫn giữ tỷ trọng tổ chức — dấu hiệu thanh lọc đòn bẩy vùng đáy.`
      : divergenceSignal === 'SYNCHRONIZED_DELEVERAGING'
      ? `Xả đòn bẩy đồng pha: Nhóm sàn perp nhỏ lẻ giảm ${fmtPct(retailCompositeUsdPct)} (30D) đi cùng thu hẹp vị thế tổ chức.`
      : divergenceSignal === 'BROAD_LEVERAGE_EXPANSION'
      ? `Đòn bẩy mở rộng mạnh: OI 30D nhóm sàn perp tăng ${fmtPct(retailCompositeUsdPct)} — theo dõi rủi ro Crowded Long.`
      : `Phân bổ OI 30D đang xoay vòng ổn định (${fmtPct(retailCompositeUsdPct)} tại sàn perp; CME chiếm ${cmeSharePct != null ? `${cmeSharePct.toFixed(1)}%` : '—'}).`;

  const summaryEn =
    divergenceSignal === 'RETAIL_FLUSH_INST_HOLDING'
      ? `CryptoQuant Divergence: Retail CEX OI flushed ${fmtPct(retailCompositeUsdPct)} over 30D while CME (${cmeSharePct != null ? `${cmeSharePct.toFixed(1)}%` : '—'} share) & Deribit (${deribitSharePct != null ? `${deribitSharePct.toFixed(1)}%` : '—'} Perp+Opt share) held institutional dominance — classic deleveraging bottom setup.`
      : divergenceSignal === 'SYNCHRONIZED_DELEVERAGING'
      ? `Synchronized Deleveraging: Retail perpetual OI dropped ${fmtPct(retailCompositeUsdPct)} (30D) alongside institutional contraction.`
      : divergenceSignal === 'BROAD_LEVERAGE_EXPANSION'
      ? `Broad Leverage Build-up: Retail 30D OI expanded ${fmtPct(retailCompositeUsdPct)} — monitor funding & long crowding.`
      : `Balanced 30D OI rotation (${fmtPct(retailCompositeUsdPct)} retail composite; CME holds ${cmeSharePct != null ? `${cmeSharePct.toFixed(1)}%` : '—'}).`;

  return {
    retail_composite_30d_usd_pct: retailCompositeUsdPct,
    retail_composite_30d_btc_pct: retailCompositeBtcPct,
    institutional_cme_share_pct: cmeSharePct,
    deribit_total_share_pct: deribitSharePct,
    deribit_combined_oi_usd: deribitCombinedUsd > 0 ? deribitCombinedUsd : null,
    cme_oi_usd: cmeUsd,
    cme_oi_btc: cmeBtc,
    d1_daily_snapshots_count: ring.length,
    divergence_signal: divergenceSignal,
    summary_vi: summaryVi,
    summary_en: summaryEn,
    venues: [...retailVenues, deribitRow, cmeRow],
    fetched_at_utc: new Date().toISOString(),
  };
}

/**
 * Fetches genuine 30D historical BTC Open Interest across OKX, Gate.io, Binance Futures & Bybit
 * in <= 4 concurrent sockets, merges D1 daily ring history for Deribit & CME, and caches 15m in D1.
 */
export async function fetchOi30dDivergenceComparison(
  db: D1Database | undefined,
  params: {
    spotPrice: number;
    liveVenues: Parameters<typeof buildOi30dDivergenceReport>[0]['liveVenues'];
  }
): Promise<Oi30dDivergenceSummary> {
  const nowMs = Date.now();
  const todayUtc = new Date(nowMs).toISOString().slice(0, 10);

  // Update daily D1 ring buffer (at most once every 4 hours / UTC date rollover) for Deribit & CME 30D tracking
  let dailyRing: DailyOiSnapshotPoint[] = [];
  if (db) {
    const ringCached = await readD1EdgeCache<DailyOiSnapshotPoint[]>(db, OI_30D_DAILY_RING_KEY).catch(() => null);
    dailyRing = Array.isArray(ringCached?.data) ? ringCached.data : [];

    const deribitOptUsd =
      params.liveVenues.deribitOptionsBtc && params.spotPrice > 1000
        ? Math.round(params.liveVenues.deribitOptionsBtc * params.spotPrice)
        : 0;
    const deribitCombinedUsd = Math.round((params.liveVenues.deribitPerpUsd || 0) + deribitOptUsd);
    const todayVenues: Record<string, { oiUsd: number; oiBtc: number }> = {};
    if (deribitCombinedUsd > 0 && params.spotPrice > 1000) {
      todayVenues['Deribit Combined'] = {
        oiUsd: deribitCombinedUsd,
        oiBtc: Math.round(deribitCombinedUsd / params.spotPrice),
      };
    }
    if (params.liveVenues.cmeUsd && params.liveVenues.cmeUsd > 0 && params.spotPrice > 1000) {
      todayVenues['CME Bitcoin Futures'] = {
        oiUsd: Math.round(params.liveVenues.cmeUsd),
        oiBtc: Math.round(params.liveVenues.cmeBtc ?? params.liveVenues.cmeUsd / params.spotPrice),
      };
    }

    const lastEntry = dailyRing[dailyRing.length - 1];
    if (Object.keys(todayVenues).length > 0 && (!lastEntry || lastEntry.dateUtc < todayUtc)) {
      dailyRing = [...dailyRing.filter((pt) => pt.dateUtc !== todayUtc), { dateUtc: todayUtc, venues: todayVenues }].slice(-35);
      await writeD1EdgeCache(db, OI_30D_DAILY_RING_KEY, dailyRing).catch(() => {});
    }
  }

  const cached30d = await readD1EdgeCache<Oi30dDivergenceSummary>(db, OI_30D_DIVERGENCE_CACHE_KEY).catch(() => null);
  if (cached30d?.data && nowMs - cached30d.updatedAt < OI_30D_CACHE_TTL_MS) {
    const liveCmeSharePct =
      params.liveVenues.cmeUsd && params.liveVenues.aggregatedGlobalOiUsd > 0
        ? Number(((params.liveVenues.cmeUsd / params.liveVenues.aggregatedGlobalOiUsd) * 100).toFixed(1))
        : cached30d.data.institutional_cme_share_pct;
    const syncCmePctText = (txt: string) =>
      liveCmeSharePct != null
        ? txt.replace(/CME (?:chiếm )?\(?\d+(?:\.\d+)?%/g, (m) =>
            m.includes('(') ? `CME (${liveCmeSharePct.toFixed(1)}%` : m.includes('chiếm') ? `CME chiếm ${liveCmeSharePct.toFixed(1)}%` : `CME ${liveCmeSharePct.toFixed(1)}%`
          )
        : txt;
    return {
      ...cached30d.data,
      cme_oi_usd: params.liveVenues.cmeUsd ?? cached30d.data.cme_oi_usd,
      cme_oi_btc: params.liveVenues.cmeBtc ?? cached30d.data.cme_oi_btc,
      institutional_cme_share_pct: liveCmeSharePct,
      summary_vi: syncCmePctText(cached30d.data.summary_vi),
      summary_en: syncCmePctText(cached30d.data.summary_en),
      venues: (cached30d.data.venues || []).map((v) =>
        v.venue === 'CME Bitcoin Futures'
          ? {
              ...v,
              current_oi_usd: params.liveVenues.cmeUsd ?? v.current_oi_usd,
              current_oi_btc: params.liveVenues.cmeBtc ?? v.current_oi_btc,
              share_of_global_pct: liveCmeSharePct,
            }
          : v
      ),
    };
  }

  // <= 4 concurrent sockets for 30D exchange historical OI
  const [okxRes, gateRes, binanceRes, bybitRes] = await Promise.all([
    fetchJsonWithRetry<{ data?: Array<[string, string, string]> }>(
      'https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=BTC&period=1D',
      { timeoutMs: 3500, retries: 0 }
    ).catch(() => ({ data: null })),
    fetchJsonWithRetry<Array<{ time?: number; open_interest_usd?: number; open_interest?: number; mark_price?: number }>>(
      'https://api.gateio.ws/api/v4/futures/usdt/contract_stats?contract=BTC_USDT&interval=1d&limit=31',
      { timeoutMs: 3500, retries: 0 }
    ).catch(() => ({ data: null })),
    fetchJsonWithRetry<Array<{ timestamp?: number; sumOpenInterestValue?: string; sumOpenInterest?: string }>>(
      'https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=1d&limit=30',
      { timeoutMs: 3000, retries: 0 }
    ).catch(() => ({ data: null })),
    fetchJsonWithRetry<{ result?: { list?: Array<{ timestamp?: string; openInterest?: string }> } }>(
      'https://api.bybit.com/v5/market/open-interest?category=linear&symbol=BTCUSDT&intervalTime=1d&limit=31',
      { timeoutMs: 3500, retries: 0 }
    ).catch(() => ({ data: null })),
  ]);

  const report = buildOi30dDivergenceReport({
    spotPrice: params.spotPrice,
    okxRows: Array.isArray(okxRes.data?.data) ? okxRes.data.data : undefined,
    gateRows: Array.isArray(gateRes.data) ? gateRes.data : undefined,
    binanceRows: Array.isArray(binanceRes.data) ? binanceRes.data : undefined,
    bybitRows: Array.isArray(bybitRes.data?.result?.list) ? bybitRes.data.result.list : undefined,
    liveVenues: params.liveVenues,
    d1DailyRing: dailyRing,
  });

  if (report.retail_composite_30d_usd_pct != null) {
    await writeD1EdgeCache(db, OI_30D_DIVERGENCE_CACHE_KEY, report).catch(() => {});
    return report;
  }

  return cached30d?.data ?? report;
}

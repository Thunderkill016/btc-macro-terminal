import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { fetchJsonWithRetry } from './instSharedHelpers';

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
    return { totalChange24hPct: null, venueChanges24hPct: {} };
  }

  const nowMs = Date.now();
  const ringCached = await readD1EdgeCache<OiRingPoint[]>(db, OI_24H_RING_CACHE_KEY).catch(() => null);
  let ring: OiRingPoint[] = Array.isArray(ringCached?.data) ? ringCached.data : [];

  const lastPt = ring[ring.length - 1];
  if (!lastPt || nowMs - lastPt.ts >= 45 * 60_000) {
    ring = [
      ...ring.filter((p) => nowMs - p.ts <= 48 * 3600_000),
      { ts: nowMs, totalUsd: Math.round(currentTotalUsd), venues: venueOiMap },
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

  if (baseline && baseline.totalUsd > 0) {
    totalChange24hPct = Number(
      (((currentTotalUsd - baseline.totalUsd) / baseline.totalUsd) * 100).toFixed(2)
    );
    for (const [venue, curUsd] of Object.entries(venueOiMap)) {
      const prevUsd = baseline.venues?.[venue];
      venueChanges24hPct[venue] =
        typeof prevUsd === 'number' && prevUsd > 0 && curUsd > 0
          ? Number((((curUsd - prevUsd) / prevUsd) * 100).toFixed(2))
          : null;
    }
  } else {
    // Fallback to yesterday's telemetry_snapshots row for total OI if available
    try {
      const yRow = await db
        .prepare(
          'SELECT aggregated_oi_usd FROM telemetry_snapshots WHERE aggregated_oi_usd IS NOT NULL ORDER BY snapshot_date DESC LIMIT 2'
        )
        .all<{ aggregated_oi_usd?: number }>();
      const prevRow = yRow.results?.[1];
      const prevOi = Number(prevRow?.aggregated_oi_usd);
      if (Number.isFinite(prevOi) && prevOi > 1e9) {
        totalChange24hPct = Number((((currentTotalUsd - prevOi) / prevOi) * 100).toFixed(2));
      }
    } catch {
      // Non-fatal
    }
  }

  return { totalChange24hPct, venueChanges24hPct };
}

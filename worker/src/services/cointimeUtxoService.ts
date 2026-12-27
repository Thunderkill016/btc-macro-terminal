/**
 * ==============================================================================
 * Free Cointime Economics & UTXO Holder Cohorts Service ($0/month)
 * ==============================================================================
 * Reads open static UTXO time-series JSON directly from BGeometrics CDN
 * (`https://charts.bgeometrics.com/files/*.json`) — zero API key, zero 10-req/hr
 * IP throttling — cached in Cloudflare D1 (`cointime_utxo_v2`, 6h TTL):
 *  1. `true_market_mean.json`    (Exact Cointime True Market Mean — T-1 LIVE!)
 *  2. `lth_realized_price.json`  (Exact UTXO LTH Realized Price — T-2 LIVE!)
 *  3. `sth_realized_price.json`  (Exact UTXO STH Realized Price — T-7 Free UTXO)
 *  4. `realized_price.json`      (Exact UTXO Realized Price — T-1 LIVE!)
 *  5. `sth_sopr.json`            (Exact Short-Term Holder SOPR — T-7 Free UTXO)
 *  6. `profit_loss.json`         (Exact % Supply in Profit — T-7 Free UTXO)
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';

export interface CointimeUtxoPayload {
  source: 'bgeometrics_cointime_cdn' | 'd1_cached_cointime' | 'unavailable';
  fetchedAtUtc: string;
  trueMarketMeanUtxoUsd: number | null;
  trueMarketMeanUtxoDate: string | null;
  trueMarketMeanNowcastUsd: number | null;
  avivRatio: number | null;
  sthRealizedPriceUtxoUsd: number | null;
  sthRealizedPriceDate: string | null;
  lthRealizedPriceUtxoUsd: number | null;
  lthRealizedPriceDate: string | null;
  realizedPriceUtxoUsd: number | null;
  realizedPriceDate: string | null;
  sthSopr: number | null;
  sthSoprDelayed?: boolean | null;
  sthSoprIsLkg?: boolean;
  sthSoprDate: string | null;
  sthSupplyInProfitPct?: number | null;
  supplyInProfitPct: number | null;
  supplyInProfitDate: string | null;
  supplyInProfitIsLkg?: boolean;
  liveliness: number | null;
  livelinessDate: string | null;
  impliedThermoCapBillions: number | null;
  tmmAgeDays: number | null;
  lthAgeDays: number | null;
  sthAgeDays: number | null;
  sthStale?: boolean;
  sthIsLkg?: boolean;
  lthIsLkg?: boolean;
  rpIsLkg?: boolean;
  maxAgeDays?: { tmm: number; lth: number; sth: number };
  excludedFromGate?: string[];
  freshnessBreakdown: {
    tmmStatus: 'T-1_LIVE' | 'DELAYED' | 'UNAVAILABLE';
    lthStatus: 'T-2_LIVE' | 'DELAYED' | 'UNAVAILABLE';
    sthStatus: 'T-0_BIGQUERY_LIVE' | 'T-7_FREE_TIER' | 'UNAVAILABLE';
  };
  bigqueryT0?: {
    source: string;
    asOfDate: string;
    computedAtUtc: string;
    bytesProcessed: number;
    unspentCohortBtc?: number;
    spent24hBtc?: number;
    sthSupplyInProfitPct?: number | null;
    aSthSopr?: number | null;
    sthSoprRaw?: number | null;
    sthUrpd65?: {
      scope: 'STH_155D';
      refUsd: number;
      totalBtc: number;
      belowSpotPct?: number | null;
      topSupportUsd: number | null;
      buckets: number[];
    } | null;
  } | null;
  isT7DelayedAnchor: boolean;
  methodologyVi: string;
  methodologyEn: string;
}

interface BgeometricsLkgFields {
  trueMarketMeanUtxoUsd?: number;
  trueMarketMeanUtxoDate?: string;
  sthRealizedPriceUtxoUsd?: number;
  sthRealizedPriceDate?: string;
  lthRealizedPriceUtxoUsd?: number;
  lthRealizedPriceDate?: string;
  realizedPriceUtxoUsd?: number;
  realizedPriceDate?: string;
  sthSopr?: number;
  sthSoprDelayed?: boolean | null;
  sthSoprDate?: string;
  supplyInProfitPct?: number;
  supplyInProfitDate?: string;
  updatedAtUtc?: string;
}

const COINTIME_CACHE_KEY = 'cointime_utxo_v3';
const BGEOMETRICS_LKG_KEY = 'bgeometrics_lkg_fields_v1';
export const COINTIME_BQ_T0_KEY = 'cointime_t0_bigquery_v1';
const COINTIME_TTL_MS = 6 * 3600_000; // 6 hours in D1
const BQ_T0_MAX_AGE_MS = 72 * 3600_000; // Fail-closed if BigQuery sync is older than 72h (48h cadence + 24h buffer)

export interface SthUrpd65 {
  scope: 'STH_155D';
  refUsd: number;
  totalBtc: number;
  belowSpotPct?: number | null;
  topSupportUsd: number | null;
  buckets: number[];
}

export interface BigQueryT0OnchainRecord {
  source: string;
  asOfDate: string;
  computedAtUtc: string;
  spotUsd?: number | null;
  sthRealizedPriceUtxoUsd: number;
  sthSupplyInProfitPct: number;
  sthSopr: number | null;
  aSthSopr?: number | null;
  sthSoprRaw?: number | null;
  sthUrpd65?: SthUrpd65 | null;
  unspentCohortBtc?: number;
  spent24hBtc?: number;
  bytesProcessed?: number;
}

function validateSthUrpd65(raw: unknown): SthUrpd65 | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  if (u.scope !== 'STH_155D') return null;
  const refUsd = Number(u.refUsd);
  const totalBtc = Number(u.totalBtc);
  if (!Number.isFinite(refUsd) || refUsd <= 0) return null;
  if (!Number.isFinite(totalBtc) || totalBtc <= 0) return null;
  if (!Array.isArray(u.buckets) || u.buckets.length !== 65) return null;
  const buckets = u.buckets.map((x) => Number(x));
  if (buckets.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const topSupport = u.topSupportUsd === null || u.topSupportUsd === undefined ? null : Number(u.topSupportUsd);
  const belowSpot = u.belowSpotPct === null || u.belowSpotPct === undefined ? null : Number(u.belowSpotPct);
  return {
    scope: 'STH_155D',
    refUsd: Number(refUsd.toFixed(2)),
    totalBtc: Number(totalBtc.toFixed(2)),
    belowSpotPct: belowSpot !== null && Number.isFinite(belowSpot) ? Number(belowSpot.toFixed(2)) : null,
    topSupportUsd: topSupport !== null && Number.isFinite(topSupport) && topSupport > 0 ? Number(topSupport.toFixed(2)) : null,
    buckets,
  };
}

export function validateBigQueryT0Payload(raw: unknown): BigQueryT0OnchainRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const asOfDate = typeof o.asOfDate === 'string' ? o.asOfDate.slice(0, 10) : '';
  const computedAtUtc = typeof o.computedAtUtc === 'string' ? o.computedAtUtc : '';
  const sthRp = Number(o.sthRealizedPriceUtxoUsd);
  const sthProfit = Number(o.sthSupplyInProfitPct);
  const hasSopr = o.sthSopr !== null && o.sthSopr !== undefined && o.sthSopr !== '';
  const sthSopr = hasSopr ? Number(o.sthSopr) : null;
  const hasASopr = o.aSthSopr !== null && o.aSthSopr !== undefined && o.aSthSopr !== '';
  const aSthSopr = hasASopr ? Number(o.aSthSopr) : sthSopr;
  const hasRawSopr = o.sthSoprRaw !== null && o.sthSoprRaw !== undefined && o.sthSoprRaw !== '';
  const sthSoprRaw = hasRawSopr ? Number(o.sthSoprRaw) : null;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) return null;
  if (!Number.isFinite(Date.parse(computedAtUtc))) return null;
  if (!Number.isFinite(sthRp) || sthRp < 1000 || sthRp > 1_000_000) return null;
  if (!Number.isFinite(sthProfit) || sthProfit < 0 || sthProfit > 100) return null;
  if (sthSopr !== null && (!Number.isFinite(sthSopr) || sthSopr < 0.2 || sthSopr > 5.0)) return null;
  if (aSthSopr !== null && (!Number.isFinite(aSthSopr) || aSthSopr < 0.2 || aSthSopr > 5.0)) return null;
  if (sthSoprRaw !== null && (!Number.isFinite(sthSoprRaw) || sthSoprRaw < 0.2 || sthSoprRaw > 5.0)) return null;

  return {
    source: typeof o.source === 'string' && o.source.trim() ? o.source.trim().slice(0, 64) : 'bigquery_public_bitcoin_t0',
    asOfDate,
    computedAtUtc,
    spotUsd: Number.isFinite(Number(o.spotUsd)) ? Number(o.spotUsd) : null,
    sthRealizedPriceUtxoUsd: Math.round(sthRp),
    sthSupplyInProfitPct: Number(sthProfit.toFixed(2)),
    sthSopr: sthSopr !== null ? Number(sthSopr.toFixed(4)) : null,
    aSthSopr: aSthSopr !== null ? Number(aSthSopr.toFixed(4)) : null,
    sthSoprRaw: sthSoprRaw !== null ? Number(sthSoprRaw.toFixed(4)) : null,
    sthUrpd65: validateSthUrpd65(o.sthUrpd65),
    unspentCohortBtc: Number.isFinite(Number(o.unspentCohortBtc)) ? Number(o.unspentCohortBtc) : undefined,
    spent24hBtc: Number.isFinite(Number(o.spent24hBtc)) ? Number(o.spent24hBtc) : undefined,
    bytesProcessed: Number.isFinite(Number(o.bytesProcessed)) ? Math.max(0, Math.round(Number(o.bytesProcessed))) : 0,
  };
}

export function applyBigQueryT0Overlay(
  payload: CointimeUtxoPayload,
  rawBqRecord: unknown,
  nowMs = Date.now()
): CointimeUtxoPayload {
  const bq = validateBigQueryT0Payload(rawBqRecord);
  if (!bq) return payload;
  const computedMs = Date.parse(bq.computedAtUtc);
  if (!Number.isFinite(computedMs) || nowMs - computedMs > BQ_T0_MAX_AGE_MS || computedMs > nowMs + 300_000) {
    return payload;
  }
  const sthAgeDays = Math.max(0, Math.round((nowMs - Date.parse(`${bq.asOfDate}T00:00:00Z`)) / 86400_000));
  const nextExcluded = (payload.excludedFromGate || []).filter(
    (k) => k !== 'sth_realized_price' && !(k === 'sth_sopr' && bq.sthSopr !== null)
  );
  return {
    ...payload,
    sthRealizedPriceUtxoUsd: bq.sthRealizedPriceUtxoUsd,
    sthRealizedPriceDate: bq.asOfDate,
    sthAgeDays,
    sthStale: false,
    sthIsLkg: false,
    sthSopr: bq.sthSopr !== null ? bq.sthSopr : payload.sthSopr,
    sthSoprDate: bq.sthSopr !== null ? bq.asOfDate : payload.sthSoprDate,
    sthSoprDelayed: bq.sthSopr !== null ? false : payload.sthSoprDelayed,
    sthSoprIsLkg: bq.sthSopr !== null ? false : payload.sthSoprIsLkg,
    sthSupplyInProfitPct: bq.sthSupplyInProfitPct,
    excludedFromGate: nextExcluded,
    freshnessBreakdown: {
      ...payload.freshnessBreakdown,
      sthStatus: 'T-0_BIGQUERY_LIVE',
    },
    bigqueryT0: {
      source: bq.source,
      asOfDate: bq.asOfDate,
      computedAtUtc: bq.computedAtUtc,
      bytesProcessed: bq.bytesProcessed ?? 0,
      unspentCohortBtc: bq.unspentCohortBtc,
      spent24hBtc: bq.spent24hBtc,
      sthSupplyInProfitPct: bq.sthSupplyInProfitPct,
      aSthSopr: bq.aSthSopr ?? bq.sthSopr,
      sthSoprRaw: bq.sthSoprRaw ?? null,
      sthUrpd65: bq.sthUrpd65 ?? null,
    },
  };
}

type BgSeriesPoint = [number, number | string | null];

export function extractLatestBgSeriesPoint(
  series: unknown,
  minValidValue = 0
): { date: string; value: number } | null {
  if (!Array.isArray(series) || series.length === 0) return null;
  let latest = 0;
  let value: number | null = null;
  const now = Date.now();
  for (const row of series as BgSeriesPoint[]) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const ts = Number(row[0]);
    const val = row[1] == null || String(row[1]).trim() === '' ? NaN : Number(row[1]);
    if (!Number.isFinite(ts) || ts <= 1_200_000_000_000 || ts > now || ts < latest ||
        !Number.isFinite(val) || val <= minValidValue) continue;
    // Conflicting values at the latest timestamp cannot be resolved by array order.
    value = ts === latest && value !== val ? null : val;
    latest = ts;
  }
  return value == null ? null : { date: new Date(latest).toISOString().slice(0,10), value };
}

async function fetchBgStaticSeries(
  fileName: string,
  timeoutMs = 5500
): Promise<BgSeriesPoint[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://charts.bgeometrics.com/files/${fileName}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; BTCMacroTerminal/2.1)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const parsed = (await res.json()) as unknown;
    return Array.isArray(parsed) ? (parsed as BgSeriesPoint[]) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Computes Cointime True Market Mean nowcast & AVIV Ratio using the Ark/Glassnode identity:
 *   TMM = (RealizedCap - ThermoCap) / (CirculatingSupply * Liveliness)
 *   AVIV = SpotPrice / TrueMarketMean
 */
export function computeCointimeNowcast(params: {
  spotPriceUsd: number;
  tmmUtxoT7Usd: number | null;
  livelinessT1: number | null;
  realizedCapT1Usd?: number | null;
  circulatingSupplyT1Btc?: number | null;
}): {
  trueMarketMeanNowcastUsd: number | null;
  avivRatio: number | null;
  impliedThermoCapBillions: number | null;
} {
  const { spotPriceUsd, tmmUtxoT7Usd, livelinessT1, realizedCapT1Usd, circulatingSupplyT1Btc } = params;

  if (!tmmUtxoT7Usd || tmmUtxoT7Usd <= 1000) {
    return {
      trueMarketMeanNowcastUsd: null,
      avivRatio: null,
      impliedThermoCapBillions: null,
    };
  }

  let nowcastUsd = Math.round(tmmUtxoT7Usd);
  let impliedThermoCapBillions: number | null = null;

  if (
    livelinessT1 &&
    livelinessT1 > 0.3 &&
    livelinessT1 < 0.95 &&
    realizedCapT1Usd &&
    realizedCapT1Usd > 1e11 &&
    circulatingSupplyT1Btc &&
    circulatingSupplyT1Btc > 15_000_000
  ) {
    const activeSupplyBtc = circulatingSupplyT1Btc * livelinessT1;
    const impliedInvestorCap = tmmUtxoT7Usd * activeSupplyBtc;
    const rawThermo = realizedCapT1Usd - impliedInvestorCap;
    const thermoCap = Math.max(60e9, Math.min(160e9, rawThermo));
    impliedThermoCapBillions = Number((thermoCap / 1e9).toFixed(1));
    const recomputedTmm = (realizedCapT1Usd - thermoCap) / activeSupplyBtc;
    if (Number.isFinite(recomputedTmm) && recomputedTmm > 20000 && recomputedTmm < 300000) {
      nowcastUsd = Math.round(recomputedTmm);
    }
  }

  const avivRatio =
    spotPriceUsd > 1000 && nowcastUsd > 1000
      ? Number((spotPriceUsd / nowcastUsd).toFixed(2))
      : null;

  return {
    trueMarketMeanNowcastUsd: nowcastUsd,
    avivRatio,
    impliedThermoCapBillions,
  };
}

async function fetchBgSupplyProfitApiFallback(
  circulatingSupplyT1Btc?: number | null, supplyDate?: string
): Promise<{ date: string; value: number } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch('https://bitcoin-data.com/v1/supply-profit/1', {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; BTCMacroTerminal/2.1)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { d?: string; supplyProfitBtc?: number | string };
    const profitBtc = Number(json?.supplyProfitBtc);
    if (!supplyDate || json.d !== supplyDate || !circulatingSupplyT1Btc ||
        !Number.isFinite(circulatingSupplyT1Btc) || !Number.isFinite(profitBtc) ||
        profitBtc <= 0 || profitBtc > circulatingSupplyT1Btc) return null;
    const pct = 100 * profitBtc / circulatingSupplyT1Btc;
    return {
      date: supplyDate,
      value: Number(pct.toFixed(2)),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBgAuthedLatest(
  pathSegment: string,
  valueField: string,
  apiKey?: string,
  minValidValue = 0
): Promise<{ date: string; value: number; delayed: boolean | null } | null> {
  if (!apiKey || !apiKey.trim()) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(`https://bitcoin-data.com/api/v1/${pathSegment}/last`, {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
        Accept: 'application/json',
        'User-Agent': 'BTCMacroTerminal/6.7',
      },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as Record<string, unknown>;
    const rawVal = Number(json?.[valueField]);
    const dateStr = typeof json?.d === 'string' && json.d.length >= 10 ? json.d.slice(0, 10) : null;
    if (!dateStr || !Number.isFinite(rawVal) || rawVal <= minValidValue) return null;
    return { date: dateStr, value: rawVal, delayed: typeof json.delayed === 'boolean' ? json.delayed : null };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getOrRefreshCointimeUtxo(params: {
  db: D1Database | undefined;
  spotPriceUsd: number;
  realizedCapT1Usd?: number | null;
  circulatingSupplyT1Btc?: number | null;
  supplyDate?: string;
  bgeometricsApiKey?: string;
  bypassCache?: boolean;
}): Promise<CointimeUtxoPayload> {
  const {
    db,
    spotPriceUsd,
    realizedCapT1Usd,
    circulatingSupplyT1Btc,
    bgeometricsApiKey,
    bypassCache = false,
  } = params;
  const nowIso = new Date().toISOString();

  // Read D1 cache + independent non-volatile Last-Known-Good field store + BigQuery T-0 overlay in parallel
  const [cached, lkgRow, bqRow] = await Promise.all([
    !bypassCache
      ? readD1EdgeCache<CointimeUtxoPayload>(db, COINTIME_CACHE_KEY).catch(() => null)
      : Promise.resolve(null),
    readD1EdgeCache<BgeometricsLkgFields>(db, BGEOMETRICS_LKG_KEY).catch(() => null),
    readD1EdgeCache<BigQueryT0OnchainRecord>(db, COINTIME_BQ_T0_KEY).catch(() => null),
  ]);
  const lkg = lkgRow?.data ?? null;

  if (
    cached &&
    Date.now() - cached.updatedAt < COINTIME_TTL_MS &&
    cached.data.trueMarketMeanUtxoUsd &&
    cached.data.supplyInProfitPct != null
  ) {
    const tmmRef = cached.data.trueMarketMeanUtxoUsd;
    const liveAviv =
      spotPriceUsd > 1000 && tmmRef > 1000 ? Number((spotPriceUsd / tmmRef).toFixed(2)) : cached.data.avivRatio;
    return applyBigQueryT0Overlay(
      {
        ...cached.data,
        trueMarketMeanNowcastUsd: tmmRef,
        avivRatio: liveAviv,
      },
      bqRow?.data
    );
  }

  // Fetch 6 lightweight CDN static JSON files in smaller batches with extended timeout to avoid CDN drops
  const [tmmRaw, sthRaw, lthRaw] = await Promise.all([
    fetchBgStaticSeries('true_market_mean.json', 6500),
    fetchBgStaticSeries('sth_realized_price.json', 6500),
    fetchBgStaticSeries('lth_realized_price.json', 6500),
  ]);
  const [rpRaw, sthSoprRaw, profitRaw] = await Promise.all([
    fetchBgStaticSeries('realized_price.json', 6500),
    fetchBgStaticSeries('sth_sopr.json', 6500),
    fetchBgStaticSeries('profit_loss.json', 6500),
  ]);

  const tmmPt = extractLatestBgSeriesPoint(tmmRaw, 10000);
  let sthPt = extractLatestBgSeriesPoint(sthRaw, 10000);
  const lthPt = extractLatestBgSeriesPoint(lthRaw, 5000);
  const rpPt = extractLatestBgSeriesPoint(rpRaw, 5000);
  let sthSoprDelayed: boolean | null = null;
  let sthSoprPt = extractLatestBgSeriesPoint(sthSoprRaw, 0.3);
  let profitPt = extractLatestBgSeriesPoint(profitRaw, -1);
  if (profitPt && (profitPt.value < 0 || profitPt.value > 100)) profitPt = null;

  // Authenticated BGeometrics free-tier upgrade (strictly <= 1 refresh / 12h = <= 4 req/day vs 15/day cap)
  if (bgeometricsApiKey && db) {
    const authGate = await readD1EdgeCache<{ ts: number }>(db, 'bgeometrics_authed_gate_v1').catch(() => null);
    const due = !authGate || Date.now() - authGate.updatedAt >= 12 * 3600_000;
    if (due) {
      await writeD1EdgeCache(db, 'bgeometrics_authed_gate_v1', { ts: Date.now() }).catch(() => {});
      const [authSth, authSopr] = await Promise.all([
        fetchBgAuthedLatest('sth-realized-price', 'sthRealizedPrice', bgeometricsApiKey, 10000),
        fetchBgAuthedLatest('sth-sopr', 'sthSopr', bgeometricsApiKey, 0.3),
      ]);
      if (authSth && (!sthPt || authSth.date > sthPt.date)) sthPt = authSth;
      if (authSopr && (!sthSoprPt || authSopr.date > sthSoprPt.date)) { sthSoprPt = authSopr; sthSoprDelayed = authSopr.delayed; }
    }
  }
  if (!profitPt) {
    profitPt = await fetchBgSupplyProfitApiFallback(circulatingSupplyT1Btc, params.supplyDate);
  }

  if (!tmmPt) {
    const fallbackTmm = cached?.data?.trueMarketMeanUtxoUsd ?? lkg?.trueMarketMeanUtxoUsd ?? null;
    if (fallbackTmm) {
      const mergedSupplyPct = profitPt?.value ?? cached?.data?.supplyInProfitPct ?? lkg?.supplyInProfitPct ?? null;
      const mergedSupplyDate = profitPt?.date ?? cached?.data?.supplyInProfitDate ?? lkg?.supplyInProfitDate ?? null;
      return {
        ...(cached?.data ?? {
          source: 'd1_cached_cointime',
          fetchedAtUtc: nowIso,
          trueMarketMeanUtxoUsd: fallbackTmm,
          trueMarketMeanUtxoDate: lkg?.trueMarketMeanUtxoDate ?? null,
          trueMarketMeanNowcastUsd: fallbackTmm,
          avivRatio: null,
          sthRealizedPriceUtxoUsd: lkg?.sthRealizedPriceUtxoUsd ?? null,
          sthRealizedPriceDate: lkg?.sthRealizedPriceDate ?? null,
          lthRealizedPriceUtxoUsd: lkg?.lthRealizedPriceUtxoUsd ?? null,
          lthRealizedPriceDate: lkg?.lthRealizedPriceDate ?? null,
          realizedPriceUtxoUsd: lkg?.realizedPriceUtxoUsd ?? null,
          realizedPriceDate: lkg?.realizedPriceDate ?? null,
          sthSopr: lkg?.sthSopr ?? null,
          sthSoprDate: lkg?.sthSoprDate ?? null,
          sthSoprIsLkg: true, sthSoprDelayed: lkg?.sthSoprDelayed ?? null,
          liveliness: null,
          livelinessDate: lkg?.trueMarketMeanUtxoDate ?? null,
          impliedThermoCapBillions: null,
          tmmAgeDays: null,
          lthAgeDays: null,
          sthAgeDays: null,
          sthStale: true,
          maxAgeDays: { tmm: 3, lth: 4, sth: 3 },
          excludedFromGate: ['sth_realized_price', 'sth_sopr'],
          freshnessBreakdown: {
            tmmStatus: 'DELAYED',
            lthStatus: lkg?.lthRealizedPriceUtxoUsd ? 'T-2_LIVE' : 'UNAVAILABLE',
            sthStatus: lkg?.sthRealizedPriceUtxoUsd ? 'T-7_FREE_TIER' : 'UNAVAILABLE',
          },
          isT7DelayedAnchor: false,
          methodologyVi: `Sử dụng bản ghi BGeometrics hợp lệ gần nhất trong D1 (${lkg?.updatedAtUtc?.slice(0, 10) || 'D1 LKG'}).`,
          methodologyEn: `Serving D1 Last-Known-Good BGeometrics snapshot (${lkg?.updatedAtUtc?.slice(0, 10) || 'D1 LKG'}).`,
        }),
        source: 'd1_cached_cointime',
        supplyInProfitPct: mergedSupplyPct,
        supplyInProfitDate: mergedSupplyDate,
        supplyInProfitIsLkg: !profitPt && mergedSupplyPct != null,
        avivRatio:
          spotPriceUsd > 1000 && fallbackTmm > 1000
            ? Number((spotPriceUsd / fallbackTmm).toFixed(2))
            : cached?.data?.avivRatio ?? null,
      };
    }

    return {
      source: 'unavailable',
      fetchedAtUtc: nowIso,
      trueMarketMeanUtxoUsd: null,
      trueMarketMeanUtxoDate: null,
      trueMarketMeanNowcastUsd: null,
      avivRatio: null,
      sthRealizedPriceUtxoUsd: null,
      sthRealizedPriceDate: null,
      lthRealizedPriceUtxoUsd: null,
      lthRealizedPriceDate: null,
      realizedPriceUtxoUsd: null,
      realizedPriceDate: null,
      sthSopr: null,
      sthSoprDate: null,
      supplyInProfitPct: profitPt?.value ?? lkg?.supplyInProfitPct ?? null,
      supplyInProfitDate: profitPt?.date ?? lkg?.supplyInProfitDate ?? null,
      supplyInProfitIsLkg: !profitPt && lkg?.supplyInProfitPct != null,
      liveliness: null,
      livelinessDate: null,
      impliedThermoCapBillions: null,
      tmmAgeDays: null,
      lthAgeDays: null,
      sthAgeDays: null,
      sthStale: true,
      maxAgeDays: { tmm: 3, lth: 4, sth: 3 },
      excludedFromGate: ['sth_realized_price', 'sth_sopr'],
      freshnessBreakdown: {
        tmmStatus: 'UNAVAILABLE',
        lthStatus: 'UNAVAILABLE',
        sthStatus: 'UNAVAILABLE',
      },
      isT7DelayedAnchor: false,
      methodologyVi: 'Nguồn BGeometrics UTXO CDN tạm thời gián đoạn.',
      methodologyEn: 'BGeometrics UTXO CDN feed temporarily unreachable.',
    };
  }

  const cleanTmm = Math.round(tmmPt.value);
  const freshSth = sthPt ? Math.round(sthPt.value) : null;
  const freshLth = lthPt ? Math.round(lthPt.value) : null;
  const freshRp = rpPt ? Math.round(rpPt.value) : null;
  const freshSthSopr = sthSoprPt ? Number(sthSoprPt.value.toFixed(4)) : null;
  const freshProfitPct = profitPt ? Number(profitPt.value.toFixed(2)) : null;

  // Preserve Last-Known-Good fields per metric so partial CDN hiccups NEVER wipe existing D1 values to null
  const cleanSth = freshSth ?? lkg?.sthRealizedPriceUtxoUsd ?? cached?.data?.sthRealizedPriceUtxoUsd ?? null;
  const cleanSthDate = freshSth != null ? sthPt!.date : (lkg?.sthRealizedPriceDate ?? cached?.data?.sthRealizedPriceDate ?? null);
  const cleanLth = freshLth ?? lkg?.lthRealizedPriceUtxoUsd ?? cached?.data?.lthRealizedPriceUtxoUsd ?? null;
  const cleanLthDate = freshLth != null ? lthPt!.date : (lkg?.lthRealizedPriceDate ?? cached?.data?.lthRealizedPriceDate ?? null);
  const cleanRp = freshRp ?? lkg?.realizedPriceUtxoUsd ?? cached?.data?.realizedPriceUtxoUsd ?? null;
  const cleanRpDate = freshRp != null ? rpPt!.date : (lkg?.realizedPriceDate ?? cached?.data?.realizedPriceDate ?? null);
  const cleanSthSopr = freshSthSopr ?? lkg?.sthSopr ?? cached?.data?.sthSopr ?? null;
  const priorSopr = lkg?.sthSopr != null ? lkg : cached?.data;
  const cleanSthSoprDate = freshSthSopr != null ? sthSoprPt!.date : priorSopr?.sthSoprDate ?? null;
  if (freshSthSopr == null) sthSoprDelayed = priorSopr?.sthSoprDelayed ?? null;
  const cleanProfitPct = freshProfitPct ?? lkg?.supplyInProfitPct ?? cached?.data?.supplyInProfitPct ?? null;
  const cleanProfitDate = freshProfitPct != null ? profitPt!.date : (lkg?.supplyInProfitDate ?? cached?.data?.supplyInProfitDate ?? null);
  const supplyInProfitIsLkg = freshProfitPct == null && cleanProfitPct != null;

  if (!bypassCache && db) {
    const nextLkg: BgeometricsLkgFields = {
      ...(lkg || {}),
      trueMarketMeanUtxoUsd: cleanTmm,
      trueMarketMeanUtxoDate: tmmPt.date,
      ...(cleanSth != null ? { sthRealizedPriceUtxoUsd: cleanSth, sthRealizedPriceDate: cleanSthDate || undefined } : {}),
      ...(cleanLth != null ? { lthRealizedPriceUtxoUsd: cleanLth, lthRealizedPriceDate: cleanLthDate || undefined } : {}),
      ...(cleanRp != null ? { realizedPriceUtxoUsd: cleanRp, realizedPriceDate: cleanRpDate || undefined } : {}),
      ...(cleanSthSopr != null ? { sthSopr: cleanSthSopr, sthSoprDelayed, sthSoprDate: cleanSthSoprDate || undefined } : {}),
      ...(cleanProfitPct != null ? { supplyInProfitPct: cleanProfitPct, supplyInProfitDate: cleanProfitDate || undefined } : {}),
      updatedAtUtc: nowIso,
    };
    await writeD1EdgeCache(db, BGEOMETRICS_LKG_KEY, nextLkg).catch(() => {});
  }
  const liveAviv =
    spotPriceUsd > 1000 && cleanTmm > 1000 ? Number((spotPriceUsd / cleanTmm).toFixed(2)) : null;

  // Derive implied active supply ratio (RealizedCap / (SplyCur * TMM)) when CoinMetrics T-1 is available
  let impliedActiveRatio: number | null = null;
  if (
    realizedCapT1Usd &&
    realizedCapT1Usd > 1e11 &&
    circulatingSupplyT1Btc &&
    circulatingSupplyT1Btc > 15_000_000
  ) {
    const ratio = realizedCapT1Usd / (circulatingSupplyT1Btc * cleanTmm);
    if (Number.isFinite(ratio) && ratio > 0.3 && ratio < 0.99) {
      impliedActiveRatio = Number(ratio.toFixed(4));
    }
  }

  // True Market Mean from charts.bgeometrics.com/files/true_market_mean.json is T-1 Live (not T-7 delayed!)
  // Distinguish T-1 Live TMM age, T-2 LTH age, and T-7 Free Tier STH age explicitly
  const ageDays = Math.max(0, Math.round((Date.now() - Date.parse(`${tmmPt.date}T00:00:00Z`)) / 86400_000));
  const lthAgeDays = cleanLthDate
    ? Math.max(0, Math.round((Date.now() - Date.parse(`${cleanLthDate}T00:00:00Z`)) / 86400_000))
    : null;
  const sthAgeDays = cleanSthDate
    ? Math.max(0, Math.round((Date.now() - Date.parse(`${cleanSthDate}T00:00:00Z`)) / 86400_000))
    : null;
  const sthStale = sthAgeDays == null || sthAgeDays > 3;
  const excludedFromGate: string[] = [];
  if (sthStale) excludedFromGate.push('sth_realized_price');
  const soprAge = Date.now() - Date.parse(cleanSthSoprDate ?? '');
  if (freshSthSopr == null || sthSoprDelayed !== false || !(soprAge >= 0 && soprAge <= 3 * 86400_000)) {
    excludedFromGate.push('sth_sopr');
  }
  const isT7Delayed = ageDays > 3;

  const payload: CointimeUtxoPayload = {
    source: 'bgeometrics_cointime_cdn',
    fetchedAtUtc: nowIso,
    trueMarketMeanUtxoUsd: cleanTmm,
    trueMarketMeanUtxoDate: tmmPt.date,
    trueMarketMeanNowcastUsd: cleanTmm,
    avivRatio: liveAviv,
    sthRealizedPriceUtxoUsd: cleanSth,
    sthIsLkg: freshSth == null, lthIsLkg: freshLth == null, rpIsLkg: freshRp == null,
    sthRealizedPriceDate: cleanSthDate,
    lthRealizedPriceUtxoUsd: cleanLth,
    lthRealizedPriceDate: cleanLthDate,
    realizedPriceUtxoUsd: cleanRp,
    realizedPriceDate: cleanRpDate,
    sthSopr: cleanSthSopr,
    sthSoprDate: cleanSthSoprDate,
    sthSoprDelayed, sthSoprIsLkg: freshSthSopr == null,
    supplyInProfitPct: cleanProfitPct,
    supplyInProfitDate: cleanProfitDate,
    supplyInProfitIsLkg,
    liveliness: impliedActiveRatio,
    livelinessDate: tmmPt.date,
    impliedThermoCapBillions: null,
    tmmAgeDays: ageDays,
    lthAgeDays,
    sthAgeDays,
    sthStale,
    maxAgeDays: { tmm: 3, lth: 4, sth: 3 },
    excludedFromGate,
    freshnessBreakdown: {
      tmmStatus: ageDays <= 2 ? 'T-1_LIVE' : 'DELAYED',
      lthStatus: lthAgeDays !== null ? (lthAgeDays <= 3 ? 'T-2_LIVE' : 'DELAYED') : 'UNAVAILABLE',
      sthStatus: cleanSth !== null ? 'T-7_FREE_TIER' : 'UNAVAILABLE',
    },
    isT7DelayedAnchor: isT7Delayed,
    methodologyVi: `Dữ liệu UTXO thật từ BGeometrics Open CDN (0 USD/tháng, cache D1 6 giờ + LKG): True Market Mean T-1 Live = $${cleanTmm.toLocaleString()} (${tmmPt.date}), LTH = ${cleanLth ? `$${cleanLth.toLocaleString()}` : 'N/A'} (${cleanLthDate || 'T-2'}), STH = ${cleanSth ? `$${cleanSth.toLocaleString()}` : 'N/A'} (${cleanSthDate || 'T-7'}), Supply in Profit = ${cleanProfitPct != null ? `${cleanProfitPct}%` : 'N/A'}${cleanProfitDate ? ` (${cleanProfitDate})` : ''}.`,
    methodologyEn: `Verified Bitcoin UTXO cohorts via BGeometrics Open CDN ($0/mo, 6h D1 cache + LKG): T-1 Live True Market Mean $${cleanTmm.toLocaleString()} (${tmmPt.date}), LTH ${cleanLth ? `$${cleanLth.toLocaleString()}` : 'N/A'} (${cleanLthDate || 'T-2'}), STH ${cleanSth ? `$${cleanSth.toLocaleString()}` : 'N/A'} (${cleanSthDate || 'T-7'}), Supply in Profit ${cleanProfitPct != null ? `${cleanProfitPct}%` : 'N/A'}${cleanProfitDate ? ` (${cleanProfitDate})` : ''}.`,
  };

  if (!bypassCache) {
    await writeD1EdgeCache(db, COINTIME_CACHE_KEY, payload);
  }
  return applyBigQueryT0Overlay(payload, bqRow?.data);
}

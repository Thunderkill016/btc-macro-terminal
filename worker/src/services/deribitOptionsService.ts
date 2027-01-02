import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { fetchDeribitJson, isDeribitInCooldown } from './deribitRateGuard';
import { fetchJsonSafe } from './edgeHttpHelpers';

export interface LiveDeribitOptionsSnapshot {
  dvolIndex: number;
  dvolObserved?: boolean;
  dvolBarStartMs?: number;
  atmObserved?: boolean;
  skewObserved?: boolean;
  totalContracts: number;
  totalOpenInterestBtc: number;
  totalOpenInterestUsd: number;
  callOpenInterestBtc: number;
  putOpenInterestBtc: number;
  putCallOiRatio: number;
  putCallVolRatio: number;
  maxPainStrikeUsd: number;
  nearestExpiryLabel?: string;
  putCall25DeltaSkewPct: number;
  skewTenorLabel?: string;
  avgAtmIvPct: number;
  atmIv7dPct?: number | null;
  ivTermSlope7d30dPct?: number | null;
  butterfly25dPct?: number | null;
  termStructureRegime?: 'INVERTED_STRESS' | 'FLAT' | 'CONTANGO' | 'UNAVAILABLE';
  source: 'deribit_public_v2' | 'okx_options_v5' | 'd1_cached_options' | 'fallback_model';
  fetchedAtUtc: string;
}


export interface DeribitBookItem {
  instrument_name?: string;
  open_interest?: number;
  volume?: number;
  mark_iv?: number;
  underlying_price?: number;
}

export interface OkxOptSummaryRow {
  instId?: string;
  markVol?: string;
  fwdPx?: string;
}

export interface OkxOptOiRow {
  instId?: string;
  oiCcy?: string;
  oi?: string;
}

const OKX_MONTH_CODES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * Converts OKX Public Option Summary + Option Open Interest rows into Deribit-compatible
 * option book items so `parseDeribitOptionBooks` computes Skew, Max Pain & Term Structure cleanly
 * even when Deribit endpoints throttle or block Cloudflare Edge IPs.
 */
export function convertOkxOptionsToBookItems(
  summaryRows: OkxOptSummaryRow[],
  oiRows: OkxOptOiRow[],
  spotPriceFallback: number
): DeribitBookItem[] {
  if (!Array.isArray(summaryRows) || summaryRows.length === 0) return [];
  const oiMap = new Map<string, number>();
  for (const r of oiRows || []) {
    if (!r?.instId) continue;
    const normalizedId = r.instId.replace('BTC-USD_UM-', 'BTC-USD-');
    const ccy = Number(r.oiCcy);
    if (Number.isFinite(ccy) && ccy > 0) {
      oiMap.set(normalizedId, (oiMap.get(normalizedId) || 0) + ccy);
    }
  }

  const out: DeribitBookItem[] = [];
  for (const row of summaryRows) {
    const rawId = row?.instId || '';
    const match = /^BTC-USD(?:_UM)?-(\d{6})-(\d+)-([CP])$/i.exec(rawId);
    if (!match) continue;
    const yymmdd = match[1];
    const yy = yymmdd.slice(0, 2);
    const mmIdx = Number(yymmdd.slice(2, 4)) - 1;
    const dd = Number(yymmdd.slice(4, 6));
    const mon = OKX_MONTH_CODES[mmIdx];
    if (!mon || !Number.isFinite(dd) || dd < 1 || dd > 31) continue;

    const strike = Number(match[2]);
    const cp = match[3].toUpperCase();
    const deribitName = `BTC-${dd}${mon}${yy}-${strike}-${cp}`;

    const normalizedId = rawId.replace('BTC-USD_UM-', 'BTC-USD-');
    const oiCcy = oiMap.get(normalizedId) ?? 0;
    const markVolDec = Number(row.markVol);
    const markIv = Number.isFinite(markVolDec) && markVolDec > 0.05 && markVolDec < 3 ? markVolDec * 100 : 0;
    const fwd = Number(row.fwdPx);
    const underlyingPrice = Number.isFinite(fwd) && fwd > 1000 ? fwd : spotPriceFallback;

    if (oiCcy <= 0 && markIv <= 0) continue;
    out.push({
      instrument_name: deribitName,
      open_interest: oiCcy,
      volume: 0,
      mark_iv: markIv,
      underlying_price: underlyingPrice,
    });
  }
  return out;
}

async function fetchOkxPublicOptionsFallback(
  spotPriceFallback: number
): Promise<LiveDeribitOptionsSnapshot | null> {
  const [summaryRes, oiRes] = await Promise.all([
    fetchJsonSafe<{ data?: OkxOptSummaryRow[] }>(
      'https://www.okx.com/api/v5/public/opt-summary?uly=BTC-USD',
      5500
    ),
    fetchJsonSafe<{ data?: OkxOptOiRow[] }>(
      'https://www.okx.com/api/v5/public/open-interest?instType=OPTION&uly=BTC-USD',
      4500
    ),
  ]);
  const summaryRows = summaryRes?.data || [];
  const oiRows = oiRes?.data || [];
  const bookItems = convertOkxOptionsToBookItems(summaryRows, oiRows, spotPriceFallback);
  if (bookItems.length === 0) return null;

  const initialParsed = parseDeribitOptionBooks(bookItems, spotPriceFallback, 55);
  const proxyDvol =
    Number.isFinite(initialParsed.avgAtmIvPct) && initialParsed.avgAtmIvPct > 5 && initialParsed.avgAtmIvPct < 200
      ? Number(initialParsed.avgAtmIvPct.toFixed(2))
      : 55;
  const parsed = parseDeribitOptionBooks(bookItems, spotPriceFallback, proxyDvol);
  return {
    ...parsed,
    dvolIndex: proxyDvol,
    source: 'okx_options_v5',
    fetchedAtUtc: new Date().toISOString(),
  };
}

const DERIBIT_MONTHS: Record<string, number> = {
  JAN: 0,
  FEB: 1,
  MAR: 2,
  APR: 3,
  MAY: 4,
  JUN: 5,
  JUL: 6,
  AUG: 7,
  SEP: 8,
  OCT: 9,
  NOV: 10,
  DEC: 11,
};

/**
 * Parses Deribit expiry code (e.g., `27NOV26` or `5DEC26`) into UTC epoch ms (08:00 UTC settlement).
 */
export function parseDeribitExpiryMs(expiryCode: string): number | null {
  const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/i.exec((expiryCode || '').trim());
  if (!m) return null;
  const day = Number(m[1]);
  const month = DERIBIT_MONTHS[m[2].toUpperCase()];
  const year = 2000 + Number(m[3]);
  if (!Number.isFinite(day) || month === undefined || !Number.isFinite(year)) return null;
  return Date.UTC(year, month, day, 8, 0, 0);
}

/**
 * Computes institutional BTC options metrics directly from Deribit public v2 option book:
 * - Constant-Maturity 30D 25-Delta Skew (filtering 20..45 DTE contracts with Black-76 sqrt(T) delta moneyness)
 * - Nearest-Major-Expiry Max Pain (never mixing 0DTE with 1-year maturities)
 */
export function parseDeribitOptionBooks(
  books: DeribitBookItem[],
  spotPriceFallback: number,
  dvolIndex: number,
  nowMs = Date.now()
): Omit<LiveDeribitOptionsSnapshot, 'source' | 'fetchedAtUtc'> {
  if (!Array.isArray(books) || books.length === 0) {
    return {
      dvolIndex,
      totalContracts: 0,
      totalOpenInterestBtc: 0,
      totalOpenInterestUsd: 0,
      callOpenInterestBtc: 0,
      putOpenInterestBtc: 0,
      putCallOiRatio: 0.62,
      putCallVolRatio: 0.68,
      maxPainStrikeUsd: Math.round(spotPriceFallback / 1000) * 1000,
      nearestExpiryLabel: 'N/A',
      putCall25DeltaSkewPct: 2.1,
      skewTenorLabel: '30D_CM_25D',
      avgAtmIvPct: dvolIndex,
      atmIv7dPct: null,
      ivTermSlope7d30dPct: null,
      butterfly25dPct: null,
      termStructureRegime: 'UNAVAILABLE',
    };
  }

  let callOi = 0;
  let putOi = 0;
  let callVol = 0;
  let putVol = 0;
  let underlyingSum = 0;
  let underlyingCount = 0;

  const globalStrikeMap = new Map<number, { callOi: number; putOi: number }>();
  const expiryGroups = new Map<
    string,
    {
      dteDays: number;
      totalOi: number;
      strikes: Map<number, { callOi: number; putOi: number }>;
    }
  >();

  interface ParsedContract {
    expiryCode: string;
    dteDays: number | null;
    strike: number;
    optionType: 'C' | 'P';
    oi: number;
    markIv: number;
  }
  const parsedContracts: ParsedContract[] = [];

  for (const item of books) {
    const name = item.instrument_name || '';
    const parts = name.split('-');
    if (parts.length < 4) continue;
    const expiryCode = parts[1].toUpperCase();
    const strike = Number(parts[2]);
    const optionType = parts[3];
    if (!Number.isFinite(strike) || (optionType !== 'C' && optionType !== 'P')) continue;

    const oi = Number(item.open_interest) || 0;
    const vol = Number(item.volume) || 0;
    const markIv = Number(item.mark_iv) || 0;
    const uPrice = Number(item.underlying_price) || 0;
    const expMs = parseDeribitExpiryMs(expiryCode);
    const dteDays = expMs !== null ? (expMs - nowMs) / 86400_000 : null;

    if (uPrice > 1000) {
      underlyingSum += uPrice;
      underlyingCount++;
    }

    const bucket = globalStrikeMap.get(strike) || { callOi: 0, putOi: 0 };
    if (optionType === 'C') {
      callOi += oi;
      callVol += vol;
      bucket.callOi += oi;
    } else {
      putOi += oi;
      putVol += vol;
      bucket.putOi += oi;
    }
    globalStrikeMap.set(strike, bucket);

    if (dteDays !== null && dteDays >= 0.25) {
      let grp = expiryGroups.get(expiryCode);
      if (!grp) {
        grp = { dteDays, totalOi: 0, strikes: new Map() };
        expiryGroups.set(expiryCode, grp);
      }
      grp.totalOi += oi;
      const eb = grp.strikes.get(strike) || { callOi: 0, putOi: 0 };
      if (optionType === 'C') eb.callOi += oi;
      else eb.putOi += oi;
      grp.strikes.set(strike, eb);
    }

    if (markIv > 5 && markIv < 250 && oi >= 1) {
      parsedContracts.push({ expiryCode, dteDays, strike, optionType, oi, markIv });
    }
  }

  const refSpot = underlyingCount > 0 ? underlyingSum / underlyingCount : spotPriceFallback;

  // 1. Constant-Maturity 30D 25-Delta Skew & 30D ATM IV (prefer 20..45 DTE, fallback 10..75 DTE, then all)
  const sigmaAnn = Math.max(0.25, Math.min(1.5, dvolIndex / 100));
  const computeSkewForBand = (minDte: number, maxDte: number) => {
    const putIvs: number[] = [];
    const callIvs: number[] = [];
    const atmIvs: number[] = [];
    for (const c of parsedContracts) {
      if (c.dteDays === null || c.dteDays < minDte || c.dteDays > maxDte) continue;
      const tYears = Math.max(1 / 365, c.dteDays / 365);
      // Black-76 log-moneyness Z = ln(K / F) / (sigma * sqrt(T)); 25-delta corresponds to |Z| ~ 0.6745
      const zMoneyness = Math.log(c.strike / Math.max(1000, refSpot)) / (sigmaAnn * Math.sqrt(tYears));
      if (Math.abs(zMoneyness) <= 0.22) {
        atmIvs.push(c.markIv);
      } else if (c.optionType === 'P' && zMoneyness >= -1.05 && zMoneyness <= -0.35) {
        putIvs.push(c.markIv);
      } else if (c.optionType === 'C' && zMoneyness >= 0.35 && zMoneyness <= 1.05) {
        callIvs.push(c.markIv);
      }
    }
    return { putIvs, callIvs, atmIvs };
  };

  let skewBand = computeSkewForBand(20, 45);
  let skewTenorLabel = '30D_CM_25D';
  if (skewBand.putIvs.length === 0 || skewBand.callIvs.length === 0) {
    skewBand = computeSkewForBand(10, 75);
    skewTenorLabel = '10_75D_CM_25D';
  }
  if (skewBand.putIvs.length === 0 || skewBand.callIvs.length === 0) {
    // Fallback for synthetic/test option books without real future expiry timestamps
    const putIvs: number[] = [];
    const callIvs: number[] = [];
    const atmIvs: number[] = [];
    for (const c of parsedContracts) {
      const m = c.strike / Math.max(1000, refSpot);
      if (m >= 0.96 && m <= 1.04) atmIvs.push(c.markIv);
      else if (c.optionType === 'P' && m >= 0.82 && m < 0.96) putIvs.push(c.markIv);
      else if (c.optionType === 'C' && m > 1.04 && m <= 1.18) callIvs.push(c.markIv);
    }
    skewBand = { putIvs, callIvs, atmIvs };
    skewTenorLabel = 'ALL_EXPIRY_FALLBACK';
  }

  // 2. Nearest-Major-Expiry Max Pain (choose nearest settlement >= 2 DTE with highest OI within 45 days; fallback to global)
  const majorExpiries = Array.from(expiryGroups.entries())
    .filter(([, g]) => g.dteDays >= 2 && g.dteDays <= 45 && g.totalOi > 0)
    .sort((a, b) => b[1].totalOi - a[1].totalOi);
  const nearestAnyExpiry = Array.from(expiryGroups.entries())
    .filter(([, g]) => g.totalOi > 0)
    .sort((a, b) => a[1].dteDays - b[1].dteDays);

  const selectedExpiry = majorExpiries[0] ?? nearestAnyExpiry[0] ?? null;
  const maxPainStrikeMap = selectedExpiry ? selectedExpiry[1].strikes : globalStrikeMap;
  const nearestExpiryLabel = selectedExpiry ? selectedExpiry[0] : 'ALL_EXPIRIES';

  const candidateStrikes = Array.from(maxPainStrikeMap.entries())
    .sort((a, b) => b[1].callOi + b[1].putOi - (a[1].callOi + a[1].putOi))
    .slice(0, 60)
    .map(([strike]) => strike);

  let maxPainStrikeUsd = Math.round(refSpot / 1000) * 1000;
  let minPayout = Number.POSITIVE_INFINITY;

  for (const candidate of candidateStrikes) {
    let payout = 0;
    for (const [k, { callOi: cOi, putOi: pOi }] of maxPainStrikeMap.entries()) {
      if (candidate > k) payout += cOi * (candidate - k);
      if (candidate < k) payout += pOi * (k - candidate);
    }
    if (payout < minPayout) {
      minPayout = payout;
      maxPainStrikeUsd = candidate;
    }
  }

  const avg = (arr: number[], fb: number) =>
    arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : fb;

  const avgOtmPutIv = avg(skewBand.putIvs, dvolIndex + 2);
  const avgOtmCallIv = avg(skewBand.callIvs, dvolIndex);
  const avgAtmIvPct = Number(avg(skewBand.atmIvs, dvolIndex).toFixed(2));
  const totalOpenInterestBtc = Number((callOi + putOi).toFixed(1));

  // Zero-extra-fetch Term Structure (7D vs 30D ATM IV) & 25-Delta Wing Butterfly (kurtosis premium)
  const band7d = computeSkewForBand(3, 12);
  const atmIv7dPct =
    band7d.atmIvs.length >= 1 ? Number(avg(band7d.atmIvs, 0).toFixed(2)) : null;
  const ivTermSlope7d30dPct =
    atmIv7dPct !== null ? Number((atmIv7dPct - avgAtmIvPct).toFixed(2)) : null;
  const butterfly25dPct =
    skewBand.putIvs.length > 0 && skewBand.callIvs.length > 0 && skewBand.atmIvs.length > 0
      ? Number((0.5 * (avgOtmPutIv + avgOtmCallIv) - avgAtmIvPct).toFixed(2))
      : null;
  const termStructureRegime: LiveDeribitOptionsSnapshot['termStructureRegime'] =
    ivTermSlope7d30dPct === null
      ? 'UNAVAILABLE'
      : ivTermSlope7d30dPct >= 2.0
      ? 'INVERTED_STRESS'
      : ivTermSlope7d30dPct <= -1.5
      ? 'CONTANGO'
      : 'FLAT';

  return {
    dvolIndex: Number(dvolIndex.toFixed(2)),
    atmObserved: skewBand.atmIvs.length > 0 && skewTenorLabel === '30D_CM_25D',
    skewObserved: skewBand.putIvs.length > 0 && skewBand.callIvs.length > 0 && skewTenorLabel === '30D_CM_25D',
    totalContracts: books.length,
    totalOpenInterestBtc,
    totalOpenInterestUsd: Math.round(totalOpenInterestBtc * refSpot),
    callOpenInterestBtc: Number(callOi.toFixed(1)),
    putOpenInterestBtc: Number(putOi.toFixed(1)),
    putCallOiRatio: callOi > 0 ? Number((putOi / callOi).toFixed(3)) : 0.62,
    putCallVolRatio: callVol > 0 ? Number((putVol / callVol).toFixed(3)) : 0.68,
    maxPainStrikeUsd,
    nearestExpiryLabel,
    putCall25DeltaSkewPct: Number((avgOtmPutIv - avgOtmCallIv).toFixed(2)),
    skewTenorLabel,
    avgAtmIvPct,
    atmIv7dPct,
    ivTermSlope7d30dPct,
    butterfly25dPct,
    termStructureRegime,
  };
}


export async function fetchLiveDeribitOptionsSurface(
  spotPriceFallback = 75900,
  db?: D1Database
): Promise<LiveDeribitOptionsSnapshot> {
  const endTs = Date.now();
  const startTs = endTs - 24 * 60 * 60 * 1000;
  // Single-attempt probes keep outbound subrequests minimal under Cloudflare's 50-subrequest limit
  const deribitCoolingDown = await isDeribitInCooldown(db, endTs);
  const [booksRes, dvolRes] = deribitCoolingDown
    ? [null, null]
    : await Promise.all([
        fetchDeribitJson<{ result?: DeribitBookItem[] }>(
          'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option',
          2800,
          db
        ),
        fetchDeribitJson<{ result?: { data?: number[][] } }>(
          `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${startTs}&end_timestamp=${endTs}&resolution=3600`,
          2500,
          db
        ),
      ]);

  // Used inside the option parser only. An observed DVOL requires a dated API bar.
  let dvolIndex = 40.5;
  let dvolBarStartMs: number | undefined;
  const dvolData = dvolRes?.result?.data;
  if (Array.isArray(dvolData) && dvolData.length > 0) {
    const close = Number(dvolData[dvolData.length - 1]?.[4]);
    const start = dvolData[dvolData.length - 1]?.[0];
    if (Number.isFinite(close) && close > 5 && close < 200 &&
        Number.isFinite(start) && start >= startTs && start <= endTs) {
      dvolBarStartMs = start;
      dvolIndex = close;
    }
  }

  const books = booksRes?.result || [];
  if (books.length > 0) {
    const parsed = parseDeribitOptionBooks(books, spotPriceFallback, dvolIndex);
    if (parsed.totalOpenInterestBtc > 0) {
      const liveSnap: LiveDeribitOptionsSnapshot = {
        ...parsed,
        source: 'deribit_public_v2',
        dvolObserved: dvolBarStartMs != null,
        dvolBarStartMs,
        fetchedAtUtc: new Date().toISOString(),
      };
      if (db) {
        await writeD1EdgeCache(db, 'deribit_options_fallback_v1', liveSnap).catch(() => {});
      }
      return liveSnap;
    }
  }

  // Secondary live options venue fallback: OKX BTC-USD Options Surface (geo-unrestricted from US Edge)
  const okxOptionsSnap = await fetchOkxPublicOptionsFallback(spotPriceFallback);
  if (okxOptionsSnap && okxOptionsSnap.totalOpenInterestBtc > 0) {
    if (db) {
      await writeD1EdgeCache(db, 'deribit_options_fallback_v1', okxOptionsSnap).catch(() => {});
    }
    return okxOptionsSnap;
  }

  // Fallback to D1 6-hour cache preserving its latest valid non-zero fetchedAtUtc snapshot
  if (db) {
    const cached = await readD1EdgeCache<LiveDeribitOptionsSnapshot>(
      db,
      'deribit_options_fallback_v1'
    ).catch(() => null);
    if (
      cached &&
      cached.data &&
      (cached.data.totalOpenInterestBtc ?? 0) > 0 &&
      (cached.data.source === 'deribit_public_v2' ||
        cached.data.source === 'okx_options_v5' ||
        cached.data.source === 'd1_cached_options') &&
      Date.now() - cached.updatedAt <= 6 * 3600_000
    ) {
      return {
        ...cached.data,
        source: 'd1_cached_options',
      };
    }
  }

  const parsed = parseDeribitOptionBooks([], spotPriceFallback, dvolIndex);
  return {
    ...parsed,
    source: 'fallback_model',
    fetchedAtUtc: new Date().toISOString(),
  };
}


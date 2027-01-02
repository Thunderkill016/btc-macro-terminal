import { convertOkxOptionsToBookItems, type OkxOptOiRow, type OkxOptSummaryRow } from './deribitOptionsService';
import { isDeribitInCooldown, markDeribitRateLimited } from './deribitRateGuard';
import { fetchJsonSafe } from './edgeHttpHelpers';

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
  mode?: 'SHADOW_ONLY';
  oiDelayHours?: number;
  callWallUsd?: number | null;
  putWallUsd?: number | null;
  maxPainUsd?: number | null;
  skew25d?: number | null;
  gammaFlipUsd?: number | null;
  netGexUsd?: number | null;
  gammaRegime?: 'POSITIVE_DAMPENING' | 'NEGATIVE_AMPLIFYING' | 'NEUTRAL';
  distToFlipPct?: number | null;
  avgAtmIvPct?: number | null;
  skew25dPct?: number | null;
  expiries: { expiry: string; totalOiBtc: number }[];
  byExpiry?: Record<string, OptionsStrikeView>;
}

const SQRT_2PI = Math.sqrt(2 * Math.PI);

function stdNormalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

export function computeBackendGexFlip(
  buckets: Array<{ strike: number; callOiBtc: number; putOiBtc: number }>,
  spotUsd: number,
  atmIvPct = 55,
  daysToExpiry = 14
): {
  gammaFlipUsd: number | null;
  netGexUsd: number | null;
  gammaRegime: 'POSITIVE_DAMPENING' | 'NEGATIVE_AMPLIFYING' | 'NEUTRAL';
  distToFlipPct: number | null;
} {
  const S0 = Number(spotUsd);
  const sigma = Math.max(0.15, Math.min(2.5, (Number(atmIvPct) || 55) / 100));
  const T = Math.max(1 / 365, (Number(daysToExpiry) || 14) / 365);
  const sqrtT = Math.sqrt(T);
  const valid = (Array.isArray(buckets) ? buckets : []).filter(
    (b) => Number(b?.strike) > 0 && (Number(b?.callOiBtc) > 0 || Number(b?.putOiBtc) > 0)
  );
  if (!(S0 > 100) || valid.length < 3) {
    return { gammaFlipUsd: null, netGexUsd: null, gammaRegime: 'NEUTRAL', distToFlipPct: null };
  }
  const netGexAt = (S: number) => {
    let net = 0;
    for (const b of valid) {
      const K = Number(b.strike);
      const d1 = (Math.log(S / K) + 0.5 * sigma * sigma * T) / (sigma * sqrtT);
      const gamma = stdNormalPdf(d1) / (S * sigma * sqrtT);
      net += (Number(b.callOiBtc || 0) - Number(b.putOiBtc || 0)) * gamma * S * S * 0.01;
    }
    return net;
  };
  const spotGex = netGexAt(S0);
  const lo = S0 * 0.65;
  const hi = S0 * 1.35;
  const steps = 140;
  let flip: number | null = null;
  let bestDist = Infinity;
  let prevS = lo;
  let prevG = netGexAt(lo);
  for (let i = 1; i <= steps; i++) {
    const s = lo + ((hi - lo) * i) / steps;
    const g = netGexAt(s);
    if ((prevG <= 0 && g >= 0) || (prevG >= 0 && g <= 0)) {
      const frac = Math.abs(g - prevG) > 1e-12 ? Math.abs(prevG) / Math.abs(g - prevG) : 0.5;
      const cand = prevS + frac * (s - prevS);
      const dist = Math.abs(cand - S0);
      if (dist < bestDist) {
        bestDist = dist;
        flip = cand;
      }
    }
    prevS = s;
    prevG = g;
  }
  const gammaRegime: 'POSITIVE_DAMPENING' | 'NEGATIVE_AMPLIFYING' | 'NEUTRAL' =
    spotGex > 0 ? 'POSITIVE_DAMPENING' : spotGex < 0 ? 'NEGATIVE_AMPLIFYING' : 'NEUTRAL';
  const gammaFlipUsd = flip !== null && Number.isFinite(flip) ? Math.round(flip) : null;
  const distToFlipPct =
    gammaFlipUsd !== null && gammaFlipUsd > 0
      ? Number((((S0 - gammaFlipUsd) / gammaFlipUsd) * 100).toFixed(2))
      : null;
  return {
    gammaFlipUsd,
    netGexUsd: Number.isFinite(spotGex) ? Math.round(spotGex) : null,
    gammaRegime,
    distToFlipPct,
  };
}

const INST_RE = /^BTC-(\d{1,2}[A-Z]{3}\d{2})-(\d+)-([CP])$/;

export function computeMaxPain(buckets: StrikeOiBucket[]): number | null {
  if (!buckets.length) return null;
  let bestStrike = buckets[0].strike;
  let minPayout = Infinity;

  for (const cand of buckets) {
    const k = cand.strike;
    let totalPayout = 0;
    for (const b of buckets) {
      if (k > b.strike) totalPayout += (k - b.strike) * b.callOiBtc;
      if (k < b.strike) totalPayout += (b.strike - k) * b.putOiBtc;
    }
    if (totalPayout < minPayout) {
      minPayout = totalPayout;
      bestStrike = k;
    }
  }
  return bestStrike;
}

function buildSingleStrikeView(
  strikeMap: Map<number, { call: number; put: number }>,
  spotUsd: number,
  expiryFilter: string
): OptionsStrikeView {
  const allBuckets: StrikeOiBucket[] = [...strikeMap.entries()]
    .map(([strike, v]) => ({
      strike,
      callOiBtc: Number(v.call.toFixed(1)),
      putOiBtc: Number(v.put.toFixed(1)),
      totalOiBtc: Number((v.call + v.put).toFixed(1)),
      distFromSpotPct:
        spotUsd > 0 ? Number((((strike - spotUsd) / spotUsd) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => a.strike - b.strike);

  const totalCallOiBtc = Number(allBuckets.reduce((s, b) => s + b.callOiBtc, 0).toFixed(1));
  const totalPutOiBtc = Number(allBuckets.reduce((s, b) => s + b.putOiBtc, 0).toFixed(1));

  // Find Call Wall (> Spot) & Put Wall (< Spot), ignoring zero-OI ties
  const aboveSpotCalls = allBuckets.filter((b) => b.strike >= spotUsd && b.callOiBtc > 0);
  const belowSpotPuts = allBuckets.filter((b) => b.strike <= spotUsd && b.putOiBtc > 0);
  const topCall =
    [...aboveSpotCalls].sort((a, b) => b.callOiBtc - a.callOiBtc)[0] ??
    [...allBuckets].filter((b) => b.callOiBtc > 0).sort((a, b) => b.callOiBtc - a.callOiBtc)[0];
  const topPut =
    [...belowSpotPuts].sort((a, b) => b.putOiBtc - a.putOiBtc)[0] ??
    [...allBuckets].filter((b) => b.putOiBtc > 0).sort((a, b) => b.putOiBtc - a.putOiBtc)[0];

  const maxPainStrike = computeMaxPain(allBuckets);
  const pinnedStrikes = new Set<number>(
    [topCall?.strike, topPut?.strike, maxPainStrike].filter(
      (x): x is number => typeof x === 'number'
    )
  );

  // Filter within ±45% around Spot (keep up to 22 highest-OI buckets + pinned walls/Max Pain)
  const inBand = allBuckets.filter((b) => Math.abs(b.distFromSpotPct) <= 45);
  const basePool = inBand.length >= 6 ? inBand : allBuckets;
  const topVisibleMap = new Map<number, StrikeOiBucket>();
  for (const b of [...basePool].sort((a, b) => b.totalOiBtc - a.totalOiBtc).slice(0, 22)) {
    topVisibleMap.set(b.strike, b);
  }
  for (const strike of pinnedStrikes) {
    const pinned = allBuckets.find((b) => b.strike === strike);
    if (pinned) topVisibleMap.set(strike, pinned);
  }
  const visibleBuckets = [...topVisibleMap.values()].sort((a, b) => a.strike - b.strike);

  return {
    selectedExpiry: expiryFilter,
    callWall: topCall ? { strike: topCall.strike, oiBtc: topCall.callOiBtc } : null,
    putWall: topPut ? { strike: topPut.strike, oiBtc: topPut.putOiBtc } : null,
    maxPainStrike,
    totalCallOiBtc,
    totalPutOiBtc,
    putCallOiRatio: totalCallOiBtc > 0 ? Number((totalPutOiBtc / totalCallOiBtc).toFixed(2)) : 0,
    buckets: visibleBuckets,
  };
}

export function buildDeribitStrikeSummary(
  rows: Array<{ instrument_name?: string; open_interest?: number; underlying_price?: number; mark_iv?: number }>,
  expiryFilter = 'ALL',
  fallbackSpotUsd = 0,
  source: 'deribit_public_v2' | 'okx_options_v5' = 'deribit_public_v2'
): OptionsStrikeSummary {
  const expiryTotals = new Map<string, number>();
  const strikeMapByExpiry = new Map<string, Map<number, { call: number; put: number }>>();
  const selectedStrikeMap = new Map<number, { call: number; put: number }>();
  const atmIvs: number[] = [];
  const otmPutIvs: number[] = [];
  const otmCallIvs: number[] = [];
  const hasValidFallbackSpot = Number.isFinite(fallbackSpotUsd) && fallbackSpotUsd > 1000;
  let spotUsd = hasValidFallbackSpot ? fallbackSpotUsd : 0;
  let minUnderlyingPx = Infinity;

  for (const row of rows ?? []) {
    const oi = Number(row.open_interest ?? 0);
    if (!Number.isFinite(oi) || oi <= 0 || !row.instrument_name) continue;
    const m = row.instrument_name.match(INST_RE);
    if (!m) continue;
    const [, expiry, strikeStr, cp] = m;
    const strike = Number(strikeStr);
    // Avoid letting far-dated quarterly forward prices (fwdPx / underlying_price) overwrite live spot
    if (row.underlying_price && row.underlying_price > 1000 && row.underlying_price < minUnderlyingPx) {
      minUnderlyingPx = row.underlying_price;
    }

    expiryTotals.set(expiry, (expiryTotals.get(expiry) ?? 0) + oi);
    let expMap = strikeMapByExpiry.get(expiry);
    if (!expMap) {
      expMap = new Map();
      strikeMapByExpiry.set(expiry, expMap);
    }
    const expCur = expMap.get(strike) ?? { call: 0, put: 0 };
    if (cp === 'C') expCur.call += oi;
    else expCur.put += oi;
    expMap.set(strike, expCur);

    if (expiryFilter === 'ALL' || expiry === expiryFilter) {
      const selCur = selectedStrikeMap.get(strike) ?? { call: 0, put: 0 };
      if (cp === 'C') selCur.call += oi;
      else selCur.put += oi;
      selectedStrikeMap.set(strike, selCur);
    }

    const markIv = Number(row.mark_iv ?? 0);
    const refPx = row.underlying_price && row.underlying_price > 1000 ? row.underlying_price : spotUsd;
    if (refPx > 1000 && Number.isFinite(markIv) && markIv > 5 && markIv < 200) {
      const mny = strike / refPx;
      if (mny >= 0.92 && mny <= 1.08) atmIvs.push(markIv);
      if (cp === 'P' && mny >= 0.80 && mny <= 0.93) otmPutIvs.push(markIv);
      if (cp === 'C' && mny >= 1.07 && mny <= 1.20) otmCallIvs.push(markIv);
    }
  }

  if (!hasValidFallbackSpot && Number.isFinite(minUnderlyingPx)) {
    spotUsd = minUnderlyingPx;
  }

  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const avgAtmIv = avg(atmIvs);
  const avgAtmIvPct = avgAtmIv !== null ? Number(avgAtmIv.toFixed(2)) : 55;
  const avgPutIv = avg(otmPutIvs);
  const avgCallIv = avg(otmCallIvs);
  const skew25dPct =
    avgPutIv !== null && avgCallIv !== null ? Number((avgPutIv - avgCallIv).toFixed(2)) : null;

  const expiries = [...expiryTotals.entries()]
    .map(([expiry, totalOiBtc]) => ({ expiry, totalOiBtc: Number(totalOiBtc.toFixed(0)) }))
    .sort((a, b) => b.totalOiBtc - a.totalOiBtc)
    .slice(0, 6);

  const mainView = buildSingleStrikeView(selectedStrikeMap, spotUsd, expiryFilter);
  const fullGexBuckets = [...selectedStrikeMap.entries()].map(([strike, v]) => ({
    strike,
    callOiBtc: v.call,
    putOiBtc: v.put,
  }));
  const gex = computeBackendGexFlip(fullGexBuckets, spotUsd, avgAtmIvPct, 14);
  const byExpiry: Record<string, OptionsStrikeView> = {};
  if (expiryFilter === 'ALL') {
    for (const exp of expiries.slice(0, 4)) {
      const expMap = strikeMapByExpiry.get(exp.expiry);
      if (expMap) {
        byExpiry[exp.expiry] = buildSingleStrikeView(expMap, spotUsd, exp.expiry);
      }
    }
  }

  return {
    updatedAtUtc: new Date().toISOString(),
    spotUsd: Math.round(spotUsd),
    source,
    mode: 'SHADOW_ONLY',
    oiDelayHours: 8,
    callWallUsd: mainView.callWall?.strike ?? null,
    putWallUsd: mainView.putWall?.strike ?? null,
    maxPainUsd: mainView.maxPainStrike,
    skew25d: skew25dPct,
    gammaFlipUsd: gex.gammaFlipUsd,
    netGexUsd: gex.netGexUsd,
    gammaRegime: gex.gammaRegime,
    distToFlipPct: gex.distToFlipPct,
    avgAtmIvPct,
    skew25dPct,
    expiries,
    ...mainView,
    ...(expiryFilter === 'ALL' ? { byExpiry } : {}),
  };
}

export async function fetchDeribitStrikeWalls(
  expiryFilter = 'ALL',
  fallbackSpotUsd = 0,
  db?: D1Database
): Promise<OptionsStrikeSummary> {
  const url =
    'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option';

  try {
    if (await isDeribitInCooldown(db)) {
      throw new Error('Deribit HTTP 429 cooldown');
    }
    const res = await fetch(url, {
      signal: AbortSignal.timeout(6_500),
      headers: { Accept: 'application/json', 'User-Agent': 'Atoryn-Personal/1.0' },
    });
    if (res.status === 429) {
      await markDeribitRateLimited(db);
      throw new Error('Deribit HTTP 429');
    }
    if (!res.ok) throw new Error(`Deribit HTTP ${res.status}`);
    const json = (await res.json()) as {
      result?: Array<{ instrument_name?: string; open_interest?: number; underlying_price?: number; mark_iv?: number }>;
    };
    const resultRows = json.result ?? [];
    if (resultRows.length > 0) {
      const summary = buildDeribitStrikeSummary(
        resultRows,
        expiryFilter,
        fallbackSpotUsd,
        'deribit_public_v2'
      );
      if (summary.totalCallOiBtc + summary.totalPutOiBtc > 0) {
        return summary;
      }
    }
    throw new Error('Deribit empty option book');
  } catch (deribitErr) {
    // Fallback cleanly to OKX V5 public BTC-USD options book before throwing to D1 LKG
    const [summaryRes, oiRes] = await Promise.all([
      fetchJsonSafe<{ data?: OkxOptSummaryRow[] }>(
        'https://www.okx.com/api/v5/public/opt-summary?uly=BTC-USD',
        4500
      ),
      fetchJsonSafe<{ data?: OkxOptOiRow[] }>(
        'https://www.okx.com/api/v5/public/open-interest?instType=OPTION&uly=BTC-USD',
        4500
      ),
    ]);
    const okxBooks = convertOkxOptionsToBookItems(
      summaryRes?.data || [],
      oiRes?.data || [],
      fallbackSpotUsd > 1000 ? fallbackSpotUsd : 75000
    );
    if (okxBooks.length > 0) {
      const summary = buildDeribitStrikeSummary(
        okxBooks,
        expiryFilter,
        fallbackSpotUsd,
        'okx_options_v5'
      );
      if (summary.totalCallOiBtc + summary.totalPutOiBtc > 0) {
        return summary;
      }
    }
    throw deribitErr;
  }
}

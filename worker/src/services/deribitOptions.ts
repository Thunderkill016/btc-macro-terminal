import { convertOkxOptionsToBookItems, type OkxOptOiRow, type OkxOptSummaryRow } from './deribitOptionsService';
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
  expiries: { expiry: string; totalOiBtc: number }[];
  byExpiry?: Record<string, OptionsStrikeView>;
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
  rows: Array<{ instrument_name?: string; open_interest?: number; underlying_price?: number }>,
  expiryFilter = 'ALL',
  fallbackSpotUsd = 0,
  source: 'deribit_public_v2' | 'okx_options_v5' = 'deribit_public_v2'
): OptionsStrikeSummary {
  const expiryTotals = new Map<string, number>();
  const strikeMapByExpiry = new Map<string, Map<number, { call: number; put: number }>>();
  const selectedStrikeMap = new Map<number, { call: number; put: number }>();
  let spotUsd = Number.isFinite(fallbackSpotUsd) && fallbackSpotUsd > 1000 ? fallbackSpotUsd : 0;

  for (const row of rows ?? []) {
    const oi = Number(row.open_interest ?? 0);
    if (!Number.isFinite(oi) || oi <= 0 || !row.instrument_name) continue;
    const m = row.instrument_name.match(INST_RE);
    if (!m) continue;
    const [, expiry, strikeStr, cp] = m;
    const strike = Number(strikeStr);
    if (row.underlying_price && row.underlying_price > 1000) {
      spotUsd = row.underlying_price;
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
  }

  const expiries = [...expiryTotals.entries()]
    .map(([expiry, totalOiBtc]) => ({ expiry, totalOiBtc: Number(totalOiBtc.toFixed(0)) }))
    .sort((a, b) => b.totalOiBtc - a.totalOiBtc)
    .slice(0, 6);

  const mainView = buildSingleStrikeView(selectedStrikeMap, spotUsd, expiryFilter);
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
    expiries,
    ...mainView,
    ...(expiryFilter === 'ALL' ? { byExpiry } : {}),
  };
}

export async function fetchDeribitStrikeWalls(
  expiryFilter = 'ALL',
  fallbackSpotUsd = 0
): Promise<OptionsStrikeSummary> {
  const url =
    'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option';

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!res.ok) throw new Error(`Deribit HTTP ${res.status}`);
    const json = (await res.json()) as {
      result?: Array<{ instrument_name?: string; open_interest?: number; underlying_price?: number }>;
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

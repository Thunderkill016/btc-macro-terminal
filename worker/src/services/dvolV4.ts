/**
 * Atoryn v4 Deribit DVOL & IV Rank Service.
 * Primary: Deribit public v2 `get_volatility_index_data` (hourly + 365D).
 * Fallback: `fetchLiveDeribitOptionsSurface` (OKX options ATM IV proxy / D1 cache).
 */

import { fetchDeribitJson, isDeribitInCooldown } from './deribitRateGuard';
import { fetchLiveDeribitOptionsSurface } from './deribitOptionsService';

export interface DvolSnapshotV4 {
  dvol30d: number | null;
  expectedDailyMovePct: number | null;
  ivRank365d: number | null;
  dvolChange4h: number | null;
  dvolPreShock: boolean;
  source: string;
}

interface DeribitVolIndexResponse {
  result?: {
    data?: number[][];
  };
}

const SQRT_365 = 19.10497;
const HOUR_MS = 3600 * 1000;
const DAY_MS = 86400 * 1000;

export function computeExpectedDailyMovePct(dvol30d: number | null): number | null {
  if (dvol30d == null || !Number.isFinite(dvol30d) || dvol30d <= 0) return null;
  return dvol30d / SQRT_365;
}

export function computeDvolPreShock(
  dvolChange4h: number | null,
  priceReturn4hPct: number
): boolean {
  if (dvolChange4h == null || !Number.isFinite(dvolChange4h) || !Number.isFinite(priceReturn4hPct)) {
    return false;
  }
  return dvolChange4h >= 4.0 && Math.abs(priceReturn4hPct) < 1.5;
}

export function computeIvRank365d(currentDvol: number, dailyCloses: number[]): number | null {
  const valid = dailyCloses.filter((v) => Number.isFinite(v) && v > 0);
  if (valid.length < 2 || !Number.isFinite(currentDvol) || currentDvol <= 0) return null;
  const min365 = Math.min(...valid, currentDvol);
  const max365 = Math.max(...valid, currentDvol);
  const rank = ((currentDvol - min365) / Math.max(1e-6, max365 - min365)) * 100;
  return Math.min(100, Math.max(0, rank));
}

export function computeVrp(dvol30d: number | null, sigmaAnn: number): number | null {
  if (
    dvol30d == null ||
    !Number.isFinite(dvol30d) ||
    !Number.isFinite(sigmaAnn) ||
    sigmaAnn <= 0
  ) {
    return null;
  }
  return Number((dvol30d - sigmaAnn * 100).toFixed(2));
}

export async function fetchDvolV4(options: {
  priceReturn4hPct: number;
  spotPriceUsd?: number | null;
  db?: D1Database;
  nowMs?: number;
}): Promise<DvolSnapshotV4> {
  const nowMs = options.nowMs ?? Date.now();
  const start8h = nowMs - 8 * HOUR_MS;
  const start365d = nowMs - 365 * DAY_MS;

  const deribitCoolingDown = await isDeribitInCooldown(options.db, nowMs);
  const [hourlyRes, dailyRes] = deribitCoolingDown
    ? [null, null]
    : await Promise.all([
        fetchDeribitJson<DeribitVolIndexResponse>(
          `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${start8h}&end_timestamp=${nowMs}&resolution=3600`,
          5000,
          options.db
        ),
        fetchDeribitJson<DeribitVolIndexResponse>(
          `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${start365d}&end_timestamp=${nowMs}&resolution=1D`,
          5500,
          options.db
        ),
      ]);

  const hourlyBars = (hourlyRes?.result?.data ?? []).filter(
    (b) => Array.isArray(b) && b.length >= 5 && Number.isFinite(b[4]) && b[4] > 0
  );
  const dailyCloses = (dailyRes?.result?.data ?? [])
    .filter((b) => Array.isArray(b) && b.length >= 5 && Number.isFinite(b[4]) && b[4] > 0)
    .map((b) => b[4]);

  if (hourlyBars.length > 0) {
    const dvol30d = hourlyBars[hourlyBars.length - 1][4];
    const idx4hAgo = Math.max(0, hourlyBars.length - 5);
    const dvol4hAgo = hourlyBars.length >= 2 ? hourlyBars[idx4hAgo][4] : null;
    const dvolChange4h = dvol4hAgo != null ? dvol30d - dvol4hAgo : 0;
    const expectedDailyMovePct = computeExpectedDailyMovePct(dvol30d);
    const ivRank365d = computeIvRank365d(dvol30d, dailyCloses);
    const dvolPreShock = computeDvolPreShock(dvolChange4h, options.priceReturn4hPct);

    return {
      dvol30d,
      expectedDailyMovePct,
      ivRank365d,
      dvolChange4h,
      dvolPreShock,
      source: 'deribit_dvol_v2',
    };
  }

  // Fallback to existing options surface helper (OKX options v5 ATM IV proxy / D1 cache)
  const spotFallback =
    options.spotPriceUsd != null && Number.isFinite(options.spotPriceUsd) && options.spotPriceUsd > 1000
      ? options.spotPriceUsd
      : 50000;
  try {
    const surface = await fetchLiveDeribitOptionsSurface(spotFallback, options.db);
    const proxyVol =
      surface.dvolObserved && Number.isFinite(surface.dvolIndex) && surface.dvolIndex > 0
        ? surface.dvolIndex
        : Number.isFinite(surface.avgAtmIvPct) && surface.avgAtmIvPct > 0
        ? surface.avgAtmIvPct
        : null;
    if (proxyVol != null) {
      const ivRank365d = computeIvRank365d(proxyVol, dailyCloses);
      return {
        dvol30d: proxyVol,
        expectedDailyMovePct: computeExpectedDailyMovePct(proxyVol),
        ivRank365d,
        dvolChange4h: null,
        dvolPreShock: false,
        source: surface.source,
      };
    }
  } catch {
    // Fall through to unavailable
  }

  return {
    dvol30d: null,
    expectedDailyMovePct: null,
    ivRank365d: null,
    dvolChange4h: null,
    dvolPreShock: false,
    source: 'unavailable',
  };
}

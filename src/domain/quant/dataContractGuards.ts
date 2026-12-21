/**
 * Shared Gói 0 data contract guards (zero external deps, safe in Browser, Worker & CI).
 * Covers:
 *  - FOMC odds normalization (effective_rate within target band +/- 0.10, terminal hidden when contracts incomplete)
 *  - Canonical OI venue coverage guard (oi_change = null if canonical venue set is incomplete)
 *  - Freshness registry & max_age / stale helpers
 */

export const CANONICAL_OI_VENUES = [
  'Binance Futures',
  'Bybit Linear',
  'OKX USDT-SWAP',
  'Bitget Futures',
  'Gate.io Futures',
  'Deribit Perp',
  'CME Bitcoin Futures',
] as const;

export const DEFAULT_MAX_AGE_MS = {
  spot: 10 * 60_000,
  etf_flows: 72 * 3600_000,
  fed_net_liquidity: 14 * 86400_000,
  nfci: 14 * 86400_000,
  true_market_mean: 3 * 86400_000,
  lth_realized_price: 4 * 86400_000,
  sth_realized_price: 3 * 86400_000,
  sth_sopr: 3 * 86400_000,
  oi_aggregated: 30 * 60_000,
  fomc_odds: 24 * 3600_000,
} as const;

export interface OiCoverageSummary {
  canonical_venues: string[];
  canonical_count: number;
  active_canonical_count: number;
  active_total_count: number;
  missing_canonical_venues: string[];
  same_venue_comparable: boolean;
  coverage_pct: number;
}

const CANONICAL_VENUE_ALIASES: Record<string, readonly string[]> = {
  'Binance Futures': ['Binance Futures', 'Binance USDT-Futures', 'Binance Perp'],
  'Bybit Linear': ['Bybit Linear', 'Bybit Futures', 'Bybit USDT-Perp'],
  'OKX USDT-SWAP': ['OKX USDT-SWAP', 'OKX Swap', 'OKX Futures'],
  'Bitget Futures': ['Bitget Futures', 'Bitget USDT-Futures'],
  'Gate.io Futures': ['Gate.io Futures', 'Gate.io USDT-Futures'],
  'Deribit Perp': ['Deribit Perp', 'Deribit Perpetual'],
  'CME Bitcoin Futures': ['CME Bitcoin Futures', 'CME Futures'],
};

function resolveVenueValue(map: Record<string, number> | null | undefined, canonicalVenue: string): number | null {
  if (!map) return null;
  const aliases = CANONICAL_VENUE_ALIASES[canonicalVenue] ?? [canonicalVenue];
  for (const key of aliases) {
    const val = map[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return null;
}

export function evaluateCanonicalOiCoverage(
  currentVenueOiMap: Record<string, number>,
  baselineVenueOiMap?: Record<string, number> | null,
  canonicalVenues: readonly string[] = CANONICAL_OI_VENUES
): OiCoverageSummary {
  const missing: string[] = [];
  let activeCanonical = 0;

  for (const venue of canonicalVenues) {
    const curOk = resolveVenueValue(currentVenueOiMap, venue) !== null;
    const baseOk = baselineVenueOiMap ? resolveVenueValue(baselineVenueOiMap, venue) !== null : true;
    if (curOk) activeCanonical++;
    if (!curOk || !baseOk) {
      missing.push(venue);
    }
  }

  const activeTotalCount = Object.values(currentVenueOiMap).filter(
    (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  ).length;
  const sameVenueComparable = missing.length === 0;
  const coveragePct =
    canonicalVenues.length > 0
      ? Number(((activeCanonical / canonicalVenues.length) * 100).toFixed(1))
      : 0;

  return {
    canonical_venues: [...canonicalVenues],
    canonical_count: canonicalVenues.length,
    active_canonical_count: activeCanonical,
    active_total_count: activeTotalCount,
    missing_canonical_venues: missing,
    same_venue_comparable: sameVenueComparable,
    coverage_pct: coveragePct,
  };
}

export interface RawFomcOddsInput {
  nextMeeting?: string | null;
  hike25bpPct?: number | null;
  holdPct?: number | null;
  cut25bpPct?: number | null;
  terminalRatePct?: number | null;
  effectiveRatePct?: number | null;
  targetLowPct?: number | null;
  targetHighPct?: number | null;
  contractsCount?: number | null;
  contractsExpected?: number | null;
  asOf?: string | null;
  source?: string | null;
}

export interface NormalizedPublicFomcOdds {
  next_meeting: string | null;
  hike_25bp_pct: number | null;
  hold_pct: number | null;
  cut_25bp_pct: number | null;
  probabilities_sum_pct: number | null;
  probabilities_valid: boolean;
  probability_display_range_note: string | null;
  effective_rate_pct: number | null;
  target_low_pct: number | null;
  target_high_pct: number | null;
  effective_rate_valid: boolean;
  effective_rate_warning: string | null;
  terminal_rate: number | null;
  contracts_used: number | null;
  contracts_expected: number;
  terminal_hidden_reason: 'insufficient_contracts' | 'missing_data' | null;
  as_of: string | null;
  source: string;
}

const DEFAULT_EXPECTED_ZQ_CONTRACTS = 6;

function finiteOrNull(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function normalizePublicFomcOdds(raw: RawFomcOddsInput | null | undefined): NormalizedPublicFomcOdds {
  const expected =
    typeof raw?.contractsExpected === 'number' && Number.isFinite(raw.contractsExpected) && raw.contractsExpected > 0
      ? Math.round(raw.contractsExpected)
      : DEFAULT_EXPECTED_ZQ_CONTRACTS;
  const contractsUsed = finiteOrNull(raw?.contractsCount);
  const rawTerminal = finiteOrNull(raw?.terminalRatePct);

  let terminalRate: number | null = rawTerminal;
  let terminalHiddenReason: 'insufficient_contracts' | 'missing_data' | null = null;
  if (rawTerminal == null) {
    terminalHiddenReason = 'missing_data';
  } else if (contractsUsed == null || contractsUsed < expected) {
    // Hide terminal rate when ZQ contract curve coverage is incomplete (e.g. 2/6 contracts)
    terminalRate = null;
    terminalHiddenReason = 'insufficient_contracts';
  }

  const targetLow = finiteOrNull(raw?.targetLowPct);
  const targetHigh = finiteOrNull(raw?.targetHighPct);
  const rawEff = finiteOrNull(raw?.effectiveRatePct);
  let effValid = true;
  let effWarning: string | null = null;
  let effectiveRate: number | null = rawEff;

  if (rawEff != null && targetLow != null && targetHigh != null) {
    if (rawEff < targetLow - 0.1 || rawEff > targetHigh + 0.1) {
      effValid = false;
      effWarning = `effective_rate ${rawEff.toFixed(2)}% outside target band [${targetLow.toFixed(2)}%, ${targetHigh.toFixed(2)}%] ± 0.10%`;
      effectiveRate = null;
    }
  }

  const hike = finiteOrNull(raw?.hike25bpPct);
  const hold = finiteOrNull(raw?.holdPct);
  const cut = finiteOrNull(raw?.cut25bpPct);
  const presentProbs = [hike, hold, cut].filter((v): v is number => v != null);
  const probSum =
    presentProbs.length > 0
      ? Number(presentProbs.reduce((a, b) => a + b, 0).toFixed(2))
      : null;
  const probsValid = probSum != null && presentProbs.length === 3 ? Math.abs(probSum - 100) <= 0.5 : false;
  const rangeNote =
    probsValid
      ? `Xác suất ngụ ý từ hợp đồng tương lai (sai số ±3–5 điểm %); tổng=${probSum?.toFixed(1)}%.`
      : presentProbs.length > 0
        ? `Chưa đủ 3 nhánh xác suất (hoặc tổng ${probSum?.toFixed(1)}% ≠ 100 ± 0.5%) — chỉ tham khảo định hướng.`
        : null;

  return {
    next_meeting: raw?.nextMeeting ?? null,
    hike_25bp_pct: probsValid ? hike : null,
    hold_pct: probsValid ? hold : null,
    cut_25bp_pct: probsValid ? cut : null,
    probabilities_sum_pct: probSum,
    probabilities_valid: probsValid,
    probability_display_range_note: rangeNote,
    effective_rate_pct: effectiveRate,
    target_low_pct: targetLow,
    target_high_pct: targetHigh,
    effective_rate_valid: effValid,
    effective_rate_warning: effWarning,
    terminal_rate: terminalRate,
    contracts_used: contractsUsed,
    contracts_expected: expected,
    terminal_hidden_reason: terminalHiddenReason,
    as_of: raw?.asOf ?? null,
    source: raw?.source ?? 'yahoo_zq_unofficial',
  };
}

export interface FreshnessEntry {
  metric: string;
  as_of: string | null;
  age_ms: number | null;
  max_age_ms: number;
  stale: boolean;
  source: string;
  license: string;
  excluded_from_gate: boolean;
}

export function evaluateFreshnessRecord(params: {
  metric: string;
  asOf: string | number | null | undefined;
  maxAgeMs: number;
  source: string;
  license: string;
  excludedWhenStale?: boolean;
  nowMs?: number;
}): FreshnessEntry {
  const nowMs = params.nowMs ?? Date.now();
  let asOfMs = NaN;
  let asOfIso: string | null = null;
  if (typeof params.asOf === 'number' && Number.isFinite(params.asOf)) {
    asOfMs = params.asOf;
    asOfIso = new Date(params.asOf).toISOString();
  } else if (typeof params.asOf === 'string' && params.asOf.trim().length > 0) {
    const parsed = Date.parse(params.asOf.length === 10 ? `${params.asOf}T00:00:00Z` : params.asOf);
    if (Number.isFinite(parsed)) {
      asOfMs = parsed;
      asOfIso = params.asOf;
    }
  }

  const ageMs = Number.isFinite(asOfMs) ? Math.max(0, nowMs - asOfMs) : null;
  const stale = ageMs == null || ageMs > params.maxAgeMs;
  return {
    metric: params.metric,
    as_of: asOfIso,
    age_ms: ageMs,
    max_age_ms: params.maxAgeMs,
    stale,
    source: params.source,
    license: params.license,
    excluded_from_gate: Boolean(params.excludedWhenStale && stale),
  };
}

/**
 * Shared Gói 0 data contract guards (zero external deps, safe in Browser, Worker & CI).
 * Covers:
 *  - FOMC odds normalization (effective_rate within target band +/- 0.10, terminal hidden when contracts incomplete)
 *  - Canonical OI venue coverage guard (oi_change = null if canonical venue set is incomplete)
 *  - Freshness registry & max_age / stale helpers
 */

export const CANONICAL_OI_VENUE_IDS = [
  'binance_futures',
  'bybit_linear',
  'okx_usdt_swap',
  'bitget_futures',
  'gate_futures',
  'deribit_perp',
  'cme_bitcoin_futures',
] as const;

export type CanonicalOiVenueId = (typeof CANONICAL_OI_VENUE_IDS)[number];

export const CANONICAL_OI_VENUES = [
  'Binance Futures',
  'Bybit Linear',
  'OKX USDT-SWAP',
  'Bitget Futures',
  'Gate.io Futures',
  'Deribit Perp',
  'CME Bitcoin Futures',
] as const;

const VENUE_ID_EXACT_ALIASES: Record<string, CanonicalOiVenueId> = {
  binance: 'binance_futures',
  'binance futures': 'binance_futures',
  'binance (futures)': 'binance_futures',
  'binance usdt-futures': 'binance_futures',
  'binance perp': 'binance_futures',
  binance_futures: 'binance_futures',

  bybit: 'bybit_linear',
  'bybit futures': 'bybit_linear',
  'bybit (futures)': 'bybit_linear',
  'bybit linear': 'bybit_linear',
  'bybit usdt-perp': 'bybit_linear',
  bybit_linear: 'bybit_linear',

  okx: 'okx_usdt_swap',
  'okx usdt-swap': 'okx_usdt_swap',
  'okx swap': 'okx_usdt_swap',
  'okx futures': 'okx_usdt_swap',
  'okx perp': 'okx_usdt_swap',
  okx_usdt_swap: 'okx_usdt_swap',

  bitget: 'bitget_futures',
  'bitget futures': 'bitget_futures',
  'bitget usdt-futures': 'bitget_futures',
  'bitget usdt-perp': 'bitget_futures',
  bitget_futures: 'bitget_futures',

  gate: 'gate_futures',
  'gate.io': 'gate_futures',
  'gate futures': 'gate_futures',
  'gate.io futures': 'gate_futures',
  'gate.io usdt-futures': 'gate_futures',
  gate_futures: 'gate_futures',

  deribit: 'deribit_perp',
  'deribit perp': 'deribit_perp',
  'deribit perpetual': 'deribit_perp',
  deribit_perp: 'deribit_perp',

  cme: 'cme_bitcoin_futures',
  'cme futures': 'cme_bitcoin_futures',
  'cme bitcoin futures': 'cme_bitcoin_futures',
  'cme btc futures': 'cme_bitcoin_futures',
  cme_bitcoin_futures: 'cme_bitcoin_futures',
};

/**
 * Normalizes any exchange display label or alias into a fixed immutable venue ID.
 */
export function normalizeOiVenueId(rawName: string): string {
  const clean = String(rawName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return '';
  if (VENUE_ID_EXACT_ALIASES[clean]) return VENUE_ID_EXACT_ALIASES[clean];
  return clean.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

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
  canonical_venue_ids?: string[];
  canonical_count: number;
  active_canonical_count: number;
  active_total_count: number;
  missing_canonical_venues: string[];
  missing_canonical_venue_ids?: string[];
  missing_current_canonical_venues?: string[];
  missing_current_canonical_venue_ids?: string[];
  missing_baseline_canonical_venues?: string[];
  missing_baseline_canonical_venue_ids?: string[];
  baseline_timestamp_utc?: string | null;
  baseline_note?: string | null;
  same_venue_comparable: boolean;
  coverage_pct: number;
}

export function resolveVenueValueById(
  map: Record<string, number> | null | undefined,
  venueOrId: string
): number | null {
  if (!map) return null;
  const direct = map[venueOrId];
  if (typeof direct === 'number' && Number.isFinite(direct) && direct > 0) {
    return direct;
  }
  const targetId = normalizeOiVenueId(venueOrId);
  if (!targetId) return null;
  if (typeof map[targetId] === 'number' && Number.isFinite(map[targetId]) && map[targetId] > 0) {
    return map[targetId];
  }
  for (const [key, val] of Object.entries(map)) {
    if (normalizeOiVenueId(key) === targetId && typeof val === 'number' && Number.isFinite(val) && val > 0) {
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
  const missingIds: string[] = [];
  const missingCur: string[] = [];
  const missingCurIds: string[] = [];
  const missingBase: string[] = [];
  const missingBaseIds: string[] = [];
  let activeCanonical = 0;

  for (const venue of canonicalVenues) {
    const venueId = normalizeOiVenueId(venue);
    const curOk = resolveVenueValueById(currentVenueOiMap, venue) !== null;
    const baseOk = baselineVenueOiMap ? resolveVenueValueById(baselineVenueOiMap, venue) !== null : true;
    if (curOk) activeCanonical++;
    if (!curOk) {
      missingCur.push(venue);
      if (venueId) missingCurIds.push(venueId);
    }
    if (!baseOk) {
      missingBase.push(venue);
      if (venueId) missingBaseIds.push(venueId);
    }
    if (!curOk || !baseOk) {
      missing.push(venue);
      if (venueId) missingIds.push(venueId);
    }
  }

  const activeIds = new Set<string>();
  for (const [key, val] of Object.entries(currentVenueOiMap || {})) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      const id = normalizeOiVenueId(key);
      if (id) activeIds.add(id);
    }
  }
  const activeTotalCount = activeIds.size;
  const sameVenueComparable = missing.length === 0;
  const coveragePct =
    canonicalVenues.length > 0
      ? Number(((activeCanonical / canonicalVenues.length) * 100).toFixed(1))
      : 0;

  const baselineNote =
    missingCur.length === 0 && missingBase.length > 0
      ? `All ${canonicalVenues.length}/${canonicalVenues.length} canonical venues live now; 24h baseline missing [${missingBaseIds.join(', ')}] — oi_change_24h_pct withheld until 24h baseline covers full canonical set.`
      : null;

  return {
    canonical_venues: [...canonicalVenues],
    canonical_venue_ids: canonicalVenues.map((v) => normalizeOiVenueId(v)),
    canonical_count: canonicalVenues.length,
    active_canonical_count: activeCanonical,
    active_total_count: activeTotalCount,
    missing_canonical_venues: missing,
    missing_canonical_venue_ids: missingIds,
    missing_current_canonical_venues: missingCur,
    missing_current_canonical_venue_ids: missingCurIds,
    missing_baseline_canonical_venues: missingBase,
    missing_baseline_canonical_venue_ids: missingBaseIds,
    baseline_note: baselineNote,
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
    asOfMs = new Date(params.asOf).getTime();
    if (Number.isFinite(asOfMs)) asOfIso = new Date(asOfMs).toISOString();
  } else if (typeof params.asOf === 'string' && params.asOf.trim().length > 0) {
    const parsed = Date.parse(params.asOf.length === 10 ? `${params.asOf}T00:00:00Z` : params.asOf);
    if (Number.isFinite(parsed)) {
      asOfMs = parsed;
      asOfIso = params.asOf;
    }
  }

  // Allow minor clock drift (<=10s); reject timestamps meaningfully in the future.
  const ageMs =
    Number.isFinite(asOfMs) && asOfMs <= nowMs + 10_000
      ? Math.max(0, nowMs - asOfMs)
      : null;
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

export function staleSthBasis(data?: { sthStale?: boolean; sthRealizedPriceDate?: string | null } | null, now = Date.now()) {
  const date = data?.sthRealizedPriceDate;
  const ms = date ? Date.parse(date) : NaN;
  return !!data?.sthStale || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date ||
    ms > now || now - ms > DEFAULT_MAX_AGE_MS.sth_realized_price;
}

type EtfSession = {dateIso:string; netFlowMillionsUSD:number};
// Inclusive UTC dates [anchor - 29 days, anchor]. Without an exchange calendar,
// conservatively report only observed sessions if a weekday is absent (including holidays).
export function etfMonth(rows?: readonly EtfSession[], anchor?:string|null) {
  const end = Date.parse(anchor ?? '');
  const sessions = new Map<string,number>();
  const empty = {total:null,observed:null,count:0};
  if (typeof anchor !== "string" || !Array.isArray(rows) || !Number.isFinite(end) || new Date(end).toISOString().slice(0,10)!==anchor) return empty;
  const start = end - 29*86400000;
  for (const row of rows) {
    const at = Date.parse(row?.dateIso);
    if (!Number.isFinite(at) || at < start || at > end || new Date(at).toISOString().slice(0,10)!==row.dateIso) continue;
    if (!Number.isFinite(row.netFlowMillionsUSD) || (sessions.has(row.dateIso) && sessions.get(row.dateIso)!==row.netFlowMillionsUSD)) return empty;
    sessions.set(row.dateIso,row.netFlowMillionsUSD);
  }
  if (!sessions.has(anchor)) return empty;
  const observed = Number([...sessions.values()].reduce((s,v)=>s+v,0).toFixed(1));
  let complete = true;
  for (let t=start;t<=end;t+=86400000) {
    const date = new Date(t);
    if (date.getUTCDay()%6 && !sessions.has(date.toISOString().slice(0,10))) complete=false;
  }
  return {total:complete ? observed : null,observed,count:sessions.size};
}

/** ETF cache timestamps describe receipt. Only the source observation dates the flow. */
export interface EtfGatePayload {
  latestDateIso?: string | null;
  latestDate?: string | null;
  flow7dMillionsUSD?: number | null;
  rolling7dNetFlowMillionsUSD?: number | null;
  flow30dMillionsUSD?: number | null;
  dailyHistory?: readonly EtfSession[];
  source?: string;
}

export function etfGateObservation(data?: EtfGatePayload | null, nowMs = Date.now()) {
  const source = typeof data?.source === 'string' && data.source.trim() ? data.source.trim() : 'unknown';
  const date = data?.latestDateIso ?? data?.latestDate;
  const parsed = typeof date === 'string' ? Date.parse(date) : NaN;
  const validDate = Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === date;
  const freshness = evaluateFreshnessRecord({
    metric: 'etf_flows_7d', asOf: validDate ? date : null, nowMs,
    maxAgeMs: DEFAULT_MAX_AGE_MS.etf_flows, source,
    license: 'attribution_required_verify_tos', excludedWhenStale: true,
  });
  const flow = data?.flow7dMillionsUSD ?? data?.rolling7dNetFlowMillionsUSD;
  // BGeometrics BTC rows are converted using a single reference spot, not observed USD flows.
  const usable = !['unknown', 'unavailable', 'bgeometrics_btc_live'].includes(source) &&
    !freshness.stale && typeof flow === 'number' && Number.isFinite(flow);
  return {
    freshness: { ...freshness, excluded_from_gate: !usable },
    flow7d: usable ? flow : null,
    flow30d: usable ? etfMonth(data?.dailyHistory,date).total : null,
  };
}

export interface EtfObservation {
  latestDateIso: string;
  source: string;
  flow7dMillionsUSD: number;
  fromSnapshot?: boolean;
}

// Select whole observations. Retain dated old data for attribution only.
// A failed or out-of-order refresh cannot silently replace a better observation.
export function selectEtfObservation(
  current: EtfObservation | undefined,
  next?: EtfGatePayload | null,
  nowMs = Date.now()
): EtfObservation | undefined {
  const { freshness, flow7d } = etfGateObservation(next, nowMs);
  const date = freshness.as_of;
  const flow = next?.flow7dMillionsUSD ?? next?.rolling7dNetFlowMillionsUSD;
  if (!date || freshness.age_ms == null || typeof flow !== 'number' || !Number.isFinite(flow) ||
      ['unknown', 'unavailable'].includes(freshness.source)) return current;
  if (current) {
    const prior = etfGateObservation(current, nowMs);
    if (prior.flow7d != null && flow7d == null) return current;
    if (current.latestDateIso > date && (prior.flow7d != null || flow7d == null)) return current;
  }
  return { latestDateIso: date, source: freshness.source, flow7dMillionsUSD: flow };
}

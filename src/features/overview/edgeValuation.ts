import type { EdgeSsrBootstrapSnapshot } from '../../types';
import { DEFAULT_MAX_AGE_MS } from '../../domain/quant/dataContractGuards';
import { CLOCK_SKEW_TOLERANCE_MS } from '../../lib/spotStatus';

export interface EdgeValuation {
  at: number;
  price: number;
  venues: string[];
  score: number | null;
  fearGreed: number | null;
  mvrv: number | null;
  realized: number | null;
  realizedDate: string | null;
  weekly: number | null;
  powerLaw: number | null;
  sthDate: string | null;
  sthSource: string | null;
  sthStale: boolean;
}

type Inputs = {
  at?: unknown; price?: unknown; venues?: unknown; score?: unknown; mvrv?: unknown; fearGreed?: unknown;
  sthDate?: unknown; sthSource?: unknown; sthStale?: unknown;
  realized?: unknown; realizedDate?: unknown; weekly?: unknown; powerLaw?: unknown;
};

function positive(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

// Keep the quote and model inputs in the same vintage. Never import a live tick or a seed.
function observation(raw: Inputs, now: number): EdgeValuation | null {
  const at = positive(raw.at);
  const price = positive(raw.price);
  if (!at || !Number.isSafeInteger(at) || at > now + CLOCK_SKEW_TOLERANCE_MS || !price) return null;
  const score = typeof raw.score === 'number' && raw.score >= 0 && raw.score <= 100
    ? Math.round(raw.score) : null;
  const fearGreed = typeof raw.fearGreed === 'number' && raw.fearGreed >= 0 && raw.fearGreed <= 100
    ? raw.fearGreed : null;
  const mvrv = positive(raw.mvrv);
  const weekly = positive(raw.weekly);
  const powerLaw = positive(raw.powerLaw);
  const realized = positive(raw.realized);
  if (score == null && !mvrv && !weekly && !realized && !powerLaw) return null;
  const date = raw.realizedDate;
  const ms = typeof date === 'string' ? Date.parse(date) : NaN;
  const realizedDate = realized && typeof date === 'string' && ms <= at &&
    new Date(ms).toISOString().slice(0, 10) === date ? date : null;
  const venues = Array.isArray(raw.venues)
    ? raw.venues.filter((v): v is string => typeof v === 'string' && !!v.trim()) : [];
  const observed = raw.sthDate;
  const ts = typeof observed === 'string' ? Date.parse(observed) : NaN;
  const sthDate = typeof observed === 'string' && ts <= now &&
    new Date(ts).toISOString().slice(0, 10) === observed ? observed : null;
  const sthSource = sthDate && typeof raw.sthSource === 'string' ? raw.sthSource : null;
  return { at, price, venues, score, fearGreed, mvrv, weekly, realized, realizedDate, powerLaw, sthDate, sthSource, sthStale: raw.sthStale === true };
}

export function bootstrapValuation(s: Partial<EdgeSsrBootstrapSnapshot> | null, now = Date.now()) {
  if (!s) return null;
  return observation({
    sthDate: s.valuationSthDate, sthSource: s.valuationSthSource, sthStale: s.valuationSthStale,
    fearGreed: s.fngValue, at: s.lastUpdated, price: s.price, venues: s.spotSources, score: s.score,
    mvrv: s.mvrv, realized: s.valuationRealizedPrice === undefined ? s.realizedPrice : s.valuationRealizedPrice,
    realizedDate: s.valuationRealizedDate, weekly: s.sma200w, powerLaw: s.powerLawFairValue,
  }, now);
}

type PublicSnapshot = {
  spot?: { fearGreed?: { value?: number }; price?: number; timestamp?: number; spotSources?: string[] };
  valuation?: { cycleScore?: number; mvrv?: number; sma200wUsd?: number };
  quant?: { realizedPrice?: number; powerLawFairValue?: number };
  cointime_utxo?: { source?: string; realizedPriceUtxoUsd?: number; realizedPriceDate?: string; sthRealizedPriceDate?: string; sthStale?: boolean };
};

export function publicValuation(data?: PublicSnapshot | null, now = Date.now()) {
  // valuation.updatedAtUtc dates the API response. The model uses the terminal quote.
  const rp = data?.quant?.realizedPrice;
  const cointime = data?.cointime_utxo;
  return observation({
    sthDate: cointime?.sthRealizedPriceDate, sthSource: cointime?.source, sthStale: cointime?.sthStale,
    fearGreed: data?.spot?.fearGreed?.value,
    at: data?.spot?.timestamp, price: data?.spot?.price, venues: data?.spot?.spotSources,
    score: data?.valuation?.cycleScore, mvrv: data?.valuation?.mvrv,
    weekly: data?.valuation?.sma200wUsd, powerLaw: data?.quant?.powerLawFairValue,
    realized: rp, realizedDate: rp && cointime?.realizedPriceUtxoUsd === rp ? cointime.realizedPriceDate : null,
  }, now);
}

export function valuationStatus(data: EdgeValuation, now: number) {
  if (data.at > now + CLOCK_SKEW_TOLERANCE_MS || !data.venues.length) return 'unknown';
  return Math.max(0, now - data.at) > DEFAULT_MAX_AGE_MS.spot ? 'stale' : 'snapshot';
}

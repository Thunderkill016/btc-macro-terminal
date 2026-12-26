import { separateLenses, type LensInputs } from './canonicalLenses';
import { DEFAULT_MAX_AGE_MS, evaluateFreshnessRecord } from './dataContractGuards';

// Reuse slow candles for at most two scheduled (30-minute) refresh slots.
export const CANDLE_REUSE_MS = 3600_000;
export const CANONICAL_KEY = 'canonical_snapshot';
export const DEFAULT_MONTHLY_USD = 500;
export const DEFAULT_CADENCE = 'monthly' as const;
export const LEVEL_KEYS = ['dca200d', 'ma200w', 'realized', 'tmm'] as const;
export type LevelKey = typeof LEVEL_KEYS[number];
export type Reference = {
  value: number;
  unit: 'USD' | 'USDT';
  asOf: string;
  source: string;
  estimated: boolean;
  cached: boolean;
  scheduledReuse?: true;
};
import type { EffectiveGateSnapshot } from './effectiveGateBuilder';
import type { InstitutionalCommandDeskResult } from './institutionalQuantEngine';

// Published once by the scheduled Edge producer. Research BMA is not a v6.1 input.
export interface CanonicalStrategy {
  source: 'edge-v6.1';
  spotTime: number;
  bmaProbUpPct: null;
  hmmBearishProb: number;
  desk: Pick<InstitutionalCommandDeskResult, 'regimeResult' | 'kellyMultiplier' | 'payoffRatio'>;
  regimeFallback: boolean;
  effective: EffectiveGateSnapshot;
}

export interface CanonicalSnapshot {
  schema: 1;
  lenses?: ReturnType<typeof separateLenses>;
  limits?: import('./v3/dailyLimits').DailyLimits | null;
  market?: {
    aviv:number|null;
    oiUsd:number|null; venues:string[]; oiAt:string|null;
    premiumPct:number|null; reference:string|null; premiumAt:string|null; cached:boolean;
    fearGreed:{value:number;date:string}|null;
  };
  id: string;
  generatedAt: string;
  spot: Reference | null;
  levels: Record<LevelKey, Reference | null>;
  sth: Reference | null;
  strategy?: CanonicalStrategy | null;
  gate: { multiplier: number; asOf: string; label: string } | null;
  etf7d: { usdM: number; asOf: string } | null;
}

export type CandleBasis = {
  source:'Binance'|'OKX'|'Coinbase'|'Kraken'|'Coin Metrics 7D';
  receivedAt:number;
  count:number;
  cached?:boolean;
  scheduledReuse?:true;
};
type Term = {
  lenses?: LensInputs;
  live?: { price?: number; timestamp?: number; spotSources?: string[] };
  quant?: { strategy?: CanonicalStrategy; dailyBasis?:CandleBasis; weeklyBasis?:CandleBasis; geom200d?: number; sma200w?: number; effectiveGate?: {
    appliedMultiplier?: number; labelVi?: string; decisionDateUtc?: string | null;
  }};
};
export type BasisData = {
  fetchedAtUtc?: string; source?: string;
  realizedPriceUtxoUsd?: number | null; realizedPriceDate?: string | null; rpIsLkg?: boolean;
  trueMarketMeanUtxoUsd?: number | null; trueMarketMeanUtxoDate?: string | null;
  sthRealizedPriceUtxoUsd?: number | null; sthRealizedPriceDate?: string | null; sthIsLkg?: boolean; sthStale?: boolean;
};
export function validTime(date: unknown, now: number): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z)?$/.test(date)) return false;
  const t = Date.parse(date);
  return Number.isFinite(t) && t <= now && new Date(t).toISOString().slice(0,10) === date.slice(0,10);
}
const positive = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
export function estimateTmm(realized: number, dca: number) {
  return Math.round(.72 * (realized * 1.185) + .28 * dca);
}
export function isStale(point: Reference, key: LevelKey | 'sth', now: number) {
  if (!validTime(point.asOf,now)) return true;
  if (key === 'tmm' || key === 'sth') return point.cached || now - Date.parse(point.asOf) > displayAge[key];
  // Daily context: distinguish publication lag from the separate v6.1 gate contract.
  const days = Math.floor(now/86400000) - Math.floor(Date.parse(point.asOf)/86400000);
  if (point.scheduledReuse && point.cached && (key === 'dca200d' || key === 'ma200w')) {
    const age = now - Date.parse(point.asOf);
    return !Number.isFinite(age) || age < 0 || age >= CANDLE_REUSE_MS;
  }
  return point.cached || days > 1;
}

// STH display uses 24 h. Preserve the separate v6.1 gate exclusion predicate.
const displayAge = {sth:86400000,tmm:DEFAULT_MAX_AGE_MS.true_market_mean};
export function referenceHealth(key:'tmm'|'sth', point:Reference|null|undefined, now:number) {
  const entry = evaluateFreshnessRecord({
    metric:key === 'tmm' ? 'true_market_mean' : 'sth_realized_price',
    asOf:point?.asOf, nowMs:now, maxAgeMs:displayAge[key],
    source:point ? (point.estimated ? 'Proxy · ' : '') + point.source : 'unavailable',
    license:'verify_subscription_and_terms',
  });
  return {...entry, stale:!point || isStale(point,key,now)};
}
export function buildCanonical(
  term: Term, basis: BasisData | null, now: number,
  previous?: CanonicalSnapshot | null, etf7d: CanonicalSnapshot['etf7d'] = null
): CanonicalSnapshot {
  const live = term.live, q = term.quant, gate = q?.strategy?.effective ?? q?.effectiveGate;
  const captured = live?.timestamp;
  const at = positive(captured) && captured <= now ? new Date(captured).toISOString() : null;
  const generatedAt = new Date(now).toISOString();
  function point(value: unknown, asOf: unknown, source: string, estimated = false, cached = false, unit:Reference['unit']='USD'): Reference | null {
    return positive(value) && validTime(asOf, now) ? {value, unit, asOf, source, estimated, cached} : null;
  }
  function keep(next: Reference | null, prior?: Reference | null) {
    if (!prior || !validTime(prior.asOf, now) || !positive(prior.value)) return next;
    if (next && Date.parse(next.asOf) >= Date.parse(prior.asOf)) return next;
    return {...prior, cached:true, scheduledReuse:undefined};
  }
  const c = basis && validTime(basis.fetchedAtUtc, now) && (basis.source === 'bgeometrics_cointime_cdn' || basis.source === 'd1_cached_cointime') ? basis : null;
  const lkg = c?.source === 'd1_cached_cointime';
  const realized = keep(point(c?.realizedPriceUtxoUsd, c?.realizedPriceDate, 'BGeometrics', false, lkg || c?.rpIsLkg), previous?.levels.realized);
  const sth = keep(point(c?.sthRealizedPriceUtxoUsd, c?.sthRealizedPriceDate, 'BGeometrics', false, lkg || c?.sthIsLkg || c?.sthStale), previous?.sth);
  function candle(value:unknown, b:CandleBasis|undefined, method:string) {
    if (!b || !positive(b.count) || !positive(b.receivedAt) || b.receivedAt > now) return null;
    const unit = b.source === 'Binance' || b.source === 'OKX' ? 'USDT' : 'USD';
    const ref = point(value,new Date(b.receivedAt).toISOString(),b.source+' · '+method+' ('+b.count+')',true,b.cached,unit);
    return ref && b.scheduledReuse && b.cached ? {...ref,scheduledReuse:true as const} : ref;
  }
  const dca200d = keep(candle(q?.geom200d, q?.dailyBasis, 'GM 1D'),previous?.levels.dca200d);
  const ma200w = keep(candle(q?.sma200w, q?.weeklyBasis, 'SMA 1W'),previous?.levels.ma200w);
  const oldTmm = previous?.levels.tmm;
  const measured = keep(point(c?.trueMarketMeanUtxoUsd, c?.trueMarketMeanUtxoDate, 'BGeometrics', false, lkg),
    oldTmm?.estimated ? null : oldTmm);
  // A proxy is a calculation, never a new UTXO observation. Expose both input dates.
  const proxy = realized && dca200d ? point(estimateTmm(realized.value,dca200d.value),
    Date.parse(realized.asOf) <= Date.parse(dca200d.asOf) ? realized.asOf : dca200d.asOf,
    '0.72 × RP ('+realized.asOf.slice(0,10)+') × 1.185 + 0.28 × DCA ('+dca200d.asOf.slice(0,10)+', '+dca200d.unit+')' + (dca200d.unit === 'USDT' ? ' · USDT ≈ USD' : ''),
    true, realized.cached || dca200d.cached) : null;
  const tmm = measured ?? keep(proxy,oldTmm);
  const gateAt = gate?.decisionDateUtc ?? at;
  return {
    lenses: separateLenses(term.lenses ?? {},now),
    schema: 1, id: 'v1-' + now, generatedAt,
    spot: point(live?.price, at, live?.spotSources?.join(', ') || 'Edge'),
    levels: { dca200d, ma200w, realized, tmm }, sth,
    strategy: q?.strategy ?? null,
    gate: at && validTime(gateAt,now) && gate && typeof gate.appliedMultiplier === 'number' &&
      Number.isFinite(gate.appliedMultiplier) && gate.appliedMultiplier >= 0
      ? { multiplier:gate.appliedMultiplier, asOf:gateAt, label:gate.labelVi ?? 'Hard Gate v6.1' } : null,
    etf7d: etf7d && Number.isFinite(etf7d.usdM) && validTime(etf7d.asOf,now) ? etf7d : null,
  };
}

export function parseCanonical(raw: unknown, now = Date.now()): CanonicalSnapshot | null {
  const s = raw as CanonicalSnapshot | undefined;
  if (s?.schema !== 1 || !validTime(s.generatedAt,now) || s.id !== 'v1-' + Date.parse(s.generatedAt) || !s.levels) return null;
  const read = (x: Reference | null) => x && positive(x.value) && (x.unit === 'USD' || x.unit === 'USDT') && validTime(x.asOf,Date.parse(s.generatedAt)) && typeof x.source === 'string'
    && x.source && typeof x.cached === 'boolean' && typeof x.estimated === 'boolean' ? x : null;
  const levels = {} as CanonicalSnapshot['levels'];
  for (const k of LEVEL_KEYS) levels[k] = read(s.levels[k]);
  const gate = s.gate && validTime(s.gate.asOf,Date.parse(s.generatedAt)) && Number.isFinite(s.gate.multiplier) && s.gate.multiplier >= 0 && typeof s.gate.label === 'string' ? s.gate : null;
  const spot = read(s.spot);
  const strategy = s.strategy && gate && spot && validStrategy(s.strategy, gate, spot) ? s.strategy : null;
  return {...s, levels, strategy, gate: s.strategy && !strategy ? null : gate, spot, sth:read(s.sth),
    etf7d: s.etf7d && validTime(s.etf7d.asOf,now) && Number.isFinite(s.etf7d.usdM) ? s.etf7d : null};
}

export function formatReference(p?:Reference | null) {
  if (!p) return '—';
  const value = p.value.toLocaleString('en-US',{maximumFractionDigits:2});
  return p.unit === 'USDT' ? value+' USDT' : '$'+value;
}

export function freshLevel(s: CanonicalSnapshot | null, key: LevelKey, now: number, unit?: string | null) {
  const p = s?.levels[key];
  return p && (unit === undefined || unit === p.unit) && !isStale(p,key,now) ? p.value : null;
}

function validStrategy(x: CanonicalStrategy, gate: NonNullable<CanonicalSnapshot['gate']>, spot: Reference) {
  const e = x.effective, d = e?.v61Decision, desk = x.desk;
  const bear = desk?.regimeResult?.probabilities?.DISTRIBUTION_BEAR;
  return gate.multiplier <= 2.5 && x.source === 'edge-v6.1' && x.spotTime === Date.parse(spot.asOf) &&
    x.bmaProbUpPct === null && Number.isFinite(bear) && bear >= 0 && bear <= 100 &&
    x.hmmBearishProb === bear / 100 && Number.isFinite(desk.kellyMultiplier) &&
    desk.kellyMultiplier === e?.rawKellyMultiplier && d?.rawOptimalKelly === e.rawKellyMultiplier &&
    e.appliedMultiplier === gate.multiplier && d.appliedMultiplier === gate.multiplier &&
    d.gateState === e.gateState && d.isHardGateLocked === e.isHardGateLocked &&
    gate.label === e.labelVi && gate.asOf === (e.decisionDateUtc ?? spot.asOf) &&
    !!d.indicatorHealth && Array.isArray(d.excludedStaleMetrics) && typeof x.regimeFallback === 'boolean' &&
    Number.isFinite(desk.payoffRatio) && Number.isFinite(desk.regimeResult.probabilityPct);
}
export function currentStrategy(s: CanonicalSnapshot | null, now = Date.now()) {
  if (!s?.strategy || !s.spot || !s.gate || currentGate(s,now) == null) return null;
  return validStrategy(s.strategy,s.gate,s.spot) ? s.strategy : null;
}
/** Override stale SWR aliases at the response boundary, including a cached zero. */
export function gateFields(s: CanonicalSnapshot | null, now = Date.now()) {
  const strategy = currentStrategy(s,now);
  const gate = strategy?.effective;
  return {
    gateSnapshotId: strategy ? s!.id : null,
    applied_multiplier: gate?.appliedMultiplier ?? null,
    recommendedMultiplier: gate?.appliedMultiplier ?? null,
    dcaMultiplier: gate?.appliedMultiplier ?? null,
    hardGateLocked: gate?.isHardGateLocked ?? true,
    capitulationUnlocked: gate?.effectiveCapitulationUnlocked ?? false,
    raw_recommended_multiplier: gate?.rawPillarMultiplier ?? null,
    raw_kelly_multiplier: gate?.rawKellyMultiplier ?? null,
    raw_capitulation_unlocked: gate?.rawCapitulationUnlocked ?? false,
    zoneVi: gate?.zoneVi ?? null,
    zone: gate?.zoneEn ?? null,
    effectiveGate: gate ?? null,
  };
}

export function currentGate(s: CanonicalSnapshot | null, now: number) {
  return s?.gate && s.spot && validTime(s.spot.asOf,now) && now - Date.parse(s.spot.asOf) <= DEFAULT_MAX_AGE_MS.spot
    ? s.gate.multiplier : null;
}

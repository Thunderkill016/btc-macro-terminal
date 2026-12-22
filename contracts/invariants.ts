import { PUBLIC_SNAPSHOT_SCHEMA_VERSION } from '../src/domain/quant/effectiveGateBuilder';
import { normalizeOiVenueId } from '../src/domain/quant/dataContractGuards';

export interface QuantileBand {
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

export interface FomcInvariantInput {
  effectiveRatePct: number | null;
  targetLowPct: number | null;
  targetHighPct: number | null;
  scenarioProbsPct?: Array<number | null | undefined>;
}

export interface FreshnessRecordInput {
  metric: string;
  asOfIsoOrMs: string | number | null | undefined;
  maxAgeMs: number;
  stale: boolean;
  nowMs?: number;
}

export interface OiVenueInvariantInput {
  canonicalVenues: readonly string[];
  activeVenues: readonly string[];
  oiChange: number | null;
}

export interface InvariantCheckResult {
  ok: boolean;
  errors: string[];
}

const EPSILON_MULT = 1e-6;

/**
 * Validates required structure, schema_version, and field types against publicSnapshot.schema.json.
 */
export function validatePublicSnapshotSchema(payload: unknown): InvariantCheckResult {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, errors: ['payload must be a non-null JSON object'] };
  }

  const p = payload as Record<string, any>;
  if (typeof p.schema_version !== 'string' || p.schema_version !== PUBLIC_SNAPSHOT_SCHEMA_VERSION) {
    errors.push(
      `schema_version must equal "${PUBLIC_SNAPSHOT_SCHEMA_VERSION}", got ${JSON.stringify(p.schema_version)}`
    );
  }
  if (typeof p.version !== 'string' || p.version.length === 0) {
    errors.push('version must be a non-empty string');
  }
  if (typeof p.generated_at_utc !== 'string' || p.generated_at_utc.length === 0) {
    errors.push('generated_at_utc must be a non-empty string');
  }
  if (p.spot_usd !== null && (typeof p.spot_usd !== 'number' || !Number.isFinite(p.spot_usd))) {
    errors.push('spot_usd must be a finite number or null');
  }
  if (typeof p.applied_multiplier !== 'number' || !Number.isFinite(p.applied_multiplier)) {
    errors.push('top-level applied_multiplier must be a finite number');
  }

  const vs = p.valuation;
  if (!vs || typeof vs !== 'object') {
    errors.push('valuation must be an object');
  } else {
    for (const key of [
      'applied_multiplier',
      'dcaMultiplier',
    ]) {
      if (typeof vs[key] !== 'number' || !Number.isFinite(vs[key])) {
        errors.push(`valuation.${key} must be a finite number`);
      }
    }
    if (typeof vs.hardGateLocked !== 'boolean') {
      errors.push('valuation.hardGateLocked must be boolean');
    }
    if (typeof vs.raw_capitulation_unlocked !== 'boolean') {
      errors.push('valuation.raw_capitulation_unlocked must be boolean');
    }
    if (!('raw_dca_multiplier' in vs)) {
      errors.push('valuation.raw_dca_multiplier key must be present');
    }
  }

  const eg = p.effective_gate;
  if (!eg || typeof eg !== 'object') {
    errors.push('effective_gate must be an object');
  } else {
    if (typeof eg.applied_multiplier !== 'number' || !Number.isFinite(eg.applied_multiplier)) {
      errors.push('effective_gate.applied_multiplier must be a finite number');
    }
    if (typeof eg.gate_state !== 'string' || eg.gate_state.length === 0) {
      errors.push('effective_gate.gate_state must be a non-empty string');
    }
    if (typeof eg.is_hard_gate_locked !== 'boolean') {
      errors.push('effective_gate.is_hard_gate_locked must be boolean');
    }
  }

  const q = p.quant;
  if (!q || typeof q !== 'object') {
    errors.push('quant must be an object');
  } else {
    if (typeof q.applied_multiplier !== 'number' || !Number.isFinite(q.applied_multiplier)) {
      errors.push('quant.applied_multiplier must be a finite number');
    }
    if (typeof q.recommendedMultiplier !== 'number' || !Number.isFinite(q.recommendedMultiplier)) {
      errors.push('quant.recommendedMultiplier must be a finite number');
    }
    if (typeof q.hardGateLocked !== 'boolean') {
      errors.push('quant.hardGateLocked must be boolean');
    }
    if (typeof q.capitulationUnlocked !== 'boolean') {
      errors.push('quant.capitulationUnlocked must be boolean');
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Invariant: All multiplier fields in public JSON, Markdown brief, and HTML digest
 * must derive from the exact same applied_multiplier.
 */
export function assertEffectiveMultiplierParity(params: {
  snapshot: Record<string, any>;
  markdownBrief?: string;
  htmlDigest?: string;
}): InvariantCheckResult {
  const errors: string[] = [];
  const snap = params.snapshot;
  const expected = Number(snap?.effective_gate?.applied_multiplier);
  if (!Number.isFinite(expected)) {
    return { ok: false, errors: ['effective_gate.applied_multiplier missing or non-finite'] };
  }

  const derivedFields: Array<[string, unknown]> = [
    ['applied_multiplier', snap?.applied_multiplier],
    ['primary_conclusion.action_multiplier', snap?.primary_conclusion?.action_multiplier],
    ['quant.effectiveGate.appliedMultiplier', snap?.quant?.effectiveGate?.appliedMultiplier],
    ['valuation.applied_multiplier', snap?.valuation?.applied_multiplier],
    ['valuation.dcaMultiplier', snap?.valuation?.dcaMultiplier],
    ['quant.applied_multiplier', snap?.quant?.applied_multiplier],
    ['quant.recommendedMultiplier', snap?.quant?.recommendedMultiplier],
    ['quant.dcaMultiplier', snap?.quant?.dcaMultiplier],
  ];

  for (const [label, value] of derivedFields) {
    if (value === undefined) continue;
    if (typeof value !== 'number' || Math.abs(value - expected) > EPSILON_MULT) {
      errors.push(`${label}=${String(value)} diverges from effective applied_multiplier=${expected}`);
    }
  }

  if (snap?.valuation?.hardGateLocked !== snap?.effective_gate?.is_hard_gate_locked) {
    errors.push(
      `valuation.hardGateLocked (${snap?.valuation?.hardGateLocked}) != effective_gate.is_hard_gate_locked (${snap?.effective_gate?.is_hard_gate_locked})`
    );
  }
  if (snap?.quant?.hardGateLocked !== snap?.effective_gate?.is_hard_gate_locked) {
    errors.push(
      `quant.hardGateLocked (${snap?.quant?.hardGateLocked}) != effective_gate.is_hard_gate_locked (${snap?.effective_gate?.is_hard_gate_locked})`
    );
  }

  const expectedToken = `${expected.toFixed(2)}×`;
  if (params.markdownBrief != null && !params.markdownBrief.includes(`${expected.toFixed(2)}x`) && !params.markdownBrief.includes(expectedToken)) {
    errors.push(`markdownBrief does not contain applied_multiplier ${expected.toFixed(2)}x`);
  }
  if (params.htmlDigest != null && !params.htmlDigest.includes(expectedToken) && !params.htmlDigest.includes(`${expected.toFixed(2)}x`)) {
    errors.push(`htmlDigest does not contain applied_multiplier ${expectedToken}`);
  }

  return { ok: errors.length === 0, errors };
}

/**
 * Invariant: P10 < P25 < P50 < P75 < P90
 */
export function assertQuantilesMonotonic(band: Partial<QuantileBand> | null | undefined): InvariantCheckResult {
  if (!band) return { ok: true, errors: [] };
  const keys: Array<keyof QuantileBand> = ['p10', 'p25', 'p50', 'p75', 'p90'];
  const vals = keys.map((k) => band[k]);
  if (vals.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    return { ok: false, errors: ['quantile band contains missing or non-finite quantile'] };
  }
  const nums = vals as number[];
  const errors: string[] = [];
  for (let i = 0; i < nums.length - 1; i++) {
    if (!(nums[i] < nums[i + 1])) {
      errors.push(`${keys[i]}=${nums[i]} is not strictly less than ${keys[i + 1]}=${nums[i + 1]}`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Invariant: FOMC effective_rate within [target_low, target_high] +/- 0.10,
 * and scenario probabilities sum to 100 +/- 0.5.
 */
export function assertFomcInvariants(input: FomcInvariantInput): InvariantCheckResult {
  const errors: string[] = [];
  if (
    input.effectiveRatePct != null &&
    input.targetLowPct != null &&
    input.targetHighPct != null
  ) {
    if (
      input.effectiveRatePct < input.targetLowPct - 0.1 ||
      input.effectiveRatePct > input.targetHighPct + 0.1
    ) {
      errors.push(
        `effective_rate ${input.effectiveRatePct} outside [${input.targetLowPct}, ${input.targetHighPct}] ± 0.10`
      );
    }
  }
  if (input.scenarioProbsPct && input.scenarioProbsPct.length > 0) {
    const valid = input.scenarioProbsPct.filter(
      (x): x is number => typeof x === 'number' && Number.isFinite(x)
    );
    if (valid.length === input.scenarioProbsPct.length) {
      const sum = valid.reduce((a, b) => a + b, 0);
      if (Math.abs(sum - 100) > 0.5) {
        errors.push(`scenario probabilities sum to ${sum.toFixed(2)}, expected 100 ± 0.5`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/**
 * Invariant: now - as_of <= max_age OR stale === true
 */
export function assertFreshnessInvariant(record: FreshnessRecordInput): InvariantCheckResult {
  const nowMs = record.nowMs ?? Date.now();
  const asOfMs =
    typeof record.asOfIsoOrMs === 'number'
      ? record.asOfIsoOrMs
      : typeof record.asOfIsoOrMs === 'string'
        ? Date.parse(record.asOfIsoOrMs)
        : NaN;

  if (!Number.isFinite(asOfMs)) {
    return record.stale
      ? { ok: true, errors: [] }
      : { ok: false, errors: [`${record.metric}: missing as_of without stale=true`] };
  }
  const ageMs = nowMs - asOfMs;
  if (ageMs > record.maxAgeMs && !record.stale) {
    return {
      ok: false,
      errors: [`${record.metric}: age ${ageMs}ms exceeds max_age ${record.maxAgeMs}ms without stale=true`],
    };
  }
  return { ok: true, errors: [] };
}

/**
 * Invariant: Active OI venue set must contain canonical set, otherwise oi_change must be null.
 */
export function assertCanonicalOiInvariant(input: OiVenueInvariantInput): InvariantCheckResult {
  const active = new Set(input.activeVenues.map((v) => normalizeOiVenueId(v)).filter(Boolean));
  const coversAll = input.canonicalVenues.every((v) => active.has(normalizeOiVenueId(v)));
  if (!coversAll && input.oiChange !== null) {
    return {
      ok: false,
      errors: ['active OI venue set missing canonical venue while oi_change is non-null'],
    };
  }
  return { ok: true, errors: [] };
}

export function runPublicSnapshotContracts(params: {
  snapshot: Record<string, any>;
  markdownBrief?: string;
  htmlDigest?: string;
}): InvariantCheckResult {
  const schemaRes = validatePublicSnapshotSchema(params.snapshot);
  const parityRes = assertEffectiveMultiplierParity(params);
  const coneRes = assertQuantilesMonotonic(params.snapshot?.ou_90d_cone);
  const errors = [...schemaRes.errors, ...parityRes.errors, ...coneRes.errors];
  return { ok: errors.length === 0, errors };
}

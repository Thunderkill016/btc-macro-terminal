import {
  evaluateV61HardGate,
  type V61GateState,
  type V61HardGateDecision,
  type V61HardGateInput,
} from './v61HardGateEngine';

export const PUBLIC_SNAPSHOT_SCHEMA_VERSION = '2026-12-21.v1';

export interface PersistedStrategyGateSnapshot {
  gateState?: string | null;
  appliedMultiplier?: number | null;
  labelVi?: string | null;
  labelEn?: string | null;
  isHardGateLocked?: boolean | null;
  decisionDateUtc?: string | null;
  rawOptimalKelly?: number | null;
  reason?: string | null;
  frozenByMissingData?: boolean | null;
}

export interface EffectiveGateBuilderInput {
  spotPrice: number | null;
  mvrv?: number | null;
  realizedPrice?: number | null;
  trueMarketMean?: number | null;
  sthCostBasis?: number | null;
  sma200w?: number | null;
  powerLawFairValue?: number | null;
  etfNetFlow7dUsdM?: number | null;
  etfNetFlow30dUsdM?: number | null;
  coinbasePremiumPct?: number | null;
  fedNetLiquidity4wRocPct?: number | null;
  vixIndex?: number | null;
  yieldCurve10y2y?: number | null;
  bmaProbUpPct?: number | null;
  bmaBias?: 'BULLISH' | 'NEUTRAL' | 'BEARISH' | null;
  hmmBearishProb?: number | null;
  rawPillarMultiplier?: number | null;
  rawKellyMultiplier?: number | null;
  rawCapitulationUnlocked?: boolean | null;
  rawZoneVi?: string | null;
  rawZoneEn?: string | null;
  sthStale?: boolean;
  oiStale?: boolean;
  etfStale?: boolean;
  persistedGate?: PersistedStrategyGateSnapshot | null;
  isVi?: boolean;
}

export interface EffectiveGateSnapshot {
  schemaVersion: string;
  appliedMultiplier: number;
  gateState: V61GateState;
  isHardGateLocked: boolean;
  effectiveCapitulationUnlocked: boolean;
  labelVi: string;
  labelEn: string;
  zoneVi: string;
  zoneEn: string;
  summaryVi: string;
  summaryEn: string;
  reasonCode: string;
  minMultiplier: number;
  maxMultiplier: number;
  rawPillarMultiplier: number | null;
  rawKellyMultiplier: number | null;
  rawCapitulationUnlocked: boolean;
  rawZoneVi: string | null;
  rawZoneEn: string | null;
  source: 'persisted_hysteresis_gate' | 'v61_hard_gate_live';
  frozenByMissingData: boolean;
  excludedStaleMetrics: string[];
  decisionDateUtc: string | null;
  v61Decision: V61HardGateDecision;
}

const VALID_GATE_STATES = new Set<V61GateState>([
  'DEEP_DISCOUNT_UNCONFIRMED',
  'ACCUMULATION_STABILIZING',
  'CONFIRMED_INFLOW_ACCUMULATION',
  'DISTRIBUTION_TAKE_PROFIT',
  'FAIR_VALUE_CAUTIOUS',
  'FAIR_VALUE_DISCIPLINED',
]);

function round2(val: number): number {
  return Number(val.toFixed(2));
}

function toFiniteOrNull(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? round2(val) : null;
}

function normalizeGateState(raw: string | null | undefined, fallback: V61GateState): V61GateState {
  if (raw && VALID_GATE_STATES.has(raw as V61GateState)) {
    return raw as V61GateState;
  }
  return fallback;
}

function deriveZoneLabels(
  gateState: V61GateState,
  v61Decision: V61HardGateDecision,
  rawZoneVi?: string | null,
  rawZoneEn?: string | null,
  isHardGateLocked?: boolean
): { zoneVi: string; zoneEn: string } {
  if (gateState === 'CONFIRMED_INFLOW_ACCUMULATION') {
    return {
      zoneVi: rawZoneVi || 'Tích Lũy Xác Nhận Dòng Tiền',
      zoneEn: rawZoneEn || 'CONFIRMED_ACCUMULATION',
    };
  }
  if (gateState === 'DISTRIBUTION_TAKE_PROFIT') {
    return {
      zoneVi: 'Phân Phối & Chốt Lời Dần',
      zoneEn: 'DISTRIBUTION_TAKE_PROFIT',
    };
  }
  if (gateState === 'FAIR_VALUE_CAUTIOUS' || gateState === 'FAIR_VALUE_DISCIPLINED') {
    return {
      zoneVi: rawZoneVi || v61Decision.labelVi,
      zoneEn: rawZoneEn || gateState,
    };
  }
  if (gateState === 'DEEP_DISCOUNT_UNCONFIRMED' || isHardGateLocked) {
    return {
      zoneVi: 'Vùng Chiết Khấu Sâu — Khóa An Toàn (Chờ Xác Nhận)',
      zoneEn: 'DEEP_DISCOUNT_UNCONFIRMED',
    };
  }
  return {
    zoneVi: rawZoneVi || v61Decision.labelVi,
    zoneEn: rawZoneEn || 'STABILIZING_NEUTRAL',
  };
}

/**
 * Single Source of Truth builder for Effective Hard Gate sizing, lock status, and raw_* fields.
 * Used across Worker JSON (/api/v1/public/snapshot, /api/terminal-state), Markdown brief,
 * Cloudflare SSR HTML digest, OG cards, Telegram alerts, and React frontend hooks.
 * Does NOT alter any Hard Gate thresholds (delegates strictly to evaluateV61HardGate).
 */
export function buildEffectiveGate(input: EffectiveGateBuilderInput, onCandidate?: (candidate: V61HardGateDecision) => void): EffectiveGateSnapshot {
  const safeSpot = typeof input.spotPrice === 'number' && Number.isFinite(input.spotPrice) && input.spotPrice > 0
    ? input.spotPrice
    : 1;
  const rawPillar = toFiniteOrNull(input.rawPillarMultiplier);
  const rawKelly = toFiniteOrNull(input.rawKellyMultiplier);

  const excludedStaleMetrics: string[] = [];
  const effectiveSthCostBasis = input.sthStale ? null : (input.sthCostBasis ?? null);
  if (input.sthStale && input.sthCostBasis != null) {
    excludedStaleMetrics.push('sth_realized_price');
  }
  if (input.oiStale) {
    excludedStaleMetrics.push('oi_aggregated');
  }
  const etfMissingOrStale =
    Boolean(input.etfStale) ||
    input.etfNetFlow7dUsdM === null ||
    input.etfNetFlow7dUsdM === undefined ||
    !Number.isFinite(input.etfNetFlow7dUsdM);
  if (etfMissingOrStale) {
    excludedStaleMetrics.push('etf_flows_7d');
  }
  const mvrvUnavailable =
    input.mvrv === null || input.mvrv === undefined || !Number.isFinite(input.mvrv) || input.mvrv <= 0;
  if (mvrvUnavailable) {
    excludedStaleMetrics.push('realized_price_mvrv');
  }

  const v61Input: V61HardGateInput = {
    spotPrice: safeSpot,
    mvrv: !mvrvUnavailable ? (input.mvrv as number) : null,
    realizedPrice: input.realizedPrice ?? null,
    trueMarketMean: input.trueMarketMean ?? null,
    sthCostBasis: effectiveSthCostBasis,
    sma200w: typeof input.sma200w === 'number' && Number.isFinite(input.sma200w) ? input.sma200w : safeSpot,
    powerLawFairValue:
      typeof input.powerLawFairValue === 'number' && Number.isFinite(input.powerLawFairValue)
        ? input.powerLawFairValue
        : safeSpot,
    etfNetFlow7dUsdM: input.etfNetFlow7dUsdM ?? null,
    etfNetFlow30dUsdM: input.etfNetFlow30dUsdM ?? null,
    etfStale: Boolean(input.etfStale),
    coinbasePremiumPct: input.coinbasePremiumPct ?? null,
    fedNetLiquidity4wRocPct: input.fedNetLiquidity4wRocPct ?? null,
    vixIndex: input.vixIndex ?? null,
    yieldCurve10y2y: input.yieldCurve10y2y ?? null,
    bmaProbUpPct: input.bmaProbUpPct ?? null,
    bmaBias: input.bmaBias ?? null,
    hmmBearishProb: input.hmmBearishProb ?? null,
    rawKellyMultiplier: rawKelly ?? 1.0,
    rawPillarMultiplier: rawPillar ?? 1.0,
    isVi: input.isVi ?? true,
  };

  const v61Decision = evaluateV61HardGate(v61Input);
  if (input.oiStale) {
    const oiWarnVi = 'Open Interest (OI) đã quá 30 phút (stale) — đã tự loại khỏi Gate để tránh sai số.';
    const oiWarnEn = 'Aggregated OI is stale (>30m) — excluded from Hard Gate decisions.';
    v61Decision.indicatorHealth = {
      ...v61Decision.indicatorHealth,
      alertTextVi: v61Decision.indicatorHealth.alertTextVi
        ? `${v61Decision.indicatorHealth.alertTextVi} · ${oiWarnVi}`
        : oiWarnVi,
      alertTextEn: v61Decision.indicatorHealth.alertTextEn
        ? `${v61Decision.indicatorHealth.alertTextEn} · ${oiWarnEn}`
        : oiWarnEn,
    };
  }
  v61Decision.excludedStaleMetrics = excludedStaleMetrics;
  // Hysteresis needs the candidate before applying a persisted limit.
  onCandidate?.(v61Decision);
  const persisted = input.persistedGate;
  const hasPersisted =
    persisted != null &&
    typeof persisted.appliedMultiplier === 'number' &&
    Number.isFinite(persisted.appliedMultiplier) &&
    persisted.appliedMultiplier >= 0 &&
    // A previous limit can delay an increase, never a risk reduction.
    round2(persisted.appliedMultiplier) <= v61Decision.appliedMultiplier &&
    !(persisted.gateState === 'CONFIRMED_INFLOW_ACCUMULATION' &&
      v61Decision.gateState !== 'CONFIRMED_INFLOW_ACCUMULATION');

  if (hasPersisted && persisted) {
    const appliedMultiplier = round2(persisted.appliedMultiplier as number);
    const gateState = normalizeGateState(persisted.gateState, v61Decision.gateState);
    const isHardGateLocked = v61Decision.isHardGateLocked ||
      (persisted.isHardGateLocked ?? gateState !== 'CONFIRMED_INFLOW_ACCUMULATION');
    const effectiveCapitulationUnlocked =
      !isHardGateLocked && gateState === 'CONFIRMED_INFLOW_ACCUMULATION';
    const held = appliedMultiplier < v61Decision.appliedMultiplier || gateState !== v61Decision.gateState;
    const labelVi = persisted.labelVi || (held ? 'Giữ giới hạn đã ghi nhận' : v61Decision.labelVi);
    const labelEn = persisted.labelEn || (held ? 'Previous limit retained' : v61Decision.labelEn);
    const summaryVi = held ? 'Giữ giới hạn đã ghi nhận ở ' + appliedMultiplier.toFixed(2) + '×.' : v61Decision.reasonVi;
    const summaryEn = held ? 'Previous limit retained at ' + appliedMultiplier.toFixed(2) + 'x.' : v61Decision.reasonEn;
    const zones = held ? { zoneVi: labelVi, zoneEn: labelEn } : deriveZoneLabels(
      gateState, v61Decision, input.rawZoneVi, input.rawZoneEn, isHardGateLocked
    );
    const minMultiplier = Math.min(v61Decision.minMultiplier, appliedMultiplier);
    const maxMultiplier = held ? appliedMultiplier : v61Decision.maxMultiplier;

    return {
      schemaVersion: PUBLIC_SNAPSHOT_SCHEMA_VERSION,
      appliedMultiplier,
      gateState,
      isHardGateLocked,
      effectiveCapitulationUnlocked,
      labelVi,
      labelEn,
      zoneVi: zones.zoneVi,
      zoneEn: zones.zoneEn,
      summaryVi,
      summaryEn,
      reasonCode: persisted.reason || gateState,
      minMultiplier,
      maxMultiplier,
      rawPillarMultiplier: rawPillar,
      rawKellyMultiplier: rawKelly ?? round2(v61Decision.rawOptimalKelly),
      rawCapitulationUnlocked: Boolean(input.rawCapitulationUnlocked),
      rawZoneVi: input.rawZoneVi ?? null,
      rawZoneEn: input.rawZoneEn ?? null,
      source: 'persisted_hysteresis_gate',
      frozenByMissingData: Boolean(persisted.frozenByMissingData),
      excludedStaleMetrics,
      decisionDateUtc: persisted.decisionDateUtc ?? null,
      v61Decision: {
        ...v61Decision, gateState, labelVi, labelEn, isHardGateLocked, appliedMultiplier,
        minMultiplier, maxMultiplier, reasonVi: summaryVi, reasonEn: summaryEn,
        scaleOutActive: gateState === 'DISTRIBUTION_TAKE_PROFIT',
      },
    };
  }

  const appliedMultiplier = round2(v61Decision.appliedMultiplier);
  const effectiveCapitulationUnlocked =
    !v61Decision.isHardGateLocked && v61Decision.gateState === 'CONFIRMED_INFLOW_ACCUMULATION';
  const zones = deriveZoneLabels(
    v61Decision.gateState,
    v61Decision,
    input.rawZoneVi,
    input.rawZoneEn,
    v61Decision.isHardGateLocked
  );

  return {
    schemaVersion: PUBLIC_SNAPSHOT_SCHEMA_VERSION,
    appliedMultiplier,
    gateState: v61Decision.gateState,
    isHardGateLocked: v61Decision.isHardGateLocked,
    effectiveCapitulationUnlocked,
    labelVi: v61Decision.labelVi,
    labelEn: v61Decision.labelEn,
    zoneVi: zones.zoneVi,
    zoneEn: zones.zoneEn,
    summaryVi: v61Decision.reasonVi,
    summaryEn: v61Decision.reasonEn,
    reasonCode: v61Decision.gateState,
    minMultiplier: v61Decision.minMultiplier,
    maxMultiplier: v61Decision.maxMultiplier,
    rawPillarMultiplier: rawPillar,
    rawKellyMultiplier: rawKelly ?? round2(v61Decision.rawOptimalKelly),
    rawCapitulationUnlocked: Boolean(input.rawCapitulationUnlocked),
    rawZoneVi: input.rawZoneVi ?? null,
    rawZoneEn: input.rawZoneEn ?? null,
    source: 'v61_hard_gate_live',
    frozenByMissingData: false,
    excludedStaleMetrics,
    decisionDateUtc: null,
    v61Decision,
  };
}

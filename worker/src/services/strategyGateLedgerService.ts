import { evaluateV61HardGate, type V61GateState } from '../../../src/domain/quant/v61HardGateEngine';

export interface StrategyGateEventRow {
  id: number;
  date_utc: string;
  timestamp_utc: string;
  prev_gate_state: string | null;
  new_gate_state: V61GateState;
  gate_label_vi: string;
  spot_price: number;
  mvrv: number;
  coinbase_premium_pct: number | null;
  etf_7d_usd_m: number | null;
  bma_prob_up_pct: number | null;
  raw_kelly: number;
  applied_multiplier: number;
  prev_event_hash: string;
  event_hash: string;
  anchor_ledger_hash: string | null;
}

const CREATE_STRATEGY_GATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS strategy_gate_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date_utc TEXT NOT NULL,
  timestamp_utc TEXT NOT NULL,
  prev_gate_state TEXT,
  new_gate_state TEXT NOT NULL,
  gate_label_vi TEXT NOT NULL,
  spot_price REAL NOT NULL,
  mvrv REAL NOT NULL,
  coinbase_premium_pct REAL,
  etf_7d_usd_m REAL,
  bma_prob_up_pct REAL,
  raw_kelly REAL NOT NULL,
  applied_multiplier REAL NOT NULL,
  prev_event_hash TEXT NOT NULL,
  event_hash TEXT NOT NULL,
  anchor_ledger_hash TEXT
)`;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function buildCanonicalStrategyGatePayload(params: {
  timestampUtc: string;
  prevEventHash: string;
  prevGateState: string | null;
  newGateState: string;
  spotPrice: number;
  mvrv: number;
  coinbasePremiumPct: number | null;
  etf7dUsdM: number | null;
  bmaProbUpPct: number | null;
  rawKelly: number;
  appliedMultiplier: number;
  anchorLedgerHash: string | null;
}): string {
  return JSON.stringify({
    time: params.timestampUtc,
    prev: params.prevEventHash,
    from: params.prevGateState ?? null,
    to: params.newGateState,
    spot: Number(params.spotPrice.toFixed(2)),
    mvrv: Number(params.mvrv.toFixed(4)),
    cb: params.coinbasePremiumPct !== null ? Number(params.coinbasePremiumPct.toFixed(4)) : null,
    etf7d: params.etf7dUsdM !== null ? Number(params.etf7dUsdM.toFixed(2)) : null,
    bma: params.bmaProbUpPct !== null ? Number(params.bmaProbUpPct.toFixed(2)) : null,
    kelly: Number(params.rawKelly.toFixed(2)),
    mult: Number(params.appliedMultiplier.toFixed(2)),
    anchor: params.anchorLedgerHash ?? null,
  });
}

async function ensureStrategyGateTable(db: D1Database | undefined): Promise<void> {
  if (!db) return;
  try {
    await db.prepare(CREATE_STRATEGY_GATE_TABLE_SQL).run();
  } catch {
    // Non-fatal in mock/read-only DBs
  }
}

export const GATE_HYSTERESIS_DWELL_MS = 6 * 3600_000;

const GATE_RISK_RANK: Record<string, number> = {
  DISTRIBUTION_TAKE_PROFIT: 0,
  DEEP_DISCOUNT_UNCONFIRMED: 1,
  FAIR_VALUE_CAUTIOUS: 1,
  FAIR_VALUE_DISCIPLINED: 2,
  ACCUMULATION_STABILIZING: 3,
  CONFIRMED_INFLOW_ACCUMULATION: 4,
};

export function shouldTransitionStrategyGate(params: {
  latest: {
    new_gate_state: string;
    timestamp_utc: string;
    applied_multiplier: number;
  } | null;
  candidateState: V61GateState;
  candidateMultiplier?: number;
  etfNetFlow7dUsdM: number | null;
  etfStale?: boolean;
  coinbasePremiumPct: number | null;
  nowMs?: number;
}): { allow: boolean; reason: 'initial' | 'same_state' | 'missing_data_freeze' | 'hysteresis_hold' | 'safety_override' | 'transition' } {
  const { latest, candidateState, candidateMultiplier, etfNetFlow7dUsdM, etfStale, coinbasePremiumPct } = params;
  const nowMs = params.nowMs ?? Date.now();
  const missing = !Number.isFinite(etfNetFlow7dUsdM) || !!etfStale || !Number.isFinite(coinbasePremiumPct);
  if ((!latest && missing) || (latest && !Number.isFinite(latest.applied_multiplier)) ||
      ('candidateMultiplier' in params && !Number.isFinite(candidateMultiplier))) {
    return {allow:false,reason:'missing_data_freeze'};
  }
  if (!latest) return { allow:true,reason:'initial' };
  // A lower risk rank is not a safety override if it actually increases sizing.
  const delta = typeof candidateMultiplier === 'number' && Number.isFinite(candidateMultiplier)
    ? candidateMultiplier - latest.applied_multiplier : 0;
  if (latest.new_gate_state === candidateState && Math.abs(delta) <= 1e-6) {
    return { allow: false, reason: 'same_state' };
  }
  const saferState = candidateState === 'DISTRIBUTION_TAKE_PROFIT' ||
    (GATE_RISK_RANK[candidateState] ?? 9) < (GATE_RISK_RANK[latest.new_gate_state] ?? 9);
  if (delta < -1e-6 || (delta <= 1e-6 && saferState)) {
    return { allow: true, reason: 'safety_override' };
  }
  if (missing) {
    return { allow: false, reason: 'missing_data_freeze' };
  }
  // Hysteresis Dwell Guard: require >= 6 hours since last transition before loosening again
  const lastMs = Date.parse(latest.timestamp_utc || '');
  if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs) || nowMs - lastMs < GATE_HYSTERESIS_DWELL_MS) {
    return { allow: false, reason: 'hysteresis_hold' };
  }
  return { allow: true, reason: 'transition' };
}

export async function recordStrategyGateTransition(
  db: D1Database | undefined,
  params: {
    spotPrice: number;
    mvrv: number | null;
    realizedPrice: number | null;
    trueMarketMean: number;
    sthCostBasis: number;
    sma200w: number;
    powerLawFairValue: number;
    etfNetFlow7dUsdM: number | null;
    etfNetFlow30dUsdM: number | null;
    etfStale?: boolean;
    sthStale?: boolean;
    oiStale?: boolean;
    coinbasePremiumPct: number | null;
    vixIndex?: number | null;
    fedNetLiquidity4wRocPct?: number | null;
    bmaProbUpPct: number | null;
    hmmBearishProb?: number | null;
    rawKellyMultiplier: number;
    rawPillarMultiplier: number;
    candidate?: ReturnType<typeof evaluateV61HardGate>;
    latest?: StrategyGateEventRow | null;
  }
): Promise<{ inserted: boolean; gateState: V61GateState; appliedMultiplier: number }> {
  const decision = params.candidate ?? evaluateV61HardGate({
    spotPrice: params.spotPrice,
    mvrv: params.mvrv,
    realizedPrice: params.realizedPrice,
    trueMarketMean: params.trueMarketMean,
    sthCostBasis: params.sthStale ? null : params.sthCostBasis,
    sma200w: params.sma200w,
    powerLawFairValue: params.powerLawFairValue,
    etfNetFlow7dUsdM: params.etfNetFlow7dUsdM,
    etfNetFlow30dUsdM: params.etfNetFlow30dUsdM,
    etfStale: params.etfStale,
    coinbasePremiumPct: params.oiStale ? null : params.coinbasePremiumPct,
    vixIndex: params.vixIndex ?? null,
    fedNetLiquidity4wRocPct: params.fedNetLiquidity4wRocPct ?? null,
    bmaProbUpPct: params.bmaProbUpPct,
    hmmBearishProb: params.hmmBearishProb ?? null,
    rawKellyMultiplier: params.rawKellyMultiplier,
    rawPillarMultiplier: params.rawPillarMultiplier,
    isVi: true,
  });

  if (!db || !Number.isFinite(params.spotPrice) || params.spotPrice <= 1000) {
    return {
      inserted: false,
      gateState: decision.gateState,
      appliedMultiplier: decision.appliedMultiplier,
    };
  }

  if (params.latest === undefined) await ensureStrategyGateTable(db);

  const latest = params.latest !== undefined ? params.latest : await db
    .prepare(
      'SELECT new_gate_state, timestamp_utc, applied_multiplier, etf_7d_usd_m, coinbase_premium_pct, event_hash FROM strategy_gate_events ORDER BY id DESC LIMIT 1'
    )
    .first<{
      new_gate_state: V61GateState;
      timestamp_utc: string;
      applied_multiplier: number;
      etf_7d_usd_m: number | null;
      coinbase_premium_pct: number | null;
      event_hash: string;
    }>()
    .catch(() => null);

  const transitionCheck = shouldTransitionStrategyGate({
    latest,
    candidateState: decision.gateState,
    candidateMultiplier: decision.appliedMultiplier,
    etfNetFlow7dUsdM: params.etfNetFlow7dUsdM,
    etfStale: params.etfStale,
    coinbasePremiumPct: params.coinbasePremiumPct,
  });

  if (!transitionCheck.allow) {
    return {
      inserted: false,
      gateState: latest?.new_gate_state ?? decision.gateState,
      appliedMultiplier: latest && Number.isFinite(latest.applied_multiplier) ? latest.applied_multiplier : 0,
    };
  }
  // Hash purity: NEVER backfill stale ETF/Coinbase values into the immutable SHA-256 event log!
  // Record the exact raw observed values at decision time (null stays null).

  const latestLedger = await db
    .prepare('SELECT entry_hash FROM forecast_ledger ORDER BY idx DESC LIMIT 1')
    .first<{ entry_hash: string }>()
    .catch(() => null);

  const now = new Date();
  const timestampUtc = now.toISOString();
  const dateUtc = timestampUtc.slice(0, 10);
  const prevEventHash = latest?.event_hash || '0'.repeat(64);
  const prevGateState = latest?.new_gate_state ?? null;
  const anchorLedgerHash = latestLedger?.entry_hash ?? null;

  const mvrvForAudit = params.mvrv !== null && Number.isFinite(params.mvrv) ? params.mvrv : -1;
  const payload = buildCanonicalStrategyGatePayload({
    timestampUtc,
    prevEventHash,
    prevGateState,
    newGateState: decision.gateState,
    spotPrice: params.spotPrice,
    mvrv: mvrvForAudit,
    coinbasePremiumPct: params.coinbasePremiumPct,
    etf7dUsdM: params.etfNetFlow7dUsdM,
    bmaProbUpPct: params.bmaProbUpPct,
    rawKelly: decision.rawOptimalKelly,
    appliedMultiplier: decision.appliedMultiplier,
    anchorLedgerHash,
  });
  const eventHash = await sha256Hex(payload);

  await db
    .prepare(
      `INSERT INTO strategy_gate_events (
        date_utc, timestamp_utc, prev_gate_state, new_gate_state, gate_label_vi,
        spot_price, mvrv, coinbase_premium_pct, etf_7d_usd_m, bma_prob_up_pct,
        raw_kelly, applied_multiplier, prev_event_hash, event_hash, anchor_ledger_hash
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      dateUtc,
      timestampUtc,
      prevGateState,
      decision.gateState,
      decision.labelVi,
      Number(params.spotPrice.toFixed(2)),
      Number(mvrvForAudit.toFixed(4)),
      params.coinbasePremiumPct !== null ? Number(params.coinbasePremiumPct.toFixed(4)) : null,
      params.etfNetFlow7dUsdM !== null ? Number(params.etfNetFlow7dUsdM.toFixed(2)) : null,
      params.bmaProbUpPct !== null ? Number(params.bmaProbUpPct.toFixed(2)) : null,
      Number(decision.rawOptimalKelly.toFixed(2)),
      Number(decision.appliedMultiplier.toFixed(2)),
      prevEventHash,
      eventHash,
      anchorLedgerHash
    )
    .run();

  return {
    inserted: true,
    gateState: decision.gateState,
    appliedMultiplier: decision.appliedMultiplier,
  };
}

export async function readStrategyGateEvents(
  db: D1Database | undefined,
  limit = 30
): Promise<StrategyGateEventRow[]> {
  if (!db) return [];
  const select = () => db
    .prepare(
      'SELECT id, date_utc, timestamp_utc, prev_gate_state, new_gate_state, gate_label_vi, spot_price, mvrv, coinbase_premium_pct, etf_7d_usd_m, bma_prob_up_pct, raw_kelly, applied_multiplier, prev_event_hash, event_hash, anchor_ledger_hash FROM strategy_gate_events ORDER BY id DESC LIMIT ?'
    )
    .bind(Math.max(1, Math.min(100, limit)))
    .all<StrategyGateEventRow>();
  try { return (await select()).results ?? []; }
  catch (err) {
    // Only initialize on a missing table. A failed read must not look like genesis.
    if (!/no such table.*strategy_gate_events/i.test(String(err))) throw err;
    await ensureStrategyGateTable(db);
    return (await select()).results ?? [];
  }
}

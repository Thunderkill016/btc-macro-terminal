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

export async function recordStrategyGateTransition(
  db: D1Database | undefined,
  params: {
    spotPrice: number;
    mvrv: number;
    realizedPrice: number;
    trueMarketMean: number;
    sthCostBasis: number;
    sma200w: number;
    powerLawFairValue: number;
    etfNetFlow7dUsdM: number | null;
    etfNetFlow30dUsdM: number | null;
    coinbasePremiumPct: number | null;
    bmaProbUpPct: number | null;
    rawKellyMultiplier: number;
    rawPillarMultiplier: number;
  }
): Promise<{ inserted: boolean; gateState: V61GateState; appliedMultiplier: number }> {
  const decision = evaluateV61HardGate({
    spotPrice: params.spotPrice,
    mvrv: params.mvrv,
    realizedPrice: params.realizedPrice,
    trueMarketMean: params.trueMarketMean,
    sthCostBasis: params.sthCostBasis,
    sma200w: params.sma200w,
    powerLawFairValue: params.powerLawFairValue,
    etfNetFlow7dUsdM: params.etfNetFlow7dUsdM,
    etfNetFlow30dUsdM: params.etfNetFlow30dUsdM,
    coinbasePremiumPct: params.coinbasePremiumPct,
    bmaProbUpPct: params.bmaProbUpPct,
    rawKellyMultiplier: params.rawKellyMultiplier,
    rawPillarMultiplier: params.rawPillarMultiplier,
    isVi: true,
  });

  if (!db || params.spotPrice <= 1000) {
    return {
      inserted: false,
      gateState: decision.gateState,
      appliedMultiplier: decision.appliedMultiplier,
    };
  }

  await ensureStrategyGateTable(db);

  const latest = await db
    .prepare(
      'SELECT new_gate_state, event_hash FROM strategy_gate_events ORDER BY id DESC LIMIT 1'
    )
    .first<{ new_gate_state: string; event_hash: string }>()
    .catch(() => null);

  if (latest && latest.new_gate_state === decision.gateState) {
    return {
      inserted: false,
      gateState: decision.gateState,
      appliedMultiplier: decision.appliedMultiplier,
    };
  }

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

  const payload = buildCanonicalStrategyGatePayload({
    timestampUtc,
    prevEventHash,
    prevGateState,
    newGateState: decision.gateState,
    spotPrice: params.spotPrice,
    mvrv: params.mvrv,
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
      Number(params.mvrv.toFixed(4)),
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
  await ensureStrategyGateTable(db);
  const res = await db
    .prepare(
      'SELECT id, date_utc, timestamp_utc, prev_gate_state, new_gate_state, gate_label_vi, spot_price, mvrv, coinbase_premium_pct, etf_7d_usd_m, bma_prob_up_pct, raw_kelly, applied_multiplier, prev_event_hash, event_hash, anchor_ledger_hash FROM strategy_gate_events ORDER BY id DESC LIMIT ?'
    )
    .bind(Math.max(1, Math.min(100, limit)))
    .all<StrategyGateEventRow>()
    .catch(() => ({ results: [] as StrategyGateEventRow[] }));

  return res.results || [];
}

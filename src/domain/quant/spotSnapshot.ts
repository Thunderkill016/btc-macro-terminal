import { DEFAULT_MAX_AGE_MS } from './dataContractGuards';
import { isMultiplier, type FundedComparison } from './fundedDca';
import { PUBLIC_SNAPSHOT_SCHEMA_VERSION } from './effectiveGateBuilder';
import type { V61GateState } from './v61HardGateEngine';

export type Reading = {
  price: number | null;
  change: number | null;
  rate: number | null;
  score: number | null;
  mvrv: number | null;
  realized: number | null;
  ma: number | null;
  etf: number | null;
  etfDate: string | null;
  time: string | null;
  gateTime: string | null;
  gate: { multiplier: number; state: V61GateState; locked: boolean; vi: string; en: string } | null;
  matured: number | null;
  total: number | null;
  funded: FundedComparison | null;
  issues: string[];
};
const states: V61GateState[] = [
  'DEEP_DISCOUNT_UNCONFIRMED',
  'ACCUMULATION_STABILIZING',
  'CONFIRMED_INFLOW_ACCUMULATION',
  'DISTRIBUTION_TAKE_PROFIT',
  'FAIR_VALUE_CAUTIOUS',
  'FAIR_VALUE_DISCIPLINED',
];
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const positive = (x: unknown) => ((num(x) ?? 0) > 0 ? (x as number) : null);
const str = (x: unknown) => (typeof x === 'string' ? x : null);
const fresh = (iso: string | null, ttl: number, now: number) => {
  const age = now - Date.parse(iso ?? '');
  return Number.isFinite(age) && age >= -60_000 && age <= ttl;
};

// One wire boundary for the browser and the status endpoint. Check source
// timestamps on every tick, even if a cached response said it was fresh.
export function readSpotSnapshot(input: unknown, now = Date.now()): Reading {
  const s = input as Record<string, any> | null;
  const v = s?.valuation,
    q = s?.quant,
    g = s?.effective_gate;
  const outcome = s?.sha256_ledger_summary?.realized_30d_outcomes;
  const time = str(s?.as_of?.spot_utc),
    etfDate = str(s?.as_of?.etf_date);
  const price = positive(s?.spot_usd),
    score = num(v?.cycleScore);
  const mvrv = positive(v?.mvrv),
    etf = num(s?.etf_flows?.flow7dMillionsUSD);
  const flag = (key: string) =>
    Array.isArray(s?.freshness_registry) &&
    s.freshness_registry.some((r: any) => r?.metric === key && r?.stale === false);
  const issues: string[] = [];
  if (
    s?.schema_version !== PUBLIC_SNAPSHOT_SCHEMA_VERSION ||
    s.read_only !== true ||
    !fresh(str(s?.generated_at_utc), DEFAULT_MAX_AGE_MS.spot, now)
  )
    issues.push('snapshot');
  if (
    price === null ||
    price !== v?.spotPriceUsd ||
    !flag('spot_usd') ||
    !fresh(time, DEFAULT_MAX_AGE_MS.spot, now)
  )
    issues.push('spot');
  if (score === null || score < 0 || score > 100 || mvrv === null) issues.push('valuation');
  if (etf === null || !flag('etf_flows_7d') || !fresh(etfDate, DEFAULT_MAX_AGE_MS.etf_flows, now))
    issues.push('ETF');
  const m = g?.applied_multiplier;
  if (
    !isMultiplier(m) ||
    !states.includes(g?.gate_state) ||
    typeof g?.is_hard_gate_locked !== 'boolean' ||
    s?.primary_conclusion?.gate_state !== g.gate_state ||
    s?.primary_conclusion?.is_hard_gate_locked !== g.is_hard_gate_locked ||
    [
      s?.applied_multiplier,
      v?.applied_multiplier,
      v?.dcaMultiplier,
      q?.applied_multiplier,
      q?.recommendedMultiplier,
      q?.dcaMultiplier,
      q?.effectiveGate?.appliedMultiplier,
      s?.primary_conclusion?.action_multiplier,
    ].some((x) => x !== m)
  )
    issues.push('gate');
  const f = outcome?.funded_comparison;
  const validFunding =
    f?.basis === 'sealed_gate_next_utc_day' &&
    f.periods > 0 &&
    [
      f.periods,
      f.gate_return_pct,
      f.equal_return_pct,
      f.difference_pp,
      f.capital_usd_each,
      f.fee_bps,
      f.slippage_bps,
      f.gate_cash_usd,
    ].every(Number.isFinite);
  return {
    price,
    change: num(s?.spot?.priceChange24h),
    rate: positive(s?.spot?.p2pUsdtVnd),
    score,
    mvrv,
    realized: positive(q?.realizedPrice),
    ma: positive(v?.sma200wUsd),
    etf,
    etfDate,
    time,
    gateTime: str(s?.as_of?.gate_utc),
    gate: issues.length
      ? null
      : {
          multiplier: m,
          state: g.gate_state,
          locked: g.is_hard_gate_locked,
          vi: str(g.label_vi) || g.gate_state,
          en: str(g.label_en) || g.gate_state,
        },
    total: num(s?.sha256_ledger_summary?.total_entries),
    matured: num(outcome?.matured_30d_count),
    funded: validFunding ? f : null,
    issues,
  };
}

/** Stable USD-cent cap for a representative period, not a calendar scheduler. */
export function periodBudget(monthly: number, cadence: 'daily' | 'weekly' | 'monthly') {
  const divisor = cadence === 'daily' ? 30 : cadence === 'weekly' ? 4.33 : 1;
  return Number.isFinite(monthly) && monthly > 0 ? Math.floor((monthly * 100) / divisor) / 100 : 0;
}

export function simulateSpot(periodUsd: number, multiplier: number, price: number, costBps: number) {
  if (
    !(periodUsd > 0 && price > 0 && isMultiplier(multiplier) && costBps >= 0 && costBps < 10000) ||
    ![periodUsd, price, periodUsd * multiplier].every(Number.isFinite)
  )
    return null;
  // The planned contribution is a ceiling. No implicit credit or recycled reserves.
  const budget = Math.floor(periodUsd * 100 + 1e-8) / 100;
  if (!budget) return null;
  const spend = Math.min(budget, Math.round(budget * multiplier * 100) / 100);
  const btc = (spend * (1 - costBps / 10000)) / price;
  if (![budget, spend, btc].every(Number.isFinite)) return null;
  return { spend, cash: Number((budget - spend).toFixed(2)), btc };
}

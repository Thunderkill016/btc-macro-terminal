import { describe, expect, it } from 'vitest';
import { etfGateObservation, DEFAULT_MAX_AGE_MS } from '../../../src/domain/quant/dataContractGuards';
import { buildEffectiveGate } from '../../../src/domain/quant/effectiveGateBuilder';
import { GATE_HYSTERESIS_DWELL_MS, shouldTransitionStrategyGate } from '../services/strategyGateLedgerService';

const timestamp = '2026-12-01T03:00:00Z';
const state = 'DEEP_DISCOUNT_UNCONFIRMED' as const;
const base = {
  latest: { new_gate_state: state, timestamp_utc: timestamp, applied_multiplier: 0.8 },
  candidateState: state,
  candidateMultiplier: 0.58,
  etfNetFlow7dUsdM: -900,
  coinbasePremiumPct: null,
  nowMs: Date.parse(timestamp) + 1,
};
const live = {
  spotPrice: 46000, mvrv: 0.9, etfNetFlow7dUsdM: -900, bmaProbUpPct: 30,
  sma200w:44000, sma200d:47000, realizedPrice:51000, sthCostBasis:49000, oiUsd:1e9, powerLawFairValue:60000, coinbasePremiumPct:0,
  rawKellyMultiplier: 1.32, rawPillarMultiplier: 1.2,
};

describe('strategy gate sizing within the same state', () => {
  it('tightens immediately even when ETF is stale and the state has not changed', () => {
    expect(shouldTransitionStrategyGate({ ...base, etfStale: true }).allow).toBe(true);
    expect(shouldTransitionStrategyGate({ ...base, candidateMultiplier: 0.8 }).allow).toBe(false);
  });

  it('requires fresh inputs and the full dwell period before restoring a larger size', () => {
    const raise = { ...base, latest: { ...base.latest, applied_multiplier: 0.58 },
      candidateMultiplier: 0.8, nowMs: Date.parse(timestamp) + GATE_HYSTERESIS_DWELL_MS };
    expect(shouldTransitionStrategyGate({ ...raise, nowMs: raise.nowMs - 1 }).allow).toBe(false);
    expect(shouldTransitionStrategyGate({ ...raise, etfStale: true }).allow).toBe(false);
    expect(shouldTransitionStrategyGate({ ...raise, etfNetFlow7dUsdM: null }).allow).toBe(false);
    expect(shouldTransitionStrategyGate(raise).allow).toBe(false);
    expect(shouldTransitionStrategyGate({...raise,coinbasePremiumPct:0}).allow).toBe(true);
  });

  it('never lets the persisted value override a lower live decision', () => {
    const current = buildEffectiveGate(live);
    expect(current.gateState).toBe(state);
    expect(current.appliedMultiplier).toBe(0.58);
    const result = buildEffectiveGate({ ...live, persistedGate: { gateState: state, appliedMultiplier: 0.8 } });
    expect(result.appliedMultiplier).toBe(current.appliedMultiplier);
    expect(result.isHardGateLocked).toBe(true);
  });

  it('does not use an invalid timestamp or a lower risk rank to bypass the dwell', () => {
    const latest = { ...base.latest, applied_multiplier: 0.3 };
    const raise = { ...base, latest, candidateMultiplier: 0.5, candidateState: 'DISTRIBUTION_TAKE_PROFIT' as const };
    expect(shouldTransitionStrategyGate(raise).allow).toBe(false);
    expect(shouldTransitionStrategyGate({ ...raise, latest: { ...latest, timestamp_utc: 'invalid' } }).allow).toBe(false);
  });

  it('does not accept Coinbase as a replacement for missing or stale ETF flow', () => {
    for (const flow of [{ etfNetFlow7dUsdM: null }, { etfNetFlow7dUsdM: 500, etfStale: true }]) {
      const result = buildEffectiveGate({ ...live, ...flow, bmaProbUpPct: 60, coinbasePremiumPct: 0.1,
        persistedGate: { gateState: 'CONFIRMED_INFLOW_ACCUMULATION', appliedMultiplier: 1.5 } });
      expect(result.excludedStaleMetrics).toContain('etf_flows_7d');
      expect(result.appliedMultiplier).toBeLessThanOrEqual(0.8);
      expect(result.effectiveCapitulationUnlocked).toBe(false);
    }
  });

  it('preserves a zero allocation and coherent bounds during a hold', () => {
    const result = buildEffectiveGate({ ...live, persistedGate: { gateState: 'DISTRIBUTION_TAKE_PROFIT', appliedMultiplier: 0 } });
    expect(result).toMatchObject({ appliedMultiplier: 0, minMultiplier: 0, maxMultiplier: 0 });
    expect(result.v61Decision).toMatchObject({ appliedMultiplier: 0, scaleOutActive: true });
  });

  it('keeps a stricter persisted cap when live sizing rises', () => {
    const result = buildEffectiveGate({ ...live, persistedGate: { gateState: state, appliedMultiplier: 0.5 } });
    expect(result.appliedMultiplier).toBe(0.5);
    expect(result.v61Decision.appliedMultiplier).toBe(0.5);
    expect(result.summaryVi).toContain('0.50×');
    expect(result.source).toBe('persisted_hysteresis_gate');
  });
});

it('uses the source date and existing ETF age policy, preserving real zero flows', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  const input = { source: 'farside_etf_live', latestDateIso: '2026-12-01', flow7dMillionsUSD: 0, flow30dMillionsUSD: 100 };
  expect(etfGateObservation(input, now).flow7d).toBe(0);
  expect(etfGateObservation(input, now).freshness.age_ms).toBe(DEFAULT_MAX_AGE_MS.etf_flows);
  expect(etfGateObservation(input, now + 1).flow7d).toBeNull();
  for (const latestDateIso of [null, 'invalid', '2026-11-31', '2026-12-05']) {
    const observed = etfGateObservation({ ...input, latestDateIso }, now);
    expect(observed.freshness.excluded_from_gate).toBe(true);
    expect(observed.flow7d).toBeNull();
    expect(observed.flow30d).toBeNull();
  }
  const missing = etfGateObservation({ ...input, flow7dMillionsUSD: null }, now);
  expect(missing.freshness.stale).toBe(false);
  expect(missing.freshness.excluded_from_gate).toBe(true);
});

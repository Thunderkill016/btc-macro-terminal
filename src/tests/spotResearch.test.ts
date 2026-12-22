import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { fundedDca, type Seal } from '../domain/quant/fundedDca';
import { periodBudget, readSpotSnapshot, simulateSpot } from '../domain/quant/spotSnapshot';
import { scoreMaturedForecastLedger30d } from '../domain/quant/ledgerOutcomes';
import { buildEffectiveGate, PUBLIC_SNAPSHOT_SCHEMA_VERSION } from '../domain/quant/effectiveGateBuilder';
import { shouldTransitionStrategyGate } from '../../worker/src/services/strategyGateLedgerService';
import { buildPublicSnapshotData } from '../../worker/src/services/mcpServerService';
import { renderCrawlerDigestHtml } from '../../frontend-worker/index';

const now = Date.parse('2026-12-21T08:00:00Z');
const iso = new Date(now).toISOString();
const state = 'DEEP_DISCOUNT_UNCONFIRMED';
const fixture = () => ({
  schema_version: PUBLIC_SNAPSHOT_SCHEMA_VERSION,
  read_only: true,
  generated_at_utc: iso,
  as_of: { spot_utc: iso, etf_date: '2026-12-18T08:00:00Z', gate_utc: '2026-12-05' },
  spot_usd: 51000,
  applied_multiplier: 0.6,
  valuation: { spotPriceUsd: 51000, mvrv: 0.91, cycleScore: 88, applied_multiplier: 0.6, dcaMultiplier: 0.6 },
  effective_gate: { gate_state: state, is_hard_gate_locked: true, applied_multiplier: 0.6 },
  primary_conclusion: { gate_state: state, is_hard_gate_locked: true, action_multiplier: 0.6 },
  quant: {
    recommendedMultiplier: 0.6,
    dcaMultiplier: 0.6,
    applied_multiplier: 0.6,
    effectiveGate: { appliedMultiplier: 0.6 },
  },
  etf_flows: { flow7dMillionsUSD: 0 },
  freshness_registry: ['spot_usd', 'etf_flows_7d'].map((metric) => ({ metric, stale: false })),
});
const day = (n: number, price: number, mult?: number): Seal => {
  const timestamp = new Date(now + n * 86_400_000).toISOString();
  return {
    date_utc: timestamp.slice(0, 10),
    timestamp_utc: timestamp,
    spot_price: price,
    confluence_score: 88,
    events_json: JSON.stringify({ appliedMultiplier: mult }),
  };
};

describe('Spot overview and data quality', () => {
  it('binds displayed metrics to the exact evaluated code and input files', () => {
    execFileSync(process.execPath, ['scripts/research-summary.mjs', '--check']);
  });
  it('allows zero ETF flows and an old transition date, but expires ETF observations and future spot clocks', () => {
    const x = fixture();
    expect(readSpotSnapshot(x, now).gate?.multiplier).toBe(0.6);
    expect(readSpotSnapshot(x, now + 1).issues).toEqual(['ETF']);
    x.as_of.spot_utc = new Date(now + 61000).toISOString();
    expect(readSpotSnapshot(x, now).issues).toContain('spot');
  });
  it('does not size on missing fields, price staleness or conflicting multipliers', () => {
    expect(readSpotSnapshot(null, now).gate).toBeNull();
    const x = fixture();
    x.quant.effectiveGate.appliedMultiplier = 1.2;
    expect(readSpotSnapshot(x, now).gate).toBeNull();
    expect(readSpotSnapshot(fixture(), now + 600001).issues).toContain('spot');
    expect(readSpotSnapshot({ ...fixture(), etf_flows: null }, now).gate).toBeNull();
    expect(readSpotSnapshot({ ...fixture(), applied_multiplier: null }, now).gate).toBeNull();
  });
  it('caps at available funds and handles zero and invalid costs', () => {
    expect(periodBudget(15, 'monthly')).toBe(15);
    expect(periodBudget(15, 'daily')).toBe(0.5);
    expect(periodBudget(500, 'weekly')).toBe(115.47);
    expect(simulateSpot(100, 1.85, 10000, 0)).toEqual({ spend: 100, cash: 0, btc: 0.01 });
    expect(simulateSpot(100, 0, 10000, 5)?.cash).toBe(100);
    expect(simulateSpot(100, 0.6, 10000, 15)?.btc).toBeCloseTo(0.005991, 8);
    expect(simulateSpot(100, 0.6, 10000, -1)).toBeNull();
  });
  it('passes a real Worker response through the browser guard and the same inputs through SSR', async () => {
    const timestamp = Date.now();
    const gate = {
      new_gate_state: 'CONFIRMED_INFLOW_ACCUMULATION',
      applied_multiplier: 1.8,
      timestamp_utc: iso,
    };
    const term = {
      updatedAt: timestamp,
      live: { timestamp, price: 51000 },
      quant: {
        mvrv: 0.91,
        sma200w: 62000,
        confluenceScore: 88,
        raw_kelly_multiplier: 1.2,
        raw_recommended_multiplier: 2,
        effectiveGate: { appliedMultiplier: 1.8 },
      },
    };
    const etf = { flow7dMillionsUSD: -100, latestDateIso: new Date(timestamp).toISOString() };
    const cache: Record<string, unknown> = { terminal_state_v4: term, etf_flows_live_v4: etf };
    const db = {
      prepare(sql: string) {
        let key = '';
        return {
          bind(k: string) {
            key = k;
            return this;
          },
          async run() {
            return {};
          },
          async all() {
            return { results: sql.includes('strategy_gate_events') ? [gate] : [] };
          },
          async first() {
            return cache[key] ? { payload_json: JSON.stringify(cache[key]), updated_at: timestamp } : null;
          },
        };
      },
    };
    const result = await buildPublicSnapshotData({ DB: db } as any);
    const browser = readSpotSnapshot(result, timestamp);
    expect(browser.issues).toEqual([]);
    expect(browser.gate?.multiplier).toBe(0.74);
    const html = renderCrawlerDigestHtml(
      {
        price: 51000,
        mvrv: 0.91,
        score: 88,
        sma200w: 62000,
        etf7dUsdM: -100,
        lastUpdated: timestamp,
        spotSources: [],
      } as any,
      {
        term,
        etf,
        ledger: {
          totalEntries: 0,
          firstDate: null,
          lastDate: null,
          otsAnchors: 0,
          latestGateMult: 1.8,
          latestGateState: gate.new_gate_state,
        },
      }
    );
    expect(html).toContain('0.74×');
    expect(html).not.toContain('80.6%');
  });
});

describe('Risk limit precedence', () => {
  const args = {
    latest: { new_gate_state: state, timestamp_utc: iso, applied_multiplier: 0.8 },
    candidateState: state,
    etfNetFlow7dUsdM: -100,
    coinbasePremiumPct: null,
    nowMs: now + 1000,
  } as const;
  it('tightens in the same state immediately and delays increases', () => {
    expect(shouldTransitionStrategyGate({ ...args, candidateMultiplier: 0.6 }).reason).toBe(
      'safety_override'
    );
    expect(shouldTransitionStrategyGate({ ...args, candidateMultiplier: 0.8 }).reason).toBe('same_state');
    expect(
      shouldTransitionStrategyGate({
        ...args,
        candidateMultiplier: 0.8,
        latest: { ...args.latest, applied_multiplier: 0.6 },
      }).allow
    ).toBe(false);
  });
  it('does not let a stale ETF observation and a positive premium revive an old high limit', () => {
    const limit = buildEffectiveGate({
      spotPrice: 48000,
      mvrv: 0.93,
      etfStale: true,
      etfNetFlow7dUsdM: 300,
      coinbasePremiumPct: 0.12,
      rawKellyMultiplier: 1.6,
      rawPillarMultiplier: 2.1,
      bmaProbUpPct: 70,
      persistedGate: { appliedMultiplier: 1.8, gateState: 'CONFIRMED_INFLOW_ACCUMULATION' },
    });
    expect(limit.appliedMultiplier).toBeLessThanOrEqual(0.8);
    expect(limit.isHardGateLocked).toBe(true);
    expect(limit.excludedStaleMetrics).toContain('etf_flows_7d');
  });
});

describe('Same-capital replay', () => {
  it('only fills next day and carries unspent cash into later periods', () => {
    const c = fundedDca([day(2, 20000, 1), day(0, 30000, 0.5), day(1, 10000, 1.25)], 20000, 0, 0);
    expect(c).toMatchObject({
      periods: 2,
      capital_usd_each: 200,
      gate_cash_usd: 25,
      equal_nav_usd: 300,
      gate_nav_usd: 250,
      gate_return_pct: 25,
      difference_pp: -25,
    });
  });
  it('counts a zero multiplier, charges both strategies for transactions and never borrows', () => {
    const c = fundedDca([day(0, 10000, 1.85), day(1, 10000, 0), day(2, 10000)], 10000, 10, 5)!;
    expect(c.gate_cash_usd).toBe(100);
    expect(c.gate_nav_usd).toBe(199.85);
    expect(c.equal_nav_usd).toBe(199.7);
  });
  it('leaves missing, unordered, duplicate and nonconsecutive evidence unscored', () => {
    expect(fundedDca([day(0, 5000), day(1, 8000)], 8000)).toBeNull();
    expect(fundedDca([day(0, 5000, 1), day(2, 8000)], 8000)).toBeNull();
    expect(fundedDca([day(0, 5000, 1), day(0, 8000)], 8000)).toBeNull();
    expect(fundedDca([day(0, 5000, 1), { ...day(1, 8000), timestamp_utc: iso }], 8000)).toBeNull();
  });
  it('excludes future intraday transitions and does not backfill P10/P90 from P15/P85', () => {
    const out = scoreMaturedForecastLedger30d(
      [{ ...day(0, 51000), quantiles_30d_json: '{"p15":48000,"p85":60000}' }, day(30, 53000)],
      53000,
      [{ timestamp_utc: '2026-12-21T09:00:00Z', applied_multiplier: 0.6 }]
    );
    expect(out.dca_benchmark?.gate_covered_days).toBe(1);
    expect(out.band_80_eligible_count).toBe(0);
    expect(out.hit_80_band_pct).toBeNull();
    expect(out.funded_comparison).toBeNull();
  });
});

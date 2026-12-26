import { readFileSync } from 'node:fs';
import { computeCanonicalForecastSha256 } from '../../../src/domain/quant/modernForecastModels';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCanonicalLedgerPayload, computeSha256Hex, syncAndVerifyForecastLedger } from '../services/forecastLedgerService';
import { recordStrategyGateTransition } from '../services/strategyGateLedgerService';

// Vite 5 does not resolve the prefix-only node:sqlite module.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

// Only the D1 calls used by these services. SQLite checks real SQL and bindings,
// not Cloudflare authentication, remote consistency or D1-specific limits.
function fixture() {
  const sqlite = new DatabaseSync(':memory:');
  const db = {
    prepare(sql: string) {
      const statement = sqlite.prepare(sql);
      const bind = (...args: (number | string | null)[]) => ({
        bind,
        run: async () => statement.run(...args),
        first: async () => statement.get(...args) ?? null,
        all: async () => ({ results: statement.all(...args) }),
      });
      return bind();
    },
  } as unknown as D1Database;
  return { db, sqlite };
}

const inputs = {
  spotPrice: 46000, mvrv: 0.9, realizedPrice: 51000, trueMarketMean: 70000,
  sthCostBasis: 65000, sma200w: 60000, powerLawFairValue: 90000,
  etfNetFlow7dUsdM: -900, etfNetFlow30dUsdM: -1200, coinbasePremiumPct: 0,
  bmaProbUpPct: 30, rawKellyMultiplier: 1.32, rawPillarMultiplier: 1.2,
};

describe('Worker SQL in an isolated in-memory database', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('reads legacy rows unchanged and seals both new horizons with browser-compatible hashes', async () => {
    const { db, sqlite } = fixture();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-02T05:00:00Z'));
    try {
      const schema = readFileSync('worker/schema.sql', 'utf8').match(/CREATE TABLE IF NOT EXISTS forecast_ledger [^;]+;/);
      if (!schema) throw new Error('Missing ledger schema');
      sqlite.exec(schema[0]);
      const q = { p5: 35000, p15: 40000, p50: 50000, p85: 60000, p95: 65000 };
      const legacy = {
        index: 1, timestampUtc: '2026-10-01T05:00:00Z', modelVerHash: 'fixture',
        prevEntryHash: '0'.repeat(64), currentPrice: 50000, dvol: 50, confluenceScore: 60,
        calibratedProb90D: 0, brierSkillScore: 0, quantiles30D: q, quantiles90D: q,
        events: { pCloseBelow200w30D: 0.3, pDrawdownOver15Pct30D: 0.1, pReturnOver20Pct90D: null },
      };
      const hash = await computeSha256Hex(buildCanonicalLedgerPayload(legacy));
      sqlite.prepare('INSERT INTO forecast_ledger VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(
        1, '2026-10-01', legacy.timestampUtc, legacy.modelVerHash, legacy.prevEntryHash, hash,
        50000, 50, 60, 0, 0, JSON.stringify(q), JSON.stringify(q), JSON.stringify(legacy.events),
        Date.parse(legacy.timestampUtc));
      const sync = (readOnly: boolean) => syncAndVerifyForecastLedger(db, 46000, 55, 70, 0, undefined, undefined, readOnly);
      sqlite.exec('PRAGMA query_only = ON');
      expect((await sync(true)).entries).toHaveLength(1);
      sqlite.exec('PRAGMA query_only = OFF');
      const { entries: [today, old], chainVerified, settledEntriesCount } = await sync(false);
      expect(chainVerified).toBe(true);
      expect(settledEntriesCount).toBe(0);
      expect(old.quantiles30D).toEqual(q);
      expect(old.quantiles90D).toEqual(q);
      expect(today.prevEntryHash).toBe(hash);
      for (const entry of [old, today]) {
        const payload = JSON.parse(JSON.stringify(entry));
        expect(await computeCanonicalForecastSha256(payload)).toBe(entry.entryHash);
      }
      for (const band of [today.quantiles30D, today.quantiles90D]) {
        expect(band.p10).toBeLessThan(band.p15);
        expect(band.p90).toBeGreaterThan(band.p85);
      }
      expect(today.quantiles90D.p90).toBeGreaterThan(today.quantiles30D.p90!);
    } finally { sqlite.close(); }
  });

  it('scores only verified pairs with a baseline known at issuance and does not update the tail on read', async () => {
    const { db, sqlite } = fixture();
    vi.useFakeTimers({ toFake: ['Date'] });
    const sync = (spot: number, readOnly: boolean) => syncAndVerifyForecastLedger(
      db, spot, 55, 70, 0, undefined, undefined, readOnly, {volatilitySource:'realized_daily'});
    try {
      for (const day of [0, 30, 31, 61]) {
        vi.setSystemTime(Date.UTC(2026, 0, 1 + day, 5));
        await sync(day === 61 ? 40000 : 50000, false);
      }
      sqlite.exec('PRAGMA query_only = ON');
      const result = await sync(40000, true);
      expect(result.entries).toHaveLength(4);
      expect(result.chainVerified).toBe(true);
      expect(result.verifiedOutcomeCount).toBe(2);
      expect(result.pairedBrier.origins).toEqual(['2026-02-01']);
      expect(result.pairedBrier.baselineBrier).toBe(1);
      expect(result.liveBrierSkillScore).toBeNull();
      expect(await computeCanonicalForecastSha256(result.entries[0])).toBe(result.entries[0].entryHash);
    } finally { sqlite.close(); }
  });

  it('preserves the first daily forecast and links same-state tightening to the gate and forecast tails', async () => {
    const { db, sqlite } = fixture();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-01T05:00:00Z'));
    try {
      const first = await syncAndVerifyForecastLedger(db, 46000, 55, 70, 0);
      const again = await syncAndVerifyForecastLedger(db, 47000, 45, 60, 0);
      expect(first.chainVerified).toBe(true);
      expect(again.entries).toEqual(first.entries);
      const missing = await recordStrategyGateTransition(db, { ...inputs, coinbasePremiumPct: null });
      expect(missing).toMatchObject({inserted:false,appliedMultiplier:0});
      expect(sqlite.prepare('SELECT COUNT(*) AS n FROM strategy_gate_events').get()?.n).toBe(0);
      const prior = await recordStrategyGateTransition(db, { ...inputs, bmaProbUpPct: 45 });
      expect(prior.appliedMultiplier).toBe(0.8);
      const next = await recordStrategyGateTransition(db, inputs);
      expect(next).toEqual({ inserted: true, gateState: prior.gateState, appliedMultiplier: 0.58 });
      expect((await recordStrategyGateTransition(db, inputs)).inserted).toBe(false);
      const rows = sqlite.prepare('SELECT * FROM strategy_gate_events ORDER BY id').all();
      expect(rows).toHaveLength(2);
      expect(rows[1].prev_event_hash).toBe(rows[0].event_hash);
      expect(rows[1].anchor_ledger_hash).toBe(first.entries[0].entryHash);
      expect(rows[1].coinbase_premium_pct).toBe(0);
    } finally { sqlite.close(); }
  });
});

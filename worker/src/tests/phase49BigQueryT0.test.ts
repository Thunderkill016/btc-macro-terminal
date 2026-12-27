import { describe, expect, it } from 'vitest';
import worker from '../index';
import {
  applyBigQueryT0Overlay,
  COINTIME_BQ_T0_KEY,
  validateBigQueryT0Payload,
  type CointimeUtxoPayload,
} from '../services/cointimeUtxoService';
import { mergeEtfDailyHistory, type LiveEtfDailyRow } from '../services/etfFlowsService';

function makeMockD1() {
  const store = new Map<string, { payload_json: string; updated_at: number }>();
  const makeStmt = (sql: string, args: unknown[] = []) => ({
    bind: (...next: unknown[]) => makeStmt(sql, next),
    run: async () => {
      if (sql.includes('INSERT INTO edge_json_cache')) {
        store.set(String(args[0]), { payload_json: String(args[1]), updated_at: Number(args[2]) });
      }
      return { success: true };
    },
    first: async () => {
      if (sql.includes('FROM edge_json_cache')) {
        const key = String(args[0]);
        const row = store.get(key);
        return row ? { cache_key: key, ...row } : null;
      }
      return null;
    },
    all: async () => ({ results: [] }),
  });
  return {
    store,
    db: { prepare: (sql: string) => makeStmt(sql) } as unknown as D1Database,
  };
}

const baseCointime: CointimeUtxoPayload = {
  source: 'bgeometrics_cointime_cdn',
  fetchedAtUtc: '2026-12-27T00:00:00Z',
  trueMarketMeanUtxoUsd: 69505,
  trueMarketMeanUtxoDate: '2026-12-26',
  trueMarketMeanNowcastUsd: 69505,
  avivRatio: 0.72,
  sthRealizedPriceUtxoUsd: 58011,
  sthRealizedPriceDate: '2026-12-19',
  lthRealizedPriceUtxoUsd: 38000,
  lthRealizedPriceDate: '2026-12-25',
  realizedPriceUtxoUsd: 49453,
  realizedPriceDate: '2026-12-26',
  sthSopr: 0.9944,
  sthSoprDelayed: true,
  sthSoprIsLkg: true,
  sthSoprDate: '2026-12-19',
  supplyInProfitPct: 12.5,
  supplyInProfitDate: '2026-12-19',
  liveliness: 0.61,
  livelinessDate: '2026-12-26',
  impliedThermoCapBillions: null,
  tmmAgeDays: 1,
  lthAgeDays: 2,
  sthAgeDays: 8,
  sthStale: true,
  excludedFromGate: ['sth_realized_price', 'sth_sopr'],
  freshnessBreakdown: {
    tmmStatus: 'T-1_LIVE',
    lthStatus: 'T-2_LIVE',
    sthStatus: 'T-7_FREE_TIER',
  },
  isT7DelayedAnchor: false,
  methodologyVi: 'test',
  methodologyEn: 'test',
};

describe('phase49BigQueryT0', () => {
  it('validates BigQuery T-0 payloads strictly', () => {
    const valid = validateBigQueryT0Payload({
      source: 'bigquery_public_bitcoin_t0',
      asOfDate: '2026-12-27',
      computedAtUtc: '2026-12-27T01:05:00Z',
      spotUsd: 49900,
      sthRealizedPriceUtxoUsd: 57200.4,
      sthSupplyInProfitPct: 18.456,
      sthSopr: 0.98123,
      bytesProcessed: 1_250_000_000,
    });
    expect(valid?.sthRealizedPriceUtxoUsd).toBe(57200);
    expect(valid?.sthSupplyInProfitPct).toBe(18.46);
    expect(valid?.sthSopr).toBe(0.9812);

    expect(validateBigQueryT0Payload({ asOfDate: 'bad', computedAtUtc: '2026-12-27T00:00:00Z', sthRealizedPriceUtxoUsd: 50000, sthSupplyInProfitPct: 20 })).toBeNull();
    expect(validateBigQueryT0Payload({ asOfDate: '2026-12-27', computedAtUtc: '2026-12-27T00:00:00Z', sthRealizedPriceUtxoUsd: -10, sthSupplyInProfitPct: 20 })).toBeNull();
    expect(validateBigQueryT0Payload({ asOfDate: '2026-12-27', computedAtUtc: '2026-12-27T00:00:00Z', sthRealizedPriceUtxoUsd: 50000, sthSupplyInProfitPct: 120 })).toBeNull();
    expect(validateBigQueryT0Payload({ asOfDate: '2026-12-27', computedAtUtc: '2026-12-27T00:00:00Z', sthRealizedPriceUtxoUsd: 50000, sthSupplyInProfitPct: 20, sthSopr: 9.9 })).toBeNull();
  });

  it('applies fresh BigQuery T-0 overlay and fails closed when >72h stale', () => {
    const nowMs = Date.parse('2026-12-27T12:00:00Z');
    const fresh = applyBigQueryT0Overlay(
      baseCointime,
      {
        source: 'bigquery_public_bitcoin_t0',
        asOfDate: '2026-12-27',
        computedAtUtc: '2026-12-27T02:00:00Z',
        sthRealizedPriceUtxoUsd: 56900,
        sthSupplyInProfitPct: 14.2,
        sthSopr: 1.0031,
        bytesProcessed: 980_000_000,
      },
      nowMs
    );
    expect(fresh.sthStale).toBe(false);
    expect(fresh.sthSoprDelayed).toBe(false);
    expect(fresh.sthRealizedPriceUtxoUsd).toBe(56900);
    expect(fresh.sthSopr).toBe(1.0031);
    expect(fresh.freshnessBreakdown.sthStatus).toBe('T-0_BIGQUERY_LIVE');
    expect(fresh.excludedFromGate).toEqual([]);
    expect(fresh.bigqueryT0?.bytesProcessed).toBe(980_000_000);

    const stale = applyBigQueryT0Overlay(
      baseCointime,
      {
        source: 'bigquery_public_bitcoin_t0',
        asOfDate: '2026-12-24',
        computedAtUtc: '2026-12-24T00:00:00Z',
        sthRealizedPriceUtxoUsd: 56900,
        sthSupplyInProfitPct: 14.2,
        sthSopr: 1.0031,
      },
      nowMs
    );
    expect(stale.sthStale).toBe(true);
    expect(stale.freshnessBreakdown.sthStatus).toBe('T-7_FREE_TIER');
    expect(stale.sthRealizedPriceUtxoUsd).toBe(58011);
  });

  it('guards POST /api/admin/ingest-onchain-t0 with admin secret and schema validation', async () => {
    const { db, store } = makeMockD1();
    const env = { DB: db, ADMIN_API_SECRET: 'test-secret-xyz', ENVIRONMENT: 'test' } as never;
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    const payload = {
      source: 'bigquery_public_bitcoin_t0',
      asOfDate: '2026-12-27',
      computedAtUtc: '2026-12-27T01:00:00Z',
      sthRealizedPriceUtxoUsd: 56800,
      sthSupplyInProfitPct: 15.1,
      sthSopr: 0.9921,
      bytesProcessed: 500_000_000,
    };

    const unauth = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/admin/ingest-onchain-t0', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      env,
      ctx
    );
    expect(unauth.status).toBe(401);

    const bad = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/admin/ingest-onchain-t0', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'test-secret-xyz' },
        body: JSON.stringify({ sthRealizedPriceUtxoUsd: -5 }),
      }),
      env,
      ctx
    );
    expect(bad.status).toBe(400);

    const ok = await worker.fetch(
      new Request('https://btc-macro-edge-worker.thunderkill016.workers.dev/api/admin/ingest-onchain-t0', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'test-secret-xyz' },
        body: JSON.stringify(payload),
      }),
      env,
      ctx
    );
    expect(ok.status).toBe(200);
    expect(store.has(COINTIME_BQ_T0_KEY)).toBe(true);
  });

  it('merges and deduplicates ETF daily history chronologically within maxRows', () => {
    const mk = (dateIso: string, flow: number): LiveEtfDailyRow => ({
      dateIso,
      dateLabel: dateIso.slice(8) + '/' + dateIso.slice(5, 7),
      netFlowMillionsUSD: flow,
      btcAbsorbed: Math.round(flow * 20),
      minerDailySupply: 450,
      perFundMillionsUSD: { IBIT: flow },
    });
    const merged = mergeEtfDailyHistory([mk('2026-12-01', 10), mk('2026-12-02', 20)], [mk('2026-12-02', 25), mk('2026-12-03', 30)], 2);
    expect(merged.map((r) => r.dateIso)).toEqual(['2026-12-02', '2026-12-03']);
    expect(merged[0].netFlowMillionsUSD).toBe(25);
  });
});

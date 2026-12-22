import { afterEach, describe, expect, it, vi } from 'vitest';
import { getOrRefreshCointimeUtxo } from '../services/cointimeUtxoService';
import { fetchCrossExchangeConsistency } from '../services/instDataHealthService';
import { handleInstitutionalDerivativesEndpoint } from '../services/instDerivativesService';
import { aggregateCoinMarketCapBtcDerivatives } from '../services/globalOiEnrichmentService';

function createMockEdgeDb(initialRows?: Record<string, { payload: unknown; updatedAt?: number }>): {
  db: D1Database;
  cacheStore: Map<string, { cache_key: string; payload_json: string; updated_at: number }>;
} {
  const cacheStore = new Map<string, { cache_key: string; payload_json: string; updated_at: number }>();
  if (initialRows) {
    for (const [k, v] of Object.entries(initialRows)) {
      cacheStore.set(k, {
        cache_key: k,
        payload_json: JSON.stringify(v.payload),
        updated_at: v.updatedAt ?? Date.now(),
      });
    }
  }

  const db = {
    prepare: (sql: string) => {
      const normalized = sql.trim();
      const execStmt = (args: unknown[]) => ({
        first: async <T = unknown>() => {
          if (normalized.includes('FROM edge_json_cache WHERE cache_key')) {
            const row = cacheStore.get(String(args[0]));
            return (row ?? null) as T;
          }
          return null as T;
        },
        all: async <T = unknown>() => ({
          results: [] as T[],
          success: true,
        }),
        run: async () => {
          if (normalized.includes('INSERT INTO edge_json_cache') && args.length >= 3) {
            const key = String(args[0]);
            cacheStore.set(key, {
              cache_key: key,
              payload_json: String(args[1]),
              updated_at: Number(args[2]) || Date.now(),
            });
          }
          return { success: true };
        },
      });

      return {
        bind: (...args: unknown[]) => execStmt(args),
        first: async <T = unknown>() => execStmt([]).first<T>(),
        all: async <T = unknown>() => execStmt([]).all<T>(),
        run: async () => execStmt([]).run(),
      };
    },
  } as unknown as D1Database;

  return { db, cacheStore };
}

describe('Phase 24 5-Step Worker Stability Suites (Steps 3 & 4)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('Step 3 (/onchain LKG): preserves D1 supplyInProfitPct & date when BGeometrics profit_loss.json and secondary API fail', async () => {
    const { db, cacheStore } = createMockEdgeDb({
      bgeometrics_lkg_fields_v1: {
        updatedAt: Date.now() - 3600_000,
        payload: {
          supplyInProfitPct: 35.95,
          supplyInProfitDate: '2026-12-06',
          updatedAtUtc: '2026-12-06T00:00:00.000Z',
        },
      },
    });

    const tsRecent = Date.UTC(2026, 11, 7);
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      if (urlStr.includes('true_market_mean.json')) {
        return new Response(JSON.stringify([[tsRecent, 61250]]), { status: 200 });
      }
      if (urlStr.includes('lth_realized_price.json')) {
        return new Response(JSON.stringify([[tsRecent, 42100]]), { status: 200 });
      }
      if (urlStr.includes('sth_realized_price.json')) {
        return new Response(JSON.stringify([[tsRecent, 64500]]), { status: 200 });
      }
      if (urlStr.includes('realized_price.json')) {
        return new Response(JSON.stringify([[tsRecent, 54000]]), { status: 200 });
      }
      if (urlStr.includes('sth_sopr.json')) {
        return new Response(JSON.stringify([[tsRecent, 0.992]]), { status: 200 });
      }
      // Simulate rate limit / 503 on profit_loss.json & secondary bitcoin-data.com fallback
      return new Response('rate limited', { status: 429 });
    });
    vi.stubGlobal('fetch', mockFetch);

    const res = await getOrRefreshCointimeUtxo({
      db,
      spotPriceUsd: 68500,
      bypassCache: true,
    });

    expect(res.source).toBe('bgeometrics_cointime_cdn');
    expect(res.trueMarketMeanUtxoUsd).toBe(61250);
    expect(res.supplyInProfitPct).toBe(35.95);
    expect(res.supplyInProfitDate).toBe('2026-12-06');
    expect(res.supplyInProfitIsLkg).toBe(true);

    const updatedLkg = JSON.parse(cacheStore.get('bgeometrics_lkg_fields_v1')!.payload_json);
    expect(updatedLkg.supplyInProfitPct).toBe(35.95);
    expect(updatedLkg.supplyInProfitDate).toBe('2026-12-06');
  });

  it('Step 3 (/market LKG): fetchCrossExchangeConsistency returns D1 Last-Known-Good when upstream venues fail', async () => {
    const { db } = createMockEdgeDb({
      cross_exchange_lkg_v1: {
        updatedAt: Date.now() - 120_000,
        payload: {
          asset: 'BTC/USDT',
          checked_at: '2026-12-07T10:00:00.000Z',
          probe_latency_ms: 88,
          is_lkg: false,
          cross_exchange_consistency: {
            primary_spot_usd: 68500,
            coinbase_spot_usd: 68512,
            okx_spot_usd: 68496,
            deribit_index_usd: 68504,
            kraken_spot_usd: 68508,
            valid_venues_count: 4,
            spread_pct: -0.0233,
            status: 'pass',
          },
        },
      },
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Upstream timeout')));

    const payload = await fetchCrossExchangeConsistency(db, 68500, true);
    expect(payload.is_lkg).toBe(true);
    expect(payload.checked_at).toBe('2026-12-07T10:00:00.000Z');
    expect(payload.cached_venues).toEqual(['Coinbase', 'OKX', 'Deribit', 'Kraken']);
    expect(payload.cross_exchange_consistency.valid_venues_count).toBe(4);
    expect(payload.cross_exchange_consistency.coinbase_spot_usd).toBe(68512);
    expect(payload.cross_exchange_consistency.okx_spot_usd).toBe(68496);
    expect(payload.cross_exchange_consistency.deribit_index_usd).toBe(68504);
    expect(payload.cross_exchange_consistency.spread_pct).toBe(-0.0233);

    // Partial failure: Deribit updates while OKX times out -> must keep OKX from per-venue LKG
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u.includes('coinbase.com')) {
          return new Response(JSON.stringify({ price: '68520.00' }), { status: 200 });
        }
        if (u.includes('deribit.com')) {
          return new Response(JSON.stringify({ result: { index_price: 68515.5 } }), { status: 200 });
        }
        throw new Error('OKX / Kraken timeout');
      })
    );
    const partialPayload = await fetchCrossExchangeConsistency(db, 68515, true);
    expect(partialPayload.cached_venues).toEqual(['OKX', 'Kraken']);
    expect(partialPayload.fallback_checked_at).toBe(payload.checked_at);
    expect(partialPayload.cross_exchange_consistency.coinbase_spot_usd).toBe(68520);
    expect(partialPayload.cross_exchange_consistency.deribit_index_usd).toBe(68515.5);
    expect(partialPayload.cross_exchange_consistency.okx_spot_usd).toBe(68496);
    expect(partialPayload.cross_exchange_consistency.kraken_spot_usd).toBe(68508);
    expect(partialPayload.cross_exchange_consistency.valid_venues_count).toBe(4);
  });

  it('Step 4 (/derivatives isolation): isolates HTTP 451 geo-blocked & rejecting venues cleanly from averages and exposes degraded_venues', async () => {
    const { db } = createMockEdgeDb();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = typeof input === 'string' ? input : input.toString();
        if (u.includes('okx.com/api/v5/public/open-interest') && u.includes('BTC-USDT-SWAP')) {
          return new Response(JSON.stringify({ data: [{ oiUsd: '2500000000', oiCcy: '36500' }] }), {
            status: 200,
          });
        }
        if (u.includes('okx.com/api/v5/public/funding-rate')) {
          return new Response(JSON.stringify({ data: [{ fundingRate: '0.0001' }] }), { status: 200 });
        }
        if (u.includes('okx.com/api/v5/public/mark-price')) {
          return new Response(JSON.stringify({ data: [{ markPx: '68550' }] }), { status: 200 });
        }
        if (u.includes('api.bybit.com')) {
          return new Response(JSON.stringify({ retMsg: 'geo blocked' }), { status: 451 });
        }
        if (u.includes('api-futures.kucoin.com')) {
          throw new Error('KuCoin socket reset');
        }
        return new Response('{}', { status: 503 });
      })
    );

    const res = await handleInstitutionalDerivativesEndpoint(
      { DB: db },
      new URL('https://btc.thunderkill016.workers.dev/api/v1/derivatives/institutional'),
      {
        price: 68500,
        priceChange24h: 1.5,
        volume24h: 25_000_000_000,
        fundingRate: 0.0001,
        fearGreed: { value: 45, classification: 'Fear' },
      },
      {}
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      summary: {
        tracked_venues_count: number;
        total_venues_count: number;
        degraded_venues: Array<{ exchange: string; status: string }>;
        avg_funding_8h_pct: number;
      };
      exchanges: Array<{ exchange: string; status: string; open_interest_usd: number | null }>;
    };

    expect(body.summary.tracked_venues_count).toBe(1);
    expect(body.summary.total_venues_count).toBeGreaterThanOrEqual(15);
    expect(body.summary.avg_funding_8h_pct).toBe(0.01);
    expect(body.summary.degraded_venues.some((v) => v.exchange === 'Bybit Futures' && v.status === 'maintenance_geo')).toBe(
      true
    );
    expect(body.summary.degraded_venues.some((v) => v.exchange === 'KuCoin Futures' && v.status === 'degraded')).toBe(
      true
    );
  });

  it('Step 4 (CMC limit=150 tier-1 parser): aggregates Kraken Futures & KuCoin Futures pairs accurately', () => {
    const agg = aggregateCoinMarketCapBtcDerivatives([
      {
        exchangeName: 'KuCoin',
        baseSymbol: 'BTC',
        openInterestUsd: 120_000_000,
        fundingRate: 0.0001,
        indexBasis: 0.00015,
      },
      {
        exchangeName: 'Kraken Futures',
        baseSymbol: 'BTC',
        openInterestUsd: 95_000_000,
        fundingRate: 0.00005,
        indexBasis: 0.0001,
      },
    ]);

    expect(agg['KuCoin Futures']?.openInterestUsd).toBe(120_000_000);
    expect(agg['Kraken (Futures)']?.openInterestUsd).toBe(95_000_000);
    expect(agg['KuCoin Futures']?.funding8hPct).toBe(0.01);
  });
});

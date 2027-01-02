import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureCron } from '../core/cronUsage';
import { DERIBIT_COOLDOWN_KEY } from '../services/deribitRateGuard';
import { fetchDeribitStrikeWalls } from '../services/deribitOptions';
import { fetchLiveDeribitOptionsSurface } from '../services/deribitOptionsService';
import { handleHybridOnchainEndpoint } from '../services/instOnchainHybridService';
import { refreshInstitutionalNewsFeed } from '../services/newsFeed';

function createMemoryD1() {
  const store = new Map<string, { payload_json: string; updated_at: number }>();
  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          if (sql.includes('FROM edge_json_cache') && typeof args[0] === 'string') {
            return (store.get(args[0]) as T | undefined) ?? null;
          }
          return null;
        },
        async all<T = Record<string, unknown>>() {
          if (sql.includes('FROM edge_json_cache') && typeof args[0] === 'string') {
            const row = store.get(args[0]);
            return { results: row ? [row as T] : [], meta: { rows_read: row ? 1 : 0, rows_written: 0 } };
          }
          return { results: [], meta: { rows_read: 0, rows_written: 0 } };
        },
        async run() {
          if (sql.includes('INSERT INTO edge_json_cache') && typeof args[0] === 'string') {
            store.set(args[0], {
              payload_json: String(args[1] ?? '{}'),
              updated_at: Number(args[2] ?? Date.now()),
            });
            return { meta: { changes: 1, rows_read: 0, rows_written: 1 } };
          }
          return { meta: { changes: 0, rows_read: 0, rows_written: 0 } };
        },
      };
      return stmt;
    },
    async batch() {
      return [];
    },
  } as unknown as D1Database;
  return { db, store };
}

describe('Phase 54: Đợt 3 Cron 403/429 & Workers AI cleanups', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('classifies Workers AI 5028 and HTTP 410 explicitly instead of UNKNOWN', async () => {
    const { db, store } = createMemoryD1();
    const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
    await measureCron('0 0 * * *', { DB: db } as any, ctx, async (bindings) => {
      await expect(
        Promise.resolve().then(() => {
          throw new Error('AiError: 5028: This model was deprecated (status 410)');
        })
      ).rejects.toThrow();
      void bindings;
    }, 'news').catch(() => {});

    const ctx2 = {
      waitUntil: (p: Promise<unknown>) => {
        void p;
      },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const usage = await measureCron('0 0 * * *', { DB: db } as any, ctx2, async (_b, c) => {
      c.waitUntil(Promise.reject(new Error('AiError: 5028: This model was deprecated')));
      c.waitUntil(Promise.reject({ status: 410, message: 'Gone' }));
    }, 'news');
    expect(usage.errors).toContain('waitUntil/5028');
    expect(usage.errors).toContain('waitUntil/410');
    expect(store.get('cron_usage_v1')?.payload_json).toContain('5028');
  });

  it('short-circuits Deribit calls to OKX fallback after HTTP 429 when DB is provided', async () => {
    const { db, store } = createMemoryD1();
    let deribitHits = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('deribit.com')) {
          deribitHits++;
          return new Response('rate limited', { status: 429 });
        }
        if (url.includes('opt-summary')) {
          return Response.json({
            data: [
              { instId: 'BTC-USD-270129-42000-P', markVol: '0.55', fwdPx: '47500' },
              { instId: 'BTC-USD-270129-58000-C', markVol: '0.52', fwdPx: '47500' },
            ],
          });
        }
        if (url.includes('open-interest')) {
          return Response.json({
            data: [
              { instId: 'BTC-USD-270129-42000-P', oiCcy: '3000' },
              { instId: 'BTC-USD-270129-58000-C', oiCcy: '5000' },
            ],
          });
        }
        return new Response('{}', { status: 404 });
      })
    );

    const first = await fetchDeribitStrikeWalls('ALL', 47500, db);
    expect(first.source).toBe('okx_options_v5');
    expect(deribitHits).toBe(1);
    expect(store.has(DERIBIT_COOLDOWN_KEY)).toBe(true);

    // Second call (strike walls + options surface) must skip deribit.com entirely
    const second = await fetchDeribitStrikeWalls('ALL', 47500, db);
    expect(second.source).toBe('okx_options_v5');
    const surface = await fetchLiveDeribitOptionsSurface(47500, db);
    expect(surface.source).toBe('okx_options_v5');
    expect(deribitHits).toBe(1);

    // Without DB, guard is a no-op
    await fetchDeribitStrikeWalls('ALL', 47500);
    expect(deribitHits).toBe(2);
  });

  it('gates bitcoin-data.com free API calls to once per 6 hours via D1', async () => {
    const { db, store } = createMemoryD1();
    let bgHits = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('bitcoin-data.com')) {
          bgHits++;
          return new Response('rate limited', { status: 429 });
        }
        if (url.includes('charts.bgeometrics.com/files/profit_loss.json')) {
          return Response.json([[Date.now() - 86400_000, 55.2]]);
        }
        if (url.includes('coinmetrics.io')) {
          return Response.json({ data: [] });
        }
        return new Response('{}', { status: 404 });
      })
    );

    const live = {
      price: 47000,
      priceChange24h: 0,
      volume24h: 1000,
      fundingRate: 0,
      fearGreed: { value: 40 },
    };
    const url = new URL('https://btc-macro-edge-worker.internal/api/v1/onchain/hybrid?mode=live');
    await handleHybridOnchainEndpoint({ DB: db }, url, live, {});
    const hitsAfterFirst = bgHits;
    expect(hitsAfterFirst).toBeGreaterThanOrEqual(1);
    expect(store.has('bg_free_api_gate_v1')).toBe(true);

    await handleHybridOnchainEndpoint({ DB: db }, url, live, {});
    expect(bgHits).toBe(hitsAfterFirst);
  });

  it('uses @cf/meta/llama-3.1-8b-instruct-fast and skips fallback when primary AI throws', async () => {
    const { db } = createMemoryD1();
    const modelsUsed: string[] = [];
    const ai = {
      async run(model: string) {
        modelsUsed.push(model);
        throw new Error('AI temporarily unavailable');
      },
    } as unknown as Ai;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('coindesk.com')) {
          return new Response(
            `<?xml version="1.0"?><rss version="2.0"><channel>
              <item><title>Bitcoin ETF Sees Major Inflows Today</title><link>https://www.coindesk.com/test-btc-etf</link><pubDate>${new Date().toUTCString()}</pubDate><description>Spot Bitcoin ETF inflows climbed strongly across US issuers today.</description></item>
            </channel></rss>`,
            { status: 200, headers: { 'Content-Type': 'application/xml' } }
          );
        }
        return new Response('', { status: 404 });
      })
    );

    await refreshInstitutionalNewsFeed(db, ai);
    expect(modelsUsed.length).toBe(1);
    expect(modelsUsed[0]).toBe('@cf/meta/llama-3.1-8b-instruct-fast');
    expect(modelsUsed).not.toContain('@cf/meta/llama-3.1-8b-instruct');
    expect(modelsUsed).not.toContain('@cf/meta/m2m100-1.2b');
  });

  it('skips D1 cron_usage writes on healthy non-hourly ticks and uses bounded error keys', async () => {
    vi.useFakeTimers();
    try {
      const { db, store } = createMemoryD1();
      const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

      // Healthy non-hourly tick (xx:05 UTC): 0 D1 writes
      vi.setSystemTime(new Date('2027-01-02T09:05:00.000Z'));
      await measureCron('*/5 * * * *', { DB: db } as any, ctx, async () => {}, 'flash');
      expect(store.size).toBe(0);

      // Healthy hourly tick (xx:00 UTC): writes only heartbeat cron_usage_v1
      vi.setSystemTime(new Date('2027-01-02T10:00:00.000Z'));
      await measureCron('*/5 * * * *', { DB: db } as any, ctx, async () => {}, 'flash');
      expect([...store.keys()]).toEqual(['cron_usage_v1']);

      // Error tick (xx:15 UTC): writes single rolling key without :slot suffix
      vi.setSystemTime(new Date('2027-01-02T10:15:00.000Z'));
      await measureCron('*/5 * * * *', { DB: db } as any, ctx, async () => {
        throw new Error('D1_ERROR');
      }, 'flash').catch(() => {});
      expect(store.has('cron_usage_v1:error:flash')).toBe(true);
      expect([...store.keys()].some((k) => /^cron_usage_v1:error:flash:\d+$/.test(k))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

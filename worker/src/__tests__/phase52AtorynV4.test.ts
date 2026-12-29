import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import {
  computeEwmaVol1h,
  DEFAULT_MARKOV_PARAMS_V4,
  evaluatePreTradeGates,
  runMarkovFilterSeries,
  updateBayesianMarkov,
  validateMarkovParamsV4,
} from '../quant/markovV4';
import {
  computeBybitDailyVolRatio,
  computeDailyVolRatio,
  computeOiChange24hPct,
  computeOrderbookImbalance2Pct,
  detectAbsorptionWarning,
  parseOkxClosedCandles,
  parseOkxTakerDeltas,
} from '../services/orderflowV4';
import {
  computeDvolPreShock,
  computeExpectedDailyMovePct,
  computeIvRank365d,
  computeVrp,
} from '../services/dvolV4';
import {
  buildAndPersistAtorynV4Market,
  readLatestAtorynV4Market,
  shouldTriggerV4HourlyAlert,
  upsertMarkovParamsV4,
} from '../services/atorynV4MarketService';
import { scheduledTask } from '../cron/pipelines';
import worker from '../index';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

function setupDb() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync('worker/migrations/0075_atoryn_v4_market.sql', 'utf8'));
  sql.exec(
    'CREATE TABLE edge_json_cache(cache_key TEXT PRIMARY KEY, payload_json TEXT NOT NULL, updated_at INTEGER NOT NULL)'
  );
  const DB = {
    prepare(query: string) {
      const stmt = sql.prepare(query);
      const bind = (...args: unknown[]): any => ({
        bind,
        run: async () => ({ ...stmt.run(...(args as any[])), meta: { rows_read: 0, rows_written: 1 } }),
        first: async () => stmt.get(...(args as any[])) ?? null,
        all: async () => ({ results: stmt.all(...(args as any[])), meta: { rows_read: 1, rows_written: 0 } }),
      });
      return bind();
    },
  } as unknown as D1Database;
  return { DB, sql };
}

function makeSyntheticCandlesOkx(count: number, basePrice = 50000, stepPct = 0.001): string[][] {
  const rows: string[][] = [];
  let px = basePrice;
  const startTs = 1798000000000;
  for (let i = 0; i < count; i++) {
    const prev = px;
    px = prev * (1 + stepPct * (i % 5 === 0 ? -0.4 : 1));
    rows.push([
      String(startTs + i * 3600_000),
      prev.toFixed(2),
      Math.max(prev, px).toFixed(2),
      Math.min(prev, px).toFixed(2),
      px.toFixed(2),
      '1000',
      '10',
      String((px * 10).toFixed(2)),
      '1',
    ]);
  }
  return rows.reverse(); // OKX returns newest-first
}

describe('Phase 52 Atoryn v4 market engine', () => {
  it('computes EWMA volatility, volShockRatio, barZscore, and 4h return', () => {
    const calmCloses = Array.from({ length: 60 }, (_, i) => 50000 * Math.pow(1.001, i % 2 === 0 ? 1 : -1));
    const calm = computeEwmaVol1h(calmCloses, 0.94);
    expect(calm.sigma1h).toBeGreaterThan(0);
    expect(calm.sigmaAnn).toBeCloseTo(calm.sigma1h * Math.sqrt(8760), 6);
    expect(calm.volShockRatio).toBeGreaterThan(0.5);
    expect(calm.volShockRatio).toBeLessThan(1.8);

    const shockedCloses = [...calmCloses, calmCloses[calmCloses.length - 1] * 1.08];
    const shock = computeEwmaVol1h(shockedCloses, 0.94);
    expect(shock.barZscore).toBeGreaterThan(3.0);
    expect(shock.volShockRatio).toBeGreaterThan(1.5);
    expect(shock.return4hPct).toBeGreaterThan(7);
  });

  it('updates Bayesian Markov posterior safely without underflow', () => {
    const prior = { down: 0.2, range: 0.6, up: 0.2 };
    const up = updateBayesianMarkov(prior, 0.01, DEFAULT_MARKOV_PARAMS_V4);
    expect(up.probs.down + up.probs.range + up.probs.up).toBeCloseTo(1, 9);
    expect(up.probs.down).toBeGreaterThan(0);
    expect(up.state).toBe('UP');

    // v4.1: extreme +5%/1h rally must NEVER invert to DOWN despite wider DOWN sigma
    const bigUp = updateBayesianMarkov(prior, 0.05, DEFAULT_MARKOV_PARAMS_V4);
    expect(bigUp.probs.down + bigUp.probs.range + bigUp.probs.up).toBeCloseTo(1, 9);
    expect(bigUp.probs.up).toBeGreaterThan(bigUp.probs.down);
    expect(bigUp.state).toBe('UP');

    // Symmetrically, extreme -5%/1h drop must classify DOWN
    const bigDown = updateBayesianMarkov(prior, -0.05, DEFAULT_MARKOV_PARAMS_V4);
    expect(bigDown.probs.down + bigDown.probs.range + bigDown.probs.up).toBeCloseTo(1, 9);
    expect(bigDown.probs.down).toBeGreaterThan(bigDown.probs.up);
    expect(bigDown.state).toBe('DOWN');

    const extreme = updateBayesianMarkov(prior, -1.5, DEFAULT_MARKOV_PARAMS_V4);
    expect(Number.isFinite(extreme.probs.down)).toBe(true);
    expect(extreme.probs.down + extreme.probs.range + extreme.probs.up).toBeCloseTo(1, 9);
    expect(extreme.probs.range).toBeGreaterThan(0);
    expect(extreme.probs.up).toBeGreaterThan(0);

    const series = runMarkovFilterSeries(
      Array.from({ length: 20 }, (_, i) => 50000 * Math.pow(1.006, i)),
      DEFAULT_MARKOV_PARAMS_V4
    );
    expect(series.state).toBe('UP');
    expect(series.probs.up).toBeGreaterThan(0.5);
  });

  it('evaluates pre-trade gates accurately', () => {
    const passAll = evaluatePreTradeGates({
      markovProbs: { down: 0.05, range: 0.2, up: 0.75 },
      probThreshold: 0.65,
      volShockRatio: 1.2,
      barZscore: 1.1,
      expectedMoveBps: 250,
    });
    expect(passAll).toEqual({
      passCount: 3,
      total: 3,
      gates: { trend: true, noShock: true, costEdge: true },
    });

    const failAll = evaluatePreTradeGates({
      markovProbs: { down: 0.3, range: 0.4, up: 0.3 },
      probThreshold: 0.65,
      volShockRatio: 2.8,
      barZscore: 3.1,
      expectedMoveBps: 25,
    });
    expect(failAll).toEqual({
      passCount: 0,
      total: 3,
      gates: { trend: false, noShock: false, costEdge: false },
    });
  });

  it('validates Markov params simplex and rejects invalid payloads', () => {
    expect(validateMarkovParamsV4(DEFAULT_MARKOV_PARAMS_V4).ok).toBe(true);
    expect(
      validateMarkovParamsV4({
        ...DEFAULT_MARKOV_PARAMS_V4,
        transition: [
          [0.5, 0.5, 0.5],
          [0.1, 0.8, 0.1],
          [0.1, 0.2, 0.7],
        ],
      }).ok
    ).toBe(false);
    expect(
      validateMarkovParamsV4({
        ...DEFAULT_MARKOV_PARAMS_V4,
        sigma: [0, 0.004, 0.008],
      }).ok
    ).toBe(false);
  });

  it('parses orderflow, ±2% orderbook imbalance, taker units, and absorption warning', () => {
    const ob = computeOrderbookImbalance2Pct(
      [
        ['50000', '10'],
        ['49500', '20'],
        ['48000', '999'], // outside -2%
      ],
      [
        ['50000', '5'],
        ['50500', '5'],
        ['52000', '999'], // outside +2%
      ]
    );
    expect(ob).toBeCloseTo((30 - 10) / 40, 8);

    const spot = parseOkxTakerDeltas([['1', '10', '25'], ['2', '20', '15']], null);
    expect(spot.delta1hBtc).toBeCloseTo(15, 6);
    expect(spot.cvd24hBtc).toBeCloseTo(10, 6);

    const perp = parseOkxTakerDeltas([['1', '500000', '1500000']], 50000);
    expect(perp.delta1hBtc).toBeCloseTo(20, 6);

    expect(
      detectAbsorptionWarning({
        perpDelta1hBtc: 500,
        spotDelta1hBtc: -40,
        perpAbsDeltas24h: [500, 100, 120, 90, 110, 80, 100],
        return1hPct: 0.1,
      })
    ).toBe(true);

    expect(
      detectAbsorptionWarning({
        perpDelta1hBtc: 500,
        spotDelta1hBtc: 40, // aligned, not opposing
        perpAbsDeltas24h: [500, 100, 120, 90, 110, 80, 100],
        return1hPct: 0.1,
      })
    ).toBe(false);

    // v4.1 24h absorption pattern: positive CVD + price < high24h*0.992 + perp OB imb < -0.10
    expect(
      detectAbsorptionWarning({
        perpDelta1hBtc: 10,
        spotDelta1hBtc: 10,
        perpAbsDeltas24h: [10, 10, 10],
        return1hPct: 0.5,
        perpCvd24hBtc: 250,
        spotCvd24hBtc: 50,
        priceUsd: 49500,
        high24hUsd: 50100, // 49500 < 50100 * 0.992 (49699.2)
        obImbPerp2Pct: -0.15,
      })
    ).toBe(true);
    expect(
      detectAbsorptionWarning({
        perpDelta1hBtc: 10,
        spotDelta1hBtc: 10,
        perpAbsDeltas24h: [10, 10, 10],
        return1hPct: 0.5,
        perpCvd24hBtc: 250,
        priceUsd: 49500,
        high24hUsd: 50100,
        obImbPerp2Pct: -0.05, // not heavily offer-skewed
      })
    ).toBe(false);

    // v4.4 dailyVolRatio >= 1.2 gate
    const dailyRowsHigh = Array.from({ length: 21 }, (_, i) => [
      String(100 - i), '1', '2', '1', '1.5', i === 0 ? '1350' : '1000', i === 0 ? '135' : '100', '0', '1',
    ]);
    expect(computeDailyVolRatio(dailyRowsHigh)).toBeCloseTo(1.35, 6);
    expect(computeDailyVolRatio(dailyRowsHigh.slice(0, 4))).toBeNull();
    // Skips in-progress bar (confirm === '0') when >= 5 closed bars exist
    const dailyWithOpen = [
      ['101', '1', '2', '1', '1.5', '10', '1', '0', '0'],
      ...dailyRowsHigh.slice(0, 20),
    ];
    expect(computeDailyVolRatio(dailyWithOpen)).toBeCloseTo(1.35, 6);

    // Bybit V5 daily fallback (newest-first, skips unclosed UTC bar)
    const nowMs = Date.UTC(2026, 11, 29, 9, 0, 0);
    const bybitDaily = [
      [String(Date.UTC(2026, 11, 29, 0, 0, 0)), '1', '2', '1', '1.5', '10', '100'], // in-progress UTC day
      ...Array.from({ length: 21 }, (_, i) => [
        String(Date.UTC(2026, 11, 28 - i, 0, 0, 0)), '1', '2', '1', '1.5', i === 0 ? '1400' : '1000', '100000',
      ]),
    ];
    expect(computeBybitDailyVolRatio(bybitDaily, nowMs)).toBeCloseTo(1.4, 6);
    expect(computeBybitDailyVolRatio(bybitDaily.slice(0, 4), nowMs)).toBeNull();

    const absorbBase = {
      perpDelta1hBtc: 500,
      spotDelta1hBtc: -40,
      perpAbsDeltas24h: [500, 100, 120, 90, 110, 80, 100],
      return1hPct: 0.1,
    };
    expect(detectAbsorptionWarning({ ...absorbBase, dailyVolRatio: 0.8 })).toBe(false);
    expect(detectAbsorptionWarning({ ...absorbBase, dailyVolRatio: 1.35 })).toBe(true);
    expect(detectAbsorptionWarning({ ...absorbBase, dailyVolRatio: null })).toBe(true);

    const candles = parseOkxClosedCandles([
      ['2', '100', '102', '99', '101', '10', '1', '1000', '0'], // unclosed ignored
      ['1', '99', '101', '98', '100', '10', '1', '1000', '1'],
    ]);
    expect(candles).toHaveLength(1);
    expect(candles[0].ts).toBe(1);

    expect(computeOiChange24hPct(110, 100)).toBeCloseTo(10, 6);
    const hist = Array.from({ length: 25 }, (_, i) => [String(i), i === 24 ? '1000' : '1050', '0']);
    expect(computeOiChange24hPct(null, null, hist)).toBeCloseTo(5, 6);
  });

  it('computes DVOL expected daily move, IV rank 365d, VRP, and pre-shock flag', () => {
    expect(computeExpectedDailyMovePct(57.31491)).toBeCloseTo(3.0, 4);
    expect(computeIvRank365d(50, [40, 45, 55, 60])).toBeCloseTo(50, 6);
    expect(computeVrp(56.41, 0.3173)).toBeCloseTo(24.68, 2);
    expect(computeVrp(null, 0.3173)).toBeNull();
    expect(computeDvolPreShock(4.5, 1.0)).toBe(true);
    expect(computeDvolPreShock(4.5, 2.0)).toBe(false);
    expect(computeDvolPreShock(3.2, 0.5)).toBe(false);
  });

  it('triggers owner alert on dvolPreShock or 3/3 non-RANGE regime flip only', () => {
    const basePayload: any = {
      dvol: { dvolPreShock: false },
      gates: { passCount: 3, total: 3, trend: true, noShock: true, costEdge: true },
      markov: { state: 'UP' },
    };
    expect(shouldTriggerV4HourlyAlert({ markovState: 'RANGE' }, basePayload)).toEqual({
      trigger: true,
      reasons: ['regime_flip_3_of_3'],
    });
    expect(shouldTriggerV4HourlyAlert({ markovState: 'UP' }, basePayload).trigger).toBe(false);
    expect(shouldTriggerV4HourlyAlert(null, basePayload).trigger).toBe(false);
    expect(
      shouldTriggerV4HourlyAlert(
        { markovState: 'RANGE' },
        { ...basePayload, gates: { passCount: 2 }, dvol: { dvolPreShock: true } }
      )
    ).toEqual({ trigger: true, reasons: ['dvol_pre_shock'] });
    expect(
      shouldTriggerV4HourlyAlert(
        { markovState: 'UP' },
        { ...basePayload, markov: { state: 'RANGE' } }
      ).trigger
    ).toBe(false);
  });

  it('backfills dvolChange4h and ivRank365d from D1 history when upstream Deribit is unavailable', async () => {
    const { DB, sql } = setupDb();
    const okxCandles = makeSyntheticCandlesOkx(60, 48000, 0.0005);
    const nowMs = Date.parse('2026-12-29T05:14:00Z');
    const tsHour = Math.floor(nowMs / 3600_000) * 3600;
    // Seed D1 4h ago (dvol=50) and 8h ago (dvol=40)
    sql.prepare(
      `INSERT INTO market_snapshots_1h (ts_hour, updated_at_utc, dvol_30d, markov_state, gates_pass_count, payload_json)
       VALUES (?, ?, ?, 'RANGE', 1, '{}')`
    ).run(tsHour - 4 * 3600, new Date(nowMs - 4 * 3600_000).toISOString(), 50.0);
    sql.prepare(
      `INSERT INTO market_snapshots_1h (ts_hour, updated_at_utc, dvol_30d, markov_state, gates_pass_count, payload_json)
       VALUES (?, ?, ?, 'RANGE', 1, '{}')`
    ).run(tsHour - 8 * 3600, new Date(nowMs - 8 * 3600_000).toISOString(), 40.0);

    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('deribit.com')) {
        return new Response('blocked', { status: 403 });
      }
      if (u.includes('open-interest?instType=SWAP')) {
        return Response.json({ code: '0', data: [{ oiCcy: '33000', oiUsd: '1600000000' }] });
      }
      if (u.includes('/market/candles')) {
        return Response.json({ code: '0', data: okxCandles });
      }
      if (u.includes('instId=BTC-USDT-SWAP&sz=100')) {
        return Response.json({
          code: '0',
          data: [{ bids: [['49000', '80']], asks: [['49002', '120']] }],
        });
      }
      if (u.includes('instId=BTC-USDT&sz=100')) {
        return Response.json({
          code: '0',
          data: [{ bids: [['49000', '150']], asks: [['49002', '50']] }],
        });
      }
      if (u.includes('taker-volume') && u.includes('SPOT')) {
        return Response.json({ code: '0', data: [['1', '10', '30']] });
      }
      if (u.includes('taker-volume') && u.includes('CONTRACTS')) {
        return Response.json({ code: '0', data: [['1', '1000000', '2000000']] });
      }
      if (u.includes('open-interest-volume')) {
        return Response.json({ code: '0', data: [] });
      }
      if (u.includes('opt-summary')) {
        return Response.json({
          code: '0',
          data: [
            { instId: 'BTC-USD-270129-49000-C', markVol: '0.55', fwdPx: '49000' },
            { instId: 'BTC-USD-270129-49000-P', markVol: '0.55', fwdPx: '49000' },
          ],
        });
      }
      if (u.includes('instType=OPTION')) {
        return Response.json({
          code: '0',
          data: [
            { instId: 'BTC-USD-270129-49000-C', oiCcy: '100' },
            { instId: 'BTC-USD-270129-49000-P', oiCcy: '100' },
          ],
        });
      }
      return Response.json({});
    });

    try {
      const env = { DB, ENVIRONMENT: 'test' } as any;
      const snap = await buildAndPersistAtorynV4Market(env, nowMs);
      expect(snap.orderflow.obImbSpot2Pct).toBeCloseTo(0.5, 4);
      expect(snap.orderflow.obImbPerp2Pct).toBeCloseTo(-0.2, 4);
      expect(snap.orderflow.obImbalance2Pct).toBeCloseTo(-0.2, 4);
      expect(snap.orderflow.spotLeading).toBe(true);
      expect(snap.dvol.dvol30d).toBeCloseTo(55, 1);
      expect(snap.dvol.dvolChange4h).toBeCloseTo(5, 1);
      expect(snap.dvol.dvolPreShock).toBe(true);
      expect(snap.dvol.ivRank365d).toBeCloseTo(100, 1);
      expect(snap.dvol.vrp).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
      sql.close();
    }
  });

  it('schedules v4_hourly at minute 14 without breaking phase15 invariants', () => {
    const cfg = readFileSync('worker/wrangler.toml', 'utf8');
    const crons = JSON.parse(cfg.match(/^crons = (.*)$/m)![1]) as string[];
    expect(scheduledTask(crons[1], 14 * 60_000)).toBe('v4_hourly');
    expect(scheduledTask(crons[1], 3600_000)).toBeNull();
    expect(scheduledTask(crons[1], 3780_000)).toBeNull();
  });

  it('persists snapshots in D1, lazily populates cold start, and guards admin POST routes', async () => {
    const { DB, sql } = setupDb();
    const okxCandles = makeSyntheticCandlesOkx(60, 48000, 0.002);
    const okxTakerSpot = Array.from({ length: 24 }, (_, i) => [String(i), '10', '20']);
    const okxTakerPerp = Array.from({ length: 24 }, (_, i) => [String(i), '10000000', '15000000']);
    const okxOiHist = Array.from({ length: 25 }, (_, i) => [String(i), i === 24 ? '2000000000' : '2100000000', '0']);
    const nowMs = Date.parse('2026-12-29T03:14:00Z');

    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('open-interest?instType=SWAP')) {
        return Response.json({ code: '0', data: [{ oiCcy: '33400.5', oiUsd: '1600000000' }] });
      }
      if (u.includes('/market/candles')) {
        return Response.json({ code: '0', data: okxCandles });
      }
      if (u.includes('instId=BTC-USDT-SWAP&sz=100')) {
        return Response.json({
          code: '0',
          data: [{ bids: [['49000', '100'], ['48900', '50']], asks: [['49002', '80'], ['49100', '20']] }],
        });
      }
      if (u.includes('instId=BTC-USDT&sz=100')) {
        return Response.json({
          code: '0',
          data: [{ bids: [['49000', '120']], asks: [['49002', '80']] }],
        });
      }
      if (u.includes('taker-volume') && u.includes('SPOT')) {
        return Response.json({ code: '0', data: okxTakerSpot });
      }
      if (u.includes('taker-volume') && u.includes('CONTRACTS')) {
        return Response.json({ code: '0', data: okxTakerPerp });
      }
      if (u.includes('open-interest-volume')) {
        return Response.json({ code: '0', data: okxOiHist });
      }
      if (u.includes('resolution=3600')) {
        return Response.json({
          result: {
            data: [
              [nowMs - 5 * 3600_000, 55, 56, 54, 55.0],
              [nowMs - 4 * 3600_000, 55, 57, 55, 56.5],
              [nowMs - 3 * 3600_000, 56.5, 58, 56, 57.5],
              [nowMs - 2 * 3600_000, 57.5, 59, 57, 58.5],
              [nowMs - 1 * 3600_000, 58.5, 60, 58, 59.5],
            ],
          },
        });
      }
      if (u.includes('resolution=1D')) {
        return Response.json({
          result: {
            data: [
              [nowMs - 10 * 86400_000, 40, 42, 39, 40.0],
              [nowMs - 5 * 86400_000, 50, 52, 49, 50.0],
              [nowMs - 1 * 86400_000, 78, 80, 75, 80.0],
            ],
          },
        });
      }
      return Response.json({});
    });

    try {
      const env = { DB, ENVIRONMENT: 'production', ADMIN_API_SECRET: 'test-secret' } as any;
      const ctx = { waitUntil() {}, passThroughOnException() {} } as any;

      // Cold-start GET lazily computes & persists without returning 503
      const res = await worker.fetch(new Request('https://example.com/api/v4/market/latest'), env, ctx);
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toContain('max-age=60');
      const body = (await res.json()) as any;
      expect(body.ok).toBe(true);
      expect(body.orderflow.oiBtc).toBeCloseTo(33400.5, 1);
      expect(body.orderflow.oiBtcChg24hPct).toBeCloseTo(5, 2);
      expect(body.orderflow.spotDelta1hBtc).toBeCloseTo(10, 2);
      expect(body.orderflow.perpDelta1hBtc).toBeGreaterThan(0);
      expect(body.dvol.dvol30d).toBeCloseTo(59.5, 1);
      expect(body.dvol.ivRank365d).toBeCloseTo(48.75, 1);
      expect(body.gates.total).toBe(3);

      // Public /api/v4/health check
      const healthRes = await worker.fetch(new Request('https://example.com/api/v4/health'), env, ctx);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('Cache-Control')).toBe('public, max-age=30');
      const healthBody = (await healthRes.json()) as any;
      expect(healthBody).toEqual({
        status: 'ok',
        worker_name: 'btc-macro-edge-worker',
        schema_version: 'v4.1',
        last_snapshot_ts_utc: body.updatedAtUtc,
      });

      // Persisted row readable via helper
      const stored = await readLatestAtorynV4Market(env);
      expect(stored?.tsHour).toBe(body.tsHour);

      // Unauthorized POST returns 401
      const unauthRefresh = await worker.fetch(
        new Request('https://example.com/api/v4/market/refresh', { method: 'POST' }),
        env,
        ctx
      );
      expect(unauthRefresh.status).toBe(401);

      const unauthParams = await worker.fetch(
        new Request('https://example.com/api/v4/markov-params', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(DEFAULT_MARKOV_PARAMS_V4),
        }),
        env,
        ctx
      );
      expect(unauthParams.status).toBe(401);

      // Invalid simplex rejected with 400
      const badParams = await worker.fetch(
        new Request('https://example.com/api/v4/markov-params', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'test-secret' },
          body: JSON.stringify({ ...DEFAULT_MARKOV_PARAMS_V4, probThreshold: 1.5 }),
        }),
        env,
        ctx
      );
      expect(badParams.status).toBe(400);

      // Authorized valid update persisted and used on refresh
      const customParams = {
        ...DEFAULT_MARKOV_PARAMS_V4,
        version: 'v4.0-test',
        probThreshold: 0.62,
      };
      const okParams = await worker.fetch(
        new Request('https://example.com/api/v4/markov-params', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Admin-Secret': 'test-secret' },
          body: JSON.stringify(customParams),
        }),
        env,
        ctx
      );
      expect(okParams.status).toBe(200);

      await upsertMarkovParamsV4(DB, customParams, nowMs);
      const refreshed = await buildAndPersistAtorynV4Market(env, nowMs + 3600_000);
      expect(refreshed.markov.version).toBe('v4.0-test');
      expect(refreshed.markov.probThreshold).toBe(0.62);
    } finally {
      vi.unstubAllGlobals();
      sql.close();
    }
  });
});

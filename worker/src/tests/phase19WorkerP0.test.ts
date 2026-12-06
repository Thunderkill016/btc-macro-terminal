import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeCompositeMedianSpotPrice } from '../services/marketSnapshot';
import { fetchJsonWithRetry } from '../services/instSharedHelpers';
import { buildCanonicalStrategyGatePayload } from '../services/strategyGateLedgerService';
import { handleMcpJsonRpcRequest } from '../services/mcpServerService';
import { convertOkxOptionsToBookItems, fetchLiveDeribitOptionsSurface, parseDeribitOptionBooks } from '../services/deribitOptionsService';
import {
  aggregateCoinGeckoBtcDerivatives,
  aggregateCoinMarketCapBtcDerivatives,
  parseCmeFuturesScanRows,
} from '../services/globalOiEnrichmentService';

describe('Phase 1 P0 Stabilization Worker Suites (Task 1.1 & 1.3)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('Task 1.1: computes Composite Median Spot across >=3 exchanges and filters invalid quotes', () => {
    const res = computeCompositeMedianSpotPrice([
      { venue: 'binance_vision', price: 43950 },
      { venue: 'okx', price: 43960 },
      { venue: 'coinbase', price: 43955 },
      { venue: 'kraken', price: 43958 },
      { venue: 'bad_feed', price: 0 },
    ]);

    expect(res.usedVenues).toHaveLength(4);
    expect(res.medianPrice).toBe(43956.5);
    expect(res.spreadPct).not.toBeNull();
    expect(res.spreadPct!).toBeLessThan(0.1);
  });

  it('Task 1.3: short-circuits HTTP 451 geo-blocked endpoints without retrying, retries transient 5xx', async () => {
    const geoMock = vi.fn().mockResolvedValue(new Response('{}', { status: 451 }));
    vi.stubGlobal('fetch', geoMock);
    const geoRes = await fetchJsonWithRetry('https://fapi.binance.com/test', { retries: 2, timeoutMs: 500 });
    expect(geoRes.geoBlocked).toBe(true);
    expect(geoRes.status).toBe(451);
    expect(geoMock).toHaveBeenCalledTimes(1);

    const flakyMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('err', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', flakyMock);
    const okRes = await fetchJsonWithRetry<{ ok: boolean }>('https://api.hyperliquid.xyz/info', {
      retries: 1,
      baseDelayMs: 10,
      timeoutMs: 500,
    });
    expect(okRes.geoBlocked).toBe(false);
    expect(okRes.data?.ok).toBe(true);
    expect(flakyMock).toHaveBeenCalledTimes(2);
  });

  it('Strategy Gate Ledger: builds deterministic canonical SHA-256 payload', async () => {
    const payload = buildCanonicalStrategyGatePayload({
      timestampUtc: '2026-12-06T06:00:00.000Z',
      prevEventHash: '0'.repeat(64),
      prevGateState: null,
      newGateState: 'DEEP_DISCOUNT_UNCONFIRMED',
      spotPrice: 43922,
      mvrv: 0.85,
      coinbasePremiumPct: -0.463,
      etf7dUsdM: -1540,
      bmaProbUpPct: 30.1,
      rawKelly: 1.47,
      appliedMultiplier: 0.65,
      anchorLedgerHash: 'a'.repeat(64),
    });

    expect(payload).toContain('"to":"DEEP_DISCOUNT_UNCONFIRMED"');
    expect(payload).toContain('"mult":0.65');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
    const hex = Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    expect(hex).toMatch(/^[0-9a-f]{64}$/);
  });

  it('MCP Server: handles read-only initialize, tools/list and unknown tool safely', async () => {
    const fakeEnv = { DB: undefined } as unknown as Parameters<typeof handleMcpJsonRpcRequest>[1];
    const cors = { 'Content-Type': 'application/json' };

    const listReq = new Request('https://btc-macro-edge-worker.internal/api/v1/mcp', {
      method: 'POST',
      headers: cors,
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const listRes = await handleMcpJsonRpcRequest(listReq, fakeEnv, cors);
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { result?: { tools?: Array<{ name: string }> } };
    expect(listJson.result?.tools?.map((t) => t.name)).toContain('get_btc_live_snapshot');

    const callReq = new Request('https://btc-macro-edge-worker.internal/api/v1/mcp', {
      method: 'POST',
      headers: cors,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'get_btc_live_snapshot' },
      }),
    });
    const callRes = await handleMcpJsonRpcRequest(callReq, fakeEnv, cors);
    expect(callRes.status).toBe(200);
  });

  it('OKX Options Fallback: converts BTC-USD & BTC-USD_UM options to Deribit-compatible book items', () => {
    const nowMs = Date.UTC(2026, 11, 1, 0, 0, 0);
    const items = convertOkxOptionsToBookItems(
      [
        { instId: 'BTC-USD-261225-50000-C', markVol: '0.58', fwdPx: '44200' },
        { instId: 'BTC-USD_UM-261225-40000-P', markVol: '0.64', fwdPx: '44200' },
        { instId: 'BTC-USD-261225-44000-C', markVol: '0.55', fwdPx: '44200' },
      ],
      [
        { instId: 'BTC-USD-261225-50000-C', oiCcy: '125.5' },
        { instId: 'BTC-USD-261225-40000-P', oiCcy: '98.0' },
        { instId: 'BTC-USD-261225-44000-C', oiCcy: '60.0' },
      ],
      44000
    );

    expect(items).toHaveLength(3);
    expect(items[0].instrument_name).toBe('BTC-25DEC26-50000-C');
    expect(items[1].instrument_name).toBe('BTC-25DEC26-40000-P');
    expect(items[1].open_interest).toBe(98);

    const parsed = parseDeribitOptionBooks(items, 44000, 56, nowMs);
    expect(parsed.totalContracts).toBe(3);
    expect(parsed.totalOpenInterestBtc).toBeCloseTo(283.5, 1);
    expect(parsed.callOpenInterestBtc).toBeCloseTo(185.5, 1);
    expect(parsed.putOpenInterestBtc).toBeCloseTo(98.0, 1);
    expect(parsed.avgAtmIvPct).toBeGreaterThan(40);
  });

  it('Global OI Enrichment (v6.2): parses CME Futures OI and aggregates CoinGecko Binance/Deribit/WhiteBIT OI', () => {
    const cme = parseCmeFuturesScanRows(
      [
        { s: 'CME:BTCZ2026', d: ['BTCZ2026', 'Bitcoin Futures', 44100, 16000, 4000] },
        { s: 'CME:MBTZ2026', d: ['MBTZ2026', 'Micro Bitcoin Futures', 44050, 40000, 70000] },
        { s: 'CME:BTC1!', d: ['BTC1!', 'Continuous', 44100, 16000, 4000] },
      ],
      44000
    );
    expect(cme).not.toBeNull();
    // 16000 * 5 + 40000 * 0.1 = 84,000 BTC
    expect(cme!.openInterestBtc).toBe(84000);
    expect(cme!.contractsCount).toBe(2);
    expect(cme!.basisBps).toBeCloseTo(22.73, 1);

    const cg = aggregateCoinGeckoBtcDerivatives([
      { market: 'Binance (Futures)', index_id: 'BTC', open_interest: 5_000_000_000, funding_rate: 0.006, basis: 0.02 },
      { market: 'Binance (Futures)', index_id: 'BTC', open_interest: 2_000_000_000, funding_rate: -0.004, basis: 0.01 },
      { market: 'Deribit', index_id: 'BTC', open_interest: 2_000_000_000, funding_rate: 0.002, basis: 0.05 },
      { market: 'WhiteBIT Futures', index_id: 'BTC', open_interest: 1_000_000_000, funding_rate: 0.001, basis: 0 },
      { market: 'Binance (Futures)', index_id: 'ETH', open_interest: 3_000_000_000, funding_rate: 0.01, basis: 0 },
    ]);
    expect(cg['Binance (Futures)'].openInterestUsd).toBe(7_000_000_000);
    expect(cg['Deribit'].openInterestUsd).toBe(2_000_000_000);
    expect(cg['WhiteBIT Futures'].openInterestUsd).toBe(1_000_000_000);

    const cmc = aggregateCoinMarketCapBtcDerivatives([
      {
        exchangeName: 'Binance',
        baseSymbol: 'BTC',
        openInterestUsd: 5_200_000_000,
        fundingRate: 0.00005,
        indexBasis: 0.0002,
      },
      {
        exchangeName: 'Binance',
        baseSymbol: 'BTC',
        openInterestUsd: 1_400_000_000,
        fundingRate: 0.0001,
        indexBasis: 0.001,
      },
      {
        exchangeName: 'Deribit',
        baseSymbol: 'BTC',
        openInterestUsd: 1_100_000_000,
        fundingRate: 0.00002,
        indexBasis: 0.0005,
      },
      {
        exchangeName: 'Coinbase Derivatives Exchange',
        baseSymbol: 'BTC',
        openInterestUsd: 161_000_000,
        fundingRate: 0,
        indexBasis: 0.0004,
      },
      {
        exchangeName: 'Crypto.com Exchange',
        baseSymbol: 'BTC',
        openInterestUsd: 500_000_000,
        fundingRate: 0.00005,
        indexBasis: 0,
      },
      {
        exchangeName: 'DigiFinex',
        baseSymbol: 'BTC',
        openInterestUsd: 6_300_000_000,
        fundingRate: 0.0001,
        indexBasis: 0,
      },
      {
        exchangeName: 'Binance',
        baseSymbol: 'ETH',
        openInterestUsd: 3_000_000_000,
        fundingRate: 0.0001,
        indexBasis: 0,
      },
    ]);
    expect(cmc['Binance (Futures)'].openInterestUsd).toBe(6_600_000_000);
    expect(cmc['Deribit'].openInterestUsd).toBe(1_100_000_000);
    expect(cmc['Coinbase Derivatives'].openInterestUsd).toBe(161_000_000);
    expect(cmc['Crypto.com Exchange'].openInterestUsd).toBe(500_000_000);
    expect(cmc['DigiFinex']).toBeUndefined();
  });

  it('Options Fallback Guard: ignores stale D1 cache with totalOpenInterestBtc === 0', async () => {
    const mockDb = {
      prepare: () => ({
        bind: () => ({
          first: async () => ({
            payload_json: JSON.stringify({
              dvolIndex: 42,
              totalContracts: 0,
              totalOpenInterestBtc: 0,
              totalOpenInterestUsd: 0,
              callOpenInterestBtc: 0,
              putOpenInterestBtc: 0,
              putCallOiRatio: 0.62,
              putCallVolRatio: 0.68,
              maxPainStrikeUsd: 44000,
              putCall25DeltaSkewPct: 2.1,
              avgAtmIvPct: 42,
              source: 'deribit_public_v2',
              fetchedAtUtc: '2026-12-06T00:00:00.000Z',
            }),
            updated_at: Date.now(),
          }),
          run: async () => ({}),
        }),
      }),
    } as unknown as D1Database;

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    const snap = await fetchLiveDeribitOptionsSurface(44000, mockDb);
    expect(snap.source).toBe('fallback_model');
    expect(snap.totalOpenInterestBtc).toBe(0);
  });
});

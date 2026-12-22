import { afterEach, expect, it, vi } from 'vitest';
import frontend from '../../frontend-worker';
import { parseExplore21 } from '../../frontend-worker/sthReference';
import { EXPLORE21_CHART, newerSthReference, STH_REFERENCE_PATH } from '../features/overview/sthReference';
import { sthProvenance } from '../infrastructure/api/institutionalQuantClient';
import { DEFAULT_MAX_AGE_MS } from '../domain/quant/dataContractGuards';

const day = '2026-12-21';
const now = Date.parse(day) + 86400_000;
const row = { date: day, sth_realized_price_usd: 53456.789, realized_price_usd: 50001, btc_close_usd: 42001 };
const input = {
  metric: { id: 'bitcoin-realized-price', method_version: 2 },
  as_of_block: 970000, license: 'CC BY 4.0', chart_url: EXPLORE21_CHART, data: [row],
};
const output = {
  date: day, usdPerBtc: row.sth_realized_price_usd, source: 'Explore21', methodVersion: 2,
  asOfBlock: input.as_of_block, cohortDays: 155, license: input.license,
};
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('uses only the STH field and accepts the exact UTC close through the existing STH limit', () => {
  const limit = Date.parse(day) + DEFAULT_MAX_AGE_MS.sth_realized_price;
  expect(parseExplore21(input, now - 1)).toBeNull();
  expect(parseExplore21(input, now)).toEqual(output);
  expect(parseExplore21(input, limit)).toEqual(output);
  expect(parseExplore21(input, limit + 1)).toBeNull();
  expect(newerSthReference(output, null, limit + 1)).toBeNull();
});

it('does not fall through to network price or close on missing or malformed STH values', () => {
  for (const price of [undefined, null, '', '53456', 0, -5, NaN, Infinity]) {
    expect(parseExplore21({ ...input, data: [{ ...row, sth_realized_price_usd: price }] }, now)).toBeNull();
  }
});

it('rejects incompatible methods, ambiguous rows, bad dates and missing attribution', () => {
  for (const bad of [
    null, {}, { ...input, metric: { ...input.metric, id: 'other' } },
    { ...input, metric: { ...input.metric, method_version: 3 } },
    { ...input, license: null }, { ...input, chart_url: 'other' }, { ...input, as_of_block: 0 },
    { ...input, data: [] }, { ...input, data: [row, row] }, { ...input, data: [null] },
  ]) expect(parseExplore21(bad, now)).toBeNull();
  for (const date of ['2026-12-23', '2026-12-22', '2026-12-21T00:00:00Z', '2026-11-31', null]) {
    expect(parseExplore21({ ...input, data: [{ ...row, date }] }, now)).toBeNull();
  }
});

it('only shows a strictly newer 155-day reference or fills an absence', () => {
  expect(newerSthReference(output, '2026-12-15', now)).toEqual(output);
  expect(newerSthReference(output, undefined, now)).toEqual(output);
  expect(newerSthReference(output, day, now)).toBeNull();
  expect(newerSthReference(output, '2026-12-22', now)).toBeNull();
  expect(newerSthReference({ ...output, cohortDays: 150 }, null, now)).toBeNull();
});

it('preserves the matched primary provider and date together without relabeling cached values', () => {
  const primary = { source: 'bgeometrics_cointime_cdn' as const, sthRealizedPriceDate: day, sthRealizedPriceUtxoUsd: 54000 };
  expect(sthProvenance(primary, 54000)).toEqual({ sthSource: primary.source, sthRealizedPriceDate: day });
  const missing = { sthSource: null, sthRealizedPriceDate: null };
  expect(sthProvenance(primary, 55000)).toEqual(missing);
  expect(sthProvenance({ ...primary, source: 'd1_cached_cointime' }, 54000)).toEqual(missing);
  expect(sthProvenance(null, 54000)).toEqual(missing);
});

const request = (method = 'GET') => new Request('https://example.test' + STH_REFERENCE_PATH + '?unused=1', {
  method, headers: { 'X-Test-Client': 'local' },
});
const env = { ASSETS: { fetch: vi.fn() }, EDGE_WORKER: { fetch: vi.fn() } };

it('reads a fixed public URL without request parameters, client headers or Edge state', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const get = vi.fn().mockResolvedValue(Response.json(input));
  vi.stubGlobal('fetch', get);
  const response = await frontend.fetch(request(), env);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(output);
  expect(get.mock.calls[0][0]).toBe('https://data.explore21.com/v1/metrics/bitcoin-realized-price/latest');
  expect(get.mock.calls[0][1].headers).toEqual({
    Accept: 'application/json', 'User-Agent': 'BTC-QUANT/1.0 (+https://btc.thunderkill016.workers.dev/)',
  });
  expect(env.EDGE_WORKER.fetch).not.toHaveBeenCalled();
});

it('rejects redirects without following them on the configured Workers compatibility date', async () => {
  const get = vi.fn().mockResolvedValue(Response.redirect('https://example.test/elsewhere', 302));
  vi.stubGlobal('fetch', get);
  const reply = await frontend.fetch(request(), env);
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0][1].redirect).toBe('manual');
  expect(reply.status).toBe(503);
  expect(reply.headers.get('X-STH-Status')).toBe('upstream-302');
  expect(reply.headers.get('location')).toBeNull();
  expect(await reply.json()).toEqual({ status: 'unavailable' });
});

it('rejects writes and provides no price on quota, network or schema errors', async () => {
  const get = vi.fn().mockResolvedValueOnce(new Response('quota', { status: 429 }))
    .mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal('fetch', get);
  expect((await frontend.fetch(request('POST'), env)).status).toBe(405);
  expect(get).not.toHaveBeenCalled();
  for (const reason of ['upstream-429', 'network', 'invalid-or-stale']) {
    const reply = await frontend.fetch(request(), env);
    expect(reply.status).toBe(503);
    expect(reply.headers.get('X-STH-Status')).toBe(reason);
    expect(await reply.json()).toEqual({ status: 'unavailable' });
  }
});

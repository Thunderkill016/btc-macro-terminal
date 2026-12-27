import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// @ts-ignore JS reference module
import { histogram, flow, residual } from '../../../jobs/context.mjs';
// @ts-ignore JS reference module
import { build as buildDeribit } from '../../../jobs/deribit.mjs';
import {
  applyBigQueryT0Overlay,
  validateBigQueryT0Payload,
  type CointimeUtxoPayload,
} from '../services/cointimeUtxoService';

describe('phase51Batch1Core', () => {
  it('cohort.sql filters buy_usd > 0, enforces 1h..155d aSTH-SOPR and emits STH_155D scope', () => {
    const sql = readFileSync(resolve(process.cwd(), 'jobs/cohort.sql'), 'utf8');
    expect(sql).toMatch(/WHERE\s+buy_usd\s*>\s*0/i);
    expect(sql).toMatch(/INTERVAL\s+1\s+HOUR/i);
    expect(sql).toMatch(/INTERVAL\s+155\s+DAY/i);
    expect(sql).toContain("'STH_155D'");
    expect(sql).not.toMatch(/\b-1\s+AS\s+i\b/i);
  });

  it('context.mjs builds 65-bin STH_155D histogram, parses Farside rows and computes strict OLS residual', () => {
    const raw = [
      { i: 0, btc: 500 },
      { i: 30, btc: 5 },
      { i: 64, btc: 2 },
    ];
    const h = histogram(raw, 507, 50000, 50000);
    expect(h).not.toBeNull();
    expect(h.scope).toBe('STH_155D');
    expect(h.buckets).toHaveLength(65);
    expect(h.topSupportUsd).toBeCloseTo(50000 * 1.01 ** -2, 6);
    expect(histogram([{ i: -1, btc: 2 }], 2, 50000, 50000)).toBeNull();

    expect(flow(['1,010.5', '(1,013.5)', '(3.0)'])).toBe(-3);
    expect(flow(['-', '0.0'])).toBeNull();
    expect(flow(['0.0', '0.0'])).toBe(0);

    const hist = Array.from({ length: 41 }, (_, i) => ({
      sessionNo: i,
      prev: 100 + i,
      p: 101 + i,
      knownAt: i,
      complete: true,
      f: i % 3,
      backfill: i < 40,
    }));
    const x = residual(hist, 40);
    expect(x).not.toBeNull();
    hist[40].f += 25;
    const y = residual(hist, 40);
    expect(y.beta).toBe(x.beta);
    expect(y.residualUsdM - x.residualUsdM).toBeCloseTo(25, 10);
  });

  it('deribit.mjs preserves callWallUsd, putWallUsd, maxPainUsd and skew25d with SHADOW_ONLY OI -8h', () => {
    const now = Date.parse('2026-12-21T12:00:00Z');
    const fri = Date.parse('2026-12-25T08:00:00Z');
    const day = 86400000;
    const m = (name: string, k: number, type: 'put' | 'call', expiry = fri) => ({
      kind: 'option',
      settlement_currency: 'BTC',
      base_currency: 'BTC',
      state: 'open',
      instrument_name: name,
      expiration_timestamp: expiry,
      option_type: type,
      strike: k,
    });
    const items = [
      m('a', 44000, 'put'),
      m('b', 56000, 'call'),
      m('c', 50000, 'call', fri + 7 * day),
    ];
    const quotes = [
      { instrument_name: 'a', open_interest: 120, underlying_price: 50000, mark_iv: 68 },
      { instrument_name: 'b', open_interest: 180, underlying_price: 50000, mark_iv: 58 },
      { instrument_name: 'c', open_interest: 100, underlying_price: 50000, mark_iv: 60 },
    ];
    const z = buildDeribit(items, quotes, 50000, now);
    expect(z.mode).toBe('SHADOW_ONLY');
    expect(z.oiDelayHours).toBe(8);
    expect(z.oiAsOfApprox).toBe(now - 8 * 3600000);
    expect(z.callWallUsd).toBe(56000);
    expect(z.putWallUsd).toBe(44000);
    expect(z.maxPainUsd).not.toBeNull();
    expect(z.skew25d).toBe(10); // 68 - 58
    expect(z.front.callWallUsd).toBe(56000);
    expect(z.front.putWallUsd).toBe(44000);
    expect(z.concentration).toBeGreaterThan(0);
    expect(z.concentration).toBeLessThan(1);
    expect(buildDeribit(items, quotes, 50000, fri - 3600000).front.scenarioFlip).toBeNull();
  });

  it('cointimeUtxoService accepts and overlays sthSupplyInProfitPct and 65-bin STH_155D sthUrpd65', () => {
    const buckets = Array(65).fill(0);
    buckets[30] = 250;
    buckets[35] = 150;
    const raw = {
      source: 'bigquery_public_bitcoin_t0',
      asOfDate: '2026-12-27',
      computedAtUtc: '2026-12-27T10:00:00Z',
      sthRealizedPriceUtxoUsd: 56919,
      sthSupplyInProfitPct: 55.96,
      sthSopr: 1.0043,
      aSthSopr: 1.0043,
      sthSoprRaw: 1.0012,
      sthUrpd65: {
        scope: 'STH_155D',
        refUsd: 50000,
        totalBtc: 400,
        belowSpotPct: 62.5,
        topSupportUsd: 49005,
        buckets,
      },
    };
    const valid = validateBigQueryT0Payload(raw);
    expect(valid?.sthUrpd65?.scope).toBe('STH_155D');
    expect(valid?.sthUrpd65?.buckets).toHaveLength(65);
    expect(valid?.aSthSopr).toBe(1.0043);
    expect(valid?.sthSoprRaw).toBe(1.0012);

    const base = {
      source: 'bgeometrics_cointime_cdn',
      fetchedAtUtc: '2026-12-27T09:00:00Z',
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
      sthSoprDate: '2026-12-19',
      supplyInProfitPct: 45.98,
      supplyInProfitDate: '2026-12-26',
      liveliness: 0.61,
      livelinessDate: '2026-12-26',
      impliedThermoCapBillions: null,
      tmmAgeDays: 1,
      lthAgeDays: 2,
      sthAgeDays: 8,
      freshnessBreakdown: { tmmStatus: 'T-1_LIVE', lthStatus: 'T-2_LIVE', sthStatus: 'T-7_FREE_TIER' },
      isT7DelayedAnchor: false,
      methodologyVi: '',
      methodologyEn: '',
    } satisfies CointimeUtxoPayload;

    const merged = applyBigQueryT0Overlay(base, raw, Date.parse('2026-12-27T12:00:00Z'));
    expect(merged.sthSupplyInProfitPct).toBe(55.96);
    expect(merged.bigqueryT0?.sthUrpd65?.buckets).toHaveLength(65);
    expect(merged.freshnessBreakdown.sthStatus).toBe('T-0_BIGQUERY_LIVE');
  });
});

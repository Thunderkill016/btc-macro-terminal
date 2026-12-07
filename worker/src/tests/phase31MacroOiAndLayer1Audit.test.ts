import { describe, expect, it } from 'vitest';
import {
  classifyLynAldenCarryRegime,
  parseFedPratesIorbJson,
  parseFrankfurterJpyJson,
  parseMofJgb10yCsv,
  parseMofJgb10yTailCsv,
  parseNyFedSofrJson,
} from '../services/fredMacroService';
import { buildOi30dDivergenceReport } from '../services/globalOiEnrichmentService';
import { evaluateDataIntegrityAudit } from '../services/dataIntegrityAuditService';

describe('Phase 31: Lyn Alden Macro Sensors, 30D OI Divergence & Layer 1 Data Integrity Audit', () => {
  it('parses NY Fed SOFR JSON and Japan MoF JGB 10Y CSV cleanly', () => {
    const sofrRows = parseNyFedSofrJson({
      refRates: [
        { effectiveDate: '2026-12-04', type: 'SOFR', percentRate: 3.91 },
        { effectiveDate: '2026-12-03', type: 'SOFR', percentRate: 3.93 },
      ],
    });
    expect(sofrRows).toEqual([
      { date: '2026-12-03', value: 3.93 },
      { date: '2026-12-04', value: 3.91 },
    ]);

    const mofCsv = [
      'Interest Rate (December 2026),,,,,,,,,,,,,,,(Unit : %)',
      'Date,1Y,2Y,3Y,4Y,5Y,6Y,7Y,8Y,9Y,10Y,15Y,20Y,25Y,30Y,40Y',
      '2026/12/1,1.678,1.81,1.871,2.012,2.117,2.2,2.311,2.446,2.581,2.724,3.3,3.625,3.935,3.937,4.035',
      '2026/12/4,1.706,1.852,1.92,2.061,2.17,2.25,2.363,2.502,2.646,2.783,3.376,3.717,4.036,4.043,4.116',
      ',,,,,,,,,,,,,,,',
    ].join('\n');
    const jpRows = parseMofJgb10yCsv(mofCsv);
    expect(jpRows).toEqual([
      { date: '2026-12-01', value: 2.724 },
      { date: '2026-12-04', value: 2.783 },
    ]);

    const prates = parseFedPratesIorbJson({ Value: '3.90', ForDate: '12/07/2026' });
    expect(prates).toEqual({ date: '2026-12-07', value: 3.9 });

    const tail = parseMofJgb10yTailCsv(
      '2026/11/30,1.685,1.804,1.85,1.988,2.087,2.177,2.294,2.429,2.566,2.71,3.289,3.612,3.925,3.944,4.053'
    );
    expect(tail).toEqual([{ date: '2026-11-30', value: 2.71 }]);

    const jpyRows = parseFrankfurterJpyJson({
      rates: {
        '2026-12-07': { JPY: 160.2 },
        '2026-11-05': { JPY: 158.1 },
      },
    });
    expect(jpyRows).toEqual([
      { date: '2026-11-05', value: 158.1 },
      { date: '2026-12-07', value: 160.2 },
    ]);
  });

  it('classifies Lyn Alden bank plumbing & Japan carry regimes accurately', () => {
    expect(
      classifyLynAldenCarryRegime({
        sofrIorbSpreadBps: 1,
        japan10yYieldPct: 2.78,
        usdJpy30dChangePct: 0.4,
      })
    ).toBe('CALM_PLUMBING');

    expect(
      classifyLynAldenCarryRegime({
        sofrIorbSpreadBps: 14,
        japan10yYieldPct: 2.1,
        usdJpy30dChangePct: 0.2,
      })
    ).toBe('REPO_STRESS_WATCH');

    expect(
      classifyLynAldenCarryRegime({
        sofrIorbSpreadBps: 2,
        japan10yYieldPct: 2.78,
        usdJpy30dChangePct: -3.4,
      })
    ).toBe('YEN_CARRY_UNWIND_RISK');

    expect(
      classifyLynAldenCarryRegime({
        sofrIorbSpreadBps: 16,
        japan10yYieldPct: 2.85,
        usdJpy30dChangePct: -2.8,
      })
    ).toBe('DUAL_LIQUIDITY_STRESS');
  });

  it('computes honest 30D OI divergence comparing Retail Perps vs Deribit & CME without synthetic fabrication', () => {
    const okxRows = Array.from({ length: 30 }, (_, idx) => {
      // descending chronologically: index 0 is newest (~$2.47B), index 29 is oldest (~$3.83B)
      const oi = idx === 0 ? 2_473_000_000 : idx === 29 ? 3_829_000_000 : 3_100_000_000;
      return [String(1796659200000 - idx * 86400_000), String(oi), '5000000000'] as [
        string,
        string,
        string
      ];
    });
    const gateRows = Array.from({ length: 30 }, (_, idx) => ({
      time: 1794009600 + idx * 86400,
      open_interest_usd: idx === 0 ? 5_102_000_000 : idx === 29 ? 2_875_000_000 : 3_900_000_000,
      open_interest: idx === 0 ? 672_000_000 : idx === 29 ? 619_000_000 : 640_000_000,
      mark_price: idx === 0 ? 75800 : idx === 29 ? 47400 : 60000,
    }));
    const binanceRows = Array.from({ length: 30 }, (_, idx) => ({
      timestamp: 1794096000000 + idx * 86400_000,
      sumOpenInterestValue:
        idx === 0 ? '7282000000' : idx === 29 ? '5122000000' : '6100000000',
      sumOpenInterest: idx === 0 ? '96024' : idx === 29 ? '110365' : '102000',
    }));

    const report = buildOi30dDivergenceReport({
      spotPrice: 47400,
      okxRows,
      gateRows,
      binanceRows,
      liveVenues: {
        okxUsd: 2_473_000_000,
        gateUsd: 2_875_000_000,
        binanceUsd: 5_122_000_000,
        deribitPerpUsd: 1_888_000_000,
        deribitOptionsBtc: 129_746,
        cmeUsd: 4_648_000_000,
        cmeBtc: 97_561,
        aggregatedGlobalOiUsd: 18_500_000_000,
        venue24hDeltas: {
          'Deribit Perpetual': 4.2,
          'CME Bitcoin Futures': 5.9,
        },
      },
      d1DailyRing: [], // < 7D accumulated so Deribit/CME stay honest "Live Share" without fake 30D
    });

    expect(report.retail_composite_30d_usd_pct).toBeLessThan(-25);
    expect(report.institutional_cme_share_pct).toBeCloseTo(25.1, 0);
    expect(report.divergence_signal).toBe('RETAIL_FLUSH_INST_HOLDING');

    const cme = report.venues.find((v) => v.venue === 'CME Bitcoin Futures');
    const deribit = report.venues.find((v) => v.venue === 'Deribit (Perp + Options)');
    expect(cme?.history_source).toBe('live_share_d1_accumulating');
    expect(cme?.change_30d_usd_pct).toBeNull();
    expect(deribit?.history_source).toBe('live_share_d1_accumulating');
    expect(report.venues.find((v) => v.venue === 'OKX Futures')?.change_30d_usd_pct).toBeCloseTo(-35.4, 1);
  });

  it('evaluates Layer 1 Data Integrity Audit thresholds & LKG outage safety strictly', () => {
    const passReport = evaluateDataIntegrityAudit(
      {
        spotPriceUsd: 47480,
        crossExchangeSpreadPct: 0.042,
        validVenuesCount: 4,
        realizedPriceUsd: 51820,
        utxoRealizedPriceUsd: 52200,
        trueMarketMeanUsd: 59100,
        sopr: 0.992,
        fred: {
          source: 'fred_live_api',
          us10yYieldPct: 5.08,
          fedWalclTrillions: 6.76,
          fedTgaBillions: 950,
          fedRrpBillions: 160,
          fedNetLiquidityTrillions: 5.65,
        },
        etf: {
          source: 'farside_etf_live',
          latestDateIso: '2026-12-04',
          flow7dMillionsUSD: -1375.5,
          recent20Sessions: [
            { dateIso: '2026-11-30', netFlowMillionsUSD: -420.1 },
            { dateIso: '2026-12-02', netFlowMillionsUSD: -535.4 },
            { dateIso: '2026-12-04', netFlowMillionsUSD: -420.0 },
          ],
        },
        lkgCachesPresent: {
          macro: true,
          crossExchange: true,
          etf: true,
          derivatives: true,
        },
        simulateOutage: true,
      },
      '2026-12-08T00:00:00Z'
    );

    expect(passReport.overall_status).toBe('pass');
    expect(passReport.passed_count).toBe(5);
    expect(passReport.outage_drill_verified).toBe(true);

    // Reject fake 66800 Spot constant and empty LKG caches
    const failReport = evaluateDataIntegrityAudit({
      spotPriceUsd: 66800,
      crossExchangeSpreadPct: 1.8,
      validVenuesCount: 1,
      realizedPriceUsd: 0,
      utxoRealizedPriceUsd: null,
      trueMarketMeanUsd: null,
      sopr: null,
      fred: { source: 'fallback_model', us10yYieldPct: 5.08 },
      etf: { source: 'unavailable' },
      lkgCachesPresent: { macro: false, crossExchange: false, etf: false, derivatives: false },
      simulateOutage: true,
    });
    expect(failReport.overall_status).toBe('fail');
    expect(failReport.outage_drill_verified).toBe(false);
    expect(failReport.checks.find((c) => c.id === 'spot_parity')?.status).toBe('fail');
  });
});

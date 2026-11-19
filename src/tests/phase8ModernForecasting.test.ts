import { describe, it, expect } from 'vitest';
import {
  computeGarmanKlassVolatility,
  runStudentTJumpDiffusionMC,
  computeMarkovRegimeAnalysis,
  runWalkForwardCalibration,
  buildVerifiedClientForecastChain,
  verifyForecastLedgerChain,
} from '../domain/quant/modernForecastModels';
import {
  parseFredCsvSeries,
  parseFredJsonObservations,
  parseFedBoardDdpColumn,
  parseDeribitOptionBooks,
} from '../../worker/src/forecastQuantEdge';
import {
  getDefaultOrderbookMetrics,
  parseOrderbookLiquidity,
} from '../infrastructure/orderbook/binanceOrderbook';
import { RECENT_ETF_DAILY_FLOWS } from '../data/macroEtfData';
import { buildUnifiedExitPlan } from '../domain/quant/portfolioMacroViewModel';
import type { CandlestickData } from '../types';

function makeSyntheticCandles(days = 520, startPrice = 42000): CandlestickData[] {
  const out: CandlestickData[] = [];
  let price = startPrice;
  const baseMs = new Date('2025-01-01T00:00:00Z').getTime();
  for (let i = 0; i < days; i++) {
    const wave = Math.sin(i / 19) * 0.018 + Math.cos(i / 7) * 0.008 + 0.0009;
    const open = price;
    const close = Math.max(12000, Math.round(open * (1 + wave)));
    const high = Math.round(Math.max(open, close) * 1.019);
    const low = Math.round(Math.min(open, close) * 0.982);
    out.push({
      time: new Date(baseMs + i * 86400000).toISOString().slice(0, 10),
      open,
      high,
      low,
      close,
      volume: 28000 + (i % 15) * 1200,
    });
    price = close;
  }
  return out;
}

describe('Phase 8: Modern Quant Forecasting, Edge Feeds & SSOT Integrity', () => {
  it('parses St. Louis Fed FRED CSV while skipping missing "." observations', () => {
    const csv = [
      'observation_date,DGS10',
      '2026-11-01,4.85',
      '2026-11-02,.',
      '2026-11-03,4.92',
      'invalid-row',
    ].join('\n');

    const rows = parseFredCsvSeries(csv);
    expect(rows).toEqual([
      { date: '2026-11-01', value: 4.85 },
      { date: '2026-11-03', value: 4.92 },
    ]);

    const jsonRows = parseFredJsonObservations({
      observations: [
        { date: '2026-11-16', value: '5.12' },
        { date: '2026-11-17', value: '.' },
        { date: '2026-11-18', value: '5.10' },
      ],
    });
    expect(jsonRows).toEqual([
      { date: '2026-11-16', value: 5.12 },
      { date: '2026-11-18', value: 5.1 },
    ]);

    const fedDdpCsv = [
      '"Series Description","M2 SA"',
      '"Unit:","Currency"',
      '"Multiplier:","1000000000"',
      '"Currency:","USD"',
      '"Unique Identifier:","H6/H6/M2.M"',
      '"Time Period","M1.M","M2.M"',
      '2026-08,20000.1,23300.9',
      '2026-09,20061.2,23413.9',
    ].join('\n');
    expect(parseFedBoardDdpColumn(fedDdpCsv, 'M2.M')).toEqual([
      { date: '2026-08-01', value: 23300.9 },
      { date: '2026-09-01', value: 23413.9 },
    ]);
  });

  it('computes Deribit options Put/Call OI, Max Pain strike, and 25-Delta Put-Call IV skew', () => {
    const mockBook = [
      {
        instrument_name: 'BTC-27NOV26-70000-P',
        open_interest: 1200,
        volume: 300,
        mark_iv: 56.5,
        underlying_price: 80000,
      },
      {
        instrument_name: 'BTC-27NOV26-80000-C',
        open_interest: 900,
        volume: 250,
        mark_iv: 50.0,
        underlying_price: 80000,
      },
      {
        instrument_name: 'BTC-27NOV26-80000-P',
        open_interest: 600,
        volume: 200,
        mark_iv: 51.0,
        underlying_price: 80000,
      },
      {
        instrument_name: 'BTC-27NOV26-90000-C',
        open_interest: 1500,
        volume: 400,
        mark_iv: 48.0,
        underlying_price: 80000,
      },
    ];

    const parsed = parseDeribitOptionBooks(mockBook, 80000, 52.0);
    expect(parsed.totalContracts).toBe(4);
    expect(parsed.callOpenInterestBtc).toBe(2400);
    expect(parsed.putOpenInterestBtc).toBe(1800);
    expect(parsed.putCallOiRatio).toBeCloseTo(0.75, 2);
    expect(parsed.maxPainStrikeUsd).toBe(80000);
    // OTM Put (56.5) - OTM Call (48.0) = +8.5%
    expect(parsed.putCall25DeltaSkewPct).toBeCloseTo(8.5, 1);
  });

  it('computes bounded Garman-Klass OHLC realized volatility and monotonic Student-t MC cones with VaR/CVaR', () => {
    const candles = makeSyntheticCandles(520);
    const gkVol = computeGarmanKlassVolatility(candles, 30);
    expect(gkVol).toBeGreaterThanOrEqual(14);
    expect(gkVol).toBeLessThanOrEqual(155);

    const spot = candles[candles.length - 1].close;
    const mc = runStudentTJumpDiffusionMC({
      spotPrice: spot,
      annualVolPct: gkVol,
      dvolPct: 50,
      floor200wUsd: spot * 0.72,
      conformalScale: 1.05,
      paths: 1000,
      seed: 42,
    });

    expect(mc.horizons).toHaveLength(4);
    for (const h of mc.horizons) {
      expect(h.p5).toBeLessThan(h.p15);
      expect(h.p15).toBeLessThan(h.p50);
      expect(h.p50).toBeLessThan(h.p85);
      expect(h.p85).toBeLessThan(h.p95);
    }
    // Note var95Pct30D & cvar95Pct30D are signed negative returns (e.g. -18.5%, -24.2%); CVaR tail average is <= VaR cutoff
    expect(mc.cvar95Pct30D).toBeLessThanOrEqual(mc.var95Pct30D);
  });

  it('computes valid 3-state Markov transition matrix where every row sums to ~1.0', () => {
    const candles = makeSyntheticCandles(520);
    const markov = computeMarkovRegimeAnalysis(candles, 1.45);
    expect(['ACCUMULATION', 'EXPANSION', 'DELEVERAGING']).toContain(markov.currentState);
    expect(markov.transitionMatrix).toHaveLength(3);
    for (const row of markov.transitionMatrix) {
      const sum = row[0] + row[1] + row[2];
      expect(sum).toBeGreaterThan(0.99);
      expect(sum).toBeLessThan(1.01);
    }
    const probSum =
      markov.stateProb30D.accumulation +
      markov.stateProb30D.expansion +
      markov.stateProb30D.deleveraging;
    expect(probSum).toBeGreaterThan(99.5);
    expect(probSum).toBeLessThan(100.5);
  });

  it('runs causal walk-forward calibration with bounded conformal scale factor', () => {
    const candles = makeSyntheticCandles(520);
    const cal = runWalkForwardCalibration(candles, 5);
    expect(cal.computedLiveFromWorker).toBe(true);
    expect(cal.totalWindows).toBeGreaterThan(40);
    expect(cal.conformalScaleFactor).toBeGreaterThanOrEqual(0.92);
    expect(cal.conformalScaleFactor).toBeLessThanOrEqual(1.45);
    expect(cal.reliabilityBuckets).toHaveLength(4);
  });

  it('builds and verifies WebCrypto SHA-256 forecast ledger chain and detects payload tampering', async () => {
    const candles = makeSyntheticCandles(400);
    const mc = runStudentTJumpDiffusionMC({
      spotPrice: 80000,
      annualVolPct: 48,
      floor200wUsd: 56000,
      paths: 400,
    });
    const chain = await buildVerifiedClientForecastChain({
      spotPrice: 80000,
      dvol: 51,
      confluenceScore: 76,
      calibratedProb90D: 0.72,
      brierSkillScore: 0.17,
      mcResult: mc,
    });

    expect(chain).toHaveLength(4);
    expect(chain[0].entryHash).toMatch(/^[0-9a-f]{64}$/);
    const validRes = await verifyForecastLedgerChain(chain);
    expect(validRes.verified).toBe(true);
    expect(validRes.verifiedCount).toBe(4);
    expect(validRes.brokenAtIndex).toBeNull();

    // Tamper with spot price in one block and ensure verifier catches it
    const tampered = chain.map((entry, idx) =>
      idx === 1 ? { ...entry, currentPrice: entry.currentPrice + 500 } : entry
    );
    const invalidRes = await verifyForecastLedgerChain(tampered);
    expect(invalidRes.verified).toBe(false);
    expect(invalidRes.brokenAtIndex).not.toBeNull();
    expect(candles.length).toBe(400);
  });

  it('computes true signed orderbook bid/ask imbalance alongside bid depth share %', () => {
    const def = getDefaultOrderbookMetrics(80000);
    expect(def.bidAskImbalancePct).toBeCloseTo(12.8, 1);
    expect(def.bidDepthSharePct).toBeCloseTo(56.4, 1);

    const askHeavy = parseOrderbookLiquidity(
      {
        bids: [['79500', '10']],
        asks: [['80500', '30']],
      },
      80000,
      'binance_live'
    );
    expect(askHeavy.bidDepthSharePct).toBe(25);
    expect(askHeavy.bidAskImbalancePct).toBe(-50);
  });

  it('maintains cumulative sum arithmetic in RECENT_ETF_DAILY_FLOWS', () => {
    for (let i = 1; i < RECENT_ETF_DAILY_FLOWS.length; i++) {
      const prev = RECENT_ETF_DAILY_FLOWS[i - 1];
      const curr = RECENT_ETF_DAILY_FLOWS[i];
      const expectedRounded = Math.round(prev.cumulativeMillionsUSD + curr.netFlowMillionsUSD);
      expect(Math.abs(curr.cumulativeMillionsUSD - expectedRounded)).toBeLessThanOrEqual(1);
    }
  });

  it('keeps My Wallet exit plan strictly at 0 BTC/sats when realTotalBtc === 0', () => {
    const emptyPlan = buildUnifiedExitPlan({
      realTotalBtc: 0,
      realAvgBuyPriceUsd: 0,
      livePriceUsd: 80000,
      realizedPriceUsd: 55000,
      preset: 'my_portfolio',
    });
    expect(emptyPlan.activeBtc).toBe(0);
    expect(emptyPlan.activeSats).toBe(0);
    expect(emptyPlan.coldBagBtc).toBe(0);
    expect(emptyPlan.coldBagSats).toBe(0);
  });
});

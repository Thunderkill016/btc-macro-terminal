import { describe, expect, it } from 'vitest';
import { parseDefiLlamaStablecoinBreakdown } from '../services/stablecoinLiquidityService';
import {
  computeCoinbasePremium,
  computeTakerBuyRatiosFromKlines,
  computeTakerBuyRatiosFromOkx,
  extractKeyLiquidationLevels,
} from '../services/coinbasePremiumService';
import { describeCycleScore } from '../../../src/lib/plainQuantCopy';
import { computeCorporateTreasuryMnav } from '../../../src/domain/quant/etfAndTreasuryMetrics';

describe('DUAL-SSOT V3 (BTC Macro Terminal)', () => {
  it('parses DefiLlama USDT/USDC market cap, dominance, and 7D delta', () => {
    const out = parseDefiLlamaStablecoinBreakdown({
      peggedAssets: [
        { symbol: 'USDT', circulating: { peggedUSD: 170.02e9 }, circulatingPrevWeek: { peggedUSD: 172.22e9 } },
        { symbol: 'USDC', circulating: { peggedUSD: 69.29e9 }, circulatingPrevWeek: { peggedUSD: 68.59e9 } },
        { symbol: 'USDS', circulating: { peggedUSD: 38.01e9 }, circulatingPrevWeek: { peggedUSD: 38.01e9 } },
      ],
    });
    expect(out.usdtBillionsUsd).toBe(170.02);
    expect(out.usdtChange7dBillions).toBe(-2.2);
    expect(out.usdtDominancePct).toBeCloseTo(61.3, 1);
    expect(out.usdcBillionsUsd).toBe(69.29);
  });

  it('computes Coinbase Premium Index and regime cleanly', () => {
    const bid = computeCoinbasePremium(47250, 47200, 'binance');
    expect(bid.coinbasePremiumPct).toBeGreaterThan(0.05);
    expect(bid.regime).toBe('US_BID');
    const sell = computeCoinbasePremium(47150, 47200, 'binance');
    expect(sell.coinbasePremiumPct).toBeLessThan(-0.05);
    expect(sell.regime).toBe('US_SELL');
  });

  it('computes 1H/4H/24H Taker Buy % from Binance klines', () => {
    const klines = Array.from({ length: 24 }, (_, i) => [
      i, '0', '0', '0', '0', '100', '0', '0', 0, i === 23 ? '60' : '50',
    ]);
    const tb = computeTakerBuyRatiosFromKlines(klines);
    expect(tb.pct1h).toBe(60);
    expect(tb.pct4h).toBe(52.5);
    expect(tb.pct24h).toBe(50.4);
  });

  it('computes 1H/4H/24H Taker Buy % from OKX newest-first taker-volume fallback', () => {
    const okxRows = Array.from({ length: 24 }, (_, i) => [
      String(1797735600000 - i * 3600_000),
      i === 0 ? '40' : '50', // sellVol
      i === 0 ? '60' : '50', // buyVol
    ]);
    const tb = computeTakerBuyRatiosFromOkx(okxRows);
    expect(tb.source).toBe('okx_taker_1h');
    expect(tb.pct1h).toBe(60);
    expect(tb.pct4h).toBe(52.5);
    expect(tb.pct24h).toBe(50.4);
  });

  it('extracts top 3 Short above and top 3 Long below liquidation clusters', () => {
    const res = extractKeyLiquidationLevels(
      [
        { midPrice: 46000, longLiqEstUsd: 500, shortLiqEstUsd: 0, distancePct: -2.1 },
        { midPrice: 45000, longLiqEstUsd: 900, shortLiqEstUsd: 0, distancePct: -4.2 },
        { midPrice: 44000, longLiqEstUsd: 700, shortLiqEstUsd: 0, distancePct: -6.4 },
        { midPrice: 43000, longLiqEstUsd: 200, shortLiqEstUsd: 0, distancePct: -8.5 },
        { midPrice: 48000, longLiqEstUsd: 0, shortLiqEstUsd: 800, distancePct: 2.1 },
        { midPrice: 49000, longLiqEstUsd: 0, shortLiqEstUsd: 600, distancePct: 4.3 },
        { midPrice: 50000, longLiqEstUsd: 0, shortLiqEstUsd: 400, distancePct: 6.4 },
        { midPrice: 51000, longLiqEstUsd: 0, shortLiqEstUsd: 100, distancePct: 8.5 },
      ],
      47000,
    );
    expect(res.shortsAbove.length).toBe(3);
    expect(res.shortsAbove[0].midPrice).toBe(48000);
    expect(res.longsBelow.length).toBe(3);
    expect(res.longsBelow[0].midPrice).toBe(45000);
  });

  it('never returns undefined badge/verdict in describeCycleScore (fixes 88/100 undefined bug)', () => {
    const meta = describeCycleScore(88, true);
    expect(meta.badge).toBeTruthy();
    expect(meta.verdict).toBeTruthy();
  });

  it('lists Top 5 Corporate Bitcoin Treasuries with live mNAV', () => {
    const rows = computeCorporateTreasuryMnav(47200);
    expect(rows.length).toBe(5);
    expect(rows.map((r) => r.ticker)).toEqual(['MSTR', 'MARA', 'XXI', 'RIOT', '3350.T']);
    expect(rows[0].mNavMultiple).toBeGreaterThan(0);
  });
});

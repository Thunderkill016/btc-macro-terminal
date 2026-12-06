import { describe, expect, it } from 'vitest';
import {
  computeHeatmapIntensityIndex,
  hasOrderbookWallConfluence,
  resolveVenueCategory,
} from '../domain/quant/derivativesViewHelpers';
import {
  computeCorporateTreasuryMnav,
  computeUsSpotEtfCostBasis,
} from '../domain/quant/etfAndTreasuryMetrics';
import { buildMainChartOptions } from '../features/market/chart/cycleChartSeriesFactory';

describe('Phase 21: Master Spec v6.1 Week 3-4 Chart Ergonomics, ETF Cost Basis, MSTR mNAV & CoinGlass Derivatives', () => {
  it('computes US Spot ETF aggregate Cost Basis accurately across underwater and profitable spot prices', () => {
    const underwater = computeUsSpotEtfCostBasis({ liveSpotUsd: 43800, flow7dUsdM: -1540 });
    expect(underwater.isEtfUnderwater).toBe(true);
    expect(underwater.avgCostBasisUsd).toBeGreaterThan(55000);
    expect(underwater.spotVsEtfCostPct).toBeLessThan(0);

    const inProfit = computeUsSpotEtfCostBasis({ liveSpotUsd: 98000, flow7dUsdM: 1200 });
    expect(inProfit.isEtfUnderwater).toBe(false);
    expect(inProfit.spotVsEtfCostPct).toBeGreaterThan(0);
  });

  it('computes live MSTR & corporate treasury BTC NAV and mNAV multiple cleanly', () => {
    const rows = computeCorporateTreasuryMnav(44000);
    const mstr = rows.find((r) => r.ticker === 'MSTR');
    expect(mstr).toBeDefined();
    expect(mstr!.btcHoldings).toBeGreaterThan(400000);
    expect(mstr!.btcNavUsd).toBe(Math.round(mstr!.btcHoldings * 44000));
    expect(mstr!.mNavMultiple).toBeGreaterThan(1.0);
  });

  it('disables horizontal gridlines on Checkonchain-style main log chart canvas', () => {
    const opts = buildMainChartOptions({
      width: 1000,
      height: 500,
      isDarkChart: false,
      isLogScale: true,
      showTimeScale: false,
    });
    expect((opts.grid?.horzLines as { visible?: boolean } | undefined)?.visible).toBe(false);
  });

  it('normalizes liquidation heatmap into Relative Intensity Index [0, 100] and detects Orderbook Snapping ±1.5%', () => {
    expect(computeHeatmapIntensityIndex(0.764)).toBe(76);
    expect(computeHeatmapIntensityIndex(1.4)).toBe(100);
    expect(computeHeatmapIntensityIndex(-0.2)).toBe(0);

    const ob = {
      largestBidWallPrice: 42500,
      vpvrPoc: 45200,
      hvnSupportZone1: 40000,
    };
    expect(hasOrderbookWallConfluence(42700, ob).matched).toBe(true);
    expect(hasOrderbookWallConfluence(42700, ob).anchorLabel).toBe('Bid Wall');
    expect(hasOrderbookWallConfluence(52000, ob).matched).toBe(false);
  });

  it('classifies Hyperliquid & dYdX v4 into onchain category cleanly', () => {
    expect(resolveVenueCategory('Hyperliquid Perp')).toBe('onchain');
    expect(resolveVenueCategory('dYdX v4 Perp')).toBe('onchain');
    expect(resolveVenueCategory('OKX USDT-SWAP')).toBe('cex');
    expect(resolveVenueCategory('CME Bitcoin Futures')).toBe('institutional');
  });
});

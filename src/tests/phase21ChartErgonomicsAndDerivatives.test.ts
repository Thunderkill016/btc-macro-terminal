import { describe, expect, it } from 'vitest';
import {
  computeHeatmapIntensityIndex,
  evaluateCrowdedLongRisk,
  hasOrderbookWallConfluence,
  normalizeLeveragePercentileDelta,
  resolveVenueCategory,
} from '../domain/quant/derivativesViewHelpers';
import {
  computeCorporateTreasuryMnav,
  computeUsSpotEtfCostBasis,
} from '../domain/quant/etfAndTreasuryMetrics';
import {
  buildMainChartOptions,
  createMainChartSeries,
} from '../features/market/chart/cycleChartSeriesFactory';
import { buildMainCycleChartDatasets } from '../features/market/chart/cycleChartDataBuilder';
import { buildDefaultInstitutionalInput } from '../domain/quant/institutionalQuantEngine';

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

  it('places Pi Cross markers belowBar cleanly opposite aboveBar cycle tops and keeps rightOffset padding', () => {
    const opts = buildMainChartOptions({
      width: 1000,
      height: 500,
      isDarkChart: false,
      isLogScale: true,
      showTimeScale: true,
    });
    expect((opts.timeScale as { rightOffset?: number } | undefined)?.rightOffset).toBeGreaterThanOrEqual(20);

    const ds = buildMainCycleChartDatasets({
      resolution: '1W',
      livePrice: 47800,
      latestCyclePoint: null,
      latestFloor200w: 68600,
      latestRealizedPrice: 51800,
      latestSthCostBasis: 71500,
      trueMarketMeanPrice: 74200,
      institutionalInput: buildDefaultInstitutionalInput({ spotPrice: 47800 }),
      showCone90D: true,
      showHalvingMarkers: true,
      isVi: true,
      binancePortfolio: null,
      transactions: [],
    });

    const pi2021 = ds.uniqueMarkers.find((m) => String(m.text).includes('Pi Cross 2021'));
    const top2021 = ds.uniqueMarkers.find((m) => String(m.text).includes('Đỉnh 2021'));
    expect(pi2021?.position).toBe('belowBar');
    expect(pi2021?.time).toBe('2021-04-08'); // Thursday seed week containing April 14
    expect(top2021?.position).toBe('aboveBar');

    // Verify secondary overlays omit right-axis pill titles cleanly
    const mockSeriesCalls: Array<Record<string, unknown>> = [];
    const fakeChart: any = {
      addCandlestickSeries: (o: any) => ({ ...o }),
      addAreaSeries: (o: any) => ({ ...o }),
      addHistogramSeries: (o: any) => ({ ...o }),
      addLineSeries: (o: any) => {
        mockSeriesCalls.push(o);
        return o;
      },
      priceScale: () => ({ applyOptions: () => {} }),
    };
    createMainChartSeries(fakeChart, { isDarkChart: false, chartType: 'area' });
    const titledCount = mockSeriesCalls.filter((o) => Boolean(o.title) && String(o.title).trim().length > 0).length;
    expect(titledCount).toBeLessThanOrEqual(2);
  });

  it('triggers Crowded Long (>2.0x) badge, IV/DVOL >= 75% sweep warning, and exact integer leverage percentile delta', () => {
    const crowdedBoth = evaluateCrowdedLongRisk({
      longShortRatio: 2.18,
      atmIvPct: 78.7,
      dvolPct: 78.6,
      isVi: true,
    });
    expect(crowdedBoth.isCrowdedLong).toBe(true);
    expect(crowdedBoth.isHighVol).toBe(true);
    expect(crowdedBoth.badgeText).toBe('Crowded Long (>2.0x)');
    expect(crowdedBoth.badgeTone).toBe('warning');
    expect(crowdedBoth.warningLine).toContain('2.18x');
    expect(crowdedBoth.warningLine).toContain('78.7%');

    const extremeCrowded = evaluateCrowdedLongRisk({
      longShortRatio: 2.35,
      atmIvPct: 60,
      dvolPct: 58,
      isVi: true,
    });
    expect(extremeCrowded.badgeTone).toBe('negative');

    const highVolOnly = evaluateCrowdedLongRisk({
      longShortRatio: 1.31,
      atmIvPct: 78.69,
      dvolPct: 78.58,
      isVi: true,
    });
    expect(highVolOnly.isCrowdedLong).toBe(false);
    expect(highVolOnly.badgeText).toBeNull();
    expect(highVolOnly.isHighVol).toBe(true);
    expect(highVolOnly.warningLine).toContain('IV/DVOL');

    const calm = evaluateCrowdedLongRisk({
      longShortRatio: 1.31,
      atmIvPct: 52,
      dvolPct: 51,
      isVi: true,
    });
    expect(calm.badgeText).toBeNull();
    expect(calm.warningLine).toBeNull();

    const pct1 = normalizeLeveragePercentileDelta({ currentPct: 45.5, sevenDaysAgoPct: 32.1 });
    expect(pct1).toEqual({ currentInt: 46, sevenDaysAgoInt: 32, deltaInt: 14 });
    const pct2 = normalizeLeveragePercentileDelta({ currentPct: 47.5, sevenDaysAgoPct: 32.1 });
    expect(pct2).toEqual({ currentInt: 48, sevenDaysAgoInt: 32, deltaInt: 16 });
  });
});

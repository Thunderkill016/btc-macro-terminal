import { describe, it, expect } from 'vitest';
import {
  resolveSsotVndRate,
  convertUsdToVndSsot,
  filterPortfolioTransactions,
  reconcileCombinedPortfolioPosition,
  buildUnifiedExitPlan,
  resolveNextResearchTab,
  markVisitedResearchTab,
  INITIAL_VISITED_RESEARCH_TABS,
  RESEARCH_TABS,
} from '../domain/quant/portfolioMacroViewModel';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../data/historicalSeed';
import { PortfolioTransaction } from '../types';

describe('Phase 5 Portfolio & Macro ViewModel', () => {
  it('resolves USD/VND rate strictly from SSOT store without legacy 25600 constant', () => {
    expect(resolveSsotVndRate(25950)).toBe(25950);
    expect(resolveSsotVndRate(undefined)).toBe(VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate);
    expect(resolveSsotVndRate(0)).toBe(VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate);
    expect(resolveSsotVndRate(-100)).toBe(VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate);

    expect(convertUsdToVndSsot(100, 26000)).toBe(2_600_000);
    expect(convertUsdToVndSsot(Number.NaN, 26000)).toBe(0);
  });

  it('filters manual ledger transactions by storage custody filter', () => {
    const txs: PortfolioTransaction[] = [
      {
        id: '1',
        date: '2026-01-01',
        type: 'BUY',
        amountBtc: 0.01,
        priceUsd: 70000,
        feeUsd: 0.7,
        storageLocation: 'binance_spot',
      },
      {
        id: '2',
        date: '2026-02-01',
        type: 'BUY',
        amountBtc: 0.05,
        priceUsd: 72000,
        feeUsd: 3.6,
        storageLocation: 'cold_wallet',
      },
      {
        id: '3',
        date: '2026-03-01',
        type: 'BUY',
        amountBtc: 0.02,
        priceUsd: 74000,
        feeUsd: 1.48,
        storageLocation: 'binance_earn',
      },
    ];

    expect(filterPortfolioTransactions(txs, 'all')).toHaveLength(3);
    expect(filterPortfolioTransactions(txs, 'cold_wallet')).toHaveLength(1);
    expect(filterPortfolioTransactions(txs, 'cold_wallet')[0].id).toBe('2');
    expect(filterPortfolioTransactions(txs, 'binance_earn')[0].id).toBe('3');
  });

  it('consolidates Scale-Out + ExitLadder into a 100%-allocated 5-stage plan synced to SSOT FX', () => {
    const plan = buildUnifiedExitPlan({
      realTotalBtc: 1.0,
      realAvgBuyPriceUsd: 75000,
      livePriceUsd: 80000,
      realizedPriceUsd: 54000,
      ssotP2pRate: 25603,
      preset: 'my_portfolio',
      filter: 'all',
    });

    expect(plan.allRungs).toHaveLength(5);
    const totalAllocationPct = plan.allRungs.reduce((sum, r) => sum + r.allocationPct, 0);
    expect(totalAllocationPct).toBe(100);
    expect(plan.coldBagBtc).toBeCloseTo(0.15, 6);
    expect(plan.coldBagSats).toBe(15_000_000);
    expect(plan.p2pRate).toBe(25603);
    expect(plan.totalCashOutVnd).toBe(Math.round(plan.totalCashOutUsd * 25603));
    expect(plan.weightedAvgExitUsd).toBeGreaterThan(plan.allRungs[0].targetPriceUsd!);
    expect(plan.weightedAvgExitUsd).toBeLessThan(plan.allRungs[3].targetPriceUsd!);

    const profitOnly = buildUnifiedExitPlan({
      realTotalBtc: 1.0,
      realAvgBuyPriceUsd: 75000,
      livePriceUsd: 80000,
      realizedPriceUsd: 54000,
      ssotP2pRate: 25603,
      filter: 'profit_tranches',
    });
    expect(profitOnly.visibleRungs).toHaveLength(4);
    expect(profitOnly.visibleRungs.every((r) => r.kind === 'sell')).toBe(true);

    const coldOnly = buildUnifiedExitPlan({
      realTotalBtc: 1.0,
      realAvgBuyPriceUsd: 75000,
      livePriceUsd: 80000,
      realizedPriceUsd: 54000,
      ssotP2pRate: 25603,
      filter: 'cold_custody',
    });
    expect(coldOnly.visibleRungs).toHaveLength(1);
    expect(coldOnly.visibleRungs[0].kind).toBe('hold');
    expect(coldOnly.visibleRungs[0].allocationPct).toBe(15);
  });

  it('derives demo presets cleanly using live SSOT P2P rate', () => {
    const plan100m = buildUnifiedExitPlan({
      realTotalBtc: 0.01,
      realAvgBuyPriceUsd: 70000,
      livePriceUsd: 80000,
      realizedPriceUsd: 54000,
      ssotP2pRate: 25603,
      preset: 'demo_100m',
    });
    expect(plan100m.initialCapitalVnd).toBe(100_000_000);
  });

  it('manages lazy-mounting visitation state and ARIA keyboard navigation for 3 /macro tabs', () => {
    expect(RESEARCH_TABS.map((t) => t.id)).toEqual([
      'liquidity_etf',
      'backtest_ledger',
      'news_feed',
    ]);
    expect(INITIAL_VISITED_RESEARCH_TABS).toEqual({
      liquidity_etf: true,
      backtest_ledger: false,
      news_feed: false,
    });

    expect(resolveNextResearchTab('liquidity_etf', 'ArrowRight')).toBe('backtest_ledger');
    expect(resolveNextResearchTab('backtest_ledger', 'ArrowRight')).toBe('news_feed');
    expect(resolveNextResearchTab('news_feed', 'ArrowRight')).toBe('liquidity_etf');
    expect(resolveNextResearchTab('liquidity_etf', 'ArrowLeft')).toBe('news_feed');
    expect(resolveNextResearchTab('news_feed', 'Home')).toBe('liquidity_etf');
    expect(resolveNextResearchTab('liquidity_etf', 'End')).toBe('news_feed');
    expect(resolveNextResearchTab('liquidity_etf', 'Enter')).toBeNull();

    const step1 = markVisitedResearchTab(INITIAL_VISITED_RESEARCH_TABS, 'news_feed');
    expect(step1).toEqual({
      liquidity_etf: true,
      backtest_ledger: false,
      news_feed: true,
    });
    const unchanged = markVisitedResearchTab(step1, 'news_feed');
    expect(unchanged).toBe(step1);
  });

  it('reconciles Binance Live exchange balances with off-exchange cold-wallet spot entries without double-counting exchange records', () => {
    const txs: PortfolioTransaction[] = [
      {
        id: 'ex-1',
        date: '2026-10-01',
        type: 'BUY',
        amountBtc: 0.01,
        priceUsd: 70000,
        feeUsd: 0.7,
        storageLocation: 'binance_spot',
      },
      {
        id: 'cold-1',
        date: '2026-11-01',
        type: 'BUY',
        amountBtc: 0.05,
        priceUsd: 72000,
        feeUsd: 3.6,
        storageLocation: 'cold_wallet',
      },
    ];

    const combined = reconcileCombinedPortfolioPosition({
      binancePortfolio: {
        connected: true,
        source: 'api_live',
        wallets: { totalBtc: 0.0001976, totalDryPowderUsd: 0 },
        costBasis: { avgBuyPrice: 80792, totalInvestedUsd: 15.96 },
      },
      manualSummary: {
        totalBtc: 0.06,
        averageBuyPriceUsd: 71667,
        totalInvestedUsd: 4304.3,
      },
      transactions: txs,
      manualDryPowderUsd: 0,
    });

    expect(combined.hasBinanceData).toBe(true);
    expect(combined.coldWalletBtc).toBeCloseTo(0.05, 8);
    expect(combined.totalBtc).toBeCloseTo(0.0501976, 8);
    expect(combined.totalSats).toBe(5_019_760);

    const manualOnly = reconcileCombinedPortfolioPosition({
      binancePortfolio: null,
      manualSummary: {
        totalBtc: 0.06,
        averageBuyPriceUsd: 71667,
        totalInvestedUsd: 4304.3,
      },
      transactions: txs,
      manualDryPowderUsd: 250,
    });

    expect(manualOnly.hasBinanceData).toBe(false);
    expect(manualOnly.totalBtc).toBeCloseTo(0.06, 8);
    expect(manualOnly.dryPowderUsd).toBe(250);
  });
});

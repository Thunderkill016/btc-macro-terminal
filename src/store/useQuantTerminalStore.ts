import { create } from 'zustand';
import { etfGateObservation, selectEtfObservation } from '../domain/quant/dataContractGuards';
import {
  ActiveTab,
  BacktestParams,
  BacktestResult,
  BinancePortfolioSummary,
  CandlestickData,
  ConfluenceAccumulationResult,
  DerivativesData,
  ExecutionFrequency,
  LiquidationOrder,
  Locale,
  MacroData,
  MarketScenarioPreset,
  MempoolData,
  OnChainData,
  OrderbookLiquidityMetrics,
  PortfolioSummary,
  PortfolioTransaction,
  RadarSubTab,
  TechnicalData,
  TickerData,
  BinanceRawKline,
  CoinMetricsItem,
  FearAndGreedItem,
  MempoolFees,
  LiveFredMacroSnapshot,
  LiveDeribitOptionsSnapshot,
  ModernForecastSuiteResult,
} from '../types';
import {
  fetchEdgeForecastLedger,
  fetchEdgeMacroAndOptions,
  readCachedEdgeMacroSnapshot,
} from '../infrastructure/api/edgeQuantClient';
import { computeAhr999 } from '../domain/quant/cycleModelMath';
import { calculateAhr999Index } from '../domain/quant/sharedCoreMath';
import type { VerifiedForecastLedgerEntry } from '../domain/quant/modernForecastModels';
import {
  getDefaultOrderbookMetrics,
  fetchLiveBinanceOrderbook,
} from '../infrastructure/orderbook/binanceOrderbook';
import {
  getDefaultDerivativesMicrostructure,
  fetchDerivativesMicrostructure,
} from '../infrastructure/api/derivativesRest';
import {
  RealCyclePoint,
  RealFuturesData,
  RealMempoolMiningData,
  RealFxCryptoPrices,
  RealNewsItem,
  RealCoinMetricsData,
  fetchRealBinanceCandles,
  fetchRealFuturesData,
  fetchRealMempoolMiningData,
  fetchRealFxAndPrices,
  fetchRealLiveNews,
  fetchLiveCoinMetrics,
  INITIAL_REAL_NEWS,
} from '../infrastructure/api/realDataService';
import {
  SEED_MACRO_DATA,
  VIETNAM_FINANCIAL_BENCHMARKS,
} from '../data/historicalSeed';
import { HISTORICAL_DAILY_CANDLES, HISTORICAL_WEEKLY_CANDLES } from '../data/historicalMultiCycleCandles';
import { computePortfolioSummaryWAC } from '../domain/models/portfolio';
import {
  calculateOnChainMetrics,
  calculateTechnicalMetrics,
} from '../domain/quant/engines/valuationAndVol';
import {
  computeConfluenceScore,
  getScenarioPresetState,
} from '../domain/quant/engines/confluenceScoring';
import {
  candlesToRawKlines,
  deriveLatestRealizedPrice,
  calculateMasterCycleConfluence,
  calculateNetDailySpotOrderFlow,
  calculateDcaFairValueLine,
  generateScaleOutPlan,
  scanRecentIndicatorSignals,
  MasterCycleScoreResult,
  NetSpotOrderFlowItem,
  ScaleOutTranche,
  IndicatorCrossSignal,
} from '../domain/quant/engines/masterCycleEngine';
import {
  runBacktest,
  calculateHistoricalSpotWinrate180D,
  SpotWinrateResult,
} from '../domain/quant/backtester';
import {
  fetchAllQuantitativeData,
  readCachedDailyKlines,
  readCachedFearAndGreed,
  readCachedWeeklyKlines,
} from '../services/api';
import {
  fetchInstitutionalDerivatives,
  fetchInstitutionalOnchainFlows,
  fetchLiveCointimeUtxo,
  fetchLiveEtfFlows,
  readCachedCointimeUtxo,
} from '../infrastructure/api/institutionalQuantClient';
import {
  saveEncryptedBinanceVault,
  getEncryptedBinanceVaultMeta,
  unlockBinanceVault,
  deleteBinanceVault,
} from '../infrastructure/security/webCryptoVault';
import { syncBinancePortfolioClientSide } from '../lib/binanceClientSync';
import { readSsrBootstrapSnapshot, useTickerStore } from './useTickerStore';
import type { CurrencyCode, ExperienceMode, ResolvedTheme, ThemePreference } from '../types';
import { getPathForTab, getTabForPath, normalizePathname, updateDocumentRouteMetadata } from '../lib/routePaths';
import { runQuantWorkerTask } from '../lib/quantWorkerClient';
import { yieldToMain } from '../lib/modernScheduler';
import {
  readCachedModernForecastSuite,
  readCachedOverviewSwrSnapshot,
  readCachedWalkForwardAudit,
  writeCachedModernForecastSuite,
  writeCachedOverviewSwrSnapshot,
  writeCachedWalkForwardAudit,
} from '../lib/swrCacheHelpers';

import {
  CURRENCY_STORAGE_KEY,
  EXPERIENCE_MODE_STORAGE_KEY,
  SIDEBAR_STORAGE_KEY,
  STORAGE_LOCALE_KEY,
  THEME_STORAGE_KEY,
  computePortfolioSummary,
  loadInitialBinanceKeys,
  loadInitialLocale,
  loadInitialPortfolio,
  loadInitialWatchOnlyWallets,
  readStoredCurrency,
  readStoredExperienceMode,
  readStoredSidebarCollapsed,
  readStoredThemePreference,
  readSystemResolvedTheme,
  resolveThemePreference,
  syncThemeToDom,
} from './slices/storePersistence';
import type { QuantTerminalState } from './slices/storeTypes';
import { createPortfolioAndBinanceActions } from './slices/portfolioBinanceSlice';
import { createRealtimeQuantActions } from './slices/realtimeQuantSlice';

export {
  computePortfolioSummary,
  readStoredThemePreference,
  readSystemResolvedTheme,
  resolveThemePreference,
  syncThemeToDom,
};
export type { QuantTerminalState };

/**
 * Low-Frequency Quant & State Store.
 * Recomputed only on candle close, manual refresh, scenario switch, or budget change.
 * Decoupled from 1Hz WebSocket price stream for maximum rendering efficiency.
 */
export const useQuantTerminalStore = create<QuantTerminalState>((set, get) => {
  const initialCandles = HISTORICAL_DAILY_CANDLES;
  const initialCurrentPrice = initialCandles[initialCandles.length - 1].close; // $75,925
  const initialTransactions = loadInitialPortfolio();
  const initialLocale = loadInitialLocale();

  const initialDerivatives: DerivativesData = {
    markPrice: initialCurrentPrice,
    fundingRate: 0.000085,
    fundingRateAnnualized: 9.31,
    takerBuyRatio7D: 49.83,
    microstructure: getDefaultDerivativesMicrostructure(49.83, 0.000085),
    nextFundingCountdown: '03:42:15',
    openInterestBtc: 384000,
    openInterestUsd: 384000 * initialCurrentPrice,
    longLiquidations1hUsd: 14200000,
    shortLiquidations1hUsd: 4800000,
    recentLiquidations: [
      {
        id: 'liq-seed-1',
        side: 'SELL',
        price: initialCurrentPrice * 0.992,
        quantityBtc: 8.4,
        volumeUsd: 8.4 * initialCurrentPrice,
        timestamp: Date.now() - 1000 * 45,
      },
      {
        id: 'liq-seed-2',
        side: 'SELL',
        price: initialCurrentPrice * 0.988,
        quantityBtc: 14.2,
        volumeUsd: 14.2 * initialCurrentPrice,
        timestamp: Date.now() - 1000 * 120,
      },
      {
        id: 'liq-seed-3',
        side: 'BUY',
        price: initialCurrentPrice * 1.008,
        quantityBtc: 4.8,
        volumeUsd: 4.8 * initialCurrentPrice,
        timestamp: Date.now() - 1000 * 240,
      },
    ],
  };

  const initialMempool: MempoolData = {
    fastestFee: 4.2,
    halfHourFee: 2.8,
    economyFee: 1.5,
    minimumFee: 1.0,
    mempoolSizeMb: 114.5,
    unconfirmedTxs: 44320,
    isColdWalletSniperActive: true,
    lastBlockHeight: 896420,
    timeSinceLastBlockSec: 320,
  };

  const ssrSnap = readSsrBootstrapSnapshot();
  const cachedOverviewSwr = readCachedOverviewSwrSnapshot();
  const cachedModernSuite = readCachedModernForecastSuite() ?? cachedOverviewSwr?.modernForecastSuite ?? null;
  const cachedWalkForwardAudit = readCachedWalkForwardAudit();
  const cachedEdgeMacro = readCachedEdgeMacroSnapshot();
  // Legacy numeric caches and seeds carry no observation date or provider.
  const bootstrapEtf = selectEtfObservation(undefined, ssrSnap?.etfObservation);
  const cachedCointime = readCachedCointimeUtxo();
  const cachedFng = readCachedFearAndGreed(30);
  const cachedDailyKlines = readCachedDailyKlines(1000);
  const cachedWeeklyKlines = readCachedWeeklyKlines(300);
  const tickerBootState = useTickerStore.getState();
  const persistedSpot = tickerBootState.ticker.price;
  const bootPrice = persistedSpot > 1000 ? persistedSpot : initialCurrentPrice;

  const initialMacro: MacroData = {
    ...SEED_MACRO_DATA,
    ...(cachedOverviewSwr?.fredMacro?.us10yYieldPct != null
      ? { us10y: cachedOverviewSwr.fredMacro.us10yYieldPct }
      : ssrSnap?.us10y != null
      ? { us10y: ssrSnap.us10y }
      : cachedEdgeMacro?.fred?.us10yYieldPct != null
      ? { us10y: cachedEdgeMacro.fred.us10yYieldPct }
      : {}),
    ...(cachedOverviewSwr?.fredMacro?.usM2YoYPct != null
      ? { globalM2YoY: cachedOverviewSwr.fredMacro.usM2YoYPct }
      : ssrSnap?.usM2YoY != null
      ? { globalM2YoY: ssrSnap.usM2YoY }
      : cachedEdgeMacro?.fred?.usM2YoYPct != null
      ? { globalM2YoY: cachedEdgeMacro.fred.usM2YoYPct }
      : {}),
    etfObservation: bootstrapEtf && { ...bootstrapEtf, fromSnapshot: true },
    etfNetInflow7dUsd: etfGateObservation(bootstrapEtf).flow7d,
    ...(ssrSnap?.fngValue != null && Number.isFinite(ssrSnap.fngValue)
      ? {
          fearGreedIndex: ssrSnap.fngValue,
          fearGreedLabel: (ssrSnap.fngLabel || SEED_MACRO_DATA.fearGreedLabel) as MacroData['fearGreedLabel'],
        }
      : cachedFng && cachedFng.length > 0 && Number.isFinite(cachedFng[0]?.value)
      ? {
          fearGreedIndex: cachedFng[0].value,
          fearGreedLabel: cachedFng[0].value_classification as MacroData['fearGreedLabel'],
        }
      : {}),
  };

  const bootRealizedPrice =
    ssrSnap?.realizedPrice && ssrSnap.realizedPrice > 10000
      ? ssrSnap.realizedPrice
      : cachedCointime?.realizedPriceUtxoUsd && cachedCointime.realizedPriceUtxoUsd > 10000
      ? cachedCointime.realizedPriceUtxoUsd
      : 53950;
  const bootTmmPrice =
    ssrSnap?.trueMarketMean && ssrSnap.trueMarketMean > 10000
      ? ssrSnap.trueMarketMean
      : cachedCointime?.trueMarketMeanUtxoUsd && cachedCointime.trueMarketMeanUtxoUsd > 10000
      ? cachedCointime.trueMarketMeanUtxoUsd
      : undefined;
  const bootSthPrice =
    ssrSnap?.sthCostBasis && ssrSnap.sthCostBasis > 10000
      ? ssrSnap.sthCostBasis
      : cachedCointime?.sthRealizedPriceUtxoUsd && cachedCointime.sthRealizedPriceUtxoUsd > 10000
      ? cachedCointime.sthRealizedPriceUtxoUsd
      : undefined;
  const bootDailyKlines =
    cachedDailyKlines && cachedDailyKlines.length > 0
      ? cachedDailyKlines
      : candlesToRawKlines(initialCandles, 1000);
  const bootWeeklyKlines =
    cachedWeeklyKlines && cachedWeeklyKlines.length > 0
      ? cachedWeeklyKlines
      : candlesToRawKlines(HISTORICAL_WEEKLY_CANDLES, 300);
  const bootFngList: FearAndGreedItem[] =
    ssrSnap?.fngValue != null && Number.isFinite(ssrSnap.fngValue)
      ? [
          {
            value: ssrSnap.fngValue,
            value_classification: ssrSnap.fngLabel || 'Fear',
            timestamp: Date.now(),
            timeStr: new Date().toISOString().slice(0, 10),
          },
        ]
      : cachedFng && cachedFng.length > 0
      ? cachedFng
      : [
          {
            value: initialMacro.fearGreedIndex,
            value_classification: initialMacro.fearGreedLabel,
            timestamp: Date.now(),
            timeStr: new Date().toISOString().slice(0, 10),
          },
        ];

  const initialQuantMaster = calculateMasterCycleConfluence(
    bootPrice,
    bootDailyKlines,
    bootWeeklyKlines,
    [],
    bootFngList,
    Date.now(),
    {
      realizedPrice: bootRealizedPrice,
      ...(bootTmmPrice
        ? {
            trueMarketMean: bootTmmPrice,
            avivRatio: Number((bootPrice / bootTmmPrice).toFixed(2)),
          }
        : {}),
      fearGreedIndex: bootFngList[0]?.value,
      macrom2YoY: initialMacro.globalM2YoY,
    }
  );

  // Initial Calibrated Quant calculation
  const onChainMetrics = calculateOnChainMetrics(initialCurrentPrice);
  const technicalMetrics = calculateTechnicalMetrics(initialCandles, initialCurrentPrice);
  const initialConfluence = computeConfluenceScore(
    onChainMetrics,
    initialMacro,
    technicalMetrics,
    initialDerivatives,
    [],
    1.45,
    0,
    initialCandles,
    []
  );

  const initialPortfolioSummary = computePortfolioSummary(
    initialTransactions,
    initialCurrentPrice
  );

  const initialBacktestParams: BacktestParams = {
    startDate: '2023-01-01',
    endDate: new Date().toISOString().slice(0, 10),
    monthlyBudgetUsd: 500,
    strategy: 'DYNAMIC_CONFLUENCE_DCA',
    exchangeFeeRate: 0.001,
    p2pSpreadRate: 0.005,
    sjcGoldAnnualReturn: VIETNAM_FINANCIAL_BENCHMARKS.sjcGoldAnnualCagr,
    sjcPhysicalSpread: VIETNAM_FINANCIAL_BENCHMARKS.sjcPhysicalSpreadRate,
    vndBankAnnualRate: VIETNAM_FINANCIAL_BENCHMARKS.vndBankSavingsAnnualRateDefault,
    vndInflationRate: VIETNAM_FINANCIAL_BENCHMARKS.vndInflationRateAnnual,
  };

  const initialBacktestResult = runBacktest(initialBacktestParams, initialCandles);

  const initialThemePreference = readStoredThemePreference();
  const initialResolvedTheme = resolveThemePreference(initialThemePreference);
  syncThemeToDom(initialThemePreference, initialResolvedTheme);

  const initialTab: ActiveTab =
    typeof window !== 'undefined' ? getTabForPath(window.location.pathname) : 'valuation';

  return {
    activeTab: initialTab,
    themePreference: initialThemePreference,
    resolvedTheme: initialResolvedTheme,
    currency: readStoredCurrency(),
    experienceMode: readStoredExperienceMode(),
    sidebarCollapsed: readStoredSidebarCollapsed(),
    budgetModalOpen: false,
    realCyclePoints: [],
    realFutures: null,
    realMining: null,
    realPrices: null,
    realNews: INITIAL_REAL_NEWS,
    fredMacro: cachedOverviewSwr?.fredMacro ?? cachedEdgeMacro?.fred ?? null,
    stablecoinLiquidity:
      cachedOverviewSwr?.stablecoinLiquidity ?? cachedEdgeMacro?.stablecoinLiquidity ?? null,
    deribitOptions: cachedOverviewSwr?.deribitOptions ?? cachedEdgeMacro?.deribitOptions ?? null,
    institutionalDerivatives: cachedOverviewSwr?.institutionalDerivatives ?? null,
    setInstitutionalDerivatives: (data) => set({ institutionalDerivatives: data }),
    onchainFlows: cachedOverviewSwr?.onchainFlows ?? null,
    setOnchainFlows: (data) => set({ onchainFlows: data }),
    modernForecastSuite: cachedModernSuite,
    edgeForecastLedger: null,
    edgeWalkForwardAudit: cachedWalkForwardAudit,
    edgeLedgerVerified: false,
    isOverviewSwrHydrated: Boolean(
      cachedOverviewSwr && (cachedOverviewSwr.activeFactorCount ?? 0) >= 6
    ),
    overviewSwrSavedAt: cachedOverviewSwr?.savedAt ?? null,
    isLiveDataSettled: false,
    setEdgeForecastLedgerAndAudit: (entries, verified, wfAudit) => {
      if (wfAudit?.status === 'verified_causal_walk_forward') {
        writeCachedWalkForwardAudit(wfAudit);
      }
      set((prev) => ({
        edgeForecastLedger: entries && entries.length > 0 ? entries : prev.edgeForecastLedger,
        edgeLedgerVerified: verified || prev.edgeLedgerVerified,
        edgeWalkForwardAudit:
          wfAudit?.status === 'verified_causal_walk_forward' ? wfAudit : prev.edgeWalkForwardAudit,
      }));
    },
    setEdgeWalkForwardAudit: (wf) => {
      if (wf?.status === 'verified_causal_walk_forward') {
        writeCachedWalkForwardAudit(wf);
      }
      set({ edgeWalkForwardAudit: wf });
    },
    isLoadingRealData: false,
    locale: initialLocale,
    activeScenario: 'LIVE',
    candles: initialCandles,
    derivatives: initialDerivatives,
    mempool: initialMempool,
    macro: initialMacro,
    confluenceResult: initialConfluence,
    transactions: initialTransactions,
    portfolioSummary: initialPortfolioSummary,
    watchOnlyWallets: loadInitialWatchOnlyWallets(),
    isWatchWalletsRefreshing: false,
    binancePortfolio: null,
    binanceApiConfig: loadInitialBinanceKeys(),
    vaultMeta: getEncryptedBinanceVaultMeta(),
    isVaultLocked: getEncryptedBinanceVaultMeta().hasVault,
    binanceModalOpen: false,
    isBinanceSyncing: false,
    manualDryPowderUsd: 0,
    addTransactionModalOpen: false,
    editingTransaction: null,
    activeAlertPreset: null,
    liveCoinMetrics: {
      realizedPrice: bootRealizedPrice,
      mvrv: parseFloat((bootPrice / Math.max(1, bootRealizedPrice)).toFixed(3)),
      priceUsd: bootPrice,
      ...(bootTmmPrice ? { trueMarketMeanPrice: bootTmmPrice } : {}),
      ...(bootSthPrice ? { sthRealizedPrice: bootSthPrice } : {}),
      time: new Date().toISOString(),
    } as any,
    dcaBudget: 500,
    dcaCurrency: 'USD',
    dcaFrequency: 'weekly',
    dryPowderRatio: 0.3,
    backtestParams: initialBacktestParams,
    backtestResult: initialBacktestResult,
    telegramModalOpen: false,
    selfCustodyModalOpen: false,
    shareCardModalOpen: false,
    institutionalModalOpen: false,
    forecastLedgerModalOpen: false,
    commandPaletteOpen: false,
    commandPaletteMode: 'commands',
    aiPendingPrompt: null,
    aiContextMetric: null,
    activeChartContext: null,
    chartControlsRequest: null,
    activeRadarSubTab: 'peak',
    orderbookDepth: getDefaultOrderbookMetrics(initialCurrentPrice),
    selectedPlaybookTab: 'lookintobitcoin',
    selectedPillarKey: 'onChain',

    // Quantitative SSOT Engine pre-seeded with persisted live anchors (zero flicker)
    userBaseBudget: 500,
    quantMaster: initialQuantMaster,
    quantKlines: cachedDailyKlines ?? [],
    quantWeeklyKlines: cachedWeeklyKlines ?? [],
    quantCoinMetrics: [],
    quantFearGreed: cachedFng ?? [],
    quantMempoolFees: {
      fastestFee: 8,
      halfHourFee: 6,
      economyFee: 4,
      minimumFee: 2,
    },
    quantSpotOrderFlow: [],
    quantDcaFairValueSeries: [],
    quantScaleOutPlan: [],
    quantRecentSignals: [],
    quant180DWinrate: null,
    isQuantPipelineInitialized: false,

    setCommandPaletteOpen: (open, mode) =>
      set({
        commandPaletteOpen: open,
        commandPaletteMode: open ? mode ?? 'commands' : 'commands',
      }),
    openAiWithPrompt: (prompt) =>
      set((prev) => {
        const shouldCollapseSidebar =
          typeof window !== 'undefined' && window.innerWidth < 1280 ? true : prev.sidebarCollapsed;
        return {
          activeChartContext: null,
          aiPendingPrompt: prompt,
          commandPaletteMode: 'ai',
          commandPaletteOpen: true,
          sidebarCollapsed: shouldCollapseSidebar,
        };
      }),
    openAiWithContext: (metricNameOrOpts, promptArg, suggestionsArg, explicitChartContext) =>
      set((prev) => {
        const shouldCollapseSidebar =
          typeof window !== 'undefined' && window.innerWidth < 1280 ? true : prev.sidebarCollapsed;
        const isObjCall = typeof metricNameOrOpts === 'object' && metricNameOrOpts !== null;
        const activeChartCtx = isObjCall
          ? metricNameOrOpts.activeChartContext
          : explicitChartContext ?? null;
        const metricName = isObjCall
          ? `${activeChartCtx!.chartTitle} · ${activeChartCtx!.metricName}`
          : metricNameOrOpts;
        const prompt = isObjCall ? metricNameOrOpts.prompt : promptArg || '';
        const rawSuggestions = isObjCall ? metricNameOrOpts.suggestions : suggestionsArg;
        const resolvedSuggestions =
          rawSuggestions && rawSuggestions.length > 0
            ? rawSuggestions.slice(0, 3)
            : [
                `${metricName} hiện tại có ý nghĩa gì đối với chu kỳ BTC?`,
                `So sánh ${metricName} với đáy chu kỳ 2018 & 2022?`,
                `Khi ${metricName} thay đổi, chiến lược Hard Gate hành xử ra sao?`,
              ];
        return {
          aiContextMetric: { metricName, suggestions: resolvedSuggestions },
          activeChartContext: activeChartCtx,
          aiPendingPrompt: prompt,
          commandPaletteMode: 'ai',
          commandPaletteOpen: true,
          sidebarCollapsed: shouldCollapseSidebar,
        };
      }),
    clearAiContextMetric: () => set({ aiContextMetric: null, activeChartContext: null }),
    clearAiPendingPrompt: () => set({ aiPendingPrompt: null }),
    requestChartView: (req) =>
      set({
        chartControlsRequest: {
          ...req,
          requestedAt: Date.now(),
        },
      }),
    setActiveRadarSubTab: (tab) => set({ activeRadarSubTab: tab }),

    fetchOrderbookLiquidity: async () => {
      try {
        const spot = useTickerStore.getState().ticker.price || initialCurrentPrice;
        const atr14D =
          get().confluenceResult?.kellyTactical?.atr14 || Math.round(spot * 0.028);
        const depth = await fetchLiveBinanceOrderbook(spot, atr14D, get().candles);
        set({ orderbookDepth: depth });
      } catch {}
    },

    setLocale: (newLocale) => {
      try {
        localStorage.setItem(STORAGE_LOCALE_KEY, newLocale);
      } catch {}
      set({ locale: newLocale });
    },

    setThemePreference: (pref: ThemePreference) => {
      const resolved = resolveThemePreference(pref);
      if (typeof window !== 'undefined') {
        try {
          if (pref === 'system') {
            window.localStorage.removeItem(THEME_STORAGE_KEY);
          } else {
            window.localStorage.setItem(THEME_STORAGE_KEY, pref);
          }
        } catch {}
      }
      syncThemeToDom(pref, resolved);
      set({ themePreference: pref, resolvedTheme: resolved });
    },

    toggleTheme: () => {
      const currentResolved = get().resolvedTheme;
      const targetResolved: ResolvedTheme = currentResolved === 'dark' ? 'light' : 'dark';
      const systemTheme = readSystemResolvedTheme();
      const nextPref: ThemePreference = targetResolved === systemTheme ? 'system' : targetResolved;

      if (typeof window !== 'undefined') {
        try {
          if (nextPref === 'system') {
            window.localStorage.removeItem(THEME_STORAGE_KEY);
          } else {
            window.localStorage.setItem(THEME_STORAGE_KEY, nextPref);
          }
        } catch {}
      }

      syncThemeToDom(nextPref, targetResolved);
      set({ themePreference: nextPref, resolvedTheme: targetResolved });
    },

    setExperienceMode: (mode: ExperienceMode) => {
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(EXPERIENCE_MODE_STORAGE_KEY, mode);
        }
      } catch {}
      set({ experienceMode: mode });
    },

    toggleExperienceMode: () => {
      const next: ExperienceMode = get().experienceMode === 'simple' ? 'pro' : 'simple';
      get().setExperienceMode(next);
    },

    setCurrency: (currency: CurrencyCode) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(CURRENCY_STORAGE_KEY, currency);
        } catch {}
      }
      set({ currency });
    },

    setSidebarCollapsed: (collapsed: boolean) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
        } catch {}
      }
      set({ sidebarCollapsed: collapsed });
    },

    setBudgetModalOpen: (open: boolean) => set({ budgetModalOpen: open }),

    setActiveTab: (tab, skipHistory = false) => {
      const state = get();
      if (!skipHistory && typeof window !== 'undefined') {
        const targetPath = getPathForTab(tab);
        if (normalizePathname(window.location.pathname) !== targetPath) {
          window.history.pushState({ tab }, '', targetPath);
        }
        updateDocumentRouteMetadata(tab, state.locale);
      }
      set({ activeTab: tab });
    },

    fetchRealData: async () => {
      set({ isLoadingRealData: true });
      try {
        get().fetchOrderbookLiquidity();
        const mergeFreshCandles = (current: CandlestickData[], incoming: CandlestickData[]) => {
          const batch = incoming[incoming.length - 1];
          const previous = current[current.length - 1];
          // A failed request also resolves with the static seed. Never roll a newer batch back.
          if (
            !batch?.receivedAt ||
            batch.receivedAt < (previous?.receivedAt ?? 0) ||
            (previous && batch.time < previous.time)
          ) {
            return null;
          }
          const byDate = new Map(current.map((c) => [c.time, c]));
          for (const c of incoming) byDate.set(c.time, c);
          return [...byDate.values()].sort((a, b) => a.time.localeCompare(b.time));
        };
        const fastCandlesPromise = fetchRealBinanceCandles().then((res) => {
          const merged = mergeFreshCandles(get().candles, res.dailyCandles);
          if (merged) set({ candles: merged });
          return res;
        });
        const [
          candlesData,
          futuresData,
          mempoolMining,
          fxPrices,
          liveNews,
          coinMetricsResult,
          microResult,
          edgeMacroResult,
          liveEtfResult,
          cointimeUtxoResult,
          instDerivResult,
          instFlowsResult,
        ] = await Promise.allSettled([
          fastCandlesPromise,
          fetchRealFuturesData(),
          fetchRealMempoolMiningData(),
          fetchRealFxAndPrices(),
          fetchRealLiveNews(),
          fetchLiveCoinMetrics(),
          fetchDerivativesMicrostructure(
            get().derivatives.takerBuyRatio7D || 49.83,
            get().derivatives.fundingRate || 0.000085
          ),
          fetchEdgeMacroAndOptions(
            useTickerStore.getState().isLiveConnected &&
              useTickerStore.getState().ticker.price > 1000 &&
              Math.round(useTickerStore.getState().ticker.price) !== 75925
              ? useTickerStore.getState().ticker.price
              : undefined
          ),
          fetchLiveEtfFlows(),
          fetchLiveCointimeUtxo(),
          fetchInstitutionalDerivatives('live'),
          fetchInstitutionalOnchainFlows(false),
        ]);

        const state = get();
        let updatedCandles = state.candles;
        let updatedCyclePoints = state.realCyclePoints;
        let latestMetrics = null;
        const cachedCointime = readCachedCointimeUtxo();
        const cointimeUtxo =
          cointimeUtxoResult.status === 'fulfilled' &&
          cointimeUtxoResult.value &&
          cointimeUtxoResult.value.trueMarketMeanUtxoUsd != null
            ? cointimeUtxoResult.value
            : null;
        const verifiedTmm =
          cointimeUtxo?.trueMarketMeanUtxoUsd && cointimeUtxo.trueMarketMeanUtxoUsd > 10000
            ? cointimeUtxo.trueMarketMeanUtxoUsd
            : cachedCointime?.trueMarketMeanUtxoUsd ?? (state.liveCoinMetrics as any)?.trueMarketMeanPrice;
        const verifiedSth =
          cointimeUtxo?.sthRealizedPriceUtxoUsd && cointimeUtxo.sthRealizedPriceUtxoUsd > 10000
            ? cointimeUtxo.sthRealizedPriceUtxoUsd
            : cachedCointime?.sthRealizedPriceUtxoUsd ?? (state.liveCoinMetrics as any)?.sthRealizedPrice;
        const verifiedRp =
          cointimeUtxo?.realizedPriceUtxoUsd && cointimeUtxo.realizedPriceUtxoUsd > 10000
            ? cointimeUtxo.realizedPriceUtxoUsd
            : cachedCointime?.realizedPriceUtxoUsd;

        let liveCoinMetricsData = state.liveCoinMetrics;
        if (coinMetricsResult.status === 'fulfilled' && coinMetricsResult.value) {
          liveCoinMetricsData = {
            ...coinMetricsResult.value,
            ...(verifiedRp ? { realizedPrice: verifiedRp } : {}),
            ...(verifiedTmm ? { trueMarketMeanPrice: verifiedTmm } : {}),
            ...(verifiedSth ? { sthRealizedPrice: verifiedSth } : {}),
            sthRealizedPriceDate: cointimeUtxo && cointimeUtxo.source !== 'd1_cached_cointime' &&
              cointimeUtxo.source !== 'unavailable' && cointimeUtxo.sthRealizedPriceUtxoUsd === verifiedSth
              ? cointimeUtxo.sthRealizedPriceDate : null,
          } as any;
        } else if (verifiedTmm || verifiedSth || verifiedRp) {
          liveCoinMetricsData = {
            ...(state.liveCoinMetrics || {
              realizedPrice: verifiedRp || 53448,
              mvrv: 1.19,
              priceUsd: useTickerStore.getState().ticker.price || 0,
              time: new Date().toISOString(),
            }),
            ...(verifiedRp ? { realizedPrice: verifiedRp } : {}),
            ...(verifiedTmm ? { trueMarketMeanPrice: verifiedTmm } : {}),
            ...(verifiedSth ? { sthRealizedPrice: verifiedSth } : {}),
            sthRealizedPriceDate: cointimeUtxo && cointimeUtxo.source !== 'd1_cached_cointime' &&
              cointimeUtxo.source !== 'unavailable' && cointimeUtxo.sthRealizedPriceUtxoUsd === verifiedSth
              ? cointimeUtxo.sthRealizedPriceDate : null,
          } as any;
        }

        if (candlesData.status === 'fulfilled') {
          const merged = mergeFreshCandles(state.candles, candlesData.value.dailyCandles);
          if (merged) updatedCandles = merged;
          updatedCyclePoints = candlesData.value.cyclePoints;
          latestMetrics = candlesData.value.latestMetrics;
        }

        const futures =
          futuresData.status === 'fulfilled' ? futuresData.value : state.realFutures;
        const mining =
          mempoolMining.status === 'fulfilled' ? mempoolMining.value : state.realMining;
        const prices =
          fxPrices.status === 'fulfilled' ? fxPrices.value : state.realPrices;
        const news =
          liveNews.status === 'fulfilled' ? liveNews.value : state.realNews;
        const edgeMacro =
          edgeMacroResult.status === 'fulfilled' && edgeMacroResult.value
            ? edgeMacroResult.value
            : null;
        const nextFredMacro = edgeMacro?.fred ?? state.fredMacro;
        const nextStablecoinLiquidity =
          edgeMacro?.stablecoinLiquidity ?? state.stablecoinLiquidity;
        const nextDeribitOptions = edgeMacro?.deribitOptions ?? state.deribitOptions;

        const currentPrice =
          prices?.btcUsd ||
          (updatedCandles.length > 0 ? updatedCandles[updatedCandles.length - 1].close : 75925);
        const edgeFx = edgeMacro?.vietnamFx;
        // Failed ancillary requests return static benchmarks. Keep the last quote and its source.
        if (edgeFx && edgeFx.source && edgeFx.source !== 'fallback_model' &&
            Number.isFinite(edgeFx.p2pUsdtVnd) && edgeFx.p2pUsdtVnd > 20000 &&
            Number.isFinite(edgeFx.officialUsdVnd) && edgeFx.officialUsdVnd > 20000) {
          useTickerStore.getState().updateTicker({
            p2pUsdtVndRate: edgeFx.p2pUsdtVnd,
            p2pSource: edgeFx.source,
            officialUsdVndRate: edgeFx.officialUsdVnd,
            p2pPremiumPercent: Number(((edgeFx.p2pUsdtVnd / edgeFx.officialUsdVnd - 1) * 100).toFixed(2)),
          });
        }

        const updatedDerivatives: DerivativesData = {
          ...state.derivatives,
          markPrice: futures?.markPrice || currentPrice,
          fundingRate:
            futures?.fundingRate !== undefined && !isNaN(futures.fundingRate)
              ? futures.fundingRate
              : 0.000085,
          fundingRateAnnualized:
            futures?.fundingRateAnnualized !== undefined &&
            !isNaN(futures.fundingRateAnnualized)
              ? futures.fundingRateAnnualized
              : 9.31,
          openInterestBtc: futures?.openInterestBtc || 88500,
          openInterestUsd: futures?.openInterestUsd || 88500 * currentPrice,
          binanceOiUsd:
            futures?.binanceOiUsd || futures?.openInterestUsd || 88500 * currentPrice,
          bybitOiUsd: futures?.bybitOiUsd,
          okxOiUsd: futures?.okxOiUsd,
          aggregatedOiUsd:
            futures?.aggregatedOiUsd ||
            (futures?.openInterestUsd ? futures.openInterestUsd * 2.15 : undefined),
          bybitFundingRate: futures?.bybitFundingRate,
          avgFundingRatePercent: futures?.avgFundingRatePercent,
          takerBuyRatio7D: latestMetrics?.takerBuyRatio7D || 49.83,
          cvdZScore: latestMetrics?.cvdZScore || 0.15,
          isWhaleAbsorption: latestMetrics?.isWhaleAbsorption || false,
          dvolIndex:
            nextDeribitOptions?.dvolIndex ||
            (microResult.status === 'fulfilled' && microResult.value.dvolIndex
              ? microResult.value.dvolIndex
              : 39.4),
          microstructure:
            microResult.status === 'fulfilled'
              ? {
                  ...microResult.value,
                  perpBasisBps: Number(
                    (
                      (((futures?.markPrice || currentPrice) - currentPrice) /
                        Math.max(1000, currentPrice)) *
                      10000
                    ).toFixed(1)
                  ),
                  liqLong50xPrice: Math.round(currentPrice * (1 - 1 / 50 + 0.004)),
                  liqLong25xPrice: Math.round(currentPrice * (1 - 1 / 25 + 0.004)),
                  liqShort25xPrice: Math.round(currentPrice * (1 + 1 / 25 - 0.004)),
                }
              : getDefaultDerivativesMicrostructure(
                  latestMetrics?.takerBuyRatio7D || 49.83,
                  futures?.fundingRate ?? 0.000085
                ),
        };

        const updatedMempool: MempoolData = {
          ...state.mempool,
          fastestFee: mining?.fastestFee || 3.5,
          halfHourFee: mining?.halfHourFee || 2.8,
          economyFee: mining?.economyFee || 1.9,
          difficultyChange: mining?.difficultyChange ?? -4.47,
          estimatedRetargetDate:
            mining?.estimatedRetargetDate || Date.now() + 86400000 * 5,
          hashrateEh: mining?.hashrateEh || 1008,
          isColdWalletSniperActive: (mining?.halfHourFee || 2.8) <= 10,
        };

        const sma200d = latestMetrics?.sma200d || 73209;
        const fairValue = latestMetrics?.powerLawFairValue || 88478;
        const geom200d = latestMetrics?.geom200d || 72733;
        const realFloor200w = latestMetrics?.sma200w || 68033;

        const realMayer = parseFloat((currentPrice / sma200d).toFixed(3));
        // SSOT: Use canonical Mod-AHR999 (Santostasi Power Law) matching sharedCoreMath, metricsSelector & Worker
        const realAhr999 = calculateAhr999Index(currentPrice, geom200d, fairValue);
        const realRsi = latestMetrics?.rsi14 || 36.8;

        const realRealizedPrice =
          liveCoinMetricsData?.realizedPrice ||
          Math.round(realFloor200w * 0.82) ||
          55568;
        const realMvrvRatio = parseFloat((currentPrice / realRealizedPrice).toFixed(3));
        // Standard MVRV Z-Score is 0.0 at MVRV = 1.0 (never offset by +1.0)
        const realMvrvZScore = parseFloat(((realMvrvRatio - 1.0) * 2.33).toFixed(2));

        const onChain: OnChainData = {
          daysSinceGenesis: Math.floor(
            (Date.now() - new Date('2009-01-03T18:15:05Z').getTime()) / 86400000
          ),
          powerLawExpValuation: fairValue,
          ahr999: realAhr999,
          mayerMultiple: realMayer,
          mvrvZScore: realMvrvZScore,
          mvrvRatio: realMvrvRatio,
          realizedPrice: realRealizedPrice,
          ...(verifiedTmm ? { trueMarketMeanPrice: verifiedTmm } : {}),
          ...(verifiedSth
            ? { sthRealizedPrice: verifiedSth, shortTermHolderCostBasis: verifiedSth }
            : {}),
          puellMultiple: latestMetrics?.puellMultiple || 0.98,
          exchangeReserveNetflow7d: 0,
        };

        const sma50d =
          updatedCandles.length >= 50
            ? Math.round(
                updatedCandles.slice(-50).reduce((a, b) => a + b.close, 0) / 50
              )
            : Math.round(currentPrice * 0.98);

        const technical: TechnicalData = {
          rsi14: Math.round(realRsi),
          distanceTo200WMA: parseFloat(
            (((currentPrice - realFloor200w) / realFloor200w) * 100).toFixed(1)
          ),
          sma200d,
          sma50d,
          goldenCross: sma50d > sma200d,
        };

        const liveEtfFlows =
          liveEtfResult.status === 'fulfilled' &&
          liveEtfResult.value &&
          liveEtfResult.value.source !== 'unavailable'
            ? liveEtfResult.value
            : null;

        // Alternative.me returns descending order: [0] is TODAY, [length - 1] is 30 days ago
        const latestFg = state.quantFearGreed[0];
        const etfObservation = selectEtfObservation(state.macro.etfObservation, liveEtfFlows);
        const macro: MacroData = {
          ...state.macro,
          fearGreedIndex: latestFg?.value ?? state.macro.fearGreedIndex,
          fearGreedLabel:
            (latestFg?.value_classification as MacroData['fearGreedLabel']) ??
            state.macro.fearGreedLabel,
          us10y: nextFredMacro?.us10yYieldPct ?? state.macro.us10y,
          // Keep ICE DXY on its 100-base scale (do not overwrite with FRED DTWEXBGS ~122 Broad USD index)
          dxy: state.macro.dxy,
          dxyChange30d: nextFredMacro?.dxy30dChangePct ?? state.macro.dxyChange30d,
          globalM2YoY: nextFredMacro?.usM2YoYPct ?? state.macro.globalM2YoY,
          etfObservation,
          etfNetInflow7dUsd: etfGateObservation(etfObservation).flow7d,
          btcGoldRatio: prices?.btcGoldRatio || 18.3,
          btcGoldSma200D: prices?.btcGoldSma200D || 17.09,
          btcGoldMayer: prices?.btcGoldMayer || 1.07,
          hashSma30D: mining?.hashSma30D || 1035.3,
          hashSma60D: mining?.hashSma60D || 996.5,
          hashRibbonsStatus: mining?.hashRibbonsStatus || 'EXPANSION',
          hashRibbonsStatusVi:
            mining?.hashRibbonsStatusVi || 'Mạng Lưới Mở Rộng Ổn Định',
          hashRibbonsDiffPct: mining?.hashRibbonsDiffPct || 3.9,
        };

        const weeklyBaseDca = (state.dcaBudget * 0.7) / 4.33;
        const confluence = computeConfluenceScore(
          onChain,
          macro,
          technical,
          updatedDerivatives,
          [],
          useTickerStore.getState().ticker.change24h,
          0,
          updatedCandles,
          updatedCyclePoints,
          weeklyBaseDca
        );

        const nextInstDeriv =
          instDerivResult.status === 'fulfilled' && instDerivResult.value
            ? instDerivResult.value
            : state.institutionalDerivatives;
        const nextOnchainFlows =
          instFlowsResult.status === 'fulfilled' && instFlowsResult.value
            ? instFlowsResult.value
            : state.onchainFlows;

        await yieldToMain();
        const [updatedBacktest, modernForecastSuite] = await Promise.all([
          runQuantWorkerTask<BacktestResult>({
            type: 'RUN_BACKTEST',
            payload: {
              params: state.backtestParams,
              candles: updatedCandles,
            },
          }),
          runQuantWorkerTask<ModernForecastSuiteResult>({
            type: 'RUN_MODERN_FORECAST_SUITE',
            payload: {
              candles: updatedCandles,
              spotPrice: currentPrice,
              dvolPct: updatedDerivatives.dvolIndex || 40.5,
              floor200wUsd: realFloor200w,
              powerLawFairUsd: fairValue,
              currentMvrvRatio: realMvrvRatio,
              ivTermSlope7d30dPct:
                nextInstDeriv?.options_surface?.iv_term_slope_7d_30d_pct ??
                nextDeribitOptions?.ivTermSlope7d30dPct ??
                null,
              vixIndex: nextFredMacro?.vixIndex ?? null,
            },
          }),
        ]);
        const finalSummary = computePortfolioSummary(state.transactions, currentPrice);

        const masterDaily =
          state.quantKlines.length > 0
            ? state.quantKlines
            : candlesToRawKlines(updatedCandles, 1000);
        const masterWeekly =
          state.quantWeeklyKlines.length > 0
            ? state.quantWeeklyKlines
            : candlesToRawKlines(HISTORICAL_WEEKLY_CANDLES, 300);
        const masterFng: FearAndGreedItem[] =
          state.quantFearGreed.length > 0
            ? state.quantFearGreed
            : [
                {
                  value: macro.fearGreedIndex,
                  value_classification: macro.fearGreedLabel,
                  timestamp: Date.now(),
                  timeStr: new Date().toISOString().slice(0, 10),
                },
              ];

        const nextQuantMaster = calculateMasterCycleConfluence(
          currentPrice,
          masterDaily,
          masterWeekly,
          state.quantCoinMetrics,
          masterFng,
          Date.now(),
          {
            ...(verifiedTmm
              ? {
                  trueMarketMean: verifiedTmm,
                  avivRatio: Number((currentPrice / Math.max(1, verifiedTmm)).toFixed(2)),
                }
              : {}),
            realizedPrice: realRealizedPrice,
            ...(latestMetrics?.puellMultiple && latestMetrics.puellMultiple > 0.2
              ? { puellMultiple: latestMetrics.puellMultiple }
              : {}),
            ...(macro.hashRibbonsStatus
              ? {
                  hashRibbonsRecovery:
                    macro.hashRibbonsStatus === 'RECOVERY' ||
                    macro.hashRibbonsStatus === 'CAPITULATION',
                }
              : {}),
            fearGreedIndex: masterFng[0]?.value ?? macro.fearGreedIndex,
            macrom2YoY: nextFredMacro?.usM2YoYPct ?? macro.globalM2YoY,
          }
        );

        set({
          candles: updatedCandles,
          realCyclePoints: updatedCyclePoints,
          realFutures: futures,
          realMining: mining,
          realPrices: prices,
          realNews: news,
          fredMacro: nextFredMacro,
          stablecoinLiquidity: nextStablecoinLiquidity,
          deribitOptions: nextDeribitOptions,
          institutionalDerivatives: nextInstDeriv,
          onchainFlows: nextOnchainFlows,
          modernForecastSuite,
          macro,
          portfolioSummary: finalSummary,
          derivatives: updatedDerivatives,
          mempool: updatedMempool,
          confluenceResult: confluence,
          backtestResult: updatedBacktest,
          liveCoinMetrics: liveCoinMetricsData,
          quantMaster: nextQuantMaster,
          isLoadingRealData: false,
          isLiveDataSettled: true,
        });

        writeCachedModernForecastSuite(modernForecastSuite);
        const factorCount = [
          true, // hmmBearishProb always derived from candle OHLCV
          macro.etfNetInflow7dUsd != null,
          nextInstDeriv?.liquidation_heatmap?.top_long_magnet?.priceUsd != null,
          (nextInstDeriv?.options_surface?.put_call_25d_skew_pct ??
            nextDeribitOptions?.putCall25DeltaSkewPct) != null,
          nextFredMacro?.vixIndex != null,
          nextFredMacro?.fedNetLiquidity4wRocPct != null,
          (nextInstDeriv?.options_surface?.iv_term_slope_7d_30d_pct ??
            nextDeribitOptions?.ivTermSlope7d30dPct) != null,
        ].filter(Boolean).length;
        writeCachedOverviewSwrSnapshot({
          fredMacro: nextFredMacro,
          stablecoinLiquidity: nextStablecoinLiquidity,
          deribitOptions: nextDeribitOptions,
          institutionalDerivatives: nextInstDeriv,
          onchainFlows: nextOnchainFlows,
          modernForecastSuite,
          etfNetInflow7dUsd: macro.etfNetInflow7dUsd ?? null,
          realizedPrice: realRealizedPrice ?? null,
          trueMarketMeanPrice: verifiedTmm ?? null,
          sthRealizedPrice: verifiedSth ?? null,
          activeFactorCount: factorCount,
        });

        get().fetchOrderbookLiquidity();
        void fetchEdgeForecastLedger({
          spotPrice: currentPrice,
          dvol: updatedDerivatives.dvolIndex || 40.5,
          confluenceScore: nextQuantMaster.masterScore ?? confluence.totalScoreExact,
        }).then((ledgerRes) => {
          if (ledgerRes) {
            const wf = ledgerRes.walkForwardAudit;
            if (wf?.status === 'verified_causal_walk_forward') {
              writeCachedWalkForwardAudit(wf);
            }
            set((prev) => ({
              edgeForecastLedger:
                ledgerRes.entries?.length ? ledgerRes.entries : prev.edgeForecastLedger,
              edgeLedgerVerified: ledgerRes.chainVerified ?? prev.edgeLedgerVerified,
              edgeWalkForwardAudit:
                wf?.status === 'verified_causal_walk_forward' ? wf : prev.edgeWalkForwardAudit,
            }));
          }
        });
      } catch (err) {
        console.error('Failed to load real data', err);
        set({ isLoadingRealData: false, isLiveDataSettled: true });
      }
    },

    setActiveScenario: (scenario) => {
      const state = get();
      const presetData = getScenarioPresetState(scenario);

      // Update ticker in tickerStore
      useTickerStore.getState().updateTicker({
        price: presetData.price,
        spotSource: 'scenario',
        change24h: presetData.change24h,
        priceVnd: Math.round(
          presetData.price * useTickerStore.getState().ticker.p2pUsdtVndRate
        ),
      });

      const updatedDerivatives: DerivativesData = {
        ...state.derivatives,
        fundingRate: presetData.fundingRate,
        longLiquidations1hUsd: presetData.longLiquidations1h,
        fundingRateAnnualized: parseFloat(
          (presetData.fundingRate * 3 * 365 * 100).toFixed(2)
        ),
      };

      const updatedMacro: MacroData = {
        ...state.macro,
        fearGreedIndex: presetData.fearGreed,
        fearGreedLabel: presetData.fearGreedLabel,
      };

      const updatedMempool: MempoolData = {
        ...state.mempool,
        halfHourFee: presetData.mempoolFee,
        isColdWalletSniperActive: presetData.mempoolFee <= 10,
      };

      const onChain = calculateOnChainMetrics(presetData.price);
      const technical = calculateTechnicalMetrics(state.candles, presetData.price);
      const confluence = computeConfluenceScore(
        onChain,
        updatedMacro,
        technical,
        updatedDerivatives,
        [],
        presetData.change24h,
        presetData.pctChange1h,
        state.candles,
        state.realCyclePoints
      );

      const summary = computePortfolioSummary(state.transactions, presetData.price);

      // Keep quantMaster & scale-out plan synchronized when user switches Scenario Presets
      const scenarioDaily =
        state.quantKlines.length > 0
          ? state.quantKlines
          : candlesToRawKlines(state.candles, 1000);
      const scenarioWeekly =
        state.quantWeeklyKlines.length > 0
          ? state.quantWeeklyKlines
          : candlesToRawKlines(HISTORICAL_WEEKLY_CANDLES, 300);
      const realizedPrice =
        state.liveCoinMetrics?.realizedPrice && state.liveCoinMetrics.realizedPrice > 10000
          ? state.liveCoinMetrics.realizedPrice
          : deriveLatestRealizedPrice(state.quantCoinMetrics, 53950);
      const liveUtxoTmm = (state.liveCoinMetrics as any)?.trueMarketMeanPrice;
      const scenarioFg = [{
        value: presetData.fearGreed,
        value_classification: presetData.fearGreedLabel,
        timestamp: Math.floor(Date.now() / 1000),
        timeStr: new Date().toISOString().slice(0, 10),
      }];
      const updatedMaster = calculateMasterCycleConfluence(
        presetData.price,
        scenarioDaily,
        scenarioWeekly,
        state.quantCoinMetrics,
        scenarioFg,
        Date.now(),
        {
          ...(typeof liveUtxoTmm === 'number' && liveUtxoTmm > 10000
            ? {
                trueMarketMean: liveUtxoTmm,
                avivRatio: Number((presetData.price / liveUtxoTmm).toFixed(2)),
              }
            : {}),
          realizedPrice,
          fearGreedIndex: presetData.fearGreed,
          macrom2YoY: state.fredMacro?.usM2YoYPct ?? updatedMacro.globalM2YoY,
        }
      );
      const updatedScaleOut = generateScaleOutPlan(
        presetData.price,
        realizedPrice,
        summary.totalBtc,
        updatedMaster.trueMarketMean
      );

      set({
        activeScenario: scenario,
        derivatives: updatedDerivatives,
        macro: updatedMacro,
        mempool: updatedMempool,
        confluenceResult: confluence,
        portfolioSummary: summary,
        quantMaster: updatedMaster,
        quantScaleOutPlan: updatedScaleOut,
      });
    },

    updateFundingRate: (markPrice, fundingRate) => {
      const state = get();
      if (state.activeScenario !== 'LIVE') return;
      if (isNaN(fundingRate)) return;
      const prevFr = state.derivatives.fundingRate;
      const frDelta = Math.abs(fundingRate - prevFr);
      const fundingRateAnnualized = parseFloat((fundingRate * 3 * 365 * 100).toFixed(2));
      const fundingRatePercent = parseFloat((fundingRate * 100).toFixed(4));
      const updatedDerivatives: DerivativesData = {
        ...state.derivatives,
        markPrice,
        fundingRate,
        fundingRateAnnualized,
      };
      const updatedRealFutures: RealFuturesData | null = state.realFutures
        ? {
            ...state.realFutures,
            markPrice,
            fundingRate,
            fundingRatePercent,
            fundingRateAnnualized,
          }
        : null;
      set({ derivatives: updatedDerivatives, realFutures: updatedRealFutures });
      // Throttle heavy 80k-path Monte Carlo recalculation on 1Hz markPrice ticks unless funding rate shifts >= 0.5 bps
      if (frDelta >= 0.00005) {
        get().recalculateQuantState();
      }
    },

    addLiquidation: (order) => {
      const state = get();
      const updatedList = [order, ...state.derivatives.recentLiquidations.slice(0, 24)];
      let longLiq = state.derivatives.longLiquidations1hUsd;
      let shortLiq = state.derivatives.shortLiquidations1hUsd;

      if (order.side === 'SELL') {
        longLiq += order.volumeUsd;
      } else {
        shortLiq += order.volumeUsd;
      }

      set({
        derivatives: {
          ...state.derivatives,
          recentLiquidations: updatedList,
          longLiquidations1hUsd: longLiq,
          shortLiquidations1hUsd: shortLiq,
        },
      });
    },

    updateMempool: (mempoolUpdate) => {
      const state = get();
      if (state.activeScenario !== 'LIVE') return;
      const halfHourFee =
        mempoolUpdate.halfHourFee !== undefined
          ? Math.round(mempoolUpdate.halfHourFee * 10) / 10
          : state.mempool.halfHourFee;

      set({
        mempool: {
          ...state.mempool,
          ...mempoolUpdate,
          halfHourFee,
          isColdWalletSniperActive: halfHourFee <= 10,
        },
      });
    },

    updateMacro: (macroUpdate) => {
      set((state) => ({
        macro: { ...state.macro, ...macroUpdate },
      }));
      get().recalculateQuantState();
    },

    ...createPortfolioAndBinanceActions(set, get),
    ...createRealtimeQuantActions(set, get),
  };
});

// Sync OS color-scheme changes ONLY while themePreference is 'system' (never erase explicit pins)
// and keep theme preference synchronized across tabs via storage events.
if (typeof window !== 'undefined') {
  try {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', (event) => {
        const state = useQuantTerminalStore.getState();
        if (state.themePreference === 'system') {
          const nextResolved: ResolvedTheme = event.matches ? 'dark' : 'light';
          syncThemeToDom('system', nextResolved);
          useQuantTerminalStore.setState({ resolvedTheme: nextResolved });
        }
      });
    }

    window.addEventListener('storage', (event) => {
      if (event.key === THEME_STORAGE_KEY) {
        const nextPref = readStoredThemePreference();
        const nextResolved = resolveThemePreference(nextPref);
        syncThemeToDom(nextPref, nextResolved);
        useQuantTerminalStore.setState({ themePreference: nextPref, resolvedTheme: nextResolved });
      } else if (event.key === CURRENCY_STORAGE_KEY) {
        useQuantTerminalStore.setState({ currency: readStoredCurrency() });
      }
    });
  } catch {}
}

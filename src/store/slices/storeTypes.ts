import type {
  ActiveTab,
  BacktestParams,
  BacktestResult,
  BinancePortfolioSummary,
  BinanceRawKline,
  CandlestickData,
  CoinMetricsItem,
  ConfluenceAccumulationResult,
  CurrencyCode,
  DerivativesData,
  ExecutionFrequency,
  ExperienceMode,
  FearAndGreedItem,
  LiquidationOrder,
  LiveDeribitOptionsSnapshot,
  LiveFredMacroSnapshot,
  LiveStablecoinLiquiditySnapshot,
  Locale,
  MacroData,
  MarketScenarioPreset,
  MempoolData,
  MempoolFees,
  ModernForecastSuiteResult,
  OrderbookLiquidityMetrics,
  PortfolioSummary,
  PortfolioTransaction,
  RadarSubTab,
  ResolvedTheme,
  TelegramAlertPreset,
  ThemePreference,
  TickerData,
  WatchOnlyColdWalletEntry,
} from '../../types';
import type { VerifiedForecastLedgerEntry } from '../../domain/quant/modernForecastModels';
import type { WalkForwardBrierAudit } from '../../infrastructure/api/edgeQuantClient';
import type {
  RealCoinMetricsData,
  RealCyclePoint,
  RealFuturesData,
  RealFxCryptoPrices,
  RealMempoolMiningData,
  RealNewsItem,
} from '../../infrastructure/api/realDataService';
import type {
  IndicatorCrossSignal,
  MasterCycleScoreResult,
  NetSpotOrderFlowItem,
  ScaleOutTranche,
} from '../../domain/quant/quantEngine';
import type { SpotWinrateResult } from '../../domain/quant/backtester';
import type {
  InstitutionalDerivativesResponse,
  InstitutionalOnchainFlowsResponse,
} from '../../infrastructure/api/institutionalQuantClient';
import type { ActiveChartContext } from '../../lib/ssotSnapshot';

export interface AiContextMetric {
  metricName: string;
  suggestions: string[];
}

export interface QuantTerminalState {
  // Navigation & Global Shell Preferences
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab, skipHistory?: boolean) => void;
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setThemePreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  currency: CurrencyCode;
  setCurrency: (currency: CurrencyCode) => void;
  experienceMode: ExperienceMode;
  setExperienceMode: (mode: ExperienceMode) => void;
  toggleExperienceMode: () => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  budgetModalOpen: boolean;
  setBudgetModalOpen: (open: boolean) => void;

  // Real Data Streams
  realCyclePoints: RealCyclePoint[];
  realFutures: RealFuturesData | null;
  realMining: RealMempoolMiningData | null;
  realPrices: RealFxCryptoPrices | null;
  realNews: RealNewsItem[];
  fredMacro: LiveFredMacroSnapshot | null;
  stablecoinLiquidity: LiveStablecoinLiquiditySnapshot | null;
  deribitOptions: LiveDeribitOptionsSnapshot | null;
  institutionalDerivatives: InstitutionalDerivativesResponse | null;
  setInstitutionalDerivatives: (data: InstitutionalDerivativesResponse | null) => void;
  onchainFlows: InstitutionalOnchainFlowsResponse | null;
  setOnchainFlows: (data: InstitutionalOnchainFlowsResponse | null) => void;
  modernForecastSuite: ModernForecastSuiteResult | null;
  edgeForecastLedger: VerifiedForecastLedgerEntry[] | null;
  edgeWalkForwardAudit: WalkForwardBrierAudit | null;
  edgeLedgerVerified: boolean;
  isOverviewSwrHydrated: boolean;
  overviewSwrSavedAt: number | null;
  isLiveDataSettled: boolean;
  setEdgeForecastLedgerAndAudit: (
    entries: VerifiedForecastLedgerEntry[] | null,
    verified: boolean,
    walkForwardAudit?: WalkForwardBrierAudit | null
  ) => void;
  setEdgeWalkForwardAudit: (wf: WalkForwardBrierAudit | null) => void;
  isLoadingRealData: boolean;
  fetchRealData: () => Promise<void>;

  // Localization
  locale: Locale;
  setLocale: (locale: Locale) => void;

  // Scenario Simulator
  activeScenario: MarketScenarioPreset;
  setActiveScenario: (scenario: MarketScenarioPreset) => void;

  // Candles & Pillars
  candles: CandlestickData[];
  derivatives: DerivativesData;
  mempool: MempoolData;
  macro: MacroData;

  // Computed Quant State
  confluenceResult: ConfluenceAccumulationResult;

  // Local Portfolio & Watch-Only Cold Wallets (Zero-Knowledge Mempool.space)
  transactions: PortfolioTransaction[];
  portfolioSummary: PortfolioSummary;
  watchOnlyWallets: WatchOnlyColdWalletEntry[];
  isWatchWalletsRefreshing: boolean;
  addWatchOnlyWallet: (
    label: string,
    address: string
  ) => Promise<{ success: boolean; error?: string }>;
  removeWatchOnlyWallet: (id: string) => void;
  refreshWatchOnlyWallets: () => Promise<void>;

  // Binance Read-Only Live Portfolio
  binancePortfolio: BinancePortfolioSummary | null;
  binanceApiConfig: { apiKey: string; apiSecret: string };
  binanceModalOpen: boolean;
  isBinanceSyncing: boolean;
  liveCoinMetrics: RealCoinMetricsData | null;

  // DCA Advisor Settings
  dcaBudget: number;
  dcaCurrency: 'USD' | 'VND';
  dcaFrequency: ExecutionFrequency;
  dryPowderRatio: number;

  // Backtester
  backtestParams: BacktestParams;
  backtestResult: BacktestResult;

  // Modals & UI Controls
  telegramModalOpen: boolean;
  selfCustodyModalOpen: boolean;
  shareCardModalOpen: boolean;
  institutionalModalOpen: boolean;
  forecastLedgerModalOpen: boolean;
  commandPaletteOpen: boolean;
  commandPaletteMode: 'commands' | 'ai';
  aiPendingPrompt: string | null;
  aiContextMetric: AiContextMetric | null;
  activeChartContext: ActiveChartContext | null;
  chartControlsRequest: {
    resolution?: '1D' | '1W';
    activeOscillator?: 'none' | 'mvrv' | 'puell' | 'mayer' | 'rsi';
    visibleModels?: string[];
    chartType?: 'candle' | 'area';
    activeRange?: '90D' | '1Y' | '4Y' | 'ALL';
    requestedAt: number;
  } | null;
  activeRadarSubTab: RadarSubTab;
  orderbookDepth: OrderbookLiquidityMetrics;
  selectedPlaybookTab: 'lookintobitcoin' | 'glassnode' | 'coinglass' | 'swan';
  selectedPillarKey: 'onChain' | 'technical' | 'derivatives' | 'macro' | 'sentiment';

  // Actions
  setCommandPaletteOpen: (open: boolean, mode?: 'commands' | 'ai') => void;
  openAiWithPrompt: (prompt: string) => void;
  openAiWithContext: (
    metricNameOrOpts:
      | string
      | {
          prompt: string;
          activeChartContext: ActiveChartContext;
          suggestions?: string[];
        },
    prompt?: string,
    suggestions?: string[],
    activeChartContext?: ActiveChartContext | null
  ) => void;
  clearAiContextMetric: () => void;
  clearAiPendingPrompt: () => void;
  requestChartView: (req: {
    resolution?: '1D' | '1W';
    activeOscillator?: 'none' | 'mvrv' | 'puell' | 'mayer' | 'rsi';
    visibleModels?: string[];
    chartType?: 'candle' | 'area';
    activeRange?: '90D' | '1Y' | '4Y' | 'ALL';
  }) => void;
  setActiveRadarSubTab: (tab: RadarSubTab) => void;
  fetchOrderbookLiquidity: () => Promise<void>;
  updateFundingRate: (markPrice: number, fundingRate: number) => void;
  addLiquidation: (order: LiquidationOrder) => void;
  updateMempool: (mempoolUpdate: Partial<MempoolData>) => void;
  updateMacro: (macroUpdate: Partial<MacroData>) => void;

  // Portfolio actions
  addTransaction: (tx: Omit<PortfolioTransaction, 'id'>) => void;
  deleteTransaction: (id: string) => void;
  editTransaction: (id: string, updated: Partial<PortfolioTransaction>) => void;
  exportPortfolioJson: () => string;
  exportPortfolioCsv: () => string;
  importPortfolioJson: (jsonStr: string) => boolean;
  manualDryPowderUsd: number;
  setManualDryPowderUsd: (amount: number) => void;
  addTransactionModalOpen: boolean;
  setAddTransactionModalOpen: (open: boolean) => void;
  editingTransaction: PortfolioTransaction | null;
  setEditingTransaction: (tx: PortfolioTransaction | null) => void;

  // Binance Portfolio actions
  setBinanceModalOpen: (open: boolean) => void;
  setBinanceApiConfig: (config: { apiKey: string; apiSecret: string }) => void;
  vaultMeta: { hasVault: boolean; apiKey: string; createdAt: number | null };
  isVaultLocked: boolean;
  saveVaultWithPin: (apiKey: string, apiSecret: string, pin: string) => Promise<void>;
  unlockVaultWithPin: (pin: string) => Promise<{ success: boolean; error?: string }>;
  lockVaultNow: () => void;
  deleteVault: () => void;
  fetchBinancePortfolio: (overrideKeys?: {
    apiKey?: string;
    apiSecret?: string;
    saveToServer?: boolean;
    useWorkerDefault?: boolean;
  }) => Promise<{ success: boolean; portfolio?: BinancePortfolioSummary; error?: string }>;

  // DCA & Backtest actions
  setDcaBudget: (budget: number) => void;
  setDcaCurrency: (currency: 'USD' | 'VND') => void;
  setDcaFrequency: (freq: ExecutionFrequency) => void;
  setBacktestParams: (params: Partial<BacktestParams>) => void;
  triggerBacktest: () => void;

  // Modal actions
  activeAlertPreset: TelegramAlertPreset | null;
  openTelegramAlertWithPreset: (preset: TelegramAlertPreset) => void;
  setTelegramModalOpen: (open: boolean) => void;
  setSelfCustodyModalOpen: (open: boolean) => void;
  setShareCardModalOpen: (open: boolean) => void;
  setInstitutionalModalOpen: (
    open: boolean,
    tab?: 'lookintobitcoin' | 'glassnode' | 'coinglass' | 'swan'
  ) => void;
  setForecastLedgerModalOpen: (open: boolean) => void;
  setSelectedPillarKey: (
    key: 'onChain' | 'technical' | 'derivatives' | 'macro' | 'sentiment'
  ) => void;

  // Quantitative Engine & User Budget (SSOT Pipeline)
  userBaseBudget: number;
  setUserBaseBudget: (budget: number) => void;
  quantMaster: MasterCycleScoreResult | null;
  quantKlines: BinanceRawKline[];
  quantWeeklyKlines: BinanceRawKline[];
  quantCoinMetrics: CoinMetricsItem[];
  quantFearGreed: FearAndGreedItem[];
  quantMempoolFees: MempoolFees;
  quantSpotOrderFlow: NetSpotOrderFlowItem[];
  quantDcaFairValueSeries: {
    date: string;
    close: number;
    fairValue: number;
    dca200d: number;
    isBuyZone: boolean;
    score: number;
  }[];
  quantScaleOutPlan: ScaleOutTranche[];
  quantRecentSignals: IndicatorCrossSignal[];
  quant180DWinrate: SpotWinrateResult | null;
  isQuantPipelineInitialized: boolean;
  initRealtimeQuantPipeline: () => Promise<void>;
  executeSpotDca: (amountUsd: number, priceUsd: number) => void;
  updateSpotTicker: (tickerUpdate: Partial<TickerData>) => void;

  recalculateQuantState: (customPrice?: number) => void;
  recalculatePortfolioSummary: (spotPrice?: number) => void;
}

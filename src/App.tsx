import React, { useEffect, Suspense, lazy } from 'react';
import { useTerminalStore } from './store/useTerminalStore';
import { CryptoWebSocketManager } from './infrastructure/websocket/binanceWebSocket';
import { WorkspaceShell } from './app/layout/WorkspaceShell';
import { OverviewPage } from './features/overview/OverviewPage';
import { CommandPalette } from './components/CommandPalette';
import { GlossaryHost } from './components/modals/GlossaryHost';
import { CatalystDossierHost } from './components/modals/CatalystDossierHost';
import { useRouteSync } from './lib/router';
import { schedulePrioritizedTask } from './lib/modernScheduler';

// 7 Secondary route views loaded lazily for fast initial `/` paint
const MarketAnalyticsPage = lazy(() =>
  import('./features/market/MarketAnalyticsPage').then((m) => ({
    default: m.MarketAnalyticsPage,
  }))
);
const OnchainCyclesPage = lazy(() =>
  import('./features/onchain/OnchainCyclesPage').then((m) => ({
    default: m.OnchainCyclesPage,
  }))
);
const DerivativesRiskPage = lazy(() =>
  import('./features/derivatives/DerivativesRiskPage').then((m) => ({
    default: m.DerivativesRiskPage,
  }))
);
const QuantModelsPage = lazy(() =>
  import('./features/quant/QuantModelsPage').then((m) => ({
    default: m.QuantModelsPage,
  }))
);
const ResearchMacroPage = lazy(() =>
  import('./features/research/ResearchMacroPage').then((m) => ({
    default: m.ResearchMacroPage,
  }))
);
const VerifyProofPage = lazy(() =>
  import('./features/verify/VerifyProofPage').then((m) => ({
    default: m.VerifyProofPage,
  }))
);
const PortfolioCustodyPage = lazy(() =>
  import('./features/portfolio/PortfolioCustodyPage').then((m) => ({
    default: m.PortfolioCustodyPage,
  }))
);
const SettingsSystemPage = lazy(() =>
  import('./features/settings/SettingsSystemPage').then((m) => ({
    default: m.SettingsSystemPage,
  }))
);

// Lazy-loaded on-demand dialogs & modals
const ShareCardModal = lazy(() =>
  import('./components/modals/ShareCardModal').then((m) => ({ default: m.ShareCardModal }))
);
const TelegramAlertModal = lazy(() =>
  import('./components/modals/TelegramAlertModal').then((m) => ({ default: m.TelegramAlertModal }))
);
const SelfCustodySwapModal = lazy(() =>
  import('./components/modals/SelfCustodySwapModal').then((m) => ({ default: m.SelfCustodySwapModal }))
);
const BinanceApiModal = lazy(() =>
  import('./components/modals/BinanceApiModal').then((m) => ({ default: m.BinanceApiModal }))
);
const AddTransactionModal = lazy(() =>
  import('./components/modals/AddTransactionModal').then((m) => ({ default: m.AddTransactionModal }))
);
const InstitutionalPlaybookModal = lazy(() =>
  import('./components/modals/InstitutionalPlaybookModal').then((m) => ({
    default: m.InstitutionalPlaybookModal,
  }))
);
const ForecastLedgerModal = lazy(() =>
  import('./components/modals/ForecastLedgerModal').then((m) => ({
    default: m.ForecastLedgerModal,
  }))
);

export const App: React.FC = () => {
  useRouteSync();

  const activeTab = useTerminalStore((s) => s.activeTab);
  const locale = useTerminalStore((s) => s.locale);
  const fetchRealData = useTerminalStore((s) => s.fetchRealData);
  const initRealtimeQuantPipeline = useTerminalStore((s) => s.initRealtimeQuantPipeline);
  const updateSpotTicker = useTerminalStore((s) => s.updateSpotTicker);
  const updateFundingRate = useTerminalStore((s) => s.updateFundingRate);
  const addLiquidation = useTerminalStore((s) => s.addLiquidation);
  const updateMempool = useTerminalStore((s) => s.updateMempool);
  const fetchBinancePortfolio = useTerminalStore((s) => s.fetchBinancePortfolio);
  const forecastLedgerModalOpen = useTerminalStore((s) => s.forecastLedgerModalOpen);
  const setForecastLedgerModalOpen = useTerminalStore((s) => s.setForecastLedgerModalOpen);
  const isVi = locale === 'vi';

  // Auto-sync Binance Portfolio (if client keys exist) & defer secondary chunk prefetching
  // so active route chunk + primary telemetry finish first without network contention
  useEffect(() => {
    void fetchBinancePortfolio();
    const controller = new AbortController();
    void schedulePrioritizedTask(
      async () => {
        if (controller.signal.aborted) return;
        await Promise.allSettled([
          import('./features/market/MarketAnalyticsPage'),
          import('./features/onchain/OnchainCyclesPage'),
          import('./features/derivatives/DerivativesRiskPage'),
          import('./features/quant/QuantModelsPage'),
        ]);
        if (controller.signal.aborted) return;
        await Promise.allSettled([
          import('./features/research/ResearchMacroPage'),
          import('./features/verify/VerifyProofPage'),
          import('./features/portfolio/PortfolioCustodyPage'),
          import('./features/settings/SettingsSystemPage'),
          import('./components/layout/AiCommandDrawer'),
          import('./components/modals/MetricGlossaryDrawer'),
        ]);
      },
      { priority: 'background', delay: 3500, signal: controller.signal }
    ).catch(() => undefined);

    return () => controller.abort();
  }, [fetchBinancePortfolio]);

  // Initialize browser-direct WebSockets and unified zero-mock real data pipeline
  useEffect(() => {
    void fetchRealData();
    initRealtimeQuantPipeline();

    const wsManager = new CryptoWebSocketManager({
      onSpotTicker: (tickerUpdate) => {
        updateSpotTicker(tickerUpdate);
      },
      onFundingRate: (markPrice, fundingRate) => {
        updateFundingRate(markPrice, fundingRate);
      },
      onLiquidation: (order) => {
        addLiquidation(order);
      },
      onMempoolUpdate: (mempoolUpdate) => {
        updateMempool(mempoolUpdate);
      },
    });

    wsManager.connectAll();

    return () => {
      wsManager.disconnectAll();
    };
  }, [
    fetchRealData,
    initRealtimeQuantPipeline,
    updateSpotTicker,
    updateFundingRate,
    addLiquidation,
    updateMempool,
  ]);

  const routeFallback = (
    <div className="rounded-xl border border-[var(--border-card)] bg-[var(--bg-surface)] p-8 text-center text-xs font-mono text-[var(--text-muted)]">
      {isVi ? 'Đang tải chuyên mục phân tích...' : 'Loading analytical module...'}
    </div>
  );

  const renderActiveRoute = () => {
    switch (activeTab) {
      case 'valuation':
        return <OverviewPage />;
      case 'candles':
        return (
          <Suspense fallback={routeFallback}>
            <MarketAnalyticsPage />
          </Suspense>
        );
      case 'models':
        return (
          <Suspense fallback={routeFallback}>
            <OnchainCyclesPage />
          </Suspense>
        );
      case 'derivatives':
        return (
          <Suspense fallback={routeFallback}>
            <DerivativesRiskPage />
          </Suspense>
        );
      case 'quant':
        return (
          <Suspense fallback={routeFallback}>
            <QuantModelsPage />
          </Suspense>
        );
      case 'research':
        return (
          <Suspense fallback={routeFallback}>
            <ResearchMacroPage />
          </Suspense>
        );
      case 'verify':
        return (
          <Suspense fallback={routeFallback}>
            <VerifyProofPage />
          </Suspense>
        );
      case 'portfolio':
        return (
          <Suspense fallback={routeFallback}>
            <PortfolioCustodyPage />
          </Suspense>
        );
      case 'settings':
        return (
          <Suspense fallback={routeFallback}>
            <SettingsSystemPage />
          </Suspense>
        );
      default:
        return <OverviewPage />;
    }
  };

  return (
    <>
      <WorkspaceShell>{renderActiveRoute()}</WorkspaceShell>

      <CommandPalette />
      <GlossaryHost />
      <CatalystDossierHost />

      <Suspense fallback={null}>
        <ShareCardModal />
        <TelegramAlertModal />
        <SelfCustodySwapModal />
        <BinanceApiModal />
        <AddTransactionModal />
        <InstitutionalPlaybookModal />
        <ForecastLedgerModal
          isOpen={forecastLedgerModalOpen}
          onClose={() => setForecastLedgerModalOpen(false)}
        />
      </Suspense>
    </>
  );
};

export default App;

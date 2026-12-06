import type {
  BacktestResult,
  BinancePortfolioSummary,
  PortfolioTransaction,
  WatchOnlyColdWalletEntry,
} from '../../types';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../../data/historicalSeed';
import {
  deleteBinanceVault,
  getEncryptedBinanceVaultMeta,
  saveEncryptedBinanceVault,
  unlockBinanceVault,
} from '../../infrastructure/security/webCryptoVault';
import { fetchWatchOnlyWalletStats } from '../../infrastructure/api/edgeQuantClient';
import { EDGE_WORKER_BASE } from '../../lib/edgeConfig';
import { syncBinancePortfolioClientSide } from '../../lib/binanceClientSync';
import { runQuantWorkerTask } from '../../lib/quantWorkerClient';
import { useTickerStore } from '../useTickerStore';
import {
  STORAGE_BINANCE_KEYS,
  STORAGE_PORTFOLIO_KEY,
  computePortfolioSummary,
  persistWatchOnlyWallets,
} from './storePersistence';
import type { QuantTerminalState } from './storeTypes';

let activeBacktestSeq = 0;
const VAULT_IDLE_LOCK_MS = 15 * 60_000;
let vaultIdleTimer: ReturnType<typeof setTimeout> | null = null;
let vaultIdleActivityBound = false;

function clearVaultIdleTimer(): void {
  if (vaultIdleTimer !== null) {
    globalThis.clearTimeout(vaultIdleTimer);
    vaultIdleTimer = null;
  }
}

export type PortfolioAndBinanceSliceKeys =
  | 'addTransaction'
  | 'deleteTransaction'
  | 'editTransaction'
  | 'setManualDryPowderUsd'
  | 'setAddTransactionModalOpen'
  | 'setEditingTransaction'
  | 'exportPortfolioJson'
  | 'exportPortfolioCsv'
  | 'importPortfolioJson'
  | 'addWatchOnlyWallet'
  | 'removeWatchOnlyWallet'
  | 'refreshWatchOnlyWallets'
  | 'setBinanceModalOpen'
  | 'setBinanceApiConfig'
  | 'saveVaultWithPin'
  | 'unlockVaultWithPin'
  | 'lockVaultNow'
  | 'deleteVault'
  | 'fetchBinancePortfolio'
  | 'setDcaBudget'
  | 'setDcaCurrency'
  | 'setDcaFrequency'
  | 'setBacktestParams'
  | 'triggerBacktest'
  | 'setTelegramModalOpen'
  | 'openTelegramAlertWithPreset'
  | 'setSelfCustodyModalOpen'
  | 'setShareCardModalOpen'
  | 'setInstitutionalModalOpen'
  | 'setForecastLedgerModalOpen'
  | 'setSelectedPillarKey';

export function createPortfolioAndBinanceActions(
  set: (
    partial:
      | Partial<QuantTerminalState>
      | ((state: QuantTerminalState) => Partial<QuantTerminalState>)
  ) => void,
  get: () => QuantTerminalState
): Pick<QuantTerminalState, PortfolioAndBinanceSliceKeys> {
  const scheduleVaultIdleAutoLock = () => {
    clearVaultIdleTimer();
    vaultIdleTimer = globalThis.setTimeout(() => {
      const current = get();
      if (current.binanceApiConfig.apiSecret) {
        current.lockVaultNow();
      }
    }, VAULT_IDLE_LOCK_MS);

    if (!vaultIdleActivityBound && typeof window !== 'undefined') {
      vaultIdleActivityBound = true;
      const bump = () => {
        if (get().binanceApiConfig.apiSecret) {
          scheduleVaultIdleAutoLock();
        }
      };
      window.addEventListener('pointerdown', bump, { passive: true });
      window.addEventListener('keydown', bump, { passive: true });
    }
  };

  return {
    addTransaction: (tx) => {
      const id = `tx-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const newTx: PortfolioTransaction = { ...tx, id };
      const updatedList = [newTx, ...get().transactions];
      try {
        localStorage.setItem(STORAGE_PORTFOLIO_KEY, JSON.stringify(updatedList));
      } catch {}
      const spot = useTickerStore.getState().ticker.price;
      const updatedSummary = computePortfolioSummary(updatedList, spot);
      set({
        transactions: updatedList,
        portfolioSummary: updatedSummary,
        addTransactionModalOpen: false,
      });
    },

    deleteTransaction: (id) => {
      const updatedList = get().transactions.filter((t) => t.id !== id);
      try {
        localStorage.setItem(STORAGE_PORTFOLIO_KEY, JSON.stringify(updatedList));
      } catch {}
      const spot = useTickerStore.getState().ticker.price;
      const updatedSummary = computePortfolioSummary(updatedList, spot);
      set({ transactions: updatedList, portfolioSummary: updatedSummary });
    },

    editTransaction: (id, updated) => {
      const updatedList = get().transactions.map((t) =>
        t.id === id ? { ...t, ...updated } : t
      );
      try {
        localStorage.setItem(STORAGE_PORTFOLIO_KEY, JSON.stringify(updatedList));
      } catch {}
      const spot = useTickerStore.getState().ticker.price;
      const updatedSummary = computePortfolioSummary(updatedList, spot);
      set({
        transactions: updatedList,
        portfolioSummary: updatedSummary,
        editingTransaction: null,
        addTransactionModalOpen: false,
      });
    },

    setManualDryPowderUsd: (amount) => set({ manualDryPowderUsd: amount }),
    setAddTransactionModalOpen: (open) =>
      set({
        addTransactionModalOpen: open,
        editingTransaction: open ? get().editingTransaction : null,
      }),
    setEditingTransaction: (tx) =>
      set({ editingTransaction: tx, addTransactionModalOpen: !!tx }),

    exportPortfolioJson: () => {
      return JSON.stringify(get().transactions, null, 2);
    },

    exportPortfolioCsv: () => {
      const txs = get().transactions;
      const header =
        'ID,Date,Type,AmountBTC,PriceUSD,TotalInvestedUSD,FeeUSD,StorageLocation,Notes\r\n';
      const rows = txs
        .map(
          (t) =>
            `"${t.id}","${t.date}","${t.type}",${t.amountBtc},${t.priceUsd},${(
              t.amountBtc * t.priceUsd
            ).toFixed(2)},${t.feeUsd},"${t.storageLocation || 'binance_spot'}","${(
              t.notes || ''
            ).replace(/"/g, '""')}"`
        )
        .join('\r\n');
      return header + rows;
    },

    importPortfolioJson: (jsonStr) => {
      try {
        const parsed = JSON.parse(jsonStr);
        if (Array.isArray(parsed)) {
          localStorage.setItem(STORAGE_PORTFOLIO_KEY, JSON.stringify(parsed));
          const spot = useTickerStore.getState().ticker.price;
          const summary = computePortfolioSummary(parsed, spot);
          set({ transactions: parsed, portfolioSummary: summary });
          return true;
        }
      } catch {
        return false;
      }
      return false;
    },

    addWatchOnlyWallet: async (label: string, rawAddress: string) => {
      const address = (rawAddress || '').trim();
      const existing = get().watchOnlyWallets;
      if (existing.some((w) => w.address.toLowerCase() === address.toLowerCase())) {
        return { success: false, error: 'Address is already tracked in Watch-Only Cold Wallets.' };
      }

      const res = await fetchWatchOnlyWalletStats(address);
      if (res.error || !res.data) {
        return { success: false, error: res.error || 'Unable to verify Bitcoin address' };
      }

      const entry: WatchOnlyColdWalletEntry = {
        id: `watch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: (label || '').trim() || `Cold Vault #${existing.length + 1}`,
        address: res.data.address,
        addedAt: Date.now(),
        stats: res.data,
        lastError: null,
      };
      const updated = [entry, ...existing];
      persistWatchOnlyWallets(updated);
      set({ watchOnlyWallets: updated });
      return { success: true };
    },

    removeWatchOnlyWallet: (id: string) => {
      const updated = get().watchOnlyWallets.filter((w) => w.id !== id);
      persistWatchOnlyWallets(updated);
      set({ watchOnlyWallets: updated });
    },

    refreshWatchOnlyWallets: async () => {
      const wallets = get().watchOnlyWallets;
      if (wallets.length === 0) return;
      set({ isWatchWalletsRefreshing: true });
      const refreshed: WatchOnlyColdWalletEntry[] = [];
      for (const w of wallets) {
        const res = await fetchWatchOnlyWalletStats(w.address);
        refreshed.push(
          res.data
            ? { ...w, stats: res.data, lastError: null }
            : { ...w, lastError: res.error || 'Refresh failed' }
        );
      }
      persistWatchOnlyWallets(refreshed);
      set({ watchOnlyWallets: refreshed, isWatchWalletsRefreshing: false });
    },

    setBinanceModalOpen: (open) => set({ binanceModalOpen: open }),

    setBinanceApiConfig: (config) => {
      try {
        const safeConfig = { apiKey: config.apiKey, apiSecret: '' };
        localStorage.setItem(STORAGE_BINANCE_KEYS, JSON.stringify(safeConfig));
      } catch {}
      set({ binanceApiConfig: config });
      if (config.apiSecret) {
        scheduleVaultIdleAutoLock();
      }
      get().fetchBinancePortfolio();
    },

    saveVaultWithPin: async (apiKey: string, apiSecret: string, pin: string) => {
      await saveEncryptedBinanceVault(apiKey, apiSecret, pin);
      const meta = getEncryptedBinanceVaultMeta();
      set({
        vaultMeta: meta,
        isVaultLocked: false,
        binanceApiConfig: { apiKey, apiSecret },
      });
      scheduleVaultIdleAutoLock();
      await get().fetchBinancePortfolio({ apiKey, apiSecret });
    },

    unlockVaultWithPin: async (pin: string) => {
      try {
        const decrypted = await unlockBinanceVault(pin);
        set({ binanceApiConfig: decrypted, isVaultLocked: false });
        scheduleVaultIdleAutoLock();
        const res = await get().fetchBinancePortfolio(decrypted);
        return { success: res.success, error: res.error };
      } catch (err: any) {
        return {
          success: false,
          error:
            err?.message || 'Passphrase không chính xác hoặc giải mã thất bại',
        };
      }
    },

    lockVaultNow: () => {
      clearVaultIdleTimer();
      const current = get();
      set({
        isVaultLocked: current.vaultMeta.hasVault,
        binanceApiConfig: { apiKey: current.binanceApiConfig.apiKey, apiSecret: '' },
      });
    },

    deleteVault: () => {
      clearVaultIdleTimer();
      deleteBinanceVault();
      set({
        vaultMeta: { hasVault: false, apiKey: '', createdAt: null },
        isVaultLocked: false,
        binancePortfolio: null,
        binanceApiConfig: { apiKey: '', apiSecret: '' },
      });
    },

    fetchBinancePortfolio: async (overrideKeys?: {
      apiKey?: string;
      apiSecret?: string;
      saveToServer?: boolean;
      useWorkerDefault?: boolean;
    }) => {
      set({ isBinanceSyncing: true });
      try {
        const useWorkerDefault = overrideKeys?.useWorkerDefault === true;
        const keys = useWorkerDefault
          ? { apiKey: '', apiSecret: '' }
          : overrideKeys || get().binanceApiConfig;

        if (!useWorkerDefault && keys?.apiKey?.trim() && keys?.apiSecret?.trim()) {
          const currentPrice = useTickerStore.getState().ticker.price || 75900;
          const p2pRate =
            useTickerStore.getState().ticker.p2pUsdtVndRate ||
            VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;
          const portfolio = await syncBinancePortfolioClientSide(
            keys.apiKey.trim(),
            keys.apiSecret.trim(),
            currentPrice,
            p2pRate
          );
          set({ binancePortfolio: portfolio, isBinanceSyncing: false });
          return {
            success: portfolio.connected,
            portfolio,
            error: portfolio.authError,
          };
        }

        // Zero-Knowledge guard: never fire unauthenticated /api/binance/portfolio on boot when user has no keys
        if (!useWorkerDefault) {
          set({ isBinanceSyncing: false });
          return {
            success: false,
            error: 'No read-only Binance API key configured',
          };
        }

        const endpoint = `${EDGE_WORKER_BASE}/api/binance/portfolio`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            useWorkerDefault: true,
          }),
        });
        if (res.ok) {
          const data: BinancePortfolioSummary = await res.json();
          set({ binancePortfolio: data, isBinanceSyncing: false });
          return { success: data.connected, portfolio: data, error: data.authError };
        } else {
          set({ isBinanceSyncing: false });
          return { success: false, error: 'Server returned error ' + res.status };
        }
      } catch (err: any) {
        set({ isBinanceSyncing: false });
        return { success: false, error: err?.message || 'Network error' };
      }
    },

    setDcaBudget: (budget) => {
      set((state) => ({
        dcaBudget: budget,
        userBaseBudget: budget,
        backtestParams: { ...state.backtestParams, monthlyBudgetUsd: budget },
      }));
      get().recalculateQuantState();
      get().triggerBacktest();
    },
    setDcaCurrency: (currency) => set({ dcaCurrency: currency }),
    setDcaFrequency: (freq) => set({ dcaFrequency: freq }),

    setBacktestParams: (params) => {
      set((state) => ({
        backtestParams: { ...state.backtestParams, ...params },
      }));
      void get().triggerBacktest();
    },

    triggerBacktest: async () => {
      const seq = ++activeBacktestSeq;
      const state = get();
      const result = await runQuantWorkerTask<BacktestResult>({
        type: 'RUN_BACKTEST',
        payload: {
          params: state.backtestParams,
          candles: state.candles,
        },
      });
      if (seq !== activeBacktestSeq) return;
      set({ backtestResult: result });
    },

    setTelegramModalOpen: (open) =>
      set((s) => ({
        telegramModalOpen: open,
        activeAlertPreset: open ? s.activeAlertPreset : null,
      })),
    openTelegramAlertWithPreset: (preset) =>
      set({
        activeAlertPreset: preset,
        telegramModalOpen: true,
      }),
    setSelfCustodyModalOpen: (open) => set({ selfCustodyModalOpen: open }),
    setShareCardModalOpen: (open) => set({ shareCardModalOpen: open }),
    setInstitutionalModalOpen: (open, tab) =>
      set((s) => ({
        institutionalModalOpen: open,
        selectedPlaybookTab: tab || s.selectedPlaybookTab,
      })),
    setForecastLedgerModalOpen: (open) => set({ forecastLedgerModalOpen: open }),
    setSelectedPillarKey: (key) => set({ selectedPillarKey: key }),
  };
}

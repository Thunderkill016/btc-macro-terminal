import { create } from 'zustand';
import { TickerData } from '../types';
import { useTickerStore } from './useTickerStore';
import { QuantTerminalState, useQuantTerminalStore } from './useQuantTerminalStore';

export interface TerminalState extends QuantTerminalState {
  ticker: TickerData;
  isSpotHydrated: boolean;
  isLiveConnected: boolean;
  recalculateQuantState: (customPrice?: number) => void;
}

/**
 * Unified Single Source of Truth (SSOT) Facade Store.
 * Combines low-frequency domain/portfolio/pipeline state from `useQuantTerminalStore`
 * and 1Hz spot ticker updates from `useTickerStore` without duplicating logic.
 */
export const useTerminalStore = create<TerminalState>(() => {
  const quantInitial = useQuantTerminalStore.getState();
  const tickerInitial = useTickerStore.getState();

  return {
    ...quantInitial,
    ticker: tickerInitial.ticker,
    isSpotHydrated: tickerInitial.isSpotHydrated,
    isLiveConnected: tickerInitial.isLiveConnected,
    recalculateQuantState: (customPrice?: number) => {
      useQuantTerminalStore
        .getState()
        .recalculateQuantState(customPrice ?? useTickerStore.getState().ticker.price);
    },
  };
});

// Synchronize underlying stores into the unified facade
useTickerStore.subscribe((tickerState) => {
  useTerminalStore.setState({
    ticker: tickerState.ticker,
    isSpotHydrated: tickerState.isSpotHydrated,
    isLiveConnected: tickerState.isLiveConnected,
  });
});

useQuantTerminalStore.subscribe((quantState) => {
  useTerminalStore.setState({
    ...quantState,
  });
});

export { useTickerStore } from './useTickerStore';
export { useQuantTerminalStore } from './useQuantTerminalStore';
export type { QuantTerminalState } from './useQuantTerminalStore';

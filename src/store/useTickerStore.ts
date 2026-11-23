import { create } from 'zustand';
import { TickerData } from '../types';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../data/historicalSeed';

export interface TickerState {
  ticker: TickerData;
  isLiveConnected: boolean;
  isStale: boolean;
  updateTicker: (update: Partial<TickerData>) => void;
  setLiveConnected: (connected: boolean) => void;
  markStale: () => void;
}

const INITIAL_PRICE = 75925;
const P2P_RATE = VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;
const OFFICIAL_RATE = VIETNAM_FINANCIAL_BENCHMARKS.officialUsdVndRate;
const LAST_LIVE_TICKER_KEY = 'btc_terminal_last_live_ticker_v1';
let lastTickerPersistMs = 0;

const BASE_INITIAL_TICKER_DATA: TickerData = {
  price: INITIAL_PRICE,
  priceVnd: Math.round(INITIAL_PRICE * P2P_RATE),
  p2pUsdtVndRate: P2P_RATE,
  officialUsdVndRate: OFFICIAL_RATE,
  p2pPremiumPercent: parseFloat((((P2P_RATE - OFFICIAL_RATE) / OFFICIAL_RATE) * 100).toFixed(2)),
  change24h: 1.45,
  high24h: 76800,
  low24h: 74900,
  volume24h: 92000,
  lastUpdated: Date.now(),
  priceDirection: 'neutral',
};

function loadInitialTickerData(): TickerData {
  if (typeof window === 'undefined') return BASE_INITIAL_TICKER_DATA;
  try {
    const raw = window.localStorage.getItem(LAST_LIVE_TICKER_KEY);
    if (!raw) return BASE_INITIAL_TICKER_DATA;
    const saved = JSON.parse(raw) as Partial<TickerData>;
    if (
      typeof saved?.price === 'number' &&
      Number.isFinite(saved.price) &&
      saved.price > 1000 &&
      Math.round(saved.price) !== INITIAL_PRICE &&
      typeof saved?.lastUpdated === 'number' &&
      Date.now() - saved.lastUpdated < 7 * 86400_000
    ) {
      const p2pRate =
        typeof saved.p2pUsdtVndRate === 'number' && saved.p2pUsdtVndRate > 20000
          ? saved.p2pUsdtVndRate
          : P2P_RATE;
      const officialRate =
        typeof saved.officialUsdVndRate === 'number' && saved.officialUsdVndRate > 20000
          ? saved.officialUsdVndRate
          : OFFICIAL_RATE;
      return {
        ...BASE_INITIAL_TICKER_DATA,
        price: saved.price,
        priceVnd: Math.round(saved.price * p2pRate),
        p2pUsdtVndRate: p2pRate,
        officialUsdVndRate: officialRate,
        p2pPremiumPercent:
          typeof saved.p2pPremiumPercent === 'number' && Number.isFinite(saved.p2pPremiumPercent)
            ? saved.p2pPremiumPercent
            : BASE_INITIAL_TICKER_DATA.p2pPremiumPercent,
        change24h:
          typeof saved.change24h === 'number' && Number.isFinite(saved.change24h)
            ? saved.change24h
            : BASE_INITIAL_TICKER_DATA.change24h,
        high24h:
          typeof saved.high24h === 'number' && saved.high24h > 1000
            ? saved.high24h
            : saved.price,
        low24h:
          typeof saved.low24h === 'number' && saved.low24h > 1000
            ? saved.low24h
            : saved.price,
        lastUpdated: saved.lastUpdated,
      };
    }
  } catch {}
  return BASE_INITIAL_TICKER_DATA;
}

export const INITIAL_TICKER_DATA: TickerData = loadInitialTickerData();

/**
 * High-Frequency Isolated Store (1Hz WebSocket Price & 24h Change Only).
 * Decouples fast sub-second price ticks from heavy econometric models.
 */
export const useTickerStore = create<TickerState>((set, get) => ({
  ticker: INITIAL_TICKER_DATA,
  isLiveConnected: false,
  isStale: false,

  updateTicker: (tickerUpdate: Partial<TickerData>) => {
    const oldPrice = get().ticker.price;
    const newPrice = tickerUpdate.price ?? oldPrice;
    const direction: 'up' | 'down' | 'neutral' =
      newPrice > oldPrice ? 'up' : newPrice < oldPrice ? 'down' : 'neutral';

    const nextTicker: TickerData = {
      ...get().ticker,
      ...tickerUpdate,
      price: newPrice,
      priceDirection: direction,
      priceVnd:
        tickerUpdate.priceVnd ??
        Math.round(newPrice * (tickerUpdate.p2pUsdtVndRate ?? get().ticker.p2pUsdtVndRate)),
      lastUpdated: tickerUpdate.lastUpdated ?? Date.now(),
    };

    set({
      ticker: nextTicker,
      isLiveConnected: true,
      isStale: false,
    });

    if (
      typeof window !== 'undefined' &&
      newPrice > 1000 &&
      Math.round(newPrice) !== INITIAL_PRICE &&
      Date.now() - lastTickerPersistMs >= 3000
    ) {
      lastTickerPersistMs = Date.now();
      try {
        window.localStorage.setItem(
          LAST_LIVE_TICKER_KEY,
          JSON.stringify({
            price: nextTicker.price,
            change24h: nextTicker.change24h,
            high24h: nextTicker.high24h,
            low24h: nextTicker.low24h,
            p2pUsdtVndRate: nextTicker.p2pUsdtVndRate,
            officialUsdVndRate: nextTicker.officialUsdVndRate,
            p2pPremiumPercent: nextTicker.p2pPremiumPercent,
            lastUpdated: nextTicker.lastUpdated,
          })
        );
      } catch {}
    }
  },

  setLiveConnected: (connected: boolean) => set({ isLiveConnected: connected }),
  markStale: () => set({ isStale: true }),
}));

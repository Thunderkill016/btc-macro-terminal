import { create } from 'zustand';
import { EdgeSsrBootstrapSnapshot, TickerData } from '../types';
import { VIETNAM_FINANCIAL_BENCHMARKS } from '../data/historicalSeed';
import { CLOCK_SKEW_TOLERANCE_MS } from '../lib/spotStatus';

export interface TickerState {
  ticker: TickerData;
  isSpotHydrated: boolean;
  isLiveConnected: boolean;
  isStale: boolean;
  updateTicker: (update: Partial<TickerData>) => void;
  setLiveConnected: (connected: boolean) => void;
  markStale: () => void;
}

const LEGACY_SEED_PRICE = 75925;
const P2P_RATE = VIETNAM_FINANCIAL_BENCHMARKS.p2pUsdtVndRate;
const OFFICIAL_RATE = VIETNAM_FINANCIAL_BENCHMARKS.officialUsdVndRate;
const LAST_LIVE_TICKER_KEY = 'btc_terminal_last_live_ticker_v1';
let lastTickerPersistMs = 0;

export function readSsrBootstrapSnapshot(): EdgeSsrBootstrapSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const win = window as unknown as { __BTC_INITIAL_SNAPSHOT__?: EdgeSsrBootstrapSnapshot };
    const snap = win.__BTC_INITIAL_SNAPSHOT__;
    if (snap && typeof snap.price === 'number' && Number.isFinite(snap.price) && snap.price > 1000) {
      return snap;
    }
    if (typeof document !== 'undefined') {
      const el = document.getElementById('btc-ssr-snapshot');
      if (el?.textContent) {
        const parsed = JSON.parse(el.textContent) as EdgeSsrBootstrapSnapshot;
        if (parsed && typeof parsed.price === 'number' && Number.isFinite(parsed.price) && parsed.price > 1000) {
          win.__BTC_INITIAL_SNAPSHOT__ = parsed;
          return parsed;
        }
      }
    }
  } catch {}
  return null;
}

const NODE_TEST_TICKER_DATA: TickerData = {
  price: LEGACY_SEED_PRICE,
  priceVnd: Math.round(LEGACY_SEED_PRICE * P2P_RATE),
  p2pUsdtVndRate: P2P_RATE,
  officialUsdVndRate: OFFICIAL_RATE,
  p2pPremiumPercent: parseFloat((((P2P_RATE - OFFICIAL_RATE) / OFFICIAL_RATE) * 100).toFixed(2)),
  change24h: 0,
  high24h: LEGACY_SEED_PRICE,
  low24h: LEGACY_SEED_PRICE,
  volume24h: 0,
  lastUpdated: Date.now(),
  priceDirection: 'neutral',
};

const COLD_UNHYDRATED_TICKER_DATA: TickerData = {
  price: 0,
  priceVnd: 0,
  p2pUsdtVndRate: P2P_RATE,
  officialUsdVndRate: OFFICIAL_RATE,
  p2pPremiumPercent: parseFloat((((P2P_RATE - OFFICIAL_RATE) / OFFICIAL_RATE) * 100).toFixed(2)),
  change24h: 0,
  high24h: 0,
  low24h: 0,
  volume24h: 0,
  lastUpdated: 0,
  priceDirection: 'neutral',
};

function loadInitialTickerState(): { ticker: TickerData; isSpotHydrated: boolean } {
  if (typeof window === 'undefined') {
    return { ticker: NODE_TEST_TICKER_DATA, isSpotHydrated: true };
  }

  // Priority 1: Edge SSR D1/Worker Snapshot injected into <head>
  const ssr = readSsrBootstrapSnapshot();
  if (ssr) {
    const validP2p = Number.isFinite(ssr.p2pUsdtVndRate) && ssr.p2pUsdtVndRate > 20000;
    const p2pRate = validP2p ? ssr.p2pUsdtVndRate : P2P_RATE;
    const officialRate = ssr.officialUsdVndRate > 20000 ? ssr.officialUsdVndRate : OFFICIAL_RATE;
    return {
      isSpotHydrated: true,
      ticker: {
        price: ssr.price,
        spotSource: 'ssr',
        spotVenues: Array.isArray(ssr.spotSources) ? ssr.spotSources.filter(v => typeof v === 'string') : [],
        p2pSource: validP2p && ssr.p2pSource !== 'fallback_model'
          ? (typeof ssr.p2pSource === 'string' ? ssr.p2pSource : 'snapshot') : 'fallback_model',
        priceVnd: Math.round(ssr.price * p2pRate),
        p2pUsdtVndRate: p2pRate,
        officialUsdVndRate: officialRate,
        p2pPremiumPercent: parseFloat((((p2pRate - officialRate) / officialRate) * 100).toFixed(2)),
        change24h: Number.isFinite(ssr.change24h) ? ssr.change24h : 0,
        high24h: ssr.high24h > 1000 ? ssr.high24h : ssr.price,
        low24h: ssr.low24h > 1000 ? ssr.low24h : ssr.price,
        volume24h: Number.isFinite(ssr.volume24h) ? ssr.volume24h : 0,
        lastUpdated: ssr.lastUpdated > 0 ? ssr.lastUpdated : 0,
        priceDirection: 'neutral',
      },
    };
  }

  // Priority 2: Fresh persisted localStorage snapshot (< 24h, excluding legacy 75925 seed)
  try {
    const raw = window.localStorage.getItem(LAST_LIVE_TICKER_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<TickerData>;
      if (
        typeof saved?.price === 'number' &&
        Number.isFinite(saved.price) &&
        saved.price > 1000 &&
        Math.round(saved.price) !== LEGACY_SEED_PRICE &&
        typeof saved?.lastUpdated === 'number' &&
        saved.lastUpdated <= Date.now() + CLOCK_SKEW_TOLERANCE_MS &&
        Math.max(0, Date.now() - saved.lastUpdated) < 24 * 3600_000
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
          isSpotHydrated: true,
          ticker: {
            ...COLD_UNHYDRATED_TICKER_DATA,
            price: saved.price,
            spotSource: 'local_cache',
            p2pSource: 'local_cache',
            cachedFeed: saved.spotSource === 'binance_ws' || saved.spotSource === 'binance_rest' ? saved.spotSource : undefined,
            spotEventAt: saved.spotEventAt,
            priceVnd: Math.round(saved.price * p2pRate),
            p2pUsdtVndRate: p2pRate,
            officialUsdVndRate: officialRate,
            p2pPremiumPercent:
              typeof saved.p2pPremiumPercent === 'number' && Number.isFinite(saved.p2pPremiumPercent)
                ? saved.p2pPremiumPercent
                : COLD_UNHYDRATED_TICKER_DATA.p2pPremiumPercent,
            change24h:
              typeof saved.change24h === 'number' && Number.isFinite(saved.change24h)
                ? saved.change24h
                : 0,
            high24h:
              typeof saved.high24h === 'number' && saved.high24h > 1000
                ? saved.high24h
                : saved.price,
            low24h:
              typeof saved.low24h === 'number' && saved.low24h > 1000
                ? saved.low24h
                : saved.price,
            lastUpdated: saved.lastUpdated,
          },
        };
      }
    }
  } catch {}

  // Priority 3: True cold browser load without SSR/cache -> shimmer skeleton until live response
  return { ticker: COLD_UNHYDRATED_TICKER_DATA, isSpotHydrated: false };
}

const INITIAL_TICKER_BOOT = loadInitialTickerState();
export const INITIAL_TICKER_DATA: TickerData = INITIAL_TICKER_BOOT.ticker;

/**
 * High-Frequency Isolated Store (1Hz WebSocket Price & 24h Change Only).
 * Decouples fast sub-second price ticks from heavy econometric models.
 */
export const useTickerStore = create<TickerState>((set, get) => ({
  ticker: INITIAL_TICKER_DATA,
  isSpotHydrated: INITIAL_TICKER_BOOT.isSpotHydrated,
  isLiveConnected: false,
  isStale: false,

  updateTicker: (tickerUpdate: Partial<TickerData>) => {
    const previous = get().ticker;
    const oldPrice = previous.price;
    const hasPrice = tickerUpdate.price !== undefined;
    if (hasPrice && (!Number.isFinite(tickerUpdate.price) || tickerUpdate.price! <= 0)) return;
    const received = tickerUpdate.lastUpdated ?? Date.now();
    const event = tickerUpdate.spotEventAt;
    const fromFeed = tickerUpdate.spotSource === 'binance_ws' || tickerUpdate.spotSource === 'binance_rest';
    if (
      fromFeed &&
      event !== undefined &&
      (!Number.isSafeInteger(event) || event <= 0 || event > received + CLOCK_SKEW_TOLERANCE_MS)
    ) return;
    if (
      fromFeed &&
      event &&
      previous.spotEventAt &&
      previous.spotEventAt <= received + CLOCK_SKEW_TOLERANCE_MS &&
      event < previous.spotEventAt
    ) return;
    const newPrice = tickerUpdate.price ?? oldPrice;
    const direction: 'up' | 'down' | 'neutral' =
      oldPrice > 0 && newPrice > oldPrice
        ? 'up'
        : oldPrice > 0 && newPrice < oldPrice
        ? 'down'
        : 'neutral';

    const nextTicker: TickerData = {
      ...get().ticker,
      ...tickerUpdate,
      price: newPrice,
      priceDirection: direction,
      priceVnd:
        tickerUpdate.priceVnd ??
        Math.round(newPrice * (tickerUpdate.p2pUsdtVndRate ?? get().ticker.p2pUsdtVndRate)),
      lastUpdated: hasPrice ? received : previous.lastUpdated,
      spotSource: hasPrice ? tickerUpdate.spotSource : previous.spotSource,
      spotEventAt: hasPrice ? event : previous.spotEventAt,
    };

    // 24H range can never exclude the live Spot (REST 24h stats lag the WebSocket price)
    if (newPrice > 1000) {
      if (nextTicker.low24h > 1000) nextTicker.low24h = Math.min(nextTicker.low24h, newPrice);
      if (nextTicker.high24h > 1000) nextTicker.high24h = Math.max(nextTicker.high24h, newPrice);
    }

    const hydrated = get().isSpotHydrated || (typeof newPrice === 'number' && newPrice > 1000);
    set({
      ticker: nextTicker,
      isSpotHydrated: hydrated,
      isLiveConnected: hasPrice ? fromFeed : get().isLiveConnected,
      isStale: hasPrice ? !fromFeed : get().isStale,
    });

    if (
      fromFeed && hasPrice && typeof window !== 'undefined' &&
      newPrice > 1000 &&
      Math.round(newPrice) !== LEGACY_SEED_PRICE &&
      Date.now() - lastTickerPersistMs >= 3000
    ) {
      lastTickerPersistMs = Date.now();
      try {
        window.localStorage.setItem(
          LAST_LIVE_TICKER_KEY,
          JSON.stringify({
            price: nextTicker.price,
            spotSource: nextTicker.spotSource,
            change24h: nextTicker.change24h,
            high24h: nextTicker.high24h,
            low24h: nextTicker.low24h,
            p2pUsdtVndRate: nextTicker.p2pUsdtVndRate,
            officialUsdVndRate: nextTicker.officialUsdVndRate,
            p2pPremiumPercent: nextTicker.p2pPremiumPercent,
            lastUpdated: nextTicker.lastUpdated,
            spotEventAt: nextTicker.spotEventAt,
          })
        );
      } catch {}
    }
  },

  setLiveConnected: (connected: boolean) => set({ isLiveConnected: connected }),
  markStale: () => set({ isStale: true }),
}));

import { computePortfolioSummaryWAC } from '../../domain/models/portfolio';
import type {
  CurrencyCode,
  ExperienceMode,
  Locale,
  PortfolioSummary,
  PortfolioTransaction,
  ResolvedTheme,
  ThemePreference,
  WatchOnlyColdWalletEntry,
} from '../../types';

export const THEME_STORAGE_KEY = 'btc_terminal_theme_v1';
export const CURRENCY_STORAGE_KEY = 'btc_terminal_currency_v1';
export const SIDEBAR_STORAGE_KEY = 'btc_terminal_sidebar_collapsed_v1';
export const EXPERIENCE_MODE_STORAGE_KEY = 'btc_terminal_experience_mode_v1';

export function readStoredExperienceMode(): ExperienceMode {
  if (typeof window === 'undefined') return 'simple';
  try {
    const raw = window.localStorage.getItem(EXPERIENCE_MODE_STORAGE_KEY);
    if (raw === 'pro' || raw === 'simple') return raw;
  } catch {}
  return 'simple';
}

export function readStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'light';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'light' || raw === 'dark' || raw === 'system') return raw;
  } catch {}
  return 'light';
}

export function readSystemResolvedTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveThemePreference(pref: ThemePreference): ResolvedTheme {
  return pref === 'system' ? readSystemResolvedTheme() : pref;
}

export function syncThemeToDom(pref: ThemePreference, resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', pref === 'system' ? 'light dark' : pref);
  }
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved === 'light');
  root.setAttribute('data-theme', resolved);
}

export function readStoredCurrency(): CurrencyCode {
  if (typeof window === 'undefined') return 'USD';
  try {
    const raw = window.localStorage.getItem(CURRENCY_STORAGE_KEY);
    if (raw === 'USD' || raw === 'VND') return raw;
  } catch {}
  return 'USD';
}

export function readStoredSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
  } catch {}
  return false;
}

// moved to store = 0;
// moved to store: ReturnType<typeof setTimeout> | null = null;
// moved to store: Promise<void> | null = null;

export const STORAGE_PORTFOLIO_KEY = 'btc_terminal_portfolio_ledger_v1';
export const STORAGE_LOCALE_KEY = 'btc_terminal_locale_v3';
export const STORAGE_BINANCE_KEYS = 'btc_terminal_binance_keys_v1';
export const STORAGE_WATCH_WALLETS_KEY = 'btc_terminal_watch_wallets_v1';

export function loadInitialWatchOnlyWallets(): WatchOnlyColdWalletEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_WATCH_WALLETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (w) => w && typeof w.id === 'string' && typeof w.address === 'string' && w.address.length >= 20
        );
      }
    }
  } catch {}
  return [];
}

export function persistWatchOnlyWallets(wallets: WatchOnlyColdWalletEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_WATCH_WALLETS_KEY, JSON.stringify(wallets));
  } catch {}
}

export function loadInitialBinanceKeys(): { apiKey: string; apiSecret: string } {
  try {
    const raw = localStorage.getItem(STORAGE_BINANCE_KEYS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
          apiSecret: '', // In-memory session only
        };
      }
    }
  } catch {}
  return { apiKey: '', apiSecret: '' };
}

export function loadInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_LOCALE_KEY);
    if (saved === 'en' || saved === 'vi') return saved;
  } catch {}
  return 'vi';
}

export function loadInitialPortfolio(): PortfolioTransaction[] {
  try {
    const raw = localStorage.getItem(STORAGE_PORTFOLIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

export const computePortfolioSummary = (
  txs: PortfolioTransaction[],
  price: number
): PortfolioSummary => {
  return computePortfolioSummaryWAC(txs, price);
};


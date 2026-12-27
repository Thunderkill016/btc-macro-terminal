
import type {
  WorkerConfluenceResult,
} from '../../../src/domain/quant/sharedCoreMath';
import type {
  InstitutionalCommandDeskResult,
  InstitutionalTearsheetRow,
  OrnsteinUhlenbeckConePoint,
} from '../../../src/domain/quant/institutionalQuantEngine';

export interface Env {
  DB: D1Database;
  AI?: Ai;
  THUNDERFEED?: Fetcher;
  ATORYN?: Fetcher;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_PUBLIC_CHANNEL_ID?: string;
  TELEGRAM_TOPIC_CATALYST?: string;
  TELEGRAM_TOPIC_DERIVATIVES?: string;
  TELEGRAM_TOPIC_SIGNALS?: string;
  TELEGRAM_TOPIC_BRIEF?: string;
  ADMIN_API_SECRET?: string;
  BINANCE_API_KEY?: string;
  BINANCE_API_SECRET?: string;
  GLASSNODE_API_KEY?: string;
  CRYPTOQUANT_API_KEY?: string;
  COINGLASS_API_KEY?: string;
  FRED_API_KEY?: string;
  BGEOMETRICS_API_KEY?: string;
  DERIV_RELAY_URL?: string;
  DERIV_RELAY_TOKEN?: string;
  LEDGER_ED25519_PRIVATE_KEY_JWK?: string;
  ENVIRONMENT?: string;
}

export type Locale = 'vi' | 'en';
export type ExperienceMode = 'simple' | 'pro';
export type DcaFrequency = 'daily' | 'weekly' | 'monthly';
export type UserPersona = 'spot' | 'trader' | 'hybrid';

export interface DailyMetricRow {
  date: string;
  close_price: number;
  sma200d: number;
  sma200w: number;
  geom200d: number;
  rsi14: number;
  ahr999: number;
  mayer_multiple: number;
  fear_greed: number;
  etf_netflow_usd: number;
  dxy: number;
  us10y: number;
  vnd_p2p_rate: number;
  confluence_score: number;
}

export interface MacroShockRow {
  id: number;
  timestamp: number;
  category: 'FED' | 'WAR' | 'ONCHAIN' | 'ETF';
  headline: string;
  btc_price_at_event: number;
  pct_change_1h: number;
  is_bear_trap: number;
}

export interface AlertSubscriberRow {
  telegram_chat_id: string;
  min_confluence_score: number;
  max_mempool_fee: number;
  exchange_uid: string | null;
  alert_limit_tier?: number;
  alert_bear_trap?: number;
  alert_daily_briefing?: number;
  alert_fee_sniper?: number;
  alert_cycle_exit?: number;
  alert_breaking_news?: number;
  alert_macro_calendar?: number;
  last_fee_above_threshold?: number;
  created_at: number;
}

export interface UserProfileRow {
  telegram_chat_id: string;
  lang: Locale;
  mode?: ExperienceMode;
  persona?: UserPersona;
  dca_frequency?: DcaFrequency;
  quiet_start_utc?: number | null;
  quiet_end_utc?: number | null;
  referred_by?: string | null;
  monthly_budget: number;
  min_confluence_score: number;
  max_mempool_fee: number;
  binance_api_key?: string;
  binance_api_secret?: string;
  updated_at: number;
}

export interface SpotTransactionRow {
  id: number;
  telegram_chat_id: string;
  side?: 'BUY' | 'SELL';
  usd_amount: number;
  btc_price: number;
  btc_amount: number;
  created_at: number;
}

export interface UserWatchWalletRow {
  id: number;
  telegram_chat_id: string;
  address: string;
  label: string;
  last_confirmed_sats: number;
  last_utxo_count: number;
  created_at: number;
  updated_at: number;
}

export interface V3DailyLimitAnchor {
  basis?: import('../../../src/domain/quant/v3/dailyLimits').ClosedDay;
  dateUtc: string;
  openSpotUsd: number;
  tier2LimitUsd: number;
  tier3LimitUsd: number;
  tier2Weight: number;
  tier3Weight: number;
  tier2Rationale: string;
  tier3Rationale: string;
  valuationMultiplier: number;
  headwindIndex: number;
  longMagnetUsd: number | null;
  anchoredAtUtc: string;
}

export type ConfluenceResult = WorkerConfluenceResult;

export interface LiveMarketSnapshot {
  price: number;
  priceChange24h: number;
  pctChange1h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  fundingRate: number;
  mempool: {
    fastestFee: number;
    halfHourFee: number;
    economyFee: number;
  };
  fearGreed: {
    asOf?: string;
    value: number;
    labelVi: string;
    labelEn: string;
  };
  p2pUsdtVnd: number;
  p2pSource?: import('../services/vietnamFxService').LiveVietnamFxSnapshot['source'];
  officialUsdVnd: number;
  p2pPremiumPercent: number;
  dailyClose?: import('../../../src/domain/quant/v3/dailyLimits').ClosedDay | null;
  dailyBasis?: import('../../../src/domain/quant/canonicalSnapshot').CandleBasis;
  weeklyBasis?: import('../../../src/domain/quant/canonicalSnapshot').CandleBasis;
  dailyCloses: number[];
  weeklyCloses: number[];
  coinMetricsRealizedPrice?: number;
  sth155dVwap?: number;
  realizedVol30d?: number;
  spotSources?: string[];
  spotSpreadPct?: number | null;
  timestamp: number;
}

export interface EdgeQuantSnapshot {
  daysSince: number;
  fairValue: number;
  sma200d: number;
  geom200d: number;
  sma200w: number;
  rsi14: number;
  rsi14w?: number;
  ahr999: number;
  legacyAhr999: number;
  mayer: number;
  modAhr999: number;
  realizedPrice: number | null;
  trueMarketMean: number;
  sth155dVwap: number;
  realizedVolPct: number;
  mvrv: number | null;
  avivRatio: number;
  conf: ConfluenceResult;
  institutional: InstitutionalCommandDeskResult & {dataProvenance?: {regime_is_fallback: boolean}};
  ouSeries: OrnsteinUhlenbeckConePoint[];
  tearsheet: InstitutionalTearsheetRow[];
}

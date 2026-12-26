/**
 * ==============================================================================
 * Telegram User Profiles, Per-Channel Alert Preferences & WAC Spot Ledger (v9.0)
 * ==============================================================================
 * - Zero Binance API secrets stored in D1 (scrubs any legacy credentials).
 * - Syncs Simple vs Pro mode and DCA cadence (daily/weekly/monthly) with Web.
 * - Tracks 5 real alert channels:
 *     ON  by default: Limit T2/T3 touch, Bear-Trap flush
 *     OFF by default: Morning briefing, Mempool fee sniper, Cycle exit/overheat
 * - Implements full chronological BUY & SELL Weighted Average Cost (WAC) ledger.
 */

import type {
  AlertSubscriberRow,
  DcaFrequency,
  Env,
  ExperienceMode,
  Locale,
  SpotTransactionRow,
  UserPersona,
  UserProfileRow,
  UserWatchWalletRow,
} from '../core/types';

export type AlertChannelKey = 'limit' | 'bear' | 'daily' | 'fee' | 'exit' | 'news' | 'cal';

export interface NormalizedAlertSubscription {
  telegram_chat_id: string;
  min_confluence_score: number;
  max_mempool_fee: number;
  exchange_uid: string | null;
  alert_limit_tier: 0 | 1;
  alert_bear_trap: 0 | 1;
  alert_daily_briefing: 0 | 1;
  alert_fee_sniper: 0 | 1;
  alert_cycle_exit: 0 | 1;
  alert_breaking_news: 0 | 1;
  alert_macro_calendar: 0 | 1;
  last_fee_above_threshold: 0 | 1;
  created_at: number;
}

export interface PortfolioSummaryResult {
  totalUsd: number;
  totalInvestedUsd: number;
  totalBtc: number;
  totalSats: number;
  avgCostBasis: number;
  currentValue: number;
  pnlUsd: number;
  pnlPercent: number;
  realizedPnlUsd: number;
  recoveryPriceX2: number;
  txCount: number;
  recentTxs: SpotTransactionRow[];
}

function normalizeMode(raw: unknown): ExperienceMode {
  return raw === 'pro' ? 'pro' : 'simple';
}

function normalizePersona(raw: unknown): UserPersona {
  if (raw === 'trader' || raw === 'hybrid' || raw === 'spot') return raw;
  return 'spot';
}

function normalizeHourUtc(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const h = Math.floor(n);
  return h >= 0 && h <= 23 ? h : null;
}

export function isWithinQuietHours(
  startUtc: number | null | undefined,
  endUtc: number | null | undefined,
  nowMs = Date.now()
): boolean {
  const s = normalizeHourUtc(startUtc);
  const e = normalizeHourUtc(endUtc);
  if (s === null || e === null || s === e) return false;
  const hour = new Date(nowMs).getUTCHours();
  if (s < e) return hour >= s && hour < e;
  // Wrap-around across UTC midnight (e.g., 16 -> 0 UTC = 23:00 -> 07:00 VN)
  return hour >= s || hour < e;
}

function normalizeFrequency(raw: unknown): DcaFrequency {
  if (raw === 'daily' || raw === 'weekly' || raw === 'monthly') return raw;
  return 'monthly';
}

function normalizeProfile(row: UserProfileRow | null | undefined, chatId: string): UserProfileRow {
  return {
    telegram_chat_id: row?.telegram_chat_id || chatId,
    lang: row?.lang === 'en' ? 'en' : 'vi',
    mode: normalizeMode(row?.mode),
    persona: normalizePersona(row?.persona),
    dca_frequency: normalizeFrequency(row?.dca_frequency),
    quiet_start_utc: normalizeHourUtc(row?.quiet_start_utc),
    quiet_end_utc: normalizeHourUtc(row?.quiet_end_utc),
    referred_by: typeof row?.referred_by === 'string' && row.referred_by.trim() ? row.referred_by.trim() : null,
    monthly_budget:
      typeof row?.monthly_budget === 'number' && Number.isFinite(row.monthly_budget) && row.monthly_budget > 0
        ? row.monthly_budget
        : 500,
    min_confluence_score:
      typeof row?.min_confluence_score === 'number' && Number.isFinite(row.min_confluence_score)
        ? row.min_confluence_score
        : 75,
    max_mempool_fee:
      typeof row?.max_mempool_fee === 'number' && Number.isFinite(row.max_mempool_fee)
        ? row.max_mempool_fee
        : 10,
    binance_api_key: '',
    binance_api_secret: '',
    updated_at: row?.updated_at ?? Date.now(),
  };
}

function normalizeAlertSubscription(
  row: Partial<AlertSubscriberRow> | null | undefined,
  chatId: string
): NormalizedAlertSubscription {
  return {
    telegram_chat_id: row?.telegram_chat_id || chatId,
    min_confluence_score:
      typeof row?.min_confluence_score === 'number' && Number.isFinite(row.min_confluence_score)
        ? row.min_confluence_score
        : 75,
    max_mempool_fee:
      typeof row?.max_mempool_fee === 'number' && Number.isFinite(row.max_mempool_fee)
        ? row.max_mempool_fee
        : 10,
    exchange_uid: row?.exchange_uid ?? null,
    alert_limit_tier: row?.alert_limit_tier === 0 ? 0 : 1,
    alert_bear_trap: row?.alert_bear_trap === 0 ? 0 : 1,
    alert_daily_briefing: row?.alert_daily_briefing === 1 ? 1 : 0,
    alert_fee_sniper: row?.alert_fee_sniper === 1 ? 1 : 0,
    alert_cycle_exit: row?.alert_cycle_exit === 1 ? 1 : 0,
    alert_breaking_news: row?.alert_breaking_news === 1 ? 1 : 0,
    alert_macro_calendar: row?.alert_macro_calendar === 1 ? 1 : 0,
    last_fee_above_threshold: row?.last_fee_above_threshold === 0 ? 0 : 1,
    created_at: row?.created_at ?? Date.now(),
  };
}

export async function hasExistingUserProfile(env: Env, chatId: string): Promise<boolean> {
  try {
    const row = await env.DB.prepare(
      'SELECT telegram_chat_id FROM user_profiles WHERE telegram_chat_id = ? LIMIT 1'
    )
      .bind(chatId)
      .first<{ telegram_chat_id?: string }>();
    return Boolean(row?.telegram_chat_id);
  } catch {
    return true;
  }
}

export async function ensureSubscriberDefaults(env: Env, chatId: string): Promise<void> {
  const now = Date.now();
  try {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO alert_subscribers
         (telegram_chat_id, min_confluence_score, max_mempool_fee, alert_limit_tier, alert_bear_trap, alert_daily_briefing, alert_fee_sniper, alert_cycle_exit, last_fee_above_threshold, created_at)
       VALUES (?, 75, 10, 1, 1, 0, 0, 0, 1, ?)`
    )
      .bind(chatId, now)
      .run();
  } catch {
    // Fallback for test mocks or pre-v60 schemas
    await env.DB.prepare(
      `INSERT OR IGNORE INTO alert_subscribers (telegram_chat_id, min_confluence_score, max_mempool_fee, created_at)
       VALUES (?, 75, 10, ?)`
    )
      .bind(chatId, now)
      .run()
      .catch(() => {});
  }
}

export async function scrubLegacyBinanceKeys(env: Env, chatId?: string): Promise<number> {
  try {
    if (chatId) {
      const res = await env.DB.prepare(
        `UPDATE user_profiles
         SET binance_api_key = '', binance_api_secret = '', updated_at = ?
         WHERE telegram_chat_id = ?
           AND (COALESCE(binance_api_key, '') != '' OR COALESCE(binance_api_secret, '') != '')`
      )
        .bind(Date.now(), chatId)
        .run();
      return res.meta.changes || 0;
    }
    const res = await env.DB.prepare(
      `UPDATE user_profiles
       SET binance_api_key = '', binance_api_secret = ''
       WHERE COALESCE(binance_api_key, '') != '' OR COALESCE(binance_api_secret, '') != ''`
    ).run();
    return res.meta.changes || 0;
  } catch {
    return 0;
  }
}

export async function getUserProfile(env: Env, chatId: string): Promise<UserProfileRow> {
  try {
    const row = await env.DB.prepare(
      'SELECT * FROM user_profiles WHERE telegram_chat_id = ?'
    )
      .bind(chatId)
      .first<UserProfileRow>();

    if (row) {
      if (row.binance_api_key || row.binance_api_secret) {
        void scrubLegacyBinanceKeys(env, chatId);
      }
      return normalizeProfile(row, chatId);
    }

    const now = Date.now();
    try {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO user_profiles
           (telegram_chat_id, lang, mode, dca_frequency, monthly_budget, min_confluence_score, max_mempool_fee, binance_api_key, binance_api_secret, updated_at)
         VALUES (?, 'vi', 'simple', 'monthly', 500, 75, 10, '', '', ?)`
      )
        .bind(chatId, now)
        .run();
    } catch {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO user_profiles
           (telegram_chat_id, lang, monthly_budget, min_confluence_score, max_mempool_fee, updated_at)
         VALUES (?, 'vi', 500, 75, 10, ?)`
      )
        .bind(chatId, now)
        .run()
        .catch(() => {});
    }

    await ensureSubscriberDefaults(env, chatId);
    return normalizeProfile(null, chatId);
  } catch {
    return normalizeProfile(null, chatId);
  }
}

export async function getAlertSubscription(
  env: Env,
  chatId: string
): Promise<NormalizedAlertSubscription> {
  try {
    const row = await env.DB.prepare(
      'SELECT * FROM alert_subscribers WHERE telegram_chat_id = ?'
    )
      .bind(chatId)
      .first<AlertSubscriberRow>();
    if (!row) {
      await ensureSubscriberDefaults(env, chatId);
      return normalizeAlertSubscription(null, chatId);
    }
    return normalizeAlertSubscription(row, chatId);
  } catch {
    return normalizeAlertSubscription(null, chatId);
  }
}

export interface UpsertAlertSubscriptionPatch {
  minConfluenceScore?: number;
  maxMempoolFee?: number;
  exchangeUid?: string | null;
  alertLimitTier?: boolean;
  alertBearTrap?: boolean;
  alertDailyBriefing?: boolean;
  alertFeeSniper?: boolean;
  alertCycleExit?: boolean;
  alertBreakingNews?: boolean;
  alertMacroCalendar?: boolean;
}

export async function upsertAlertSubscription(
  env: Env,
  chatId: string,
  patch: UpsertAlertSubscriptionPatch
): Promise<NormalizedAlertSubscription> {
  const existing = await getAlertSubscription(env, chatId);
  const now = Date.now();
  const minScore =
    typeof patch.minConfluenceScore === 'number' && Number.isFinite(patch.minConfluenceScore)
      ? Math.max(0, Math.min(100, Math.round(patch.minConfluenceScore)))
      : existing.min_confluence_score;
  const maxFee =
    typeof patch.maxMempoolFee === 'number' && Number.isFinite(patch.maxMempoolFee)
      ? Math.max(1, Math.min(200, Math.round(patch.maxMempoolFee)))
      : existing.max_mempool_fee;
  const exchangeUid =
    patch.exchangeUid !== undefined ? patch.exchangeUid : existing.exchange_uid;
  const alertLimit =
    patch.alertLimitTier !== undefined ? (patch.alertLimitTier ? 1 : 0) : existing.alert_limit_tier;
  const alertBear =
    patch.alertBearTrap !== undefined ? (patch.alertBearTrap ? 1 : 0) : existing.alert_bear_trap;
  const alertDaily =
    patch.alertDailyBriefing !== undefined
      ? patch.alertDailyBriefing
        ? 1
        : 0
      : existing.alert_daily_briefing;
  const alertFee =
    patch.alertFeeSniper !== undefined ? (patch.alertFeeSniper ? 1 : 0) : existing.alert_fee_sniper;
  const alertExit =
    patch.alertCycleExit !== undefined ? (patch.alertCycleExit ? 1 : 0) : existing.alert_cycle_exit;
  const alertNews =
    patch.alertBreakingNews !== undefined
      ? patch.alertBreakingNews
        ? 1
        : 0
      : existing.alert_breaking_news;
  const alertCal =
    patch.alertMacroCalendar !== undefined
      ? patch.alertMacroCalendar
        ? 1
        : 0
      : existing.alert_macro_calendar;

  try {
    await env.DB.prepare(
      `INSERT INTO alert_subscribers
         (telegram_chat_id, min_confluence_score, max_mempool_fee, exchange_uid, alert_limit_tier, alert_bear_trap, alert_daily_briefing, alert_fee_sniper, alert_cycle_exit, alert_breaking_news, alert_macro_calendar, last_fee_above_threshold, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
       ON CONFLICT(telegram_chat_id) DO UPDATE SET
         min_confluence_score = excluded.min_confluence_score,
         max_mempool_fee = excluded.max_mempool_fee,
         exchange_uid = excluded.exchange_uid,
         alert_limit_tier = excluded.alert_limit_tier,
         alert_bear_trap = excluded.alert_bear_trap,
         alert_daily_briefing = excluded.alert_daily_briefing,
         alert_fee_sniper = excluded.alert_fee_sniper,
         alert_cycle_exit = excluded.alert_cycle_exit,
         alert_breaking_news = excluded.alert_breaking_news,
         alert_macro_calendar = excluded.alert_macro_calendar`
    )
      .bind(chatId, minScore, maxFee, exchangeUid, alertLimit, alertBear, alertDaily, alertFee, alertExit, alertNews, alertCal, now)
      .run();
  } catch {
    try {
      await env.DB.prepare(
        `INSERT INTO alert_subscribers
           (telegram_chat_id, min_confluence_score, max_mempool_fee, exchange_uid, alert_limit_tier, alert_bear_trap, alert_daily_briefing, alert_fee_sniper, alert_cycle_exit, last_fee_above_threshold, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(telegram_chat_id) DO UPDATE SET
           min_confluence_score = excluded.min_confluence_score,
           max_mempool_fee = excluded.max_mempool_fee,
           exchange_uid = excluded.exchange_uid,
           alert_limit_tier = excluded.alert_limit_tier,
           alert_bear_trap = excluded.alert_bear_trap,
           alert_daily_briefing = excluded.alert_daily_briefing,
           alert_fee_sniper = excluded.alert_fee_sniper,
           alert_cycle_exit = excluded.alert_cycle_exit`
      )
        .bind(chatId, minScore, maxFee, exchangeUid, alertLimit, alertBear, alertDaily, alertFee, alertExit, now)
        .run();
    } catch {
      await env.DB.prepare(
        `INSERT INTO alert_subscribers (telegram_chat_id, min_confluence_score, max_mempool_fee, exchange_uid, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(telegram_chat_id) DO UPDATE SET
           min_confluence_score = excluded.min_confluence_score,
           max_mempool_fee = excluded.max_mempool_fee,
           exchange_uid = excluded.exchange_uid`
      )
        .bind(chatId, minScore, maxFee, exchangeUid, now)
        .run()
        .catch(() => {});
    }
  }

  await env.DB.prepare(
    `UPDATE user_profiles
     SET min_confluence_score = ?, max_mempool_fee = ?, binance_api_key = '', binance_api_secret = '', updated_at = ?
     WHERE telegram_chat_id = ?`
  )
    .bind(minScore, maxFee, now, chatId)
    .run()
    .catch(() => {});

  return {
    telegram_chat_id: chatId,
    min_confluence_score: minScore,
    max_mempool_fee: maxFee,
    exchange_uid: exchangeUid,
    alert_limit_tier: alertLimit as 0 | 1,
    alert_bear_trap: alertBear as 0 | 1,
    alert_daily_briefing: alertDaily as 0 | 1,
    alert_fee_sniper: alertFee as 0 | 1,
    alert_cycle_exit: alertExit as 0 | 1,
    alert_breaking_news: alertNews as 0 | 1,
    alert_macro_calendar: alertCal as 0 | 1,
    last_fee_above_threshold: existing.last_fee_above_threshold,
    created_at: existing.created_at,
  };
}

export async function toggleAlertChannel(
  env: Env,
  chatId: string,
  channel: AlertChannelKey
): Promise<NormalizedAlertSubscription> {
  const cur = await getAlertSubscription(env, chatId);
  const patch: UpsertAlertSubscriptionPatch = {};
  if (channel === 'limit') patch.alertLimitTier = cur.alert_limit_tier === 0;
  if (channel === 'bear') patch.alertBearTrap = cur.alert_bear_trap === 0;
  if (channel === 'daily') patch.alertDailyBriefing = cur.alert_daily_briefing === 0;
  if (channel === 'fee') patch.alertFeeSniper = cur.alert_fee_sniper === 0;
  if (channel === 'exit') patch.alertCycleExit = cur.alert_cycle_exit === 0;
  if (channel === 'news') patch.alertBreakingNews = cur.alert_breaking_news === 0;
  if (channel === 'cal') patch.alertMacroCalendar = cur.alert_macro_calendar === 0;
  return upsertAlertSubscription(env, chatId, patch);
}

export async function updateUserLang(env: Env, chatId: string, lang: Locale): Promise<void> {
  await getUserProfile(env, chatId);
  await env.DB.prepare(
    'UPDATE user_profiles SET lang = ?, updated_at = ? WHERE telegram_chat_id = ?'
  )
    .bind(lang, Date.now(), chatId)
    .run()
    .catch(() => {});
}

export async function setUserLang(env: Env, chatId: string, lang: Locale): Promise<void> {
  return updateUserLang(env, chatId, lang);
}

export async function setUserMode(env: Env, chatId: string, mode: ExperienceMode): Promise<void> {
  await getUserProfile(env, chatId);
  await env.DB.prepare(
    'UPDATE user_profiles SET mode = ?, updated_at = ? WHERE telegram_chat_id = ?'
  )
    .bind(mode, Date.now(), chatId)
    .run()
    .catch(() => {});
}

export async function setUserPersona(env: Env, chatId: string, persona: UserPersona): Promise<void> {
  await getUserProfile(env, chatId);
  await env.DB.prepare(
    'UPDATE user_profiles SET persona = ?, updated_at = ? WHERE telegram_chat_id = ?'
  )
    .bind(persona, Date.now(), chatId)
    .run()
    .catch(() => {});
}

export async function setUserQuietHours(
  env: Env,
  chatId: string,
  startUtc: number | null,
  endUtc: number | null
): Promise<void> {
  await getUserProfile(env, chatId);
  const s = normalizeHourUtc(startUtc);
  const e = normalizeHourUtc(endUtc);
  await env.DB.prepare(
    'UPDATE user_profiles SET quiet_start_utc = ?, quiet_end_utc = ?, updated_at = ? WHERE telegram_chat_id = ?'
  )
    .bind(s, e, Date.now(), chatId)
    .run()
    .catch(() => {});
}

export async function recordReferralIfNew(
  env: Env,
  chatId: string,
  referrerId: string
): Promise<boolean> {
  const cleanRef = (referrerId || '').trim();
  if (!/^-?\d{5,20}$/.test(cleanRef) || cleanRef === chatId) return false;
  await getUserProfile(env, chatId);
  try {
    const res = await env.DB.prepare(
      `UPDATE user_profiles
       SET referred_by = ?, updated_at = ?
       WHERE telegram_chat_id = ?
         AND COALESCE(referred_by, '') = ''`
    )
      .bind(cleanRef, Date.now(), chatId)
      .run();
    return (res.meta?.changes ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function getReferralCount(env: Env, chatId: string): Promise<number> {
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM user_profiles WHERE referred_by = ?`
    )
      .bind(chatId)
      .first<{ cnt?: number }>();
    const n = Number(row?.cnt ?? 0);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

export async function setUserDcaFrequency(
  env: Env,
  chatId: string,
  frequency: DcaFrequency
): Promise<void> {
  await getUserProfile(env, chatId);
  await env.DB.prepare(
    'UPDATE user_profiles SET dca_frequency = ?, updated_at = ? WHERE telegram_chat_id = ?'
  )
    .bind(frequency, Date.now(), chatId)
    .run()
    .catch(() => {});
}

export async function updateUserBudget(env: Env, chatId: string, budget: number): Promise<void> {
  await getUserProfile(env, chatId);
  const safeBudget = Math.max(10, Math.min(10_000_000, Math.round(budget)));
  await env.DB.prepare(
    'UPDATE user_profiles SET monthly_budget = ?, updated_at = ? WHERE telegram_chat_id = ?'
  )
    .bind(safeBudget, Date.now(), chatId)
    .run()
    .catch(() => {});
}

export async function setUserBudget(env: Env, chatId: string, budget: number): Promise<void> {
  return updateUserBudget(env, chatId, budget);
}

export async function updateUserFeeThreshold(
  env: Env,
  chatId: string,
  maxFee: number
): Promise<void> {
  await upsertAlertSubscription(env, chatId, { maxMempoolFee: maxFee });
}

export async function logSpotTransaction(
  env: Env,
  chatId: string,
  usdAmount: number,
  btcPrice: number
): Promise<{ btcAmount: number; sats: number }> {
  const btcAmount = usdAmount / btcPrice;
  const sats = Math.round(btcAmount * 100_000_000);
  const now = Date.now();

  try {
    await env.DB.prepare(
      `INSERT INTO spot_portfolio_transactions (telegram_chat_id, side, usd_amount, btc_price, btc_amount, created_at)
       VALUES (?, 'BUY', ?, ?, ?, ?)`
    )
      .bind(chatId, usdAmount, btcPrice, btcAmount, now)
      .run();
  } catch {
    await env.DB.prepare(
      `INSERT INTO spot_portfolio_transactions (telegram_chat_id, usd_amount, btc_price, btc_amount, created_at)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(chatId, usdAmount, btcPrice, btcAmount, now)
      .run();
  }

  return { btcAmount, sats };
}

export async function logSpotSellTransaction(
  env: Env,
  chatId: string,
  usdAmount: number,
  btcPrice: number
): Promise<{ btcSold: number; satsSold: number; capped: boolean }> {
  const summary = await getPortfolioSummary(env, chatId, btcPrice);
  const heldBtc = summary?.totalBtc ?? 0;
  if (heldBtc <= 1e-8) {
    return { btcSold: 0, satsSold: 0, capped: false };
  }
  const requestedBtc = usdAmount / btcPrice;
  const capped = requestedBtc > heldBtc;
  const actualBtc = Math.min(requestedBtc, heldBtc);
  const actualUsd = actualBtc * btcPrice;
  const satsSold = Math.round(actualBtc * 100_000_000);
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO spot_portfolio_transactions (telegram_chat_id, side, usd_amount, btc_price, btc_amount, created_at)
     VALUES (?, 'SELL', ?, ?, ?, ?)`
  )
    .bind(chatId, actualUsd, btcPrice, actualBtc, now)
    .run();

  return { btcSold: actualBtc, satsSold, capped };
}

export async function logSpotTransactionsBatch(
  env: Env,
  chatId: string,
  rows: Array<{ side: 'BUY' | 'SELL'; usdAmount: number; btcPrice: number; createdAt?: number }>
): Promise<{ inserted: number }> {
  if (!Array.isArray(rows) || rows.length === 0) return { inserted: 0 };
  const baseMs = Date.now();
  const sanitized = rows.slice(0, 100).flatMap((r, idx) => {
    const side: 'BUY' | 'SELL' = r.side === 'SELL' ? 'SELL' : 'BUY';
    const usdAmount = Number(r.usdAmount);
    const btcPrice = Number(r.btcPrice);
    if (
      !Number.isFinite(usdAmount) ||
      usdAmount < 1 ||
      usdAmount > 10_000_000 ||
      !Number.isFinite(btcPrice) ||
      btcPrice <= 100 ||
      btcPrice > 10_000_000
    ) {
      return [];
    }
    const createdAt =
      typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) && r.createdAt > 1_200_000_000_000
        ? Math.floor(r.createdAt)
        : baseMs + idx;
    return [{ side, usdAmount, btcPrice, btcAmount: usdAmount / btcPrice, createdAt }];
  });

  if (sanitized.length === 0) return { inserted: 0 };

  const stmts = sanitized.map((s) =>
    env.DB.prepare(
      `INSERT INTO spot_portfolio_transactions (telegram_chat_id, side, usd_amount, btc_price, btc_amount, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(chatId, s.side, s.usdAmount, s.btcPrice, s.btcAmount, s.createdAt)
  );

  if (typeof env.DB.batch === 'function') {
    await env.DB.batch(stmts);
  } else {
    for (const stmt of stmts) {
      await stmt.run();
    }
  }

  return { inserted: sanitized.length };
}

export async function deleteLastSpotTransaction(
  env: Env,
  chatId: string
): Promise<SpotTransactionRow | null> {
  const latest = await env.DB.prepare(
    `SELECT * FROM spot_portfolio_transactions
     WHERE telegram_chat_id = ?
     ORDER BY created_at DESC, id DESC
     LIMIT 1`
  )
    .bind(chatId)
    .first<SpotTransactionRow>()
    .catch(() => null);

  if (!latest) return null;

  await env.DB.prepare('DELETE FROM spot_portfolio_transactions WHERE id = ? AND telegram_chat_id = ?')
    .bind(latest.id, chatId)
    .run();
  return latest;
}

export async function getPortfolioSummary(
  env: Env,
  chatId: string,
  currentPrice: number
): Promise<PortfolioSummaryResult | null> {
  const txs = await env.DB.prepare(
    'SELECT * FROM spot_portfolio_transactions WHERE telegram_chat_id = ? ORDER BY created_at ASC, id ASC'
  )
    .bind(chatId)
    .all<SpotTransactionRow>();

  const list = txs.results || [];
  if (list.length === 0) return null;

  let remainingBtc = 0;
  let remainingCostUsd = 0;
  let realizedPnlUsd = 0;

  for (const item of list) {
    const side = (item.side || 'BUY').toUpperCase();
    if (side === 'SELL') {
      const sellBtc = Math.min(Math.max(0, item.btc_amount), remainingBtc);
      if (remainingBtc > 0 && sellBtc > 0) {
        const currentWac = remainingCostUsd / remainingBtc;
        const costRemoved = sellBtc * currentWac;
        const proceeds = sellBtc * item.btc_price;
        realizedPnlUsd += proceeds - costRemoved;
        remainingBtc = Math.max(0, remainingBtc - sellBtc);
        remainingCostUsd = Math.max(0, remainingCostUsd - costRemoved);
      }
    } else {
      remainingCostUsd += Math.max(0, item.usd_amount);
      remainingBtc += Math.max(0, item.btc_amount);
    }
  }

  if (remainingBtc <= 1e-8) {
    remainingBtc = 0;
    remainingCostUsd = 0;
  }

  const avgCostBasis = remainingBtc > 0 ? remainingCostUsd / remainingBtc : 0;
  const currentValue = remainingBtc * currentPrice;
  const pnlUsd = currentValue - remainingCostUsd;
  const pnlPercent = remainingCostUsd > 0 ? (pnlUsd / remainingCostUsd) * 100 : 0;
  const totalSats = Math.round(remainingBtc * 100_000_000);
  const recoveryPriceX2 = avgCostBasis * 2;

  return {
    totalUsd: remainingCostUsd,
    totalInvestedUsd: remainingCostUsd,
    totalBtc: remainingBtc,
    totalSats,
    avgCostBasis,
    currentValue,
    pnlUsd,
    pnlPercent,
    realizedPnlUsd,
    recoveryPriceX2,
    txCount: list.length,
    recentTxs: [...list].slice(-5).reverse(),
  };
}

export async function clearPortfolio(env: Env, chatId: string): Promise<number> {
  const res = await env.DB.prepare(
    'DELETE FROM spot_portfolio_transactions WHERE telegram_chat_id = ?'
  )
    .bind(chatId)
    .run();
  return res.meta.changes || 0;
}

export const MAX_WATCH_WALLETS_PER_CHAT = 5;

export async function listUserWatchWallets(
  env: Env,
  chatId: string
): Promise<UserWatchWalletRow[]> {
  try {
    const res = await env.DB.prepare(
      'SELECT * FROM user_watch_wallets WHERE telegram_chat_id = ? ORDER BY created_at ASC LIMIT ?'
    )
      .bind(chatId, MAX_WATCH_WALLETS_PER_CHAT)
      .all<UserWatchWalletRow>();
    return res.results || [];
  } catch {
    return [];
  }
}

export async function upsertUserWatchWallet(
  env: Env,
  chatId: string,
  address: string,
  label: string,
  confirmedSats: number,
  utxoCount: number
): Promise<{ saved: boolean; reason?: 'limit_reached' }> {
  const existing = await listUserWatchWallets(env, chatId);
  const alreadyExists = existing.some((w) => w.address === address);
  if (!alreadyExists && existing.length >= MAX_WATCH_WALLETS_PER_CHAT) {
    return { saved: false, reason: 'limit_reached' };
  }

  const now = Date.now();
  const safeLabel = (label || 'Cold Vault').trim().slice(0, 32) || 'Cold Vault';
  await env.DB.prepare(
    `INSERT INTO user_watch_wallets
       (telegram_chat_id, address, label, last_confirmed_sats, last_utxo_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(telegram_chat_id, address) DO UPDATE SET
       label = excluded.label,
       last_confirmed_sats = excluded.last_confirmed_sats,
       last_utxo_count = excluded.last_utxo_count,
       updated_at = excluded.updated_at`
  )
    .bind(chatId, address, safeLabel, Math.max(0, Math.round(confirmedSats)), Math.max(0, Math.round(utxoCount)), now, now)
    .run();
  return { saved: true };
}

export async function deleteUserWatchWallet(
  env: Env,
  chatId: string,
  target: string
): Promise<number> {
  const cleaned = target.trim();
  if (!cleaned) return 0;
  if (cleaned.toLowerCase() === 'all' || cleaned.toLowerCase() === 'tatca') {
    const res = await env.DB.prepare(
      'DELETE FROM user_watch_wallets WHERE telegram_chat_id = ?'
    )
      .bind(chatId)
      .run();
    return res.meta.changes || 0;
  }
  const res = await env.DB.prepare(
    'DELETE FROM user_watch_wallets WHERE telegram_chat_id = ? AND (address = ? OR lower(label) = lower(?))'
  )
    .bind(chatId, cleaned, cleaned)
    .run();
  return res.meta.changes || 0;
}

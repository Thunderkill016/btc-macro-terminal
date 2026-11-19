
import type { Env, Locale, SpotTransactionRow, UserProfileRow } from '../core/types';

export async function getUserProfile(env: Env, chatId: string): Promise<UserProfileRow> {
  try {
    const row = await env.DB.prepare(
      'SELECT * FROM user_profiles WHERE telegram_chat_id = ?'
    )
      .bind(chatId)
      .first<UserProfileRow>();

    if (row) return row;

    // Default to Vietnamese and $500 monthly budget
    const defaultProfile: UserProfileRow = {
      telegram_chat_id: chatId,
      lang: 'vi',
      monthly_budget: 500,
      min_confluence_score: 75,
      max_mempool_fee: 10,
      updated_at: Date.now(),
    };

    await env.DB.prepare(
      `INSERT OR IGNORE INTO user_profiles (telegram_chat_id, lang, monthly_budget, min_confluence_score, max_mempool_fee, updated_at)
       VALUES (?, 'vi', 500, 75, 10, ?)`
    )
      .bind(chatId, Date.now())
      .run();

    // Also register in alert_subscribers
    await env.DB.prepare(
      `INSERT OR IGNORE INTO alert_subscribers (telegram_chat_id, min_confluence_score, max_mempool_fee, created_at)
       VALUES (?, 75, 10, ?)`
    )
      .bind(chatId, Date.now())
      .run();

    return defaultProfile;
  } catch (e) {
    return {
      telegram_chat_id: chatId,
      lang: 'vi',
      monthly_budget: 500,
      min_confluence_score: 75,
      max_mempool_fee: 10,
      updated_at: Date.now(),
    };
  }
}

export async function updateUserLang(env: Env, chatId: string, lang: Locale): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO user_profiles (telegram_chat_id, lang, monthly_budget, min_confluence_score, max_mempool_fee, updated_at)
       VALUES (?, ?, 500, 75, 10, ?)
       ON CONFLICT(telegram_chat_id) DO UPDATE SET lang = excluded.lang, updated_at = excluded.updated_at`
    )
      .bind(chatId, lang, Date.now())
      .run();
  } catch (e) {
    console.error('Failed to update user lang', e);
  }
}

export async function updateUserBudget(env: Env, chatId: string, budget: number): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO user_profiles (telegram_chat_id, lang, monthly_budget, min_confluence_score, max_mempool_fee, updated_at)
       VALUES (?, 'vi', ?, 75, 10, ?)
       ON CONFLICT(telegram_chat_id) DO UPDATE SET monthly_budget = excluded.monthly_budget, updated_at = excluded.updated_at`
    )
      .bind(chatId, budget, Date.now())
      .run();
  } catch (e) {
    console.error('Failed to update user budget', e);
  }
}

export async function updateUserFeeThreshold(env: Env, chatId: string, maxFee: number): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO user_profiles (telegram_chat_id, lang, monthly_budget, min_confluence_score, max_mempool_fee, updated_at)
       VALUES (?, 'vi', 500, 75, ?, ?)
       ON CONFLICT(telegram_chat_id) DO UPDATE SET max_mempool_fee = excluded.max_mempool_fee, updated_at = excluded.updated_at`
    )
      .bind(chatId, maxFee, Date.now())
      .run();

    await env.DB.prepare(
      `INSERT INTO alert_subscribers (telegram_chat_id, min_confluence_score, max_mempool_fee, created_at)
       VALUES (?, 75, ?, ?)
       ON CONFLICT(telegram_chat_id) DO UPDATE SET max_mempool_fee = excluded.max_mempool_fee`
    )
      .bind(chatId, maxFee, Date.now())
      .run();
  } catch (e) {
    console.error('Failed to update fee threshold', e);
  }
}

export async function logSpotTransaction(
  env: Env,
  chatId: string,
  usdAmount: number,
  btcPrice: number
): Promise<{ btcAmount: number; sats: number }> {
  const btcAmount = usdAmount / btcPrice;
  const sats = Math.round(btcAmount * 100_000_000);

  await env.DB.prepare(
    `INSERT INTO spot_portfolio_transactions (telegram_chat_id, usd_amount, btc_price, btc_amount, created_at)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(chatId, usdAmount, btcPrice, btcAmount, Date.now())
    .run();

  return { btcAmount, sats };
}

export async function getPortfolioSummary(env: Env, chatId: string, currentPrice: number) {
  const txs = await env.DB.prepare(
    'SELECT * FROM spot_portfolio_transactions WHERE telegram_chat_id = ? ORDER BY created_at ASC'
  )
    .bind(chatId)
    .all<SpotTransactionRow>();

  const list = txs.results || [];
  if (list.length === 0) {
    return null;
  }

  let totalUsd = 0;
  let totalBtc = 0;

  for (const item of list) {
    totalUsd += item.usd_amount;
    totalBtc += item.btc_amount;
  }

  const avgCostBasis = totalBtc > 0 ? totalUsd / totalBtc : 0;
  const currentValue = totalBtc * currentPrice;
  const pnlUsd = currentValue - totalUsd;
  const pnlPercent = totalUsd > 0 ? (pnlUsd / totalUsd) * 100 : 0;
  const totalSats = Math.round(totalBtc * 100_000_000);
  const recoveryPriceX2 = avgCostBasis * 2; // At 2x avg cost, selling 25% recovers 50% principal; selling 50% recovers 100%

  return {
    totalUsd,
    totalBtc,
    totalSats,
    avgCostBasis,
    currentValue,
    pnlUsd,
    pnlPercent,
    recoveryPriceX2,
    txCount: list.length,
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

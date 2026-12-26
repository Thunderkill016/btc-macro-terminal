/**
 * ==============================================================================
 * Custom Threshold Alerts for @AtorynBot v9.0 (D1 + Worker Cron)
 * ==============================================================================
 * Evaluates up to 5 custom rules per Telegram chat_id against live SSOT metrics,
 * respecting per-rule cooldown_hours before sending deep-linked alerts.
 */

import { runInBatches } from '../core/security';
import type { Env, Locale } from '../core/types';
import { isValidTelegramSubscriberChatId, sendTelegramMessage } from '../telegram/botService';
import { isWithinQuietHours } from '../telegram/userRepo';

export const MAX_DM_FANOUT_PER_INVOCATION = 30;

export type CustomAlertMetricKey =
  | 'confluence_score'
  | 'mvrv_zscore'
  | 'funding_8h_pct'
  | 'etf_net_flow_m'
  | 'mempool_fee_sat'
  | 'btc_price_usd';

export type CustomAlertOperator = 'lt' | 'lte' | 'gt' | 'gte';

export interface CustomAlertRule {
  id: string;
  chat_id: string;
  metric_key: CustomAlertMetricKey;
  operator: CustomAlertOperator;
  threshold: number;
  cooldown_hours: number;
  last_triggered_at: string | null;
  enabled: number;
  created_at: string;
}

export interface CustomAlertSsotSnapshot {
  confluenceScore: number;
  mvrvZScore: number | null;
  funding8hPct: number | null;
  etfNetFlowM: number | null;
  mempoolFeeSat: number;
  btcPriceUsd: number;
}

export const MAX_CUSTOM_ALERTS_PER_CHAT = 5;

export const CUSTOM_ALERT_METRIC_META: Record<
  CustomAlertMetricKey,
  {
    labelVi: string;
    labelEn: string;
    unit: string;
    path: string;
    formatValue: (v: number) => string;
  }
> = {
  confluence_score: {
    labelVi: 'Điểm Hợp Lưu (Confluence)',
    labelEn: 'Confluence Score',
    unit: '/100',
    path: '/',
    formatValue: (v) => `${v.toFixed(1)}/100`,
  },
  mvrv_zscore: {
    labelVi: 'MVRV Z-Score',
    labelEn: 'MVRV Z-Score',
    unit: 'σ',
    path: '/onchain?metric=mvrv_zscore',
    formatValue: (v) => `${v.toFixed(2)}σ`,
  },
  funding_8h_pct: {
    labelVi: 'Funding Rate 8h (%)',
    labelEn: 'Perp 8h Funding (%)',
    unit: '%',
    path: '/derivatives',
    formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(4)}%`,
  },
  etf_net_flow_m: {
    labelVi: 'Dòng tiền ETF Spot (Triệu $)',
    labelEn: 'Spot ETF Net Flow ($M)',
    unit: '$M',
    path: '/research',
    formatValue: (v) => `${v >= 0 ? '+' : ''}$${v.toFixed(1)}M`,
  },
  mempool_fee_sat: {
    labelVi: 'Phí mạng Mempool (sat/vB)',
    labelEn: 'Mempool Fee (sat/vB)',
    unit: 'sat/vB',
    path: '/onchain',
    formatValue: (v) => `${v.toFixed(1)} sat/vB`,
  },
  btc_price_usd: {
    labelVi: 'Giá BTC Spot ($)',
    labelEn: 'BTC Spot Price ($)',
    unit: 'USD',
    path: '/market',
    formatValue: (v) => `$${Math.round(v).toLocaleString('en-US')}`,
  },
};

export function isValidCustomMetricKey(raw: unknown): raw is CustomAlertMetricKey {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(CUSTOM_ALERT_METRIC_META, raw);
}

export function isValidCustomOperator(raw: unknown): raw is CustomAlertOperator {
  return raw === 'lt' || raw === 'lte' || raw === 'gt' || raw === 'gte';
}

export function formatOperatorSymbol(op: CustomAlertOperator): string {
  switch (op) {
    case 'lt':
      return '<';
    case 'lte':
      return '≤';
    case 'gt':
      return '>';
    case 'gte':
      return '≥';
  }
}

export function evaluateAlertOperator(
  currentValue: number | null | undefined,
  operator: CustomAlertOperator,
  threshold: number
): boolean {
  if (typeof currentValue !== 'number' || !Number.isFinite(currentValue) || !Number.isFinite(threshold)) {
    return false;
  }
  switch (operator) {
    case 'lt':
      return currentValue < threshold;
    case 'lte':
      return currentValue <= threshold;
    case 'gt':
      return currentValue > threshold;
    case 'gte':
      return currentValue >= threshold;
  }
}

export function resolveMetricValueFromSsot(
  metricKey: CustomAlertMetricKey,
  ssot: CustomAlertSsotSnapshot
): number | null {
  switch (metricKey) {
    case 'confluence_score':
      return ssot.confluenceScore;
    case 'mvrv_zscore':
      return ssot.mvrvZScore;
    case 'funding_8h_pct':
      return ssot.funding8hPct;
    case 'etf_net_flow_m':
      return ssot.etfNetFlowM;
    case 'mempool_fee_sat':
      return ssot.mempoolFeeSat;
    case 'btc_price_usd':
      return ssot.btcPriceUsd;
  }
}

export function isRuleCooldownElapsed(
  lastTriggeredAt: string | null | undefined,
  cooldownHours: number,
  nowMs = Date.now()
): boolean {
  if (!lastTriggeredAt) return true;
  const parsed = Date.parse(lastTriggeredAt);
  if (!Number.isFinite(parsed)) return true;
  const cdMs = Math.max(1, Number.isFinite(cooldownHours) ? cooldownHours : 12) * 3600_000;
  return nowMs - parsed >= cdMs;
}

export async function ensureCustomAlertsTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS custom_alerts (
         id TEXT PRIMARY KEY,
         chat_id TEXT NOT NULL,
         metric_key TEXT NOT NULL,
         operator TEXT NOT NULL,
         threshold REAL NOT NULL,
         cooldown_hours INTEGER NOT NULL DEFAULT 12,
         last_triggered_at TEXT,
         enabled INTEGER NOT NULL DEFAULT 1,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`
    )
    .run();
  await db
    .prepare(`CREATE INDEX IF NOT EXISTS idx_custom_alerts_active ON custom_alerts(enabled, chat_id)`)
    .run()
    .catch(() => {});
}

export async function listCustomAlerts(db: D1Database, chatId: string): Promise<CustomAlertRule[]> {
  await ensureCustomAlertsTable(db);
  const res = await db
    .prepare(
      `SELECT id, chat_id, metric_key, operator, threshold, cooldown_hours, last_triggered_at, enabled, created_at
       FROM custom_alerts
       WHERE chat_id = ?
       ORDER BY created_at DESC`
    )
    .bind(chatId)
    .all<CustomAlertRule>();
  return res.results || [];
}

export async function createCustomAlert(
  db: D1Database,
  input: {
    chatId: string;
    metricKey: CustomAlertMetricKey;
    operator: CustomAlertOperator;
    threshold: number;
    cooldownHours?: number;
  }
): Promise<{ ok: true; rule: CustomAlertRule } | { ok: false; status: number; error: string }> {
  await ensureCustomAlertsTable(db);
  const existing = await listCustomAlerts(db, input.chatId);
  if (existing.length >= MAX_CUSTOM_ALERTS_PER_CHAT) {
    return {
      ok: false,
      status: 400,
      error: `Tối đa ${MAX_CUSTOM_ALERTS_PER_CHAT} ngưỡng tùy biến cho mỗi Chat ID (Max ${MAX_CUSTOM_ALERTS_PER_CHAT} rules).`,
    };
  }

  const id = `ca_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const cooldownHours = Math.max(
    1,
    Math.min(168, Math.round(Number(input.cooldownHours) || 12))
  );
  const createdAt = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO custom_alerts (id, chat_id, metric_key, operator, threshold, cooldown_hours, last_triggered_at, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?)`
    )
    .bind(id, input.chatId, input.metricKey, input.operator, input.threshold, cooldownHours, createdAt)
    .run();

  return {
    ok: true,
    rule: {
      id,
      chat_id: input.chatId,
      metric_key: input.metricKey,
      operator: input.operator,
      threshold: input.threshold,
      cooldown_hours: cooldownHours,
      last_triggered_at: null,
      enabled: 1,
      created_at: createdAt,
    },
  };
}

export async function toggleCustomAlert(
  db: D1Database,
  id: string,
  chatId: string,
  enabled: boolean
): Promise<boolean> {
  await ensureCustomAlertsTable(db);
  const res = await db
    .prepare(`UPDATE custom_alerts SET enabled = ? WHERE id = ? AND chat_id = ?`)
    .bind(enabled ? 1 : 0, id, chatId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteCustomAlert(
  db: D1Database,
  id: string,
  chatId: string
): Promise<boolean> {
  await ensureCustomAlertsTable(db);
  const res = await db
    .prepare(`DELETE FROM custom_alerts WHERE id = ? AND chat_id = ?`)
    .bind(id, chatId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export function buildCustomAlertTelegramHtml(
  rule: CustomAlertRule,
  currentValue: number | null,
  lang: Locale,
  isTest = false
): { html: string; targetUrl: string } {
  const meta = CUSTOM_ALERT_METRIC_META[rule.metric_key];
  const isVi = lang !== 'en';
  const targetUrl = `https://btc.thunderkill016.workers.dev${meta.path}`;
  const currentText =
    currentValue !== null && Number.isFinite(currentValue) ? meta.formatValue(currentValue) : 'N/A';
  const thresholdText = meta.formatValue(rule.threshold);
  const opSym = formatOperatorSymbol(rule.operator);
  const title = isTest
    ? isVi
      ? `🧪 <b>TIN THỬ CẢNH BÁO TÙY BIẾN • @AtorynBot</b>`
      : `🧪 <b>CUSTOM ALERT TEST • @AtorynBot</b>`
    : isVi
    ? `🚨 <b>CHẠM NGƯỠNG CẢNH BÁO TÙY BIẾN • @AtorynBot</b>`
    : `🚨 <b>CUSTOM THRESHOLD TRIGGERED • @AtorynBot</b>`;

  const html = isVi
    ? `${title}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Chỉ số:</b> ${meta.labelVi}\n` +
      `• <b>Giá trị hiện tại:</b> <code>${currentText}</code>\n` +
      `• <b>Ngưỡng đặt:</b> <code>${opSym} ${thresholdText}</code> (Cooldown ${rule.cooldown_hours}h)\n` +
      `• <b>Xem chi tiết:</b> <a href="${targetUrl}">${targetUrl}</a>`
    : `${title}\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Metric:</b> ${meta.labelEn}\n` +
      `• <b>Current Value:</b> <code>${currentText}</code>\n` +
      `• <b>Condition:</b> <code>${opSym} ${thresholdText}</code> (Cooldown ${rule.cooldown_hours}h)\n` +
      `• <b>Open Terminal:</b> <a href="${targetUrl}">${targetUrl}</a>`;

  return { html, targetUrl };
}

/**
 * Evaluates all active custom_alerts rows during Worker cron, enforces cooldown_hours,
 * dispatches Telegram alerts via @AtorynBot, and persists updated last_triggered_at.
 */
export async function evaluateCustomAlertsCron(
  env: Env,
  ctx: ExecutionContext | null,
  ssot: CustomAlertSsotSnapshot,
  nowMs = Date.now()
): Promise<{ evaluated: number; triggered: number }> {
  await ensureCustomAlertsTable(env.DB);
  const activeRows = await env.DB.prepare(
    `SELECT id, chat_id, metric_key, operator, threshold, cooldown_hours, last_triggered_at, enabled, created_at
     FROM custom_alerts
     WHERE enabled = 1
     LIMIT 500`
  )
    .all<CustomAlertRule>()
    .catch(() => ({ results: [] as CustomAlertRule[] }));

  const rules = activeRows.results || [];
  if (rules.length === 0 || !env.TELEGRAM_BOT_TOKEN) {
    return { evaluated: rules.length, triggered: 0 };
  }

  const dueRules: Array<{ rule: CustomAlertRule; currentValue: number }> = [];
  for (const rule of rules) {
    if (!isValidTelegramSubscriberChatId(rule.chat_id)) continue;
    if (!isValidCustomMetricKey(rule.metric_key) || !isValidCustomOperator(rule.operator)) continue;
    const currentValue = resolveMetricValueFromSsot(rule.metric_key, ssot);
    if (currentValue === null) continue;
    if (!evaluateAlertOperator(currentValue, rule.operator, rule.threshold)) continue;
    if (!isRuleCooldownElapsed(rule.last_triggered_at, rule.cooldown_hours, nowMs)) continue;
    dueRules.push({ rule, currentValue });
  }

  if (dueRules.length === 0) {
    return { evaluated: rules.length, triggered: 0 };
  }

  const nowIso = new Date(nowMs).toISOString();
  const cappedDueRules = dueRules.slice(0, MAX_DM_FANOUT_PER_INVOCATION);
  let sentCount = 0;
  const tasks = cappedDueRules.map(({ rule, currentValue }) => async () => {
    const profile = await env.DB.prepare(
      `SELECT lang, quiet_start_utc, quiet_end_utc FROM user_profiles WHERE telegram_chat_id = ? LIMIT 1`
    )
      .bind(rule.chat_id)
      .first<{ lang?: string; quiet_start_utc?: number | null; quiet_end_utc?: number | null }>()
      .catch(async () =>
        env.DB.prepare(`SELECT lang FROM user_profiles WHERE telegram_chat_id = ? LIMIT 1`)
          .bind(rule.chat_id)
          .first<{ lang?: string }>()
          .catch(() => null)
      );
    if (
      profile &&
      'quiet_start_utc' in profile &&
      isWithinQuietHours(profile.quiet_start_utc, profile.quiet_end_utc, nowMs)
    ) {
      return;
    }
    const lang: Locale = profile?.lang === 'en' ? 'en' : 'vi';
    const { html, targetUrl } = buildCustomAlertTelegramHtml(rule, currentValue, lang, false);
    const sent = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, rule.chat_id, html, {
      inline_keyboard: [
        [
          {
            text: lang === 'en' ? '📊 Open BTC Quant' : '📊 Mở BTC Quant',
            url: targetUrl,
          },
        ],
      ],
    });
    if (sent) {
      sentCount += 1;
      await env.DB.prepare(`UPDATE custom_alerts SET last_triggered_at = ? WHERE id = ?`)
        .bind(nowIso, rule.id)
        .run()
        .catch(() => {});
    }
  });

  if (ctx) {
    ctx.waitUntil(runInBatches(tasks, 3));
  } else {
    await runInBatches(tasks, 3);
  }

  return { evaluated: rules.length, triggered: ctx ? cappedDueRules.length : sentCount };
}

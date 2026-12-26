/**
 * ==============================================================================
 * Multi-Condition Combo Alerts Engine for @AtorynBot v12 (AND Logic)
 * ==============================================================================
 * Evaluates up to 3 multi-condition combo rules per Telegram chat_id against
 * live SSOT metrics + derivatives options surface (25Δ skew, 24h OI change).
 *
 * Hard invariants:
 * - Fail-closed: if ANY condition's current value is null/non-finite, matched=false.
 * - Quiet hours & per-rule cooldown_hours strictly enforced.
 * - Fan-out capped at MAX_DM_FANOUT_PER_INVOCATION (30 DMs/cron).
 * - Mini App web_app button is attached ONLY on private 1-to-1 DM pushes.
 */

import { escapeTelegramHtml, runInBatches } from '../core/security';
import type { Env, Locale } from '../core/types';
import { isValidTelegramSubscriberChatId, sendTelegramMessage } from '../telegram/botService';
import { MINI_APP_URL } from '../telegram/telegramClient';
import { isWithinQuietHours } from '../telegram/userRepo';
import {
  evaluateAlertOperator,
  formatOperatorSymbol,
  isRuleCooldownElapsed,
  isValidCustomOperator,
  MAX_DM_FANOUT_PER_INVOCATION,
  type CustomAlertOperator,
  type CustomAlertSsotSnapshot,
} from './alerts';

export type ComboAlertMetricKey =
  | 'btc_price_usd'
  | 'funding_8h_pct'
  | 'etf_net_flow_m'
  | 'confluence_score'
  | 'mvrv_zscore'
  | 'mempool_fee_sat'
  | 'skew_25d_pct'
  | 'oi_change_24h_pct';

export interface ComboCondition {
  metricKey: ComboAlertMetricKey;
  operator: CustomAlertOperator;
  threshold: number;
}

export interface ComboAlertRule {
  id: string;
  chat_id: string;
  name: string;
  conditions_json: string;
  conditions: ComboCondition[];
  logic: 'AND';
  cooldown_hours: number;
  last_triggered_at: string | null;
  enabled: number;
  created_at: string;
}

export interface ComboAlertSsotSnapshot extends CustomAlertSsotSnapshot {
  skew25dPct: number | null;
  oiChange24hPct: number | null;
}

export interface ComboConditionDetail {
  condition: ComboCondition;
  currentValue: number | null;
  passed: boolean;
}

export interface ComboPresetDef {
  id: 'dip_neg_funding' | 'score_etf_inflow' | 'funding_skew_flush';
  index: 1 | 2 | 3;
  nameVi: string;
  nameEn: string;
  descriptionVi: string;
}

export const MAX_COMBO_ALERTS_PER_CHAT = 3;

export const COMBO_ALERT_METRIC_META: Record<
  ComboAlertMetricKey,
  {
    labelVi: string;
    labelEn: string;
    unit: string;
    formatValue: (v: number) => string;
  }
> = {
  btc_price_usd: {
    labelVi: 'Giá BTC Spot',
    labelEn: 'BTC Spot',
    unit: 'USD',
    formatValue: (v) => `$${Math.round(v).toLocaleString('en-US')}`,
  },
  funding_8h_pct: {
    labelVi: 'Funding 8h',
    labelEn: 'Funding 8h',
    unit: '%',
    formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(4)}%`,
  },
  etf_net_flow_m: {
    labelVi: 'ETF Flow',
    labelEn: 'ETF Flow',
    unit: '$M',
    formatValue: (v) => `${v >= 0 ? '+' : ''}$${v.toFixed(1)}M`,
  },
  confluence_score: {
    labelVi: 'Điểm 6 trụ',
    labelEn: 'Confluence Score',
    unit: '/100',
    formatValue: (v) => `${v.toFixed(1)}/100`,
  },
  mvrv_zscore: {
    labelVi: 'MVRV Z-Score',
    labelEn: 'MVRV Z-Score',
    unit: 'σ',
    formatValue: (v) => `${v.toFixed(2)}σ`,
  },
  mempool_fee_sat: {
    labelVi: 'Phí Mempool',
    labelEn: 'Mempool Fee',
    unit: 'sat/vB',
    formatValue: (v) => `${v.toFixed(1)} sat/vB`,
  },
  skew_25d_pct: {
    labelVi: 'Skew 25Δ Put/Call',
    labelEn: '25Δ Put/Call Skew',
    unit: '%',
    formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`,
  },
  oi_change_24h_pct: {
    labelVi: 'Biến động OI 24h',
    labelEn: '24h OI Change',
    unit: '%',
    formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`,
  },
};

export const COMBO_ALERT_PRESETS: ComboPresetDef[] = [
  {
    id: 'dip_neg_funding',
    index: 1,
    nameVi: 'Mua Đáy + Funding Âm',
    nameEn: 'Dip + Negative Funding',
    descriptionVi: 'BTC giảm ~4% so với hiện tại VÀ Funding 8h < 0%',
  },
  {
    id: 'score_etf_inflow',
    index: 2,
    nameVi: 'Hợp Lưu Cao + ETF Dương',
    nameEn: 'High Score + ETF Inflow',
    descriptionVi: 'Điểm 6 trụ ≥ 75 VÀ Dòng tiền ETF ≥ +$100M',
  },
  {
    id: 'funding_skew_flush',
    index: 3,
    nameVi: 'Xả Đòn Bẩy + Skew Căng',
    nameEn: 'Leverage Flush + High Skew',
    descriptionVi: 'Funding 8h ≤ -0.01% VÀ Skew 25Δ ≥ +8%',
  },
];

export function isValidComboMetricKey(raw: unknown): raw is ComboAlertMetricKey {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(COMBO_ALERT_METRIC_META, raw);
}

export function buildComboPresetConditions(
  presetId: string,
  spotUsd = 0
): { preset: ComboPresetDef; conditions: ComboCondition[] } | null {
  const preset = COMBO_ALERT_PRESETS.find((p) => p.id === presetId || String(p.index) === presetId);
  if (!preset) return null;

  if (preset.id === 'dip_neg_funding') {
    const dipTarget =
      typeof spotUsd === 'number' && Number.isFinite(spotUsd) && spotUsd > 1000
        ? Math.round((spotUsd * 0.96) / 100) * 100
        : 47500;
    return {
      preset,
      conditions: [
        { metricKey: 'btc_price_usd', operator: 'lte', threshold: dipTarget },
        { metricKey: 'funding_8h_pct', operator: 'lt', threshold: 0 },
      ],
    };
  }
  if (preset.id === 'score_etf_inflow') {
    return {
      preset,
      conditions: [
        { metricKey: 'confluence_score', operator: 'gte', threshold: 75 },
        { metricKey: 'etf_net_flow_m', operator: 'gte', threshold: 100 },
      ],
    };
  }
  return {
    preset,
    conditions: [
      { metricKey: 'funding_8h_pct', operator: 'lte', threshold: -0.01 },
      { metricKey: 'skew_25d_pct', operator: 'gte', threshold: 8 },
    ],
  };
}

export function validateComboConditions(raw: unknown): ComboCondition[] | null {
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > 4) return null;
  const out: ComboCondition[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const obj = item as { metricKey?: unknown; operator?: unknown; threshold?: unknown };
    if (!isValidComboMetricKey(obj.metricKey) || !isValidCustomOperator(obj.operator)) return null;
    const threshold = Number(obj.threshold);
    if (!Number.isFinite(threshold) || Math.abs(threshold) > 10_000_000) return null;
    out.push({ metricKey: obj.metricKey, operator: obj.operator, threshold });
  }
  return out;
}

export function resolveComboMetricValue(
  metricKey: ComboAlertMetricKey,
  ssot: ComboAlertSsotSnapshot
): number | null {
  let val: number | null | undefined;
  switch (metricKey) {
    case 'btc_price_usd':
      val = ssot.btcPriceUsd;
      break;
    case 'funding_8h_pct':
      val = ssot.funding8hPct;
      break;
    case 'etf_net_flow_m':
      val = ssot.etfNetFlowM;
      break;
    case 'confluence_score':
      val = ssot.confluenceScore;
      break;
    case 'mvrv_zscore':
      val = ssot.mvrvZScore;
      break;
    case 'mempool_fee_sat':
      val = ssot.mempoolFeeSat;
      break;
    case 'skew_25d_pct':
      val = ssot.skew25dPct;
      break;
    case 'oi_change_24h_pct':
      val = ssot.oiChange24hPct;
      break;
  }
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

export function evaluateComboConditions(
  conditions: ComboCondition[],
  ssot: ComboAlertSsotSnapshot
): { matched: boolean; details: ComboConditionDetail[] } {
  if (!Array.isArray(conditions) || conditions.length < 2) {
    return { matched: false, details: [] };
  }
  const details: ComboConditionDetail[] = conditions.map((condition) => {
    const currentValue = resolveComboMetricValue(condition.metricKey, ssot);
    if (currentValue === null) {
      return { condition, currentValue: null, passed: false };
    }
    const passed = evaluateAlertOperator(currentValue, condition.operator, condition.threshold);
    return { condition, currentValue, passed };
  });
  return {
    matched: details.length >= 2 && details.every((d) => d.passed),
    details,
  };
}

function hydrateComboRow(row: Omit<ComboAlertRule, 'conditions'>): ComboAlertRule | null {
  try {
    const parsed = JSON.parse(row.conditions_json);
    const conditions = validateComboConditions(parsed);
    if (!conditions) return null;
    return {
      ...row,
      logic: 'AND',
      conditions,
    };
  } catch {
    return null;
  }
}

export function formatComboConditionShort(cond: ComboCondition, lang: Locale = 'vi'): string {
  const meta = COMBO_ALERT_METRIC_META[cond.metricKey];
  const label = lang === 'en' ? meta.labelEn : meta.labelVi;
  return `${label} ${formatOperatorSymbol(cond.operator)} ${meta.formatValue(cond.threshold)}`;
}

export async function ensureComboAlertsTable(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS combo_alerts (
         id TEXT PRIMARY KEY,
         chat_id TEXT NOT NULL,
         name TEXT NOT NULL,
         conditions_json TEXT NOT NULL,
         logic TEXT NOT NULL DEFAULT 'AND',
         cooldown_hours INTEGER NOT NULL DEFAULT 12,
         last_triggered_at TEXT,
         enabled INTEGER NOT NULL DEFAULT 1,
         created_at TEXT NOT NULL DEFAULT (datetime('now'))
       )`
    )
    .run();
  await db
    .prepare(`CREATE INDEX IF NOT EXISTS idx_combo_alerts_active ON combo_alerts(enabled, chat_id)`)
    .run()
    .catch(() => {});
}

export async function listComboAlerts(db: D1Database, chatId: string): Promise<ComboAlertRule[]> {
  await ensureComboAlertsTable(db);
  const res = await db
    .prepare(
      `SELECT id, chat_id, name, conditions_json, logic, cooldown_hours, last_triggered_at, enabled, created_at
       FROM combo_alerts
       WHERE chat_id = ?
       ORDER BY created_at DESC`
    )
    .bind(chatId)
    .all<Omit<ComboAlertRule, 'conditions'>>();
  const out: ComboAlertRule[] = [];
  for (const row of res.results || []) {
    const hydrated = hydrateComboRow(row);
    if (hydrated) out.push(hydrated);
  }
  return out;
}

export async function createComboAlert(
  db: D1Database,
  input: {
    chatId: string;
    name: string;
    conditions: ComboCondition[];
    cooldownHours?: number;
  }
): Promise<{ ok: true; rule: ComboAlertRule } | { ok: false; status: number; error: string }> {
  await ensureComboAlertsTable(db);
  const existing = await listComboAlerts(db, input.chatId);
  if (existing.length >= MAX_COMBO_ALERTS_PER_CHAT) {
    return {
      ok: false,
      status: 400,
      error: `Tối đa ${MAX_COMBO_ALERTS_PER_CHAT} Combo Alert (AND) cho mỗi Chat ID.`,
    };
  }
  const conditions = validateComboConditions(input.conditions);
  if (!conditions) {
    return {
      ok: false,
      status: 400,
      error: 'Combo Alert cần từ 2 đến 4 điều kiện hợp lệ.',
    };
  }
  const safeName = String(input.name || '').trim().slice(0, 64) || 'Combo AND';
  const cooldownHours = Math.max(1, Math.min(168, Math.round(Number(input.cooldownHours) || 12)));
  const id = `cb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const conditionsJson = JSON.stringify(conditions);
  const createdAt = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO combo_alerts (id, chat_id, name, conditions_json, logic, cooldown_hours, last_triggered_at, enabled, created_at)
       VALUES (?, ?, ?, ?, 'AND', ?, NULL, 1, ?)`
    )
    .bind(id, input.chatId, safeName, conditionsJson, cooldownHours, createdAt)
    .run();

  return {
    ok: true,
    rule: {
      id,
      chat_id: input.chatId,
      name: safeName,
      conditions_json: conditionsJson,
      conditions,
      logic: 'AND',
      cooldown_hours: cooldownHours,
      last_triggered_at: null,
      enabled: 1,
      created_at: createdAt,
    },
  };
}

export async function toggleComboAlert(
  db: D1Database,
  id: string,
  chatId: string,
  enabled: boolean
): Promise<boolean> {
  await ensureComboAlertsTable(db);
  const res = await db
    .prepare(`UPDATE combo_alerts SET enabled = ? WHERE id = ? AND chat_id = ?`)
    .bind(enabled ? 1 : 0, id, chatId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteComboAlert(
  db: D1Database,
  id: string,
  chatId: string
): Promise<boolean> {
  await ensureComboAlertsTable(db);
  const res = await db
    .prepare(`DELETE FROM combo_alerts WHERE id = ? AND chat_id = ?`)
    .bind(id, chatId)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export function buildComboAlertTelegramHtml(
  rule: ComboAlertRule,
  details: ComboConditionDetail[],
  lang: Locale
): string {
  const isVi = lang !== 'en';
  const lines = details.map((d) => {
    const meta = COMBO_ALERT_METRIC_META[d.condition.metricKey];
    const lbl = isVi ? meta.labelVi : meta.labelEn;
    const cur = d.currentValue !== null ? meta.formatValue(d.currentValue) : 'N/A';
    const tgt = `${formatOperatorSymbol(d.condition.operator)} ${meta.formatValue(d.condition.threshold)}`;
    return `${d.passed ? '✅' : '▫️'} <b>${escapeTelegramHtml(lbl)}:</b> <code>${escapeTelegramHtml(cur)}</code> <i>(ngưỡng ${escapeTelegramHtml(tgt)})</i>`;
  });

  const title = isVi
    ? `🎯 <b>COMBO ALERT KHỚP ĐỦ ĐIỀU KIỆN (AND)</b>`
    : `🎯 <b>COMBO ALERT TRIGGERED (AND)</b>`;

  return (
    `${title}\n` +
    `<blockquote><b>${escapeTelegramHtml(rule.name)}</b>\n` +
    `${lines.join('\n')}\n` +
    `<i>Cooldown: ${rule.cooldown_hours}h · ${isVi ? 'Không phải tư vấn đầu tư' : 'Not financial advice'}</i></blockquote>`
  );
}

/**
 * Evaluates all active combo_alerts during Worker 15-min cron.
 */
export async function evaluateComboAlertsCron(
  env: Env,
  ctx: ExecutionContext | null,
  ssot: ComboAlertSsotSnapshot,
  nowMs = Date.now()
): Promise<{ evaluated: number; triggered: number }> {
  await ensureComboAlertsTable(env.DB);
  const activeRows = await env.DB.prepare(
    `SELECT id, chat_id, name, conditions_json, logic, cooldown_hours, last_triggered_at, enabled, created_at
     FROM combo_alerts
     WHERE enabled = 1
     LIMIT 300`
  )
    .all<Omit<ComboAlertRule, 'conditions'>>()
    .catch(() => ({ results: [] as Array<Omit<ComboAlertRule, 'conditions'>> }));

  const rawRows = activeRows.results || [];
  if (rawRows.length === 0 || !env.TELEGRAM_BOT_TOKEN) {
    return { evaluated: rawRows.length, triggered: 0 };
  }

  const due: Array<{ rule: ComboAlertRule; details: ComboConditionDetail[] }> = [];
  for (const row of rawRows) {
    if (!isValidTelegramSubscriberChatId(row.chat_id)) continue;
    const rule = hydrateComboRow(row);
    if (!rule) continue;
    if (!isRuleCooldownElapsed(rule.last_triggered_at, rule.cooldown_hours, nowMs)) continue;
    const res = evaluateComboConditions(rule.conditions, ssot);
    if (!res.matched) continue;
    due.push({ rule, details: res.details });
  }

  if (due.length === 0) {
    return { evaluated: rawRows.length, triggered: 0 };
  }

  const nowIso = new Date(nowMs).toISOString();
  const capped = due.slice(0, MAX_DM_FANOUT_PER_INVOCATION);
  let sentCount = 0;

  const tasks = capped.map(({ rule, details }) => async () => {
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
    const html = buildComboAlertTelegramHtml(rule, details, lang);
    // Private 1-to-1 DM only -> web_app button is permitted by Telegram API.
    const sent = await sendTelegramMessage(env.TELEGRAM_BOT_TOKEN, rule.chat_id, html, {
      inline_keyboard: [
        [
          {
            text: lang === 'en' ? '🚀 Open Atoryn Super App' : '🚀 Mở Atoryn Super App',
            web_app: { url: MINI_APP_URL },
          },
        ],
      ],
    });
    if (sent) {
      sentCount += 1;
      await env.DB.prepare(`UPDATE combo_alerts SET last_triggered_at = ? WHERE id = ?`)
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

  return { evaluated: rawRows.length, triggered: ctx ? capped.length : sentCount };
}

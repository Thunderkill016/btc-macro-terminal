/**
 * ==============================================================================
 * Cloud Paper Journal, Market-Context Snapshots, Regime DNA & Anti-Tilt Guardrail
 * ==============================================================================
 */

export type EmotionTag = 'DISCIPLINED' | 'FOMO' | 'REVENGE' | 'BORED' | 'NEWS';
export type CloseReason = 'MANUAL' | 'SL' | 'TP';

export interface PaperJournalTradeRow {
  id: string;
  chat_id: string;
  side: 'LONG' | 'SHORT';
  lev: number;
  margin_usd: number;
  entry_price: number;
  exit_price: number;
  sl_price: number | null;
  tp_price: number | null;
  pnl_usd: number;
  roe_pct: number;
  close_reason: CloseReason;
  emotion_tag: EmotionTag | null;
  note: string | null;
  ctx_cycle_score: number | null;
  ctx_funding_8h_pct: number | null;
  ctx_gate_mult: number | null;
  ctx_fear_greed: number | null;
  ctx_magnet_dist_pct: number | null;
  opened_at: number;
  closed_at: number;
}

export interface PaperGuardrailRow {
  chat_id: string;
  daily_loss_limit_usd: number;
  weekly_loss_limit_usd: number;
  max_trades_per_day: number;
  updated_at: number;
}

export interface DnaBucket {
  key: string;
  labelVi: string;
  count: number;
  wins: number;
  winRatePct: number | null;
  netPnlUsd: number;
}

export interface RegimeDnaReport {
  total: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  netPnlUsd: number;
  profitFactor: number | null;
  maxDrawdownUsd: number;
  currentLossStreak: number;
  hasEnoughSample: boolean;
  byFunding: DnaBucket[];
  byCycleZone: DnaBucket[];
  byEmotion: DnaBucket[];
  postLossTrades: DnaBucket;
  guardrail: {
    dailyLossLimitUsd: number;
    weeklyLossLimitUsd: number;
    maxTradesPerDay: number;
    todayPnlUsd: number;
    weekPnlUsd: number;
    todayTradesCount: number;
    isLocked: boolean;
    lockedReason: 'DAILY_LOSS_LIMIT' | 'WEEKLY_LOSS_LIMIT' | 'MAX_TRADES_DAY' | null;
  };
}

const VALID_EMOTIONS = new Set<EmotionTag>(['DISCIPLINED', 'FOMO', 'REVENGE', 'BORED', 'NEWS']);
const VALID_REASONS = new Set<CloseReason>(['MANUAL', 'SL', 'TP']);
const MAX_TRADES_PER_CHAT = 200;

export interface LogPaperTradeInput {
  chatId: string;
  side: unknown;
  lev: unknown;
  marginUsd: unknown;
  entryPrice: unknown;
  exitPrice: unknown;
  slPrice?: unknown;
  tpPrice?: unknown;
  pnlUsd: unknown;
  roePct: unknown;
  closeReason?: unknown;
  emotionTag?: unknown;
  note?: unknown;
  ctxCycleScore?: unknown;
  ctxFunding8hPct?: unknown;
  ctxGateMult?: unknown;
  ctxFearGreed?: unknown;
  ctxMagnetDistPct?: unknown;
  openedAt?: unknown;
  closedAt?: unknown;
}

const optNum = (v: unknown, min = -1e9, max = 1e9): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
};

export function validatePaperTradeInput(input: LogPaperTradeInput): { ok: true; row: PaperJournalTradeRow } | { ok: false; error: string } {
  const side = String(input.side || '').toUpperCase();
  if (side !== 'LONG' && side !== 'SHORT') return { ok: false, error: 'side must be LONG or SHORT' };
  const lev = Number(input.lev);
  const margin = Number(input.marginUsd);
  const entry = Number(input.entryPrice);
  const exit = Number(input.exitPrice);
  const pnl = Number(input.pnlUsd);
  const roe = Number(input.roePct);
  if (!Number.isFinite(lev) || lev < 1 || lev > 50) return { ok: false, error: 'invalid leverage' };
  if (!Number.isFinite(margin) || margin < 1 || margin > 1_000_000) return { ok: false, error: 'invalid margin' };
  if (!Number.isFinite(entry) || entry <= 10 || !Number.isFinite(exit) || exit <= 10) return { ok: false, error: 'invalid entry/exit price' };
  if (!Number.isFinite(pnl) || Math.abs(pnl) > 10_000_000 || !Number.isFinite(roe) || Math.abs(roe) > 5000) return { ok: false, error: 'invalid pnl/roe' };

  const reasonRaw = String(input.closeReason || 'MANUAL').toUpperCase() as CloseReason;
  const closeReason: CloseReason = VALID_REASONS.has(reasonRaw) ? reasonRaw : 'MANUAL';
  const emoRaw = String(input.emotionTag || '').toUpperCase() as EmotionTag;
  const emotionTag: EmotionTag | null = VALID_EMOTIONS.has(emoRaw) ? emoRaw : null;
  const note = input.note != null ? String(input.note).trim().slice(0, 160) || null : null;

  const now = Date.now();
  const closedAt = optNum(input.closedAt, 1_500_000_000_000, now + 300_000) ?? now;
  const openedAt = optNum(input.openedAt, 1_500_000_000_000, closedAt) ?? closedAt;

  return {
    ok: true,
    row: {
      id: `pj_${closedAt}_${Math.random().toString(36).slice(2, 8)}`,
      chat_id: input.chatId,
      side,
      lev: Math.round(lev),
      margin_usd: Math.round(margin * 100) / 100,
      entry_price: Math.round(entry * 100) / 100,
      exit_price: Math.round(exit * 100) / 100,
      sl_price: optNum(input.slPrice, 10, 10_000_000),
      tp_price: optNum(input.tpPrice, 10, 10_000_000),
      pnl_usd: Math.round(pnl * 100) / 100,
      roe_pct: Math.round(roe * 100) / 100,
      close_reason: closeReason,
      emotion_tag: emotionTag,
      note,
      ctx_cycle_score: optNum(input.ctxCycleScore, 0, 100),
      ctx_funding_8h_pct: optNum(input.ctxFunding8hPct, -5, 5),
      ctx_gate_mult: optNum(input.ctxGateMult, 0, 5),
      ctx_fear_greed: optNum(input.ctxFearGreed, 0, 100) != null ? Math.round(Number(input.ctxFearGreed)) : null,
      ctx_magnet_dist_pct: optNum(input.ctxMagnetDistPct, -100, 100),
      opened_at: Math.round(openedAt),
      closed_at: Math.round(closedAt),
    },
  };
}

function makeBucket(key: string, labelVi: string, rows: PaperJournalTradeRow[]): DnaBucket {
  const wins = rows.filter((r) => r.pnl_usd > 0).length;
  const net = Math.round(rows.reduce((s, r) => s + Number(r.pnl_usd || 0), 0) * 100) / 100;
  return {
    key,
    labelVi,
    count: rows.length,
    wins,
    winRatePct: rows.length ? Math.round((wins / rows.length) * 1000) / 10 : null,
    netPnlUsd: net,
  };
}

export function computeRegimeDna(
  tradesDesc: PaperJournalTradeRow[],
  guardrailRow: Partial<PaperGuardrailRow> | null,
  nowMs = Date.now()
): RegimeDnaReport {
  const tradesAsc = [...tradesDesc].sort((a, b) => a.closed_at - b.closed_at);
  let wins = 0;
  let losses = 0;
  let posSum = 0;
  let negSum = 0;
  let eq = 0;
  let peak = 0;
  let maxDd = 0;

  for (const t of tradesAsc) {
    const p = Number(t.pnl_usd || 0);
    eq += p;
    peak = Math.max(peak, eq);
    maxDd = Math.max(maxDd, peak - eq);
    if (p > 0) { wins++; posSum += p; }
    else if (p < 0) { losses++; negSum += Math.abs(p); }
  }

  let currentLossStreak = 0;
  for (const t of tradesDesc) {
    if (Number(t.pnl_usd) < 0) currentLossStreak++;
    else break;
  }

  // Post-loss trades opened within 2h after a previous losing trade closed
  const postLossRows: PaperJournalTradeRow[] = [];
  for (let i = 1; i < tradesAsc.length; i++) {
    const prev = tradesAsc[i - 1];
    const cur = tradesAsc[i];
    if (prev.pnl_usd < 0 && cur.opened_at >= prev.closed_at && cur.opened_at - prev.closed_at <= 2 * 3600_000) {
      postLossRows.push(cur);
    }
  }

  const byFunding: DnaBucket[] = [
    makeBucket('neg', 'Funding ≤ 0%', tradesAsc.filter((t) => t.ctx_funding_8h_pct != null && t.ctx_funding_8h_pct <= 0)),
    makeBucket('mid', 'Funding 0–0.015%', tradesAsc.filter((t) => t.ctx_funding_8h_pct != null && t.ctx_funding_8h_pct > 0 && t.ctx_funding_8h_pct <= 0.015)),
    makeBucket('hot', 'Funding > 0.015%', tradesAsc.filter((t) => t.ctx_funding_8h_pct != null && t.ctx_funding_8h_pct > 0.015)),
  ];

  const byCycleZone: DnaBucket[] = [
    makeBucket('disc', 'Chiết khấu (≥70)', tradesAsc.filter((t) => t.ctx_cycle_score != null && t.ctx_cycle_score >= 70)),
    makeBucket('neut', 'Trung tính (40–69)', tradesAsc.filter((t) => t.ctx_cycle_score != null && t.ctx_cycle_score >= 40 && t.ctx_cycle_score < 70)),
    makeBucket('heat', 'Quá nhiệt (<40)', tradesAsc.filter((t) => t.ctx_cycle_score != null && t.ctx_cycle_score < 40)),
  ];

  const emoLabels: Record<EmotionTag, string> = {
    DISCIPLINED: 'Kỷ luật',
    FOMO: 'FOMO',
    REVENGE: 'Gỡ lỗ',
    BORED: 'Ngứa tay',
    NEWS: 'Đuổi tin',
  };
  const byEmotion: DnaBucket[] = (Object.keys(emoLabels) as EmotionTag[])
    .map((k) => makeBucket(k, emoLabels[k], tradesAsc.filter((t) => t.emotion_tag === k)))
    .filter((b) => b.count > 0);

  // Anti-Tilt Guardrail checks (rolling VN day = UTC+7)
  const VN_OFFSET = 7 * 3600_000;
  const vnDayKey = (ms: number) => new Date(ms + VN_OFFSET).toISOString().slice(0, 10);
  const todayKey = vnDayKey(nowMs);
  const weekCutoff = nowMs - 7 * 86400_000;
  const todayRows = tradesAsc.filter((t) => vnDayKey(t.closed_at) === todayKey);
  const weekRows = tradesAsc.filter((t) => t.closed_at >= weekCutoff);
  const todayPnlUsd = Math.round(todayRows.reduce((s, t) => s + Number(t.pnl_usd || 0), 0) * 100) / 100;
  const weekPnlUsd = Math.round(weekRows.reduce((s, t) => s + Number(t.pnl_usd || 0), 0) * 100) / 100;

  const dailyLimit = Math.max(10, Number(guardrailRow?.daily_loss_limit_usd ?? 250));
  const weeklyLimit = Math.max(dailyLimit, Number(guardrailRow?.weekly_loss_limit_usd ?? 750));
  const maxTradesDay = Math.max(1, Math.min(50, Math.round(Number(guardrailRow?.max_trades_per_day ?? 5))));

  let lockedReason: RegimeDnaReport['guardrail']['lockedReason'] = null;
  if (todayPnlUsd <= -dailyLimit) lockedReason = 'DAILY_LOSS_LIMIT';
  else if (weekPnlUsd <= -weeklyLimit) lockedReason = 'WEEKLY_LOSS_LIMIT';
  else if (todayRows.length >= maxTradesDay) lockedReason = 'MAX_TRADES_DAY';

  return {
    total: tradesAsc.length,
    wins,
    losses,
    winRatePct: tradesAsc.length ? Math.round((wins / tradesAsc.length) * 1000) / 10 : null,
    netPnlUsd: Math.round(eq * 100) / 100,
    profitFactor: negSum > 0 ? Math.round((posSum / negSum) * 100) / 100 : null,
    maxDrawdownUsd: Math.round(maxDd * 100) / 100,
    currentLossStreak,
    hasEnoughSample: tradesAsc.length >= 10,
    byFunding,
    byCycleZone,
    byEmotion,
    postLossTrades: makeBucket('post_loss', 'Mở ≤2h sau lệnh lỗ', postLossRows),
    guardrail: {
      dailyLossLimitUsd: dailyLimit,
      weeklyLossLimitUsd: weeklyLimit,
      maxTradesPerDay: maxTradesDay,
      todayPnlUsd,
      weekPnlUsd,
      todayTradesCount: todayRows.length,
      isLocked: lockedReason != null,
      lockedReason,
    },
  };
}

export async function listPaperTrades(db: D1Database, chatId: string, limit = 60): Promise<PaperJournalTradeRow[]> {
  const res = await db
    .prepare(
      `SELECT id, chat_id, side, lev, margin_usd, entry_price, exit_price, sl_price, tp_price,
              pnl_usd, roe_pct, close_reason, emotion_tag, note,
              ctx_cycle_score, ctx_funding_8h_pct, ctx_gate_mult, ctx_fear_greed, ctx_magnet_dist_pct,
              opened_at, closed_at
       FROM paper_journal_trades
       WHERE chat_id = ?
       ORDER BY closed_at DESC
       LIMIT ?`
    )
    .bind(chatId, Math.max(1, Math.min(200, limit)))
    .all<PaperJournalTradeRow>();
  return res.results || [];
}

export async function getPaperGuardrail(db: D1Database, chatId: string): Promise<PaperGuardrailRow> {
  const row = await db
    .prepare(`SELECT chat_id, daily_loss_limit_usd, weekly_loss_limit_usd, max_trades_per_day, updated_at FROM paper_guardrail_rules WHERE chat_id = ?`)
    .bind(chatId)
    .first<PaperGuardrailRow>()
    .catch(() => null);
  return row || { chat_id: chatId, daily_loss_limit_usd: 250, weekly_loss_limit_usd: 750, max_trades_per_day: 5, updated_at: 0 };
}

export async function savePaperGuardrail(
  db: D1Database,
  chatId: string,
  patch: { dailyLossLimitUsd?: unknown; weeklyLossLimitUsd?: unknown; maxTradesPerDay?: unknown }
): Promise<PaperGuardrailRow> {
  const cur = await getPaperGuardrail(db, chatId);
  const daily = Math.max(10, Math.min(100_000, Number(patch.dailyLossLimitUsd ?? cur.daily_loss_limit_usd) || 250));
  const weekly = Math.max(daily, Math.min(500_000, Number(patch.weeklyLossLimitUsd ?? cur.weekly_loss_limit_usd) || 750));
  const maxDay = Math.max(1, Math.min(50, Math.round(Number(patch.maxTradesPerDay ?? cur.max_trades_per_day) || 5)));
  const updatedAt = Date.now();
  await db
    .prepare(
      `INSERT INTO paper_guardrail_rules (chat_id, daily_loss_limit_usd, weekly_loss_limit_usd, max_trades_per_day, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         daily_loss_limit_usd = excluded.daily_loss_limit_usd,
         weekly_loss_limit_usd = excluded.weekly_loss_limit_usd,
         max_trades_per_day = excluded.max_trades_per_day,
         updated_at = excluded.updated_at`
    )
    .bind(chatId, daily, weekly, maxDay, updatedAt)
    .run();
  return { chat_id: chatId, daily_loss_limit_usd: daily, weekly_loss_limit_usd: weekly, max_trades_per_day: maxDay, updated_at: updatedAt };
}

export async function insertPaperTrade(db: D1Database, row: PaperJournalTradeRow): Promise<void> {
  await db
    .prepare(
      `INSERT INTO paper_journal_trades (
         id, chat_id, side, lev, margin_usd, entry_price, exit_price, sl_price, tp_price,
         pnl_usd, roe_pct, close_reason, emotion_tag, note,
         ctx_cycle_score, ctx_funding_8h_pct, ctx_gate_mult, ctx_fear_greed, ctx_magnet_dist_pct,
         opened_at, closed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.id, row.chat_id, row.side, row.lev, row.margin_usd, row.entry_price, row.exit_price,
      row.sl_price, row.tp_price, row.pnl_usd, row.roe_pct, row.close_reason, row.emotion_tag, row.note,
      row.ctx_cycle_score, row.ctx_funding_8h_pct, row.ctx_gate_mult, row.ctx_fear_greed, row.ctx_magnet_dist_pct,
      row.opened_at, row.closed_at
    )
    .run();
  // Keep latest MAX_TRADES_PER_CHAT rows per user to bound D1 storage
  await db
    .prepare(
      `DELETE FROM paper_journal_trades
       WHERE chat_id = ? AND id NOT IN (
         SELECT id FROM paper_journal_trades WHERE chat_id = ? ORDER BY closed_at DESC LIMIT ?
       )`
    )
    .bind(row.chat_id, row.chat_id, MAX_TRADES_PER_CHAT)
    .run()
    .catch(() => {});
}

export async function deletePaperTrade(db: D1Database, chatId: string, id: string): Promise<boolean> {
  const res = await db
    .prepare(`DELETE FROM paper_journal_trades WHERE id = ? AND chat_id = ?`)
    .bind(id, chatId)
    .run();
  return Number(res.meta?.changes || 0) > 0;
}

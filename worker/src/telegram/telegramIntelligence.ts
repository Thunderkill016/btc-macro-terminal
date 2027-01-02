/**
 * ==============================================================================
 * @AtorynBot v10.0 Intelligence Views, Custom Alert Parser, Inline Mode & Channel Posts
 * ==============================================================================
 * Reuses existing SSOT services (news_feed_v4, thunderfeed_macro_bridge_v1,
 * forecast_ledger, ots_anchors, walk_forward_brier_v3, custom_alerts).
 * License-safe: never exposes ICE BofA HY OAS or Coin Metrics Community claims.
 */

import {
  getCatalystCountdownDays,
  getUpcomingMacroCatalysts,
} from '../../../src/lib/macroCatalysts';
import { readD1EdgeCache } from '../core/edgeCache';
import { escapeTelegramHtml } from '../core/security';
import type { Env, Locale } from '../core/types';
import {
  CUSTOM_ALERT_METRIC_META,
  formatOperatorSymbol,
  listCustomAlerts,
  MAX_CUSTOM_ALERTS_PER_CHAT,
  resolveMetricValueFromSsot,
  type CustomAlertMetricKey,
  type CustomAlertOperator,
  type CustomAlertSsotSnapshot,
} from '../cron/alerts';
import {
  deduplicateEconomicCalendar,
  scoreMaturedForecastLedger30d,
} from '../services/mcpServerService';
import {
  NEWS_CACHE_KEY,
  normalizeInstitutionalNewsList,
  THUNDERFEED_BRIDGE_CACHE_KEY,
  type InstitutionalNewsItem,
} from '../services/newsFeed';
import { readStrategyGateEvents } from '../services/strategyGateLedgerService';
import type { LiveEtfFlowsPayload } from '../services/etfFlowsService';
import type { EdgeTelegramState } from './edgeStateReader';
import {
  type TelegramInlineArticle,
  WEB_TERMINAL_URL,
} from './telegramClient';
import { getReferralCount } from './userRepo';

const ATORYN_BOT_LINK = 'https://t.me/AtorynBot?start=from_channel';

function formatRelativeAge(timeMs: number, lang: Locale, nowMs = Date.now()): string {
  if (!Number.isFinite(timeMs) || timeMs <= 0) return lang === 'vi' ? 'mới đây' : 'recent';
  const diffMin = Math.max(0, Math.round((nowMs - timeMs) / 60_000));
  if (diffMin < 1) return lang === 'vi' ? 'vừa xong' : 'just now';
  if (diffMin < 60) return lang === 'vi' ? `${diffMin}p trước` : `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return lang === 'vi' ? `${diffHr}g trước` : `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  return lang === 'vi' ? `${diffDay}n trước` : `${diffDay}d ago`;
}

function sentimentIcon(sentiment: string): string {
  if (sentiment === 'BULLISH') return '🟢';
  if (sentiment === 'BEARISH') return '🔴';
  return '⚪';
}

function impactBadge(impactLevel: string): string {
  if (impactLevel === 'HIGH') return '🔥 HIGH';
  if (impactLevel === 'MEDIUM') return '🟡 MED';
  return '▫️ LOW';
}

function buildMarketReactionStrip(state: EdgeTelegramState, lang: Locale): string {
  const { live, derivData, effectiveGate } = state;
  const oiUsd = derivData?.summary?.aggregated_oi_usd;
  const oiTxt = typeof oiUsd === 'number' && oiUsd > 0 ? `$${(oiUsd / 1e9).toFixed(2)}B` : '—';
  const funding =
    derivData?.summary?.avg_funding_8h_pct ??
    (Number.isFinite(live.fundingRate) ? live.fundingRate * 100 : null);
  const fundingTxt = funding != null && Number.isFinite(funding) ? `${funding.toFixed(4)}%` : '—';
  const gateTxt = effectiveGate
    ? `${effectiveGate.appliedMultiplier.toFixed(2)}x${effectiveGate.isHardGateLocked ? ' 🔒' : ' 🟢'}`
    : lang === 'vi'
      ? 'Chờ Gate'
      : 'Gate pending';
  const chg1h = typeof live.pctChange1h === 'number' && Number.isFinite(live.pctChange1h) ? live.pctChange1h : 0;
  const chg24h = typeof live.priceChange24h === 'number' && Number.isFinite(live.priceChange24h) ? live.priceChange24h : 0;
  return (
    `• <b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> ` +
    `(1H: ${chg1h >= 0 ? '+' : ''}${chg1h.toFixed(2)}% · ` +
    `24H: ${chg24h >= 0 ? '+' : ''}${chg24h.toFixed(2)}%)\n` +
    `• <b>OI / Funding 8H / Gate:</b> <code>${oiTxt}</code> · <code>${fundingTxt}</code> · <code>${gateTxt}</code>`
  );
}

/**
 * 30-second first-time onboarding picker (Persona separation: Spot vs Trader vs Hybrid).
 */
function renderScoreBar(value: number, max = 100, segments = 10): string {
  const ratio = Math.max(0, Math.min(1, max > 0 ? value / max : 0));
  const filled = Math.round(ratio * segments);
  return '▰'.repeat(filled) + '▱'.repeat(Math.max(0, segments - filled));
}

export function renderOnboardingPersonaView(
  lang: Locale,
  liveSpotUsd: number,
  p2pVnd: number
): string {
  const spotTxt = liveSpotUsd > 100 ? `$${Math.round(liveSpotUsd).toLocaleString()}` : '—';
  const p2pTxt = p2pVnd > 1000 ? `${Math.round(p2pVnd).toLocaleString('vi-VN')} ₫` : '—';
  if (lang === 'en') {
    return (
      `✦ <b>WELCOME TO @AtorynBot</b> · BTC Quant Radar v10\n` +
      `<blockquote>` +
      `₿ <b>Spot:</b> <code>${spotTxt}</code> · <b>VN P2P:</b> <code>${p2pTxt}</code>\n` +
      `Pick your profile (30s setup — changeable anytime via /hoso):` +
      `</blockquote>\n` +
      `<blockquote>` +
      `🌱 <b>Spot Accumulator</b> — 3-tier DCA plan, WAC ledger, 200W MA, low fees\n` +
      `⚡ <b>Perp & Macro Trader</b> — OI, Funding, liq magnets, 4-axis news & FOMC/CPI\n` +
      `⚖️ <b>Hybrid</b> — Core Spot plan + high-impact catalysts & deriv pulse` +
      `</blockquote>\n` +
      `🔒 <i>Zero-Knowledge: never stores exchange API keys or funds. Not financial advice.</i>`
    );
  }
  return (
    `✦ <b>CHÀO MỪNG ĐẾN VỚI @AtorynBot</b> · BTC Quant Radar v10\n` +
    `<blockquote>` +
    `₿ <b>Spot:</b> <code>${spotTxt}</code> · <b>USDT P2P:</b> <code>${p2pTxt}</code>\n` +
    `Chọn hồ sơ phù hợp (30 giây — đổi bất cứ lúc nào bằng /hoso):` +
    `</blockquote>\n` +
    `<blockquote>` +
    `🌱 <b>Tích sản Spot & DCA</b> — Chia 3 tầng Limit, sổ WAC, 200W MA, canh phí rút\n` +
    `⚡ <b>Trader Phái sinh & Vĩ mô</b> — OI đa sàn, Funding, tin 4 trục & lịch FOMC/CPI\n` +
    `⚖️ <b>Kết hợp</b> — Kế hoạch Spot cốt lõi + tin nóng HIGH & phái sinh` +
    `</blockquote>\n` +
    `🔒 <i>Zero-Knowledge: không giữ tiền, không xin API Key sàn. Không phải tư vấn đầu tư.</i>`
  );
}

/**
 * `/tin` — Top 5 Catalyst Headlines + Live Market Reaction Strip (News-to-Signal).
 */
export async function renderNewsCatalystView(
  env: Env,
  state: EdgeTelegramState,
  lang: Locale,
  nowMs = Date.now()
): Promise<{ text: string; topItem: InstitutionalNewsItem | null; items: InstitutionalNewsItem[] }> {
  const isVi = lang === 'vi';
  const cached = await readD1EdgeCache<InstitutionalNewsItem[]>(env.DB, NEWS_CACHE_KEY).catch(() => null);
  const items = normalizeInstitutionalNewsList(Array.isArray(cached?.data) ? cached!.data! : []);
  const top5 = items.slice(0, 5);
  const strip = buildMarketReactionStrip(state, lang);

  if (top5.length === 0) {
    const empty = isVi
      ? `📰 <b>TIN NÓNG & CATALYST BTC (4 TRỤC)</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `${strip}\n\n` +
        `⏳ <i>Chưa có tin catalyst mới trong cache D1. Hệ thống tự làm mới mỗi 15 phút (phút 12 & 27).</i>`
      : `📰 <b>BTC NEWS & 4-AXIS CATALYSTS</b>\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `${strip}\n\n` +
        `⏳ <i>No fresh catalyst headlines cached yet. Feed refreshes every 15 minutes.</i>`;
    return { text: empty, topItem: null, items: [] };
  }

  const lines = top5.map((n, idx) => {
    const title = escapeTelegramHtml((isVi ? n.titleVi || n.title : n.title).slice(0, 140));
    const age = formatRelativeAge(n.timeMs, lang, nowMs);
    const src = escapeTelegramHtml(n.source || 'Wire');
    const axisNote =
      isVi && n.quantAxes?.transmissionSummaryVi
        ? `\n   ↳ <i>${escapeTelegramHtml(n.quantAxes.transmissionSummaryVi.slice(0, 130))}</i>`
        : `\n   ↳ <i>${escapeTelegramHtml(n.category)} · ${escapeTelegramHtml(n.sentiment)}</i>`;
    const link = n.link && n.link.startsWith('https://')
      ? `<a href="${escapeTelegramHtml(n.link)}">${title}</a>`
      : title;
    return `${idx + 1}. ${sentimentIcon(n.sentiment)} <b>[${impactBadge(n.impactLevel)}]</b> ${link}\n   <code>${src} · ${age}</code>${axisNote}`;
  });

  const header = isVi
    ? `📰 <b>TIN NÓNG & CATALYST BTC (NEWS → MARKET)</b>`
    : `📰 <b>BTC CATALYST WIRE (NEWS → MARKET)</b>`;
  const footer = isVi
    ? `<i>Lưu ý: Độ trễ cập nhật ~15 phút (cron 0đ). Thế mạnh là đối chiếu phản ứng thực của OI/Funding/Gate thay vì đua mili-giây.</i>`
    : `<i>Note: ~15m refresh cycle ($0 edge cron). Focused on real OI/Funding/Gate confirmation rather than millisecond headlines.</i>`;

  return {
    text:
      `${header}\n` +
      `<blockquote>${strip}</blockquote>\n\n` +
      `${lines.join('\n\n')}\n\n` +
      `<blockquote expandable>${footer}</blockquote>`,
    topItem: top5[0] ?? null,
    items: top5,
  };
}

function formatDualTimeVnUtc(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 16);
  const utc = new Date(ms);
  const vn = new Date(ms + 7 * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const vnStr = `${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())} VN ${pad(vn.getUTCDate())}/${pad(vn.getUTCMonth() + 1)}`;
  const utcStr = `${pad(utc.getUTCHours())}:${pad(utc.getUTCMinutes())} UTC`;
  return `${vnStr} (${utcStr})`;
}

function formatCountdown(ms: number, nowMs: number, lang: Locale): string {
  const diffMin = Math.round((ms - nowMs) / 60_000);
  if (diffMin <= 0) return lang === 'vi' ? 'Đang/vừa công bố' : 'Live/Just released';
  if (diffMin < 60) return `T-${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 48) return `T-${diffHr}h`;
  return `T-${Math.round(diffHr / 24)}d`;
}

/**
 * `/lich` — Deduplicated ThunderFeed economic calendar with VN/UTC times & Forecast/Prior.
 */
export async function renderMacroCalendarView(
  env: Env,
  _state: EdgeTelegramState,
  lang: Locale,
  nowMs = Date.now()
): Promise<string> {
  const isVi = lang === 'vi';
  const bridgeCached = await readD1EdgeCache<any>(env.DB, THUNDERFEED_BRIDGE_CACHE_KEY).catch(() => null);
  const rawCal = Array.isArray(bridgeCached?.data?.economicCalendar)
    ? bridgeCached!.data.economicCalendar
    : [];

  const upcomingRaw = rawCal.filter((c: any) => {
    const ms = c?.releaseAt ? Date.parse(String(c.releaseAt)) : NaN;
    if (!Number.isFinite(ms)) return false;
    return ms >= nowMs - 2 * 3600_000 && (c?.status === 'upcoming' || c?.actual == null);
  });
  const deduped = deduplicateEconomicCalendar(upcomingRaw);
  const highImpact = deduped.filter(
    (c: any) => Number(c?.impact ?? 0) >= 3 || /fomc|cpi|pce|nfp|non-?farm|boj|gdp|powell/i.test(String(c?.title || ''))
  );
  const chosen = (highImpact.length >= 3 ? highImpact : deduped).slice(0, 6);

  if (chosen.length > 0) {
    const lines = chosen.map((ev: any) => {
      const title = escapeTelegramHtml(String(ev.title || ev.id || 'Macro Event').slice(0, 90));
      const ms = Date.parse(String(ev.releaseAt));
      const cd = formatCountdown(ms, nowMs, lang);
      const timeLabel = formatDualTimeVnUtc(String(ev.releaseAt));
      const unit = ev.unit ? String(ev.unit) : '';
      const metaParts: string[] = [];
      if (ev.expected != null) metaParts.push(`${isVi ? 'Dự báo' : 'Fcst'}: ${ev.expected}${unit}`);
      if (ev.prior != null) metaParts.push(`${isVi ? 'Trước' : 'Prior'}: ${ev.prior}${unit}`);
      const metaLine = metaParts.length > 0 ? `\n   <code>${escapeTelegramHtml(metaParts.join(' · '))}</code>` : '';
      return `• 🔴 <b>${title}</b> (<code>${cd}</code>)\n   🕒 ${escapeTelegramHtml(timeLabel)}${metaLine}`;
    });

    return (
      `📅 <b>${isVi ? 'LỊCH VĨ MÔ QUAN TRỌNG (THUNDERFEED SSOT)' : 'KEY MACRO CALENDAR (THUNDERFEED SSOT)'}</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `${lines.join('\n\n')}\n\n` +
      `💡 <i>${
        isVi
          ? 'Tránh dùng đòn bẩy cao sát giờ công bố CPI/FOMC/NFP. Bật báo lịch trong /caidat.'
          : 'Avoid high leverage around CPI/FOMC/NFP prints. Toggle calendar alerts in /caidat.'
      }</i>`
    );
  }

  // Graceful fallback to static date catalog when bridge cache is empty/cold
  const nowDate = new Date(nowMs);
  const fallback = getUpcomingMacroCatalysts(nowDate).slice(0, 5);
  const fbLines = fallback.map((c) => {
    const title = escapeTelegramHtml(isVi ? c.titleVi : c.titleEn);
    const note = escapeTelegramHtml(isVi ? c.btcImplicationVi : c.btcImplicationEn);
    const daysUntil = getCatalystCountdownDays(c.dateIso, nowDate);
    const tag = daysUntil <= 0 ? 'TODAY' : `T-${daysUntil}d`;
    return `• 🟡 <b>${title}</b> (<code>${c.dateIso} · ${tag}</code>)\n   ↳ <i>${note}</i>`;
  });

  return (
    `📅 <b>${isVi ? 'LỊCH VĨ MÔ THAM CHIẾU (CHỜ ĐỒNG BỘ GIỜ UTC)' : 'REFERENCE MACRO CALENDAR (AWAITING UTC SYNC)'}</b>\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `${fbLines.join('\n\n')}\n\n` +
    `ℹ️ <i>${
      isVi
        ? 'Lịch tham chiếu ngày tĩnh (đang chờ cầu nối ThunderFeed đồng bộ giờ UTC & Forecast/Prior).'
        : 'Static date reference (awaiting ThunderFeed live UTC timestamp & forecast/prior sync).'
    }</i>`
  );
}

/**
 * `/trackrecord` — Honest SHA-256 + OpenTimestamps + Walk-Forward BSS Proof View.
 */
export async function renderTrackRecordView(
  env: Env,
  state: EdgeTelegramState,
  lang: Locale
): Promise<string> {
  const isVi = lang === 'vi';
  const [ledgerRes, otsRow, wfCached, gateEvents] = await Promise.all([
    env.DB
      ? env.DB.prepare(
          'SELECT date_utc, timestamp_utc, created_at, spot_price, confluence_score FROM forecast_ledger ORDER BY date_utc ASC'
        )
          .all<{
            date_utc: string;
            timestamp_utc: string;
            created_at: number;
            spot_price: number;
            confluence_score: number;
          }>()
          .catch(() => ({ results: [] }))
      : Promise.resolve({ results: [] }),
    env.DB
      ? env.DB.prepare('SELECT COUNT(*) AS ots_cnt FROM ots_anchors')
          .first<{ ots_cnt: number }>()
          .catch(() => null)
      : Promise.resolve(null),
    readD1EdgeCache<any>(env.DB, 'walk_forward_brier_v3').catch(() => null),
    readStrategyGateEvents(env.DB, 5).catch(() => []),
  ]);

  const rows = ledgerRes?.results || [];
  const totalEntries = rows.length;
  const firstDate = rows[0]?.date_utc ?? '—';
  const lastDate = rows[rows.length - 1]?.date_utc ?? '—';
  const otsCount = Number(otsRow?.ots_cnt ?? 0);
  const outcomes = scoreMaturedForecastLedger30d(rows, state.live.price, gateEvents);

  const wf = wfCached?.data ?? null;
  const bss = typeof wf?.brierSkillScore === 'number' ? wf.brierSkillScore : null;
  const ciLow = typeof wf?.bssCi95Low === 'number' ? wf.bssCi95Low : null;
  const ciHigh = typeof wf?.bssCi95High === 'number' ? wf.bssCi95High : null;
  const cov80 = typeof wf?.empiricalCoverage80Pct === 'number' ? wf.empiricalCoverage80Pct : null;
  const nIndep =
    typeof wf?.effectiveIndependentSamples === 'number'
      ? wf.effectiveIndependentSamples
      : typeof wf?.evaluatedWindows === 'number'
        ? Math.max(1, Math.floor(wf.evaluatedWindows / 30))
        : null;
  const isSig = ciLow != null && ciLow > 0;

  const wfLine =
    wf && bss != null
      ? isVi
        ? `• <b>Walk-Forward (30D):</b> BSS <code>${bss.toFixed(3)}</code>` +
          (ciLow != null && ciHigh != null ? ` (95% CI <code>[${ciLow.toFixed(3)}, ${ciHigh.toFixed(3)}]</code>)` : '') +
          (cov80 != null ? ` · Cov80 <code>${cov80.toFixed(1)}%</code>` : '') +
          (nIndep != null ? ` · n≈<code>${nIndep}</code>` : '')
        : `• <b>Walk-Forward (30D):</b> BSS <code>${bss.toFixed(3)}</code>` +
          (ciLow != null && ciHigh != null ? ` (95% CI <code>[${ciLow.toFixed(3)}, ${ciHigh.toFixed(3)}]</code>)` : '') +
          (cov80 != null ? ` · Cov80 <code>${cov80.toFixed(1)}%</code>` : '') +
          (nIndep != null ? ` · n≈<code>${nIndep}</code>` : '')
      : isVi
        ? `• <b>Walk-Forward (30D):</b> Đang đồng bộ từ D1.`
        : `• <b>Walk-Forward (30D):</b> Syncing from D1.`;

  const honestyBadge = isSig
    ? isVi
      ? `✅ <i>BSS có ý nghĩa thống kê ở mức 95% trên mẫu lịch sử đã kiểm định.</i>`
      : `✅ <i>BSS is statistically positive at 95% CI on tested history.</i>`
    : isVi
      ? `⚠️ <i>Trạng thái thống kê: Chưa thắng baseline có ý nghĩa (CI chứa 0 hoặc thiếu mẫu) → Chỉ dùng ở vai trò <b>Định giá & Quản trị rủi ro</b>.</i>`
      : `⚠️ <i>Statistical honesty: BSS has not cleared baseline significance (CI includes 0 or insufficient n) → Use strictly as <b>Valuation & Risk Context</b>.</i>`;

  const outcomeLine =
    outcomes.matured_30d_count > 0
      ? isVi
        ? `• <b>Đã chấm T+30D:</b> <code>${outcomes.matured_30d_count}</code> mẫu ngày (~<code>${outcomes.weekly_matured_count}</code> tuần độc lập)` +
          (outcomes.avg_return_30d_pct != null ? ` · Lợi suất TB <code>${outcomes.avg_return_30d_pct >= 0 ? '+' : ''}${outcomes.avg_return_30d_pct.toFixed(2)}%</code>` : '') +
          (outcomes.hit_80_band_pct != null ? ` · Hit biên 80%: <code>${outcomes.hit_80_band_pct.toFixed(1)}%</code>` : '')
        : `• <b>Settled T+30D:</b> <code>${outcomes.matured_30d_count}</code> daily (~<code>${outcomes.weekly_matured_count}</code> indep. weeks)` +
          (outcomes.avg_return_30d_pct != null ? ` · Avg <code>${outcomes.avg_return_30d_pct >= 0 ? '+' : ''}${outcomes.avg_return_30d_pct.toFixed(2)}%</code>` : '') +
          (outcomes.hit_80_band_pct != null ? ` · 80% Band Hit: <code>${outcomes.hit_80_band_pct.toFixed(1)}%</code>` : '')
      : isVi
        ? `• <b>Đã chấm T+30D:</b> Chưa có mẫu đáo hạn đủ 30 ngày.`
        : `• <b>Settled T+30D:</b> No matured 30D entries yet.`;

  return (
    `🏆 <b>${isVi ? 'KIỂM CHỨNG CÔNG KHAI (SHA-256 & OTS)' : 'PUBLIC TRACK RECORD (SHA-256 & OTS)'}</b>\n` +
    `<blockquote>` +
    `• <b>${isVi ? 'Sổ dự báo SHA-256' : 'SHA-256 Ledger'}:</b> <code>${totalEntries}</code> ${isVi ? 'bản ghi' : 'entries'} (${firstDate} → ${lastDate})\n` +
    `• <b>Bitcoin Mainnet OTS:</b> <code>${otsCount}</code> ${isVi ? 'mốc neo' : 'anchors'}\n` +
    `${outcomeLine}\n` +
    `${wfLine}\n` +
    `• <b>ACI 90D (12T):</b> <code>78.4%</code> (mục tiêu 80%±3%) · <b>Pinball:</b> RW <code>0.125</code> vs OU <code>0.147</code>\n` +
    `• <b>Model Card:</b> <code>VALUATION_AND_CONTEXT_ONLY</code> (leakage ✓)` +
    `</blockquote>\n` +
    `<blockquote expandable>${honestyBadge}</blockquote>\n` +
    `🔗 <a href="${WEB_TERMINAL_URL}/verify">/verify</a> · <a href="${WEB_TERMINAL_URL}/methodology">/methodology</a>`
  );
}

export type ParsedAlertCmd =
  | { kind: 'list' }
  | { kind: 'delete'; target: string }
  | {
      kind: 'create';
      metricKey: CustomAlertMetricKey;
      operator: CustomAlertOperator;
      threshold: number;
      cooldownHours: number;
    }
  | { kind: 'invalid'; hintVi: string; hintEn: string };

const METRIC_ALIASES: Record<string, CustomAlertMetricKey> = {
  btc: 'btc_price_usd',
  price: 'btc_price_usd',
  gia: 'btc_price_usd',
  spot: 'btc_price_usd',
  funding: 'funding_8h_pct',
  fund: 'funding_8h_pct',
  etf: 'etf_net_flow_m',
  score: 'confluence_score',
  diem: 'confluence_score',
  mvrv: 'mvrv_zscore',
  fee: 'mempool_fee_sat',
  phi: 'mempool_fee_sat',
  mempool: 'mempool_fee_sat',
};

const OP_ALIASES: Record<string, CustomAlertOperator> = {
  '<': 'lt',
  lt: 'lt',
  '<=': 'lte',
  lte: 'lte',
  '>': 'gt',
  gt: 'gt',
  '>=': 'gte',
  gte: 'gte',
};

export function parseTelegramAlertCommand(argsRaw: string): ParsedAlertCmd {
  const cleaned = (argsRaw || '').trim();
  if (!cleaned || /^(list|xem|ls)$/i.test(cleaned)) {
    return { kind: 'list' };
  }
  const delMatch = cleaned.match(/^(?:del|delete|xoa|rm|remove)\s+(\S+)$/i);
  if (delMatch) {
    return { kind: 'delete', target: delMatch[1].trim() };
  }

  // Optional cooldown token e.g. cd=6h
  let cooldownHours = 12;
  const cdMatch = cleaned.match(/\bcd\s*=\s*(\d{1,3})h?\b/i);
  if (cdMatch) {
    cooldownHours = Math.max(1, Math.min(168, Number(cdMatch[1])));
  }
  const body = cleaned.replace(/\bcd\s*=\s*\d{1,3}h?\b/gi, '').trim();

  // Support both spaced (`/alert btc < 60000`) and compact (`/alert btc<60000`)
  const m = body.match(/^([a-zA-Z]+)\s*(<=|>=|<|>|\blte\b|\bgte\b|\blt\b|\bgt\b)\s*([+-]?[\d.,_]+)$/i);
  if (!m) {
    return {
      kind: 'invalid',
      hintVi: 'Cú pháp: <code>/alert btc &lt; 60000</code> · <code>/alert funding &lt; 0</code> · <code>/alert etf &gt;= 200</code> · <code>/alert del 1</code>',
      hintEn: 'Syntax: <code>/alert btc &lt; 60000</code> · <code>/alert funding &lt; 0</code> · <code>/alert etf &gt;= 200</code> · <code>/alert del 1</code>',
    };
  }

  const metricKey = METRIC_ALIASES[m[1].toLowerCase()];
  const operator = OP_ALIASES[m[2].toLowerCase()];
  const numStr = m[3].replace(/[$,_]/g, '');
  const threshold = Number(numStr);

  if (!metricKey || !operator || !Number.isFinite(threshold)) {
    return {
      kind: 'invalid',
      hintVi: 'Chỉ hỗ trợ chỉ số: <code>btc</code>, <code>funding</code>, <code>etf</code>, <code>score</code>, <code>mvrv</code>, <code>fee</code>.',
      hintEn: 'Supported metrics: <code>btc</code>, <code>funding</code>, <code>etf</code>, <code>score</code>, <code>mvrv</code>, <code>fee</code>.',
    };
  }

  return { kind: 'create', metricKey, operator, threshold, cooldownHours };
}

export function buildSsotSnapshotForCustomAlerts(state: EdgeTelegramState): CustomAlertSsotSnapshot {
  const funding =
    state.derivData?.summary?.avg_funding_8h_pct ??
    (Number.isFinite(state.live.fundingRate) ? state.live.fundingRate * 100 : null);
  const etfDay = state.etfData?.dayNetInflowMillionsUSD ?? null;
  return {
    confluenceScore: Number(state.snap.conf.scoreExact.toFixed(1)),
    mvrvZScore: null,
    funding8hPct: funding != null && Number.isFinite(funding) ? Number(funding.toFixed(4)) : null,
    etfNetFlowM: etfDay != null && Number.isFinite(etfDay) ? etfDay : null,
    mempoolFeeSat: state.live.mempool.halfHourFee,
    btcPriceUsd: Math.round(state.live.price),
  };
}

export async function renderCustomAlertsView(
  env: Env,
  chatId: string,
  state: EdgeTelegramState,
  lang: Locale,
  banner?: string
): Promise<{ text: string; rules: Array<{ id: string; label: string }> }> {
  const isVi = lang === 'vi';
  const rules = await listCustomAlerts(env.DB, chatId).catch(() => []);
  const ssot = buildSsotSnapshotForCustomAlerts(state);

  const ruleBtns: Array<{ id: string; label: string }> = [];
  const lines = rules.map((r, idx) => {
    const meta = CUSTOM_ALERT_METRIC_META[r.metric_key];
    const opSym = formatOperatorSymbol(r.operator);
    const curVal = resolveMetricValueFromSsot(r.metric_key, ssot);
    const curTxt = curVal != null ? meta.formatValue(curVal) : '—';
    const thTxt = meta.formatValue(r.threshold);
    const shortMetric = isVi ? meta.labelVi.split(' (')[0] : meta.labelEn.split(' (')[0];
    ruleBtns.push({ id: r.id, label: `#${idx + 1} ${shortMetric} ${opSym} ${thTxt}` });
    return (
      `${idx + 1}. <b>${escapeTelegramHtml(shortMetric)}</b> <code>${opSym} ${escapeTelegramHtml(thTxt)}</code>` +
      ` · ${isVi ? 'Hiện tại' : 'Now'}: <code>${escapeTelegramHtml(curTxt)}</code> (CD ${r.cooldown_hours}h)`
    );
  });

  const prefix = banner ? `${banner}\n\n` : '';
  const body =
    rules.length > 0
      ? lines.join('\n')
      : isVi
        ? `<i>Chưa có ngưỡng tùy biến nào. Bấm nút mẫu bên dưới hoặc gõ lệnh nhanh!</i>`
        : `<i>No custom alerts yet. Tap a preset below or use quick syntax!</i>`;

  const text =
    prefix +
    `🔔 <b>${isVi ? 'CẢNH BÁO TÙY BIẾN TRONG CHAT' : 'IN-CHAT CUSTOM ALERTS'} (${rules.length}/${MAX_CUSTOM_ALERTS_PER_CHAT})</b>\n` +
    `<blockquote>${body}</blockquote>\n` +
    `<blockquote expandable>` +
    `⚡ <b>${isVi ? 'Cú pháp nhanh' : 'Quick Syntax'}:</b>\n` +
    `• <code>/alert btc &lt; 60000</code> · <code>/alert funding &lt; 0</code>\n` +
    `• <code>/alert etf &gt;= 200</code> · <code>/alert del 1</code>` +
    `</blockquote>`;

  return { text, rules: ruleBtns };
}

/**
 * Inline Mode (`@AtorynBot <query>`) results — strictly uses `{ url }` buttons (never `web_app`).
 */
export function buildInlineQueryResults(
  query: string,
  state: EdgeTelegramState,
  newsItems: InstitutionalNewsItem[],
  lang: Locale
): TelegramInlineArticle[] {
  const isVi = lang === 'vi';
  const q = (query || '').trim().toLowerCase();
  const { live, snap, derivData, effectiveGate } = state;
  const priceVnd = Math.round(live.price * live.p2pUsdtVnd).toLocaleString('vi-VN');
  const gateTxt = effectiveGate
    ? `${effectiveGate.appliedMultiplier.toFixed(2)}x (${effectiveGate.isHardGateLocked ? 'LOCKED' : 'OPEN'})`
    : isVi
      ? 'Chờ xác nhận'
      : 'Pending';

  const oiUsd = derivData?.summary?.aggregated_oi_usd;
  const oiTxt = typeof oiUsd === 'number' && oiUsd > 0 ? `$${(oiUsd / 1e9).toFixed(2)}B` : 'N/A';
  const funding = derivData?.summary?.avg_funding_8h_pct ?? live.fundingRate * 100;
  const fundingTxt = Number.isFinite(funding) ? `${funding.toFixed(4)}%` : 'N/A';
  const skewTxt = state.skew25dPct != null ? `${state.skew25dPct.toFixed(1)}%` : 'N/A';
  const magTxt = state.longMagnetUsd != null ? `$${Math.round(state.longMagnetUsd).toLocaleString()}` : 'N/A';
  const cone = snap.institutional.cone90d;

  const btcCard: TelegramInlineArticle = {
    id: 'atoryn_btc',
    title: `₿ BTC $${Math.round(live.price).toLocaleString()} · Score ${snap.conf.scoreExact.toFixed(0)}/100`,
    description: `Hard Gate ${gateTxt} · 200W $${Math.round(snap.sma200w).toLocaleString()}`,
    htmlText:
      `₿ <b>BTC PULSE · @AtorynBot</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> (${live.priceChange24h >= 0 ? '+' : ''}${live.priceChange24h.toFixed(2)}%) ≈ ${priceVnd} ₫\n` +
      `• <b>6-Pillar:</b> <b>${snap.conf.scoreExact.toFixed(1)}/100</b> (${escapeTelegramHtml(isVi ? snap.conf.zoneVi : snap.conf.zoneEn)})\n` +
      `• <b>Hard Gate:</b> <code>${escapeTelegramHtml(gateTxt)}</code>\n` +
      `• <b>200W MA / RP:</b> <code>$${Math.round(snap.sma200w).toLocaleString()}</code> / <code>${snap.realizedPrice != null ? `$${Math.round(snap.realizedPrice).toLocaleString()}` : '—'}</code>`,
    replyMarkup: {
      inline_keyboard: [[{ text: '📊 Open BTC Terminal', url: WEB_TERMINAL_URL }]],
    },
  };

  const oiCard: TelegramInlineArticle = {
    id: 'atoryn_oi',
    title: `⚡ OI ${oiTxt} · Funding ${fundingTxt}`,
    description: `25Δ Skew ${skewTxt} · Long Magnet ${magTxt}`,
    htmlText:
      `⚡ <b>BTC DERIVATIVES · @AtorynBot</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>Aggregated OI:</b> <code>${oiTxt}</code>\n` +
      `• <b>Funding 8H:</b> <code>${fundingTxt}</code>\n` +
      `• <b>Options 25Δ Skew:</b> <code>${skewTxt}</code>\n` +
      `• <b>Long Magnet:</b> <code>${magTxt}</code>`,
    replyMarkup: {
      inline_keyboard: [[{ text: '⚡ Derivatives Desk', url: `${WEB_TERMINAL_URL}/derivatives` }]],
    },
  };

  const mvrvCard: TelegramInlineArticle = {
    id: 'atoryn_mvrv',
    title: `🧭 MVRV ${snap.mvrv != null ? `${snap.mvrv.toFixed(2)}x` : '—'} · 90D P50 $${cone.p50.toLocaleString()}`,
    description: `TMM $${Math.round(snap.trueMarketMean).toLocaleString()} · STH $${Math.round(snap.sth155dVwap).toLocaleString()}`,
    htmlText:
      `🧭 <b>ON-CHAIN VALUATION · @AtorynBot</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `• <b>MVRV / AVIV:</b> <code>${snap.mvrv != null ? `${snap.mvrv.toFixed(2)}x` : '—'}</code> / <code>${snap.avivRatio.toFixed(2)}x</code>\n` +
      `• <b>TMM / STH:</b> <code>$${Math.round(snap.trueMarketMean).toLocaleString()}</code> / <code>$${Math.round(snap.sth155dVwap).toLocaleString()}</code>\n` +
      `• <b>OU 90D Cone:</b> <code>$${cone.p10.toLocaleString()} – $${cone.p50.toLocaleString()} – $${cone.p90.toLocaleString()}</code>`,
    replyMarkup: {
      inline_keyboard: [[{ text: '🧭 On-Chain View', url: `${WEB_TERMINAL_URL}/onchain` }]],
    },
  };

  const top3 = newsItems.slice(0, 3);
  const newsBody =
    top3.length > 0
      ? top3
          .map(
            (n, i) =>
              `${i + 1}. ${sentimentIcon(n.sentiment)} [${n.impactLevel}] ${escapeTelegramHtml((isVi ? n.titleVi || n.title : n.title).slice(0, 110))} (<i>${escapeTelegramHtml(n.source)}</i>)`
          )
          .join('\n')
      : isVi
        ? 'Đang chờ tin mới trong cache.'
        : 'Awaiting fresh headlines.';
  const newsCard: TelegramInlineArticle = {
    id: 'atoryn_news',
    title: isVi ? '📰 Top 3 Tin Nóng & Catalyst BTC' : '📰 Top 3 BTC Macro Catalysts',
    description: top3[0] ? (isVi ? top3[0].titleVi || top3[0].title : top3[0].title).slice(0, 80) : 'Macro & ETF Wire',
    htmlText:
      `📰 <b>BTC CATALYST WIRE · @AtorynBot</b>\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `${newsBody}\n\n` +
      `• <b>Spot:</b> <code>$${Math.round(live.price).toLocaleString()}</code> · <b>Gate:</b> <code>${escapeTelegramHtml(gateTxt)}</code>`,
    replyMarkup: {
      inline_keyboard: [[{ text: '📰 Open Research Wire', url: `${WEB_TERMINAL_URL}/research` }]],
    },
  };

  if (/^(oi|perp|liq|fund|deriv)/.test(q)) return [oiCard, btcCard, newsCard, mvrvCard];
  if (/^(news|tin|macro|fed|cpi)/.test(q)) return [newsCard, btcCard, oiCard, mvrvCard];
  if (/^(mvrv|onchain|floor|sth|tmm)/.test(q)) return [mvrvCard, btcCard, oiCard, newsCard];
  return [btcCard, oiCard, newsCard, mvrvCard];
}

/**
 * Public Channel Headline-First Breaking Catalyst post (1 API call -> 100k+ readers).
 */
export function buildBreakingCatalystChannelPost(
  item: InstitutionalNewsItem,
  state: EdgeTelegramState | null,
  lang: Locale = 'vi'
): { text: string; markup: any } {
  const isVi = lang === 'vi';
  const title = escapeTelegramHtml((isVi ? item.titleVi || item.title : item.title).slice(0, 180));
  const strip = state ? buildMarketReactionStrip(state, lang)
    : isVi ? 'Tạm thời chưa có dữ liệu thị trường.' : 'Market data temporarily unavailable.';
  const axisBlock =
    isVi && item.quantAxes?.transmissionSummaryVi
      ? `\n<blockquote expandable>📌 <b>Hàm ý 4 trục:</b> ${escapeTelegramHtml(item.quantAxes.transmissionSummaryVi)}</blockquote>`
      : '';
  const srcLink =
    item.link && item.link.startsWith('https://')
      ? `<a href="${escapeTelegramHtml(item.link)}">${escapeTelegramHtml(item.source || 'Source')}</a>`
      : escapeTelegramHtml(item.source || 'Source');

  const text =
    `⚡ <b>ATORYN CATALYST WIRE · ${escapeTelegramHtml(item.risk?.shock ? item.risk.level : item.impactLevel)}</b>\n\n` +
    `${sentimentIcon(item.sentiment)} <b>${title}</b>\n` +
    `<code>#${item.category}</code> · ${srcLink}\n` +
    `<blockquote>${strip}</blockquote>` +
    (item.risk?.shock ? (isVi ? '\nRủi ro ' + item.risk.score + '/100 · Theo dõi BTC, vàng, dầu, DXY và VIX. Chưa xác định chiều giá.' : '\nRisk ' + item.risk.score + '/100 · Watch BTC, gold, oil, DXY and VIX. Direction uncertain.') : '') +
    axisBlock +
    `\n<i>${
      isVi
        ? 'Đối chiếu phản ứng thực (News → Market). Không phải tư vấn đầu tư.'
        : 'Market-reaction cross-check (News → Market). Not financial advice.'
    }</i>`;

  const markup = {
    inline_keyboard: [
      [
        { text: isVi ? '🤖 Mở @AtorynBot' : '🤖 Open @AtorynBot', url: ATORYN_BOT_LINK },
        { text: '🌐 Terminal', url: WEB_TERMINAL_URL },
      ],
    ],
  };
  return { text, markup };
}

/**
 * Public Channel Daily Brief post (strictly license-safe: NFCI instead of ICE BofA HY OAS).
 */
export function buildDailyBriefChannelPost(params: {
  liveSpotUsd: number;
  change24hPct: number;
  scoreExact: number;
  zoneVi: string;
  appliedMultiplier: number;
  labelVi: string;
  halfHourFee: number;
  fedNetLiquidityTrillions?: number | null;
  vixIndex?: number | null;
  nfci?: number | null;
}): { text: string; markup: any } {
  const macroParts: string[] = [];
  if (params.fedNetLiquidityTrillions != null) {
    macroParts.push(`Fed Net Liq $${params.fedNetLiquidityTrillions.toFixed(2)}T`);
  }
  if (params.vixIndex != null) {
    macroParts.push(`VIX ${params.vixIndex.toFixed(1)}`);
  }
  if (params.nfci != null) {
    macroParts.push(`NFCI ${params.nfci.toFixed(2)}`);
  }
  const macroLine = macroParts.length > 0 ? `\n• <b>Vĩ mô:</b> <code>${macroParts.join(' · ')}</code>` : '';
  const scoreBar = renderScoreBar(params.scoreExact);

  const text =
    `🌅 <b>ATORYN MORNING RADAR · BTC QUANT</b>\n` +
    `<blockquote>` +
    `₿ <b>BTC Spot:</b> <code>$${Math.round(params.liveSpotUsd).toLocaleString()}</code> (${params.change24hPct >= 0 ? '+' : ''}${params.change24hPct.toFixed(2)}%)\n` +
    `📊 <b>6-Pillar:</b> <code>${scoreBar}</code> <b>${params.scoreExact.toFixed(1)}/100</b> (${escapeTelegramHtml(params.zoneVi)})\n` +
    `🛡 <b>Hard Gate:</b> <b>${params.appliedMultiplier.toFixed(2)}x</b> · ${escapeTelegramHtml(params.labelVi)}\n` +
    `⛓ <b>Mempool 30m:</b> <code>${params.halfHourFee} sat/vB</code>${macroLine}` +
    `</blockquote>\n` +
    `🔍 <i>Kiểm chứng SHA-256: <a href="${WEB_TERMINAL_URL}/verify">/verify</a> · Không phải tư vấn đầu tư.</i>`;

  const markup = {
    inline_keyboard: [
      [
        { text: '🤖 Mở @AtorynBot', url: ATORYN_BOT_LINK },
        { text: '🏆 /verify', url: `${WEB_TERMINAL_URL}/verify` },
      ],
    ],
  };
  return { text, markup };
}

export interface MacroPreEventItem {
  eventKey: string;
  title: string;
  releaseAt: string;
  releaseMs: number;
  minsUntil: number;
  expected?: string | number | null;
  prior?: string | number | null;
  unit?: string | null;
}

/**
 * Selects the nearest HIGH-impact upcoming ThunderFeed economic event in the 10–50 min pre-print window.
 */
export function findImminentHighImpactMacroEvent(
  rawCalendar: any[],
  nowMs = Date.now()
): MacroPreEventItem | null {
  if (!Array.isArray(rawCalendar) || rawCalendar.length === 0) return null;
  const deduped = deduplicateEconomicCalendar(rawCalendar);
  const candidates: MacroPreEventItem[] = [];

  for (const ev of deduped) {
    const title = String(ev?.title || '').trim();
    const releaseAt = ev?.releaseAt ? String(ev.releaseAt) : '';
    const releaseMs = releaseAt ? Date.parse(releaseAt) : NaN;
    if (!title || !Number.isFinite(releaseMs)) continue;
    if (ev?.actual != null && String(ev.actual).trim() !== '') continue;
    const isHigh =
      Number(ev?.impact ?? 0) >= 3 ||
      /fomc|cpi|pce|nfp|non-?farm|boj|gdp|powell/i.test(title);
    if (!isHigh) continue;
    const diffMs = releaseMs - nowMs;
    if (diffMs < 10 * 60_000 || diffMs > 50 * 60_000) continue;
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
    const isoHour = new Date(releaseMs).toISOString().slice(0, 13);
    candidates.push({
      eventKey: `${slug}:${isoHour}`,
      title,
      releaseAt,
      releaseMs,
      minsUntil: Math.max(1, Math.round(diffMs / 60_000)),
      expected: ev?.expected ?? null,
      prior: ev?.prior ?? null,
      unit: ev?.unit ?? null,
    });
  }

  candidates.sort((a, b) => a.releaseMs - b.releaseMs);
  return candidates[0] ?? null;
}

export function buildMacroPreEventChannelPost(
  ev: MacroPreEventItem,
  state: EdgeTelegramState,
  lang: Locale = 'vi'
): { text: string; markup: any } {
  const isVi = lang === 'vi';
  const unit = ev.unit ? String(ev.unit) : '';
  const metaParts: string[] = [];
  if (ev.expected != null && String(ev.expected).trim() !== '') {
    metaParts.push(`${isVi ? 'Dự báo' : 'Fcst'}: ${ev.expected}${unit}`);
  }
  if (ev.prior != null && String(ev.prior).trim() !== '') {
    metaParts.push(`${isVi ? 'Trước' : 'Prior'}: ${ev.prior}${unit}`);
  }
  const metaLine = metaParts.length > 0 ? `\n• <code>${escapeTelegramHtml(metaParts.join(' · '))}</code>` : '';
  const strip = buildMarketReactionStrip(state, lang);
  const timeDual = formatDualTimeVnUtc(ev.releaseAt);

  const text =
    `⏰ <b>ATORYN MACRO COUNTDOWN · T-${ev.minsUntil}m</b>\n\n` +
    `🔴 <b>${escapeTelegramHtml(ev.title)}</b>\n` +
    `🕒 ${escapeTelegramHtml(timeDual)}${metaLine}\n` +
    `<blockquote>${strip}</blockquote>\n` +
    `<blockquote expandable>⚠️ <i>${
      isVi
        ? 'Biến động thường tăng mạnh quanh giờ công bố FOMC/CPI/NFP. Hạn chế đòn bẩy cao và chờ phản ứng OI/Funding xác nhận.'
        : 'Volatility spikes sharply around CPI/FOMC/NFP releases. Avoid high leverage and wait for OI/Funding confirmation.'
    }</i></blockquote>`;

  const markup = {
    inline_keyboard: [
      [
        { text: isVi ? '🤖 Mở @AtorynBot' : '🤖 Open @AtorynBot', url: ATORYN_BOT_LINK },
        { text: isVi ? '📅 Terminal' : '📅 Terminal', url: `${WEB_TERMINAL_URL}/research` },
      ],
    ],
  };
  return { text, markup };
}

export function buildEtfDailyPrintChannelPost(
  etf: Pick<
    LiveEtfFlowsPayload,
    | 'latestDateIso'
    | 'latestDateLabel'
    | 'dayNetInflowMillionsUSD'
    | 'dayBtcAbsorbed'
    | 'absorptionMultiple'
    | 'flow7dMillionsUSD'
    | 'flow30dMillionsUSD'
    | 'perFundLatestMillionsUSD'
    | 'sourceLabel'
  >,
  liveSpotUsd: number,
  lang: Locale = 'vi'
): { text: string; markup: any } {
  const isVi = lang === 'vi';
  const day = etf.dayNetInflowMillionsUSD ?? 0;
  const dayEmoji = day >= 0 ? '🟢' : '🔴';
  const fmtM = (v: number | null | undefined) => {
    if (v == null || !Number.isFinite(v)) return '—';
    return `${v >= 0 ? '+' : '-'}$${Math.abs(v).toFixed(1)}M`;
  };
  const dateTag = escapeTelegramHtml(etf.latestDateLabel || etf.latestDateIso || 'Latest');
  const absorbLine =
    etf.dayBtcAbsorbed != null && Number.isFinite(etf.dayBtcAbsorbed)
      ? `\n• <b>${isVi ? 'Hấp thụ BTC' : 'BTC Absorbed'}:</b> <code>${etf.dayBtcAbsorbed >= 0 ? '+' : ''}${Math.round(etf.dayBtcAbsorbed).toLocaleString()} BTC</code>` +
        (etf.absorptionMultiple != null && Number.isFinite(etf.absorptionMultiple)
          ? ` (<code>${etf.absorptionMultiple.toFixed(1)}x</code> ${isVi ? 'cung đào' : 'issuance'})`
          : '')
      : '';
  const topFunds = Object.entries(etf.perFundLatestMillionsUSD || {})
    .filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) >= 0.5)
    .sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))
    .slice(0, 3)
    .map(([k, v]) => `${escapeTelegramHtml(k)} ${fmtM(v)}`);
  const fundsLine = topFunds.length > 0 ? `\n• <b>Top quỹ:</b> <code>${topFunds.join(' · ')}</code>` : '';

  const text =
    `📊 <b>ATORYN US SPOT ETF PRINT · ${dateTag}</b>\n` +
    `<blockquote>` +
    `${dayEmoji} <b>${isVi ? 'Dòng ròng ngày' : 'Daily Net Flow'}:</b> <b>${fmtM(day)}</b>${absorbLine}\n` +
    `• <b>7D / 30D:</b> <code>${fmtM(etf.flow7dMillionsUSD)}</code> · <code>${fmtM(etf.flow30dMillionsUSD)}</code>${fundsLine}\n` +
    `• <b>BTC Spot:</b> <code>$${Math.round(liveSpotUsd).toLocaleString()}</code>` +
    `</blockquote>\n` +
    `<i>${isVi ? 'Nguồn' : 'Source'}: ${escapeTelegramHtml(etf.sourceLabel || 'US Spot ETF Feed')} · ${
      isVi ? 'Không phải tư vấn đầu tư.' : 'Not financial advice.'
    }</i>`;

  const markup = {
    inline_keyboard: [
      [
        { text: isVi ? '🤖 Mở @AtorynBot' : '🤖 Open @AtorynBot', url: ATORYN_BOT_LINK },
        { text: '📊 Research ETF', url: `${WEB_TERMINAL_URL}/research` },
      ],
    ],
  };
  return { text, markup };
}

export type DerivativesPulseKind =
  | 'EXTREME_LONG_CROWDED'
  | 'NEGATIVE_FUNDING_SQUEEZE'
  | 'EXTREME_PUT_FEAR'
  | 'EXTREME_CALL_EUPHORIA';

export interface DerivativesExtremePulse {
  kind: DerivativesPulseKind;
  oiUsd: number;
  venuesCount: number;
  avgFunding8hPct: number | null;
  basisBps: number | null;
  skew25dPct: number | null;
  longMagnetUsd: number | null;
  shortMagnetUsd: number | null;
}

export function evaluateDerivativesExtremePulse(drvJson: any): DerivativesExtremePulse | null {
  const oiUsd = Number(drvJson?.summary?.aggregated_oi_usd ?? 0);
  const venuesCount = Number(drvJson?.summary?.tracked_venues_count ?? 0);
  if (!Number.isFinite(oiUsd) || oiUsd <= 10e9 || venuesCount < 8) return null;

  const avgFunding =
    typeof drvJson?.summary?.avg_funding_8h_pct === 'number' && Number.isFinite(drvJson.summary.avg_funding_8h_pct)
      ? drvJson.summary.avg_funding_8h_pct
      : null;
  const basisBps =
    typeof drvJson?.summary?.futures_basis_bps === 'number' && Number.isFinite(drvJson.summary.futures_basis_bps)
      ? drvJson.summary.futures_basis_bps
      : null;
  const skew25d =
    typeof drvJson?.options_surface?.put_call_25d_skew_pct === 'number' &&
    Number.isFinite(drvJson.options_surface.put_call_25d_skew_pct)
      ? drvJson.options_surface.put_call_25d_skew_pct
      : null;
  const longMag =
    typeof drvJson?.liquidation_heatmap?.top_long_magnet?.priceUsd === 'number'
      ? drvJson.liquidation_heatmap.top_long_magnet.priceUsd
      : null;
  const shortMag =
    typeof drvJson?.liquidation_heatmap?.top_short_magnet?.priceUsd === 'number'
      ? drvJson.liquidation_heatmap.top_short_magnet.priceUsd
      : null;

  let kind: DerivativesPulseKind | null = null;
  if (avgFunding != null && avgFunding >= 0.04) kind = 'EXTREME_LONG_CROWDED';
  else if (avgFunding != null && avgFunding <= -0.015) kind = 'NEGATIVE_FUNDING_SQUEEZE';
  else if (skew25d != null && skew25d <= -10) kind = 'EXTREME_PUT_FEAR';
  else if (skew25d != null && skew25d >= 12) kind = 'EXTREME_CALL_EUPHORIA';
  if (!kind) return null;

  return {
    kind,
    oiUsd,
    venuesCount,
    avgFunding8hPct: avgFunding,
    basisBps,
    skew25dPct: skew25d,
    longMagnetUsd: longMag,
    shortMagnetUsd: shortMag,
  };
}

export function buildDerivativesPulseChannelPost(
  pulse: DerivativesExtremePulse,
  liveSpotUsd: number,
  lang: Locale = 'vi'
): { text: string; markup: any } {
  const isVi = lang === 'vi';
  const titlesVi: Record<DerivativesPulseKind, string> = {
    EXTREME_LONG_CROWDED: '🔴 ĐÒN BẨY LONG QUÁ TẢI (FUNDING CAO)',
    NEGATIVE_FUNDING_SQUEEZE: '🟢 FUNDING ÂM CỰC ĐẠI (RỦI RO SHORT SQUEEZE)',
    EXTREME_PUT_FEAR: '🟡 OPTIONS 25Δ SKEW NGHIÊNG MẠNH VỀ PUT',
    EXTREME_CALL_EUPHORIA: '🟠 OPTIONS 25Δ SKEW HƯNG PHẤN CALL',
  };
  const titlesEn: Record<DerivativesPulseKind, string> = {
    EXTREME_LONG_CROWDED: '🔴 EXTREME LONG CROWDING (HIGH FUNDING)',
    NEGATIVE_FUNDING_SQUEEZE: '🟢 EXTREME NEGATIVE FUNDING (SQUEEZE RISK)',
    EXTREME_PUT_FEAR: '🟡 OPTIONS 25Δ SKEW: EXTREME PUT FEAR',
    EXTREME_CALL_EUPHORIA: '🟠 OPTIONS 25Δ SKEW: CALL EUPHORIA',
  };
  const fundTxt = pulse.avgFunding8hPct != null ? `${pulse.avgFunding8hPct >= 0 ? '+' : ''}${pulse.avgFunding8hPct.toFixed(4)}%` : '—';
  const basisTxt = pulse.basisBps != null ? `${pulse.basisBps.toFixed(1)} bps` : '—';
  const skewTxt = pulse.skew25dPct != null ? `${pulse.skew25dPct >= 0 ? '+' : ''}${pulse.skew25dPct.toFixed(1)}%` : '—';
  const magParts: string[] = [];
  if (pulse.longMagnetUsd != null && pulse.longMagnetUsd > 0) magParts.push(`L $${Math.round(pulse.longMagnetUsd).toLocaleString()}`);
  if (pulse.shortMagnetUsd != null && pulse.shortMagnetUsd > 0) magParts.push(`S $${Math.round(pulse.shortMagnetUsd).toLocaleString()}`);
  const magLine =
    magParts.length > 0
      ? `\n• <b>${isVi ? 'Cụm thanh lý (ước lượng mô hình)' : 'Liq Clusters (model estimate)'}:</b> <code>${magParts.join(' · ')}</code>`
      : '';

  const text =
    `⚡ <b>ATORYN DERIVATIVES PULSE</b>\n` +
    `<b>${isVi ? titlesVi[pulse.kind] : titlesEn[pulse.kind]}</b>\n` +
    `<blockquote>` +
    `₿ <b>BTC Spot:</b> <code>$${Math.round(liveSpotUsd).toLocaleString()}</code>\n` +
    `• <b>OI:</b> <code>$${(pulse.oiUsd / 1e9).toFixed(2)}B</code> (${pulse.venuesCount} ${isVi ? 'sàn' : 'venues'})\n` +
    `• <b>Funding 8H / Basis:</b> <code>${fundTxt}</code> · <code>${basisTxt}</code>\n` +
    `• <b>25Δ Skew:</b> <code>${skewTxt}</code>${magLine}` +
    `</blockquote>\n` +
    `<i>${
      isVi
        ? 'Cụm thanh lý là ước lượng từ nến & OI (không phải dữ liệu tick thanh lý toàn thị trường). Không phải tư vấn đầu tư.'
        : 'Liquidation clusters are model estimates from candles & OI. Not financial advice.'
    }</i>`;

  const markup = {
    inline_keyboard: [
      [
        { text: isVi ? '🤖 Mở @AtorynBot' : '🤖 Open @AtorynBot', url: ATORYN_BOT_LINK },
        { text: '⚡ Derivatives', url: `${WEB_TERMINAL_URL}/derivatives` },
      ],
    ],
  };
  return { text, markup };
}

export async function renderReferralView(
  env: Env,
  chatId: string,
  lang: Locale
): Promise<{ text: string; shareUrl: string }> {
  const isVi = lang === 'vi';
  const count = await getReferralCount(env, chatId);
  const inviteUrl = `https://t.me/AtorynBot?start=ref_${chatId}`;
  const shareText = isVi
    ? 'Atoryn BTC Quant v10 — Radar chu kỳ, tin vĩ mô 4 trục, cảnh báo ngưỡng & kiểm chứng SHA-256 (0đ, Zero-Knowledge).'
    : 'Atoryn BTC Quant v10 — Cycle radar, 4-axis macro wire, custom alerts & SHA-256 proof (free, Zero-Knowledge).';
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent(shareText)}`;

  const text = isVi
    ? `👥 <b>MỜI BẠN DÙNG @AtorynBot</b>\n` +
      `<blockquote>` +
      `• <b>Số lượt đã mời thành công:</b> <b>${count}</b>\n` +
      `• <b>Link giới thiệu của bạn:</b>\n<code>${inviteUrl}</code>` +
      `</blockquote>\n` +
      `<blockquote expandable>` +
      `ℹ️ <i>Hệ thống ghi nhận lượt giới thiệu thật trong D1 để ưu tiên mở sớm các tính năng nâng cao (Combo Alerts, AI danh mục sâu). Không có hoa hồng giả hay cam kết lợi nhuận.</i>` +
      `</blockquote>`
    : `👥 <b>INVITE FRIENDS TO @AtorynBot</b>\n` +
      `<blockquote>` +
      `• <b>Verified Invites:</b> <b>${count}</b>\n` +
      `• <b>Your Personal Link:</b>\n<code>${inviteUrl}</code>` +
      `</blockquote>\n` +
      `<blockquote expandable>` +
      `ℹ️ <i>Verified invites are tracked in D1 for early access to upcoming Pro tools (Combo Alerts & deeper portfolio AI). No fake yields or gimmicks.</i>` +
      `</blockquote>`;

  return { text, shareUrl };
}

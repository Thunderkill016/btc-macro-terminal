/**
 * ==============================================================================
 * Telegram Client, HTML Sanitizer/Chunker & Clean v9.0 Keyboards (@AtorynBot)
 * ==============================================================================
 * - Strict numeric Chat ID validation (rejects @username, avoids silent DM failures).
 * - Safe Markdown -> Telegram HTML conversion + newline-aware message chunking.
 * - Clean 4-6 button mobile-first inline keyboards matching Web Simple vs Pro modes.
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { escapeTelegramHtml } from '../core/security';
import type { DcaFrequency, Env, ExperienceMode, Locale, UserProfileRow } from '../core/types';
import type { NormalizedAlertSubscription } from './userRepo';

export const TELEGRAM_API_BASE = 'https://api.telegram.org/bot';
export const WEB_TERMINAL_URL = 'https://btc.thunderkill016.workers.dev';

/**
 * Only numeric Telegram user/group/channel IDs can receive Bot API push alerts.
 */
export function isValidTelegramSubscriberChatId(chatId: string): boolean {
  return /^-?\d{5,20}$/.test((chatId || '').trim());
}

/**
 * Converts Markdown (including AI replies with **bold**, *italic*, headings, lists, `code`)
 * into safe Telegram HTML without breaking entities on `<`, `>`, or `&`.
 */
export function markdownToTelegramHtml(raw: string): string {
  const normalized = String(raw || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';

  const codeBlocks: string[] = [];
  let work = normalized.replace(/```(?:[a-zA-Z0-9_-]+)?\n?([\s\S]*?)```/g, (_m, inner: string) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre>${escapeTelegramHtml(inner.trim())}</pre>`);
    return `@@CODEBLOCK_${idx}@@`;
  });

  const inlineCodes: string[] = [];
  work = work.replace(/`([^`\n]+)`/g, (_m, inner: string) => {
    const idx = inlineCodes.length;
    inlineCodes.push(`<code>${escapeTelegramHtml(inner)}</code>`);
    return `@@INLINECODE_${idx}@@`;
  });

  // Escape all remaining raw text first
  work = escapeTelegramHtml(work);

  // Convert Markdown headings `# ...` -> bold line
  work = work.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');

  // Convert bullet prefixes `- ` or `* ` -> clean `• `
  work = work.replace(/^\s*[-*]\s+/gm, '• ');

  // Convert **bold** / __bold__ and *italic*
  work = work.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
  work = work.replace(/__(.+?)__/g, '<b>$1</b>');
  work = work.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');

  // Restore protected code tokens
  work = work.replace(/@@INLINECODE_(\d+)@@/g, (_m, i: string) => inlineCodes[Number(i)] || '');
  work = work.replace(/@@CODEBLOCK_(\d+)@@/g, (_m, i: string) => codeBlocks[Number(i)] || '');

  return work.trim();
}

/**
 * Splits long Telegram messages at clean newline boundaries under 3800 chars.
 */
export function splitTelegramMessage(text: string, maxLen = 3800): string[] {
  const clean = String(text || '').trim();
  if (!clean) return [''];
  if (clean.length <= maxLen) return [clean];

  const chunks: string[] = [];
  const lines = clean.split('\n');
  let buffer = '';

  for (const line of lines) {
    if (line.length > maxLen) {
      if (buffer) {
        chunks.push(buffer.trim());
        buffer = '';
      }
      for (let i = 0; i < line.length; i += maxLen) {
        chunks.push(line.slice(i, i + maxLen));
      }
      continue;
    }
    const candidate = buffer ? `${buffer}\n${line}` : line;
    if (candidate.length > maxLen) {
      chunks.push(buffer.trim());
      buffer = line;
    } else {
      buffer = candidate;
    }
  }
  if (buffer.trim()) chunks.push(buffer.trim());
  return chunks.length > 0 ? chunks : [clean.slice(0, maxLen)];
}

function extractTelegramErrorSummary(rawBody: string): string {
  try {
    const parsed = JSON.parse(rawBody) as { error_code?: number; description?: string };
    const code = parsed?.error_code ?? '';
    const desc = String(parsed?.description ?? '').slice(0, 140);
    return `${code} ${desc}`.trim() || 'unknown';
  } catch {
    return rawBody.slice(0, 140).replace(/\s+/g, ' ').trim() || 'unknown';
  }
}

export async function sendChatAction(
  token: string | undefined,
  chatId: string,
  action: 'typing' | 'upload_photo' = 'typing'
): Promise<void> {
  const cleanToken = token?.trim();
  if (!cleanToken) return;
  try {
    await fetch(`${TELEGRAM_API_BASE}${cleanToken}/sendChatAction`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, action }),
    });
  } catch {
    // Non-fatal UX indicator
  }
}

export async function sendTelegramMessage(
  token: string | undefined,
  chatId: string,
  htmlText: string,
  replyMarkup?: any
): Promise<boolean> {
  const cleanToken = token?.trim();
  if (!cleanToken) {
    console.error('[Telegram] sendMessage skipped: missing TELEGRAM_BOT_TOKEN');
    return false;
  }
  const chunks = splitTelegramMessage(htmlText, 3800);

  let allOk = true;
  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    const payload: any = {
      chat_id: chatId,
      text: chunks[i],
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    };
    if (isLast && replyMarkup) payload.reply_markup = replyMarkup;

    const res = await fetch(`${TELEGRAM_API_BASE}${cleanToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(
        `[Telegram] sendMessage HTML failed status=${res.status} detail="${extractTelegramErrorSummary(errBody)}"`
      );
      // Auth/forbidden errors won't succeed on plain-text retry
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        allOk = false;
        continue;
      }
      // Fallback: strip HTML tags cleanly on 400 parse errors so message never drops silently
      const plainText = chunks[i].replace(/<[^>]+>/g, '');
      const retry = await fetch(`${TELEGRAM_API_BASE}${cleanToken}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: plainText,
          disable_web_page_preview: true,
          ...(isLast && replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
      });
      if (!retry.ok) {
        const retryBody = await retry.text().catch(() => '');
        console.error(
          `[Telegram] sendMessage plain retry failed status=${retry.status} detail="${extractTelegramErrorSummary(retryBody)}"`
        );
        allOk = false;
      }
    }
  }
  return allOk;
}

export async function editTelegramMessage(
  token: string | undefined,
  chatId: string,
  messageId: number,
  htmlText: string,
  replyMarkup?: any
): Promise<boolean> {
  const cleanToken = token?.trim();
  if (!cleanToken) {
    console.error('[Telegram] editMessageText skipped: missing TELEGRAM_BOT_TOKEN');
    return false;
  }
  if (htmlText.length > 3950) {
    return sendTelegramMessage(cleanToken, chatId, htmlText, replyMarkup);
  }
  const payload: any = {
    chat_id: chatId,
    message_id: messageId,
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (replyMarkup) payload.reply_markup = replyMarkup;

  const res = await fetch(`${TELEGRAM_API_BASE}${cleanToken}/editMessageText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (res.ok) return true;
  const errBody = await res.text().catch(() => '');
  if (errBody.includes('message is not modified')) return true;
  console.error(
    `[Telegram] editMessageText failed status=${res.status} detail="${extractTelegramErrorSummary(errBody)}"`
  );
  return sendTelegramMessage(cleanToken, chatId, htmlText, replyMarkup);
}

export async function answerCallbackQuery(
  token: string | undefined,
  callbackQueryId: string,
  text?: string
): Promise<void> {
  const cleanToken = token?.trim();
  if (!cleanToken) return;
  try {
    await fetch(`${TELEGRAM_API_BASE}${cleanToken}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callback_query_id: callbackQueryId, ...(text ? { text } : {}) }),
    });
  } catch {
    // Ignore expired callback ids
  }
}

export function getHomeKeyboard(lang: Locale, _mode: ExperienceMode = 'simple') {
  const isVi = lang === 'vi';
  return {
    inline_keyboard: [
      [
        { text: isVi ? '🎯 Kế hoạch mua' : '🎯 Buy Plan', callback_data: 'nav:plan' },
        { text: isVi ? '💼 Ví & Sổ lệnh' : '💼 Wallet & Ledger', callback_data: 'nav:wallet' },
      ],
      [
        { text: isVi ? '📊 Phân tích sâu' : '📊 Deep Analysis', callback_data: 'nav:analysis' },
        { text: isVi ? '🤖 Hỏi AI nhanh' : '🤖 Quick AI Brief', callback_data: 'ai:prompt' },
      ],
      [
        { text: isVi ? '⚙️ Cài đặt' : '⚙️ Settings', callback_data: 'nav:settings' },
        { text: isVi ? '🌐 Mở Web' : '🌐 Open Web', url: WEB_TERMINAL_URL },
      ],
    ],
  };
}

export function getPlanKeyboard(lang: Locale, mode: ExperienceMode) {
  const isVi = lang === 'vi';
  const toggleModeLabel =
    mode === 'simple'
      ? isVi
        ? '🔬 Chế độ Chuyên sâu'
        : '🔬 Switch to Pro'
      : isVi
        ? '🌱 Chế độ Dễ hiểu'
        : '🌱 Switch to Simple';
  return {
    inline_keyboard: [
      [
        { text: toggleModeLabel, callback_data: 'set:mode_plan' },
        { text: isVi ? '🔄 Làm mới' : '🔄 Refresh', callback_data: 'nav:plan' },
      ],
      [
        { text: isVi ? '💼 Ví & Sổ lệnh' : '💼 Wallet', callback_data: 'nav:wallet' },
        { text: isVi ? '🏠 Trang chủ' : '🏠 Home', callback_data: 'nav:home' },
      ],
    ],
  };
}

export function getAnalysisHubKeyboard(lang: Locale) {
  const isVi = lang === 'vi';
  return {
    inline_keyboard: [
      [
        { text: isVi ? '🧭 Radar Chu Kỳ' : '🧭 Cycle Radar', callback_data: 'an:radar' },
        { text: isVi ? '⚡ Phái Sinh & Rủi Ro' : '⚡ Derivatives', callback_data: 'an:stress' },
      ],
      [
        { text: isVi ? '📈 Thang Chốt Lời' : '📈 Exit Ladder', callback_data: 'an:exit' },
        { text: isVi ? '🏦 Vĩ Mô & ETF' : '🏦 Macro & ETF', callback_data: 'an:macro' },
      ],
      [
        { text: isVi ? '⛓️ Phí Mạng Mempool' : '⛓️ Mempool Fees', callback_data: 'an:fees' },
        { text: isVi ? '🏠 Trang chủ' : '🏠 Home', callback_data: 'nav:home' },
      ],
    ],
  };
}

export function getAnalysisDetailKeyboard(lang: Locale, section: string) {
  const isVi = lang === 'vi';
  return {
    inline_keyboard: [
      [
        { text: isVi ? '🔄 Cập nhật' : '🔄 Refresh', callback_data: `an:${section}` },
        { text: isVi ? '🎯 Kế hoạch mua' : '🎯 Buy Plan', callback_data: 'nav:plan' },
      ],
      [
        { text: isVi ? '◀️ Phân tích sâu' : '◀️ All Analysis', callback_data: 'nav:analysis' },
        { text: isVi ? '🏠 Trang chủ' : '🏠 Home', callback_data: 'nav:home' },
      ],
    ],
  };
}

export function getWalletKeyboard(lang: Locale) {
  const isVi = lang === 'vi';
  return {
    inline_keyboard: [
      [
        { text: isVi ? '🧊 Xem Ví Lạnh' : '🧊 Cold Vault', callback_data: 'nav:cold' },
        { text: isVi ? '🎯 Kế hoạch mua' : '🎯 Buy Plan', callback_data: 'nav:plan' },
      ],
      [
        { text: isVi ? '🖼️ Thẻ Proof Card' : '🖼️ Share Card', callback_data: 'nav:share' },
        { text: isVi ? '🏠 Trang chủ' : '🏠 Home', callback_data: 'nav:home' },
      ],
    ],
  };
}

export function getFeesKeyboard(lang: Locale) {
  const isVi = lang === 'vi';
  return {
    inline_keyboard: [
      [
        { text: isVi ? '🔄 Kiểm tra lại phí' : '🔄 Refresh Fees', callback_data: 'an:fees' },
        { text: isVi ? '🧊 Ví Lạnh' : '🧊 Cold Vault', callback_data: 'nav:cold' },
      ],
      [
        { text: isVi ? '⚙️ Bật/Tắt Báo Phí' : '⚙️ Fee Alert Toggle', callback_data: 'nav:settings' },
        { text: isVi ? '🏠 Trang chủ' : '🏠 Home', callback_data: 'nav:home' },
      ],
    ],
  };
}

export function getSettingsKeyboard(
  lang: Locale,
  profile: UserProfileRow,
  sub: NormalizedAlertSubscription
) {
  const isVi = lang === 'vi';
  const mode: ExperienceMode = profile.mode === 'pro' ? 'pro' : 'simple';
  const freq: DcaFrequency = profile.dca_frequency || 'monthly';
  const mark = (on: number | boolean) => (on ? '✅' : '⬜');
  const freqLabel =
    freq === 'daily'
      ? isVi
        ? 'Hàng ngày'
        : 'Daily'
      : freq === 'weekly'
        ? isVi
          ? 'Hàng tuần'
          : 'Weekly'
        : isVi
          ? 'Hàng tháng'
          : 'Monthly';

  return {
    inline_keyboard: [
      [
        {
          text:
            mode === 'simple'
              ? isVi
                ? 'Chế độ: 🌱 Dễ hiểu'
                : 'Mode: 🌱 Simple'
              : isVi
                ? 'Chế độ: 🔬 Chuyên sâu'
                : 'Mode: 🔬 Pro',
          callback_data: 'set:mode',
        },
        {
          text: isVi ? 'Ngôn ngữ: 🇻🇳 VI' : 'Lang: 🇬🇧 EN',
          callback_data: 'set:lang',
        },
      ],
      [
        {
          text: isVi ? `Chu kỳ DCA: ${freqLabel}` : `Cadence: ${freqLabel}`,
          callback_data: 'set:freq',
        },
        {
          text: `${mark(sub.alert_limit_tier)} ${isVi ? 'Chạm Limit T2/T3' : 'Limit T2/T3'}`,
          callback_data: 'tog:limit',
        },
      ],
      [
        {
          text: `${mark(sub.alert_bear_trap)} ${isVi ? 'Bẫy Giảm Bear-Trap' : 'Bear-Trap Flush'}`,
          callback_data: 'tog:bear',
        },
        {
          text: `${mark(sub.alert_daily_briefing)} ${isVi ? 'Bản Tin Sáng' : 'Morning Brief'}`,
          callback_data: 'tog:daily',
        },
      ],
      [
        {
          text: `${mark(sub.alert_fee_sniper)} ${isVi ? 'Canh Phí Rút' : 'Fee Sniper'}`,
          callback_data: 'tog:fee',
        },
        {
          text: `${mark(sub.alert_cycle_exit)} ${isVi ? 'Quá Nhiệt / Exit' : 'Overheat / Exit'}`,
          callback_data: 'tog:exit',
        },
      ],
      [
        { text: isVi ? '🏠 Về Trang Chủ' : '🏠 Back Home', callback_data: 'nav:home' },
        { text: '🌐 Web Terminal', url: WEB_TERMINAL_URL },
      ],
    ],
  };
}

export function getInlineDashboardKeyboard(lang: Locale) {
  return getHomeKeyboard(lang, 'simple');
}

export async function registerTelegramCommands(token: string | undefined): Promise<boolean> {
  const cleanToken = token?.trim();
  if (!cleanToken) return false;
  try {
    const commands = [
      { command: 'start', description: 'Bảng điều khiển nhanh & trạng thái thị trường' },
      { command: 'status', description: 'Trạng thái live, Hard Gate & độ tươi dữ liệu' },
      { command: 'kehoach', description: 'Kế hoạch chia 3 tầng mua Bitcoin (Kernel v3.0)' },
      { command: 'vi', description: 'Sổ cái giá vốn Spot (WAC) & Ví lạnh tổng hợp' },
      { command: 'mua', description: 'Ghi lệnh mua Spot (/mua 200 hoặc /mua 200 58000)' },
      { command: 'ban', description: 'Ghi chốt lời / bán Spot (/ban 200)' },
      { command: 'xoa', description: 'Xóa lệnh mua/bán ghi nhầm gần nhất' },
      { command: 'vilanh', description: 'Theo dõi địa chỉ ví lạnh công khai (Watch-Only)' },
      { command: 'von', description: 'Đặt ngân sách & chu kỳ (/von 500 weekly)' },
      { command: 'caidat', description: 'Chế độ Dễ hiểu/Chuyên sâu & bật/tắt 5 cảnh báo' },
      { command: 'radar', description: 'Radar chu kỳ 6 trụ cột, Phái sinh & Vĩ mô' },
      { command: 'ai', description: 'Hỏi trợ lý định lượng AI bằng tiếng Việt/Anh' },
      { command: 'chatid', description: 'Lấy Chat ID số để đồng bộ cảnh báo lên Web' },
    ];
    const res = await fetch(`${TELEGRAM_API_BASE}${cleanToken}/setMyCommands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error(
        `[Telegram] setMyCommands failed status=${res.status} detail="${extractTelegramErrorSummary(errBody)}"`
      );
    }
    return res.ok;
  } catch (err) {
    console.error('[Telegram] setMyCommands error:', err instanceof Error ? err.message : String(err));
    return false;
  }
}

export async function ensureTelegramCommandsV9Synced(env: Env): Promise<void> {
  const cleanToken = env.TELEGRAM_BOT_TOKEN?.trim();
  if (env.ENVIRONMENT === 'test' || !cleanToken) return;
  try {
    const cached = await readD1EdgeCache<{ version: string }>(env.DB, 'tg_commands_ver_v9').catch(() => null);
    if (cached?.data?.version === 'v9.1') return;
    const ok = await registerTelegramCommands(cleanToken);
    if (ok) {
      await writeD1EdgeCache(env.DB, 'tg_commands_ver_v9', {
        version: 'v9.1',
        syncedAt: Date.now(),
      }).catch(() => {});
    }
  } catch {
    // Non-fatal command menu auto-sync
  }
}

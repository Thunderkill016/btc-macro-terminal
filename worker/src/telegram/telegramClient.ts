import type { Locale } from '../core/types';

export const WEB_TERMINAL_URL = 'https://btc.thunderkill016.workers.dev';
const INVALID_SUBSCRIBER_IDS = new Set(['8479878458', 'demo_admin_chat', 'system_default', '']);
export const lastFeeAlertSentByChatId = new Map<string, number>();
export const FEE_ALERT_COOLDOWN_MS = 6 * 3600 * 1000;

export function isValidTelegramSubscriberChatId(chatId: string | undefined | null): chatId is string {
  if (!chatId) return false;
  const trimmed = String(chatId).trim();
  if (!trimmed || INVALID_SUBSCRIBER_IDS.has(trimmed)) return false;
  return /^-?\d+$/.test(trimmed) || trimmed.startsWith('@');
}

export type TelegramDashboardView =
  | 'menu'
  | 'score'
  | 'plan'
  | 'radar'
  | 'exit'
  | 'stress'
  | 'macro'
  | 'fees'
  | 'coldwallet'
  | 'portfolio'
  | 'share';

export function getInlineDashboardRows(lang: Locale, activeView?: TelegramDashboardView) {
  const isVi = lang === 'vi';
  const mark = (view: TelegramDashboardView, text: string) =>
    activeView === view ? `• ${text}` : text;

  return [
    [
      {
        text: mark('score', isVi ? '📊 Điểm DCA' : '📊 Kelly DCA'),
        callback_data: 'cb:score',
      },
      {
        text: mark('plan', isVi ? '📋 Lệnh 3 Tầng' : '📋 3-Tier Plan'),
        callback_data: 'cb:plan',
      },
      {
        text: mark('radar', isVi ? '🔮 Radar OU' : '🔮 Markov OU'),
        callback_data: 'cb:radar',
      },
    ],
    [
      {
        text: mark('exit', isVi ? '🎯 Chốt Lời' : '🎯 Scale-Out'),
        callback_data: 'cb:exit',
      },
      {
        text: mark('stress', isVi ? '🛡️ Stress' : '🛡️ Stress'),
        callback_data: 'cb:stress',
      },
      {
        text: mark('macro', isVi ? '🌍 Vĩ Mô' : '🌍 Macro'),
        callback_data: 'cb:macro',
      },
    ],
    [
      {
        text: mark('coldwallet', isVi ? '🧊 Ví Lạnh' : '🧊 Cold Vault'),
        callback_data: 'cb:coldwallet',
      },
      {
        text: mark('fees', isVi ? '⛽ Phí & P2P' : '⛽ Fees & FX'),
        callback_data: 'cb:fees',
      },
      {
        text: mark('portfolio', isVi ? '💼 Ví Spot' : '💼 Wallet'),
        callback_data: 'cb:portfolio',
      },
    ],
    [
      {
        text: mark('share', isVi ? '🖼️ Proof Card' : '🖼️ Proof Card'),
        callback_data: 'cb:share',
      },
      {
        text: mark('menu', isVi ? '🔄 Tổng Quan' : '🔄 Overview'),
        callback_data: 'cb:menu',
      },
      {
        text: isVi ? '🌐 Mở Web' : '🌐 Web App',
        url: WEB_TERMINAL_URL,
      },
    ],
  ];
}

export function getInlineDashboardKeyboard(lang: Locale, activeView?: TelegramDashboardView) {
  return { inline_keyboard: getInlineDashboardRows(lang, activeView) };
}

export function getStressTestKeyboard(lang: Locale) {
  return {
    inline_keyboard: [
      [
        { text: '📉 -20%', callback_data: 'cb:stress:-20' },
        { text: '📉 -30%', callback_data: 'cb:stress:-30' },
        { text: '📉 -40%', callback_data: 'cb:stress:-40' },
        { text: '📈 +30%', callback_data: 'cb:stress:30' },
      ],
      ...getInlineDashboardRows(lang, 'stress'),
    ],
  };
}

export function getFeesKeyboard(lang: Locale) {
  const isVi = lang === 'vi';
  return {
    inline_keyboard: [
      [
        {
          text: isVi ? '🎯 Báo ≤ 5 sat' : '🎯 Alert ≤ 5 sat',
          callback_data: 'cb:fee_5',
        },
        {
          text: isVi ? '🎯 Báo ≤ 10 sat' : '🎯 Alert ≤ 10 sat',
          callback_data: 'cb:fee_10',
        },
      ],
      ...getInlineDashboardRows(lang, 'fees'),
    ],
  };
}

export async function sendTelegramMessage(
  token: string | undefined,
  chatId: string,
  htmlText: string,
  replyMarkup?: any
): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: replyMarkup,
      }),
    });
    return res.ok;
  } catch (err) {
    console.error('Telegram dispatch error', err);
    return false;
  }
}

export async function editTelegramMessage(
  token: string | undefined,
  chatId: string,
  messageId: number,
  htmlText: string,
  replyMarkup?: any
): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/editMessageText`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        reply_markup: replyMarkup,
      }),
    });
    return res.ok;
  } catch (err) {
    console.error('Telegram edit error', err);
    return false;
  }
}

export async function deleteTelegramMessage(
  token: string | undefined,
  chatId: string,
  messageId: number | undefined
): Promise<boolean> {
  if (!token || !messageId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/deleteMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        message_id: messageId,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function answerCallbackQuery(
  token: string | undefined,
  callbackQueryId: string,
  text?: string
): Promise<boolean> {
  if (!token) return false;
  try {
    await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        callback_query_id: callbackQueryId,
        text: text || '',
        show_alert: false,
      }),
    });
    return true;
  } catch {
    return false;
  }
}

export async function registerTelegramCommands(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  try {
    const commandsVi = [
      { command: 'start', description: '⚡ Bảng Chỉ Huy Bitcoin Institutional v8.0' },
      { command: 'kehoach', description: '📋 Kế Hoạch 3 Tầng Limit & Canh Khớp T2/T3' },
      { command: 'score', description: '📊 Điểm Hợp Lưu, Kelly Vol & Sàn 3 Lớp' },
      { command: 'vilanh', description: '🧊 Ví Lạnh Watch-Only & Phí Gộp UTXO' },
      { command: 'radar', description: '🔮 Radar Markov 4 Pha & Nón OU 90 Ngày' },
      { command: 'stress', description: '🛡️ Stress-Test Sập Giá (VD: /stress -30)' },
      { command: 'exit', description: '🎯 Thang Chốt Lời Lai & Chặn STH 155D' },
      { command: 'macro', description: '🌍 Vĩ Mô FRED M2, Fed & Deribit Options' },
      { command: 'fees', description: '⛽ Canh Phí Rút Ví Lạnh & Spread P2P' },
      { command: 'share', description: '🖼️ Thẻ Proof-of-Forecast & Block Bitcoin' },
      { command: 'vi', description: '💼 Danh Mục Spot, Sổ Tay & Lãi/Lỗ' },
      { command: 'mua', description: '➕ Ghi Lệnh Mua Spot (/mua <USD> [Giá])' },
      { command: 'von', description: '💰 Cài Ngân Sách DCA Tháng (/von 500)' },
      { command: 'sniper', description: '🎯 Cảnh Báo Phí Rút Ví (/sniper 5)' },
      { command: 'ai', description: '🤖 Hỏi AI Copilot (hoặc nhắn trực tiếp)' },
      { command: 'lang', description: '🌐 Đổi Ngôn Ngữ Tiếng Việt / English' },
    ];

    const [cmdRes] = await Promise.all([
      fetch(`https://api.telegram.org/bot${token}/setMyCommands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ commands: commandsVi }),
      }),
      fetch(`https://api.telegram.org/bot${token}/setMyShortDescription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          short_description:
            'BTC Quant Terminal v8.0 — 3-Tier Limit Alerts, Watch-Only Cold Vault (/vilanh), Bitcoin Block Proof & AI Copilot.',
        }),
      }),
      fetch(`https://api.telegram.org/bot${token}/setMyDescription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description:
            'Trạm định lượng Bitcoin Spot & Vĩ mô v8.0: Kế hoạch 3 tầng Limit & báo chạm T2/T3 tự động, Ví lạnh Watch-Only (/vilanh), Nón OU 90D, Proof-of-Forecast khắc Bitcoin Block và Chat AI trực tiếp.',
        }),
      }),
    ]);
    return cmdRes.ok;
  } catch (err) {
    console.error('Failed to set Telegram commands', err);
    return false;
  }
}

// ==============================================================================
// 5. BOT MESSAGE TEMPLATES (VIETNAMESE & ENGLISH — MOBILE-ALIGNED V7.0)
// ==============================================================================

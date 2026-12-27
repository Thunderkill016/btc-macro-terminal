/**
 * ==============================================================================
 * @AtorynBot Forward-to-Audit & /soi Signal Inspector
 * ==============================================================================
 * Zero-cost, deterministic signal parser + Radar 186->12 reputation lookup +
 * live 12-channel integrity enrichment + 0/0.5/1/2% slippage stress math.
 * Inputs remain transient (never stored in D1).
 */

import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
import { escapeTelegramHtml } from '../core/security';
import type { Env, Locale } from '../core/types';
import { MINI_APP_URL, type TelegramInlineArticle } from './telegramClient';

export const RADAR_INTEGRITY_URL = 'https://atoryn-audit.thunderkill016.workers.dev/api/radar/integrity';
const RADAR_INTEGRITY_CACHE_KEY = 'atoryn_radar_integrity_v1';
const RADAR_INTEGRITY_TTL_MS = 300_000;

export interface ForwardMeta {
  isForwarded: boolean;
  handle: string | null;
  chatId: number | null;
  title: string | null;
  postId: number | null;
  dateSec: number | null;
  originType: 'channel' | 'chat' | 'user' | 'hidden_user' | 'link' | 'paste';
}

export interface ParsedSignal {
  postType: 'SIGNAL' | 'HINDSIGHT_CLAIM' | 'UPDATE' | 'NON_SIGNAL';
  coin: string | null;
  pair: string | null;
  side: 'long' | 'short' | null;
  entry: number | null;
  entryLow: number | null;
  entryHigh: number | null;
  sl: number | null;
  tps: number[];
  leverage: number | null;
  flags: string[];
  levelValid: boolean;
}

export interface SlippageRow {
  slipPct: number;
  exitPrice: number;
  lossUsd: number;
  lossPctOfCapital: number;
  exceedsBudget: boolean;
}

export interface SignalRiskMath {
  capitalUsd: number;
  riskPct: number;
  riskBudgetUsd: number;
  feePct: number;
  positionUnits: number;
  notionalUsd: number;
  riskDistancePct: number;
  rrTp1: number | null;
  rrFinal: number | null;
  breakevenWrPct: number | null;
  approxLiqMovePct: number | null;
  exceedsCapital: boolean;
  slippage: SlippageRow[];
}

export interface LiveChannelIntegrity {
  handle: string;
  telegramId: number;
  ok: boolean;
  checked: number | null;
  error: string | null;
  edits: number;
  missing: number;
  wider: number;
  review: number;
  pending: number;
  closedPairs: number;
  pnl: number[];
  delta: number;
}

export interface RadarEntry {
  handle: string;
  telegramId: number;
  title: string;
  rank: number;
  profitUsd: number;
  trades: number;
  pf: number;
  maxDdPct: number;
  winRatePct: number;
  reviewUrl: string;
}

export interface ChannelReputation {
  status: 'RADAR_VERIFIED' | 'LOOKALIKE_ALERT' | 'DIVERGENT_CROSS_SOURCE' | 'UNLISTED';
  radar: RadarEntry | null;
  live: LiveChannelIntegrity | null;
  warningVi: string | null;
  warningEn: string | null;
}

// Verified Radar 186 -> 12 snapshot (2026-12-26) for instant zero-latency reputation lookups
export const RADAR_12_SNAPSHOT: RadarEntry[] = [
  { handle: 'signalyp', telegramId: 1184729372, title: 'CryptoX | ProTrading', rank: 1, profitUsd: 148, trades: 181, pf: 1.44, maxDdPct: -2.8, winRatePct: 52.5, reviewUrl: 'https://pnlmama.com/review/cryptox-protrading/' },
  { handle: 'SepantaSignals', telegramId: 2172370135, title: 'Sepanta Signals', rank: 2, profitUsd: 123, trades: 74, pf: 1.59, maxDdPct: -8.3, winRatePct: 47.3, reviewUrl: 'https://pnlmama.com/review/sepanta-signals/' },
  { handle: 'CRYPTOPRIME70', telegramId: 4322424895, title: 'CRYPTO PRIME™', rank: 3, profitUsd: 75, trades: 131, pf: 1.51, maxDdPct: -3.7, winRatePct: 30.5, reviewUrl: 'https://pnlmama.com/review/crypto_prime/' },
  { handle: 'mudrexinsights', telegramId: 2163454656, title: 'Mudrex Crypto Insights', rank: 4, profitUsd: 70, trades: 222, pf: 1.24, maxDdPct: -5.3, winRatePct: 47.8, reviewUrl: 'https://pnlmama.com/review/mudrex-crypto-insights/' },
  { handle: 'WhalesStorm', telegramId: 4442942430, title: 'WHALES STORM 🌊', rank: 5, profitUsd: 60, trades: 64, pf: 1.35, maxDdPct: -3.2, winRatePct: 39.1, reviewUrl: 'https://pnlmama.com/review/whales-storm/' },
  { handle: 'lmbloodi', telegramId: 2069076377, title: 'WIZARD CRYPTO', rank: 6, profitUsd: 59, trades: 50, pf: 1.94, maxDdPct: -2.8, winRatePct: 70.0, reviewUrl: 'https://pnlmama.com/review/lmbloodi/' },
  { handle: 'gorilla_crypto', telegramId: 1297561296, title: 'Gorilla Crypto', rank: 7, profitUsd: 47, trades: 80, pf: 1.52, maxDdPct: -6.9, winRatePct: 57.5, reviewUrl: 'https://pnlmama.com/review/gorilla-crypto/' },
  { handle: 'lordcryptovipbot', telegramId: 2173076890, title: 'Lord Auto trade bot', rank: 8, profitUsd: 46, trades: 55, pf: 1.48, maxDdPct: -2.7, winRatePct: 61.8, reviewUrl: 'https://pnlmama.com/review/lordcryptovipbot/' },
  { handle: 'lordxau', telegramId: 2330760188, title: 'LORD CLUB WAR ROOM', rank: 9, profitUsd: 27, trades: 128, pf: 1.2, maxDdPct: -4.4, winRatePct: 48.4, reviewUrl: 'https://pnlmama.com/review/lordxau/' },
  { handle: 'Cornix_Scalping_Signala', telegramId: 3933773665, title: 'Cornix Scalping Signals (free)', rank: 10, profitUsd: 25, trades: 154, pf: 1.33, maxDdPct: -3.6, winRatePct: 44.8, reviewUrl: 'https://pnlmama.com/review/cornix-scalping-signals-free/' },
  { handle: 'goldprincess', telegramId: 2045626433, title: 'GoldPrincess', rank: 11, profitUsd: 17, trades: 115, pf: 1.74, maxDdPct: -0.8, winRatePct: 66.1, reviewUrl: 'https://pnlmama.com/review/goldprincess/' },
  { handle: 'Trade_Jew', telegramId: 1993670780, title: 'JewTrade', rank: 12, profitUsd: 14, trades: 64, pf: 1.23, maxDdPct: -1.6, winRatePct: 35.9, reviewUrl: 'https://pnlmama.com/review/trade-jew/' },
];

const LOOKALIKE_CHANNELS: Record<string, { id: number; primaryHandle: string; primaryId: number }> = {
  whalesstrom: { id: 2018184696, primaryHandle: 'WhalesStorm', primaryId: 4442942430 },
};

const DIVERGENT_CROSS_SOURCE: Record<string, { mamaPct: number; scannerPct: number }> = {
  eveningtrader: { mamaPct: -5.4, scannerPct: 47.6 },
};

export function isForwardedTelegramMessage(msg: any): boolean {
  return Boolean(
    msg && (msg.forward_origin || msg.forward_from_chat || msg.forward_from || msg.forward_sender_name)
  );
}

export function extractForwardMeta(msg: any): ForwardMeta {
  if (!msg) {
    return { isForwarded: false, handle: null, chatId: null, title: null, postId: null, dateSec: null, originType: 'paste' };
  }
  const fo = msg.forward_origin;
  if (fo && typeof fo === 'object') {
    if (fo.type === 'channel' && fo.chat) {
      return {
        isForwarded: true,
        handle: fo.chat.username || null,
        chatId: typeof fo.chat.id === 'number' ? Math.abs(fo.chat.id) : null,
        title: fo.chat.title || null,
        postId: typeof fo.message_id === 'number' ? fo.message_id : null,
        dateSec: typeof fo.date === 'number' ? fo.date : null,
        originType: 'channel',
      };
    }
    if (fo.type === 'chat' && fo.sender_chat) {
      return {
        isForwarded: true,
        handle: fo.sender_chat.username || null,
        chatId: typeof fo.sender_chat.id === 'number' ? Math.abs(fo.sender_chat.id) : null,
        title: fo.sender_chat.title || null,
        postId: null,
        dateSec: typeof fo.date === 'number' ? fo.date : null,
        originType: 'chat',
      };
    }
    if (fo.type === 'user' && fo.sender_user) {
      return {
        isForwarded: true,
        handle: fo.sender_user.username || null,
        chatId: typeof fo.sender_user.id === 'number' ? fo.sender_user.id : null,
        title: [fo.sender_user.first_name, fo.sender_user.last_name].filter(Boolean).join(' ') || null,
        postId: null,
        dateSec: typeof fo.date === 'number' ? fo.date : null,
        originType: 'user',
      };
    }
    if (fo.type === 'hidden_user') {
      return {
        isForwarded: true,
        handle: null,
        chatId: null,
        title: fo.sender_user_name || null,
        postId: null,
        dateSec: typeof fo.date === 'number' ? fo.date : null,
        originType: 'hidden_user',
      };
    }
  }
  if (msg.forward_from_chat) {
    return {
      isForwarded: true,
      handle: msg.forward_from_chat.username || null,
      chatId: typeof msg.forward_from_chat.id === 'number' ? Math.abs(msg.forward_from_chat.id) : null,
      title: msg.forward_from_chat.title || null,
      postId: typeof msg.forward_from_message_id === 'number' ? msg.forward_from_message_id : null,
      dateSec: typeof msg.forward_date === 'number' ? msg.forward_date : null,
      originType: 'channel',
    };
  }
  if (msg.forward_from) {
    return {
      isForwarded: true,
      handle: msg.forward_from.username || null,
      chatId: typeof msg.forward_from.id === 'number' ? msg.forward_from.id : null,
      title: [msg.forward_from.first_name, msg.forward_from.last_name].filter(Boolean).join(' ') || null,
      postId: null,
      dateSec: typeof msg.forward_date === 'number' ? msg.forward_date : null,
      originType: 'user',
    };
  }
  if (msg.forward_sender_name) {
    return {
      isForwarded: true,
      handle: null,
      chatId: null,
      title: String(msg.forward_sender_name),
      postId: null,
      dateSec: typeof msg.forward_date === 'number' ? msg.forward_date : null,
      originType: 'hidden_user',
    };
  }
  return { isForwarded: false, handle: null, chatId: null, title: null, postId: null, dateSec: null, originType: 'paste' };
}

function normalizeTextForParse(input: string): string {
  return String(input || '')
    .slice(0, 4000)
    .normalize('NFKC')
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/&#0*36;/g, '$')
    .replace(/&#0*33;/g, '!')
    .replace(/&#0*39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/[\u200d\u200c\u200e\u200f\ufeff]/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\r/g, '')
    .trim();
}

function parsePriceToken(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = String(raw).trim().match(/^\$?([\d.,]+)\s*(k)?$/i);
  if (!m) return null;
  let numStr = m[1].replace(/[.,]+$/, '');
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(numStr)) numStr = numStr.replaceAll(',', '');
  else if (/^[1-9]\d{0,2}\.\d{3}$/.test(numStr)) numStr = numStr.replace('.', '');
  else numStr = numStr.replace(',', '.');
  const val = Number(numStr) * (m[2] ? 1000 : 1);
  return Number.isFinite(val) && val > 0 && val < 1e8 ? val : null;
}

export function parseForwardedSignal(rawText: string, liveBtcSpotUsd?: number | null): ParsedSignal {
  const text = normalizeTextForParse(rawText);
  const flags: string[] = [];

  if (!text) {
    return { postType: 'NON_SIGNAL', coin: null, pair: null, side: null, entry: null, entryLow: null, entryHigh: null, sl: null, tps: [], leverage: null, flags: ['Bài trống hoặc chỉ có ảnh (chưa hỗ trợ OCR).'], levelValid: false };
  }

  const isHindsightClaim = /(?:target\s*\d*\s*hit|take[- ]?profit\s*target\s*\d*|all\s+(?:take[- ]?profit|entries)\s+(?:targets?\s+)?achieved|closed\s+at\s+stoploss\s+after\s+reaching|profit:\s*\+?\d|roi\s*[:=]?\s*\+?\d|chốt\s+lời\s*\d+%|đạt\s+tp\s*\d|tp\s*\d+\s*(?:hit|✅)|stopped\s+out)/i.test(text);

  // Pair / Coin
  let coin: string | null = null;
  let pair: string | null = null;
  const pairM = text.match(/[#$\s]([A-Z0-9]{2,12})\s*[/_\-]\s*(USDT|USDC|USD|BUSD)\b/i)
    || text.match(/(?:^|[\s#$])([A-Z]{2,10})(USDT)\b/i);
  if (pairM) {
    coin = pairM[1].toUpperCase();
    pair = `${coin}/${pairM[2].toUpperCase()}`;
  } else {
    const tagM = text.match(/(?:#|\$)([A-Z]{2,10})\b/);
    if (tagM && !/^(VIP|VIPSIGNALS|CRYPTO|SIGNAL|SIGNALS|LONG|SHORT|ENTRY|TARGET|TARGETS|STOP|BITCOIN|SPOT)$/i.test(tagM[1])) {
      coin = tagM[1].toUpperCase();
      pair = `${coin}/USDT`;
    } else if (/\b(btc|bitcoin)\b/i.test(text)) {
      coin = 'BTC'; pair = 'BTC/USDT';
    } else if (/\b(eth|ethereum)\b/i.test(text)) {
      coin = 'ETH'; pair = 'ETH/USDT';
    }
  }

  // Direction (EN / VI / FA / RU)
  const hasLong = /\b(long|buy|mua|лонг|لانگ)\b/i.test(text);
  const hasShort = /\b(short|sell|sọc|bán|шорт|شورت)\b/i.test(text);
  const side: 'long' | 'short' | null = hasLong && !hasShort ? 'long' : hasShort && !hasLong ? 'short' : null;
  if (hasLong && hasShort) flags.push('⚠️ Bài nhắc cả hai chiều LONG & SHORT.');

  // Leverage
  const levM = text.match(/(?:leverage|đòn\s*bẩy)\s*[:=\-]?\s*(?:cross|isolated)?\s*(\d{1,3})\s*x\b/i)
    || text.match(/\b(?:cross|isolated)\s+(\d{1,3})\s*x\b/i)
    || text.match(/\b(\d{1,3})\s*x\b/i);
  const leverage = levM && Number(levM[1]) >= 1 && Number(levM[1]) <= 150 ? Number(levM[1]) : null;
  if (leverage && leverage >= 20) flags.push(`🚨 Đòn bẩy rất cao (${leverage}x) — biên thanh lý lý thuyết chỉ ~${(90 / leverage).toFixed(1)}%.`);

  // Entry (supports single or range)
  let entry: number | null = null;
  let entryLow: number | null = null;
  let entryHigh: number | null = null;
  const entryRe = /(?:entry(?:\s*price|\s*zone|\s*range)?|buy\s*zone|نقطه\s*ورود|ورود|вход|vào\s*lệnh|giá\s*vào)\s*[:|\-=🚩✅➥👉•→@\s]{0,14}\$?([\d.,]+k?)(?:\s*(?:[-–—~\/]|to\b|تا)\s*\$?([\d.,]+k?))?/i;
  const eM = text.match(entryRe);
  if (eM) {
    const a = parsePriceToken(eM[1]);
    const b = eM[2] ? parsePriceToken(eM[2]) : null;
    if (a && b) {
      entryLow = Math.min(a, b);
      entryHigh = Math.max(a, b);
      entry = (entryLow + entryHigh) / 2;
      flags.push(`ℹ️ Vùng vào ${entryLow} – ${entryHigh} (tính toán theo trung điểm ${entry}).`);
    } else if (a) {
      entry = a; entryLow = a; entryHigh = a;
    }
  } else if (side) {
    const inlineM = text.match(/\b(?:long|short|buy|sell|sọc)\s+(?:now\s+)?[:=@$]?\s*([\d.,]+k?)\b/i);
    if (inlineM) {
      const a = parsePriceToken(inlineM[1]);
      if (a) { entry = a; entryLow = a; entryHigh = a; }
    }
  }

  // Stop Loss (EN / VI / FA / RU)
  const slRe = /(?:stop\s*loss|stoploss|\bs\/l\b|\bstl\b|\bsl\b(?:\s*\/\s*invalidation)?|invalidation|cắt\s*lỗ|حد\s*ضرر|стоп)\s*[:|\-=❌🚩\s]{0,14}\$?([\d.,]+k?)/i;
  const slM = text.match(slRe);
  const sl = slM ? parsePriceToken(slM[1]) : null;

  // Take Profits (limit index strictly to 1..9 so "TP 53000" is never read as TP#53000)
  const tps: number[] = [];
  for (const m of text.matchAll(/(?:\btp\s*[1-9](?!\d)|\btarget\s*[1-9](?!\d)|هدف\s*[1-9]?)\s*[:|\-=💰✅➥•→\s]{0,10}\$?([\d.,]+k?)/gi)) {
    const p = parsePriceToken(m[1]);
    if (p && !tps.includes(p) && p !== entry && p !== sl) tps.push(p);
    if (tps.length >= 8) break;
  }
  if (!tps.length) {
    const tLine = text.match(/(?:\btps?\b|\btargets?\b|take\s*profit|тейк|حد\s*سود)\s*[:|\-=🚀💰🔖\s]{0,12}([^\n]{3,140})/i);
    if (tLine) {
      // Strip leverage tokens like "10x" / "Cross 25x" before extracting TP prices
      const cleanLine = tLine[1].replace(/\b(?:cross|isolated)?\s*\d{1,3}\s*x\b/gi, ' ');
      for (const tok of cleanLine.matchAll(/\$?(\d[\d.,]*k?)/gi)) {
        const p = parsePriceToken(tok[1]);
        if (p && !tps.includes(p) && p !== entry && p !== sl) tps.push(p);
        if (tps.length >= 8) break;
      }
    }
  }

  const isUpdate = !entry && /\b(dca|move\s+sl|break\s*even|dời\s*sl|kéo\s*sl|close\s+all|hủy\s*lệnh)\b/i.test(text);
  const postType: ParsedSignal['postType'] = isHindsightClaim
    ? 'HINDSIGHT_CLAIM'
    : entry && (side || coin)
      ? 'SIGNAL'
      : isUpdate
        ? 'UPDATE'
        : 'NON_SIGNAL';

  let levelValid = false;
  if (postType === 'HINDSIGHT_CLAIM') {
    flags.push('⚠️ Bài báo kết quả/ROI sau khi giá đã chạy — không dùng làm bằng chứng hiệu suất.');
  } else if (postType === 'SIGNAL') {
    if (!sl) flags.push('🚨 THIẾU STOP LOSS (SL) — rủi ro cháy tài khoản hoặc kẹt vốn vô hạn.');
    if (!tps.length) flags.push('⚠️ Chưa ghi rõ mục tiêu chốt lời (TP).');
    if (entry && sl && side) {
      const okSide = side === 'long' ? sl < entry : sl > entry;
      const okTp = !tps.length || (side === 'long' ? tps[0] > entry : tps[0] < entry);
      if (!okSide) flags.push('🚨 Mức SL đặt ngược phía so với chiều lệnh.');
      else if (!okTp) flags.push('⚠️ Mức TP1 đặt ngược phía so với chiều lệnh.');
      else levelValid = true;
    }
    if (coin === 'BTC' && entry && liveBtcSpotUsd && liveBtcSpotUsd > 1000) {
      const devPct = Math.abs(entry - liveBtcSpotUsd) / liveBtcSpotUsd * 100;
      if (devPct > 35) {
        flags.push(`⚠️ Giá vào BTC ($${Math.round(entry).toLocaleString()}) lệch ${devPct.toFixed(0)}% so với Spot hiện tại ($${Math.round(liveBtcSpotUsd).toLocaleString()}) — kiểm tra xem có phải bài cũ hoặc sai chữ số.`);
      }
    }
  }

  return { postType, coin, pair, side, entry, entryLow, entryHigh, sl, tps, leverage, flags, levelValid };
}

export function computeSignalRiskMath(
  parsed: ParsedSignal,
  capitalUsd = 10000,
  riskPct = 1,
  feePct = 0.05
): SignalRiskMath | null {
  if (!parsed.levelValid || !parsed.entry || !parsed.sl || !parsed.side) return null;
  const dir = parsed.side === 'long' ? 1 : -1;
  const entry = parsed.entry;
  const sl = parsed.sl;
  const fee = feePct / 100;
  const riskBudgetUsd = (capitalUsd * riskPct) / 100;
  const unitLossAtSl = Math.abs(entry - sl) + (entry + sl) * fee;
  if (!(unitLossAtSl > 0 && riskBudgetUsd > 0)) return null;

  const positionUnits = riskBudgetUsd / unitLossAtSl;
  const notionalUsd = positionUnits * entry;
  const riskDistancePct = (Math.abs(entry - sl) / entry) * 100;
  const tp1 = parsed.tps[0] ?? null;
  const tpLast = parsed.tps.length > 0 ? parsed.tps[parsed.tps.length - 1] : null;
  const rrTp1 = tp1 && dir * (tp1 - entry) > 0 ? (Math.abs(tp1 - entry) - (entry + tp1) * fee) / unitLossAtSl : null;
  const rrFinal = tpLast && dir * (tpLast - entry) > 0 ? (Math.abs(tpLast - entry) - (entry + tpLast) * fee) / unitLossAtSl : null;
  const breakevenWrPct = rrTp1 && rrTp1 > 0 ? 100 / (1 + rrTp1) : null;
  const approxLiqMovePct = parsed.leverage ? 90 / parsed.leverage : null;

  const slippage: SlippageRow[] = [0, 0.5, 1, 2].map((slipPct) => {
    const exitPrice = sl * (1 - (dir * slipPct) / 100);
    const lossUsd = dir * (notionalUsd - positionUnits * exitPrice) + fee * (notionalUsd + positionUnits * exitPrice);
    const lossPctOfCapital = (lossUsd / capitalUsd) * 100;
    return { slipPct, exitPrice, lossUsd, lossPctOfCapital, exceedsBudget: lossUsd > riskBudgetUsd + 0.01 };
  });

  return {
    capitalUsd,
    riskPct,
    riskBudgetUsd,
    feePct,
    positionUnits,
    notionalUsd,
    riskDistancePct,
    rrTp1,
    rrFinal,
    breakevenWrPct,
    approxLiqMovePct,
    exceedsCapital: notionalUsd > capitalUsd,
    slippage,
  };
}

export function lookupChannelReputation(
  meta: ForwardMeta,
  liveChannels: LiveChannelIntegrity[] = []
): ChannelReputation {
  const hLow = (meta.handle || '').replace(/^@/, '').toLowerCase();
  const idNum = meta.chatId ? Math.abs(meta.chatId) : null;
  // Normalize Telegram supergroup/channel -100 prefix if present
  const idStripped = idNum && String(idNum).startsWith('100') && String(idNum).length >= 12
    ? Number(String(idNum).slice(3))
    : idNum;

  const matchLive = (handle: string | null, tid: number | null) =>
    liveChannels.find(
      (c) => (handle && c.handle.toLowerCase() === handle.toLowerCase()) || (tid && c.telegramId === tid)
    ) || null;

  // Check lookalike trap first (e.g., @WhalesStrom vs @WhalesStorm)
  if ((hLow && LOOKALIKE_CHANNELS[hLow]) || idStripped === 2018184696) {
    const lk = LOOKALIKE_CHANNELS[hLow] || LOOKALIKE_CHANNELS.whalesstrom;
    return {
      status: 'LOOKALIKE_ALERT',
      radar: null,
      live: null,
      warningVi: `🚨 CẢNH BÁO TRÙNG TÊN: Kênh này có ID khác với @${lk.primaryHandle} (ID ${lk.primaryId}) trong bảng 12 hồ sơ qua bộ lọc.`,
      warningEn: `🚨 LOOKALIKE ALERT: This channel ID differs from @${lk.primaryHandle} (ID ${lk.primaryId}) in the screened 12-channel Radar list.`,
    };
  }

  // Check cross-source divergence warning
  if (hLow && DIVERGENT_CROSS_SOURCE[hLow]) {
    const dv = DIVERGENT_CROSS_SOURCE[hLow];
    return {
      status: 'DIVERGENT_CROSS_SOURCE',
      radar: null,
      live: matchLive(meta.handle, idStripped),
      warningVi: `⚠️ TRÁI DẤU GIỮA HAI NGUỒN: PNL Mama báo ${dv.mamaPct}% trong khi PNLScanner báo +${dv.scannerPct}% (mẫu & cách tính khác nhau).`,
      warningEn: `⚠️ CROSS-SOURCE DIVERGENCE: PNL Mama reports ${dv.mamaPct}% vs PNLScanner +${dv.scannerPct}%.`,
    };
  }

  const entry = RADAR_12_SNAPSHOT.find(
    (r) => (hLow && r.handle.toLowerCase() === hLow) || (idStripped && r.telegramId === idStripped)
  ) || null;

  if (entry) {
    return {
      status: 'RADAR_VERIFIED',
      radar: entry,
      live: matchLive(entry.handle, entry.telegramId),
      warningVi: null,
      warningEn: null,
    };
  }

  return {
    status: 'UNLISTED',
    radar: null,
    live: matchLive(meta.handle, idStripped),
    warningVi: null,
    warningEn: null,
  };
}

export async function loadLiveRadarIntegrity(env: Env): Promise<LiveChannelIntegrity[]> {
  try {
    const cached = await readD1EdgeCache<{ channels: LiveChannelIntegrity[] }>(env.DB, RADAR_INTEGRITY_CACHE_KEY);
    if (cached && Date.now() - cached.updatedAt < RADAR_INTEGRITY_TTL_MS && Array.isArray(cached.data?.channels)) {
      return cached.data.channels;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3200);
    const res = env.ATORYN
      ? await env.ATORYN.fetch('https://atoryn-audit.internal/api/radar/integrity', { signal: ctrl.signal })
      : await fetch(RADAR_INTEGRITY_URL, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return cached?.data?.channels || [];
    const json = (await res.json()) as { channels?: LiveChannelIntegrity[] };
    const channels = Array.isArray(json.channels) ? json.channels : [];
    if (channels.length) {
      await writeD1EdgeCache(env.DB, RADAR_INTEGRITY_CACHE_KEY, { channels }).catch(() => {});
    }
    return channels;
  } catch {
    return [];
  }
}

export function parseTelegramPostLink(input: string): { handle: string; postId: number } | null {
  const m = String(input || '').trim().match(/^https?:\/\/t\.me\/(?:s\/)?([a-zA-Z0-9_]{4,32})\/(\d{1,12})(?:\?.*)?$/i);
  if (!m) return null;
  const postId = Number(m[2]);
  if (!Number.isSafeInteger(postId) || postId < 1) return null;
  return { handle: m[1], postId };
}

export async function fetchTelegramEmbedPost(handle: string, postId: number): Promise<string | null> {
  if (!/^[a-zA-Z0-9_]{4,32}$/.test(handle) || !Number.isSafeInteger(postId) || postId < 1) return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(`https://t.me/${handle}/${postId}?embed=1`, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    const html = await res.text();
    const m = html.match(/class="tgme_widget_message_text js-message_text"[^>]*>([\s\S]*?)<\/div>/i);
    if (!m) return null;
    return m[1]
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&#0*36;/g, '$')
      .replace(/&#0*33;/g, '!')
      .replace(/&#0*39;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .trim();
  } catch {
    return null;
  }
}

const fmtPx = (v: number | null): string => {
  if (v == null || !Number.isFinite(v)) return '—';
  return v >= 100 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : v.toLocaleString('en-US', { maximumFractionDigits: 6 });
};

export function buildRiskManagerDeepLink(
  parsed?: ParsedSignal | null,
  meta?: ForwardMeta | null
): string {
  const base = `${MINI_APP_URL}?view=risk`;
  if (!parsed) return base;
  const qp = new URLSearchParams();
  qp.set('view', 'risk');
  const rawSym = parsed.pair
    ? parsed.pair.replace(/[^A-Z0-9]/gi, '').toUpperCase()
    : parsed.coin
      ? `${parsed.coin.replace(/[^A-Z0-9]/gi, '').toUpperCase()}USDT`
      : '';
  if (/^[A-Z0-9]{2,20}$/.test(rawSym)) qp.set('sym', rawSym);
  if (parsed.side === 'long' || parsed.side === 'short') {
    qp.set('side', parsed.side === 'long' ? 'Long' : 'Short');
  }
  if (parsed.entry != null && Number.isFinite(parsed.entry) && parsed.entry > 0) {
    qp.set('entry', String(parsed.entry));
  }
  if (parsed.sl != null && Number.isFinite(parsed.sl) && parsed.sl > 0) {
    qp.set('sl', String(parsed.sl));
  }
  if (parsed.tps.length > 0 && Number.isFinite(parsed.tps[0]) && parsed.tps[0] > 0) {
    qp.set('tp', String(parsed.tps[0]));
  }
  if (meta?.handle && /^[a-zA-Z0-9_]{3,32}$/.test(meta.handle)) {
    qp.set('src', `@${meta.handle}`.slice(0, 32));
  }
  return `${MINI_APP_URL}?${qp.toString()}`;
}

export function looksLikeSignalQuery(rawQuery: string): boolean {
  const q = String(rawQuery || '').trim();
  if (!q) return false;
  if (parseTelegramPostLink(q)) return true;
  if (q.length < 8) return false;
  const parsed = parseForwardedSignal(q);
  if (parsed.postType === 'NON_SIGNAL') return false;
  const hasEntryCombo = parsed.entry != null && (parsed.side != null || parsed.sl != null || parsed.pair != null);
  const hasPairCombo =
    parsed.pair != null &&
    parsed.side != null &&
    (parsed.entry != null || parsed.sl != null || parsed.tps.length > 0);
  return hasEntryCombo || hasPairCombo;
}

export function formatSignalAuditMessage(
  meta: ForwardMeta,
  parsed: ParsedSignal,
  risk: SignalRiskMath | null,
  rep: ChannelReputation,
  lang: Locale,
  options?: { isGroupOrInline?: boolean }
): string {
  const isVi = lang === 'vi';
  const lines: string[] = [];

  lines.push(isVi ? `🔎 <b>ATORYN · SOI KÈO TỰ ĐỘNG</b>` : `🔎 <b>ATORYN · SIGNAL AUDITOR</b>`);
  lines.push(`━━━━━━━━━━━━━━━━━━`);

  // Source / Reputation
  const srcLabel = meta.handle ? `@${escapeTelegramHtml(meta.handle)}` : meta.title ? escapeTelegramHtml(meta.title) : (isVi ? 'Không rõ nguồn' : 'Unknown source');
  lines.push(`📡 <b>${isVi ? 'Nguồn' : 'Source'}:</b> ${srcLabel}${meta.postId ? ` · #${meta.postId}` : ''}`);

  if (rep.status === 'LOOKALIKE_ALERT') {
    lines.push(isVi ? rep.warningVi! : rep.warningEn!);
  } else if (rep.status === 'DIVERGENT_CROSS_SOURCE') {
    lines.push(isVi ? rep.warningVi! : rep.warningEn!);
  } else if (rep.radar) {
    const r = rep.radar;
    lines.push(
      isVi
        ? `✅ <b>Radar #${r.rank}/12</b> · PNL Mama <b>+$${r.profitUsd}</b> / ${r.trades} lệnh · PF <b>${r.pf}</b> · DD <b>${r.maxDdPct}%</b> · WR ${r.winRatePct}%`
        : `✅ <b>Radar #${r.rank}/12</b> · PNL Mama <b>+$${r.profitUsd}</b> / ${r.trades} trades · PF <b>${r.pf}</b> · DD <b>${r.maxDdPct}%</b>`
    );
  } else if (meta.isForwarded) {
    lines.push(
      isVi
        ? `ℹ️ Kênh này <b>chưa nằm trong Top 12 Radar</b> (186 → 12 sau bộ lọc). Tự kiểm chứng kỹ trước khi vào.`
        : `ℹ️ Channel is <b>not in the screened Top 12 Radar</b> list.`
    );
  }

  if (rep.live) {
    const l = rep.live;
    const statusTxt = l.ok ? 'LIVE' : (l.error === 'restricted' ? 'restricted' : 'delay');
    lines.push(
      isVi
        ? `🛡️ <b>Giám sát ${statusTxt}:</b> Sửa chữ <b>${l.edits}</b> · Nghi thiếu bài <b>${l.missing}</b> · Nới SL <b>${l.wider}</b> · Đóng đủ 4 nhánh <b>${l.closedPairs}</b>`
        : `🛡️ <b>Live Monitor (${statusTxt}):</b> Edits <b>${l.edits}</b> · Missing <b>${l.missing}</b> · SL widened <b>${l.wider}</b> · 4-leg pairs <b>${l.closedPairs}</b>`
    );
  }

  lines.push('');

  // Parsed Signal Card
  const typeLabel = {
    SIGNAL: isVi ? 'TÍN HIỆU VÀO LỆNH' : 'ENTRY SIGNAL',
    HINDSIGHT_CLAIM: isVi ? 'BÀI KHOE KẾT QUẢ / HẬU KIỂM' : 'HINDSIGHT RESULT CLAIM',
    UPDATE: isVi ? 'CẬP NHẬT LỆNH / DCA' : 'TRADE UPDATE / DCA',
    NON_SIGNAL: isVi ? 'KHÔNG PHẢI KÈO CỤ THỂ' : 'NO STRUCTURED SIGNAL',
  }[parsed.postType];
  lines.push(`🧾 <b>${typeLabel}</b>`);

  if (parsed.pair || parsed.side || parsed.entry) {
    const sideBadge = parsed.side === 'long' ? '🟢 LONG' : parsed.side === 'short' ? '🔴 SHORT' : '⚪ ?';
    lines.push(`${sideBadge} <b>${escapeTelegramHtml(parsed.pair || parsed.coin || '—')}</b>${parsed.leverage ? ` · <code>${parsed.leverage}x</code>` : ''}`);
    lines.push(
      `• Entry: <code>${fmtPx(parsed.entry)}</code> · SL: <code>${fmtPx(parsed.sl)}</code> · TP: <code>${parsed.tps.length ? parsed.tps.slice(0, 4).map(fmtPx).join(' / ') : '—'}</code>`
    );
  }

  // Risk & Slippage Stress Table
  if (risk) {
    lines.push('');
    lines.push(
      isVi
        ? `⚖️ <b>ĐỊNH CỠ RỦI RO (${risk.riskPct}% vốn $${risk.capitalUsd.toLocaleString()} = $${risk.riskBudgetUsd.toFixed(0)})</b>`
        : `⚖️ <b>RISK SIZING (${risk.riskPct}% of $${risk.capitalUsd.toLocaleString()} = $${risk.riskBudgetUsd.toFixed(0)})</b>`
    );
    lines.push(
      `• Size: <code>${risk.positionUnits.toFixed(risk.positionUnits >= 10 ? 2 : 5)}</code> (≈ <b>$${Math.round(risk.notionalUsd).toLocaleString()}</b>${risk.exceedsCapital ? ' ⚠️ &gt; vốn' : ''}) · Biên SL: <code>${risk.riskDistancePct.toFixed(2)}%</code>`
    );
    if (risk.rrTp1 != null) {
      lines.push(
        `• R:R TP1: <b>1 : ${risk.rrTp1.toFixed(2)}R</b>${risk.rrFinal != null && risk.rrFinal !== risk.rrTp1 ? ` (cuối: ${risk.rrFinal.toFixed(2)}R)` : ''} · WR hòa vốn: <b>${risk.breakevenWrPct?.toFixed(1)}%</b>`
      );
    }
    if (risk.approxLiqMovePct != null && risk.riskDistancePct >= risk.approxLiqMovePct * 0.85) {
      lines.push(
        isVi
          ? `🚨 <b>Nguy cơ thanh lý trước SL!</b> Đòn bẩy ${parsed.leverage}x (~${risk.approxLiqMovePct.toFixed(1)}%) sát biên SL (${risk.riskDistancePct.toFixed(2)}%).`
          : `🚨 <b>Liquidation before SL risk!</b> ${parsed.leverage}x (~${risk.approxLiqMovePct.toFixed(1)}%) vs SL (${risk.riskDistancePct.toFixed(2)}%).`
      );
    }
    lines.push(isVi ? `📉 <b>Nếu trượt giá khi cắt lỗ (phí 0.05%/chiều):</b>` : `📉 <b>SL Slippage Stress (0.05%/side fee):</b>`);
    for (const row of risk.slippage) {
      const icon = row.exceedsBudget ? '🔴' : '🟢';
      lines.push(`${icon} ${row.slipPct}% → <code>${fmtPx(row.exitPrice)}</code> : <b>−$${row.lossUsd.toFixed(2)}</b> (${row.lossPctOfCapital.toFixed(2)}%)`);
    }
  }

  // Risk flags
  if (parsed.flags.length) {
    lines.push('');
    for (const f of parsed.flags.slice(0, 5)) lines.push(escapeTelegramHtml(f));
  }

  lines.push('');
  lines.push(
    isVi
      ? `<i>Chỉ để kiểm toán rủi ro, không phải khuyến nghị vào lệnh.</i>`
      : `<i>Risk audit only, not financial advice.</i>`
  );
  if (options?.isGroupOrInline) {
    lines.push(
      isVi
        ? `⚡ <i>Soi kèo miễn phí: gõ</i> <code>@AtorynBot &lt;kèo&gt;</code> <i>hoặc reply</i> <code>/soi</code> <i>trong group.</i>`
        : `⚡ <i>Free risk audit: type</i> <code>@AtorynBot &lt;signal&gt;</code> <i>or reply</i> <code>/soi</code> <i>in any group.</i>`
    );
  }
  return lines.join('\n');
}

export function getSignalAuditKeyboard(
  lang: Locale,
  opts?: { parsed?: ParsedSignal | null; meta?: ForwardMeta | null; isGroupOrInline?: boolean }
) {
  const isVi = lang === 'vi';
  const riskUrl = buildRiskManagerDeepLink(opts?.parsed, opts?.meta);
  if (opts?.isGroupOrInline) {
    return {
      inline_keyboard: [
        [
          { text: isVi ? '🛡️ Mở Risk Manager ↗' : '🛡️ Open Risk Manager ↗', url: riskUrl },
          { text: isVi ? '🔎 Soi kèo @AtorynBot' : '🔎 Audit via @AtorynBot', url: 'https://t.me/AtorynBot?start=soi' },
        ],
      ],
    };
  }
  return {
    inline_keyboard: [
      [
        { text: isVi ? '🛡️ Mở Risk Manager' : '🛡️ Open Risk Manager', web_app: { url: riskUrl } },
        { text: isVi ? '📡 Mở Radar 12' : '📡 Open Radar 12', web_app: { url: `${MINI_APP_URL}?view=radar` } },
      ],
      [
        { text: isVi ? '🏠 Về Trang Chủ' : '🏠 Back Home', callback_data: 'nav:home' },
      ],
    ],
  };
}

export function buildInlineSignalAuditArticle(
  meta: ForwardMeta,
  parsed: ParsedSignal,
  risk: SignalRiskMath | null,
  rep: ChannelReputation,
  lang: Locale
): TelegramInlineArticle {
  const isVi = lang === 'vi';
  const pairLabel = parsed.pair || parsed.coin || (isVi ? 'Kèo' : 'Signal');
  const sideLabel = parsed.side ? ` ${parsed.side.toUpperCase()}` : '';
  const summaryTag = risk
    ? `SL ${risk.riskDistancePct.toFixed(1)}% · R:R ${risk.rrTp1 != null ? `1:${risk.rrTp1.toFixed(1)}R` : '—'}`
    : parsed.sl == null
      ? isVi
        ? '⚠️ Thiếu SL'
        : '⚠️ Missing SL'
      : isVi
        ? 'Kiểm toán rủi ro'
        : 'Risk audit';
  const slip1 = risk?.slippage?.[2];
  const desc = isVi
    ? `Entry ${fmtPx(parsed.entry)} · SL ${fmtPx(parsed.sl)}${slip1 ? ` · Trượt 1%: -$${slip1.lossUsd.toFixed(0)}` : ''} — Bấm gửi thẻ kiểm toán`
    : `Entry ${fmtPx(parsed.entry)} · SL ${fmtPx(parsed.sl)}${slip1 ? ` · 1% slip: -$${slip1.lossUsd.toFixed(0)}` : ''} — Tap to share audit card`;
  return {
    id: 'atoryn_soi_card',
    title: `🛡️ ${isVi ? 'Soi' : 'Audit'} ${pairLabel}${sideLabel} · ${summaryTag}`,
    description: desc,
    htmlText: formatSignalAuditMessage(meta, parsed, risk, rep, lang, { isGroupOrInline: true }),
    replyMarkup: getSignalAuditKeyboard(lang, { parsed, meta, isGroupOrInline: true }),
  };
}

export function buildInlineSoiHintArticle(lang: Locale): TelegramInlineArticle {
  const isVi = lang === 'vi';
  return {
    id: 'atoryn_soi_hint',
    title: isVi ? '🔎 Soi kèo nhanh ngay trong group' : '🔎 Quick Signal Risk Audit',
    description: isVi
      ? 'Gõ: @AtorynBot BTC LONG 50000 SL 49000 TP 52000 10x'
      : 'Type: @AtorynBot BTC LONG 50000 SL 49000 TP 52000 10x',
    htmlText: isVi
      ? `🔎 <b>ATORYN · SOI KÈO INLINE</b>\nGõ ngay trong bất kỳ group nào:\n<code>@AtorynBot BTC LONG Entry 50000 SL 49000 TP 52000 10x</code>\n\nHoặc reply <code>/soi</code> vào tin nhắn kèo khi bot đã được thêm vào group.`
      : `🔎 <b>ATORYN · INLINE SIGNAL AUDITOR</b>\nType in any chat or group:\n<code>@AtorynBot BTC LONG Entry 50000 SL 49000 TP 52000 10x</code>\n\nOr reply <code>/soi</code> to any signal message when the bot is in the group.`,
    replyMarkup: getSignalAuditKeyboard(lang, { isGroupOrInline: true }),
  };
}

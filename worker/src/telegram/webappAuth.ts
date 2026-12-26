/**
 * ==============================================================================
 * Telegram Mini App (WebApp) `initData` HMAC-SHA256 Verifier (Official Spec)
 * ==============================================================================
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 * Fails closed on missing token, malformed hash, expired auth_date, or invalid user id.
 */

import { constantTimeEqual } from '../core/security';
import { isValidTelegramSubscriberChatId } from './telegramClient';

export interface VerifiedTelegramWebAppUser {
  id: string;
  firstName?: string;
  lastName?: string;
  username?: string;
  languageCode?: string;
}

export type TelegramWebAppAuthResult =
  | {
      ok: true;
      chatId: string;
      authDate: number;
      user: VerifiedTelegramWebAppUser;
    }
  | { ok: false; error: string };

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function hmacSha256Raw(keyBytes: Uint8Array, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

export async function verifyTelegramWebAppInitData(
  initDataRaw: string,
  botToken: string | undefined,
  nowSec = Math.floor(Date.now() / 1000),
  maxAgeSec = 3600
): Promise<TelegramWebAppAuthResult> {
  const raw = (initDataRaw || '').trim();
  const cleanToken = (botToken || '').trim();
  if (!raw) return { ok: false, error: 'Missing Telegram initData.' };
  if (!cleanToken) return { ok: false, error: 'Bot token not configured.' };

  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { ok: false, error: 'Malformed initData query string.' };
  }

  const hash = (params.get('hash') || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    return { ok: false, error: 'Invalid or missing initData hash.' };
  }

  const authDateRaw = Number(params.get('auth_date'));
  if (!Number.isInteger(authDateRaw) || authDateRaw <= 0) {
    return { ok: false, error: 'Invalid auth_date.' };
  }
  if (authDateRaw < nowSec - maxAgeSec || authDateRaw > nowSec + 120) {
    return { ok: false, error: 'Telegram initData expired.' };
  }

  const entries: Array<[string, string]> = [];
  params.forEach((value, key) => {
    if (key !== 'hash') entries.push([key, value]);
  });
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKeyBytes = await hmacSha256Raw(
    new TextEncoder().encode('WebAppData'),
    cleanToken
  );
  const expectedBytes = await hmacSha256Raw(secretKeyBytes, dataCheckString);
  const expectedHex = bytesToHex(expectedBytes);

  if (!constantTimeEqual(expectedHex, hash)) {
    return { ok: false, error: 'Invalid Telegram initData signature.' };
  }

  const userJson = params.get('user');
  if (!userJson) {
    return { ok: false, error: 'Missing user payload in initData.' };
  }

  let parsedUser: any;
  try {
    parsedUser = JSON.parse(userJson);
  } catch {
    return { ok: false, error: 'Invalid user JSON in initData.' };
  }

  const chatId = String(parsedUser?.id ?? '').trim();
  if (!isValidTelegramSubscriberChatId(chatId)) {
    return { ok: false, error: 'Invalid Telegram user ID.' };
  }

  return {
    ok: true,
    chatId,
    authDate: authDateRaw,
    user: {
      id: chatId,
      firstName: typeof parsedUser?.first_name === 'string' ? parsedUser.first_name.slice(0, 64) : undefined,
      lastName: typeof parsedUser?.last_name === 'string' ? parsedUser.last_name.slice(0, 64) : undefined,
      username: typeof parsedUser?.username === 'string' ? parsedUser.username.slice(0, 64) : undefined,
      languageCode:
        typeof parsedUser?.language_code === 'string' ? parsedUser.language_code.slice(0, 16) : undefined,
    },
  };
}

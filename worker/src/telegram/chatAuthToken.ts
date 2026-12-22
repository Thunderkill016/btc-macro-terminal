import { constantTimeEqual } from '../core/security';

const CREATE_LINK_TOKENS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS telegram_link_tokens (
  token_hash TEXT PRIMARY KEY,
  chat_id TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL
)`;

export const TELEGRAM_LINK_TOKEN_TTL_MS = 24 * 3600_000;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateRandomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function ensureLinkTokenTable(db: D1Database | undefined): Promise<void> {
  if (!db) return;
  try {
    await db.prepare(CREATE_LINK_TOKENS_TABLE_SQL).run();
  } catch {
    // Non-fatal in mock DBs without DDL support
  }
}

/**
 * Issues a cryptographically random token bound strictly to a single Telegram chat_id.
 * Only the SHA-256 hash is persisted in D1 (never plaintext).
 */
export async function issueTelegramLinkToken(
  db: D1Database | undefined,
  chatId: string,
  ttlMs = TELEGRAM_LINK_TOKEN_TTL_MS
): Promise<string> {
  const token = generateRandomToken();
  if (!db) return token;
  await ensureLinkTokenTable(db);
  const now = Date.now();
  const tokenHash = await sha256Hex(token);
  await db
    .prepare(
      `INSERT INTO telegram_link_tokens (token_hash, chat_id, expires_at_ms, created_at_ms)
       VALUES (?, ?, ?, ?)`
    )
    .bind(tokenHash, chatId, now + ttlMs, now)
    .run();
  // Best-effort cleanup of expired tokens
  await db
    .prepare('DELETE FROM telegram_link_tokens WHERE expires_at_ms <= ?')
    .bind(now)
    .run()
    .catch(() => {});
  return token;
}

export function extractTelegramLinkTokenFromRequest(request: Request): string {
  const direct = (request.headers.get('X-Telegram-Link-Token') || '').trim();
  if (direct) return direct;
  const auth = (request.headers.get('Authorization') || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return '';
}

/**
 * Verifies proof of ownership for a specific Telegram chat_id.
 * Fails closed: missing/expired/wrong/cross-chat tokens return false (caller responds 401).
 */
export async function verifyTelegramChatOwnerToken(
  db: D1Database | undefined,
  request: Request,
  chatId: string
): Promise<boolean> {
  const candidate = extractTelegramLinkTokenFromRequest(request);
  if (!candidate || candidate.length < 16 || !db) return false;
  await ensureLinkTokenTable(db);
  const tokenHash = await sha256Hex(candidate);
  const row = await db
    .prepare('SELECT chat_id, expires_at_ms FROM telegram_link_tokens WHERE token_hash = ?')
    .bind(tokenHash)
    .first<{ chat_id: string; expires_at_ms: number }>()
    .catch(() => null);
  if (!row) return false;
  if (Number(row.expires_at_ms) <= Date.now()) return false;
  return constantTimeEqual(String(row.chat_id), String(chatId));
}

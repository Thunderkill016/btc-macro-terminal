
import type { Env } from './types';

// Origin-Validated CORS Headers (replaces wildcard *)
const DEFAULT_ALLOWED_ORIGIN = 'https://btc.thunderkill016.workers.dev';
const ALLOWED_ORIGIN_PATTERNS = [
  /^https:\/\/btc\.thunderkill016\.workers\.dev$/i,
  /^https:\/\/[a-z0-9-]+\.btc\.thunderkill016\.workers\.dev$/i,
  /^https:\/\/thunderfeed\.thunderkill016\.workers\.dev$/i,
  /^https:\/\/atoryn-audit\.thunderkill016\.workers\.dev$/i,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i,
];

function resolveAllowedOrigin(origin: string | null): string {
  if (origin && ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin))) {
    return origin;
  }
  return DEFAULT_ALLOWED_ORIGIN;
}

export function getCorsHeaders(request?: Request): Record<string, string> {
  const origin = request?.headers.get('Origin') ?? null;
  return {
    'X-Robots-Tag': 'noindex, nofollow',
    'Access-Control-Allow-Origin': resolveAllowedOrigin(origin),
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, X-Admin-Secret, X-Telegram-Link-Token, X-Telegram-Bot-Api-Secret-Token, X-Binance-API-Key, X-Binance-API-Secret, x-binance-api-key, x-binance-api-secret, X-AI-Provider, X-AI-Key, X-AI-Model',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
  };
}

export const DEFAULT_CORS_HEADERS = getCorsHeaders();

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Escapes untrusted text before interpolating into Telegram HTML messages.
 */
export function escapeTelegramHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Executes async outbound fetch tasks in bounded batches to strictly honor
 * Cloudflare Workers' 6-connection concurrent outbound socket cap (default <= 4).
 */
export async function runInBatches<T>(
  tasks: Array<() => Promise<T>>,
  maxConcurrency = 4
): Promise<T[]> {
  const limit = Math.max(1, Math.min(5, Math.floor(maxConcurrency)));
  const results: T[] = [];
  for (let i = 0; i < tasks.length; i += limit) {
    const slice = tasks.slice(i, i + limit);
    const batchResults = await Promise.all(slice.map((fn) => fn()));
    results.push(...batchResults);
  }
  return results;
}

/**
 * Same as runInBatches, returning PromiseSettledResult for resilient multi-venue fetching.
 */
export async function runInBatchesSettled<T>(
  tasks: Array<() => Promise<T>>,
  maxConcurrency = 4
): Promise<PromiseSettledResult<T>[]> {
  const limit = Math.max(1, Math.min(5, Math.floor(maxConcurrency)));
  const results: PromiseSettledResult<T>[] = [];
  for (let i = 0; i < tasks.length; i += limit) {
    const slice = tasks.slice(i, i + limit);
    const batchResults = await Promise.allSettled(slice.map((fn) => fn()));
    results.push(...batchResults);
  }
  return results;
}

export function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

let rateLimitTableEnsured = false;

/**
 * Atomic D1-backed fixed-window rate limiter (single UPSERT ... RETURNING query)
 * to protect public POST/AI endpoints without read-modify-write races.
 * When `options.failClosed` is true and D1 errors, fails closed (allowed=false, unavailable=true -> 503).
 */
export async function checkEdgeRateLimit(
  db: D1Database | undefined,
  env: Env,
  bucketKey: string,
  maxHits: number,
  windowMs: number,
  options?: { failClosed?: boolean }
): Promise<{ allowed: boolean; remaining: number; retryAfterSec: number; unavailable?: boolean }> {
  if (!db) {
    if (options?.failClosed && env.ENVIRONMENT !== 'test') {
      return { allowed: false, remaining: 0, retryAfterSec: 30, unavailable: true };
    }
    return { allowed: true, remaining: maxHits, retryAfterSec: 0 };
  }
  if (env.ENVIRONMENT === 'test') {
    return { allowed: true, remaining: maxHits, retryAfterSec: 0 };
  }
  const now = Date.now();
  try {
    if (!rateLimitTableEnsured) {
      await db
        .prepare(
          `CREATE TABLE IF NOT EXISTS edge_rate_limits (
            bucket_key TEXT PRIMARY KEY,
            window_start_ms INTEGER NOT NULL,
            hit_count INTEGER NOT NULL
          )`
        )
        .run();
      rateLimitTableEnsured = true;
    }

    const row = await db
      .prepare(
        `INSERT INTO edge_rate_limits (bucket_key, window_start_ms, hit_count)
         VALUES (?, ?, 1)
         ON CONFLICT(bucket_key) DO UPDATE SET
           window_start_ms = CASE WHEN (? - edge_rate_limits.window_start_ms) >= ? THEN ? ELSE edge_rate_limits.window_start_ms END,
           hit_count = CASE WHEN (? - edge_rate_limits.window_start_ms) >= ? THEN 1 ELSE edge_rate_limits.hit_count + 1 END
         RETURNING window_start_ms, hit_count`
      )
      .bind(bucketKey, now, now, windowMs, now, now, windowMs)
      .first<{ window_start_ms: number; hit_count: number }>();

    if (!row) {
      if (options?.failClosed) {
        return { allowed: false, remaining: 0, retryAfterSec: 30, unavailable: true };
      }
      return { allowed: true, remaining: maxHits, retryAfterSec: 0 };
    }

    const hitCount = Number(row.hit_count);
    if (hitCount > maxHits) {
      const retryAfterSec = Math.max(1, Math.ceil((Number(row.window_start_ms) + windowMs - now) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    return { allowed: true, remaining: Math.max(0, maxHits - hitCount), retryAfterSec: 0 };
  } catch {
    if (options?.failClosed) {
      return { allowed: false, remaining: 0, retryAfterSec: 30, unavailable: true };
    }
    return { allowed: true, remaining: maxHits, retryAfterSec: 0 };
  }
}

export function isAuthorizedAdminRequest(request: Request, _url: URL, env: Env): boolean {
  // Strictly isolated from TELEGRAM_WEBHOOK_SECRET: admin endpoints accept ONLY ADMIN_API_SECRET.
  const expected = (env.ADMIN_API_SECRET || '').trim();
  if (!expected) {
    // Fail closed in production; allow only explicit non-production test harness without secret
    return env.ENVIRONMENT === 'test';
  }
  const authHeader = request.headers.get('Authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  // Never accept secrets via URL query parameters or Telegram webhook headers
  const candidate = (
    request.headers.get('X-Admin-Secret') ||
    bearerToken ||
    ''
  ).trim();
  if (!candidate) return false;
  return constantTimeEqual(candidate, expected);
}

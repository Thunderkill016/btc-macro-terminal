import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';

export const DERIBIT_COOLDOWN_KEY = 'deribit_429_cooldown_v1';
export const DERIBIT_COOLDOWN_MS = 30 * 60_000;

export async function isDeribitInCooldown(
  db?: D1Database,
  nowMs = Date.now()
): Promise<boolean> {
  if (!db) return false;
  const row = await readD1EdgeCache<{ untilMs?: number }>(db, DERIBIT_COOLDOWN_KEY).catch(() => null);
  return Boolean(row?.data?.untilMs && Number.isFinite(row.data.untilMs) && row.data.untilMs > nowMs);
}

export async function markDeribitRateLimited(
  db?: D1Database,
  nowMs = Date.now()
): Promise<void> {
  if (!db) return;
  await writeD1EdgeCache(db, DERIBIT_COOLDOWN_KEY, {
    untilMs: nowMs + DERIBIT_COOLDOWN_MS,
    at: new Date(nowMs).toISOString(),
  }).catch(() => {});
}

export async function fetchDeribitJson<T>(
  url: string,
  timeoutMs = 5500,
  db?: D1Database,
  userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json',
      },
    });
    if (res.status === 429) {
      await markDeribitRateLimited(db);
      return null;
    }
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface InstitutionalEnv {
  DB: D1Database;
  GLASSNODE_API_KEY?: string;
  CRYPTOQUANT_API_KEY?: string;
  COINGLASS_API_KEY?: string;
  FRED_API_KEY?: string;
  BGEOMETRICS_API_KEY?: string;
  DERIV_RELAY_URL?: string;
  DERIV_RELAY_TOKEN?: string;
}

export interface LiveSnapshotSummary {
  price: number;
  priceChange24h: number;
  volume24h: number;
  fundingRate: number;
  fearGreed: { value: number; classification?: string; labelVi?: string; labelEn?: string };
}

export type FreshnessStatus = 'live' | 'delayed' | 'unavailable' | 'simulated' | 'degraded';

export interface HybridMetricItem {
  sopr_kind?: 'direct' | 'proxy';
  delayed?: boolean | null;
  key: string;
  section: 'valuation' | 'profitability' | 'exchange_flow' | 'network' | 'miners' | 'supply';
  label_vi: string;
  label_en: string;
  value: number | null;
  unit: string;
  change_30d_pct: number | null;
  percentile_1y: number | null;
  source: string;
  update_frequency: string;
  freshness_status: FreshnessStatus;
  is_simulated: boolean;
  observed_at: string | null;
  ingested_at: string;
  available_at: string;
  requires_env?: string;
  interpretation_vi: string;
  interpretation_en: string;
}

export interface FetchWithRetryResult<T> {
  data: T | null;
  status: number | null;
  geoBlocked: boolean;
}

/**
 * Fetches JSON with HTTP 451/403 geo-block short-circuiting and bounded exponential backoff retries
 * for transient 429/5xx/network timeouts.
 */
export async function fetchJsonWithRetry<T>(
  url: string,
  opts: {
    timeoutMs?: number;
    retries?: number;
    baseDelayMs?: number;
    headers?: Record<string, string>;
  } = {}
): Promise<FetchWithRetryResult<T>> {
  const timeoutMs = opts.timeoutMs ?? 2800;
  const maxRetries = Math.max(0, opts.retries ?? 1);
  const baseDelayMs = opts.baseDelayMs ?? 200;

  let lastStatus: number | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json',
          ...(opts.headers || {}),
        },
      });
      lastStatus = res.status;
      if (res.status === 451 || res.status === 403) {
        return { data: null, status: res.status, geoBlocked: true };
      }
      if (res.ok) {
        const data = (await res.json()) as T;
        return { data, status: res.status, geoBlocked: false };
      }
      if (res.status !== 429 && res.status < 500) {
        return { data: null, status: res.status, geoBlocked: false };
      }
    } catch {
      lastStatus = lastStatus ?? 0;
    } finally {
      clearTimeout(timer);
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, baseDelayMs * Math.pow(2, attempt)));
    }
  }

  return { data: null, status: lastStatus, geoBlocked: false };
}

export async function fetchJsonTimed<T>(url: string, timeoutMs = 4500, headers?: Record<string, string>): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'BTCMacroTerminal-Institutional/1.0',
        Accept: 'application/json',
        ...(headers || {}),
      },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function postJsonTimed<T>(url: string, body: unknown, timeoutMs = 4500): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'User-Agent': 'BTCMacroTerminal-Institutional/1.0',
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function computePercentile(series: number[], current: number): number | null {
  const valid = series.filter((v) => Number.isFinite(v));
  if (valid.length < 5 || !Number.isFinite(current)) return null;
  const leq = valid.filter((v) => v <= current).length;
  return Number(((leq / valid.length) * 100).toFixed(1));
}

export function pctChange(curr: number, prev: number | undefined): number | null {
  if (!Number.isFinite(curr) || prev === undefined || !Number.isFinite(prev) || Math.abs(prev) < 1e-9) {
    return null;
  }
  return Number((((curr - prev) / Math.abs(prev)) * 100).toFixed(2));
}

export function stdDev(xs: number[]): number {
  if (xs.length < 2) return 0;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const v = xs.reduce((s, x) => s + (x - m) * (x - m), 0) / (xs.length - 1);
  return Math.sqrt(Math.max(0, v));
}

export interface InstitutionalEnv {
  DB: D1Database;
  GLASSNODE_API_KEY?: string;
  CRYPTOQUANT_API_KEY?: string;
  COINGLASS_API_KEY?: string;
  FRED_API_KEY?: string;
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

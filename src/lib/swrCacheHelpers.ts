import type {
  LiveDeribitOptionsSnapshot,
  LiveFredMacroSnapshot,
  LiveStablecoinLiquiditySnapshot,
  ModernForecastSuiteResult,
} from '../types';
import type { WalkForwardBrierAudit } from '../infrastructure/api/edgeQuantClient';
import type {
  DataHealthResponse,
  HybridOnchainResponse,
  InstitutionalDerivativesResponse,
  InstitutionalOnchainFlowsResponse,
} from '../infrastructure/api/institutionalQuantClient';

export const OVERVIEW_SWR_CACHE_KEY = 'btc_terminal_overview_swr_v1';
export const WALK_FORWARD_CACHE_KEY = 'btc_terminal_wf_audit_v1';
export const MODERN_SUITE_CACHE_KEY = 'btc_terminal_modern_suite_v1';
export const ONCHAIN_HYBRID_LKG_KEY = 'btc_terminal_onchain_hybrid_lkg_v1';
export const CROSS_EXCHANGE_LKG_KEY = 'btc_terminal_cross_exchange_lkg_v1';

export interface OverviewSwrSnapshot {
  savedAt: number;
  fredMacro: LiveFredMacroSnapshot | null;
  stablecoinLiquidity: LiveStablecoinLiquiditySnapshot | null;
  deribitOptions: LiveDeribitOptionsSnapshot | null;
  institutionalDerivatives: InstitutionalDerivativesResponse | null;
  onchainFlows: InstitutionalOnchainFlowsResponse | null;
  modernForecastSuite: ModernForecastSuiteResult | null;
  etfNetInflow7dUsd: number | null;
  realizedPrice: number | null;
  trueMarketMeanPrice: number | null;
  sthRealizedPrice: number | null;
  activeFactorCount: number;
}

function readLocalJson<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function writeLocalJson(key: string, value: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota or private-browsing storage guard
  }
}

export function readCachedOverviewSwrSnapshot(
  maxAgeMs = 24 * 3600_000
): OverviewSwrSnapshot | null {
  const parsed = readLocalJson<OverviewSwrSnapshot>(OVERVIEW_SWR_CACHE_KEY);
  if (!parsed || typeof parsed.savedAt !== 'number') return null;
  if (Date.now() - parsed.savedAt > maxAgeMs) return null;
  if (!parsed.fredMacro && !parsed.institutionalDerivatives) return null;
  return parsed;
}

export function writeCachedOverviewSwrSnapshot(
  snap: Omit<OverviewSwrSnapshot, 'savedAt'>
): void {
  if (snap.activeFactorCount < 5) return;
  writeLocalJson(OVERVIEW_SWR_CACHE_KEY, {
    ...snap,
    savedAt: Date.now(),
  } satisfies OverviewSwrSnapshot);
}

export interface CachedWalkForwardEntry {
  savedAt: number;
  data: WalkForwardBrierAudit;
}

export function readCachedWalkForwardAudit(
  maxAgeMs = 7 * 86400_000
): WalkForwardBrierAudit | null {
  const parsed = readLocalJson<CachedWalkForwardEntry>(WALK_FORWARD_CACHE_KEY);
  if (!parsed?.data || typeof parsed.savedAt !== 'number') return null;
  if (Date.now() - parsed.savedAt > maxAgeMs) return null;
  if (parsed.data.status !== 'verified_causal_walk_forward') return null;
  return parsed.data;
}

export function writeCachedWalkForwardAudit(data: WalkForwardBrierAudit | null | undefined): void {
  if (!data || data.status !== 'verified_causal_walk_forward') return;
  writeLocalJson(WALK_FORWARD_CACHE_KEY, {
    savedAt: Date.now(),
    data,
  } satisfies CachedWalkForwardEntry);
}

export interface CachedModernSuiteEntry {
  savedAt: number;
  data: ModernForecastSuiteResult;
}

export function readCachedModernForecastSuite(
  maxAgeMs = 12 * 3600_000
): ModernForecastSuiteResult | null {
  const parsed = readLocalJson<CachedModernSuiteEntry>(MODERN_SUITE_CACHE_KEY);
  if (!parsed?.data?.calibration || typeof parsed.savedAt !== 'number') return null;
  if (Date.now() - parsed.savedAt > maxAgeMs) return null;
  return parsed.data;
}

export function writeCachedModernForecastSuite(
  data: ModernForecastSuiteResult | null | undefined
): void {
  if (!data?.calibration) return;
  writeLocalJson(MODERN_SUITE_CACHE_KEY, {
    savedAt: Date.now(),
    data,
  } satisfies CachedModernSuiteEntry);
}

export interface LkgOnchainHybridEntry {
  savedAt: number;
  data: HybridOnchainResponse;
}

export function readLkgOnchainHybrid(
  maxAgeMs = 14 * 86400_000
): { data: HybridOnchainResponse; savedAt: number } | null {
  const parsed = readLocalJson<LkgOnchainHybridEntry>(ONCHAIN_HYBRID_LKG_KEY);
  if (!parsed?.data || typeof parsed.savedAt !== 'number') return null;
  if (Date.now() - parsed.savedAt > maxAgeMs) return null;
  return { data: parsed.data, savedAt: parsed.savedAt };
}

export function writeLkgOnchainHybrid(next: HybridOnchainResponse | null | undefined): void {
  if (!next || (!next.cointime_utxo && (!next.metrics || next.metrics.length === 0))) return;
  const existing = readLkgOnchainHybrid()?.data;
  const mergedCointime = next.cointime_utxo
    ? {
        ...next.cointime_utxo,
        ...(next.cointime_utxo.supplyInProfitPct == null && {
          supplyInProfitPct: existing?.cointime_utxo?.supplyInProfitPct ?? null,
          supplyInProfitDate: existing?.cointime_utxo?.supplyInProfitDate ?? null,
          supplyInProfitIsLkg: true,
        }),
        ...(next.cointime_utxo.sthSopr == null && {
          sthSopr: existing?.cointime_utxo?.sthSopr ?? null,
          sthSoprDate: existing?.cointime_utxo?.sthSoprDate ?? null,
          sthSoprDelayed: existing?.cointime_utxo?.sthSoprDelayed ?? null,
          sthSoprIsLkg: true,
        }),
      }
    : existing?.cointime_utxo ?? null;

  writeLocalJson(ONCHAIN_HYBRID_LKG_KEY, {
    savedAt: Date.now(),
    data: {
      ...next,
      cointime_utxo: mergedCointime,
    },
  } satisfies LkgOnchainHybridEntry);
}

export interface LkgCrossExchangePayload {
  cross_exchange_consistency: DataHealthResponse['cross_exchange_consistency'];
  checked_at: string;
  probe_latency_ms?: number;
  is_lkg?: boolean;
}

export function readLkgCrossExchange(
  maxAgeMs = 7 * 86400_000
): { data: LkgCrossExchangePayload; savedAt: number } | null {
  const parsed = readLocalJson<{ savedAt?: number; data?: LkgCrossExchangePayload }>(
    CROSS_EXCHANGE_LKG_KEY
  );
  if (!parsed?.data?.cross_exchange_consistency || typeof parsed.savedAt !== 'number') return null;
  if (Date.now() - parsed.savedAt > maxAgeMs) return null;
  return { data: parsed.data, savedAt: parsed.savedAt };
}

export function writeLkgCrossExchange(payload: LkgCrossExchangePayload | null | undefined): void {
  const cex = payload?.cross_exchange_consistency;
  if (!cex || payload?.is_lkg || !Number.isFinite(Date.parse(payload.checked_at))) return;
  const validCount = [
    cex.coinbase_spot_usd,
    cex.okx_spot_usd,
    cex.deribit_index_usd,
    cex.kraken_spot_usd,
  ].filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 1000).length;
  if (validCount < 2) return;
  writeLocalJson(CROSS_EXCHANGE_LKG_KEY, {
    savedAt: Date.now(),
    data: {
      cross_exchange_consistency: cex,
      checked_at: payload.checked_at,
      probe_latency_ms: payload.probe_latency_ms,
      is_lkg: Boolean(payload.is_lkg),
    },
  });
}

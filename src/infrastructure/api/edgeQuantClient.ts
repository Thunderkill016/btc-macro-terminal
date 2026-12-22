import type {
  LiveDeribitOptionsSnapshot,
  LiveFredMacroSnapshot,
  LiveStablecoinLiquiditySnapshot,
  WatchOnlyColdWalletStats,
} from '../../types';
import type { VerifiedForecastLedgerEntry } from '../../domain/quant/modernForecastModels';
import { EDGE_WORKER_BASE } from '../../lib/edgeConfig';
import {
  readCachedWalkForwardAudit,
  writeCachedWalkForwardAudit,
} from '../../lib/swrCacheHelpers';

export { EDGE_WORKER_BASE };

export interface EdgeMacroAndOptionsPayload {
  fred: LiveFredMacroSnapshot;
  stablecoinLiquidity?: LiveStablecoinLiquiditySnapshot | null;
  deribitOptions: LiveDeribitOptionsSnapshot;
  vietnamFx?: {
    p2pUsdtVnd: number;
    officialUsdVnd: number;
    p2pSpreadPercent: number;
    source: 'okx_p2p_live' | 'binance_p2p_live' | 'coingecko_vnd_live' | 'thunderfeed' | 'fallback_model';
  };
  cachedAtUtc: string;
}

export interface WalkForwardBrierAudit {
  status: 'verified_causal_walk_forward' | 'insufficient_history';
  isCausalZeroLookahead: true;
  horizonDays: 30;
  evaluatedWindows: number;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
  modelBrierScore: number | null;
  climatologyBrierScore: number | null;
  brierSkillScore: number | null;
  realizedDrawdown15RatePct: number | null;
  avgPredictedDrawdown15Pct: number | null;
  empiricalCoverage80Pct: number | null;
  targetCoveragePct: 80;
  coverageGapPct: number | null;
  dataSource: string;
  computedAtUtc: string;
  methodologyVi: string;
  methodologyEn: string;
}

export interface EdgeForecastLedgerResponse {
  entries: VerifiedForecastLedgerEntry[];
  chainVerified: boolean;
  merkleRoot?: string;
  merkleLeafCount?: number;
  proofSpec?: string;
  source: string;
  calibrationStatus?: 'settled_out_of_sample' | 'pending_30d_settlement';
  settledEntriesCount?: number;
  minRequiredForBss?: number;
  liveBrierSkillScore?: number | null;
  settlementPolicy?: string;
  verifiedOutcomeCount?: number;
  pairedBrier?: { origins: string[]; modelBrier: number | null; baselineBrier: number | null; skill: number | null };
  walkForwardAudit?: WalkForwardBrierAudit | null;
}

export interface OtsAnchorSummary {
  merkleRoot: string;
  anchoredDateUtc: string;
  leafCount: number;
  calendarUrl: string;
  status: string;
  downloadUrl: string;
  createdAtUtc: string;
  bitcoinTxid?: string | null;
  bitcoinBlockHeight?: number | null;
  bitcoinBlockHash?: string | null;
  bitcoinBlockTimeUtc?: string | null;
  upgradedAtUtc?: string | null;
  bitcoinHeaderVerified?: boolean;
  mempoolTxUrl?: string | null;
  mempoolBlockUrl?: string | null;
}

export interface QuantileBandSummary {
  p10?: number;
  p90?: number;
  p5: number;
  p15: number;
  p50: number;
  p85: number;
  p95: number;
}

export type TrackRecordSignalTier =
  | 'STRONG_BUY'
  | 'VALUE_DCA'
  | 'STANDARD_DCA'
  | 'HODL_OR_EXIT';

export interface SettledTrackRecordRow {
  index: number;
  dateUtc: string;
  timestampUtc: string;
  entryHash: string;
  entryPrice: number;
  dvol: number;
  confluenceScore: number;
  signalTier: TrackRecordSignalTier;
  quantiles30D: QuantileBandSummary;
  quantiles90D: QuantileBandSummary;
  daysElapsed: number;
  daysRemaining7d: number;
  daysRemaining30d: number;
  daysRemaining90d: number;
  settled7dDateUtc: string | null;
  settled7dPrice: number | null;
  return7dPct: number | null;
  in30dP15P85At7d: boolean | null;
  in30dP5P95At7d: boolean | null;
  settled30dDateUtc: string | null;
  settled30dPrice: number | null;
  return30dPct: number | null;
  in30dP15P85: boolean | null;
  in30dP5P95: boolean | null;
  realizedDd15At30d: boolean | null;
  settled90dDateUtc: string | null;
  settled90dPrice: number | null;
  return90dPct: number | null;
  in90dP15P85: boolean | null;
  in90dP5P95: boolean | null;
  mtmPrice: number;
  mtmReturnPct: number;
  in30dP15P85Mtm: boolean;
  in30dP5P95Mtm: boolean;
  mtmStatus: 'IN_CORE_BAND' | 'IN_TAIL_BAND' | 'OUTSIDE_90_BAND';
}

export interface BearTrapTrackRow {
  id: number;
  dateUtc: string;
  timestampUtc: string;
  category: string;
  headline: string;
  entryPrice: number;
  pctChange1h: number;
  daysElapsed: number;
  settled7dPrice: number | null;
  return7dPct: number | null;
  settled30dPrice: number | null;
  return30dPct: number | null;
  mtmReturnPct: number;
}

export interface SignalTierPerformance {
  tierId: 'ALL_ACCUMULATION' | 'STRONG_BUY' | 'VALUE_DCA' | 'BEAR_TRAP';
  labelVi: string;
  labelEn: string;
  ruleLabel: string;
  totalSignals: number;
  settled7dCount: number;
  avgReturn7dPct: number | null;
  winRate7dPct: number | null;
  settled30dCount: number;
  avgReturn30dPct: number | null;
  winRate30dPct: number | null;
  avgMtmReturnPct: number | null;
  mtmWinRatePct: number | null;
}

export interface LiveTrackRecordSummary {
  totalSealedEntries: number;
  firstSealedDateUtc: string | null;
  latestSealedDateUtc: string | null;
  liveSpotUsd: number;
  asOfDateUtc: string;
  settled7dCount: number;
  positiveReturn7dCount: number;
  avgReturn7dPct: number | null;
  hitRate7dInP15P85Pct: number | null;
  hitRate7dInP5P95Pct: number | null;
  settled30dCount: number;
  avgReturn30dPct: number | null;
  hitRate30dInP15P85Pct: number | null;
  hitRate30dInP5P95Pct: number | null;
  next30dSettlementDateUtc: string | null;
  daysUntilNext30dSettlement: number | null;
  settled90dCount: number;
  avgReturn90dPct: number | null;
  hitRate90dInP15P85Pct: number | null;
  hitRate90dInP5P95Pct: number | null;
  next90dSettlementDateUtc: string | null;
  daysUntilNext90dSettlement: number | null;
  mtmEvaluatedCount: number;
  mtmInP15P85Pct: number | null;
  mtmInP5P95Pct: number | null;
  avgMtmReturnPct: number | null;
}

export interface LiveTrackRecordBundle {
  version: string;
  settlementPolicy: string;
  summary: LiveTrackRecordSummary;
  signalPerformance: SignalTierPerformance[];
  rows: SettledTrackRecordRow[];
  bearTrapEvents: BearTrapTrackRow[];
}

export interface VerifyProofBundleResponse extends EdgeForecastLedgerResponse {
  matchedEntry?: VerifiedForecastLedgerEntry | null;
  otsAnchor?: OtsAnchorSummary | null;
  trackRecord?: LiveTrackRecordBundle | null;
  anchorProtocol?: {
    standard: string;
    cadence: string;
    proofSpec: string;
    merkleRoot: string;
    leafCount: number;
    canonicalFormula: string;
    merkleFormula: string;
    writePolicy: string;
  };
  verifiedAtUtc?: string;
}

const EDGE_MACRO_CACHE_KEY = 'btc_terminal_edge_macro_cache_v2';
const EDGE_MACRO_CACHE_TTL_MS = 12 * 3600_000;
let inFlightEdgeMacro: Promise<EdgeMacroAndOptionsPayload | null> | null = null;

export function readCachedEdgeMacroSnapshot(): EdgeMacroAndOptionsPayload | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(EDGE_MACRO_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: EdgeMacroAndOptionsPayload };
    if (
      parsed?.data?.fred &&
      typeof parsed.savedAt === 'number' &&
      Date.now() - parsed.savedAt < EDGE_MACRO_CACHE_TTL_MS
    ) {
      return parsed.data;
    }
  } catch {}
  return null;
}

function writeCachedEdgeMacroSnapshot(data: EdgeMacroAndOptionsPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      EDGE_MACRO_CACHE_KEY,
      JSON.stringify({ savedAt: Date.now(), data })
    );
  } catch {}
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 10000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches live FRED CSV Macro series + Deribit 974+ Options Surface via Cloudflare Edge Worker,
 * with direct client fallback to Deribit Public v2 API if Worker is unreachable.
 */
export async function fetchEdgeMacroAndOptions(
  spotPrice?: number
): Promise<EdgeMacroAndOptionsPayload | null> {
  if (inFlightEdgeMacro) return inFlightEdgeMacro;

  inFlightEdgeMacro = (async (): Promise<EdgeMacroAndOptionsPayload | null> => {
    const hasValidLiveSpot =
      typeof spotPrice === 'number' &&
      Number.isFinite(spotPrice) &&
      spotPrice > 1000 &&
      Math.round(spotPrice) !== 75925;
    const macroUrl = hasValidLiveSpot
      ? `${EDGE_WORKER_BASE}/api/macro-live?spot=${Math.round(spotPrice)}`
      : `${EDGE_WORKER_BASE}/api/macro-live`;
    const edgeRes = await fetchJsonWithTimeout<EdgeMacroAndOptionsPayload>(
      macroUrl,
      10000
    );
    if (edgeRes?.fred && edgeRes?.deribitOptions) {
      writeCachedEdgeMacroSnapshot(edgeRes);
      return edgeRes;
    }

    const cachedMacro = readCachedEdgeMacroSnapshot();
    if (cachedMacro) return cachedMacro;

    // Fallback: fetch live Deribit Options directly from browser (Deribit Public v2 supports CORS)
    try {
      const [booksJson, dvolJson] = await Promise.all([
        fetchJsonWithTimeout<{ result?: Array<{
          instrument_name?: string;
          open_interest?: number;
          volume?: number;
          mark_iv?: number;
          underlying_price?: number;
        }> }>(
        'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option',
        5500
      ),
      fetchJsonWithTimeout<{ result?: { data?: number[][] } }>(
        `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&start_timestamp=${Date.now() - 86400000}&end_timestamp=${Date.now()}&resolution=3600`,
        4500
      ),
    ]);

    const books = booksJson?.result || [];
    if (books.length === 0) return null;
    const resolvedSpot =
      hasValidLiveSpot && typeof spotPrice === 'number'
        ? spotPrice
        : Number(books.find((b) => Number(b.underlying_price) > 1000)?.underlying_price) || 68500;

    let dvolIndex = 40.5;
    const dvolData = dvolJson?.result?.data;
    if (Array.isArray(dvolData) && dvolData.length > 0) {
      const close = Number(dvolData[dvolData.length - 1]?.[4]);
      if (Number.isFinite(close) && close > 5) dvolIndex = close;
    }

    let callOi = 0;
    let putOi = 0;
    let callVol = 0;
    let putVol = 0;
    const strikes = new Map<number, { c: number; p: number }>();
    const putIvs: number[] = [];
    const callIvs: number[] = [];
    const atmIvs: number[] = [];

    for (const item of books) {
      const parts = (item.instrument_name || '').split('-');
      if (parts.length < 4) continue;
      const k = Number(parts[2]);
      const t = parts[3];
      if (!Number.isFinite(k) || (t !== 'C' && t !== 'P')) continue;
      const oi = Number(item.open_interest) || 0;
      const vol = Number(item.volume) || 0;
      const iv = Number(item.mark_iv) || 0;

      const bucket = strikes.get(k) || { c: 0, p: 0 };
      if (t === 'C') {
        callOi += oi;
        callVol += vol;
        bucket.c += oi;
      } else {
        putOi += oi;
        putVol += vol;
        bucket.p += oi;
      }
      strikes.set(k, bucket);

      const m = k / Math.max(1000, resolvedSpot);
      if (iv > 5 && iv < 250 && oi >= 1) {
        if (m >= 0.96 && m <= 1.04) atmIvs.push(iv);
        else if (t === 'P' && m >= 0.82 && m < 0.96) putIvs.push(iv);
        else if (t === 'C' && m > 1.04 && m <= 1.18) callIvs.push(iv);
      }
    }

    const topStrikes = Array.from(strikes.entries())
      .sort((a, b) => b[1].c + b[1].p - (a[1].c + a[1].p))
      .slice(0, 60)
      .map(([k]) => k);

    let maxPain = Math.round(resolvedSpot / 1000) * 1000;
    let minPay = Number.POSITIVE_INFINITY;
    for (const cand of topStrikes) {
      let pay = 0;
      for (const [k, { c, p }] of strikes.entries()) {
        if (cand > k) pay += c * (cand - k);
        if (cand < k) pay += p * (k - cand);
      }
      if (pay < minPay) {
        minPay = pay;
        maxPain = cand;
      }
    }

    const avg = (xs: number[], fb: number) =>
      xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : fb;
    const totalOiBtc = Number((callOi + putOi).toFixed(1));

    return {
      fred: {
        usM2Billions: 23413.9,
        usM2YoYPct: 6.2,
        usM23mAnnPct: 6.8,
        usM2Date: '2026-09-01',
        fedWalclTrillions: 6.76,
        fedWalcl4wDeltaBillions: 0,
        fedWalclDate: '2026-11-11',
        us10yYieldPct: 4.98,
        us10yDate: '2026-11-10',
        dxyBroadIndex: 121.88,
        dxy30dChangePct: 0,
        dxyDate: '2026-11-06',
        m2History24M: [],
        source: 'fallback_model',
        fetchedAtUtc: new Date().toISOString(),
      },
      deribitOptions: {
        dvolIndex: Number(dvolIndex.toFixed(2)),
        totalContracts: books.length,
        totalOpenInterestBtc: totalOiBtc,
        totalOpenInterestUsd: Math.round(totalOiBtc * resolvedSpot),
        callOpenInterestBtc: Number(callOi.toFixed(1)),
        putOpenInterestBtc: Number(putOi.toFixed(1)),
        putCallOiRatio: callOi > 0 ? Number((putOi / callOi).toFixed(3)) : 0.62,
        putCallVolRatio: callVol > 0 ? Number((putVol / callVol).toFixed(3)) : 0.68,
        maxPainStrikeUsd: maxPain,
        putCall25DeltaSkewPct: Number((avg(putIvs, dvolIndex + 2) - avg(callIvs, dvolIndex)).toFixed(2)),
        avgAtmIvPct: Number(avg(atmIvs, dvolIndex).toFixed(2)),
        source: 'deribit_public_v2',
        fetchedAtUtc: new Date().toISOString(),
      },
      cachedAtUtc: new Date().toISOString(),
    };
  } catch {
    return null;
  }
  })().finally(() => {
    inFlightEdgeMacro = null;
  });

  return inFlightEdgeMacro;
}

/**
 * Fetches verified D1 SHA-256 Forecast Ledger from Cloudflare Edge Worker (strictly read-only).
 */
export async function fetchEdgeForecastLedger(_params?: {
  spotPrice?: number;
  dvol?: number;
  confluenceScore?: number;
}): Promise<EdgeForecastLedgerResponse | null> {
  const res = await fetchJsonWithTimeout<EdgeForecastLedgerResponse>(
    `${EDGE_WORKER_BASE}/api/forecast-ledger`,
    10000
  );
  if (res && Array.isArray(res.entries) && res.entries.length > 0) {
    if (res.walkForwardAudit?.status === 'verified_causal_walk_forward') {
      writeCachedWalkForwardAudit(res.walkForwardAudit);
    }
    return res;
  }
  return null;
}

/**
 * Fetches the public Proof-of-Forecast SHA-256 + Merkle Root verification bundle for `/verify`.
 * Uses an 8s timeout budget and immediately falls back to D1 `/api/forecast-ledger` or shared LKG Walk-Forward cache.
 */
export async function fetchVerifyProofBundle(
  dateUtc?: string
): Promise<VerifyProofBundleResponse | null> {
  const qs = dateUtc ? `?date=${encodeURIComponent(dateUtc.slice(0, 10))}` : '';
  const res = await fetchJsonWithTimeout<VerifyProofBundleResponse>(
    `${EDGE_WORKER_BASE}/api/v1/verify/proof${qs}`,
    8000
  );
  if (res && Array.isArray(res.entries)) {
    if (res.walkForwardAudit?.status === 'verified_causal_walk_forward') {
      writeCachedWalkForwardAudit(res.walkForwardAudit);
      return res;
    }
    // If /verify/proof returned ledger without walkForwardAudit, hydrate Walk-Forward from D1 /api/forecast-ledger or LKG
    const ledgerFb = await fetchEdgeForecastLedger().catch(() => null);
    const resolvedWf = ledgerFb?.walkForwardAudit ?? readCachedWalkForwardAudit();
    return resolvedWf ? { ...res, walkForwardAudit: resolvedWf } : res;
  }
  // 8s timeout or network error fallback: read latest D1 Walk-Forward record via /api/forecast-ledger or LKG
  const ledgerFb = await fetchEdgeForecastLedger();
  if (ledgerFb) return ledgerFb;
  const cachedWf = readCachedWalkForwardAudit();
  if (cachedWf) {
    return {
      entries: [],
      chainVerified: false,
      source: 'local_lkg_cache',
      walkForwardAudit: cachedWf,
    };
  }
  return null;
}

/**
 * Triggers a live server-side OpenTimestamps calendar upgrade check (`PENDING` -> `IN_BITCOIN_TX_CONFIRMING`
 * -> `BITCOIN_BLOCK_CONFIRMED` with Mempool.space block header Merkle root verification).
 */
export async function triggerOtsUpgradeCheck(
  merkleRoot?: string
): Promise<{ otsAnchor?: OtsAnchorSummary | null; error?: string }> {
  const qs = merkleRoot ? `?root=${encodeURIComponent(merkleRoot.trim())}` : '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${EDGE_WORKER_BASE}/api/v1/verify/ots/upgrade${qs}`, {
      method: 'POST',
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      otsAnchor?: OtsAnchorSummary | null;
      error?: string;
    };
    if (!res.ok) {
      return { error: json?.error || `HTTP ${res.status}` };
    }
    return { otsAnchor: json.otsAnchor ?? null };
  } catch (err: any) {
    return { error: err?.message || 'Network timeout checking OpenTimestamps calendar' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches read-only on-chain balance & UTXO stats for a public Bitcoin address via Mempool.space Edge proxy.
 */
export async function fetchWatchOnlyWalletStats(
  address: string
): Promise<{ data?: WatchOnlyColdWalletStats; error?: string }> {
  const trimmed = (address || '').trim();
  if (!trimmed) return { error: 'Missing Bitcoin address' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(
      `${EDGE_WORKER_BASE}/api/v1/wallet/watch?address=${encodeURIComponent(trimmed)}`,
      { signal: controller.signal }
    );
    const json = (await res.json().catch(() => ({}))) as WatchOnlyColdWalletStats & {
      error?: string;
    };
    if (!res.ok) {
      return { error: json?.error || `HTTP ${res.status}` };
    }
    return { data: json };
  } catch (err: any) {
    return { error: err?.message || 'Network timeout fetching Mempool address' };
  } finally {
    clearTimeout(timer);
  }
}

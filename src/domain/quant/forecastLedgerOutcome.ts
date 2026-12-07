import type { SeriesMarker, Time } from 'lightweight-charts';
import type { ForecastLedgerEntry } from './quantForecastingEngine';
import type { SettledTrackRecordRow } from '../../infrastructure/api/edgeQuantClient';
import type { CandlestickData } from '../../types';

export type ForecastHorizon = '30D' | '90D';
export type ForecastOutcomeStatus = 'RUNNING' | 'HIT' | 'MISS';
export type ForecastStatusFilter = 'ALL' | ForecastOutcomeStatus;

export interface EvaluatedForecastRow {
  entry: ForecastLedgerEntry;
  dateUtc: string; // YYYY-MM-DD
  targetDateUtc: string; // dateUtc + 30d or 90d
  p15: number;
  p50: number;
  p85: number;
  entryPrice: number;
  realizedPrice: number | null; // settled close on/after targetDateUtc
  mtmPrice: number | null; // latest observed price
  mtmInBand: boolean;
  status: ForecastOutcomeStatus;
  isMatured: boolean;
}

export interface ForecastOutcomeSummary {
  horizon: ForecastHorizon;
  total: number;
  maturedCount: number;
  hitCount: number;
  missCount: number;
  runningCount: number;
  hitRatePct: number | null; // Strictly null when maturedCount === 0 (never fabricated)
  mtmInBandCount: number;
  mtmInBandPct: number;
}

export interface ForecastChartPoint {
  time: string;
  value: number;
}

export interface ForecastChartSeriesPayload {
  p85Data: ForecastChartPoint[];
  p15Data: ForecastChartPoint[];
  actualPriceData: ForecastChartPoint[];
  markers: SeriesMarker<Time>[];
  lookupByDate: Record<
    string,
    {
      actualPrice?: number;
      p15?: number;
      p50?: number;
      p85?: number;
      status?: ForecastOutcomeStatus;
    }
  >;
}

function addDaysIso(dateIso: string, days: number): string {
  const ts = Date.parse(`${dateIso}T00:00:00Z`);
  if (!Number.isFinite(ts)) return dateIso;
  return new Date(ts + days * 86400_000).toISOString().slice(0, 10);
}

/**
 * Evaluates each cryptographic ledger entry against D1 track-record settlements
 * and daily candle closes for the selected horizon (`30D` or `90D`).
 */
export function evaluateForecastLedgerOutcomes(
  entries: ForecastLedgerEntry[],
  trackRecordRows: SettledTrackRecordRow[] | null | undefined,
  candles: CandlestickData[],
  horizon: ForecastHorizon,
  fallbackSpotUsd?: number
): { rows: EvaluatedForecastRow[]; summary: ForecastOutcomeSummary } {
  const horizonDays = horizon === '90D' ? 90 : 30;

  const sortedCandles = [...(candles || [])]
    .filter((c) => c?.time && Number.isFinite(c.close) && c.close > 0)
    .map((c) => ({ time: c.time.slice(0, 10), close: c.close }))
    .sort((a, b) => a.time.localeCompare(b.time));

  const latestCandleClose =
    sortedCandles.length > 0
      ? sortedCandles[sortedCandles.length - 1].close
      : typeof fallbackSpotUsd === 'number' && fallbackSpotUsd > 0
      ? fallbackSpotUsd
      : null;

  const findOnOrAfterCandle = (targetIso: string): number | null => {
    for (const c of sortedCandles) {
      if (c.time >= targetIso) return c.close;
    }
    return null;
  };

  const trackByHash = new Map<string, SettledTrackRecordRow>();
  const trackByDate = new Map<string, SettledTrackRecordRow>();
  for (const row of trackRecordRows || []) {
    if (row.entryHash) trackByHash.set(row.entryHash, row);
    if (row.dateUtc) trackByDate.set(row.dateUtc.slice(0, 10), row);
  }

  const rows: EvaluatedForecastRow[] = (entries || []).map((entry) => {
    const dateUtc = entry.timestampUtc.slice(0, 10);
    const targetDateUtc = addDaysIso(dateUtc, horizonDays);
    const band = horizon === '90D' ? entry.quantiles90D : entry.quantiles30D;
    const tr = trackByHash.get(entry.entryHash) ?? trackByDate.get(dateUtc);

    const settledPriceFromTr =
      horizon === '90D' ? tr?.settled90dPrice ?? null : tr?.settled30dPrice ?? null;
    const inBandFromTr =
      horizon === '90D' ? tr?.in90dP15P85 ?? null : tr?.in30dP15P85 ?? null;

    const settledPrice =
      settledPriceFromTr != null && settledPriceFromTr > 0
        ? settledPriceFromTr
        : findOnOrAfterCandle(targetDateUtc);

    const mtmPrice = tr?.mtmPrice ?? latestCandleClose;
    const mtmInBand =
      mtmPrice != null ? mtmPrice >= band.p15 && mtmPrice <= band.p85 : false;

    let status: ForecastOutcomeStatus = 'RUNNING';
    let isMatured = false;

    if (settledPrice != null && settledPrice > 0) {
      isMatured = true;
      const inBand =
        inBandFromTr !== null
          ? inBandFromTr
          : settledPrice >= band.p15 && settledPrice <= band.p85;
      status = inBand ? 'HIT' : 'MISS';
    }

    return {
      entry,
      dateUtc,
      targetDateUtc,
      p15: band.p15,
      p50: band.p50,
      p85: band.p85,
      entryPrice: entry.currentPrice,
      realizedPrice: settledPrice,
      mtmPrice,
      mtmInBand,
      status,
      isMatured,
    };
  });

  const matured = rows.filter((r) => r.isMatured);
  const hitCount = matured.filter((r) => r.status === 'HIT').length;
  const missCount = matured.filter((r) => r.status === 'MISS').length;
  const runningCount = rows.length - matured.length;
  const mtmInBandCount = rows.filter((r) => r.mtmInBand).length;

  return {
    rows,
    summary: {
      horizon,
      total: rows.length,
      maturedCount: matured.length,
      hitCount,
      missCount,
      runningCount,
      hitRatePct:
        matured.length > 0 ? Number(((hitCount / matured.length) * 100).toFixed(1)) : null,
      mtmInBandCount,
      mtmInBandPct:
        rows.length > 0 ? Number(((mtmInBandCount / rows.length) * 100).toFixed(1)) : 0,
    },
  };
}

/**
 * Instant client-side filter for the immutable SHA-256 ledger table.
 */
export function filterEvaluatedForecastRows(
  rows: EvaluatedForecastRow[],
  statusFilter: ForecastStatusFilter,
  query: string
): EvaluatedForecastRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (statusFilter !== 'ALL' && row.status !== statusFilter) {
      return false;
    }
    if (!q) return true;
    const dateMatch = row.dateUtc.toLowerCase().includes(q) || row.entry.timestampUtc.toLowerCase().includes(q);
    const hashMatch = row.entry.entryHash.toLowerCase().includes(q);
    return dateMatch || hashMatch;
  });
}

/**
 * Builds strictly sorted ascending series data (`P85`, `P15`, Actual BTC Price)
 * and matured `Hit` / `Miss` markers for TradingView Lightweight Charts.
 */
export function buildForecastChartSeriesData(
  evaluatedRows: EvaluatedForecastRow[],
  candles: CandlestickData[],
  liveSpotUsd?: number
): ForecastChartSeriesPayload {
  const p85ByDate = new Map<string, number>();
  const p15ByDate = new Map<string, number>();
  const actualByDate = new Map<string, number>();
  const lookupByDate: ForecastChartSeriesPayload['lookupByDate'] = {};

  // Include recent 90 days of actual daily BTC closes for historical context
  const recentCandles = [...(candles || [])]
    .filter((c) => c?.time && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.time.localeCompare(b.time))
    .slice(-120);

  for (const c of recentCandles) {
    const t = c.time.slice(0, 10);
    const px = Math.round(c.close);
    actualByDate.set(t, px);
    lookupByDate[t] = { ...(lookupByDate[t] || {}), actualPrice: px };
  }

  if (typeof liveSpotUsd === 'number' && Number.isFinite(liveSpotUsd) && liveSpotUsd > 1000 && recentCandles.length > 0) {
    const lastT = recentCandles[recentCandles.length - 1].time.slice(0, 10);
    const px = Math.round(liveSpotUsd);
    actualByDate.set(lastT, px);
    lookupByDate[lastT] = { ...(lookupByDate[lastT] || {}), actualPrice: px };
  }

  // Deduplicate markers by time ascending
  const markerByDate = new Map<string, SeriesMarker<Time>>();

  for (const row of evaluatedRows) {
    // Also ensure anchor date spot price exists in actual line
    if (!actualByDate.has(row.dateUtc) && row.entryPrice > 0) {
      actualByDate.set(row.dateUtc, Math.round(row.entryPrice));
      lookupByDate[row.dateUtc] = {
        ...(lookupByDate[row.dateUtc] || {}),
        actualPrice: Math.round(row.entryPrice),
      };
    }

    // Target forecast maturity date hosts the [P15-P85] corridor and outcome marker
    const tTarget = row.targetDateUtc;
    p85ByDate.set(tTarget, Math.round(row.p85));
    p15ByDate.set(tTarget, Math.round(row.p15));
    lookupByDate[tTarget] = {
      ...(lookupByDate[tTarget] || {}),
      p15: Math.round(row.p15),
      p50: Math.round(row.p50),
      p85: Math.round(row.p85),
      status: row.status,
    };

    if (row.isMatured && row.realizedPrice != null) {
      const realized = Math.round(row.realizedPrice);
      actualByDate.set(tTarget, realized);
      lookupByDate[tTarget] = {
        ...(lookupByDate[tTarget] || {}),
        actualPrice: realized,
      };
      const isHit = row.status === 'HIT';
      markerByDate.set(tTarget, {
        time: tTarget as Time,
        position: isHit ? 'belowBar' : 'aboveBar',
        color: isHit ? '#10b981' : '#f43f5e',
        shape: 'circle',
        text: isHit ? 'Hit' : 'Miss',
      });
    }
  }

  const sortMap = (map: Map<string, number>): ForecastChartPoint[] =>
    Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([time, value]) => ({ time, value }));

  const markers = Array.from(markerByDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, m]) => m);

  return {
    p85Data: sortMap(p85ByDate),
    p15Data: sortMap(p15ByDate),
    actualPriceData: sortMap(actualByDate),
    markers,
    lookupByDate,
  };
}

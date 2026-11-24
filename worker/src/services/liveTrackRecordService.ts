import type { EdgeForecastLedgerEntry, QuantileBand } from './forecastLedgerService';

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
  quantiles30D: QuantileBand;
  quantiles90D: QuantileBand;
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
  version: 'v5.3.0-live-proof-of-alpha';
  settlementPolicy: 'read_only_non_mutating_sha256_preserved';
  summary: LiveTrackRecordSummary;
  signalPerformance: SignalTierPerformance[];
  rows: SettledTrackRecordRow[];
  bearTrapEvents: BearTrapTrackRow[];
}

export interface DailyCloseInput {
  date: string;
  close_price: number;
}

export interface ShockEventInput {
  id?: number;
  timestamp: number;
  category?: string | null;
  headline: string;
  btc_price_at_event: number;
  pct_change_1h: number;
  is_bear_trap: number;
}

const MS_PER_DAY = 86_400_000;

function parseUtcDateMs(dateUtc: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateUtc || '').trim().slice(0, 10));
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDaysUtc(dateUtc: string, days: number): string {
  const ms = parseUtcDateMs(dateUtc);
  if (ms === null) return dateUtc;
  return new Date(ms + days * MS_PER_DAY).toISOString().slice(0, 10);
}

export function diffDaysUtc(fromDateUtc: string, toDateUtc: string): number {
  const fromMs = parseUtcDateMs(fromDateUtc);
  const toMs = parseUtcDateMs(toDateUtc);
  if (fromMs === null || toMs === null) return 0;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function round1(n: number): number {
  return Number(n.toFixed(1));
}

function pctReturn(entryPrice: number, exitPrice: number): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0) {
    return 0;
  }
  return round2(((exitPrice - entryPrice) / entryPrice) * 100);
}

function classifySignalTier(confluenceScore: number): TrackRecordSignalTier {
  if (confluenceScore >= 80) return 'STRONG_BUY';
  if (confluenceScore >= 60) return 'VALUE_DCA';
  if (confluenceScore >= 40) return 'STANDARD_DCA';
  return 'HODL_OR_EXIT';
}

function avgOrNull(values: number[]): number | null {
  if (values.length === 0) return null;
  return round2(values.reduce((acc, v) => acc + v, 0) / values.length);
}

function pctHitRate(hits: boolean[]): number | null {
  if (hits.length === 0) return null;
  const trueCount = hits.filter(Boolean).length;
  return round1((trueCount / hits.length) * 100);
}

function resolveSettledPrice(
  targetDateUtc: string,
  todayUtc: string,
  priceByDate: Map<string, number>,
  liveSpotUsd: number
): { price: number; settledDateUtc: string } | null {
  // Zero look-ahead guarantee: never settle a horizon that hasn't matured yet
  if (targetDateUtc > todayUtc) return null;

  const exact = priceByDate.get(targetDateUtc);
  if (exact && Number.isFinite(exact) && exact > 1000) {
    return { price: round2(exact), settledDateUtc: targetDateUtc };
  }

  // Tolerate up to +3 calendar days forward if an intermediate daily snapshot was missing
  for (let offset = 1; offset <= 3; offset++) {
    const candidateDate = addDaysUtc(targetDateUtc, offset);
    if (candidateDate > todayUtc) break;
    const val = priceByDate.get(candidateDate);
    if (val && Number.isFinite(val) && val > 1000) {
      return { price: round2(val), settledDateUtc: candidateDate };
    }
  }

  // If maturing right on todayUtc and daily close isn't written yet, settle against live Spot
  if (targetDateUtc === todayUtc && Number.isFinite(liveSpotUsd) && liveSpotUsd > 1000) {
    return { price: round2(liveSpotUsd), settledDateUtc: todayUtc };
  }

  // Fallback for minor gap when todayUtc is 1 day after targetDateUtc and no intermediate close exists
  if (diffDaysUtc(targetDateUtc, todayUtc) <= 2 && Number.isFinite(liveSpotUsd) && liveSpotUsd > 1000) {
    return { price: round2(liveSpotUsd), settledDateUtc: todayUtc };
  }

  return null;
}

function buildTierSummary(
  tierId: SignalTierPerformance['tierId'],
  labelVi: string,
  labelEn: string,
  ruleLabel: string,
  items: Array<{
    return7dPct: number | null;
    return30dPct: number | null;
    mtmReturnPct: number;
  }>
): SignalTierPerformance {
  const r7 = items.map((x) => x.return7dPct).filter((v): v is number => v !== null);
  const r30 = items.map((x) => x.return30dPct).filter((v): v is number => v !== null);
  const mtm = items.map((x) => x.mtmReturnPct);

  return {
    tierId,
    labelVi,
    labelEn,
    ruleLabel,
    totalSignals: items.length,
    settled7dCount: r7.length,
    avgReturn7dPct: avgOrNull(r7),
    winRate7dPct: pctHitRate(r7.map((v) => v > 0)),
    settled30dCount: r30.length,
    avgReturn30dPct: avgOrNull(r30),
    winRate30dPct: pctHitRate(r30.map((v) => v > 0)),
    avgMtmReturnPct: avgOrNull(mtm),
    mtmWinRatePct: pctHitRate(mtm.map((v) => v > 0)),
  };
}

/**
 * Computes pure, read-only Live Proof-of-Alpha settlements (T+7D, T+30D, T+90D & live MTM)
 * without ever mutating sealed `forecast_ledger` rows or altering SHA-256 / OpenTimestamps proofs.
 */
export function computeLiveTrackRecord(params: {
  entriesAsc: EdgeForecastLedgerEntry[];
  dailyMetrics: DailyCloseInput[];
  shockEvents?: ShockEventInput[];
  liveSpotUsd: number;
  todayUtc?: string;
}): LiveTrackRecordBundle {
  const sortedAsc = [...(params.entriesAsc || [])].sort((a, b) => a.index - b.index);
  const latestEntryDate = sortedAsc.length > 0 ? (sortedAsc[sortedAsc.length - 1].dateUtc || sortedAsc[sortedAsc.length - 1].timestampUtc.slice(0, 10)) : null;
  const fallbackToday = new Date().toISOString().slice(0, 10);
  const todayUtc =
    params.todayUtc && /^\d{4}-\d{2}-\d{2}$/.test(params.todayUtc)
      ? params.todayUtc
      : latestEntryDate && latestEntryDate > fallbackToday
      ? latestEntryDate
      : fallbackToday;

  const fallbackSpot =
    sortedAsc.length > 0 ? sortedAsc[sortedAsc.length - 1].currentPrice : 65000;
  const liveSpotUsd =
    Number.isFinite(params.liveSpotUsd) && params.liveSpotUsd > 1000
      ? round2(params.liveSpotUsd)
      : round2(fallbackSpot);

  // Build unified UTC close map: sealed ledger first, then authoritative daily_metrics close_price
  const priceByDate = new Map<string, number>();
  for (const entry of sortedAsc) {
    const d = (entry.dateUtc || entry.timestampUtc || '').slice(0, 10);
    if (d && Number.isFinite(entry.currentPrice) && entry.currentPrice > 1000) {
      priceByDate.set(d, entry.currentPrice);
    }
  }
  for (const row of params.dailyMetrics || []) {
    const d = (row.date || '').slice(0, 10);
    if (d && Number.isFinite(row.close_price) && row.close_price > 1000) {
      priceByDate.set(d, row.close_price);
    }
  }
  if (!priceByDate.has(todayUtc) && liveSpotUsd > 1000) {
    priceByDate.set(todayUtc, liveSpotUsd);
  }

  const rowsAsc: SettledTrackRecordRow[] = [];
  for (const entry of sortedAsc) {
    const dateUtc = (entry.dateUtc || entry.timestampUtc || '').slice(0, 10);
    const daysElapsed = Math.max(0, diffDaysUtc(dateUtc, todayUtc));
    const q30 = entry.quantiles30D;
    const q90 = entry.quantiles90D;

    const target7d = addDaysUtc(dateUtc, 7);
    const target30d = addDaysUtc(dateUtc, 30);
    const target90d = addDaysUtc(dateUtc, 90);

    const s7 = daysElapsed >= 7 ? resolveSettledPrice(target7d, todayUtc, priceByDate, liveSpotUsd) : null;
    const s30 = daysElapsed >= 30 ? resolveSettledPrice(target30d, todayUtc, priceByDate, liveSpotUsd) : null;
    const s90 = daysElapsed >= 90 ? resolveSettledPrice(target90d, todayUtc, priceByDate, liveSpotUsd) : null;

    const return7dPct = s7 ? pctReturn(entry.currentPrice, s7.price) : null;
    const in30dP15P85At7d = s7 ? s7.price >= q30.p15 && s7.price <= q30.p85 : null;
    const in30dP5P95At7d = s7 ? s7.price >= q30.p5 && s7.price <= q30.p95 : null;

    const return30dPct = s30 ? pctReturn(entry.currentPrice, s30.price) : null;
    const in30dP15P85 = s30 ? s30.price >= q30.p15 && s30.price <= q30.p85 : null;
    const in30dP5P95 = s30 ? s30.price >= q30.p5 && s30.price <= q30.p95 : null;
    const realizedDd15At30d = return30dPct !== null ? return30dPct <= -15 : null;

    const return90dPct = s90 ? pctReturn(entry.currentPrice, s90.price) : null;
    const in90dP15P85 = s90 ? s90.price >= q90.p15 && s90.price <= q90.p85 : null;
    const in90dP5P95 = s90 ? s90.price >= q90.p5 && s90.price <= q90.p95 : null;

    const mtmReturnPct = pctReturn(entry.currentPrice, liveSpotUsd);
    const in30dP15P85Mtm = liveSpotUsd >= q30.p15 && liveSpotUsd <= q30.p85;
    const in30dP5P95Mtm = liveSpotUsd >= q30.p5 && liveSpotUsd <= q30.p95;
    const mtmStatus: SettledTrackRecordRow['mtmStatus'] = in30dP15P85Mtm
      ? 'IN_CORE_BAND'
      : in30dP5P95Mtm
      ? 'IN_TAIL_BAND'
      : 'OUTSIDE_90_BAND';

    rowsAsc.push({
      index: entry.index,
      dateUtc,
      timestampUtc: entry.timestampUtc,
      entryHash: entry.entryHash,
      entryPrice: round2(entry.currentPrice),
      dvol: round2(entry.dvol),
      confluenceScore: round1(entry.confluenceScore),
      signalTier: classifySignalTier(entry.confluenceScore),
      quantiles30D: q30,
      quantiles90D: q90,
      daysElapsed,
      daysRemaining7d: Math.max(0, 7 - daysElapsed),
      daysRemaining30d: Math.max(0, 30 - daysElapsed),
      daysRemaining90d: Math.max(0, 90 - daysElapsed),
      settled7dDateUtc: s7?.settledDateUtc ?? null,
      settled7dPrice: s7?.price ?? null,
      return7dPct,
      in30dP15P85At7d,
      in30dP5P95At7d,
      settled30dDateUtc: s30?.settledDateUtc ?? null,
      settled30dPrice: s30?.price ?? null,
      return30dPct,
      in30dP15P85,
      in30dP5P95,
      realizedDd15At30d,
      settled90dDateUtc: s90?.settledDateUtc ?? null,
      settled90dPrice: s90?.price ?? null,
      return90dPct,
      in90dP15P85,
      in90dP5P95,
      mtmPrice: liveSpotUsd,
      mtmReturnPct,
      in30dP15P85Mtm,
      in30dP5P95Mtm,
      mtmStatus,
    });
  }

  // Evaluate Bear-Trap shock alerts
  const bearTrapEvents: BearTrapTrackRow[] = (params.shockEvents || [])
    .filter((ev) => ev.is_bear_trap === 1 && Number.isFinite(ev.btc_price_at_event) && ev.btc_price_at_event > 1000)
    .map((ev, idx) => {
      const tsIso = new Date(ev.timestamp).toISOString();
      const dateUtc = tsIso.slice(0, 10);
      const daysElapsed = Math.max(0, diffDaysUtc(dateUtc, todayUtc));
      const s7 = daysElapsed >= 7 ? resolveSettledPrice(addDaysUtc(dateUtc, 7), todayUtc, priceByDate, liveSpotUsd) : null;
      const s30 = daysElapsed >= 30 ? resolveSettledPrice(addDaysUtc(dateUtc, 30), todayUtc, priceByDate, liveSpotUsd) : null;
      return {
        id: ev.id ?? idx + 1,
        dateUtc,
        timestampUtc: tsIso,
        category: ev.category || 'ONCHAIN',
        headline: ev.headline,
        entryPrice: round2(ev.btc_price_at_event),
        pctChange1h: round2(ev.pct_change_1h),
        daysElapsed,
        settled7dPrice: s7?.price ?? null,
        return7dPct: s7 ? pctReturn(ev.btc_price_at_event, s7.price) : null,
        settled30dPrice: s30?.price ?? null,
        return30dPct: s30 ? pctReturn(ev.btc_price_at_event, s30.price) : null,
        mtmReturnPct: pctReturn(ev.btc_price_at_event, liveSpotUsd),
      };
    });

  // Aggregate summary statistics
  const settled7Rows = rowsAsc.filter((r) => r.return7dPct !== null);
  const settled30Rows = rowsAsc.filter((r) => r.return30dPct !== null);
  const settled90Rows = rowsAsc.filter((r) => r.return90dPct !== null);

  const pending30Row = rowsAsc.find((r) => r.return30dPct === null) ?? null;
  const pending90Row = rowsAsc.find((r) => r.return90dPct === null) ?? null;

  const summary: LiveTrackRecordSummary = {
    totalSealedEntries: rowsAsc.length,
    firstSealedDateUtc: rowsAsc.length > 0 ? rowsAsc[0].dateUtc : null,
    latestSealedDateUtc: rowsAsc.length > 0 ? rowsAsc[rowsAsc.length - 1].dateUtc : null,
    liveSpotUsd,
    asOfDateUtc: todayUtc,
    settled7dCount: settled7Rows.length,
    positiveReturn7dCount: settled7Rows.filter((r) => (r.return7dPct ?? 0) > 0).length,
    avgReturn7dPct: avgOrNull(settled7Rows.map((r) => r.return7dPct as number)),
    hitRate7dInP15P85Pct: pctHitRate(
      settled7Rows.map((r) => Boolean(r.in30dP15P85At7d))
    ),
    hitRate7dInP5P95Pct: pctHitRate(
      settled7Rows.map((r) => Boolean(r.in30dP5P95At7d))
    ),
    settled30dCount: settled30Rows.length,
    avgReturn30dPct: avgOrNull(settled30Rows.map((r) => r.return30dPct as number)),
    hitRate30dInP15P85Pct: pctHitRate(settled30Rows.map((r) => Boolean(r.in30dP15P85))),
    hitRate30dInP5P95Pct: pctHitRate(settled30Rows.map((r) => Boolean(r.in30dP5P95))),
    next30dSettlementDateUtc: pending30Row ? addDaysUtc(pending30Row.dateUtc, 30) : null,
    daysUntilNext30dSettlement: pending30Row ? pending30Row.daysRemaining30d : null,
    settled90dCount: settled90Rows.length,
    avgReturn90dPct: avgOrNull(settled90Rows.map((r) => r.return90dPct as number)),
    hitRate90dInP15P85Pct: pctHitRate(settled90Rows.map((r) => Boolean(r.in90dP15P85))),
    hitRate90dInP5P95Pct: pctHitRate(settled90Rows.map((r) => Boolean(r.in90dP5P95))),
    next90dSettlementDateUtc: pending90Row ? addDaysUtc(pending90Row.dateUtc, 90) : null,
    daysUntilNext90dSettlement: pending90Row ? pending90Row.daysRemaining90d : null,
    mtmEvaluatedCount: rowsAsc.length,
    mtmInP15P85Pct: pctHitRate(rowsAsc.map((r) => r.in30dP15P85Mtm)),
    mtmInP5P95Pct: pctHitRate(rowsAsc.map((r) => r.in30dP5P95Mtm)),
    avgMtmReturnPct: avgOrNull(rowsAsc.map((r) => r.mtmReturnPct)),
  };

  const signalPerformance: SignalTierPerformance[] = [
    buildTierSummary(
      'ALL_ACCUMULATION',
      'Toàn bộ tín hiệu Mua Gom',
      'All Accumulation Signals',
      'Score ≥ 60',
      rowsAsc.filter((r) => r.confluenceScore >= 60)
    ),
    buildTierSummary(
      'STRONG_BUY',
      'Tích Lũy Mạnh (Cực Rẻ)',
      'Strong Buy / Deep Value',
      'Score ≥ 80',
      rowsAsc.filter((r) => r.confluenceScore >= 80)
    ),
    buildTierSummary(
      'VALUE_DCA',
      'Mua Gom Giá Trị (Value DCA)',
      'Value DCA Zone',
      'Score 60–79',
      rowsAsc.filter((r) => r.confluenceScore >= 60 && r.confluenceScore < 80)
    ),
    buildTierSummary(
      'BEAR_TRAP',
      'Cảnh Báo Bẫy Giảm (Bear-Trap)',
      'Bear-Trap Flush Alerts',
      'is_bear_trap = 1',
      bearTrapEvents
    ),
  ];

  return {
    version: 'v5.3.0-live-proof-of-alpha',
    settlementPolicy: 'read_only_non_mutating_sha256_preserved',
    summary,
    signalPerformance,
    rows: [...rowsAsc].reverse(),
    bearTrapEvents,
  };
}

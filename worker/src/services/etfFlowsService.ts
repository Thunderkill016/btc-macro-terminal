import { etfMonth } from '../../../src/domain/quant/dataContractGuards';
import { readD1EdgeCache, writeD1EdgeCache } from '../core/edgeCache';
export const ETF_HISTORY_ACCUM_KEY = 'etf_history_accum_v1';

export function mergeEtfDailyHistory(
  existingRows: LiveEtfDailyRow[] | null | undefined,
  incomingRows: LiveEtfDailyRow[] | null | undefined,
  maxRows = 260
): LiveEtfDailyRow[] {
  const byDate = new Map<string, LiveEtfDailyRow>();
  for (const r of existingRows || []) {
    if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.dateIso)) byDate.set(r.dateIso, r);
  }
  for (const r of incomingRows || []) {
    if (r && /^\d{4}-\d{2}-\d{2}$/.test(r.dateIso)) byDate.set(r.dateIso, r);
  }
  return [...byDate.values()]
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
    .slice(-Math.max(1, maxRows));
}

export async function fetchHistoricalBgeometricsEtfUsdRows(
  spotFallbackUsd = 50000
): Promise<LiveEtfDailyRow[]> {
  const refSpot = Number.isFinite(spotFallbackUsd) && spotFallbackUsd > 1000 ? spotFallbackUsd : 50000;
  const startDay = new Date(Date.now() - 380 * 86_400_000).toISOString().slice(0, 10);
  const MINER_DAILY_BTC = 450;

  const [bgRaw, krakenRaw] = await Promise.all([
    fetchTextTimed(`https://bitcoin-data.com/v1/etf-flow-btc?startday=${startDay}`, 6000),
    fetchTextTimed('https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1440', 5000),
  ]);
  if (!bgRaw || bgRaw.trim().startsWith('<')) return [];

  const pxByDay = new Map<string, number>();
  if (krakenRaw && !krakenRaw.trim().startsWith('<')) {
    try {
      const kJson = JSON.parse(krakenRaw) as { result?: { XXBTZUSD?: unknown[]; XBTUSD?: unknown[] } };
      const series = kJson?.result?.XXBTZUSD || kJson?.result?.XBTUSD || [];
      for (const row of series) {
        if (!Array.isArray(row) || row.length < 5) continue;
        const tsSec = Number(row[0]);
        const close = Number(row[4]);
        if (Number.isFinite(tsSec) && tsSec > 1_500_000_000 && Number.isFinite(close) && close > 1000) {
          pxByDay.set(new Date(tsSec * 1000).toISOString().slice(0, 10), close);
        }
      }
    } catch {
      /* ignore optional kraken error */
    }
  }

  try {
    const arr = JSON.parse(bgRaw) as Array<{ d?: string; etfFlow?: string | number }>;
    return (Array.isArray(arr) ? arr : [])
      .map((x) => ({
        dateIso: String(x.d || '').slice(0, 10),
        btcFlow:
          typeof x.etfFlow === 'number' || (typeof x.etfFlow === 'string' && x.etfFlow.trim())
            ? Number(x.etfFlow)
            : NaN,
      }))
      .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.dateIso) && Number.isFinite(x.btcFlow))
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
      .map((x) => {
        const [, mm, dd] = x.dateIso.split('-');
        const px = pxByDay.get(x.dateIso) ?? refSpot;
        const usdM = Number(((x.btcFlow * px) / 1_000_000).toFixed(1));
        return {
          dateIso: x.dateIso,
          dateLabel: `${dd}/${mm}`,
          netFlowMillionsUSD: usdM,
          btcAbsorbed: Math.round(x.btcFlow),
          minerDailySupply: MINER_DAILY_BTC,
          perFundMillionsUSD: {},
        };
      });
  } catch {
    return [];
  }
}

export async function accumulateEtfHistoryInD1(
  db: D1Database | undefined,
  payload: LiveEtfFlowsPayload,
  spotPriceUsd = 50000,
  backfillFn: (spot: number) => Promise<LiveEtfDailyRow[]> = fetchHistoricalBgeometricsEtfUsdRows
): Promise<LiveEtfFlowsPayload> {
  if (!db || !payload || payload.source === 'unavailable' || !payload.dailyHistory.length) {
    return payload;
  }
  try {
    const prev = await readD1EdgeCache<LiveEtfDailyRow[]>(db, ETF_HISTORY_ACCUM_KEY);
    let merged = mergeEtfDailyHistory(prev?.data, payload.dailyHistory, 260);
    if (merged.length < 60) {
      const histRows = await backfillFn(spotPriceUsd).catch(() => [] as LiveEtfDailyRow[]);
      if (histRows.length > 0) {
        // Historical proxy goes FIRST so Farside's exact USD rows ALWAYS win on overlapping dates.
        merged = mergeEtfDailyHistory(histRows, merged, 260);
      }
    }
    await writeD1EdgeCache(db, ETF_HISTORY_ACCUM_KEY, merged);
    const anchorIso = payload.latestDateIso || merged[merged.length - 1]?.dateIso || null;
    const flow30d = anchorIso ? etfMonth(merged, anchorIso).total : payload.flow30dMillionsUSD;
    return {
      ...payload,
      flow30dMillionsUSD: flow30d,
      dailyHistory: merged,
      recent20Sessions: merged.slice(-20),
    };
  } catch {
    return payload;
  }
}
/**
 * ==============================================================================
 * Automated Live US Spot Bitcoin ETF Daily Flows Service
 * ==============================================================================
 * Fetches real daily per-fund US Spot Bitcoin ETF flows (IBIT, FBTC, GBTC, BTC,
 * BITB, ARKB, HODL, BRRR, EZBC, BTCO, BTCW, etc.) directly from open public
 * sources without anti-bot bypass:
 *  - Tier 1: Bitbo.io Public ETF Flows Table (`https://bitbo.io/treasuries/etf-flows/`)
 *  - Tier 2: BGeometrics Public BTC ETF Flow API (`https://bitcoin-data.com/v1/etf-flow-btc`)
 * Persisted in D1 `edge_json_cache` via 10-min Cron & SWR for <150ms delivery.
 */

import { fetchFarsideEtfFlows } from './farsideEtf';

export interface LiveEtfDailyRow {
  dateIso: string; // YYYY-MM-DD
  dateLabel: string; // DD/MM
  netFlowMillionsUSD: number;
  btcAbsorbed: number;
  minerDailySupply: number;
  perFundMillionsUSD: Record<string, number>;
}

export interface LiveEtfFlowsPayload {
  source: 'farside_etf_live' | 'bitbo_etf_live' | 'bgeometrics_btc_live' | 'unavailable';
  sourceLabel: string;
  fetchedAtUtc: string;
  latestDateIso: string | null;
  latestDateLabel: string | null;
  dayNetInflowMillionsUSD: number | null;
  dayBtcAbsorbed: number | null;
  absorptionMultiple: number | null;
  flow7dMillionsUSD: number | null;
  flow30dMillionsUSD: number | null;
  perFundLatestMillionsUSD: Record<string, number>;
  perFund7dMillionsUSD: Record<string, number>;
  recent20Sessions: LiveEtfDailyRow[];
  dailyHistory: LiveEtfDailyRow[];
}

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

function parseBitboDateToIso(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  // Format: "Nov 17, 2026" or "17 Nov 2026"
  const m1 = cleaned.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m1) {
    const mon = MONTH_MAP[m1[1].slice(0, 3).toLowerCase()];
    if (mon) return `${m1[3]}-${mon}-${m1[2].padStart(2, '0')}`;
  }
  const m2 = cleaned.match(/^(\d{1,2})\s+([A-Za-z]{3,9}),?\s+(\d{4})$/);
  if (m2) {
    const mon = MONTH_MAP[m2[2].slice(0, 3).toLowerCase()];
    if (mon) return `${m2[3]}-${mon}-${m2[1].padStart(2, '0')}`;
  }
  return null;
}

function parseNumericFlow(raw: string): number {
  const cleaned = raw.replace(/[$,\s]/g, '').replace(/[−–—]/g, '-');
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === 'N/A') return 0;
  // Handle accounting parentheses like (133.5) -> -133.5
  const paren = cleaned.match(/^\(([\d.]+)\)$/);
  if (paren) {
    const n = Number(paren[1]);
    return Number.isFinite(n) ? -n : 0;
  }
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Parses Bitbo.io open HTML ETF flow table into descending chronological daily rows.
 * Exported for deterministic unit testing in Vitest.
 */
export function parseBitboEtfHtml(
  html: string,
  spotPriceUsd = 65000
): Array<{
  dateIso: string;
  totalMillionsUSD: number;
  perFundMillionsUSD: Record<string, number>;
}> {
  if (!html) return [];
  const trMatches = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  if (trMatches.length < 2) return [];

  let headers: string[] = [];
  let headerRowIdx = -1;

  for (let i = 0; i < Math.min(trMatches.length, 12); i++) {
    const cells = [...trMatches[i][1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) =>
      m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    );
    const hasDate = cells.some((c) => c.toLowerCase() === 'date');
    const hasIbit = cells.some((c) => c.toUpperCase() === 'IBIT');
    if (hasDate && hasIbit) {
      headers = cells.map((c) => c.toUpperCase());
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx < 0 || headers.length < 4) return [];

  const dateCol = headers.findIndex((h) => h === 'DATE');
  const totalsCol = headers.findIndex((h) => h === 'TOTALS' || h === 'TOTAL');
  const fundCols = headers
    .map((ticker, idx) => ({ ticker, idx }))
    .filter(({ ticker, idx }) => idx !== dateCol && idx !== totalsCol && /^[A-Z0-9]{2,6}$/.test(ticker));

  const parsed: Array<{
    dateIso: string;
    totalMillionsUSD: number;
    perFundMillionsUSD: Record<string, number>;
  }> = [];

  for (let i = headerRowIdx + 1; i < Math.min(trMatches.length, headerRowIdx + 380); i++) {
    const cells = [...trMatches[i][1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((m) =>
      m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
    );
    if (cells.length < 4) continue;
    const dateIso = parseBitboDateToIso(cells[dateCol] || '');
    if (!dateIso) continue;

    const perFund: Record<string, number> = {};
    let fundSum = 0;
    for (const { ticker, idx } of fundCols) {
      const val = parseNumericFlow(cells[idx] || '0');
      perFund[ticker] = Number(val.toFixed(1));
      fundSum += val;
    }

    const explicitTotal = totalsCol >= 0 ? parseNumericFlow(cells[totalsCol] || '') : NaN;
    const totalMillionsUSD = Number(
      (Number.isFinite(explicitTotal) && Math.abs(explicitTotal) > 0.001
        ? explicitTotal
        : fundSum
      ).toFixed(1)
    );

    // Skip unsettled placeholder rows where Bitbo pre-creates today's date with all "-" (0.0) cells
    const hasAnyNonZeroFund = Object.values(perFund).some((v) => Math.abs(v) > 0.001);
    if (Math.abs(totalMillionsUSD) < 0.001 && !hasAnyNonZeroFund) {
      continue;
    }

    parsed.push({
      dateIso,
      totalMillionsUSD,
      perFundMillionsUSD: perFund,
    });
  }

  // Deduplicate by dateIso and sort descending (newest first)
  const byDate = new Map<string, (typeof parsed)[number]>();
  for (const row of parsed) {
    if (!byDate.has(row.dateIso)) byDate.set(row.dateIso, row);
  }
  const refSpot = spotPriceUsd > 1000 ? spotPriceUsd : 65000;
  void refSpot;
  return Array.from(byDate.values()).sort((a, b) => b.dateIso.localeCompare(a.dateIso));
}

async function fetchTextTimed(url: string, timeoutMs = 5500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'BTCMacroTerminal/2.1',
        Accept: 'text/html,application/json,*/*',
      },
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function computeCalendar7d30dCutoffs(latestDateIso: string): {
  cutoff7d: string;
  cutoff30d: string;
} {
  const baseTs = Date.parse(`${latestDateIso}T00:00:00Z`);
  return {
    cutoff7d: new Date(baseTs - 7 * 86_400_000).toISOString().slice(0, 10),
    cutoff30d: new Date(baseTs - 30 * 86_400_000).toISOString().slice(0, 10),
  };
}

function computeSeries7d30dFlows(
  rows: readonly LiveEtfDailyRow[],
  anchorIso: string
): { flow7d: number; flow30d: number|null } {
  const { cutoff7d } = computeCalendar7d30dCutoffs(anchorIso);
  const sumAfter = (cutoff: string) =>
    Number(
      rows
        .filter((r) => r.dateIso > cutoff && r.dateIso <= anchorIso)
        .reduce((acc, r) => acc + r.netFlowMillionsUSD, 0)
        .toFixed(1)
    );
  return { flow7d: sumAfter(cutoff7d), flow30d: etfMonth(rows,anchorIso).total };
}

export async function fetchLiveUsSpotEtfFlows(spotPriceUsd: number): Promise<LiveEtfFlowsPayload> {
  const nowIso = new Date().toISOString();
  const refSpot = Number.isFinite(spotPriceUsd) && spotPriceUsd > 1000 ? spotPriceUsd : 65000;
  const MINER_DAILY_BTC = 450;
  const startDay365 = new Date(Date.now() - 365 * 86400_000).toISOString().slice(0, 10);

  const fetchBgeometricsRows = async (): Promise<LiveEtfDailyRow[]> => {
    const bgRaw = await fetchTextTimed(
      `https://bitcoin-data.com/v1/etf-flow-btc?startday=${startDay365}`,
      6000
    );
    if (!bgRaw || bgRaw.trim().startsWith('<')) return [];
    try {
      const arr = JSON.parse(bgRaw) as Array<{ d?: string; etfFlow?: string | number }>;
      return (Array.isArray(arr) ? arr : [])
        .map((x) => ({
          dateIso: String(x.d || '').slice(0, 10),
          btcFlow: typeof x.etfFlow === 'number' || (typeof x.etfFlow === 'string' && x.etfFlow.trim())
            ? Number(x.etfFlow) : NaN,
        }))
        .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.dateIso) && Number.isFinite(x.btcFlow))
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .map((x) => {
          const [, mm, dd] = x.dateIso.split('-');
          const usdM = Number(((x.btcFlow * refSpot) / 1_000_000).toFixed(1));
          return {
            dateIso: x.dateIso,
            dateLabel: `${dd}/${mm}`,
            netFlowMillionsUSD: usdM,
            btcAbsorbed: Math.round(x.btcFlow),
            minerDailySupply: MINER_DAILY_BTC,
            perFundMillionsUSD: {},
          };
        });
    } catch {
      return [];
    }
  };

  // Tier 1: Direct Farside Investors US Spot Bitcoin ETF Flow Parser (calendar 7D / 30D rolling sums)
  const farside = await fetchFarsideEtfFlows(async () => null);
  if (farside && farside.rows.length >= 5) {
    const latest = farside.rows[farside.rows.length - 1];
    const { cutoff7d } = computeCalendar7d30dCutoffs(latest.dateIso);
    const perFund7d: Record<string, number> = {};
    for (const r of farside.rows.filter((row) => row.dateIso > cutoff7d)) {
      for (const [ticker, val] of Object.entries(r.byFundM)) {
        perFund7d[ticker] = Number(((perFund7d[ticker] || 0) + val).toFixed(1));
      }
    }

    const dayBtcAbsorbed = Math.round((latest.totalM * 1_000_000) / refSpot);
    const absorptionMultiple = Number((dayBtcAbsorbed / MINER_DAILY_BTC).toFixed(2));
    const farsideAsc: LiveEtfDailyRow[] = farside.rows.map((r) => {
      const [, mm, dd] = r.dateIso.split('-');
      return {
        dateIso: r.dateIso,
        dateLabel: `${dd}/${mm}`,
        netFlowMillionsUSD: r.totalM,
        btcAbsorbed: Math.round((r.totalM * 1_000_000) / refSpot),
        minerDailySupply: MINER_DAILY_BTC,
        perFundMillionsUSD: r.byFundM,
      };
    });
    // Keep the published USD series separate from BTC flows translated at today's spot.
    // A later fallback date must never move the window past the primary observation.
    const dailyHistory = farsideAsc;
    const recent20Sessions = dailyHistory.slice(-20);
    const [, lmm, ldd] = latest.dateIso.split('-');

    return {
      source: 'farside_etf_live',
      sourceLabel: 'Farside Investors US Spot Bitcoin ETF (Live)',
      fetchedAtUtc: nowIso,
      latestDateIso: latest.dateIso,
      latestDateLabel: `${ldd}/${lmm}/${latest.dateIso.slice(0, 4)}`,
      dayNetInflowMillionsUSD: latest.totalM,
      dayBtcAbsorbed,
      absorptionMultiple,
      flow7dMillionsUSD: farside.rolling7dNetFlowM,
      flow30dMillionsUSD: etfMonth(dailyHistory,latest.dateIso).total,
      perFundLatestMillionsUSD: latest.byFundM,
      perFund7dMillionsUSD: perFund7d,
      recent20Sessions,
      dailyHistory,
    };
  }

  // Tier 2: Bitbo.io open public per-fund daily table
  const bitboHtml = await fetchTextTimed('https://bitbo.io/treasuries/etf-flows/', 6000);
  const bitboRows = parseBitboEtfHtml(bitboHtml || '', refSpot);

  if (bitboRows.length >= 5) {
    const latest = bitboRows[0];
    const { cutoff7d } = computeCalendar7d30dCutoffs(latest.dateIso);

    const rows7d = bitboRows.filter((r) => r.dateIso > cutoff7d);

    const flow7dMillionsUSD = Number(
      rows7d.reduce((s, r) => s + r.totalMillionsUSD, 0).toFixed(1)
    );

    const perFund7d: Record<string, number> = {};
    for (const r of rows7d) {
      for (const [ticker, val] of Object.entries(r.perFundMillionsUSD)) {
        perFund7d[ticker] = Number(((perFund7d[ticker] || 0) + val).toFixed(1));
      }
    }

    const dayBtcAbsorbed = Math.round((latest.totalMillionsUSD * 1_000_000) / refSpot);
    const absorptionMultiple = Number((dayBtcAbsorbed / MINER_DAILY_BTC).toFixed(2));

    const toDailyRow = (r: (typeof bitboRows)[number]): LiveEtfDailyRow => {
      const [, mm, dd] = r.dateIso.split('-');
      return {
        dateIso: r.dateIso,
        dateLabel: `${dd}/${mm}`,
        netFlowMillionsUSD: r.totalMillionsUSD,
        btcAbsorbed: Math.round((r.totalMillionsUSD * 1_000_000) / refSpot),
        minerDailySupply: MINER_DAILY_BTC,
        perFundMillionsUSD: r.perFundMillionsUSD,
      };
    };

    const dailyHistory = [...bitboRows].reverse().map(toDailyRow);
    const recent20Sessions = dailyHistory.slice(-20);
    const [, lmm, ldd] = latest.dateIso.split('-');
    return {
      source: 'bitbo_etf_live',
      sourceLabel: 'Bitbo / Farside Public US Spot ETF Tracker (Auto-Live)',
      fetchedAtUtc: nowIso,
      latestDateIso: latest.dateIso,
      latestDateLabel: `${ldd}/${lmm}/${latest.dateIso.slice(0, 4)}`,
      dayNetInflowMillionsUSD: latest.totalMillionsUSD,
      dayBtcAbsorbed,
      absorptionMultiple,
      flow7dMillionsUSD,
      flow30dMillionsUSD: etfMonth(dailyHistory,latest.dateIso).total,
      perFundLatestMillionsUSD: latest.perFundMillionsUSD,
      perFund7dMillionsUSD: perFund7d,
      recent20Sessions,
      dailyHistory,
    };
  }

  // Tier 3: BGeometrics Public BTC ETF Flow API fallback
  const bgDailyHistory = await fetchBgeometricsRows();
  if (bgDailyHistory.length >= 5) {
    const recent20 = bgDailyHistory.slice(-20);
    const latest = recent20[recent20.length - 1];
    const { flow7d, flow30d } = computeSeries7d30dFlows(bgDailyHistory, latest.dateIso);
    return {
      source: 'bgeometrics_btc_live',
      sourceLabel: 'BGeometrics BTC ETF net flow · USD estimated at reference spot',
      fetchedAtUtc: nowIso,
      latestDateIso: latest.dateIso,
      latestDateLabel: `${latest.dateLabel}/${latest.dateIso.slice(0, 4)}`,
      dayNetInflowMillionsUSD: latest.netFlowMillionsUSD,
      dayBtcAbsorbed: latest.btcAbsorbed,
      absorptionMultiple: Number((latest.btcAbsorbed / MINER_DAILY_BTC).toFixed(2)),
      flow7dMillionsUSD: flow7d,
      flow30dMillionsUSD: flow30d,
      perFundLatestMillionsUSD: {},
      perFund7dMillionsUSD: {},
      recent20Sessions: recent20,
      dailyHistory: bgDailyHistory,
    };
  }

  return {
    source: 'unavailable',
    sourceLabel: 'Fallback Benchmark (Upstream ETF feed unreachable)',
    fetchedAtUtc: nowIso,
    latestDateIso: null,
    latestDateLabel: null,
    dayNetInflowMillionsUSD: null,
    dayBtcAbsorbed: null,
    absorptionMultiple: null,
    flow7dMillionsUSD: null,
    flow30dMillionsUSD: null,
    perFundLatestMillionsUSD: {},
    perFund7dMillionsUSD: {},
    recent20Sessions: [],
    dailyHistory: [],
  };
}

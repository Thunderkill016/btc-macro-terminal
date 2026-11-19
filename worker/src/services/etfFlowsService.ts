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

export interface LiveEtfDailyRow {
  dateIso: string; // YYYY-MM-DD
  dateLabel: string; // DD/MM
  netFlowMillionsUSD: number;
  btcAbsorbed: number;
  minerDailySupply: number;
  perFundMillionsUSD: Record<string, number>;
}

export interface LiveEtfFlowsPayload {
  source: 'bitbo_etf_live' | 'bgeometrics_btc_live' | 'unavailable';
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

  for (let i = headerRowIdx + 1; i < Math.min(trMatches.length, headerRowIdx + 65); i++) {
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

export async function fetchLiveUsSpotEtfFlows(spotPriceUsd: number): Promise<LiveEtfFlowsPayload> {
  const nowIso = new Date().toISOString();
  const refSpot = Number.isFinite(spotPriceUsd) && spotPriceUsd > 1000 ? spotPriceUsd : 65000;
  const MINER_DAILY_BTC = 450;

  // Tier 1: Bitbo.io open public per-fund daily table
  const bitboHtml = await fetchTextTimed('https://bitbo.io/treasuries/etf-flows/', 6000);
  const bitboRows = parseBitboEtfHtml(bitboHtml || '', refSpot);

  if (bitboRows.length >= 5) {
    const latest = bitboRows[0];
    const last5TradingDays = bitboRows.slice(0, 5); // ~7 calendar days = 5 US trading sessions
    const last21TradingDays = bitboRows.slice(0, 21); // ~30 calendar days = 21 US trading sessions
    const last20Asc = [...bitboRows.slice(0, 20)].reverse();

    const flow7dMillionsUSD = Number(
      last5TradingDays.reduce((s, r) => s + r.totalMillionsUSD, 0).toFixed(1)
    );
    const flow30dMillionsUSD = Number(
      last21TradingDays.reduce((s, r) => s + r.totalMillionsUSD, 0).toFixed(1)
    );

    const perFund7d: Record<string, number> = {};
    for (const r of last5TradingDays) {
      for (const [ticker, val] of Object.entries(r.perFundMillionsUSD)) {
        perFund7d[ticker] = Number(((perFund7d[ticker] || 0) + val).toFixed(1));
      }
    }

    const dayBtcAbsorbed = Math.round((latest.totalMillionsUSD * 1_000_000) / refSpot);
    const absorptionMultiple = Number((dayBtcAbsorbed / MINER_DAILY_BTC).toFixed(2));

    const recent20Sessions: LiveEtfDailyRow[] = last20Asc.map((r) => {
      const [, mm, dd] = r.dateIso.split('-');
      return {
        dateIso: r.dateIso,
        dateLabel: `${dd}/${mm}`,
        netFlowMillionsUSD: r.totalMillionsUSD,
        btcAbsorbed: Math.round((r.totalMillionsUSD * 1_000_000) / refSpot),
        minerDailySupply: MINER_DAILY_BTC,
        perFundMillionsUSD: r.perFundMillionsUSD,
      };
    });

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
      flow30dMillionsUSD,
      perFundLatestMillionsUSD: latest.perFundMillionsUSD,
      perFund7dMillionsUSD: perFund7d,
      recent20Sessions,
    };
  }

  // Tier 2: BGeometrics Public BTC ETF Flow API fallback
  const startDay = new Date(Date.now() - 45 * 86400_000).toISOString().slice(0, 10);
  const bgRaw = await fetchTextTimed(
    `https://bitcoin-data.com/v1/etf-flow-btc?startday=${startDay}`,
    4500
  );
  if (bgRaw) {
    try {
      const arr = JSON.parse(bgRaw) as Array<{ d?: string; etfFlow?: string | number }>;
      const valid = (Array.isArray(arr) ? arr : [])
        .map((x) => ({
          dateIso: String(x.d || '').slice(0, 10),
          btcFlow: Number(x.etfFlow),
        }))
        .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.dateIso) && Number.isFinite(x.btcFlow))
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

      if (valid.length >= 5) {
        const recent20 = valid.slice(-20).map((x) => {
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
        const latest = recent20[recent20.length - 1];
        const flow7d = Number(
          recent20.slice(-5).reduce((s, r) => s + r.netFlowMillionsUSD, 0).toFixed(1)
        );
        const flow30d = Number(
          valid
            .slice(-21)
            .reduce((s, r) => s + (r.btcFlow * refSpot) / 1_000_000, 0)
            .toFixed(1)
        );
        return {
          source: 'bgeometrics_btc_live',
          sourceLabel: 'BGeometrics Public BTC ETF Netflow API (Auto-Live)',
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
        };
      }
    } catch {
      // Ignore parse errors
    }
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
  };
}

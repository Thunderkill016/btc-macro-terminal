import { etfMonth } from '../../../src/domain/quant/dataContractGuards';
export interface EtfDailyRow {
  dateIso: string; // YYYY-MM-DD
  totalM: number; // USD Millions
  byFundM: Record<string, number>;
}

export interface EtfFlowSummary {
  source: 'farside' | 'd1_lkg';
  latestDate: string;
  latestNetFlowM: number;
  rolling7dNetFlowM: number;
  rolling30dNetFlowM: number | null;
  rows: EtfDailyRow[];
}

const MONTHS: Record<string, string> = {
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

export function parseFarsideDate(raw: string): string | null {
  // Format on Farside: "04 Dec 2026"
  const m = raw.trim().match(/^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (!m) return null;
  const mm = MONTHS[m[2].toLowerCase()];
  if (!mm) return null;
  return `${m[3]}-${mm}-${m[1].padStart(2, '0')}`;
}

export function parseAccountingNumber(raw: string): number {
  const clean = raw
    .replace(/<[^>]+>/g, '')
    .replace(/[$,]/g, '')
    .trim();
  if (!clean || clean === '-' || clean === '–' || clean === '—') return 0;
  const isNeg = clean.startsWith('(') && clean.endsWith(')');
  const num = parseFloat(clean.replace(/[()]/g, ''));
  if (!Number.isFinite(num)) return 0;
  return isNeg ? -num : num;
}

function hasExplicitNumericValue(raw: string): boolean {
  const clean = raw
    .replace(/<[^>]+>/g, '')
    .replace(/[$,\s()]/g, '')
    .trim();
  return /\d/.test(clean);
}

export function parseFarsideHtml(html: string): EtfDailyRow[] {
  if (!html) return [];
  const tableMatch =
    html.match(/<table[^>]*class="[^"]*etf[^"]*"[^>]*>([\s\S]*?)<\/table>/i) ??
    html.match(/<table[^>]*>([\s\S]*?)<\/table>/i);
  if (!tableMatch) return [];

  const trMatches = [...tableMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  let headers: string[] = [];
  const rows: EtfDailyRow[] = [];

  for (const tr of trMatches) {
    const cells = [...tr[1].matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) =>
      c[1].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim()
    );
    if (cells.length < 3) continue;

    // Header row contains Date + fund tickers (IBIT, FBTC, ..., Total)
    if (cells[0].toLowerCase() === 'date' || cells.some((c) => c.toUpperCase() === 'IBIT')) {
      headers = cells;
      continue;
    }

    const dateIso = parseFarsideDate(cells[0]);
    if (!dateIso || headers.length === 0) continue;

    const byFundM: Record<string, number> = {};
    let totalM = 0;
    let totalExplicit = false;
    let anyNumericCell = false;

    for (let i = 1; i < Math.min(cells.length, headers.length); i++) {
      const key = headers[i].trim();
      const rawCell = cells[i];
      if (hasExplicitNumericValue(rawCell)) anyNumericCell = true;
      const val = parseAccountingNumber(rawCell);
      if (key.toLowerCase() === 'total' || key.toLowerCase() === 'totals') {
        totalM = Number(val.toFixed(1));
        totalExplicit = hasExplicitNumericValue(rawCell);
      } else if (key) {
        byFundM[key.toUpperCase()] = Number(val.toFixed(1));
      }
    }

    // Skip unsettled placeholder rows where every cell is "-" OR explicit zeros with no non-zero flow
    // (Farside pre-populates today's date with 0s before U.S. ETF issuers report; missing != 0)
    const hasAnyNonZeroFlow =
      Math.abs(totalM) > 0.001 || Object.values(byFundM).some((v) => Math.abs(v) > 0.001);
    if (!anyNumericCell || !hasAnyNonZeroFlow) continue;

    if (!totalExplicit) {
      totalM = Number(
        Object.values(byFundM)
          .reduce((acc, v) => acc + v, 0)
          .toFixed(1)
      );
    }

    rows.push({ dateIso, totalM, byFundM });
  }

  return rows.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
}

export async function fetchFarsideEtfFlows(
  d1Fallback: () => Promise<EtfFlowSummary | null>
): Promise<EtfFlowSummary | null> {
  try {
    const res = await fetch('https://farside.co.uk/btc/', {
      signal: AbortSignal.timeout(6_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BTCQuantBot/6.0)' },
    });
    if (!res.ok) throw new Error(`Farside HTTP ${res.status}`);
    const rows = parseFarsideHtml(await res.text());
    if (rows.length < 5) throw new Error('Farside empty parse');

    const latest = rows[rows.length - 1];
    const cutoff7d = new Date(Date.parse(`${latest.dateIso}T00:00:00Z`) - 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const month = etfMonth(rows.map(r=>({dateIso:r.dateIso,netFlowMillionsUSD:r.totalM})),latest.dateIso);

    const sumSince = (cutoff: string) =>
      Number(
        rows
          .filter((r) => r.dateIso > cutoff)
          .reduce((acc, r) => acc + r.totalM, 0)
          .toFixed(1)
      );

    return {
      source: 'farside',
      latestDate: latest.dateIso,
      latestNetFlowM: latest.totalM,
      rolling7dNetFlowM: sumSince(cutoff7d),
      rolling30dNetFlowM: month.total,
      rows: rows.slice(-60),
    };
  } catch (err) {
    console.warn('[Farside ETF fallback to D1 LKG]:', String(err));
    return d1Fallback();
  }
}

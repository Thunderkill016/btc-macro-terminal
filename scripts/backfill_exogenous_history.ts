/**
 * ==============================================================================
 * v4.2 — Real Historical Point-in-Time Exogenous Data Backfill Script ($0/month)
 * ==============================================================================
 * Fetches 100% authentic, zero-lookahead historical daily series (2020-2026) from
 * 4 free keyless public institutional APIs:
 *   1. Deribit Public API (`get_volatility_index_data`) -> Daily BTC DVOL (2021-present)
 *   2. St. Louis Fed FRED CSV (`BAMLH0A0HYM2`, `VIXCLS`, `WALCL`, `WTREGEN`, `RRPONTSYD`)
 *      -> High-Yield Credit Spread, VIX, and True Fed Net Liquidity = WALCL - TGA - RRP
 *   3. DefiLlama Public API (`stablecoins.llama.fi/stablecoincharts/all`)
 *      -> Global Stablecoin Circulating Supply & 30D Liquidity RoC (2017-present)
 *   4. CoinMetrics Community v4 (`CapMVRVCur`) -> Daily Realized On-Chain MVRV
 *
 * Publication lag discipline (Zero Look-Ahead):
 *   - Deribit DVOL: T+0 (real-time daily close)
 *   - FRED series (HY OAS, VIX, WALCL, WTREGEN, RRPONTSYD): T+1 day lag
 *   - DefiLlama Stablecoins & CoinMetrics MVRV: T+1 day lag
 *
 * Run: `npx tsx scripts/backfill_exogenous_history.ts`
 */

import fs from 'node:fs';
import path from 'node:path';

interface DateVal {
  date: string;
  value: number;
}

export interface CompactExogenousPitTuple {
  /** YYYY-MM-DD (evaluation date T, all values strictly available_at <= T) */
  d: string;
  /** Deribit BTC DVOL close (%) */
  dv: number | null;
  /** ICE BofA US High-Yield OAS Credit Spread (%) */
  hy: number | null;
  /** CBOE VIX close */
  vx: number | null;
  /** Fed Net Liquidity 28D RoC (%) = (WALCL - TGA - RRP) 4-week change */
  nl: number | null;
  /** Global Stablecoin Supply 30D RoC (%) */
  sc: number | null;
  /** CoinMetrics On-Chain MVRV ratio */
  mv: number | null;
}

function addDays(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T00:00:00Z`);
  return new Date(ms + days * 86400_000).toISOString().slice(0, 10);
}

function parseFredCsv(csv: string): DateVal[] {
  const lines = csv.trim().split(/\r?\n/);
  const out: DateVal[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    const idx = line.indexOf(',');
    if (idx <= 0) continue;
    const d = line.slice(0, idx).trim();
    const raw = line.slice(idx + 1).trim();
    if (!raw || raw === '.') continue;
    const v = Number(raw);
    if (Number.isFinite(v)) out.push({ date: d, value: v });
  }
  return out;
}

async function fetchFredSeries(seriesId: string, startDate = '2020-01-01'): Promise<DateVal[]> {
  const url = `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${encodeURIComponent(seriesId)}&cosd=${startDate}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'BTCQuantAnalytics/4.2' } });
  if (!res.ok) throw new Error(`FRED ${seriesId} HTTP ${res.status}`);
  return parseFredCsv(await res.text());
}

async function fetchDeribitDvolAll(): Promise<DateVal[]> {
  // Deribit DVOL launched March 24, 2021; paginate in 900-day windows
  const byDate = new Map<string, number>();
  let cursorMs = Date.UTC(2021, 2, 24);
  const nowMs = Date.now();
  const stepMs = 900 * 86400_000;

  while (cursorMs < nowMs) {
    const endMs = Math.min(nowMs, cursorMs + stepMs);
    const url = `https://www.deribit.com/api/v2/public/get_volatility_index_data?currency=BTC&resolution=1D&start_timestamp=${cursorMs}&end_timestamp=${endMs}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'BTCQuantAnalytics/4.2' } });
    if (!res.ok) throw new Error(`Deribit DVOL HTTP ${res.status}`);
    const json = (await res.json()) as { result?: { data?: number[][] } };
    const rows = json.result?.data ?? [];
    for (const r of rows) {
      if (Array.isArray(r) && r.length >= 5 && Number.isFinite(r[0]) && Number.isFinite(r[4])) {
        const iso = new Date(r[0]).toISOString().slice(0, 10);
        byDate.set(iso, Number(r[4].toFixed(2)));
      }
    }
    cursorMs = endMs + 86400_000;
  }

  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value }));
}

async function fetchDefiLlamaStablecoins(): Promise<DateVal[]> {
  const res = await fetch('https://stablecoins.llama.fi/stablecoincharts/all', {
    headers: { 'User-Agent': 'BTCQuantAnalytics/4.2' },
  });
  if (!res.ok) throw new Error(`DefiLlama Stablecoins HTTP ${res.status}`);
  const arr = (await res.json()) as Array<{
    date?: string | number;
    totalCirculatingUSD?: { peggedUSD?: number };
  }>;
  const byDate = new Map<string, number>();
  for (const row of arr) {
    const tsSec = Number(row.date);
    const usd = Number(row.totalCirculatingUSD?.peggedUSD);
    if (Number.isFinite(tsSec) && Number.isFinite(usd) && usd > 1e8) {
      const iso = new Date(tsSec * 1000).toISOString().slice(0, 10);
      byDate.set(iso, Number((usd / 1e9).toFixed(3))); // Billions USD
    }
  }
  return Array.from(byDate.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, value]) => ({ date, value }));
}

async function fetchCoinMetricsMvrv(startDate = '2020-01-01'): Promise<DateVal[]> {
  const url = `https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=CapMVRVCur&frequency=1d&start_time=${startDate}&page_size=5000`;
  const res = await fetch(url, { headers: { 'User-Agent': 'BTCQuantAnalytics/4.2' } });
  if (!res.ok) throw new Error(`CoinMetrics MVRV HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: Array<{ time?: string; CapMVRVCur?: string }>;
  };
  const out: DateVal[] = [];
  for (const r of json.data ?? []) {
    const d = typeof r.time === 'string' ? r.time.slice(0, 10) : '';
    const v = Number(r.CapMVRVCur);
    if (d && Number.isFinite(v) && v > 0) {
      out.push({ date: d, value: Number(v.toFixed(4)) });
    }
  }
  return out;
}

/**
 * Builds a strict Point-in-Time lookup: returns latest observation whose
 * `available_at = observed_date + lagDays <= evalDate` (within `maxStaleDays`).
 */
function buildPitLookup(series: DateVal[], lagDays: number, maxStaleDays: number) {
  const lagged = series
    .map((r) => ({ avail: addDays(r.date, lagDays), obs: r.date, value: r.value }))
    .sort((a, b) => a.avail.localeCompare(b.avail));

  return (evalDate: string): number | null => {
    let lo = 0;
    let hi = lagged.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lagged[mid].avail <= evalDate) {
        best = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (best < 0) return null;
    const ageDays =
      (Date.parse(`${evalDate}T00:00:00Z`) - Date.parse(`${lagged[best].obs}T00:00:00Z`)) / 86400_000;
    if (ageDays > maxStaleDays) return null;
    return lagged[best].value;
  };
}

async function main() {
  console.log('Fetching authentic historical exogenous series (2020-2026)...');
  const [dvol, hyOas, vix, walcl, wtregen, rrp, stables, mvrv] = await Promise.all([
    fetchDeribitDvolAll(),
    fetchFredSeries('BAMLH0A0HYM2', '2020-01-01'),
    fetchFredSeries('VIXCLS', '2020-01-01'),
    fetchFredSeries('WALCL', '2020-01-01'),
    fetchFredSeries('WTREGEN', '2020-01-01'),
    fetchFredSeries('RRPONTSYD', '2020-01-01'),
    fetchDefiLlamaStablecoins(),
    fetchCoinMetricsMvrv('2020-01-01'),
  ]);

  console.log(
    `Fetched counts -> DVOL:${dvol.length} (${dvol[0]?.date}..${dvol[dvol.length - 1]?.date}), ` +
      `HY_OAS:${hyOas.length}, VIX:${vix.length}, WALCL:${walcl.length}, ` +
      `TGA:${wtregen.length}, RRP:${rrp.length}, Stables:${stables.length}, MVRV:${mvrv.length}`
  );

  // Build strict PiT lookups (all lags >= 1 day except real-time Deribit DVOL)
  const pitDvol = buildPitLookup(dvol, 0, 3);
  const pitHy = buildPitLookup(hyOas, 1, 7);
  const pitVix = buildPitLookup(vix, 1, 7);
  const pitWalcl = buildPitLookup(walcl, 1, 14);
  const pitTga = buildPitLookup(wtregen, 1, 14);
  const pitRrp = buildPitLookup(rrp, 1, 10);
  const pitStables = buildPitLookup(stables, 1, 5);
  const pitMvrv = buildPitLookup(mvrv, 1, 5);

  const getNetLiqB = (date: string): number | null => {
    const w = pitWalcl(date);
    const t = pitTga(date);
    const r = pitRrp(date);
    if (w === null || t === null || r === null) return null;
    // WALCL and WTREGEN are Millions USD; RRPONTSYD is Billions USD
    return w / 1000 - t / 1000 - r;
  };

  // Generate calendar daily grid 2021-01-01 .. latest available date
  const startMs = Date.UTC(2021, 0, 1);
  const endDateStr = dvol[dvol.length - 1]?.date || new Date().toISOString().slice(0, 10);
  const endMs = Date.parse(`${endDateStr}T00:00:00Z`);

  const rows: CompactExogenousPitTuple[] = [];
  for (let ms = startMs; ms <= endMs; ms += 86400_000) {
    const d = new Date(ms).toISOString().slice(0, 10);
    const d28 = addDays(d, -28);
    const d30 = addDays(d, -30);

    const netLiqNow = getNetLiqB(d);
    const netLiqPrev = getNetLiqB(d28);
    const nlRoc =
      netLiqNow !== null && netLiqPrev !== null && netLiqPrev > 1000
        ? Number((((netLiqNow - netLiqPrev) / netLiqPrev) * 100).toFixed(2))
        : null;

    const scNow = pitStables(d);
    const scPrev = pitStables(d30);
    const scRoc =
      scNow !== null && scPrev !== null && scPrev > 1
        ? Number((((scNow - scPrev) / scPrev) * 100).toFixed(2))
        : null;

    rows.push({
      d,
      dv: pitDvol(d),
      hy: pitHy(d),
      vx: pitVix(d),
      nl: nlRoc,
      sc: scRoc,
      mv: pitMvrv(d),
    });
  }

  const outPath = path.resolve(process.cwd(), 'src/data/historicalExogenousPit.ts');
  const payload = {
    generatedAtUtc: new Date().toISOString(),
    sources: [
      'Deribit public/get_volatility_index_data (DVOL 1D, T+0)',
      'St. Louis Fed FRED (BAMLH0A0HYM2, VIXCLS, WALCL, WTREGEN, RRPONTSYD, T+1)',
      'DefiLlama stablecoins.llama.fi/stablecoincharts/all (Global Stablecoin Supply 30D RoC, T+1)',
      'CoinMetrics Community v4 (CapMVRVCur, T+1)',
    ],
    dateRange: { start: rows[0]?.d, end: rows[rows.length - 1]?.d, count: rows.length },
  };

  const fileContent = `/**
 * ==============================================================================
 * Authentic Point-in-Time Historical Exogenous Dataset (2021-2026, $0/month)
 * ==============================================================================
 * Auto-generated by scripts/backfill_exogenous_history.ts
 * Sources:
 *  - Deribit BTC DVOL (daily, T+0)
 *  - FRED ICE BofA US High-Yield OAS (BAMLH0A0HYM2, T+1) & CBOE VIX (VIXCLS, T+1)
 *  - FRED True Fed Net Liquidity = WALCL - WTREGEN - RRPONTSYD (28D RoC %, T+1)
 *  - DefiLlama Global Stablecoin Circulating Supply (30D RoC %, T+1)
 *  - CoinMetrics Community v4 BTC MVRV (CapMVRVCur, T+1)
 *
 * ZERO LOOK-AHEAD GUARANTEE: Every value at date \`d\` has \`available_at <= d\`.
 */

export interface HistoricalExogenousPitBar {
  /** YYYY-MM-DD (evaluation date) */
  d: string;
  /** Deribit BTC DVOL (%) */
  dv: number | null;
  /** ICE BofA US High-Yield OAS (%) */
  hy: number | null;
  /** CBOE VIX */
  vx: number | null;
  /** Fed Net Liquidity 28D RoC (%) */
  nl: number | null;
  /** Global Stablecoin Supply 30D RoC (%) */
  sc: number | null;
  /** CoinMetrics On-Chain MVRV */
  mv: number | null;
}

export const HISTORICAL_EXOGENOUS_PIT_META = ${JSON.stringify(payload, null, 2)} as const;

export const HISTORICAL_EXOGENOUS_PIT_2021_2026: readonly HistoricalExogenousPitBar[] = JSON.parse(
  ${JSON.stringify(JSON.stringify(rows))}
) as readonly HistoricalExogenousPitBar[];
`;

  fs.writeFileSync(outPath, fileContent, 'utf8');
  const sizeKb = (Buffer.byteLength(fileContent, 'utf8') / 1024).toFixed(1);
  const nonNullDvol = rows.filter((r) => r.dv !== null).length;
  const nonNullHy = rows.filter((r) => r.hy !== null).length;
  const nonNullNl = rows.filter((r) => r.nl !== null).length;
  const nonNullSc = rows.filter((r) => r.sc !== null).length;
  const nonNullMv = rows.filter((r) => r.mv !== null).length;

  console.log(
    `Wrote ${outPath} (${sizeKb} KB, ${rows.length} daily bars)\n` +
      `Coverage -> DVOL:${nonNullDvol} HY_OAS:${nonNullHy} NetLiq:${nonNullNl} Stables:${nonNullSc} MVRV:${nonNullMv}`
  );
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});

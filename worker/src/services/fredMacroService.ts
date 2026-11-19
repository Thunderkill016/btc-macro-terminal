import { fetchFredJsonWithStatus, fetchTextSafe } from './edgeHttpHelpers';

export interface FredObservation {
  date: string;
  value: number;
}

export interface LiveFredMacroSnapshot {
  usM2Billions: number;
  usM2YoYPct: number;
  usM23mAnnPct: number;
  usM2Date: string;
  fedWalclTrillions: number;
  fedWalcl4wDeltaBillions: number;
  fedWalclDate: string;
  fedTgaBillions?: number | null;
  fedRrpBillions?: number | null;
  fedNetLiquidityTrillions?: number | null;
  fedNetLiquidity4wRocPct?: number | null;
  fedNetLiquiditySource?: 'fred_live' | 'unavailable';
  us10yYieldPct: number;
  us10yDate: string;
  dxyBroadIndex: number;
  dxy30dChangePct: number;
  dxyDate: string;
  /** v4.2: ICE BofA US High-Yield OAS Credit Spread (%) — systemic tail-risk predictor */
  hyCreditSpreadPct?: number | null;
  hyCreditSpread30dDeltaBps?: number | null;
  hyCreditSpreadDate?: string | null;
  /** v4.2: CBOE VIX Equity Volatility Index — cross-asset risk-off regime gauge */
  vixIndex?: number | null;
  vixDate?: string | null;
  m2History24M: FredObservation[];
  source: 'fred_live_api' | 'fed_board_live_ddp' | 'fred_live_csv' | 'fallback_model';
  apiStatus?: string;
  fetchedAtUtc: string;
}

/**
 * Parses St. Louis Fed FRED CSV text (`observation_date,SERIES_ID`), skipping missing `.` rows.
 */
export function parseFredCsvSeries(csvText: string): FredObservation[] {
  if (!csvText) return [];
  const lines = csvText.trim().split(/\r?\n/);
  const rows: FredObservation[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const commaIdx = line.indexOf(',');
    if (commaIdx <= 0) continue;
    const date = line.slice(0, commaIdx).trim();
    const rawVal = line.slice(commaIdx + 1).trim();
    if (!rawVal || rawVal === '.') continue;
    const value = Number(rawVal);
    if (Number.isFinite(value)) {
      rows.push({ date, value });
    }
  }
  return rows;
}

/**
 * Parses official St. Louis Fed FRED JSON API response (`{ observations: [{ date, value }] }`).
 */
export function parseFredJsonObservations(
  payload: { observations?: Array<{ date?: string; value?: string }> } | null
): FredObservation[] {
  if (!payload || !Array.isArray(payload.observations)) return [];
  const rows: FredObservation[] = [];
  for (const obs of payload.observations) {
    const date = typeof obs?.date === 'string' ? obs.date.trim() : '';
    const rawVal = typeof obs?.value === 'string' ? obs.value.trim() : '';
    if (!date || !rawVal || rawVal === '.') continue;
    const value = Number(rawVal);
    if (Number.isFinite(value)) {
      rows.push({ date, value });
    }
  }
  return rows;
}

/**
 * Parses official Federal Reserve Board Data Download Program (DDP) CSV
 * (`www.federalreserve.gov/datadownload/Output.aspx`) for a specific column code
 * (e.g., H.6 `M2.M`, H.4.1 `RESPPA_N.WW`, H.15 `RIFLGFCY10_N.B`, H.10 `JRXWTFB_N.B`).
 */
export function parseFedBoardDdpColumn(csvText: string, columnCode: string): FredObservation[] {
  if (!csvText || !columnCode) return [];
  const lines = csvText.trim().split(/\r?\n/);
  let headerIdx = -1;
  let colIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 15); i++) {
    const line = lines[i];
    if (line.includes('Time Period') && line.includes(columnCode)) {
      const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
      colIdx = cols.indexOf(columnCode);
      if (colIdx > 0) {
        headerIdx = i;
        break;
      }
    }
  }
  if (headerIdx < 0 || colIdx < 1) return [];

  const rows: FredObservation[] = [];
  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    const rawDate = (cols[0] || '').replace(/^"|"$/g, '').trim();
    const rawVal = (cols[colIdx] || '').replace(/^"|"$/g, '').trim();
    if (!rawDate || !rawVal || rawVal === 'ND' || rawVal === 'NA' || rawVal === '.') continue;
    const value = Number(rawVal);
    if (!Number.isFinite(value)) continue;
    const date = /^\d{4}-\d{2}$/.test(rawDate) ? `${rawDate}-01` : rawDate;
    rows.push({ date, value });
  }
  return rows;
}

/**
 * Fetches live Federal Reserve macro series: M2SL (H.6), WALCL (H.4.1), DGS10 (H.15), DTWEXBGS (H.10).
 * Tier 1: Official St. Louis Fed FRED JSON API (`api.stlouisfed.org`) when `FRED_API_KEY` is configured.
 * Tier 2: Official Federal Reserve Board DDP (`www.federalreserve.gov/datadownload/Output.aspx`) — primary Fed source, works directly on Cloudflare Edge even when St. Louis Fed returns HTTP 520.
 * Tier 3: Keyless FRED CSV fallback.
 */
export async function fetchLiveFredMacroSeries(
  fredApiKey?: string
): Promise<LiveFredMacroSnapshot> {
  const cleanKey = (fredApiKey || '').replace(/[^a-zA-Z0-9]/g, '');
  let m2Rows: FredObservation[] = [];
  let walclRows: FredObservation[] = [];
  let dgs10Rows: FredObservation[] = [];
  let dxyRows: FredObservation[] = [];
  let wtregenRows: FredObservation[] = [];
  let rrpRows: FredObservation[] = [];
  let hyOasRows: FredObservation[] = [];
  let vixRows: FredObservation[] = [];
  let source: 'fred_live_api' | 'fed_board_live_ddp' | 'fred_live_csv' | 'fallback_model' = 'fallback_model';
  let apiStatus = cleanKey.length > 0 ? `key_len_${cleanKey.length}` : 'no_key';

  // Tier 1: Official FRED JSON API (when key configured)
  if (cleanKey.length >= 8) {
    const apiBase = 'https://api.stlouisfed.org/fred/series/observations';
    const qKey = encodeURIComponent(cleanKey);
    const [m2Res, walclRes, dgs10Res, dxyRes] = await Promise.all([
      fetchFredJsonWithStatus(
        `${apiBase}?series_id=M2SL&api_key=${qKey}&file_type=json&sort_order=desc&limit=36`,
        4500
      ),
      fetchFredJsonWithStatus(
        `${apiBase}?series_id=WALCL&api_key=${qKey}&file_type=json&sort_order=desc&limit=12`,
        4500
      ),
      fetchFredJsonWithStatus(
        `${apiBase}?series_id=DGS10&api_key=${qKey}&file_type=json&sort_order=desc&limit=30`,
        4500
      ),
      fetchFredJsonWithStatus(
        `${apiBase}?series_id=DTWEXBGS&api_key=${qKey}&file_type=json&sort_order=desc&limit=40`,
        4500
      ),
    ]);
    apiStatus = `fred_api:${m2Res.status}/${walclRes.status}/${dgs10Res.status}/${dxyRes.status}`;
    m2Rows = parseFredJsonObservations(m2Res.data).reverse();
    walclRows = parseFredJsonObservations(walclRes.data).reverse();
    dgs10Rows = parseFredJsonObservations(dgs10Res.data).reverse();
    dxyRows = parseFredJsonObservations(dxyRes.data).reverse();
    if (m2Rows.length > 0 || walclRows.length > 0 || dgs10Rows.length > 0 || dxyRows.length > 0) {
      source = 'fred_live_api';
    }
  }

  // Tier 2: Official Federal Reserve Board DDP (H.6 M2, H.4.1 WALCL, H.15 10Y, H.10 Broad USD)
  if (source === 'fallback_model') {
    const ddpBase = 'https://www.federalreserve.gov/datadownload/Output.aspx';
    const [h6Csv, h41Csv, h15Csv, h10Csv] = await Promise.all([
      fetchTextSafe(
        `${ddpBase}?rel=H6&series=798e2796917702a5f8423426ba7e6b42&lastobs=36&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
        6000
      ),
      fetchTextSafe(
        `${ddpBase}?rel=H41&series=ccfdc0c8cb86be87af324da79a6f8826&lastobs=12&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
        8000
      ),
      fetchTextSafe(
        `${ddpBase}?rel=H15&series=bf17364827e38702b42a58cf8eaa3f78&lastobs=30&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
        6000
      ),
      fetchTextSafe(
        `${ddpBase}?rel=H10&series=122e3bcb627e8e53f1bf72a1a09cfb81&lastobs=40&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
        6000
      ),
    ]);
    m2Rows = parseFedBoardDdpColumn(h6Csv || '', 'M2.M');
    walclRows = parseFedBoardDdpColumn(h41Csv || '', 'RESPPMA_N.WW');
    dgs10Rows = parseFedBoardDdpColumn(h15Csv || '', 'RIFLGFCY10_N.B');
    dxyRows = parseFedBoardDdpColumn(h10Csv || '', 'JRXWTFB_N.B');
    if (m2Rows.length > 0 || walclRows.length > 0 || dgs10Rows.length > 0 || dxyRows.length > 0) {
      source = 'fed_board_live_ddp';
      apiStatus = `${apiStatus}|fed_ddp:${m2Rows.length}/${walclRows.length}/${dgs10Rows.length}/${dxyRows.length}`;
    }
  }

  // Tier 3: Keyless FRED CSV fallback
  if (source === 'fallback_model') {
    const [m2Csv, walclCsv, dgs10Csv, dxyCsv] = await Promise.all([
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=M2SL&cosd=2023-01-01', 5000),
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=WALCL&cosd=2025-01-01', 5000),
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10&cosd=2025-06-01', 5000),
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTWEXBGS&cosd=2025-06-01', 5000),
    ]);
    m2Rows = parseFredCsvSeries(m2Csv || '');
    walclRows = parseFredCsvSeries(walclCsv || '');
    dgs10Rows = parseFredCsvSeries(dgs10Csv || '');
    dxyRows = parseFredCsvSeries(dxyCsv || '');
    if (m2Rows.length > 0 || walclRows.length > 0 || dgs10Rows.length > 0 || dxyRows.length > 0) {
      source = 'fred_live_csv';
    }
  }

  // Batch 2 (<= 4 sockets): Fetch TGA (WTREGEN), ON RRP (RRPONTSYD), HY Credit Spread (BAMLH0A0HYM2), & CBOE VIX (VIXCLS)
  try {
    if (cleanKey.length >= 8) {
      const apiBase = 'https://api.stlouisfed.org/fred/series/observations';
      const qKey = encodeURIComponent(cleanKey);
      const [tgaRes, rrpRes, hyRes, vixRes] = await Promise.all([
        fetchFredJsonWithStatus(`${apiBase}?series_id=WTREGEN&api_key=${qKey}&file_type=json&sort_order=desc&limit=12`, 4000),
        fetchFredJsonWithStatus(`${apiBase}?series_id=RRPONTSYD&api_key=${qKey}&file_type=json&sort_order=desc&limit=35`, 4000),
        fetchFredJsonWithStatus(`${apiBase}?series_id=BAMLH0A0HYM2&api_key=${qKey}&file_type=json&sort_order=desc&limit=35`, 4000),
        fetchFredJsonWithStatus(`${apiBase}?series_id=VIXCLS&api_key=${qKey}&file_type=json&sort_order=desc&limit=20`, 4000),
      ]);
      wtregenRows = parseFredJsonObservations(tgaRes.data).reverse();
      rrpRows = parseFredJsonObservations(rrpRes.data).reverse();
      hyOasRows = parseFredJsonObservations(hyRes.data).reverse();
      vixRows = parseFredJsonObservations(vixRes.data).reverse();
    }
    if (wtregenRows.length === 0 || rrpRows.length === 0 || hyOasRows.length === 0 || vixRows.length === 0) {
      const [tgaCsv, rrpCsv, hyCsv, vixCsv] = await Promise.all([
        wtregenRows.length === 0
          ? fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=WTREGEN&cosd=2025-01-01', 4000)
          : Promise.resolve(null),
        rrpRows.length === 0
          ? fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=RRPONTSYD&cosd=2025-01-01', 4000)
          : Promise.resolve(null),
        hyOasRows.length === 0
          ? fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=2025-06-01', 4000)
          : Promise.resolve(null),
        vixRows.length === 0
          ? fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=VIXCLS&cosd=2025-06-01', 4000)
          : Promise.resolve(null),
      ]);
      if (tgaCsv) wtregenRows = parseFredCsvSeries(tgaCsv);
      if (rrpCsv) rrpRows = parseFredCsvSeries(rrpCsv);
      if (hyCsv) hyOasRows = parseFredCsvSeries(hyCsv);
      if (vixCsv) vixRows = parseFredCsvSeries(vixCsv);
    }
  } catch {
    // Non-fatal; Net Liquidity / Credit Stress fall back cleanly to null
  }

  let usM2Billions = 23413.9;
  let usM2YoYPct = 6.2;
  let usM23mAnnPct = 6.8;
  let usM2Date = '2026-09-01';
  let m2History24M: FredObservation[] = [];
  if (m2Rows.length > 0) {
    const latest = m2Rows[m2Rows.length - 1];
    usM2Billions = Number(latest.value.toFixed(1));
    usM2Date = latest.date;
    m2History24M = m2Rows.slice(-24);
    if (m2Rows.length >= 13) {
      const prevYear = m2Rows[m2Rows.length - 13].value;
      if (prevYear > 0) {
        usM2YoYPct = Number((((latest.value - prevYear) / prevYear) * 100).toFixed(2));
      }
    }
    if (m2Rows.length >= 4) {
      const prev3m = m2Rows[m2Rows.length - 4].value;
      if (prev3m > 0) {
        usM23mAnnPct = Number(((Math.pow(latest.value / prev3m, 4) - 1) * 100).toFixed(2));
      }
    }
  }

  let fedWalclTrillions = 6.759;
  let fedWalcl4wDeltaBillions = 0;
  let fedWalclDate = '2026-11-11';
  if (walclRows.length > 0) {
    const latest = walclRows[walclRows.length - 1];
    fedWalclTrillions = Number((latest.value / 1_000_000).toFixed(3));
    fedWalclDate = latest.date;
    if (walclRows.length >= 5) {
      const prev4w = walclRows[walclRows.length - 5].value;
      fedWalcl4wDeltaBillions = Number(((latest.value - prev4w) / 1000).toFixed(1));
    }
  }

  let us10yYieldPct = 5.10;
  let us10yDate = '2026-11-17';
  if (dgs10Rows.length > 0) {
    const latest = dgs10Rows[dgs10Rows.length - 1];
    us10yYieldPct = Number(latest.value.toFixed(2));
    us10yDate = latest.date;
  }

  let dxyBroadIndex = 122.65;
  let dxy30dChangePct = 0.0;
  let dxyDate = '2026-11-13';
  if (dxyRows.length > 0) {
    const latest = dxyRows[dxyRows.length - 1];
    dxyBroadIndex = Number(latest.value.toFixed(2));
    dxyDate = latest.date;
    if (dxyRows.length >= 22) {
      const prevMonth = dxyRows[dxyRows.length - 22].value;
      if (prevMonth > 0) {
        dxy30dChangePct = Number((((latest.value - prevMonth) / prevMonth) * 100).toFixed(2));
      }
    }
  }

  // True Fed Net Liquidity = WALCL (billions) - WTREGEN (billions) - RRPONTSYD (billions)
  // Note: FRED WALCL and WTREGEN are reported in Millions USD; RRPONTSYD is in Billions USD.
  let fedTgaBillions: number | null = null;
  let fedRrpBillions: number | null = null;
  let fedNetLiquidityTrillions: number | null = null;
  let fedNetLiquidity4wRocPct: number | null = null;
  let fedNetLiquiditySource: 'fred_live' | 'unavailable' = 'unavailable';

  if (walclRows.length > 0 && wtregenRows.length > 0 && rrpRows.length > 0) {
    const latestWalclB = walclRows[walclRows.length - 1].value / 1000;
    const latestTgaB = wtregenRows[wtregenRows.length - 1].value / 1000;
    const latestRrpB = rrpRows[rrpRows.length - 1].value;
    const netLiqB = latestWalclB - latestTgaB - latestRrpB;
    fedTgaBillions = Number(latestTgaB.toFixed(1));
    fedRrpBillions = Number(latestRrpB.toFixed(1));
    fedNetLiquidityTrillions = Number((netLiqB / 1000).toFixed(3));
    fedNetLiquiditySource = 'fred_live';

    if (walclRows.length >= 5 && wtregenRows.length >= 5 && rrpRows.length >= 21) {
      const prevWalclB = walclRows[walclRows.length - 5].value / 1000;
      const prevTgaB = wtregenRows[wtregenRows.length - 5].value / 1000;
      const prevRrpB = rrpRows[rrpRows.length - 21].value;
      const prevNetLiqB = prevWalclB - prevTgaB - prevRrpB;
      if (prevNetLiqB > 1000) {
        fedNetLiquidity4wRocPct = Number((((netLiqB - prevNetLiqB) / prevNetLiqB) * 100).toFixed(2));
      }
    }
  }

  let hyCreditSpreadPct: number | null = null;
  let hyCreditSpread30dDeltaBps: number | null = null;
  let hyCreditSpreadDate: string | null = null;
  if (hyOasRows.length > 0) {
    const latest = hyOasRows[hyOasRows.length - 1];
    hyCreditSpreadPct = Number(latest.value.toFixed(2));
    hyCreditSpreadDate = latest.date;
    if (hyOasRows.length >= 21) {
      const prev = hyOasRows[hyOasRows.length - 21].value;
      hyCreditSpread30dDeltaBps = Math.round((latest.value - prev) * 100);
    }
  }

  let vixIndex: number | null = null;
  let vixDate: string | null = null;
  if (vixRows.length > 0) {
    const latest = vixRows[vixRows.length - 1];
    vixIndex = Number(latest.value.toFixed(2));
    vixDate = latest.date;
  }

  return {
    usM2Billions,
    usM2YoYPct,
    usM23mAnnPct,
    usM2Date,
    fedWalclTrillions,
    fedWalcl4wDeltaBillions,
    fedWalclDate,
    fedTgaBillions,
    fedRrpBillions,
    fedNetLiquidityTrillions,
    fedNetLiquidity4wRocPct,
    fedNetLiquiditySource,
    us10yYieldPct,
    us10yDate,
    dxyBroadIndex,
    dxy30dChangePct,
    dxyDate,
    hyCreditSpreadPct,
    hyCreditSpread30dDeltaBps,
    hyCreditSpreadDate,
    vixIndex,
    vixDate,
    m2History24M,
    source,
    apiStatus,
    fetchedAtUtc: new Date().toISOString(),
  };
}

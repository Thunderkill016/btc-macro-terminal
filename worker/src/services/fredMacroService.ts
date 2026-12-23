import { fetchFredJsonWithStatus, fetchTextSafe } from './edgeHttpHelpers';

export interface FredObservation {
  date: string;
  value: number;
}

/**
 * Parses official New York Fed Markets Reverse Repo Search JSON into Billions USD daily ON RRP.
 * Filters strictly to domestic Reverse Repo operations (never H.4.1 foreign-pool RESPPLLR_N.WW).
 */
export function parseNyFedOnRrpJson(rawJson: string): FredObservation[] {
  if (!rawJson) return [];
  try {
    const parsed = JSON.parse(rawJson) as {
      repo?: {
        operations?: Array<{
          operationDate?: string;
          operationType?: string;
          totalAmtAccepted?: number | string;
        }>;
      };
    };
    const ops = parsed?.repo?.operations;
    if (!Array.isArray(ops) || ops.length === 0) return [];
    const byDate = new Map<string, number>();
    for (const op of ops) {
      const date = typeof op?.operationDate === 'string' ? op.operationDate.slice(0, 10) : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const opType = String(op?.operationType || '').toLowerCase();
      if (opType && !opType.includes('reverse')) continue;
      const amtUsd = Number(op?.totalAmtAccepted);
      if (!Number.isFinite(amtUsd) || amtUsd < 0) continue;
      byDate.set(date, (byDate.get(date) ?? 0) + amtUsd);
    }
    return [...byDate.entries()]
      .map(([date, sumUsd]) => ({
        date,
        value: Number((sumUsd / 1_000_000_000).toFixed(3)),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch {
    return [];
  }
}

export interface NyFedEffrSnapshot {
  date: string;
  ratePct: number;
  targetLowPct: number | null;
  targetHighPct: number | null;
}

/**
 * Parses official New York Fed Unsecured EFFR JSON (`api/rates/unsecured/effr/last/N.json`).
 */
export function parseNyFedEffrJson(rawJson: string): NyFedEffrSnapshot | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as {
      refRates?: Array<{
        effectiveDate?: string;
        type?: string;
        percentRate?: number | string;
        targetRateFrom?: number | string;
        targetRateTo?: number | string;
      }>;
    };
    const rows = parsed?.refRates;
    if (!Array.isArray(rows)) return null;
    const effrRows = rows
      .filter((r) => String(r?.type || '').toUpperCase() === 'EFFR' && typeof r?.effectiveDate === 'string')
      .map((r) => ({
        date: String(r.effectiveDate).slice(0, 10),
        ratePct: Number(r.percentRate),
        targetLowPct: Number.isFinite(Number(r.targetRateFrom)) ? Number(r.targetRateFrom) : null,
        targetHighPct: Number.isFinite(Number(r.targetRateTo)) ? Number(r.targetRateTo) : null,
      }))
      .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && Number.isFinite(r.ratePct))
      .sort((a, b) => a.date.localeCompare(b.date));
    return effrRows.length > 0 ? effrRows[effrRows.length - 1] : null;
  } catch {
    return null;
  }
}

/**
 * Reconciles Net Liquidity 52W history with the headline WALCL - TGA - RRP figure so:
 *  1) 4W RoC is computed on a homogeneous historical series (avoiding weekly-avg vs Wed TGA drift), and
 *  2) the final history observation stays within <= $0.05T of headline fedNetLiquidityTrillions.
 *  If headline net liquidity is null (true ON RRP missing), returns empty history & null RoC (never fakes).
 */
export function reconcileNetLiquidityHistoryAndHeadline(params: {
  history52W: NetLiquidityPoint[];
  headlineNetLiqTrillions: number | null;
  headlineWalclTrillions: number | null;
  headlineTgaBillions: number | null;
  headlineRrpBillions: number | null;
  headlineDate: string | null;
}): {
  history52W: NetLiquidityPoint[];
  netLiqTrillions: number | null;
  roc4wPct: number | null;
} {
  const {
    history52W,
    headlineNetLiqTrillions,
    headlineWalclTrillions,
    headlineTgaBillions,
    headlineRrpBillions,
    headlineDate,
  } = params;

  if (headlineNetLiqTrillions === null || !Number.isFinite(headlineNetLiqTrillions)) {
    return { history52W: [], netLiqTrillions: null, roc4wPct: null };
  }

  let homogeneousRocPct: number | null = null;
  if (history52W.length >= 5) {
    const latestRaw = history52W[history52W.length - 1];
    const prev4w = history52W[history52W.length - 5];
    if (prev4w.netLiqTrillions > 1) {
      homogeneousRocPct = Number(
        (((latestRaw.netLiqTrillions - prev4w.netLiqTrillions) / prev4w.netLiqTrillions) * 100).toFixed(2)
      );
    }
  }

  const nextHistory = history52W.map((p) => ({ ...p }));
  if (nextHistory.length > 0 && headlineDate && /^\d{4}-\d{2}-\d{2}$/.test(headlineDate)) {
    const lastIdx = nextHistory.length - 1;
    const lastPt = nextHistory[lastIdx];
    const driftT = Math.abs(lastPt.netLiqTrillions - headlineNetLiqTrillions);
    const calibratedPt: NetLiquidityPoint = {
      date: headlineDate >= lastPt.date ? headlineDate : lastPt.date,
      netLiqTrillions: headlineNetLiqTrillions,
      walclTrillions:
        headlineWalclTrillions != null && Number.isFinite(headlineWalclTrillions)
          ? headlineWalclTrillions
          : lastPt.walclTrillions,
      tgaBillions:
        headlineTgaBillions != null && Number.isFinite(headlineTgaBillions)
          ? Number(headlineTgaBillions.toFixed(1))
          : lastPt.tgaBillions,
      rrpBillions:
        headlineRrpBillions != null && Number.isFinite(headlineRrpBillions)
          ? Number(headlineRrpBillions.toFixed(2))
          : lastPt.rrpBillions,
      bankReservesTrillions: lastPt.bankReservesTrillions,
    };
    if (headlineDate === lastPt.date) {
      nextHistory[lastIdx] = calibratedPt;
    } else if (headlineDate > lastPt.date) {
      nextHistory.push(calibratedPt);
      if (nextHistory.length > 52) nextHistory.shift();
    } else if (driftT > 0.05) {
      nextHistory[lastIdx] = calibratedPt;
    }
  }

  // Compute 4W RoC strictly from the FINAL published nextHistory series so the percentage ALWAYS matches
  // the chart's visible 4-week endpoints (e.g. $5.849T -> $5.900T = +0.87%).
  let publishedRoc4wPct: number | null = homogeneousRocPct;
  if (nextHistory.length >= 5) {
    const latestPublished = nextHistory[nextHistory.length - 1];
    const prev4wPublished = nextHistory[nextHistory.length - 5];
    if (prev4wPublished.netLiqTrillions > 1) {
      publishedRoc4wPct = Number(
        (((latestPublished.netLiqTrillions - prev4wPublished.netLiqTrillions) / prev4wPublished.netLiqTrillions) * 100).toFixed(2)
      );
    }
  }

  return {
    history52W: nextHistory,
    netLiqTrillions: headlineNetLiqTrillions,
    roc4wPct: publishedRoc4wPct,
  };
}

export type MacroStressRegime =
  | 'LIQUIDITY_TAILWIND'
  | 'NEUTRAL_BALANCED'
  | 'TIGHTENING_WATCH'
  | 'RISK_OFF_SHOCK';

export type LynAldenCarryRegime =
  | 'CALM_PLUMBING'
  | 'REPO_STRESS_WATCH'
  | 'YEN_CARRY_UNWIND_RISK'
  | 'DUAL_LIQUIDITY_STRESS';

export interface NetLiquidityPoint {
  date: string;
  netLiqTrillions: number;
  walclTrillions: number;
  tgaBillions: number;
  rrpBillions: number;
  bankReservesTrillions: number;
}

export interface MacroMetricValue {
  value: number | null;
  deltaPct?: number | null;
  deltaLabel?: string; // e.g. "4W", "30D"
  updatedAt?: string | null; // ISO date
  isStale?: boolean;
}

/**
 * Shared normalizer between Worker and Frontend (all inputs in Trillions USD).
 */
export function resolveFedNetLiquidity(m: {
  fedNetLiquidity?: number | null;
  walcl?: number | null;
  tga?: number | null;
  rrp?: number | null;
  lastKnownGood?: number | null;
}): number | null {
  if (typeof m.fedNetLiquidity === 'number' && Number.isFinite(m.fedNetLiquidity)) {
    return m.fedNetLiquidity;
  }
  if (
    typeof m.walcl === 'number' &&
    Number.isFinite(m.walcl) &&
    typeof m.tga === 'number' &&
    Number.isFinite(m.tga) &&
    typeof m.rrp === 'number' &&
    Number.isFinite(m.rrp)
  ) {
    return Number((m.walcl - m.tga - m.rrp).toFixed(3));
  }
  return typeof m.lastKnownGood === 'number' && Number.isFinite(m.lastKnownGood)
    ? m.lastKnownGood
    : null;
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
  fedNetLiquidityUpdatedAt?: string | null;
  liquidityVintageSource?: string | null;
  fedNetLiquidityIsStale?: boolean;
  fedNetLiquidityMeta?: MacroMetricValue;
  fedNetLiquiditySource?: 'fred_live' | 'fed_h41_live' | 'unavailable';
  fedBankReservesTrillions?: number | null;
  us10yYieldPct: number;
  us10yDate: string;
  us2yYieldPct?: number | null;
  us3mYieldPct?: number | null;
  yieldCurve10y2yBps?: number | null;
  yieldCurve10y3mBps?: number | null;
  us10yRealYieldPct?: number | null;
  us5yRealYieldPct?: number | null;
  us10yBreakevenPct?: number | null;
  us10yRealYieldDate?: string | null;
  dxyBroadIndex: number;
  dxy30dChangePct: number;
  dxyDate: string;
  /** v4.2: ICE BofA US High-Yield OAS Credit Spread (%) — systemic tail-risk predictor */
  hyCreditSpreadPct?: number | null;
  hyCreditSpread30dDeltaBps?: number | null;
  hyCreditSpreadDate?: string | null;
  /** v4.2 / v5.4: CBOE VIX Equity Volatility Index — cross-asset risk-off regime gauge */
  vixIndex?: number | null;
  vixDate?: string | null;
  vix30dChangePct?: number | null;
  macroStressRegime?: MacroStressRegime;
  /** v6.3 (Lyn Alden): Bank Funding & Global Carry Sensors ($0/mo free feeds) */
  sofrPct?: number | null;
  iorbPct?: number | null;
  sofrIorbSpreadBps?: number | null;
  sofrDate?: string | null;
  sofrHistory30D?: FredObservation[];
  japan10yYieldPct?: number | null;
  japan10y30dChangeBps?: number | null;
  japan10yDate?: string | null;
  usdJpyRate?: number | null;
  usdJpy30dChangePct?: number | null;
  usdJpyDate?: string | null;
  lynAldenCarryRegime?: LynAldenCarryRegime;
  /** Dual-SSOT V2/V3 (ThunderFeed /api/v1/macro-core synchronized fields) */
  fedTargetLowerPct?: number | null;
  fedTargetUpperPct?: number | null;
  fedTargetRangeLabel?: string | null;
  fedEffectivePct?: number | null;
  fedEffectiveDate?: string | null;
  iceDxyIndex?: number | null;
  iceDxyChangePct?: number | null;
  brentUsd?: number | null;
  brentChangePct?: number | null;
  xauUsd?: number | null;
  sjcVndPerLuong?: number | null;
  usdtP2pVnd?: number | null;
  vnIndex?: number | null;
  vnIndexChangePct?: number | null;
  breakeven10yPct?: number | null;
  nfci?: number | null;
  nfciDate?: string | null;
  goldSilverRatio?: number | null;
  goldStructuralCbBuying?: boolean;
  fomcOdds?: ThunderFeedMacroCoreResponse['fomcOdds'] | null;
  vietnamLiquidity?: ThunderFeedMacroCoreResponse['vietnamLiquidity'] | null;
  macroCoreSsotSynced?: boolean;
  vixHistory90D?: FredObservation[];
  netLiquidityHistory52W?: NetLiquidityPoint[];
  m2History24M: FredObservation[];
  m2Source?: string;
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
 * Parses official CBOE daily VIX CSV (`MM/DD/YYYY,OPEN,HIGH,LOW,CLOSE`).
 * Slices the trailing ~24 KB (~6 months of trading days) so edge parsing runs in < 0.5 ms.
 */
export function parseCboeVixCsv(csvText: string): FredObservation[] {
  if (!csvText) return [];
  const tail = csvText.length > 24000 ? csvText.slice(-24000) : csvText;
  const lines = tail.trim().split(/\r?\n/);
  const rows: FredObservation[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const m = /^(\d{2})\/(\d{2})\/(\d{4}),[^,]*,[^,]*,[^,]*,([0-9.]+)$/.exec(line);
    if (!m) continue;
    const date = `${m[3]}-${m[1]}-${m[2]}`;
    const value = Number(m[4]);
    if (Number.isFinite(value) && value > 5 && value < 150) {
      rows.push({ date, value });
    }
  }
  return rows;
}

/**
 * Parses Official U.S. Treasury Daily Par Yield Curve CSV (`home.treasury.gov`)
 * into chronological arrays for 3-Month, 2-Year, and 10-Year maturities.
 */
export function parseUsTreasuryYieldCurveCsv(csvText: string): {
  dgs3m: FredObservation[];
  dgs2: FredObservation[];
  dgs10: FredObservation[];
} {
  const empty = { dgs3m: [] as FredObservation[], dgs2: [] as FredObservation[], dgs10: [] as FredObservation[] };
  if (!csvText) return empty;
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return empty;

  const headers = lines[0].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
  const dateIdx = headers.indexOf('Date');
  const idx3m = headers.indexOf('3 Mo');
  const idx2y = headers.indexOf('2 Yr');
  const idx10y = headers.indexOf('10 Yr');
  if (dateIdx < 0 || (idx3m < 0 && idx2y < 0 && idx10y < 0)) return empty;

  const dgs3m: FredObservation[] = [];
  const dgs2: FredObservation[] = [];
  const dgs10: FredObservation[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    const rawDate = (cols[dateIdx] || '').replace(/^"|"$/g, '').trim();
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(rawDate);
    if (!m) continue;
    const date = `${m[3]}-${m[1]}-${m[2]}`;

    const readVal = (idx: number): number | null => {
      if (idx < 0 || idx >= cols.length) return null;
      const v = Number((cols[idx] || '').replace(/^"|"$/g, '').trim());
      return Number.isFinite(v) && v > 0 && v < 25 ? v : null;
    };

    const v3m = readVal(idx3m);
    const v2y = readVal(idx2y);
    const v10y = readVal(idx10y);
    if (v3m !== null) dgs3m.push({ date, value: v3m });
    if (v2y !== null) dgs2.push({ date, value: v2y });
    if (v10y !== null) dgs10.push({ date, value: v10y });
  }

  const byDateAsc = (a: FredObservation, b: FredObservation) => a.date.localeCompare(b.date);
  return {
    dgs3m: dgs3m.sort(byDateAsc),
    dgs2: dgs2.sort(byDateAsc),
    dgs10: dgs10.sort(byDateAsc),
  };
}

/**
 * Parses Official U.S. Treasury Daily Real Yield Curve CSV (`home.treasury.gov`, TIPS yields)
 * into chronological arrays for 5-Year and 10-Year inflation-indexed maturities.
 */
export function parseUsTreasuryRealYieldCsv(csvText: string): {
  real5y: FredObservation[];
  real10y: FredObservation[];
} {
  const empty = { real5y: [] as FredObservation[], real10y: [] as FredObservation[] };
  if (!csvText) return empty;
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2) return empty;

  const headers = lines[0].split(',').map((c) => c.replace(/^"|"$/g, '').trim().toUpperCase());
  const dateIdx = headers.indexOf('DATE');
  const idx5y = headers.indexOf('5 YR');
  const idx10y = headers.indexOf('10 YR');
  if (dateIdx < 0 || (idx5y < 0 && idx10y < 0)) return empty;

  const real5y: FredObservation[] = [];
  const real10y: FredObservation[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    const rawDate = (cols[dateIdx] || '').replace(/^"|"$/g, '').trim();
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(rawDate);
    if (!m) continue;
    const date = `${m[3]}-${m[1]}-${m[2]}`;

    const readVal = (idx: number): number | null => {
      if (idx < 0 || idx >= cols.length) return null;
      const raw = (cols[idx] || '').replace(/^"|"$/g, '').trim();
      if (!raw || raw === 'N/A') return null;
      const v = Number(raw);
      return Number.isFinite(v) && v > -5 && v < 15 ? v : null;
    };

    const v5y = readVal(idx5y);
    const v10y = readVal(idx10y);
    if (v5y !== null) real5y.push({ date, value: v5y });
    if (v10y !== null) real10y.push({ date, value: v10y });
  }

  const byDateAsc = (a: FredObservation, b: FredObservation) => a.date.localeCompare(b.date);
  return {
    real5y: real5y.sort(byDateAsc),
    real10y: real10y.sort(byDateAsc),
  };
}

/**
 * Parses New York Fed Secured Overnight Financing Rate (SOFR) reference rates JSON
 * (`markets.newyorkfed.org/api/rates/secured/sofr/last/...json`) in chronological order.
 */
export function parseNyFedSofrJson(
  payload: { refRates?: Array<{ effectiveDate?: string; type?: string; percentRate?: number | string }> } | null
): FredObservation[] {
  if (!payload || !Array.isArray(payload.refRates)) return [];
  const rows: FredObservation[] = [];
  for (const r of payload.refRates) {
    if (r?.type && r.type !== 'SOFR') continue;
    const date = typeof r?.effectiveDate === 'string' ? r.effectiveDate.trim() : '';
    const value = Number(r?.percentRate);
    if (!date || !Number.isFinite(value) || value < 0 || value > 25) continue;
    rows.push({ date, value });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Parses Japan Ministry of Finance (MoF) daily JGB benchmark yield curve CSV (`jgbcme.csv`),
 * extracting normalized `YYYY-MM-DD` dates and 10-Year JGB yields (%).
 */
export function parseMofJgb10yCsv(csvText: string): FredObservation[] {
  if (!csvText) return [];
  const lines = csvText.trim().split(/\r?\n/);
  let dateIdx = -1;
  let col10yIdx = -1;
  let headerRow = -1;
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    if (cols.includes('Date') && cols.includes('10Y')) {
      headerRow = i;
      dateIdx = cols.indexOf('Date');
      col10yIdx = cols.indexOf('10Y');
      break;
    }
  }
  if (headerRow < 0 || dateIdx < 0 || col10yIdx < 0) return [];

  const rows: FredObservation[] = [];
  for (let i = headerRow + 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    const rawDate = cols[dateIdx] || '';
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(rawDate);
    if (!m) continue;
    const isoDate = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    const rawVal = cols[col10yIdx] || '';
    if (!rawVal || rawVal === '-') continue;
    const value = Number(rawVal);
    if (Number.isFinite(value) && value >= -2 && value <= 15) {
      rows.push({ date: isoDate, value });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Parses a byte-range tail slice from `jgbcme_all.csv` (16 columns: Date,1Y..9Y,10Y,15Y..40Y)
 * into chronological `YYYY-MM-DD` JGB 10Y observations without downloading the full 1.2MB archive.
 */
export function parseMofJgb10yTailCsv(csvText: string): FredObservation[] {
  if (!csvText) return [];
  const rows: FredObservation[] = [];
  for (const rawLine of csvText.trim().split(/\r?\n/)) {
    const cols = rawLine.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    if (cols.length < 15) continue;
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(cols[0] || '');
    if (!m) continue;
    const raw10y = cols[10] || '';
    if (!raw10y || raw10y === '-') continue;
    const value = Number(raw10y);
    if (Number.isFinite(value) && value >= -2 && value <= 15) {
      rows.push({
        date: `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`,
        value,
      });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Parses official Federal Reserve Board PRATES JSON (`www.federalreserve.gov/monetarypolicy/prates/PRATES.json`)
 * returning current Interest on Reserve Balances (IORB %).
 */
export function parseFedPratesIorbJson(
  payload: { Value?: string | number; ForDate?: string; LastUpdated?: string } | null
): FredObservation | null {
  if (!payload) return null;
  const value = Number(payload.Value);
  if (!Number.isFinite(value) || value < 0 || value > 25) return null;
  const rawDate = String(payload.ForDate || payload.LastUpdated || '').trim();
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(rawDate);
  const date = m
    ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
    : new Date().toISOString().slice(0, 10);
  return { date, value };
}

/**
 * Parses ECB / Frankfurter daily USD/JPY timeseries JSON (`rates: { 'YYYY-MM-DD': { JPY: 158.25 } }`).
 */
export function parseFrankfurterJpyJson(
  payload: { rates?: Record<string, { JPY?: number }> } | null
): FredObservation[] {
  if (!payload || !payload.rates || typeof payload.rates !== 'object') return [];
  const rows: FredObservation[] = [];
  for (const [date, entry] of Object.entries(payload.rates)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const value = Number(entry?.JPY);
    if (Number.isFinite(value) && value > 70 && value < 300) {
      rows.push({ date, value });
    }
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Classifies US bank repo plumbing (SOFR - IORB spread) & Japan carry-trade pressure
 * following Lyn Alden's macro liquidity framework.
 */
export function classifyLynAldenCarryRegime(params: {
  sofrIorbSpreadBps: number | null;
  japan10yYieldPct: number | null;
  usdJpy30dChangePct: number | null;
}): LynAldenCarryRegime {
  const repoStress = params.sofrIorbSpreadBps != null && params.sofrIorbSpreadBps >= 8;
  const yenStress =
    (params.japan10yYieldPct != null &&
      params.japan10yYieldPct >= 2.25 &&
      (params.usdJpy30dChangePct ?? 0) <= -2.0) ||
    (params.japan10yYieldPct != null &&
      params.japan10yYieldPct >= 2.75 &&
      (params.usdJpy30dChangePct ?? 0) <= -0.5);

  if (repoStress && yenStress) return 'DUAL_LIQUIDITY_STRESS';
  if (repoStress) return 'REPO_STRESS_WATCH';
  if (yenStress) return 'YEN_CARRY_UNWIND_RISK';
  return 'CALM_PLUMBING';
}

function findOnOrBefore(rows: FredObservation[], targetDate: string): number | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (rows[i].date <= targetDate && Number.isFinite(rows[i].value)) {
      return rows[i].value;
    }
  }
  return null;
}

/**
 * Classifies the live cross-asset & Fed liquidity regime from real macro telemetry.
 */
export function classifyMacroStressRegime(params: {
  vixIndex: number | null;
  hyCreditSpreadPct: number | null;
  us10yYieldPct: number;
  us10yRealYieldPct?: number | null;
  dxy30dChangePct: number;
  fedNetLiquidity4wRocPct: number | null;
  usM2YoYPct: number;
}): MacroStressRegime {
  if (
    (params.vixIndex != null && params.vixIndex >= 25) ||
    (params.hyCreditSpreadPct != null && params.hyCreditSpreadPct >= 4.8)
  ) {
    return 'RISK_OFF_SHOCK';
  }
  if (
    (params.vixIndex != null && params.vixIndex >= 20.5) ||
    (params.us10yYieldPct >= 4.65 && (params.fedNetLiquidity4wRocPct ?? 0) < 0) ||
    (params.us10yRealYieldPct != null &&
      params.us10yRealYieldPct >= 2.65 &&
      (params.fedNetLiquidity4wRocPct ?? 0) < 0) ||
    params.dxy30dChangePct >= 1.5
  ) {
    return 'TIGHTENING_WATCH';
  }
  if (
    params.usM2YoYPct >= 4.0 &&
    (params.fedNetLiquidity4wRocPct ?? 0) >= 0.4 &&
    (params.vixIndex == null || params.vixIndex < 19)
  ) {
    return 'LIQUIDITY_TAILWIND';
  }
  return 'NEUTRAL_BALANCED';
}

/**
 * Fetches live Federal Reserve macro series across multi-origin free feeds:
 * - FRED API v1 (when FRED_API_KEY present)
 * - Federal Reserve Board H.4.1 / H.6 / H.10 DDP CSV (throttled <= 2 concurrent requests/origin)
 * - U.S. Treasury Daily Par Yield Curve CSV (`home.treasury.gov`) & FiscalData TGA
 * - Official CBOE VIX Daily CSV (`cdn-api.cboe.com` / `cdn.cboe.com`)
 */
export interface ThunderFeedMacroCoreResponse {
  liquidity?: {
    walclBillions?: number | null;
    walclTrillions?: number | null;
    walclDate?: string | null;
    tgaBillions?: number | null;
    tgaDate?: string | null;
    onRrpBillions?: number | null;
    onRrpDate?: string | null;
    fedNetLiquidityBillions?: number | null;
    fedNetLiquidityTrillions?: number | null;
  };
  ratesAndVol?: {
    fedTargetLowerPct?: number | null;
    fedTargetUpperPct?: number | null;
    fedTargetRangeLabel?: string | null;
    us10yYieldPct?: number | null;
    us10yDate?: string | null;
    yieldCurve10y2yPct?: number | null;
    vixIndex?: number | null;
    vixDate?: string | null;
    hyOasPct?: number | null;
    dxyBroadIndex?: number | null;
    dxyBroadDate?: string | null;
  };
  crossAssets?: {
    iceDxy?: number | null;
    iceDxyChangePct?: number | null;
    brentUsd?: number | null;
    brentChangePct?: number | null;
    xauUsd?: number | null;
    sjcVndPerLuong?: number | null;
    usdtP2pVnd?: number | null;
    vnIndex?: number | null;
    vnIndexChangePct?: number | null;
  };
  creditStress?: {
    hyOasPct?: number | null;
    hyOasDate?: string | null;
    breakeven10yPct?: number | null;
    breakeven10yDate?: string | null;
    nfci?: number | null;
    nfciDate?: string | null;
    realYield10yPct?: number | null;
    realYield10yDate?: string | null;
  };
  goldDeep?: {
    xauUsd?: number | null;
    xagUsd?: number | null;
    goldSilverRatio?: number | null;
    realYield10yPct?: number | null;
    structuralCbBuying?: boolean;
    regimeLabelVi?: string;
  };
  fomcOdds?: {
    nextMeeting?: string | null;
    hike25bpPct?: number | null;
    holdPct?: number | null;
    cut25bpPct?: number | null;
    terminalRatePct?: number | null;
    effectiveRatePct?: number | null;
    currentEffectivePct?: number | null;
    targetLowPct?: number | null;
    currentTargetLowerPct?: number | null;
    targetHighPct?: number | null;
    currentTargetUpperPct?: number | null;
    contractsCount?: number | null;
    contractsExpected?: number | null;
    meetings?: Array<Record<string, unknown>> | null;
    asOf?: string | null;
    updatedAtUtc?: string | null;
    source?: string | null;
  } | null;
  vietnamLiquidity?: {
    omoNetWeeklyVndB?: number | null;
    interbankOnPct?: number | null;
    sjcPremiumPct?: number | null;
    goldRing9999SellVnd?: number | null;
    foreignFlow?: { net1dVndB?: number | null; net7dVndB?: number | null };
  } | null;
}

async function fetchThunderFeedMacroCore(
  thunderfeedFetcher?: { fetch: typeof fetch },
): Promise<ThunderFeedMacroCoreResponse | null> {
  const url = 'https://thunderfeed.thunderkill016.workers.dev/api/v1/macro-core';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = thunderfeedFetcher
      ? await thunderfeedFetcher.fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
      : await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const data = (await res.json()) as ThunderFeedMacroCoreResponse;
    if (!data || (!data.liquidity && !data.ratesAndVol)) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveFredMacroSeries(
  fredApiKey?: string,
  thunderfeedFetcher?: { fetch: typeof fetch },
): Promise<LiveFredMacroSnapshot> {
  const ssotCore = await fetchThunderFeedMacroCore(thunderfeedFetcher);
  const cleanKey = (fredApiKey || '').replace(/[^a-zA-Z0-9]/g, '');
  let m2Rows: FredObservation[] = [];
  let m2Source: string | undefined;
  let walclRows: FredObservation[] = [];
  let dgs10Rows: FredObservation[] = [];
  let dgs2Rows: FredObservation[] = [];
  let dgs3mRows: FredObservation[] = [];
  let real5yRows: FredObservation[] = [];
  let real10yRows: FredObservation[] = [];
  let dxyRows: FredObservation[] = [];
  let wtregenRows: FredObservation[] = [];
  let rrpRows: FredObservation[] = [];
  let h41ReservesRows: FredObservation[] = [];
  let hyOasRows: FredObservation[] = [];
  let vixRows: FredObservation[] = [];
  let sofrRows: FredObservation[] = [];
  let iorbRows: FredObservation[] = [];
  let jp10yRows: FredObservation[] = [];
  let dexjpusRows: FredObservation[] = [];
  let source: 'fred_live_api' | 'fed_board_live_ddp' | 'fred_live_csv' | 'fallback_model' = 'fallback_model';
  let netLiqMethod: 'fred_live' | 'fed_h41_live' | 'unavailable' = 'unavailable';
  let apiStatus = cleanKey.length > 0 ? `key_len_${cleanKey.length}` : 'no_key';

  // Tier 1A & 1B: Official FRED JSON API (when key configured)
  if (cleanKey.length >= 8) {
    const apiBase = 'https://api.stlouisfed.org/fred/series/observations';
    const qKey = encodeURIComponent(cleanKey);
    const [m2Res, walclRes, tgaRes, dxyRes] = await Promise.all([
      fetchFredJsonWithStatus(`${apiBase}?series_id=M2SL&api_key=${qKey}&file_type=json&sort_order=desc&limit=36`, 5000),
      fetchFredJsonWithStatus(`${apiBase}?series_id=WALCL&api_key=${qKey}&file_type=json&sort_order=desc&limit=56`, 5000),
      fetchFredJsonWithStatus(`${apiBase}?series_id=WTREGEN&api_key=${qKey}&file_type=json&sort_order=desc&limit=56`, 5000),
      fetchFredJsonWithStatus(`${apiBase}?series_id=DTWEXBGS&api_key=${qKey}&file_type=json&sort_order=desc&limit=40`, 5000),
    ]);
    apiStatus = `fred_1a:${m2Res.status}/${walclRes.status}/${tgaRes.status}/${dxyRes.status}`;
    m2Rows = parseFredJsonObservations(m2Res.data).reverse();
    if (m2Rows.length) m2Source = 'fred_live_api';
    walclRows = parseFredJsonObservations(walclRes.data).reverse();
    wtregenRows = parseFredJsonObservations(tgaRes.data).reverse();
    dxyRows = parseFredJsonObservations(dxyRes.data).reverse();
    if (m2Rows.length > 0 || walclRows.length > 0 || wtregenRows.length > 0 || dxyRows.length > 0) {
      source = 'fred_live_api';
      const [rrpRes, reservesRes, hyRes, dgs10Res] = await Promise.all([
        fetchFredJsonWithStatus(`${apiBase}?series_id=RRPONTSYD&api_key=${qKey}&file_type=json&sort_order=desc&limit=260`, 5000),
        fetchFredJsonWithStatus(`${apiBase}?series_id=WRESBAL&api_key=${qKey}&file_type=json&sort_order=desc&limit=56`, 5000),
        fetchFredJsonWithStatus(`${apiBase}?series_id=BAMLH0A0HYM2&api_key=${qKey}&file_type=json&sort_order=desc&limit=35`, 5000),
        fetchFredJsonWithStatus(`${apiBase}?series_id=DGS10&api_key=${qKey}&file_type=json&sort_order=desc&limit=35`, 5000),
      ]);
      const parsedRrp = parseFredJsonObservations(rrpRes.data).reverse();
      const parsedRes = parseFredJsonObservations(reservesRes.data).reverse();
      const parsedHy = parseFredJsonObservations(hyRes.data).reverse();
      const parsed10y = parseFredJsonObservations(dgs10Res.data).reverse();
      if (parsedRrp.length > 0) rrpRows = parsedRrp;
      if (parsedRes.length > 0) h41ReservesRows = parsedRes;
      if (parsedHy.length > 0) hyOasRows = parsedHy;
      if (parsed10y.length > 0) dgs10Rows = parsed10y;
      if (walclRows.length > 0 && wtregenRows.length > 0 && rrpRows.length > 0) {
        netLiqMethod = 'fred_live';
      }
      apiStatus = `${apiStatus}|fred_1b:${rrpRes.status}/${reservesRes.status}/${hyRes.status}/${dgs10Res.status}`;
    }
  }

  // Multi-Origin Primary Batch A (<= 4 sockets, max 1 to federalreserve.gov):
  // Host 1: Fed Board H.4.1 (Assets, TGA, RRP, Bank Reserves) when any component missing
  // Host 2: US Treasury Par Yield Curve CSV (3M, 2Y, 10Y)
  // Host 3: CBOE Official VIX CSV
  // Host 4: US Treasury Real Yield Curve CSV (5Y & 10Y TIPS)
  try {
    const needH41 = walclRows.length === 0 || wtregenRows.length === 0 || h41ReservesRows.length === 0;
    const needTreasury = dgs2Rows.length === 0 || dgs10Rows.length === 0;
    const yr = new Date().getUTCFullYear();
    const ddpBase = 'https://www.federalreserve.gov/datadownload/Output.aspx';

    const [h41Csv, treasuryCsv, cboeVixCsv, treasuryRealCsv] = await Promise.all([
      needH41
        ? fetchTextSafe(
            `${ddpBase}?rel=H41&series=ccfdc0c8cb86be87af324da79a6f8826&lastobs=32&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
            9000
          )
        : Promise.resolve(null),
      needTreasury
        ? fetchTextSafe(
            `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${yr}/all?type=daily_treasury_yield_curve&field_tdr_date_value=${yr}&page&_format=csv`,
            6000
          )
        : Promise.resolve(null),
      vixRows.length === 0
        ? fetchTextSafe('https://cdn-api.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv', 5000)
        : Promise.resolve(null),
      fetchTextSafe(
        `https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/${yr}/all?type=daily_treasury_real_yield_curve&field_tdr_date_value=${yr}&page&_format=csv`,
        6000
      ),
    ]);

    if (h41Csv) {
      const h41Walcl = parseFedBoardDdpColumn(h41Csv, 'RESPPMA_N.WW');
      const h41Tga = parseFedBoardDdpColumn(h41Csv, 'RESPPLLDT_N.WW');
      // NEVER substitute H.4.1 total reverse repos (RESPPLLR_N.WW, which includes foreign official pool)
      // for domestic ON RRP (RRPONTSYD). Only true domestic ON RRP series are permitted.
      const h41Res = parseFedBoardDdpColumn(h41Csv, 'RESPPLLDD_N.WW');
      if (walclRows.length === 0 && h41Walcl.length > 0) walclRows = h41Walcl;
      if (wtregenRows.length === 0 && h41Tga.length > 0) wtregenRows = h41Tga;
      if (h41ReservesRows.length === 0 && h41Res.length > 0) h41ReservesRows = h41Res;
      if (source === 'fallback_model' && h41Walcl.length > 0) {
        source = 'fed_board_live_ddp';
      }
    }

    // Dedicated domestic ON RRP fallbacks when FRED JSON failed:
    //  1) Official NY Fed Markets ON RRP operations JSON (keyless, fast, exact domestic ON RRP)
    //  2) Keyless FRED RRPONTSYD CSV fallback
    // If neither yields data, leave rrpRows empty and return null (never approximate with RESPPLLR_N.WW).
    if (rrpRows.length === 0) {
      const endIso = new Date().toISOString().slice(0, 10);
      const startIso = new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10);
      const [nyFedJson, rrpCsv] = await Promise.all([
        fetchTextSafe(
          `https://markets.newyorkfed.org/api/rp/reverserepo/propositions/search.json?startDate=${startIso}&endDate=${endIso}`,
          5500
        ),
        fetchTextSafe(
          'https://fred.stlouisfed.org/graph/fredgraph.csv?id=RRPONTSYD&cosd=2025-01-01',
          4500
        ),
      ]);
      const parsedNyFed = nyFedJson ? parseNyFedOnRrpJson(nyFedJson) : [];
      const parsedRrpCsv = rrpCsv ? parseFredCsvSeries(rrpCsv) : [];
      if (parsedRrpCsv.length > 0) {
        rrpRows = parsedRrpCsv;
      } else if (parsedNyFed.length > 0) {
        rrpRows = parsedNyFed;
        apiStatus = `${apiStatus}|nyfed_onrrp=ok`;
      } else {
        apiStatus = `${apiStatus}|onrrp=unavailable`;
      }
    }

    if (netLiqMethod === 'unavailable' && walclRows.length > 0 && wtregenRows.length > 0 && rrpRows.length > 0) {
      netLiqMethod = 'fed_h41_live';
    }

    if (treasuryCsv) {
      const parsedCurve = parseUsTreasuryYieldCurveCsv(treasuryCsv);
      if (dgs3mRows.length === 0 && parsedCurve.dgs3m.length > 0) dgs3mRows = parsedCurve.dgs3m;
      if (dgs2Rows.length === 0 && parsedCurve.dgs2.length > 0) dgs2Rows = parsedCurve.dgs2;
      if (dgs10Rows.length === 0 && parsedCurve.dgs10.length > 0) dgs10Rows = parsedCurve.dgs10;
    }

    if (treasuryRealCsv) {
      const parsedReal = parseUsTreasuryRealYieldCsv(treasuryRealCsv);
      if (parsedReal.real5y.length > 0) real5yRows = parsedReal.real5y;
      if (parsedReal.real10y.length > 0) real10yRows = parsedReal.real10y;
    }

    if (cboeVixCsv && vixRows.length === 0) {
      vixRows = parseCboeVixCsv(cboeVixCsv);
    }
    if (vixRows.length === 0) {
      const fallbackCboe = await fetchTextSafe(
        'https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv',
        4500
      );
      if (fallbackCboe) vixRows = parseCboeVixCsv(fallbackCboe);
    }

    // Multi-Origin Batch B (<= 4 sockets, max 2 concurrent to federalreserve.gov) for any still-missing series
    if (m2Rows.length === 0 || dxyRows.length === 0 || wtregenRows.length === 0 || dgs10Rows.length === 0) {
      const [h6Csv, h10Csv, tgaJsonText, hyCsv] = await Promise.all([
        m2Rows.length === 0
          ? fetchTextSafe(
              `${ddpBase}?rel=H6&series=798e2796917702a5f8423426ba7e6b42&lastobs=36&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
              6000
            )
          : Promise.resolve(null),
        dxyRows.length === 0
          ? fetchTextSafe(
              `${ddpBase}?rel=H10&series=122e3bcb627e8e53f1bf72a1a09cfb81&lastobs=40&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
              6000
            )
          : Promise.resolve(null),
        wtregenRows.length === 0
          ? fetchTextSafe(
              'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/dts/operating_cash_balance?filter=account_type:eq:Treasury%20General%20Account%20(TGA)%20Closing%20Balance&sort=-record_date&page[size]=10',
              4500
            )
          : Promise.resolve(null),
        hyOasRows.length === 0
          ? fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=2025-06-01', 3500)
          : Promise.resolve(null),
      ]);

      if (h6Csv && m2Rows.length === 0) {
        m2Rows = parseFedBoardDdpColumn(h6Csv, 'M2.M');
        if (m2Rows.length) m2Source = 'fed_board_live_ddp';
      }
      if (h10Csv && dxyRows.length === 0) dxyRows = parseFedBoardDdpColumn(h10Csv, 'JRXWTFB_N.B');
      if (tgaJsonText && wtregenRows.length === 0) {
        try {
          const parsedFiscal = JSON.parse(tgaJsonText) as {
            data?: Array<{ record_date?: string; close_today_bal?: string; open_today_bal?: string }>;
          };
          const fiscalRows = (parsedFiscal.data || [])
            .map((row) => {
              const rawBal = row.close_today_bal && row.close_today_bal !== 'null'
                ? row.close_today_bal
                : row.open_today_bal;
              const val = Number(rawBal);
              return row.record_date && Number.isFinite(val) && val > 0
                ? { date: row.record_date, value: val }
                : null;
            })
            .filter((x): x is FredObservation => x !== null)
            .reverse();
          if (fiscalRows.length > 0) wtregenRows = fiscalRows;
        } catch {}
      }
      if (hyCsv && hyOasRows.length === 0) hyOasRows = parseFredCsvSeries(hyCsv);

      if (source === 'fallback_model' && (m2Rows.length > 0 || dxyRows.length > 0 || dgs10Rows.length > 0)) {
        source = 'fed_board_live_ddp';
      }

      // Dedicated H.15 fallback ONLY if US Treasury CSV returned nothing
      if (dgs10Rows.length === 0 || dgs2Rows.length === 0) {
        const h15Csv = await fetchTextSafe(
          `${ddpBase}?rel=H15&series=bf17364827e38702b42a58cf8eaa3f78&lastobs=35&from=&to=&filetype=csv&label=include&layout=seriescolumn`,
          6000
        );
        if (h15Csv) {
          if (dgs10Rows.length === 0) dgs10Rows = parseFedBoardDdpColumn(h15Csv, 'RIFLGFCY10_N.B');
          if (dgs2Rows.length === 0) dgs2Rows = parseFedBoardDdpColumn(h15Csv, 'RIFLGFCY02_N.B');
          if (dgs3mRows.length === 0) dgs3mRows = parseFedBoardDdpColumn(h15Csv, 'RIFLGFCM03_N.B');
        }
      }
    }
  } catch {
    // Non-fatal; individual series degrade gracefully
  }

  // Tier 3 final keyless FRED CSV fallback only if primary sources produced zero core series
  if (source === 'fallback_model') {
    const [m2Csv, walclCsv, dgs10Csv, dxyCsv] = await Promise.all([
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=M2SL&cosd=2023-01-01', 4500),
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=WALCL&cosd=2025-01-01', 4500),
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10&cosd=2025-06-01', 4500),
      fetchTextSafe('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTWEXBGS&cosd=2025-06-01', 4500),
    ]);
    if (m2Rows.length === 0) {
      m2Rows = parseFredCsvSeries(m2Csv || '');
      if (m2Rows.length) m2Source = 'fred_live_csv';
    }
    if (walclRows.length === 0) walclRows = parseFredCsvSeries(walclCsv || '');
    if (dgs10Rows.length === 0) dgs10Rows = parseFredCsvSeries(dgs10Csv || '');
    if (dxyRows.length === 0) dxyRows = parseFredCsvSeries(dxyCsv || '');
    if (m2Rows.length > 0 || walclRows.length > 0 || dgs10Rows.length > 0 || dxyRows.length > 0) {
      source = 'fred_live_csv';
    }
  }

  // Batch C (Lyn Alden Plumbing & Global Carry Sensors, <= 4 concurrent sockets, $0/mo non-WAF official endpoints):
  // 1) NY Fed Official SOFR JSON (last 35 sessions)
  // 2) Federal Reserve Board PRATES Official IORB JSON (with FRED fallback)
  // 3) Japan Ministry of Finance daily JGB benchmark CSV + 8KB tail of `jgbcme_all.csv` for 30D prior delta
  // 4) ECB Frankfurter USD/JPY daily JSON (last 65D for exact 30D currency delta)
  try {
    const todayIso = new Date().toISOString().slice(0, 10);
    const cosd60 = new Date(Date.now() - 65 * 86400_000).toISOString().slice(0, 10);
    const [nyFedSofrText, fedPratesText, mofJgbCsv, frankfurterJpyText] = await Promise.all([
      fetchTextSafe('https://markets.newyorkfed.org/api/rates/secured/sofr/last/35.json', 4000),
      fetchTextSafe('https://www.federalreserve.gov/monetarypolicy/prates/PRATES.json', 4000),
      fetchTextSafe('https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/jgbcme.csv', 4000),
      fetchTextSafe(`https://api.frankfurter.app/${cosd60}..${todayIso}?from=USD&to=JPY`, 4000),
    ]);
    if (nyFedSofrText) {
      try {
        sofrRows = parseNyFedSofrJson(JSON.parse(nyFedSofrText));
      } catch {}
    }
    if (fedPratesText) {
      try {
        const parsedIorb = parseFedPratesIorbJson(JSON.parse(fedPratesText));
        if (parsedIorb) iorbRows = [parsedIorb];
      } catch {}
    }
    if (mofJgbCsv) jp10yRows = parseMofJgb10yCsv(mofJgbCsv);
    if (frankfurterJpyText) {
      try {
        dexjpusRows = parseFrankfurterJpyJson(JSON.parse(frankfurterJpyText));
      } catch {}
    }

    // Fetch 8KB tail of MoF historical JGB CSV when current month has < 15 observations so 30D bps change is exact
    if (jp10yRows.length < 15) {
      try {
        const histRes = await fetch(
          'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/historical/jgbcme_all.csv',
          {
            headers: {
              'User-Agent': 'Mozilla/5.0',
              Range: 'bytes=-8192',
            },
            signal: AbortSignal.timeout(4000),
          }
        );
        if (histRes.ok) {
          const tailCsv = await histRes.text();
          const tailRows = parseMofJgb10yTailCsv(tailCsv);
          if (tailRows.length > 0) {
            const seen = new Set(jp10yRows.map((r) => r.date));
            jp10yRows = [...tailRows.filter((r) => !seen.has(r.date)), ...jp10yRows].sort((a, b) =>
              a.date.localeCompare(b.date)
            );
          }
        }
      } catch {}
    }

    // Keyless CSV fallback if NY Fed SOFR, Fed PRATES IORB, or Frankfurter USD/JPY missed
    if (sofrRows.length === 0 || iorbRows.length === 0 || dexjpusRows.length === 0) {
      const [fredSofrCsv, fredIorbCsv, fredFxCsv] = await Promise.all([
        sofrRows.length === 0
          ? fetchTextSafe(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=SOFR&cosd=${cosd60}`, 3500)
          : Promise.resolve(null),
        iorbRows.length === 0
          ? fetchTextSafe(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=IORB&cosd=${cosd60}`, 3500)
          : Promise.resolve(null),
        dexjpusRows.length === 0
          ? fetchTextSafe(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=DEXJPUS&cosd=${cosd60}`, 3500)
          : Promise.resolve(null),
      ]);
      if (sofrRows.length === 0 && fredSofrCsv) sofrRows = parseFredCsvSeries(fredSofrCsv);
      if (iorbRows.length === 0 && fredIorbCsv) iorbRows = parseFredCsvSeries(fredIorbCsv);
      if (dexjpusRows.length === 0 && fredFxCsv) dexjpusRows = parseFredCsvSeries(fredFxCsv);
    }
    apiStatus = `${apiStatus}|lynalden:sofr=${sofrRows.length},iorb=${iorbRows.length},jp10y=${jp10yRows.length},usdjpy=${dexjpusRows.length}`;
  } catch {
    // Non-fatal: Lyn Alden auxiliary sensors degrade cleanly to null without blocking core macro feed
  }

  apiStatus = `${apiStatus}|rows:m2=${m2Rows.length},walcl=${walclRows.length},tga=${wtregenRows.length},rrp=${rrpRows.length},res=${h41ReservesRows.length},y2=${dgs2Rows.length},real10y=${real10yRows.length},vix=${vixRows.length}`;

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

  let us2yYieldPct: number | null = null;
  let yieldCurve10y2yBps: number | null = null;
  if (dgs2Rows.length > 0) {
    us2yYieldPct = Number(dgs2Rows[dgs2Rows.length - 1].value.toFixed(2));
    yieldCurve10y2yBps = Math.round((us10yYieldPct - us2yYieldPct) * 100);
  }

  let us3mYieldPct: number | null = null;
  let yieldCurve10y3mBps: number | null = null;
  if (dgs3mRows.length > 0) {
    us3mYieldPct = Number(dgs3mRows[dgs3mRows.length - 1].value.toFixed(2));
    yieldCurve10y3mBps = Math.round((us10yYieldPct - us3mYieldPct) * 100);
  }

  let us10yRealYieldPct: number | null = null;
  let us5yRealYieldPct: number | null = null;
  let us10yBreakevenPct: number | null = null;
  let us10yRealYieldDate: string | null = null;
  if (real10yRows.length > 0) {
    const latestReal10 = real10yRows[real10yRows.length - 1];
    us10yRealYieldPct = Number(latestReal10.value.toFixed(2));
    us10yRealYieldDate = latestReal10.date;
    us10yBreakevenPct = Number((us10yYieldPct - us10yRealYieldPct).toFixed(2));
  }
  if (real5yRows.length > 0) {
    us5yRealYieldPct = Number(real5yRows[real5yRows.length - 1].value.toFixed(2));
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

  // True Fed Net Liquidity = WALCL (billions) - TGA (billions) - RRP (billions)
  // Note: H.4.1 RESPPMA_N.WW / RESPPLLDT_N.WW / RESPPLLDD_N.WW / WALCL / WTREGEN are in Millions USD;
  // RRPONTSYD is already converted to Billions USD.
  let fedTgaBillions: number | null = null;
  let fedRrpBillions: number | null = null;
  let fedNetLiquidityTrillions: number | null = null;
  let fedNetLiquidity4wRocPct: number | null = null;
  let fedBankReservesTrillions: number | null = null;
  let fedNetLiquiditySource: 'fred_live' | 'fed_h41_live' | 'unavailable' = 'unavailable';

  const toReservesTrillions = (v: number) =>
    Number((v > 50_000 ? v / 1_000_000 : v / 1_000).toFixed(3));

  const netLiquidityHistory52W: NetLiquidityPoint[] = [];
  for (const w of walclRows.slice(-52)) {
    const tgaValM = findOnOrBefore(wtregenRows, w.date);
    const rrpValB = findOnOrBefore(rrpRows, w.date);
    if (tgaValM === null || rrpValB === null) continue;
    const resRaw = findOnOrBefore(h41ReservesRows, w.date);
    const walclTrillions = Number((w.value / 1_000_000).toFixed(3));
    const tgaBillions = Number((tgaValM / 1000).toFixed(1));
    const rrpBillions = Number(rrpValB.toFixed(1));
    const bankReservesTrillions = resRaw !== null ? toReservesTrillions(resRaw) : 0;
    const netLiqTrillions = Number(
      ((w.value / 1000 - tgaValM / 1000 - rrpValB) / 1000).toFixed(3)
    );
    netLiquidityHistory52W.push({
      date: w.date,
      netLiqTrillions,
      walclTrillions,
      tgaBillions,
      rrpBillions,
      bankReservesTrillions,
    });
  }

  if (h41ReservesRows.length > 0) {
    fedBankReservesTrillions = toReservesTrillions(
      h41ReservesRows[h41ReservesRows.length - 1].value
    );
  }

  let fedNetLiquidityUpdatedAt: string | null = fedWalclDate || null;
  if (netLiquidityHistory52W.length > 0) {
    const latestPt = netLiquidityHistory52W[netLiquidityHistory52W.length - 1];
    fedTgaBillions = latestPt.tgaBillions;
    fedRrpBillions = latestPt.rrpBillions;
    fedNetLiquidityTrillions = resolveFedNetLiquidity({
      fedNetLiquidity: latestPt.netLiqTrillions,
      walcl: fedWalclTrillions,
      tga: fedTgaBillions / 1000,
      rrp: fedRrpBillions / 1000,
    });
    fedNetLiquidityUpdatedAt = latestPt.date || fedWalclDate || null;
    fedNetLiquiditySource =
      netLiqMethod !== 'unavailable'
        ? netLiqMethod
        : source === 'fed_board_live_ddp'
        ? 'fed_h41_live'
        : 'fred_live';
    if (netLiquidityHistory52W.length >= 5) {
      const prev4w = netLiquidityHistory52W[netLiquidityHistory52W.length - 5];
      if (prev4w.netLiqTrillions > 1 && fedNetLiquidityTrillions != null) {
        fedNetLiquidity4wRocPct = Number(
          (((fedNetLiquidityTrillions - prev4w.netLiqTrillions) / prev4w.netLiqTrillions) * 100).toFixed(2)
        );
      }
    }
  } else if (walclRows.length > 0 && wtregenRows.length > 0 && rrpRows.length > 0) {
    const latestWalclB = walclRows[walclRows.length - 1].value / 1000;
    const latestTgaB = wtregenRows[wtregenRows.length - 1].value / 1000;
    const latestRrpB = rrpRows[rrpRows.length - 1].value;
    const netLiqB = latestWalclB - latestTgaB - latestRrpB;
    fedTgaBillions = Number(latestTgaB.toFixed(1));
    fedRrpBillions = Number(latestRrpB.toFixed(1));
    fedNetLiquidityTrillions = resolveFedNetLiquidity({
      fedNetLiquidity: Number((netLiqB / 1000).toFixed(3)),
      walcl: latestWalclB / 1000,
      tga: fedTgaBillions / 1000,
      rrp: fedRrpBillions / 1000,
    });
    fedNetLiquidityUpdatedAt = walclRows[walclRows.length - 1].date || fedWalclDate || null;
    fedNetLiquiditySource = netLiqMethod !== 'unavailable' ? netLiqMethod : 'fred_live';

    if (walclRows.length >= 5 && wtregenRows.length >= 5 && rrpRows.length >= 5) {
      const prevWalclB = walclRows[walclRows.length - 5].value / 1000;
      const prevTgaB = wtregenRows[wtregenRows.length - 5].value / 1000;
      const prevRrpB = rrpRows[Math.max(0, rrpRows.length - 5)].value;
      const prevNetLiqB = prevWalclB - prevTgaB - prevRrpB;
      if (prevNetLiqB > 1000) {
        fedNetLiquidity4wRocPct = Number((((netLiqB - prevNetLiqB) / prevNetLiqB) * 100).toFixed(2));
      }
    }
  } else if (
    fedWalclTrillions > 0 &&
    typeof fedTgaBillions === 'number' &&
    typeof fedRrpBillions === 'number'
  ) {
    fedNetLiquidityTrillions = resolveFedNetLiquidity({
      walcl: fedWalclTrillions,
      tga: fedTgaBillions / 1000,
      rrp: fedRrpBillions / 1000,
    });
  }

  let fedNetLiquidityMeta: MacroMetricValue = {
    value: fedNetLiquidityTrillions,
    deltaPct: fedNetLiquidity4wRocPct,
    deltaLabel: '4W',
    updatedAt: fedNetLiquidityUpdatedAt,
    isStale: false,
  };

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
  let vix30dChangePct: number | null = null;
  let vixHistory90D: FredObservation[] = [];
  if (vixRows.length > 0) {
    const latest = vixRows[vixRows.length - 1];
    vixIndex = Number(latest.value.toFixed(2));
    vixDate = latest.date;
    vixHistory90D = vixRows.slice(-90);
    if (vixRows.length >= 22) {
      const prevMonth = vixRows[vixRows.length - 22].value;
      if (prevMonth > 0) {
        vix30dChangePct = Number((((latest.value - prevMonth) / prevMonth) * 100).toFixed(2));
      }
    }
  }

  // One-way SSOT lock from ThunderFeed GET /api/v1/macro-core (Patch 1.1 & 1.2)
  let fedTargetLowerPct: number | null = null;
  let fedTargetUpperPct: number | null = null;
  let fedTargetRangeLabel: string | null = null;
  let iceDxyIndex: number | null = null;
  let iceDxyChangePct: number | null = null;
  let brentUsd: number | null = null;
  let brentChangePct: number | null = null;
  let xauUsd: number | null = null;
  let sjcVndPerLuong: number | null = null;
  let usdtP2pVnd: number | null = null;
  let vnIndex: number | null = null;
  let vnIndexChangePct: number | null = null;
  let breakeven10yPct: number | null = us10yBreakevenPct;
  let nfci: number | null = null;
  let nfciDate: string | null = null;
  let goldSilverRatio: number | null = null;
  let goldStructuralCbBuying = false;
  let fomcOdds: ThunderFeedMacroCoreResponse['fomcOdds'] | null = null;
  let vietnamLiquidity: ThunderFeedMacroCoreResponse['vietnamLiquidity'] | null = null;
  let macroCoreSsotSynced = false;
  let liquidityVintageSource: string | null = fedNetLiquidityUpdatedAt ? fedNetLiquiditySource : null;

  const fedLiquidityAnchorDate = (walclDate?: string | null, tgaDate?: string | null) => {
    if (walclDate && tgaDate) return walclDate <= tgaDate ? walclDate : tgaDate;
    return walclDate || tgaDate || null;
  };

  if (ssotCore) {
    macroCoreSsotSynced = true;
    const liq = ssotCore.liquidity;
    const rv = ssotCore.ratesAndVol;
    const xa = ssotCore.crossAssets;
    if (liq?.walclBillions != null && Number.isFinite(liq.walclBillions)) {
      fedWalclTrillions = Number((liq.walclBillions / 1_000).toFixed(3));
      if (liq.walclDate) fedWalclDate = liq.walclDate;
    }
    if (liq?.tgaBillions != null && Number.isFinite(liq.tgaBillions)) {
      fedTgaBillions = Number(liq.tgaBillions.toFixed(1));
    }
    if (liq?.onRrpBillions != null && Number.isFinite(liq.onRrpBillions)) {
      fedRrpBillions = Number(liq.onRrpBillions.toFixed(2));
    } else if (rrpRows.length === 0) {
      fedRrpBillions = null;
    }
    if (
      liq?.walclBillions != null &&
      liq?.tgaBillions != null &&
      fedRrpBillions != null
    ) {
      const exactNetB = liq.walclBillions - liq.tgaBillions - fedRrpBillions;
      fedNetLiquidityTrillions = Number((exactNetB / 1_000).toFixed(3));
      fedNetLiquiditySource = 'fred_live';
      liquidityVintageSource = liq.walclDate && liq.tgaDate
        ? (liq.onRrpBillions == null ? 'ThunderFeed + FRED RRP' : 'ThunderFeed') : null;
      fedNetLiquidityUpdatedAt =
        fedLiquidityAnchorDate(liq.walclDate, liq.tgaDate) || fedWalclDate || fedNetLiquidityUpdatedAt;
      const reconciled = reconcileNetLiquidityHistoryAndHeadline({
        history52W: netLiquidityHistory52W,
        headlineNetLiqTrillions: fedNetLiquidityTrillions,
        headlineWalclTrillions: fedWalclTrillions,
        headlineTgaBillions: fedTgaBillions,
        headlineRrpBillions: fedRrpBillions,
        headlineDate: fedNetLiquidityUpdatedAt,
      });
      netLiquidityHistory52W.length = 0;
      netLiquidityHistory52W.push(...reconciled.history52W);
      if (reconciled.roc4wPct !== null) {
        fedNetLiquidity4wRocPct = reconciled.roc4wPct;
      }
      fedNetLiquidityMeta = {
        value: fedNetLiquidityTrillions,
        deltaPct: fedNetLiquidity4wRocPct ?? null,
        deltaLabel: '4W',
        updatedAt: fedNetLiquidityUpdatedAt,
        isStale: false,
      };
      if (source === 'fallback_model') source = 'fred_live_api';
    } else if (fedRrpBillions === null) {
      fedNetLiquidityTrillions = null;
      fedNetLiquidity4wRocPct = null;
      fedNetLiquiditySource = 'unavailable';
      netLiquidityHistory52W.length = 0;
    }
    if (rv?.fedTargetLowerPct != null) fedTargetLowerPct = rv.fedTargetLowerPct;
    if (rv?.fedTargetUpperPct != null) fedTargetUpperPct = rv.fedTargetUpperPct;
    if (rv?.fedTargetRangeLabel) fedTargetRangeLabel = rv.fedTargetRangeLabel;
    if (rv?.us10yYieldPct != null && Number.isFinite(rv.us10yYieldPct)) {
      us10yYieldPct = rv.us10yYieldPct;
      if (rv.us10yDate) us10yDate = rv.us10yDate;
    }
    if (rv?.vixIndex != null && Number.isFinite(rv.vixIndex)) {
      if (!vixDate || (rv.vixDate && rv.vixDate >= vixDate)) {
        vixIndex = rv.vixIndex;
        if (rv.vixDate) vixDate = rv.vixDate;
      }
    }
    if (rv?.hyOasPct != null && Number.isFinite(rv.hyOasPct)) {
      hyCreditSpreadPct = rv.hyOasPct;
    }
    if (rv?.dxyBroadIndex != null && Number.isFinite(rv.dxyBroadIndex)) {
      dxyBroadIndex = rv.dxyBroadIndex;
      if (rv.dxyBroadDate) dxyDate = rv.dxyBroadDate;
    }
    if (rv?.yieldCurve10y2yPct != null && Number.isFinite(rv.yieldCurve10y2yPct)) {
      yieldCurve10y2yBps = Math.round(rv.yieldCurve10y2yPct * 100);
    }
    if (xa?.iceDxy != null) iceDxyIndex = xa.iceDxy;
    if (xa?.iceDxyChangePct != null) iceDxyChangePct = xa.iceDxyChangePct;
    if (xa?.brentUsd != null) brentUsd = xa.brentUsd;
    if (xa?.brentChangePct != null) brentChangePct = xa.brentChangePct;
    if (xa?.xauUsd != null) xauUsd = xa.xauUsd;
    if (xa?.sjcVndPerLuong != null) sjcVndPerLuong = xa.sjcVndPerLuong;
    if (xa?.usdtP2pVnd != null && Number.isFinite(xa.usdtP2pVnd) && xa.usdtP2pVnd > 20000) {
      usdtP2pVnd = Math.round(xa.usdtP2pVnd);
    }
    if (xa?.vnIndex != null) vnIndex = xa.vnIndex;
    if (xa?.vnIndexChangePct != null) vnIndexChangePct = xa.vnIndexChangePct;
    const cs = ssotCore.creditStress;
    if (cs?.hyOasPct != null && Number.isFinite(cs.hyOasPct)) {
      hyCreditSpreadPct = cs.hyOasPct;
      if (cs.hyOasDate) hyCreditSpreadDate = cs.hyOasDate;
    }
    if (cs?.breakeven10yPct != null && Number.isFinite(cs.breakeven10yPct)) {
      breakeven10yPct = cs.breakeven10yPct;
      us10yBreakevenPct = cs.breakeven10yPct;
    }
    if (cs?.nfci != null && Number.isFinite(cs.nfci)) {
      nfci = cs.nfci;
      if (cs.nfciDate) nfciDate = cs.nfciDate;
    }
    if (cs?.realYield10yPct != null && Number.isFinite(cs.realYield10yPct)) {
      us10yRealYieldPct = cs.realYield10yPct;
      if (cs.realYield10yDate) us10yRealYieldDate = cs.realYield10yDate;
    }
    if (ssotCore.goldDeep?.goldSilverRatio != null) {
      goldSilverRatio = ssotCore.goldDeep.goldSilverRatio;
      goldStructuralCbBuying = Boolean(ssotCore.goldDeep.structuralCbBuying);
    }
    if (ssotCore.fomcOdds) fomcOdds = ssotCore.fomcOdds;
    if (ssotCore.vietnamLiquidity) vietnamLiquidity = ssotCore.vietnamLiquidity;
    apiStatus = `${apiStatus}|ssot_core=ok`;
  }

  let fedEffectivePct: number | null =
    ssotCore?.fomcOdds?.effectiveRatePct ??
    ssotCore?.fomcOdds?.currentEffectivePct ??
    null;
  let fedEffectiveDate: string | null = null;
  const effOutOfBand =
    fedEffectivePct === null ||
    (fedTargetLowerPct != null && fedTargetUpperPct != null &&
      (fedEffectivePct < fedTargetLowerPct - 0.1 || fedEffectivePct > fedTargetUpperPct + 0.1));
  if (effOutOfBand) {
    const nyFedEffrJson = await fetchTextSafe(
      'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/5.json',
      4000
    );
    const nyFedEffr = nyFedEffrJson ? parseNyFedEffrJson(nyFedEffrJson) : null;
    if (nyFedEffr) {
      const fitsTarget =
        fedTargetLowerPct == null ||
        fedTargetUpperPct == null ||
        (nyFedEffr.ratePct >= fedTargetLowerPct - 0.1 && nyFedEffr.ratePct <= fedTargetUpperPct + 0.1);
      if (fitsTarget) {
        fedEffectivePct = nyFedEffr.ratePct;
        fedEffectiveDate = nyFedEffr.date;
        if (fomcOdds) {
          fomcOdds = {
            ...fomcOdds,
            effectiveRatePct: nyFedEffr.ratePct,
            currentEffectivePct: nyFedEffr.ratePct,
          };
        }
        apiStatus = `${apiStatus}|nyfed_effr=ok`;
      }
    }
  }

  // Ensure RRP never shows stale multi-hundred-billion foreign repo values if latest RRPONTSYD is available
  if (!macroCoreSsotSynced && rrpRows.length > 0) {
    fedRrpBillions = Number(rrpRows[rrpRows.length - 1].value.toFixed(2));
    if (fedWalclTrillions > 0 && typeof fedTgaBillions === 'number') {
      const walclB = fedWalclTrillions * 1_000;
      fedNetLiquidityTrillions = Number(((walclB - fedTgaBillions - fedRrpBillions) / 1_000).toFixed(3));
      const reconciled = reconcileNetLiquidityHistoryAndHeadline({
        history52W: netLiquidityHistory52W,
        headlineNetLiqTrillions: fedNetLiquidityTrillions,
        headlineWalclTrillions: fedWalclTrillions,
        headlineTgaBillions: fedTgaBillions,
        headlineRrpBillions: fedRrpBillions,
        headlineDate: fedNetLiquidityUpdatedAt,
      });
      netLiquidityHistory52W.length = 0;
      netLiquidityHistory52W.push(...reconciled.history52W);
      if (reconciled.roc4wPct !== null) {
        fedNetLiquidity4wRocPct = reconciled.roc4wPct;
      }
    }
  } else if (!macroCoreSsotSynced && rrpRows.length === 0) {
    fedRrpBillions = null;
    fedNetLiquidityTrillions = null;
    fedNetLiquidity4wRocPct = null;
    fedNetLiquiditySource = 'unavailable';
    netLiquidityHistory52W.length = 0;
  }

  const macroStressRegime = classifyMacroStressRegime({
    vixIndex,
    hyCreditSpreadPct,
    us10yYieldPct,
    us10yRealYieldPct,
    dxy30dChangePct,
    fedNetLiquidity4wRocPct,
    usM2YoYPct,
  });

  // Lyn Alden US Bank Funding (SOFR - IORB) & Japan Carry Trade (10Y JGB & USD/JPY)
  let sofrPct: number | null = null;
  let iorbPct: number | null = null;
  let sofrIorbSpreadBps: number | null = null;
  let sofrDate: string | null = null;
  const sofrHistory30D = sofrRows.slice(-30);
  if (sofrRows.length > 0) {
    const latestSofr = sofrRows[sofrRows.length - 1];
    sofrPct = Number(latestSofr.value.toFixed(2));
    sofrDate = latestSofr.date;
  }
  if (iorbRows.length > 0) {
    iorbPct = Number(iorbRows[iorbRows.length - 1].value.toFixed(2));
  }
  if (sofrPct != null && iorbPct != null) {
    sofrIorbSpreadBps = Math.round((sofrPct - iorbPct) * 100);
  }

  let japan10yYieldPct: number | null = null;
  let japan10y30dChangeBps: number | null = null;
  let japan10yDate: string | null = null;
  if (jp10yRows.length > 0) {
    const latestJp = jp10yRows[jp10yRows.length - 1];
    japan10yYieldPct = Number(latestJp.value.toFixed(3));
    japan10yDate = latestJp.date;
    // Compare latest reading against nearest point >= 20 days earlier (covers both MoF daily & FRED monthly fallback)
    const targetCutoff = new Date(Date.parse(latestJp.date) - 20 * 86400_000).toISOString().slice(0, 10);
    const priorVal = findOnOrBefore(jp10yRows, targetCutoff);
    if (priorVal !== null) {
      japan10y30dChangeBps = Math.round((latestJp.value - priorVal) * 100);
    }
  }

  let usdJpyRate: number | null = null;
  let usdJpy30dChangePct: number | null = null;
  let usdJpyDate: string | null = null;
  if (dexjpusRows.length > 0) {
    const latestFx = dexjpusRows[dexjpusRows.length - 1];
    usdJpyRate = Number(latestFx.value.toFixed(2));
    usdJpyDate = latestFx.date;
    if (dexjpusRows.length >= 22) {
      const prevFx = dexjpusRows[dexjpusRows.length - 22].value;
      if (prevFx > 0) {
        usdJpy30dChangePct = Number((((latestFx.value - prevFx) / prevFx) * 100).toFixed(2));
      }
    }
  }

  const lynAldenCarryRegime = classifyLynAldenCarryRegime({
    sofrIorbSpreadBps,
    japan10yYieldPct,
    usdJpy30dChangePct,
  });

  // Reconcile 10Y-2Y and 10Y-3M spreads strictly from displayed legs so math always matches card numbers
  // (e.g., 4.98 - 4.86 = 12 bps, never stale separate T10Y2Y series at 16 bps).
  if (
    us10yYieldPct != null &&
    Number.isFinite(us10yYieldPct) &&
    us2yYieldPct != null &&
    Number.isFinite(us2yYieldPct)
  ) {
    yieldCurve10y2yBps = Math.round((us10yYieldPct - us2yYieldPct) * 100);
  }
  if (
    us10yYieldPct != null &&
    Number.isFinite(us10yYieldPct) &&
    us3mYieldPct != null &&
    Number.isFinite(us3mYieldPct)
  ) {
    yieldCurve10y3mBps = Math.round((us10yYieldPct - us3mYieldPct) * 100);
  }

  // Reconcile headline SJC sell price with live vietnamLiquidity.goldTable[SJC].sellVnd (avoids stale 134.5M vs live 135.5M).
  const goldTableRows = Array.isArray((vietnamLiquidity as any)?.goldTable)
    ? (vietnamLiquidity as any).goldTable
    : [];
  const liveSjcRow = goldTableRows.find((g: any) => String(g?.code || '').toUpperCase() === 'SJC');
  if (liveSjcRow && Number.isFinite(Number(liveSjcRow.sellVnd)) && Number(liveSjcRow.sellVnd) > 50_000_000) {
    sjcVndPerLuong = Math.round(Number(liveSjcRow.sellVnd));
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
    fedNetLiquidityUpdatedAt,
    fedNetLiquidityIsStale: false,
    fedNetLiquidityMeta,
    fedNetLiquiditySource,
    fedBankReservesTrillions,
    us10yYieldPct,
    us10yDate,
    us2yYieldPct,
    us3mYieldPct,
    yieldCurve10y2yBps,
    yieldCurve10y3mBps,
    us10yRealYieldPct,
    us5yRealYieldPct,
    us10yBreakevenPct,
    us10yRealYieldDate,
    dxyBroadIndex,
    dxy30dChangePct,
    dxyDate,
    hyCreditSpreadPct,
    hyCreditSpread30dDeltaBps,
    hyCreditSpreadDate,
    vixIndex,
    vixDate,
    vix30dChangePct,
    macroStressRegime,
    sofrPct,
    iorbPct,
    sofrIorbSpreadBps,
    sofrDate,
    sofrHistory30D,
    japan10yYieldPct,
    japan10y30dChangeBps,
    japan10yDate,
    usdJpyRate,
    usdJpy30dChangePct,
    usdJpyDate,
    lynAldenCarryRegime,
    fedTargetLowerPct,
    fedTargetUpperPct,
    fedTargetRangeLabel,
    fedEffectivePct,
    fedEffectiveDate,
    iceDxyIndex,
    iceDxyChangePct,
    brentUsd,
    brentChangePct,
    xauUsd,
    sjcVndPerLuong,
    usdtP2pVnd,
    vnIndex,
    vnIndexChangePct,
    breakeven10yPct,
    nfci,
    nfciDate,
    goldSilverRatio,
    goldStructuralCbBuying,
    fomcOdds,
    vietnamLiquidity,
    macroCoreSsotSynced,
    liquidityVintageSource: fedNetLiquiditySource === 'unavailable' ? null : liquidityVintageSource,
    vixHistory90D,
    netLiquidityHistory52W,
    m2History24M, m2Source,
    source,
    apiStatus,
    fetchedAtUtc: new Date().toISOString(),
  };
}

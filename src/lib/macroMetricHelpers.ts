import type { LiveFredMacroSnapshot } from '../types';

export interface MacroMetricValue {
  value: number | null;
  deltaPct?: number | null;
  deltaLabel?: string; // e.g. "4W", "30D"
  updatedAt?: string | null; // ISO date YYYY-MM-DD or timestamp
  isStale?: boolean;
}

const FED_NET_LIQ_LKG_STORAGE_KEY = 'btc_terminal_fed_net_liq_lkg_v1';

/**
 * Shared normalizer matching Worker & Frontend (Trillions USD):
 * prioritizes explicit fedNetLiquidity, falls back to walcl - tga - rrp,
 * then lastKnownGood.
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

/**
 * Normalizes unit mismatch (fedWalclTrillions is in Trillions while
 * fedTgaBillions / fedRrpBillions are in Billions) and pulls from
 * netLiquidityHistory52W or local LKG cache when any component lags.
 */
export function resolveFedNetLiquidityMetric(
  fred: LiveFredMacroSnapshot | null | undefined,
  lkg?: MacroMetricValue | null
): MacroMetricValue {
  const latestHistPt =
    fred?.netLiquidityHistory52W && fred.netLiquidityHistory52W.length > 0
      ? fred.netLiquidityHistory52W[fred.netLiquidityHistory52W.length - 1]
      : null;

  const walclT =
    typeof fred?.fedWalclTrillions === 'number' && Number.isFinite(fred.fedWalclTrillions)
      ? fred.fedWalclTrillions
      : latestHistPt?.walclTrillions ?? null;

  const tgaT =
    typeof fred?.fedTgaBillions === 'number' && Number.isFinite(fred.fedTgaBillions)
      ? fred.fedTgaBillions / 1000
      : latestHistPt != null && Number.isFinite(latestHistPt.tgaBillions)
      ? latestHistPt.tgaBillions / 1000
      : null;

  const rrpT =
    typeof fred?.fedRrpBillions === 'number' && Number.isFinite(fred.fedRrpBillions)
      ? fred.fedRrpBillions / 1000
      : latestHistPt != null && Number.isFinite(latestHistPt.rrpBillions)
      ? latestHistPt.rrpBillions / 1000
      : null;

  const directOrHistory =
    typeof fred?.fedNetLiquidityTrillions === 'number' &&
    Number.isFinite(fred.fedNetLiquidityTrillions)
      ? fred.fedNetLiquidityTrillions
      : typeof latestHistPt?.netLiqTrillions === 'number' &&
        Number.isFinite(latestHistPt.netLiqTrillions)
      ? latestHistPt.netLiqTrillions
      : null;

  const resolvedVal = resolveFedNetLiquidity({
    fedNetLiquidity: directOrHistory,
    walcl: walclT,
    tga: tgaT,
    rrp: rrpT,
    lastKnownGood: lkg?.value ?? null,
  });

  const usedLocalLkg =
    directOrHistory == null &&
    !(walclT != null && tgaT != null && rrpT != null) &&
    resolvedVal != null &&
    lkg?.value != null;

  const updatedAt =
    (usedLocalLkg ? lkg?.updatedAt : null) ??
    fred?.fedNetLiquidityUpdatedAt ??
    latestHistPt?.date ??
    fred?.fedWalclDate ??
    lkg?.updatedAt ??
    null;

  const deltaPct =
    (usedLocalLkg ? lkg?.deltaPct : null) ??
    fred?.fedNetLiquidity4wRocPct ??
    lkg?.deltaPct ??
    null;

  return {
    value: resolvedVal,
    deltaPct,
    deltaLabel: '4W',
    updatedAt,
    isStale: Boolean(fred?.fedNetLiquidityIsStale || usedLocalLkg),
  };
}

export function readFedNetLiqLkg(): MacroMetricValue | null {
  try {
    const ls = (globalThis as { localStorage?: { getItem(k: string): string | null } }).localStorage;
    if (!ls) return null;
    const raw = ls.getItem(FED_NET_LIQ_LKG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MacroMetricValue;
    if (typeof parsed?.value === 'number' && Number.isFinite(parsed.value)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeFedNetLiqLkg(metric: MacroMetricValue): void {
  try {
    const ls = (globalThis as { localStorage?: { setItem(k: string, v: string): void } }).localStorage;
    if (!ls) return;
    if (typeof metric.value !== 'number' || !Number.isFinite(metric.value)) return;
    ls.setItem(
      FED_NET_LIQ_LKG_STORAGE_KEY,
      JSON.stringify({
        value: metric.value,
        deltaPct: metric.deltaPct ?? null,
        deltaLabel: metric.deltaLabel ?? '4W',
        updatedAt: metric.updatedAt ?? null,
        isStale: false,
      })
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

/**
 * Formats an ISO date (`YYYY-MM-DD...`) as `DD/MM`, preserving `DD/MM` strings.
 */
export function formatShortDateDdMm(iso?: string | null): string | null {
  if (!iso || typeof iso !== 'string') return null;
  const trimmed = iso.trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymd) {
    return `${ymd[3]}/${ymd[2]}`;
  }
  const ddmmyy = /^(\d{2})\/(\d{2})(?:\/\d{2,4})?$/.exec(trimmed);
  if (ddmmyy) {
    return `${ddmmyy[1]}/${ddmmyy[2]}`;
  }
  return null;
}

/**
 * Compact BTC display (`1,491,840` -> `1.49M BTC`) so narrow cards never clip.
 */
export function formatCompactBtc(btc: number): string {
  if (!Number.isFinite(btc)) return '0 BTC';
  const abs = Math.abs(btc);
  if (abs >= 1_000_000) {
    return `${(btc / 1_000_000).toFixed(2)}M BTC`;
  }
  if (abs >= 10_000) {
    return `${(btc / 1_000).toFixed(1)}K BTC`;
  }
  return `${Math.round(btc).toLocaleString('en-US')} BTC`;
}

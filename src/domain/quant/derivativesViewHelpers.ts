import type { OrderbookLiquidityMetrics } from '../../types';

export type OiVenueCategoryTab = 'all' | 'cex' | 'onchain' | 'institutional';

export function computeHeatmapIntensityIndex(rawIntensity: number): number {
  if (!Number.isFinite(rawIntensity)) return 0;
  return Math.max(0, Math.min(100, Math.round(rawIntensity * 100)));
}

export function hasOrderbookWallConfluence(
  levelPriceUsd: number,
  orderbookDepth: Partial<OrderbookLiquidityMetrics> | null | undefined,
  tolerancePct = 1.5
): { matched: boolean; anchorLabel: string | null } {
  if (!orderbookDepth || !Number.isFinite(levelPriceUsd) || levelPriceUsd <= 100) {
    return { matched: false, anchorLabel: null };
  }

  const anchors: Array<{ price?: number; label: string }> = [
    { price: orderbookDepth.largestBidWallPrice, label: 'Bid Wall' },
    { price: orderbookDepth.vpvrPoc, label: 'VPVR POC' },
    { price: orderbookDepth.hvnSupportZone1, label: 'HVN #1' },
    { price: orderbookDepth.hvnSupportZone2, label: 'HVN #2' },
  ];

  for (const a of anchors) {
    if (typeof a.price === 'number' && Number.isFinite(a.price) && a.price > 100) {
      const distPct = Math.abs((levelPriceUsd - a.price) / a.price) * 100;
      if (distPct <= tolerancePct) {
        return { matched: true, anchorLabel: a.label };
      }
    }
  }
  return { matched: false, anchorLabel: null };
}

export function resolveVenueCategory(
  exchangeName: string,
  explicitCategory?: 'cex' | 'onchain' | 'institutional'
): 'cex' | 'onchain' | 'institutional' {
  if (explicitCategory) return explicitCategory;
  const lower = exchangeName.toLowerCase();
  if (lower.includes('hyperliquid') || lower.includes('dydx')) return 'onchain';
  if (lower.includes('cme')) return 'institutional';
  return 'cex';
}

export interface CrowdedLongEvaluation {
  isCrowdedLong: boolean;
  isHighVol: boolean;
  badgeText: string | null;
  badgeTone: 'warning' | 'negative';
  warningLine: string | null;
}

export function evaluateCrowdedLongRisk(params: {
  longShortRatio: number | null | undefined;
  atmIvPct: number | null | undefined;
  dvolPct: number | null | undefined;
  isVi: boolean;
}): CrowdedLongEvaluation {
  const ls = params.longShortRatio;
  const isCrowdedLong = typeof ls === 'number' && Number.isFinite(ls) && ls >= 2.0;
  const maxVol = Math.max(
    typeof params.atmIvPct === 'number' && Number.isFinite(params.atmIvPct) ? params.atmIvPct : 0,
    typeof params.dvolPct === 'number' && Number.isFinite(params.dvolPct) ? params.dvolPct : 0
  );
  const isHighVol = Number.isFinite(maxVol) && maxVol >= 75;
  const badgeTone: 'warning' | 'negative' =
    isCrowdedLong && (ls as number) >= 2.3 ? 'negative' : 'warning';

  let warningLine: string | null = null;
  if (isCrowdedLong && isHighVol) {
    warningLine = params.isVi
      ? `Cảnh báo bẫy Crowded Long (${(ls as number).toFixed(2)}x ≥ 2.0x) khi IV/DVOL đạt ${maxVol.toFixed(1)}% (≥75%) — cảnh giác quét Long hai đầu.`
      : `Crowded Long trap (${(ls as number).toFixed(2)}x ≥ 2.0x) with IV/DVOL at ${maxVol.toFixed(1)}% (≥75%) — high risk of two-way liquidation sweeps.`;
  } else if (isCrowdedLong) {
    warningLine = params.isVi
      ? `Long/Short Ratio đạt ${(ls as number).toFixed(2)}x (≥2.0x) — vị thế Long quá đông, cảnh giác nhịp quét thanh lý bất ngờ.`
      : `Long/Short Ratio hit ${(ls as number).toFixed(2)}x (≥2.0x) — crowded long positioning elevates flush risk.`;
  } else if (isHighVol) {
    warningLine = params.isVi
      ? `IV/DVOL đạt ${maxVol.toFixed(1)}% (≥75%) — biến động kỳ vọng cao, cảnh giác nhịp quét Long hai đầu quanh vùng đòn bẩy dày.`
      : `IV/DVOL at ${maxVol.toFixed(1)}% (≥75%) — elevated volatility increases two-way liquidation sweep risk.`;
  }

  return {
    isCrowdedLong,
    isHighVol,
    badgeText: isCrowdedLong ? 'Crowded Long (>2.0x)' : null,
    badgeTone,
    warningLine,
  };
}

export function normalizeLeveragePercentileDelta(params: {
  currentPct: number;
  sevenDaysAgoPct: number;
}): { currentInt: number; sevenDaysAgoInt: number; deltaInt: number } {
  const currentInt = Math.round(Number.isFinite(params.currentPct) ? params.currentPct : 0);
  const sevenDaysAgoInt = Math.round(
    Number.isFinite(params.sevenDaysAgoPct) ? params.sevenDaysAgoPct : 0
  );
  return {
    currentInt,
    sevenDaysAgoInt,
    deltaInt: currentInt - sevenDaysAgoInt,
  };
}

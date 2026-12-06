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

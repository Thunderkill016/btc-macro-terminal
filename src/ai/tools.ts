import type { ActiveTab } from '../types';
import { getPathForTab } from '../lib/routePaths';
import type { SsotAiSnapshot } from '../lib/ssotSnapshot';

export interface StagedDcaOrderItem {
  tier: 'SPOT_NOW' | 'LIMIT_PULLBACK' | 'LIMIT_DEEP_FLOOR';
  labelVi: string;
  labelEn: string;
  priceUsd: number;
  amountUsd: number;
  pct: number;
  btcEstimated: number;
  expiryDays: number | null;
}

export interface StagedDcaUiWidget {
  type: 'STAGED_DCA_CARD';
  weeklyTotalUsd: number;
  basePeriodBudgetUsd: number;
  effectiveMultiplier: number;
  rawKellyMultiplier: number;
  hardGateActive: boolean;
  orders: StagedDcaOrderItem[];
}

export interface V3PlanToolPayload {
  status: 'OK';
  spotUsd: number;
  hardGateActive: boolean;
  gateState: string;
  rawKellyMultiplier: number;
  effectiveMultiplier: number;
  basePeriodBudgetUsd: number;
  weeklyBudgetUsd: number;
  dcaFrequency: 'daily' | 'weekly' | 'monthly';
  banLeverage: boolean;
  tiers: SsotAiSnapshot['tiers'];
  uiWidget: StagedDcaUiWidget;
}

/**
 * Executes `get_v3_execution_plan` directly against the canonical SSOT snapshot
 * (after Hard Gate v6.1 & exact $1 3-tier rounding). Throws when live spot is unavailable.
 */
export function executeGetV3Plan(ssot: SsotAiSnapshot | null): V3PlanToolPayload {
  if (!ssot || !Number.isFinite(ssot.liveSpotUsd) || ssot.liveSpotUsd <= 0) {
    throw new Error(
      'Dữ liệu giá BTC live chưa sẵn sàng để tính kế hoạch 3 tầng (LIVE_SPOT_UNAVAILABLE).'
    );
  }

  const orders: StagedDcaOrderItem[] = [
    {
      tier: 'SPOT_NOW',
      labelVi: 'Tầng 1: Mua Spot Ngay',
      labelEn: 'Tier 1: Spot Now',
      priceUsd: ssot.tiers.spotNow.targetUsd,
      amountUsd: ssot.tiers.spotNow.usd,
      pct: ssot.tiers.spotNow.pct,
      btcEstimated: Number(
        (ssot.tiers.spotNow.usd / Math.max(1, ssot.tiers.spotNow.targetUsd)).toFixed(6)
      ),
      expiryDays: null,
    },
    {
      tier: 'LIMIT_PULLBACK',
      labelVi: 'Tầng 2: Limit Nhịp Rũ (14D)',
      labelEn: 'Tier 2: Dip Limit (14D)',
      priceUsd: ssot.tiers.limitPullback.targetUsd,
      amountUsd: ssot.tiers.limitPullback.usd,
      pct: ssot.tiers.limitPullback.pct,
      btcEstimated: Number(
        (ssot.tiers.limitPullback.usd / Math.max(1, ssot.tiers.limitPullback.targetUsd)).toFixed(6)
      ),
      expiryDays: 14,
    },
    {
      tier: 'LIMIT_DEEP_FLOOR',
      labelVi: 'Tầng 3: Dự Phòng Sàn Sâu (14D)',
      labelEn: 'Tier 3: Deep Floor Limit (14D)',
      priceUsd: ssot.tiers.limitDeepFloor.targetUsd,
      amountUsd: ssot.tiers.limitDeepFloor.usd,
      pct: ssot.tiers.limitDeepFloor.pct,
      btcEstimated: Number(
        (ssot.tiers.limitDeepFloor.usd / Math.max(1, ssot.tiers.limitDeepFloor.targetUsd)).toFixed(6)
      ),
      expiryDays: 14,
    },
  ];

  return {
    status: 'OK',
    spotUsd: ssot.liveSpotUsd,
    hardGateActive: ssot.hardGateActive,
    gateState: ssot.gateState,
    rawKellyMultiplier: ssot.rawKellyMultiplier,
    effectiveMultiplier: ssot.effectiveMultiplier,
    basePeriodBudgetUsd: ssot.basePeriodBudgetUsd,
    weeklyBudgetUsd: ssot.weeklyBudgetUsd,
    dcaFrequency: ssot.dcaFrequency,
    banLeverage: ssot.banLeverage,
    tiers: ssot.tiers,
    uiWidget: {
      type: 'STAGED_DCA_CARD',
      weeklyTotalUsd: ssot.weeklyBudgetUsd,
      basePeriodBudgetUsd: ssot.basePeriodBudgetUsd,
      effectiveMultiplier: ssot.effectiveMultiplier,
      rawKellyMultiplier: ssot.rawKellyMultiplier,
      hardGateActive: ssot.hardGateActive,
      orders,
    },
  };
}

/**
 * Correct directional probability label for `compute_price_target_odds`:
 * downside targets must say "Đóng nến dưới mốc" rather than "Đóng nến vượt mốc".
 */
export function formatTargetCloseLabel(
  targetUsd: number,
  spotUsd: number,
  isVi: boolean = true
): string {
  const isDownside = Number.isFinite(targetUsd) && Number.isFinite(spotUsd) && targetUsd < spotUsd;
  if (isVi) {
    return isDownside ? 'Đóng nến dưới mốc' : 'Đóng nến vượt mốc';
  }
  return isDownside ? 'Close Below Target' : 'Close Above Target';
}

const ROUTE_TAB_ALIASES: Record<string, ActiveTab> = {
  '/': 'valuation',
  overview: 'valuation',
  valuation: 'valuation',
  '/onchain': 'models',
  onchain: 'models',
  models: 'models',
  '/market': 'candles',
  market: 'candles',
  candles: 'candles',
  '/derivatives': 'derivatives',
  derivatives: 'derivatives',
  '/quant': 'quant',
  quant: 'quant',
  '/research': 'research',
  research: 'research',
  '/verify': 'verify',
  verify: 'verify',
  '/portfolio': 'portfolio',
  portfolio: 'portfolio',
  '/settings': 'settings',
  settings: 'settings',
};

/**
 * Normalizes tab/route aliases (e.g. 'candles' -> '/market', 'models' -> '/onchain')
 * so tool summaries & AI references always display real UI routes, never '/candles'.
 */
export function normalizeNavigateRouteTarget(rawTab: string): {
  targetTab: ActiveTab;
  routePath: string;
} {
  const cleaned = String(rawTab || '').trim().toLowerCase();
  const targetTab: ActiveTab = ROUTE_TAB_ALIASES[cleaned] ?? 'candles';
  return {
    targetTab,
    routePath: getPathForTab(targetTab),
  };
}
